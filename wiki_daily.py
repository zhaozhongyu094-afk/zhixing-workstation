"""Local daily handoff and bounded status updates for already shared association records."""
import hashlib
import json
import re
import sqlite3
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

GROUPS = {"projects": {"progress"}, "study": {"doneWhen"}, "activities": {"category", "dueAt"}}
STATES = {"projects": {"active", "pending", "archived"}, "study": {"suggested"}, "activities": {"open", "pending", "archived"}}
LABELS = {"active":"进行中", "pending":"待核", "archived":"已归档", "open":"进行中"}
CATEGORIES = {"deadline":"成员提交截止", "notice":"正式通知", "internal":"内部计划"}
TZ = timezone(timedelta(hours=8))


def unique(pairs):
    out = {}
    for k,v in pairs:
        if k in out: raise ValueError("重复字段")
        out[k]=v
    return out


def day(s):
    if not isinstance(s,str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}",s): raise ValueError("日期格式")
    return date.fromisoformat(s)


def validate(data):
    if not isinstance(data,dict) or type(data.get("schemaVersion")) is not int or data["schemaVersion"]!=1:
        raise ValueError("不支持的日报版本")
    if set(data)!={"schemaVersion","reviewedOn",*GROUPS}: raise ValueError("根字段不符")
    reviewed=day(data["reviewedOn"])
    if reviewed>datetime.now(TZ).date(): raise ValueError("核对日期在未来")
    for group,extra in GROUPS.items():
        rows=data[group]; seen=set()
        if not isinstance(rows,list) or not 1<=len(rows)<=(3 if group=="study" else 150): raise ValueError("分组数量不符")
        for row in rows:
            if not isinstance(row,dict) or set(row)!={"id","title","status","next","source","updatedOn"}|extra: raise ValueError("卡片字段不符")
            for field,limit in (("id",80),("title",90),("next",350),("source",280),("status",12),("progress",350),("doneWhen",220)):
                if field not in row: continue
                value=row[field]
                if not isinstance(value,str) or not 0<len(value)<=limit or value!=value.strip() or any(ord(c)<32 for c in value): raise ValueError("卡片文本不符")
                # JSON escapes can encode an isolated surrogate even in a UTF-8 file.
                value.encode("utf8")
            key=row["id"]
            if not re.fullmatch(r"[a-z0-9][a-z0-9:_-]*",key) or key in seen: raise ValueError("分组内 ID 无效或重复")
            seen.add(key)
            if row["status"] not in STATES[group] or day(row["updatedOn"])>reviewed: raise ValueError("核对状态不符")
            source=row["source"]
            if not source.startswith("wiki/") or not source.endswith(".md") or any(s in ("",".","..") for s in source.split("/")) or re.search(r"[\\:?%]",source): raise ValueError("来源路径不符")
            if group=="activities":
                if not isinstance(row["category"],str) or row["category"] not in CATEGORIES: raise ValueError("事项类别不符")
                due=row["dueAt"]
                if due is not None:
                    if not isinstance(due,str) or not re.fullmatch(r"[0-9-]{10}T[0-9]{2}:[0-9]{2}:00\+08:00",due): raise ValueError("截止时间不符")
                    datetime.fromisoformat(due)
    return data


def read_packet(root):
    try:
        with (root/".zhixing-local/daily.json").open("rb") as f: raw=f.read(262145)
        if len(raw)>262144:raise ValueError("文件过大")
        return validate(json.loads(raw.decode("utf8"),object_pairs_hook=unique)), ""
    except FileNotFoundError: return None, "未找到本地日报"
    except (ValueError,OSError,RecursionError): return None, "日报无法读取、校验失败或版本不支持"


def facts(section, rows):
    # A study card's position is its priority. Other sections use stable IDs.
    values = [{k:v for k,v in row.items() if k != "updatedOn"} for row in rows]
    return values if section == "study" else sorted(values, key=lambda row:row["id"])


def outcome(prior_day, new_day, changed, prior_status):
    if not prior_day:
        return "first"
    if changed:
        return "changed"
    if new_day != prior_day:
        return "unchanged"
    # A second snapshot or refresh has no new evidence about that review.
    # An older installation has no recorded outcome for its existing review.
    return prior_status


def load(root,cache):
    with closing(sqlite3.connect(cache,timeout=8)) as db,db:
        db.execute("CREATE TABLE IF NOT EXISTS review (singleton INTEGER PRIMARY KEY, day TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS cards (section TEXT,id TEXT,position INTEGER,body TEXT NOT NULL,PRIMARY KEY(section,id))")
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS review_outcomes (singleton INTEGER PRIMARY KEY, overall TEXT NOT NULL, study TEXT NOT NULL)")
        # Read the atomically replaced file after taking the lock. Simultaneous
        # readers must not apply same-day packets in reverse order.
        fresh, issue = read_packet(root)
        prev=db.execute("SELECT day FROM review WHERE singleton=1").fetchone()
        reviewed=prev[0] if prev else ""
        recorded = db.execute("SELECT overall,study FROM review_outcomes WHERE singleton=1").fetchone()
        overall_status, study_status = recorded or ("", "")
        if fresh and fresh["reviewedOn"]<reviewed: fresh,issue=None,"收到较早的核对日期"
        if fresh:
            incoming = {(group, row["id"]) for group in ("projects", "activities") for row in fresh[group]}
            existing = db.execute("SELECT section,id FROM cards WHERE section IN ('projects','activities')")
            missing = sorted(set(existing) - incoming)
            if missing:
                labels = {"projects": "项目", "activities": "事项"}
                issue = "日报缺少已登记卡片：" + "、".join(f"{labels[g]} {key}" for g,key in missing)
                fresh = None
        if fresh:
            previous_rows = {section:[] for section in GROUPS}
            for section, body in db.execute("SELECT section,body FROM cards ORDER BY section,position"):
                previous_rows[section].append(json.loads(body))
            changed = {g for g in GROUPS if facts(g, fresh[g]) != facts(g, previous_rows[g])}
            new_day = fresh["reviewedOn"]
            overall_status = outcome(reviewed, new_day, bool(changed), overall_status)
            study_status = outcome(reviewed, new_day, "study" in changed, study_status)
            if recorded != (overall_status, study_status):
                db.execute("INSERT OR REPLACE INTO review_outcomes VALUES(1,?,?)", (overall_status, study_status))
            reviewed = new_day
            for group in GROUPS:
                rows=fresh[group]
                db.executemany("""INSERT INTO cards VALUES(?,?,?,?) ON CONFLICT(section,id) DO UPDATE
                    SET position=excluded.position,body=excluded.body WHERE position!=excluded.position OR body!=excluded.body""",
                    [(group,row["id"],i,json.dumps(row,ensure_ascii=False,sort_keys=True)) for i,row in enumerate(rows)])
                db.execute("DELETE FROM cards WHERE section=? AND id NOT IN ("+",".join("?" for _ in rows)+")",[group,*[x["id"] for x in rows]])
            if prev!=(reviewed,):db.execute("INSERT OR REPLACE INTO review VALUES(1,?)",(reviewed,))
        else:
            overall_status = study_status = "cached" if reviewed else "unavailable"
        result={"reviewedOn":reviewed,"issue":issue,"reviewStatus":overall_status,
                "studyReviewStatus":study_status,**{g:[] for g in GROUPS}}
        for group,text in db.execute("SELECT section,body FROM cards ORDER BY section,position"):
            row=json.loads(text)
            candidate=root/row["source"]
            try: row["sourceAvailable"]=candidate.resolve().is_relative_to(root.resolve()/"wiki") and candidate.is_file()
            except (OSError,RuntimeError):row["sourceAvailable"]=False
            result[group].append(row)
        return result


def activity_fields(review, overrides):
    due = review["dueAt"] or ""
    fields = dict(title=review["title"], category=CATEGORIES[review["category"]],
                  status=LABELS[review["status"]], next=review["next"],
                  archived=review["status"]=="archived", date=due[:10], time=due[11:16],
                  until="", timing="")
    fields.update(overrides)
    if not fields["date"]:
        fields["time"] = ""
    return fields


def update_shared_activities(rows, reviews, manual):
    """Carry confirmed lifecycle and timing to previously shared IDs, before journaling."""
    from station_records import is_cloud_row
    by_id = {review["id"]:review for review in reviews}
    for row in rows:
        review = by_id.get(row["id"])
        if review is None or not is_cloud_row("activities", row):
            continue
        fields = activity_fields(review, manual.get(row["id"], {}))
        for key in ("category", "archived", "status", "date", "time", "until", "timing"):
            row[key] = fields[key]


def projection(state,packet,manual):
    projects={p["id"]:dict(p) for p in state["projects"]}
    for w in packet["projects"]:
        p=projects.setdefault(w["id"],{"id":w["id"],"name":w["title"],"field":"Wiki 项目","wikiOnly":True})
        p.update(wikiReview=w,phase=LABELS[w["status"]],description=w["progress"],next=w["next"],date=w["updatedOn"])
    activities={a["id"]:dict(a) for a in state["activities"]}
    for w in packet["activities"]:
        a=activities.setdefault(w["id"],{"id":w["id"],"group":"电科协","owner":"","wikiOnly":True})
        a.update(activity_fields(w, manual.get(w["id"], {})))
        a["wikiReview"] = w
    for a in activities.values():
        if "revision" in a:
            # A daily update can change the form without changing the base revision.
            keys = ("title", "category", "date", "time", "until", "timing", "status", "next", "archived")
            visible = json.dumps([a.get(k) for k in keys], ensure_ascii=False)
            a["editToken"] = hashlib.sha256(visible.encode("utf8")).hexdigest()
    return dict(packet,projects=list(projects.values()),activities=list(activities.values()))
