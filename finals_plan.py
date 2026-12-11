"""Read the separate Wiki finals package. The installed binary contains no semester syllabus."""
import argparse
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
from urllib.parse import urlsplit
from datetime import datetime

from workstation_paths import WIKI
from wiki_daily import TZ, day, unique

LIMIT = 256 * 1024
FIELDS = {"id", "title", "kind", "status", "examDate", "examTime", "examEnd", "place",
          "reviewDate", "action", "scope", "source", "detailSource"}
ROOT_FIELDS = {"schemaVersion", "term", "reviewedOn", "subjects"}


def read_bytes(path):
    with path.open("rb") as stream:
        raw = stream.read(LIMIT + 1)
    if len(raw) > LIMIT:
        raise ValueError("期末包过大")
    return raw


def revision(raw):
    return hashlib.sha256(raw).hexdigest() if raw is not None else "missing"


def text(value, limit):
    return isinstance(value, str) and 0 < len(value) <= limit and value.strip() == value and all(ord(c) >= 32 for c in value)


def validate(raw, wiki):
    packet = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    if not isinstance(packet, dict) or set(packet) != ROOT_FIELDS or type(packet["schemaVersion"]) is not int or packet["schemaVersion"] != 1:
        raise ValueError("期末包版本或根字段不符")
    if not re.fullmatch(r"[0-9]{4}-[0-9]{4}-[12]", packet["term"]) or day(packet["reviewedOn"]) > datetime.now(TZ).date():
        raise ValueError("学期或核对日期不符")
    rows = packet["subjects"]
    if not isinstance(rows, list) or len(rows) > 80:
        raise ValueError("科目列表不符")
    ids = set()
    for row in rows:
        if not isinstance(row, dict) or set(row) - {"templateUrl"} != FIELDS:
            raise ValueError("期末卡字段不符")
        if not re.fullmatch(r"[a-z0-9][a-z0-9:_-]{0,79}", row["id"]) or row["id"] in ids:
            raise ValueError("科目 ID 无效或重复")
        ids.add(row["id"])
        if "templateUrl" in row:
            link = urlsplit(row["templateUrl"])
            if link.scheme != "https" or not link.hostname or link.username or link.password or not text(row["templateUrl"],500):
                raise ValueError("模板链接无效")
        if row["status"] not in ("active","archived") or not text(row["title"],90) or not text(row["kind"],32) or not text(row["action"],500):
            raise ValueError("科目状态或文本不符")
        if not isinstance(row["scope"],list) or len(row["scope"])>20 or any(not text(v,600) for v in row["scope"]):
            raise ValueError("范围条目无效")
        for key in ("examDate","reviewDate"):
            if row[key] is not None:
                day(row[key])
        for key in ("examTime","examEnd"):
            if row[key] is not None and (not row["examDate"] or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d",row[key])):
                raise ValueError("考试时刻无效")
        if row["examEnd"] and (not row["examTime"] or row["examTime"] >= row["examEnd"]):
            raise ValueError("考试起止不符")
        if row["place"] is not None and not text(row["place"],100):
            raise ValueError("考场字段无效")
        for key in ("source","detailSource"):
            path = row[key]
            if key == "detailSource" and path is None:
                continue
            if not text(path,280) or not path.startswith(("wiki/","raw/40-Learning/")) or not path.endswith(".md") or re.search(r"[\\:%?#]",path) or any(part in ("", ".", "..") for part in path.split("/")):
                raise ValueError("期末来源路径无效")
            permitted = wiki / ("wiki" if path.startswith("wiki/") else "raw/40-Learning")
            target = (wiki/path).resolve()
            if not target.is_relative_to(permitted.resolve()) or not target.is_file():
                raise ValueError("期末来源不可用")
    return packet


def database(path):
    db = sqlite3.connect(path, timeout=10)
    db.executescript("""
        CREATE TABLE IF NOT EXISTS finals_cache (singleton INTEGER PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS reviewed_subjects (term TEXT, id TEXT, PRIMARY KEY(term,id));
        CREATE TABLE IF NOT EXISTS wiki_baselines (section TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS wiki_updates (seq INTEGER PRIMARY KEY, at TEXT, section TEXT, item TEXT, title TEXT, change TEXT);
    """)
    return db


def track(db, section, rows, fields):
    current = {r["id"]:{k:r.get(k) for k in fields} for r in rows}
    previous = db.execute("SELECT body FROM wiki_baselines WHERE section=?", (section,)).fetchone()
    before = json.loads(previous[0]) if previous else {}
    if previous and current == before:
        return
    if previous:
        stamp = datetime.now(TZ).isoformat(timespec="minutes")
        for key in dict.fromkeys([*current, *before]):
            old, new = before.get(key), current.get(key)
            if old == new:
                continue
            if new is None:
                why = "移出清单"
            elif old is None:
                why = "新增"
            elif old.get("status") != new.get("status"):
                why = "已归档" if new["status"]=="archived" else "状态已更新"
            elif old.get("scope") != new.get("scope"):
                why = "复习范围已更新"
            elif any(old.get(k)!=new.get(k) for k in ("examDate","examTime","examEnd","place")):
                why = "考试安排已更新"
            else:
                why = "内容已更新"
            db.execute("INSERT INTO wiki_updates(at,section,item,title,change) VALUES(?,?,?,?,?)",
                       (stamp,section,key,(new or old)["title"],why))
    db.execute("INSERT OR REPLACE INTO wiki_baselines VALUES(?,?)",(section,json.dumps(current,ensure_ascii=False)))
    db.execute("DELETE FROM wiki_updates WHERE seq <= (SELECT max(seq)-40 FROM wiki_updates)")


def load(wiki, cache, daily):
    with closing(database(cache)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        try:
            fresh = validate(read_bytes(wiki/".zhixing-local/finals.json"),wiki)
            issue = ""
        except (OSError, ValueError, TypeError, RecursionError):
            fresh, issue = None, "期末包未找到、来源不可用或校验失败"
        cached = db.execute("SELECT body FROM finals_cache WHERE singleton=1").fetchone()
        packet = json.loads(cached[0]) if cached else {}
        if fresh is not None and fresh["reviewedOn"] < packet.get("reviewedOn",""):
            fresh, issue = None, "收到较早的期末核对日期"
        if fresh is not None:
            if fresh != packet:
                db.execute("INSERT OR REPLACE INTO finals_cache VALUES(1,?)",(json.dumps(fresh,ensure_ascii=False),))
            packet = fresh
            track(db,"期末/"+packet["term"],packet["subjects"],("title","status","kind","scope","action","examDate","examTime","examEnd","place","reviewDate","templateUrl"))
        if daily.get("reviewedOn") and not daily.get("issue"):
            track(db,"项目",daily["projects"],("title","status","progress","next"))
        reviewed = {r[0] for r in db.execute("SELECT id FROM reviewed_subjects WHERE term=?", (packet.get("term",""),))}
        changes = [dict(at=a,section=s,id=i,title=t,change=c) for a,s,i,t,c in db.execute(
            "SELECT at,section,item,title,change FROM wiki_updates ORDER BY seq DESC LIMIT 12")]
    return dict(term=packet.get("term",""),reviewedOn=packet.get("reviewedOn",""),issue=issue,
                subjects=[dict(r,reviewed=r["id"] in reviewed) for r in packet.get("subjects",[]) if r["status"]=="active"],
                changes=changes)


def set_reviewed(cache, term, ident, checked):
    if type(checked) is not bool:
        raise ValueError("复习状态无效")
    with closing(database(cache)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        head = db.execute("SELECT body FROM finals_cache WHERE singleton=1").fetchone()
        packet = json.loads(head[0]) if head else {}
        if term != packet.get("term") or not any(r["id"]==ident and r["status"]=="active" for r in packet.get("subjects",[])):
            raise ValueError("科目清单已变化，请刷新")
        if checked:
            db.execute("INSERT OR IGNORE INTO reviewed_subjects VALUES(?,?)",(term,ident))
        else:
            db.execute("DELETE FROM reviewed_subjects WHERE term=? AND id=?",(term,ident))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wiki",type=Path,default=WIKI)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--base",action="store_true")
    mode.add_argument("--check",nargs="?",const="",metavar="FILE")
    mode.add_argument("--publish",type=Path,metavar="CANDIDATE")
    parser.add_argument("--expect-base")
    args=parser.parse_args()
    dest=args.wiki/".zhixing-local/finals.json"
    try:
        if args.base:
            print(revision(read_bytes(dest) if dest.exists() else None));return
        if args.check is not None:
            checked=validate(read_bytes(Path(args.check) if args.check else dest),args.wiki)
            print("OK",checked["reviewedOn"],len(checked["subjects"]));return
        raw=read_bytes(args.publish)
        new=validate(raw,args.wiki)
        if dest.parent.resolve()!=args.wiki.resolve()/".zhixing-local" or dest.is_symlink():
            raise ValueError("本地期末包目录发生重定向")
        dest.parent.mkdir(exist_ok=True)
        with closing(sqlite3.connect(dest.parent/"finals-publish-lock.sqlite3", timeout=10)) as db,db:
            db.execute("BEGIN IMMEDIATE")
            old=read_bytes(dest) if dest.exists() else None
            try:
                prior=json.loads(old) if old is not None else None
            except (ValueError,UnicodeError):
                prior=None
            if prior is not None and (not isinstance(prior,dict) or prior.get("schemaVersion")!=1):
                raise ValueError("已有期末包版本不兼容")
            if new==prior:
                print("Unchanged");return
            if revision(old)!=args.expect_base:
                raise ValueError("期末包已变化，请重新获取基准并合并")
            if prior and new["reviewedOn"]<prior["reviewedOn"]:
                raise ValueError("核对日期早于上一包")
            with tempfile.NamedTemporaryFile(dir=dest.parent,delete=False) as out:
                tmp=Path(out.name)
                try:
                    out.write(raw);out.flush();os.fsync(out.fileno())
                except BaseException:
                    out.close();tmp.unlink(missing_ok=True);raise
            try:
                os.replace(tmp,dest)
            finally:
                tmp.unlink(missing_ok=True)
            print("Published")
    except (ValueError,TypeError,OSError,sqlite3.Error,RecursionError) as exc:
        parser.exit(1,f"{exc}\n")


if __name__=="__main__":
    main()

