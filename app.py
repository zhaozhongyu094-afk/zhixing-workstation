"""Personal workstation. Run with python app.py, or double-click the Windows shortcut."""
import hashlib
import json
import mimetypes
import os
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit
from urllib.request import ProxyHandler, build_opener

import personal
import mobile_sync
import cloud_images
import wiki_images
import wiki_daily
from sources import DIARY_PREVIEW
from diary_preview import Preview
from diary_local import DiaryCLI
from diary_worker import DiaryService
import finals_plan
from workspace_sync import Workspace
import learning_plan
import relay_sync
import station_records
import release_updates
from sources import (NOTE_ROOTS, search_note_paths, wiki_packet, ASSETS, record_key, PROJECTS, RECORDS, ROOT, TRACE, WIKI, conflicts, events,
                     git_info, knowledge, now, obsidian, project_dir, read_text, remote_state, source_info, trace)

DIARY=None
DIARY_CLI=None
WORKSPACE=Workspace(RECORDS/"study-view-v1.sqlite3")
WORK_SYNC=None
PORT=8766 if DIARY_PREVIEW else 8765
URL=f"http://127.0.0.1:{PORT}"
MUTEX=threading.RLock()
UPDATE_LOCK=threading.Lock()
cache={}
cache_time=0
verified={}
remote_checks={}

ACTIVITIES=[
    dict(id="club:training-first-four",title="前四次考核统一收件", group="新生培训", category="成员提交截止", date="2026-12-06", time="23:59",
         source="assessmentUpdate", status="截止已明确", next="成员核对第二、三次材料。第四次为选做，已交材料无需重发。"),
    dict(id="club:oled-optional",title="额外选做 · OLED 掌机", group="新生培训", category="成员提交截止", date="", source="optional",
         status="仅明确学期结束前", next="自愿参加，按公告提交完整工程和实板演示。"),
    dict(id="club:pcb-training",title="PCB 培训准备", group="部门筹备", category="内部计划", date="", source="clubPlan",
         status="规划草案", next="按规划先焊通一套练习板，再核对带教人和场次。"),
    dict(id="club:lanqiao-2026",title="蓝桥杯电子类校内选拔赛", group="校级比赛", category="正式通知", date="", source="competition",
         status="最终日期待核", timing="通知列 11 月 28 日或 29 日择一，教室和开考时间另行通知。",
         next="核对最终场次与教室。"),
    dict(id="club:assessment-two",title="第二次考核原收件通知", group="新生培训", category="成员提交截止", date="2026-11-15", time="23:59",
         source="assessment", status="后续公告已调整", archived=True, next="统一按时提交截止见第四次考核群公告。"),
]


def refresh(force=False):
    global cache,cache_time
    with MUTEX:
        if force or not cache or time.monotonic()-cache_time>120:
            docs,rows,subjects,issues=knowledge()
            lookup={d["path"]:d for d in docs}
            review=json.loads((ROOT/"reviewed.json").read_text(encoding="utf8"))
            sources=source_info(review)
            activities=[dict(a,owner="负责人未登记",sourceLabel=sources[a["source"]]["label"],status=(a["status"] if sources[a["source"]]["status"]=="已核对原件" else "来源待复核")) for a in ACTIVITIES]
            projects=[]
            with ThreadPoolExecutor(max_workers=4) as pool:
                states=list(pool.map(lambda k:git_info(project_dir(k)),PROJECTS))
            for (key,(name,field,folder,match,note,entry)),state in zip(PROJECTS.items(),states):
                rel=f"wiki/summaries/{note}.md" if note else "wiki/index.md"
                row=next((r for r in rows if len(r)>=5 and match and r[0].startswith(match)),[])
                nxt=row[3] if row else ("核对 Inbox 与最近编译记录" if key=="wiki" else "查看项目原文，核对当前待办")
                projects.append(dict(id=key,name=name,field=field,path=str(project_dir(key)),note=rel,
                    description=lookup.get(rel,{}).get("summary") or ("课程、实验和工程项目的 Markdown 知识库。" if key=="wiki" else "项目摘要待核对，可通过本机目录查看资料。"),
                    phase=row[1] if row else ("本机知识索引" if key=="wiki" else "状态待核"),
                    next=nxt,date=row[4] if row else lookup.get(rel,{}).get("updated",""),git=state,entry=entry))
            undated=[dict(r,id=record_key(review,"unscheduled",r["title"]),source="classes",status=("日期待核" if sources["classes"]["status"]=="已核对原件" else "来源待复核"),
                          locator="个人课表第2页，其他课程") for r in review["unscheduled"]]
            cache=dict(docs=docs,subjects=subjects,issues=issues,sources=sources,baseEvents=events(sources,review),unscheduled=undated,
                       projects=projects,activities=activities,trace=trace(),checked=now(),semester=review["semesterStart"],
                       fromDate=review["fromDate"],periodTimes=review["periodTimes"])
            cache_time=time.monotonic()
        return cache


def snapshot(force=False):
    # Serialize capture and journal application so overlapping HTTP and publisher requests cannot reverse revisions.
    with MUTEX:
        return current_state(force)


def current_state(force, *, desktop=False):
    src=refresh(force)
    manual,refs=personal.personal_schedule(src["fromDate"])
    rows=[r.copy() for r in src["baseEvents"]]+manual
    projects=[]
    for p in src["projects"]:
        remote=verified.get(p["id"])
        local=p["git"]
        if remote and (remote.get("local")!=local.get("sha") or remote.get("remoteKey")!=local.get("remoteKey")):
            remote=None
        projects.append(dict(p,chats=personal.bindings(p["id"]),remoteCheck=remote))
    inbox=WIKI/"raw/00-Inbox"
    stamp=now()
    result=dict(src,baseEvents=None,events=rows,
                sources=src["sources"]|refs,projects=projects,today=stamp[:10],
                activities=[r.copy() for r in src["activities"]],unscheduled=[r.copy() for r in src["unscheduled"]],
                inbox=sorted(x.name for x in inbox.glob("*.md")),backup=str(RECORDS/"backups"))
    for domain in ("events", "unscheduled"):
        for row in result[domain]:
            row["sourceLabel"]=result["sources"].get(row["source"],{}).get("label","")
    packet = wiki_daily.load(WIKI, RECORDS/"desktop-wiki-daily.sqlite3")
    with closing(personal.connect()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        result["tasks"]=personal.tasks(db)
        station_records.apply_overrides(db,result)
        edits = {key:json.loads(patch) for key,patch in db.execute(
            "SELECT id,patch FROM record_overrides WHERE domain='activities'")}
        wiki_daily.update_shared_activities(result["activities"], packet["activities"], edits)
        station_records.reconcile(db,result,stamp)
    projected = wiki_daily.projection(result, packet, edits)
    finals = finals_plan.load(WIKI, RECORDS/"study-view-v1.sqlite3", packet)
    result["studyProjects"] = projected["projects"]
    result["studyActivities"]=projected["activities"]
    result["wikiChanges"]=finals["changes"]
    if desktop:
        with closing(WORKSPACE.database()) as db:
            for subject in finals["subjects"]:
                record=WORKSPACE.row(db,"review:"+finals["term"]+"/"+subject["id"])
                subject["reviewRev"]=record["rev"] if record else 0
                subject["reviewed"]=bool(record and record["text"]=="true")
        result.update(diaryPreview=DIARY_PREVIEW, diaryAvailable=DIARY_CLI is not None,
                      desktopDaily=projected, finalsReview=finals)
    result["events"].sort(key=lambda r:(r["date"],r["start"],r["end"],r["title"]))
    conflicts(result["events"])
    result["plan"]=learning_plan.suggestions(result, stamp[11:16], packet)
    result["plan"]["finals"]=[dict(row,origin="finals",term=finals["term"]) for row in finals["subjects"]]
    paths = {doc["path"] for doc in result.get("docs", [])}
    for row in result["plan"]["finals"]:
        for name in ("source", "detailSource"):
            path = row.get(name)
            if path and path in paths and path.startswith("wiki/") and path.endswith(".md"):
                row[name+"Ref"] = hashlib.sha256(path.encode("utf8")).hexdigest()
    return result


def desktop_snapshot(force=False):
    with MUTEX:
        return current_state(force, desktop=True)


def revise_record(data):
    domain,ident=data.get("domain"),data.get("id")
    expected=data.get("expectedRevision")
    if domain not in station_records.EDITABLE or not isinstance(ident,str) or type(expected) is not int:
        raise ValueError("请选择带版本的有效事项。")
    with MUTEX:
        use_view = domain == "activities" and "expectedView" in data
        state = desktop_snapshot() if use_view else snapshot()
        rows = state["desktopDaily"]["activities"] if use_view else state[domain]
        row = next((item for item in rows if item["id"] == ident), None)
        if (row is None or row.get("revision") != expected
                or (use_view and data["expectedView"] != row.get("editToken"))):
            raise station_records.RevisionConflict("此事项已更新或移除，请刷新后核对。")
        changes=station_records.validated_edit(domain,row,data.get("changes"),state["semester"])
        if changes:
            with closing(personal.connect()) as db, db:
                station_records.save_override(db,domain,ident,changes)
            state=snapshot()
            row=next(item for item in state[domain] if item["id"]==ident)
            mobile_sync.wake_publisher.set()
            personal.backup()
        return dict(ok=True,id=ident,revision=row["revision"])


def document(rel):
    requested=Path(rel)
    roots=NOTE_ROOTS
    if requested.anchor or ".." in requested.parts or requested.suffix.lower()!=".md" or not any(requested.is_relative_to(x) for x in roots):
        raise ValueError("该路径不在工作站的笔记范围内。")
    base=WIKI.resolve()
    p=(base/requested).resolve()
    if not any(p.is_relative_to(base / x) for x in roots):
        raise ValueError("该路径不在工作站的笔记范围内。")
    path=p.relative_to(base).as_posix()
    return dict(title=p.stem,path=path,body=read_text(p),obsidian=obsidian(path))


def open_target(target):
    if target=="phone-folder":
        f=mobile_sync.EXPORT_FILE.parent
    elif target in refresh()["sources"]:
        f=Path(refresh()["sources"][target]["path"])
    elif target=="trace":
        f=TRACE
    else:
        mode,_,project=target.partition("/")
        if mode not in ("folder","entry") or project not in PROJECTS:
            raise ValueError("未登记的文件入口。")
        f=project_dir(project)
        if mode=="entry":
            f=f/PROJECTS[project][5]
    if not f.exists():
        raise ValueError("找不到原文件，请核对源路径。")
    os.startfile(str(f))


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def reply(self,code,body,mime="application/json; charset=utf-8"):
        if not isinstance(body,bytes):
            body=json.dumps(body,ensure_ascii=False).encode("utf8")
        self.send_response(code)
        for k,v in {"Content-Type":mime,"Content-Length":str(len(body)),"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
                    "Referrer-Policy":"no-referrer","X-Frame-Options":"DENY",
                    "Content-Security-Policy":"default-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; script-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}.items():
            self.send_header(k,v)
        self.end_headers()
        self.wfile.write(body)

    def dispatch(self,post):
        host=self.headers.get("Host")
        if host not in (f"127.0.0.1:{PORT}",f"localhost:{PORT}"):
            return self.reply(403,{"error":"仅允许本机地址。"})
        u=urlsplit(self.path)
        path=u.path
        if post:
            if self.headers.get("Origin")!="http://"+host or self.headers.get_content_type()!="application/json":
                return self.reply(403,{"error":"仅接受工作站页面发起的操作。"})
            length=int(self.headers.get("Content-Length",0))
            if length<0 or length>1600000:
                return self.reply(413,{"error":"文件过大。"})
            data=json.loads(self.rfile.read(length))
            if not isinstance(data,dict):
                raise ValueError("需要 JSON 对象。")
            key=data.get("project","")
            if path in ("/api/remote","/api/chat","/api/launch") and key not in PROJECTS:
                raise ValueError("请先选择已登记的项目。")
            if path in ("/api/diary/show","/api/diary/apply"):
                if DIARY_CLI is None:return self.reply(403,{"error":"真实日记未启用"})
                try:
                    if path.endswith("/show"):
                        return self.reply(200,DIARY_CLI.show(data["date"]))
                    result=DIARY_CLI.apply(data)
                    if result.get("status")=="conflict":
                        op_day=DIARY_CLI.show(data["date"])
                        rows=op_day["cards" if data["type"]=="check.set" else "entries"]
                        result["current"]=next((x for x in rows if x["id"]==data["itemId"]),None)
                    if DIARY is not None:DIARY.wake.set()
                    return self.reply(200,result)
                except (KeyError,ValueError,TypeError,OSError):return self.reply(400,{"error":"日记请求未完成"})
            if path=="/api/workspace/show":
                return self.reply(200,WORKSPACE.show())
            if path=="/api/workspace/apply":
                result=WORKSPACE.apply(data)
                if WORK_SYNC:WORK_SYNC.wake.set()
                return self.reply(200,result)
            if path=="/api/finals/review":
                with MUTEX:
                    import uuid
                    item="review:"+data["term"]+"/"+data["id"]
                    result=WORKSPACE.apply(dict(date="workspace",schemaVersion=1,type="work.set",itemId=item,
                        opId=data["opId"] if "opId" in data else str(uuid.uuid4()),baseRev=data.get("baseRev"),text=json.dumps(data["reviewed"])))
                    if result.get("reason")=="opId-reused":
                        return self.reply(409,{"error":"本次操作与原请求不一致，请刷新后核对。"})
                    if result["status"]=="conflict":
                        return self.reply(409,{"error":"复习状态已变化，请刷新后核对。","current":result["current"],"currentRev":result["currentRev"]})
                    if result["status"]!="applied":return self.reply(400,{"error":"复习操作无效或科目已停用，请刷新后核对。"})
                    if WORK_SYNC:WORK_SYNC.wake.set()
                    mobile_sync.wake_publisher.set()
                return self.reply(200,{"ok":True})
            if path=="/api/install-update":
                if DIARY_PREVIEW:return self.reply(403,{"error":"验收版独立运行"})
                with UPDATE_LOCK:
                    if self.server.installing:
                        return self.reply(409,{"error":"正在安装更新"})
                    release_updates.start_installer()
                    self.server.installing=True
                self.reply(200,{"ok":True})
                threading.Thread(target=self.server.shutdown,daemon=True).start()
                return
            if path=="/api/tasks":
                with MUTEX:
                    snapshot()
                    result=personal.update_task(data)
                    if result["changed"]:
                        mobile_sync.wake_publisher.set()
                return self.reply(200,result)
            if path=="/api/records":
                return self.reply(200,revise_record(data))
            if path=="/api/devices":
                try:
                    response=DIARY.owner.devices(data) if DIARY_PREVIEW else relay_sync.manage_devices(data)
                except Exception:
                    return self.reply(503,{"error":"设备管理暂不可用，请核对网络和本机授权后重试。"})
                return self.reply(200,response)
            if path=="/api/phone":
                if data.get("action")!="export":
                    return self.reply(410,{"error":"请使用设备授权连接手机。"})
                captured=mobile_sync.publish_file(snapshot)
                mobile_sync.wake_publisher.set()
                return self.reply(200,{"captured":captured})
            if path=="/api/refresh":
                return self.reply(200,desktop_snapshot(True))
            if path=="/api/remote":
                # Keep network I/O outside MUTEX. A later check wins even if it completes first.
                request_token=object()
                with MUTEX:
                    remote_checks[key]=request_token
                checked=remote_state(project_dir(key))
                with MUTEX:
                    if remote_checks.get(key) is not request_token:
                        raise station_records.RevisionConflict("此项目已有更新的远端核验请求。")
                    verified[key]=checked
                return self.reply(200,checked)
            if path=="/api/chat":
                if data.get("action") not in ("bind","remove"):
                    raise ValueError("未知的绑定操作。")
                personal.change_chat(key,data)
                return self.reply(200,personal.bindings(key))
            if path=="/api/launch":
                new_chat = data.get("new") is True
                if new_chat:
                    folder=project_dir(key)
                    if not folder.is_dir():
                        raise ValueError("项目目录无法访问。")
                    link="codex://threads/new?path="+quote(str(folder),safe="")
                else:
                    ident=personal.chat_id(data["id"])
                    binding=next((c for c in personal.bindings(key) if c["id"]==ident),None)
                    if not binding or binding["issue"]:
                        raise ValueError("无法打开该绑定，请查看关联对话并重新绑定。")
                    link="codex://threads/"+ident
                try:
                    os.startfile(link)
                except OSError as exc:
                    raise ValueError("Windows 无法唤起 Codex，请检查应用及 codex 协议注册。") from exc
                if not new_chat:
                    personal.used(key,ident)
                return self.reply(200,{"message":"已向 Windows 发送 Codex 打开请求"})
            if path=="/api/open":
                open_target(data["target"])
            elif path=="/api/import-preview":
                state=snapshot()
                rows=personal.preview_import(data["name"],data["original"],state["fromDate"])
                replacing={r["id"] for r in rows}
                conflicts([r for r in state["events"] if r["id"] not in replacing]+rows)
                return self.reply(200,rows)
            elif path=="/api/import":
                with MUTEX:
                    state=snapshot()
                    counts=personal.import_events(data["name"],data["original"],state["fromDate"],data.get("confirmation"))
                    if counts["added"] or counts["updated"]:
                        snapshot()
                        mobile_sync.wake_publisher.set()
                return self.reply(200,counts)
            elif path=="/api/backup":
                return self.reply(200,{"path":personal.backup()})
            else:
                return self.reply(404,{"error":"入口不存在。"})
            return self.reply(200,{"ok":True})
        query=parse_qs(u.query)
        if path=="/api/phone":
            return self.reply(200,dict(exportError=mobile_sync.export_error,relay=relay_sync.status()))
        if path=="/api/software-update":
            return self.reply(200,dict(installed="日记验收版",ready=False) if DIARY_PREVIEW else release_updates.desktop_status())
        if path=="/api/android.apk":
            return self.reply(200,(ROOT/"发布包/日报与日记验收/知行工作站-日记验收.apk" if DIARY_PREVIEW else ROOT/"安卓/知行工作站.apk").read_bytes(),"application/vnd.android.package-archive")
        if path=="/api/health":
            return self.reply(200,{"app":"local-study-workstation","version":1})
        if path=="/api/state":
            return self.reply(200,desktop_snapshot())
        if path=="/api/wiki-export":
            with MUTEX:
                packet=wiki_packet()
            return self.reply(200,json.dumps(packet,ensure_ascii=False,separators=(",",":")).encode("utf8"),"application/octet-stream")
        if path=="/api/wiki-search":
            refresh()
            return self.reply(200,search_note_paths(query.get("q",[""])[0][:500]))
        if path=="/api/wiki-image-pack":
            with MUTEX:
                notes=wiki_packet()["documents"]
            return self.reply(200,wiki_images.image_pack(notes),"application/zip")
        if path=="/api/wiki-image":
            image=wiki_images.image_file(query.get("path",[""])[0])
            if image is None:return self.reply(404,{"error":"本机未找到笔记配图"})
            return self.reply(200,image.read_bytes(),mimetypes.guess_type(image.name)[0])
        if path=="/api/document":
            return self.reply(200,document(query["path"][0]))
        if path=="/api/candidates":
            key=query["project"][0]
            if key not in PROJECTS:
                raise ValueError("项目不存在。")
            return self.reply(200,personal.catalog(key))
        if path=="/api/import-original":
            with closing(personal.connect()) as db:
                row=db.execute("SELECT original FROM imports WHERE hash=?",(query["id"][0],)).fetchone()
            if row:
                return self.reply(200,row[0].encode("utf8"),"text/plain; charset=utf-8")
        static = {"/":"index.html"}
        static.update({"/"+name:name for name in ("workstation.css","workstation.js","mark.svg",
                                                  "today.css","warm.css","command.js","agenda.js","position.js","review.js","review.css","motion.js","motion.css",
                                                  "notebook.js","views.js","views.css","projects.js","projects.css","zglass.css","timetable.js","timetable.css","notereader.js","notereader.css",
                                                  "diary.js","diary.css","reader-vendor/markdown-it.min.js","reader-vendor/temml.min.js",
                                                  "reader-vendor/temml.css","reader-vendor/Temml.woff2")})
        if path in static:
            f=ASSETS/static[path]
            return self.reply(200,f.read_bytes(),mimetypes.guess_type(f.name)[0]+"; charset=utf-8")
        self.reply(404,{"error":"入口不存在。"})

    def handle_request(self,post=False):
        try:
            self.dispatch(post)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
            pass
        except station_records.RevisionConflict as exc:
            self.reply(409,{"error":str(exc)})
        except (OSError,KeyError,ValueError,TypeError,personal.sqlite3.Error) as exc:
            self.reply(400,{"error":str(exc) or "请求无法处理。"})
    do_GET=handle_request
    def do_POST(self):
        self.handle_request(True)


def serve():
    server=ThreadingHTTPServer(("127.0.0.1",PORT),Handler)
    server.installing=False
    personal.initialize()
    global DIARY,DIARY_CLI,WORK_SYNC
    if DIARY_PREVIEW:
        DIARY=Preview(ROOT,WIKI)
        DIARY_CLI=DIARY.cli
    else:
        DIARY_CLI=DiaryCLI(WIKI)
        relay_sync.activate_desktop()
        WORK_SYNC=DiaryService(WORKSPACE,lambda: relay_sync.read_json(relay_sync.CONFIG) if "workspace" in relay_sync.study_permissions().get("allGroups",()) else {})
        DIARY=DiaryService(DIARY_CLI,lambda: relay_sync.read_json(relay_sync.CONFIG))
        threading.Thread(target=cloud_images.worker,daemon=True).start()
        personal.backup()
        threading.Thread(target=mobile_sync.export_worker,args=(snapshot,),daemon=True).start()
    server.serve_forever()


def launch():
    # Local traffic must reach the workstation even on PCs configured with a system HTTP proxy.
    local = build_opener(ProxyHandler({}))
    try:
        with local.open(URL+"/api/health",timeout=1) as r:
            if json.load(r).get("app")!="local-study-workstation":
                raise ValueError("端口已被其他服务占用")
    except OSError:
        # Start detached so closing the browser or a launcher does not kill the workstation.
        command = [sys.executable]
        env = None
        if getattr(sys, "frozen", False):
            # The background EXE must own its extracted runtime after this launcher exits.
            env = dict(os.environ, PYINSTALLER_RESET_ENVIRONMENT="1")
        else:
            command.append(str(ROOT / "app.py"))
        subprocess.Popen([*command, "--serve"], cwd=ROOT, env=env, creationflags=subprocess.CREATE_NO_WINDOW)
        for _ in range(40):
            time.sleep(.15)
            try:
                with local.open(URL+"/api/health",timeout=.4) as r:
                    if json.load(r).get("app")=="local-study-workstation":
                        break
            except OSError:
                continue
        else:
            raise RuntimeError("工作站启动失败，请检查 8765 端口。")
    from native_window import launch_window
    launch_window(URL)


if __name__=="__main__":
    try:
        if "--install-update" in sys.argv:
            release_updates.finish_install()
        elif "--serve" in sys.argv:
            serve()
        else:
            launch()
    except Exception as exc:
        if "--serve" not in sys.argv and os.name=="nt":
            import ctypes
            ctypes.windll.user32.MessageBoxW(0,str(exc),"个人学习与项目工作站",16)
        raise
