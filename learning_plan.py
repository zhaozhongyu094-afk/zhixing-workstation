"""Read-only suggestions anchored to the next seven local calendar days."""
import hashlib
import re
import unicodedata
from datetime import date, timedelta

from station_records import ACADEMIC_KINDS

PROGRESS = "wiki/summaries/近期个人学习进度-摘要.md"
DIGITAL = "wiki/summaries/数字电子技术-第08课-同步时序分析状态化简与设计-摘要.md"
CIRCUIT = "wiki/summaries/电路-第14课-正弦量有效值与相量表示-摘要.md"
SEA = "wiki/summaries/水声工程-摘要.md"
FOURIER = "wiki/summaries/傅里叶变换-摘要.md"

# Explicit portable reading list. Only titles, update dates and short descriptions leave the local index.
PHONE_READING = (DIGITAL, CIRCUIT, SEA, FOURIER,
                 "wiki/summaries/数字电子技术-第07课-锁存器触发器与时序建模-摘要.md",
                 "wiki/summaries/数电实验02-数值比较器与3线8译码器-摘要.md",
                 "wiki/summaries/MATLAB信号分析-摘要.md")


def compact(text):
    return "".join(c for c in unicodedata.normalize("NFKC",text).casefold() if c.isalnum())


def matching_session(row, upcoming):
    subject, _, topic = row["title"].partition("·")
    subject = compact(subject)
    parts = re.findall(r"[a-z0-9]+|[^\W\d_a-z]+", unicodedata.normalize("NFKC",topic).casefold())
    labels = (subject,"数字电子") if subject == "数电" else (subject,)
    instructions = [compact(row.get(key,"")) for key in ("next","doneWhen")]
    matches = []
    for index,event in upcoming:
        title, kind = compact(event["title"]), compact(event["kind"])
        if not title:
            continue
        # A general course name alone provides no evidence for a specific lesson.
        named_course = not parts and title == subject
        named_lab = ("实验" in kind and len(title) >= 3 and title not in (kind,subject)
                     and any(title in instruction for instruction in instructions))
        same_subject = any(label and (label in title or label in kind) for label in labels)
        # Preserve meaningful words across spelling/order changes such as
        # “串联 RLC 谐振” and “RLC串联谐振电路”.
        named_topic = (same_subject and len("".join(parts)) >= 2
                       and any(not part.isdigit() for part in parts) and all(part in title for part in parts))
        if named_course or named_lab or named_topic:
            matches.append((index,event))
    if len({compact(event["title"]) for _,event in matches}) == 1:
        return matches[0]
    return None


def suggestions(state, clock="00:00", daily=None):
    start = state["today"]
    end = (date.fromisoformat(start) + timedelta(days=6)).isoformat()
    docs = {d["path"]:d for d in state.get("docs",[])}
    reviews = (daily or {}).get("study",[])
    upcoming = sorted(((i,e) for i,e in enumerate(state.get("events",[]))
                       if e.get("kind") in ACADEMIC_KINDS and start<=e.get("date","")<=end
                       and e.get("start") and e.get("end") and (e["date"]>start or e["end"]>clock)
                       and not e.get("archived") and not e.get("cancelled")
                       and e.get("status") not in ("已停课","已取消","取消","停课","已撤销")
                       and ("待" not in e.get("status","") or "地点待" in e.get("status","") or "教室待" in e.get("status",""))),
                      key=lambda pair:(pair[1]["date"],pair[1]["start"]))
    items, goals, today = [], [], []
    used = set()
    tasks = sorted((t for t in state.get("tasks",[]) if not t.get("done") and
                    (not t.get("due") or t["due"]<=end)),key=lambda t:t.get("due") or "9999")
    if tasks:
        t=tasks[0]
        items.append(dict(id="task:"+str(t["id"]),title="个人待办 · "+t["title"],action="核对本项待办，先完成一个可检查的步骤。",
                          reason=t["due"]+" 截止" if t.get("due") else "未设截止日期",sourceLabel="工作站 · 个人待办"))
    for row in reviews:
        source = row["source"]
        doc = docs.get(source,{})
        available = row.get("sourceAvailable", bool(doc))
        card=dict(id=row["id"],origin="study",title=row["title"],action=row["next"],source=source,
                  sourceAvailable=available,sourceLabel=doc.get("title","Wiki 学习建议"),
                  updatedOn=row.get("updatedOn",""))
        if available and doc and source.startswith("wiki/") and source.endswith(".md"):
            # Match only against a note already present in the phone's offline library.
            card["sourceRef"] = hashlib.sha256(source.encode("utf8")).hexdigest()
        today.append(dict(card,doneWhen=row["doneWhen"]))
        match = matching_session(row, upcoming)
        weekly=dict(card,reason="本周选做 · 来自最近核对的 Wiki 建议")
        if match:
            i,e=match
            used.add(i)
            if e.get("id"):
                weekly["eventId"] = e["id"]
            weekly.update(eventIndex=i,reason=f'对应课表 · {e["date"]} {e["start"]} · {e["title"]}')
        items.append(weekly)
        goals.append(dict(card,action=row["doneWhen"]))
    # One preparatory step per uncovered lab topic, rather than a copy on every calendar day.
    labs={e["title"] for i,e in upcoming if i in used}
    extras=0
    for i,e in upcoming:
        if "实验" not in e["kind"] or i in used or e["title"] in labs:
            continue
        labs.add(e["title"])
        items.append(dict(id="event:"+str(e.get("id",i)),title=e["title"],action="对照本场讲义，整理预习材料和测量记录表。",
                          reason=f'{e["date"]} {e["start"]} · {e["kind"]}',sourceLabel="工作站课表",eventIndex=i))
        extras+=1
        if extras==2:break
    latest=max((d for d in docs.values() if d["path"].startswith("raw/40-Learning/学期规划/") and
                d["path"].endswith("近期个人学习进度核对.md") and d.get("updated","")<=start),
               key=lambda d:d.get("updated",""),default={})
    return dict(items=items,goals=goals,study=today,fromDay=start,throughDay=end,reviewed=(daily or {}).get("reviewedOn",""),
                reviewStatus=(daily or {}).get("studyReviewStatus",""),
                reviewSource=latest.get("path",PROGRESS if PROGRESS in docs else ""))
