import csv
import hashlib
import io
import json
import os
import re
import sqlite3
import threading
from contextlib import closing
from datetime import date
from pathlib import Path
from uuid import UUID, uuid4

import station_records
from sources import PERSONAL, RECORDS, REVIEW, now, project_dir

LOCK = threading.RLock()
CHAT_DB = Path.home() / ".codex/state_5.sqlite"


def connect():
    db=sqlite3.connect(PERSONAL,timeout=10)
    db.row_factory=sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def initialize():
    with closing(connect()) as db, db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS chats (
          project TEXT, id TEXT, title TEXT, tag TEXT, cwd TEXT, main INTEGER NOT NULL DEFAULT 0,
          last_open TEXT, PRIMARY KEY(project,id));
        CREATE UNIQUE INDEX IF NOT EXISTS primary_chat ON chats(project) WHERE main=1;
        CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, due TEXT NOT NULL DEFAULT '',
          done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0,1)), created TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS imports (hash TEXT PRIMARY KEY, name TEXT, original TEXT, imported TEXT);
        CREATE TABLE IF NOT EXISTS events (signature TEXT PRIMARY KEY, source TEXT REFERENCES imports(hash), payload TEXT);
        """)
        station_records.initialize(db)


def cloud_history_page(page, through):
    """Read a stable ascending slice of public changes pinned to a known high-water mark."""
    if type(page) is not int or type(through) is not int or min(page,through)<0 or through>=2**63:
        raise ValueError("无效的变更页或版本。")
    first=page*16+1
    if first>through:
        return []
    with closing(connect()) as db:
        return [dict(json.loads(raw),seq=seq) for seq,raw in db.execute(
            "SELECT seq,payload FROM record_feed WHERE scope='cloud' AND seq BETWEEN ? AND ? ORDER BY seq",
            (first,min(first+15,through)))]


def tasks(db=None):
    if db is None:
        with closing(connect()) as conn:
            return tasks(conn)
    return [dict(r) for r in db.execute(
        "SELECT id,title,due,done FROM tasks ORDER BY done,due='',due,created,id")]


def _task_snapshot(db):
    rows = tasks(db)
    station_records.reconcile(db, {"tasks": rows}, now(), tasks_only=True)
    return rows


def _write_task(db, data):
    """Check the version, mutate the row and journal both scopes under a single writer lock."""
    ident = str(UUID(str(data.get("id", ""))))
    action = data.get("action")
    expected = data.get("expectedRevision")
    if "expectedRevision" in data and (type(expected) is not int or not 1 <= expected < 2**63):
        raise ValueError("请先加载最新的待办版本。")
    rows = _task_snapshot(db)
    row = next((item for item in rows if item["id"] == ident), None)
    if action == "add":
        title = str(data.get("title") or "").strip()
        due = str(data.get("due") or "").strip()
        if not 1 <= len(title) <= 120:
            raise ValueError("事项名称需要 1 至 120 个字。")
        if due:
            try:
                due = date.fromisoformat(due).isoformat()
            except ValueError:
                raise ValueError("请填写有效的截止日期。") from None
        if row:
            if (row["title"], row["due"]) != (title, due):
                raise station_records.RevisionConflict("待办编号已用于其他内容，请核对后重试。")
            return dict(tasks=rows, changed=False, revision=row["revision"])
        db.execute("INSERT INTO tasks(id,title,due,created) VALUES(?,?,?,?)", (ident,title,due,now()))
        rows = _task_snapshot(db)
        revision = next(item["revision"] for item in rows if item["id"] == ident)
        return dict(tasks=rows, changed=True, revision=revision)

    if action not in ("set", "undo") or (action == "set" and type(data.get("done")) is not bool):
        raise ValueError("未知的待办操作。")
    if action == "undo" and expected is None:
        raise ValueError("撤销需要待办的保存版本。")
    op_id = str(UUID(str(data["opId"]))) if "opId" in data else str(uuid4())
    requested = int(data["done"]) if action == "set" else None
    if not row:
        raise station_records.RevisionConflict("待办已移除，请刷新后核对。")
    current = row["revision"]
    receipt = db.execute("SELECT * FROM task_operations WHERE op_id=?", (op_id,)).fetchone()
    if receipt:
        if ((ident,action,expected,requested) != tuple(receipt[k] for k in ("task_id","action","expected","done"))
                or receipt["revision"] != current):
            raise station_records.RevisionConflict("待办或操作内容已变化，请刷新后核对。")
        response = dict(tasks=rows, changed=False, revision=current, duplicate=True)
        if action == "set" and receipt["prior"] != requested:
            response["undo"] = dict(action="undo", id=ident, expectedRevision=current)
        return response
    if expected is not None and current != expected:
        raise station_records.RevisionConflict("待办已在别处修改，未覆盖新版本。请刷新后核对。")
    if action == "undo":
        # Restore only the prior value of the very write that created this revision.
        prior = db.execute("""SELECT prior FROM task_operations WHERE task_id=? AND revision=?
                              AND action='set' AND prior<>done""", (ident,current)).fetchone()
        if not prior:
            raise station_records.RevisionConflict("该版本没有可撤销的状态修改，请刷新后核对。")
        desired = prior["prior"]
    else:
        desired = requested
    changed = desired != row["done"]
    if changed:
        db.execute("UPDATE tasks SET done=? WHERE id=?", (desired,ident))
        rows = _task_snapshot(db)
    revision = next(item["revision"] for item in rows if item["id"] == ident)
    db.execute("INSERT INTO task_operations VALUES(?,?,?,?,?,?,?)",
               (op_id,ident,action,expected,requested,row["done"],revision))
    result = dict(tasks=rows, changed=changed, revision=revision)
    if action == "set" and changed:
        result["undo"] = dict(action="undo", id=ident, expectedRevision=revision)
    return result


def update_task(data):
    with LOCK, closing(connect()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        result = _write_task(db, data)
    if result["changed"]:
        # The transaction has committed. Reporting a failed backup as a failed
        # write would encourage a second submission and suppress publication.
        try:
            backup()
        except (OSError, sqlite3.Error):
            result["warning"] = "本机备份失败，请稍后重试备份。"
    return result


def backup():
    with LOCK:
        dest=RECORDS/"backups"
        dest.mkdir(exist_ok=True)
        target=dest/(now()[:10]+".sqlite3")
        temporary=target.with_suffix(".tmp")
        with closing(connect()) as src, closing(sqlite3.connect(temporary)) as out:
            src.backup(out)
        os.replace(temporary,target)
        for old in sorted(dest.glob("????-??-??.sqlite3"))[:-14]:
            old.unlink()
        return str(target)


def normalize(cwd):
    return os.path.normcase(os.path.normpath(str(cwd).removeprefix("\\\\?\\")))


def chat_id(value):
    match=re.fullmatch(r"(?:codex://threads/)?([0-9a-fA-F-]{36})/?",str(value).strip())
    if not match:
        raise ValueError("请粘贴 Codex 本地对话链接（codex://threads/…）或对话 ID。")
    return str(UUID(match[1]))


def catalog(project, ident=None):
    # Read only routing metadata. Never query messages, previews or rollouts.
    try:
        with closing(sqlite3.connect(CHAT_DB.as_uri()+"?mode=ro",uri=True,timeout=2)) as db:
            db.row_factory=sqlite3.Row
            cols="id, COALESCE(NULLIF(name,''),substr(title,1,90)) AS title, cwd, archived"
            if ident:
                return [dict(r) for r in db.execute("SELECT "+cols+" FROM threads WHERE id=? AND agent_path IS NULL", (ident,))]
            path=str(project_dir(project))
            return [dict(r) for r in db.execute("SELECT "+cols+" FROM threads WHERE cwd COLLATE NOCASE IN (?,?) AND archived=0 AND agent_path IS NULL ORDER BY updated_at DESC",
                                                (path,"\\\\?\\"+path))]
    except sqlite3.Error as exc:
        raise ValueError("本机 Codex 对话目录暂时无法读取，请确认桌面端可用后重试。") from exc


def bindings(project):
    with closing(connect()) as db:
        rows = [dict(r) for r in db.execute("SELECT * FROM chats WHERE project=? ORDER BY main DESC,last_open DESC,title",(project,))]
    for row in rows:
        row["issue"]=""
        try:
            actual=catalog(project,row["id"])
            if not actual or actual[0]["archived"]:
                row["issue"]="对话已移除或归档，请重新绑定"
            elif normalize(actual[0]["cwd"])!=normalize(row["cwd"]):
                row["issue"]="对话目录已变更，请重新绑定"
        except ValueError:
            row["issue"]="本机目录暂时无法核实，请重试或重新绑定"
    return rows


def change_chat(project,data):
    ident=chat_id(data["id"])
    action=data["action"]
    with LOCK, closing(connect()) as db, db:
        if action=="remove":
            db.execute("DELETE FROM chats WHERE project=? AND id=?",(project,ident))
        else:
            found=catalog(project,ident)
            if not found or found[0]["archived"]:
                raise ValueError("本机未找到可用的这条对话，请选择当前对话或重新绑定。")
            row=found[0]
            if data.get("main") or not db.execute("SELECT 1 FROM chats WHERE project=?",(project,)).fetchone():
                db.execute("UPDATE chats SET main=0 WHERE project=?",(project,))
                main=1
            else:
                prev=db.execute("SELECT main FROM chats WHERE project=? AND id=?",(project,ident)).fetchone()
                main=prev["main"] if prev else 0
            db.execute("""INSERT INTO chats(project,id,title,tag,cwd,main) VALUES(?,?,?,?,?,?)
                    ON CONFLICT(project,id) DO UPDATE SET title=excluded.title,tag=excluded.tag,cwd=excluded.cwd,main=excluded.main""",
                       (project,ident,str(data.get("title") or row["title"] or ident)[:96],str(data.get("tag",""))[:32],row["cwd"],main))
    backup()


def used(project,ident):
    with closing(connect()) as db, db:
        db.execute("UPDATE chats SET last_open=? WHERE project=? AND id=?",(now(),project,ident))
    backup()


def parse_import(name,original,from_date=None):
    from_date = from_date or REVIEW["fromDate"]
    if not isinstance(original,str) or len(original.encode("utf8"))>400000 or not str(name).lower().endswith(".csv"):
        raise ValueError("请选择不超过 400 KB 的 UTF-8 CSV。")
    reader=csv.DictReader(io.StringIO(original.lstrip("\ufeff")))
    fields={"日期","事项","类别","开始","结束","地点"}
    if not fields.issubset(reader.fieldnames or []):
        raise ValueError("CSV 表头应包括 日期、事项、类别、开始、结束、地点。")
    rows=[]
    for r in reader:
        if not any(r.values()):
            continue
        try:
            day=date.fromisoformat(r["日期"].strip()).isoformat()
            if day < from_date:
                continue
            title=r["事项"].strip()
            kind=r["类别"].strip()
            start,end=r["开始"].strip(),r["结束"].strip()
            if not title or not kind or not all(re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d",v) for v in (start,end)) or end<=start:
                raise ValueError
            row=dict(date=day,title=title,kind=kind,start=start,end=end,place=r["地点"].strip(),locator=f"CSV 第{reader.line_num}行",status="手动核对导入")
            external=(r.get("事项编号") or "").strip().removeprefix("csv:")
            if external:
                if not re.fullmatch(r"[A-Za-z0-9_.:-]{1,96}",external):
                    raise ValueError
                row["externalId"]=external
            rows.append(row)
        except (AttributeError,TypeError,ValueError):
            raise ValueError(f"第 {reader.line_num} 行有误，请核对日期、事项、类别、HH:MM 开始及结束时间。") from None
    if not rows:
        raise ValueError(f"文件没有 {from_date} 起的日程记录。")
    return rows


def import_identity(row):
    return tuple(row[k] for k in ("title","date","kind","start","end","place"))


def proposed_import(db,name,rows):
    existing={}
    same_content={}
    candidates={}
    for sig,payload,filename in db.execute("SELECT signature,payload,name FROM events JOIN imports ON source=hash"):
        row=json.loads(payload)
        existing[sig]=row
        same_content.setdefault(import_identity(row),sig)
        candidates.setdefault((filename,row["title"],row["kind"]),[]).append((sig,row))
    version=hashlib.sha256(station_records.encoded(existing).encode()).hexdigest()
    prepared=[]
    seen=set()
    for item in rows:
        row=dict(item)
        external=row.pop("externalId","")
        key=import_identity(row)
        sig=external or same_content.get(key)
        if sig is None:
            plausible=[s for s,r in candidates.get((Path(name).name,row["title"],row["kind"]),[])
                       if r["date"]==row["date"] or r["locator"]==row["locator"]]
            if plausible:
                options="、".join("csv:"+s for s in plausible[:3])
                raise ValueError(f"{row['locator']} 可能在修订既有事项。请添加「事项编号」列，沿用 {options} 或给新增场次一个新编号。")
            # Previous 1.x entries used precisely this digest. IDs survive migration without rewriting old rows.
            sig=hashlib.sha256(json.dumps(key,ensure_ascii=False).encode()).hexdigest()
        if sig in seen:
            if external:
                raise ValueError(f"{row['locator']} 事项编号重复。")
            continue
        seen.add(sig)
        prior=existing.get(sig)
        action="added" if prior is None else "unchanged" if import_identity(prior)==key else "updated"
        prepared.append((sig,row,action))
    return prepared,version


def preview_import(name,original,from_date=None):
    rows=parse_import(name,original,from_date)
    with closing(connect()) as db:
        proposed,version=proposed_import(db,name,rows)
    return [dict(r,id="csv:"+sig,importAction=action,confirmation=version) for sig,r,action in proposed]


def import_events(name,original,from_date=None,confirmation=None):
    rows=parse_import(name,original,from_date)
    digest=hashlib.sha256(original.encode()).hexdigest()
    added=updated=0
    with LOCK, closing(connect()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM imports WHERE hash=?",(digest,)).fetchone():
            return dict(added=0,updated=0)
        proposed,version=proposed_import(db,name,rows)
        if confirmation is not None and confirmation!=version:
            raise station_records.RevisionConflict("日程在预览后发生变化，请重新选择文件核对。")
        db.execute("INSERT INTO imports VALUES(?,?,?,?)",(digest,Path(name).name,original,now()))
        for sig,row,action in proposed:
            if action=="unchanged":
                continue
            db.execute("""INSERT INTO events(signature,source,payload) VALUES(?,?,?)
                       ON CONFLICT(signature) DO UPDATE SET source=excluded.source,payload=excluded.payload""",
                       (sig,digest,json.dumps(row,ensure_ascii=False)))
            if action=="updated":
                updated+=1
                # The newly confirmed CSV supersedes earlier manual field overrides for this imported event.
                db.execute("DELETE FROM record_overrides WHERE domain='events' AND id=?",("csv:"+sig,))
            else:
                added+=1
    backup()
    return dict(added=added,updated=updated)


def personal_schedule(from_date=None):
    first=from_date or REVIEW["fromDate"]
    with closing(connect()) as db:
        rows=[dict(payload,id="csv:"+r["signature"],source=r["source"]) for r in db.execute("SELECT signature,source,payload FROM events")
              if (payload := json.loads(r["payload"]))["date"] >= first]
        refs={r["hash"]:dict(label=r["name"],locator="保存在本机的导入原件",status="手动核对导入",reviewed=r["imported"][:10]) for r in db.execute("SELECT hash,name,imported FROM imports")}
    return rows,refs
