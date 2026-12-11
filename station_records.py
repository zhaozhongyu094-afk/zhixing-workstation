"""Stable workstation records, confirmed local revisions and the phone-safe change feed."""
import json
import re
from datetime import date

ACADEMIC_KINDS = frozenset(("理论课", "课程", "网课", "电路实验", "数电实验", "实验", "实验课", "课程实验",
                            "实践", "实践课", "其他教学环节", "考试", "智慧树网课考试"))
CLOUD_FIELDS = {
    "events": ("title", "kind", "date", "start", "end", "place", "status"),
    "activities": ("title", "category", "group", "date", "until", "time", "timing", "status", "archived"),
    "tasks": ("title", "due", "done"),
    "unscheduled": ("title", "kind", "weeks", "status", "note"),
}
LOCAL_FIELDS = dict(CLOUD_FIELDS, activities=(*CLOUD_FIELDS["activities"], "next", "owner"),
                    events=(*CLOUD_FIELDS["events"], "teacher"))
EDITABLE = {"events": ("date", "start", "end", "place"), "activities": ("date", "time", "status", "next")}


class RevisionConflict(ValueError):
    pass


def phone_source_label(value):
    # Only curated material labels may leave Windows. Imported filenames and paths stay local.
    from sources import REVIEW
    if not isinstance(value,str) or not value or len(value)>80 or re.search(r"[\\/:\x00-\x1f]",value):return ""
    permitted=("classes","metal","circuit","digital","assessment","assessmentUpdate","optional","competition")
    return value if any(REVIEW.get("sources",{}).get(key,[None,None,None])[2]==value for key in permitted) else ""

def is_cloud_row(domain, row):
    if domain == "activities":
        return row.get("category") in ("成员提交截止", "正式通知")
    if domain in ("events", "unscheduled"):
        return row.get("kind") in ACADEMIC_KINDS
    return domain == "tasks"


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS record_versions (
            scope TEXT NOT NULL, domain TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
            value TEXT, PRIMARY KEY(scope,domain,id));
        CREATE TABLE IF NOT EXISTS record_feed (
            seq INTEGER NOT NULL, scope TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(scope,seq));
        CREATE INDEX IF NOT EXISTS record_feed_scope ON record_feed(scope,seq);
        CREATE TABLE IF NOT EXISTS record_baseline (scope TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS task_operations (
            op_id TEXT NOT NULL PRIMARY KEY, task_id TEXT NOT NULL, action TEXT NOT NULL,
            expected INTEGER, done INTEGER, prior INTEGER NOT NULL, revision INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS task_operation_revision ON task_operations(task_id,revision);
        CREATE TABLE IF NOT EXISTS record_overrides (
            domain TEXT NOT NULL, id TEXT NOT NULL, patch TEXT NOT NULL, PRIMARY KEY(domain,id));
    """)


def encoded(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def validated_edit(domain, row, changes, first):
    if domain not in EDITABLE or not isinstance(changes, dict) or not changes or changes.keys() - set(EDITABLE[domain]):
        raise ValueError("修订包含不支持的字段。")
    patch = {}
    for field, value in changes.items():
        if not isinstance(value, str) or len(value) > (500 if field == "next" else 160):
            raise ValueError("请核对修订内容及长度。")
        value = value.strip()
        if field == "date":
            if value and (not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) or date.fromisoformat(value).isoformat() != value):
                raise ValueError("日期应为 YYYY-MM-DD。")
            if domain == "events" and (not value or value < first):
                raise ValueError("已排课程需要学期起始日以后的有效日期。")
        if field in ("start", "end", "time") and (value or field != "time"):
            if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value):
                raise ValueError("时间应为 24 小时制 HH:MM。")
        patch[field] = value
    result = dict(row, **patch)
    if domain == "events" and result["end"] <= result["start"]:
        raise ValueError("结束时间必须晚于开始时间。")
    if domain == "activities" and result.get("time") and not result.get("date"):
        if patch.get("date") != "" or patch.get("time"):
            raise ValueError("请先填写日期，再设置时间。")
    return {k: v for k, v in patch.items() if row.get(k, "") != v}


def apply_overrides(db, state):
    rows = {(domain, row["id"]): row for domain in EDITABLE for row in state[domain]}
    semester = date.fromisoformat(state["semester"])
    for domain, ident, raw in db.execute("SELECT domain,id,patch FROM record_overrides"):
        row = rows.get((domain, ident))
        if row is None:
            continue
        patch = json.loads(raw)
        if domain == "events":
            if any(k in patch and row.get(k) != patch[k] for k in ("start", "end")):
                row.pop("slot", None)
                row.pop("periods", None)
            if "date" in patch:
                row["week"] = (date.fromisoformat(patch["date"]) - semester).days // 7 + 1
        row.update(patch)
        if domain == "activities" and not row.get("date"):
            row["time"] = ""
        row["revisedLocally"] = True


def save_override(db, domain, ident, changes):
    current = db.execute("SELECT patch FROM record_overrides WHERE domain=? AND id=?", (domain, ident)).fetchone()
    patch = json.loads(current[0]) if current else {}
    patch.update(changes)
    db.execute("INSERT OR REPLACE INTO record_overrides VALUES(?,?,?)", (domain, ident, encoded(patch)))


def reconcile(db, state, stamp, *, tasks_only=False):
    """Compare an entire confirmed state in one transaction. First observation becomes the baseline."""
    for scope, field_lists, destination in (("local", LOCAL_FIELDS, "changes"), ("cloud", CLOUD_FIELDS, "cloudChanges")):
        initialized = db.execute("SELECT 1 FROM record_baseline WHERE scope=?", (scope,)).fetchone() is not None
        # A task write must not treat unrelated, unobserved domains as deletions.
        query = "SELECT domain,id,revision,value FROM record_versions WHERE scope=?"
        if tasks_only:
            field_lists = {"tasks": field_lists["tasks"]}
            query += " AND domain='tasks'"
        existing = {(r[0], r[1]): (r[2], r[3]) for r in db.execute(query, (scope,))}
        for domain, fields in field_lists.items():
            seen = set()
            for row in state[domain]:
                if scope == "cloud" and not is_cloud_row(domain, row):
                    continue
                ident = row["id"]
                if ident in seen:
                    raise ValueError("来源中有重复的事项编号，请核对后重试。")
                seen.add(ident)
                previous, prior_text = existing.pop((domain, ident), (0, None))
                value = {k: row[k] for k in fields if row.get(k) not in (None, "")}
                if domain == "tasks":
                    value["done"] = bool(row.get("done"))
                text = encoded(value)
                revision = previous
                if text != prior_text:
                    revision += 1
                    db.execute("INSERT OR REPLACE INTO record_versions VALUES(?,?,?,?,?)",
                               (scope, domain, ident, revision, text))
                    if initialized:
                        prior = json.loads(prior_text) if prior_text else {}
                        differences = [{"key": k, "before": prior.get(k, ""), "after": value.get(k, "")}
                                       for k in fields if prior.get(k, "") != value.get(k, "")]
                        log_change(db, scope, domain, ident, value, revision, "updated" if prior_text else "added",
                                   differences if prior_text else [], stamp, row.get("sourceLabel", ""))
                row["revision" if scope == "local" else "cloudRevision"] = revision
        for (domain, ident), (revision, prior_text) in existing.items():
            if prior_text is None:
                continue
            db.execute("UPDATE record_versions SET value=NULL,revision=? WHERE scope=? AND domain=? AND id=?",
                       (revision+1, scope, domain, ident))
            log_change(db, scope, domain, ident, json.loads(prior_text), revision+1, "removed", [], stamp, "")
        if tasks_only:
            continue
        if not initialized:
            db.execute("INSERT INTO record_baseline VALUES(?)", (scope,))
        state[destination] = [dict(json.loads(raw), seq=seq) for seq, raw in db.execute(
            "SELECT seq,payload FROM record_feed WHERE scope=? ORDER BY seq DESC LIMIT 60", (scope,))]


def log_change(db, scope, domain, ident, value, revision, action, fields, stamp, source):
    payload = dict(id=ident, domain=domain, kind=value.get("kind", value.get("category", "个人待办")),
                   title=value["title"], revision=revision, action=action, fields=fields, at=stamp)
    label=source if scope=="local" else phone_source_label(source)
    if label:payload["sourceLabel"]=label
    db.execute("INSERT INTO record_feed(scope,payload,seq) SELECT ?,?,coalesce(max(seq),0)+1 FROM record_feed WHERE scope=?",
               (scope, encoded(payload), scope))
