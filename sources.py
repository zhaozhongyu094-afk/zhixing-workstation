from __future__ import annotations

import csv
import hashlib
import json
import os
import re
import sqlite3
import subprocess
import sys
from collections import defaultdict
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

ASSETS = Path(__file__).resolve().parent / "static"
ROOT = Path(__file__).resolve().parent
if getattr(sys, "frozen", False):
    install_dir = Path(sys.executable).resolve().parent
    ROOT = install_dir if (install_dir / "reviewed.json").is_file() else Path("F:/00_我的工作台/学习工作站")
WIKI = Path("F:/my-wiki")
REVIEW = json.loads((ROOT / "reviewed.json").read_text(encoding="utf8"))
FIRST = date.fromisoformat(REVIEW["semesterStart"])
TZ = timezone(timedelta(hours=8))
PROJECTS = {
    "sea": ("水声信号提取", "水声工程", "Underwater_Acoustics", "水声工程 —", "水声工程-摘要", "Bioacoustic_Signal_Extraction/Study/README.md"),
    "ris": ("RIS 通信算法", "通信算法", "RIS-Factorized-Ladmm", "大创-通信算法优化 —", "RIS因子化LADMM-摘要", "RESEARCH_CHECKPOINT.md"),
    "inc": ("智能恒温箱", "嵌入式系统", "Smart_Incubator", "小智AI嵌入式 —", "Smart_Incubator-摘要", "README.md"),
    "wiki": ("个人知识库", "知识管理", "my-wiki", "", "", "wiki/index.md"),
    "loop": ("LoopLab", "嵌入式工具", "LoopLab", "LoopLab 嵌入式实验工作台", "LoopLab-摘要", "README.md"),
    "eta": ("电子科技协会", "培训与赛事", "Electronic_Technology_Association", "电子科技协会", "电子科技协会科技部-摘要", ""),
    "gray": ("灰度传感器", "嵌入式系统", "Gray_Sensor", "灰度传感器", "", ""),
    "drv": ("DRV8701 双路电驱板", "电机驱动", "DRV8701", "DRV8701", "DRV8701-摘要", ""),
    "digital": ("数电实验", "课程实验", "Digital_Electronics_Lab", "", "digital-electronics-stage-quiz-summary", ""),
}
TRACE = Path("F:/Underwater_Acoustics/Bioacoustic_Signal_Extraction/Study/Foundations/Whistle_Example/four_methods.csv")
RECORDS = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "StudyWorkbench"
RECORDS.mkdir(parents=True, exist_ok=True)
DIARY_PREVIEW = os.environ.get("ZHIXING_DIARY_PREVIEW")=="1" or Path(sys.executable).stem=="知行工作站-日记验收"
if DIARY_PREVIEW:
    RECORDS=RECORDS.parent/"StudyWorkbenchDiaryPreview"/"workstation"
    RECORDS.mkdir(parents=True,exist_ok=True)
PERSONAL = RECORDS / "personal.sqlite3"
INDEX = RECORDS / "wiki-index.sqlite3"


def now():
    return datetime.now(TZ).isoformat(timespec="seconds")


def project_dir(key):
    return Path("F:/") / PROJECTS[key][2]


def read_text(path):
    return path.read_text(encoding="utf-8-sig")


def plain(s):
    s = re.sub(r"\[\[([^]|]+)\|([^]]+)\]\]", r"\2", s)
    s = re.sub(r"\[\[([^]]+)\]\]", r"\1", s)
    return re.sub(r"\[([^]]+)\]\([^)]+\)", r"\1", s).replace("**", "").replace(chr(96), "").strip()


def table_rows(body, heading):
    section = next((v for v in re.split(r"(?m)^#{2,3} ", body) if v.startswith(heading)), "")
    return [[plain(c) for c in line.strip("|").split("|")] for line in section.splitlines()
            if line.startswith("|") and "---" not in line][1:]


NOTE_ROOTS = ("wiki", "raw/40-Learning", "raw/10-Projects")


def knowledge():
    docs, issues = [], []
    if not (WIKI / "wiki/index.md").is_file():
        return [], [], [], ["知识库索引无法读取，请检查 F 盘和项目目录。"]
    with closing(sqlite3.connect(INDEX, timeout=15)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY, stamp TEXT, title TEXT, summary TEXT, updated TEXT)")
        db.execute("CREATE TABLE IF NOT EXISTS doc_bodies (path TEXT PRIMARY KEY, stamp TEXT, body TEXT NOT NULL)")
        stored = dict(db.execute("SELECT d.path,d.stamp FROM docs d JOIN doc_bodies b ON b.path=d.path AND b.stamp=d.stamp"))
        seen = set()
        for folder in NOTE_ROOTS:
            base = WIKI / folder
            for f in base.rglob("*.md"):
                rel = f.relative_to(WIKI).as_posix()
                seen.add(rel)
                try:
                    if not f.resolve().is_relative_to(base.resolve()):
                        raise OSError("笔记指向了范围外的文件")
                    st = f.stat()
                    stamp = f"2-{st.st_mtime_ns}-{st.st_size}"
                    if stamp == stored.get(rel):
                        continue
                    raw = read_text(f)
                    front = raw.split("---", 2)[1] if raw.startswith("---") and raw.count("---") >= 2 else ""
                    def field(name, fallback=""):
                        match = re.search(rf"(?m)^{name}:\s*([^\r\n]+)", front)
                        return match.group(1).strip().strip("'\"") if match else fallback
                    summary=field("description")
                    if not summary and field("type")=="learning-record":
                        topics=re.findall(r"(?m)^## ([^\r\n]+)",raw)
                        summary=" · ".join(plain(topic) for topic in topics[:2])
                    db.execute("INSERT OR REPLACE INTO docs(path,stamp,title,summary,updated) VALUES(?,?,?,?,?)",
                               (rel, stamp, field("title", f.stem), summary, field("updated", datetime.fromtimestamp(st.st_mtime,TZ).date().isoformat())))
                    db.execute("INSERT OR REPLACE INTO doc_bodies(path,stamp,body) VALUES(?,?,?)", (rel,stamp,raw))
                except (OSError, UnicodeError) as exc:
                    issues.append(f"{rel} 读取失败：{exc}")
                    db.execute("DELETE FROM docs WHERE path=?", (rel,))
        db.executemany("DELETE FROM docs WHERE path=?", [(p,) for p, in db.execute("SELECT path FROM docs") if p not in seen])
        db.execute("DELETE FROM doc_bodies WHERE path NOT IN (SELECT path FROM docs)")
        docs = [dict(path=p, title=t, summary=s, updated=u) for p,t,s,u in db.execute("SELECT path,title,summary,updated FROM docs ORDER BY updated DESC,title")]
    try:
        index = read_text(WIKI / "wiki/index.md")
    except (OSError, UnicodeError) as exc:
        issues.append(f"项目与学科学习索引读取失败：{exc}")
        index = ""
    return docs, table_rows(index, "在跟项目追踪"), table_rows(index, "学习科目追踪"), issues


def search_note_paths(query):
    with closing(sqlite3.connect(INDEX, timeout=15)) as db:
        rows = db.execute("""SELECT d.path FROM docs d JOIN doc_bodies b ON b.path=d.path WHERE instr(lower(title),lower(?))
            OR instr(lower(d.path),lower(?)) OR instr(lower(summary),lower(?)) OR instr(lower(body),lower(?))
            ORDER BY updated DESC,title""", (query,)*4)
        return [row[0] for row in rows]


def wiki_packet():
    docs, _, _, issues = knowledge()
    if issues or not docs:
        raise ValueError("完整笔记未能全部读取，请检查本机知识库后重试。")
    with closing(sqlite3.connect(INDEX, timeout=15)) as db:
        db.row_factory = sqlite3.Row
        notes = [dict(row) for row in db.execute("SELECT d.path,d.title,d.updated,d.summary,b.body FROM docs d LEFT JOIN doc_bodies b ON d.path=b.path AND d.stamp=b.stamp ORDER BY d.path")]
    if not notes or any(row["body"] is None for row in notes):
        raise ValueError("全文索引尚未就绪。")
    return dict(format="zhixing-wiki-v1", count=len(notes), documents=notes)


def git(path, *args, timeout=6):
    env = dict(os.environ, GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never", LC_ALL="C")
    result = subprocess.run(["git","-c","core.fsmonitor=false","-C",str(path),*args], capture_output=True,
                            encoding="utf-8",errors="replace",env=env,timeout=timeout,
                            creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
    if result.returncode:
        msg = re.sub(r"(https?://)[^/\s@]+@", r"\1", result.stderr.strip())
        if "not a git repository" in msg:
            raise ValueError("此目录未初始化 Git")
        raise ValueError(msg[:220] or "Git 读取失败")
    return result.stdout.rstrip("\r\n")


def git_info(path):
    try:
        branch = git(path,"branch","--show-current") or "分离 HEAD"
        sha = git(path,"rev-parse","--verify","HEAD")
        dirty = git(path,"status","--porcelain=v1","-z")
        # -z emits a second pathname for renames. Count each entry once.
        entries = iter(dirty.split("\0"))
        count = 0
        unresolved = []
        for line in entries:
            if line:
                count += 1
                if line[:2] in {"DD", "AU", "UD", "UA", "DU", "AA", "UU"}:
                    unresolved.append(line[3:])
                if "R" in line[:2] or "C" in line[:2]:
                    next(entries,None)
        remote = git(path,"remote").splitlines()
        upstream = git(path,"for-each-ref","--format=%(upstream:remotename)%09%(upstream:remoteref)",f"refs/heads/{branch}").strip().split("\t")
        tracking = len(upstream)==2 and upstream[0] in remote and upstream[1].startswith("refs/heads/")
        name = upstream[0] if tracking else (remote[0] if remote else "")
        url = git(path,"remote","get-url",name) if name else ""
        github = re.fullmatch(r"(?:https://(?:[^/@]+@)?github\.com/|git@github\.com:)([\w.-]+/[\w.-]+?)(?:\.git)?/?",url)
        return dict(branch=branch,sha=sha,changes=count,conflicts=unresolved,commit=git(path,"log","-1","--format=%cs · %s"),
                    github="https://github.com/"+github[1] if github else "", remote=name,
                    ref=upstream[1] if tracking else "", checked=now(),
                    remoteKey=hashlib.sha256((branch+"\0"+url+"\0"+str(upstream)).encode()).hexdigest())
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        return {"error":str(exc)}


def remote_state(path):
    info=git_info(path)
    stamp = {"checked":now(), "local":info.get("sha"), "remoteKey":info.get("remoteKey")}
    if not info.get("ref"):
        return dict(stamp,state=info.get("error","当前分支没有配置跟踪的远端分支"))
    try:
        raw=git(path,"ls-remote","--refs",info["remote"],info["ref"],timeout=12)
        tip=raw.split()[0] if raw else ""
        state = "远端分支不存在" if not tip else ("提交与远端一致" if tip==info["sha"] else "本地与远端提交不同")
        return dict(stamp,state=state,sha=tip)
    except (ValueError,OSError,subprocess.TimeoutExpired) as exc:
        return dict(stamp,state="远端未核实 · "+str(exc))


def source_info(review=None):
    review = REVIEW if review is None else review
    result = {}
    for key,(path,sha,label,locator) in review["sources"].items():
        try:
            valid = hashlib.sha256(Path(path).read_bytes()).hexdigest().upper() == sha
            status = "已核对原件" if valid else "原件有更新，待复核"
        except OSError:
            status = "原件无法读取，待复核"
        result[key] = dict(path=path,label=label,locator=locator,status=status,reviewed=review.get("sourceReviewDates", {}).get(key, review["reviewed"]))
    return result


def expand_weeks(rule):
    for part in rule.split(","):
        ends = [int(v) for v in part.split("-")]
        yield from range(ends[0],ends[-1]+1)


def day_for(week,weekday,first=FIRST):
    return (first + timedelta(weeks=week-1,days=weekday-1)).isoformat()


def record_key(review, section, anchor):
    # Older reviewed files predate explicit IDs. Their source anchors remain stable on a room/time edit.
    keys = review.get("recordIds", {}).get(section, {})
    token = keys.get(anchor) or section+"-"+hashlib.sha256(anchor.encode()).hexdigest()[:20]
    return review["semesterStart"]+":"+token


def course_series_ids(review):
    # Source reviewers may move one series to another weekday and period. Match unchanged
    # series first, then carry over the only unambiguous remaining series of the same subject.
    anchors=[f"{row[0]}|{row[1]}|{row[2]}" for row in review["courses"]]
    declared=review.get("recordIds",{}).get("courses",{})
    assigned={a:declared[a] for a in anchors if a in declared}
    used=set(assigned.values())
    remaining=defaultdict(set)
    for a,ident in declared.items():
        if ident not in used:
            remaining[a.rsplit("|",2)[0]].add(ident)
    unmatched=defaultdict(list)
    for a in dict.fromkeys(anchors):
        if a not in assigned:
            unmatched[a.rsplit("|",2)[0]].append(a)
    for subject,group in unmatched.items():
        candidates=remaining[subject]
        if candidates:
            if len(candidates)!=1 or len(group)!=1:
                raise ValueError(f"{subject} 有多个调整场次，请在 reviewed.json 的 recordIds.courses 核对原有系列编号。")
            assigned[group[0]]=next(iter(candidates))
    return [review["semesterStart"]+":"+assigned[a] if a in assigned else record_key(review,"courses",a)
            for a in anchors]


def events(sources,review=None):
    review = REVIEW if review is None else review
    semester = date.fromisoformat(review["semesterStart"])
    rows = []
    def add(ident, title, kind, week, weekday, source, **extra):
        day=day_for(week,weekday,semester)
        if day < review["fromDate"]:
            return
        evidence = [source]
        if "slot" in extra:
            evidence.append("bells")
            slot = extra["slot"]
            periods = review["periodTimes"][slot-1:slot+1]
            extra.update(start=periods[0][0], end=periods[-1][1], periods=periods)
        notices = []
        status=extra.pop("status","课表已核对")
        scope = review["labWeeks"].get(source)
        if scope:
            evidence.append("classes")
            if week not in expand_weeks(scope):
                status = "周次待核"
                notices.append(f"专用实验表列第{week}周；个人课表第2页该实验总周次为{scope}周。具体场次待核。")
        stale = any(sources[key]["status"]!="已核对原件" for key in [*evidence,"metal"])
        rows.append(dict(id=ident,title=title,kind=kind,date=day,week=week,source=source,sources=evidence,sourceWarnings=notices,
                         status="来源待复核" if stale else status, **extra))
    for series,(title,weekday,slot,weeks,place,teacher) in zip(course_series_ids(review),review["courses"]):
        for week in expand_weeks(weeks):
            add(series+f":w{week}",title,"理论课",week,weekday,"classes",slot=slot,place=place,teacher=teacher,
                locator=f"星期{'一二三四五六日'[weekday-1]}，第{slot}–{slot+1}节，第{weeks}周",
                status="上课地点待核" if title.startswith("体育3") else "课表已核对")
    for title,week,day,start,end,room,teacher,line in review["circuit"]:
        add(record_key(review,"circuit",str(line)),title,"电路实验",week,day,"circuit",start=start,end=end,place=room,teacher=teacher,locator=f"Sheet1 第{line}行 · 第1批")
    for title,week,day,start,end in review["digital"]:
        add(record_key(review,"digital",title),title,"数电实验",week,day,"digital",start=start,end=end,place="综A201",locator=f"{title} · 25水声01班")
    return rows


def conflicts(rows):
    by_day = defaultdict(list)
    for row in rows:
        row["warnings"]=list(row.get("sourceWarnings", []))
        row["transfers"]=[]
        by_day[row["date"]].append(row)
    for group in by_day.values():
        daily_conflicts(group)
        timed = sorted((r for r in group if r.get("start")), key=lambda r: r["start"])
        for first, second in zip(timed, timed[1:]):
            def minutes(value):
                hour, minute = map(int,value.split(":"))
                return hour*60 + minute
            gap = minutes(second["start"]) - minutes(first["end"])
            if 0 <= gap <= 15 and first.get("place") and second.get("place") and first["place"] != second["place"]:
                transfer = dict(minutes=gap, origin=first["place"], destination=second["place"],
                                first=first["title"], second=second["title"])
                first["transfers"].append(transfer)
                second["transfers"].append(transfer)


def daily_conflicts(rows):
    for i,a in enumerate(rows):
        for b in rows[i+1:]:
            intervals_a = a.get("periods") or [(a["start"], a["end"])]
            intervals_b = b.get("periods") or [(b["start"], b["end"])]
            clash = any(start_a < end_b and start_b < end_a
                        for start_a, end_a in intervals_a for start_b, end_b in intervals_b)
            label = "时间冲突"
            if clash:
                a["warnings"].append(f"{label} · {b['title']}")
                b["warnings"].append(f"{label} · {a['title']}")


def trace():
    try:
        with TRACE.open(encoding="utf-8-sig") as f:
            return [[float(r["time_s"]),*[float(r[k]) if r[k] else None for k in ("cnn_hz","continuity_hz")]] for r in csv.DictReader(f)]
    except (OSError,ValueError,KeyError):
        return []


def obsidian(rel):
    return "obsidian://open?vault="+quote(WIKI.name)+"&file="+quote(rel,safe="")
