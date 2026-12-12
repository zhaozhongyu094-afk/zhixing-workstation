"""Opt-in outbound snapshot relay. EdgeOne never receives the plaintext or AES key."""
import argparse
import base64
import hashlib
import json
import os
import re
import secrets
import threading
from datetime import datetime, timezone
import device_admin
import windows_credentials
from station_records import ACADEMIC_KINDS, CLOUD_FIELDS, is_cloud_row, phone_source_label
from urllib.parse import urlsplit
from urllib.request import HTTPSHandler, ProxyHandler, build_opener

from sources import RECORDS, conflicts
from release_updates import mobile_capsule
from learning_plan import PHONE_READING

CONFIG = RECORDS / "relay-config.json"
STATE = RECORDS / "device-publish-state-v2.json"
LIMIT = 512*1024
AAD = b"zhixing-relay-v1"
LOCK = threading.Lock()
error = ""

def read_json(path):
    obj=json.loads(path.read_text(encoding="utf-8"))
    return windows_credentials.unpack(obj) if path==CONFIG else obj

def activate_desktop():
    global error
    try:
        if not CONFIG.exists():return
        with LOCK:
            current=json.loads(CONFIG.read_text(encoding="utf8"))
            if current.get("format")!=windows_credentials.FORMAT:
                # round-trip locally before replacing the known working credential
                if not all(current.get(k) for k in ("url","key","readToken","writeToken")):return
                windows_credentials.write(CONFIG,current)
    except (OSError, ValueError, TypeError, AttributeError):
        error="本机发布凭据暂不可用，可继续离线使用工作站。"

def dump(value):
    return json.dumps(value,ensure_ascii=False,separators=(",",":")).encode("utf-8")

def endpoint(url):
    parts=urlsplit(url)
    host=parts.hostname or ""
    if parts.scheme!="https" or not (host=="sync.nolansage.online" or host.endswith(".edgeone.app") or host.endswith(".edgeone.run")) or parts.username is not None or parts.password is not None or parts.port not in (443,None) or parts.path!="/api/zhixing" or parts.query or parts.fragment:
        raise ValueError("请输入 EdgeOne 项目的 HTTPS 地址，路径是 /api/zhixing。")
    return url

def write_state(data):
    tmp=STATE.with_suffix(".tmp")
    tmp.write_bytes(dump(data))
    os.replace(tmp,STATE)

def study_permissions():
    """Windows owner policy. Course/Wiki files cannot grant mobile access."""
    try:
        cfg=json.loads((RECORDS/"mobile-study-permissions.json").read_text(encoding="utf8"))
        if type(cfg.get("schemaVersion")) is not int or cfg["schemaVersion"]!=1:
            return {}
        grants = {group:frozenset(values) for group in ("projects","study","finals")
                  if isinstance(values:=cfg.get(group),list) and all(isinstance(v,str) for v in values)}
        groups = cfg.get("allGroups")
        if isinstance(groups,list) and all(isinstance(name,str) for name in groups):
            grants["allGroups"] = frozenset(groups).intersection(("study","finals","projects","association","wikiChanges","workspace","images"))
        return grants
    except (OSError,ValueError,TypeError,AttributeError):
        return {}


def plan_fields(plan, grants=None, event_ids=()):
    grants=study_permissions() if grants is None else grants
    def allowed(group, key):
        return bool(key) and (group in grants.get("allGroups",()) or key in grants.get(group,()))

    def portable(row,fields):
        return {k:row[k][:500] for k in fields if isinstance(row.get(k),str)}
    fields=("id","title","action","reason","sourceLabel")
    def card(row):
        if row.get("origin") not in (None,"study"):
            return None
        if row.get("origin")=="study":
            if not allowed("study",row.get("id")):
                return None
            entry = dict(portable(row,fields+("doneWhen",)),origin="study",sourceLabel="Wiki 学习建议")
            ref = row.get("sourceRef")
            if isinstance(ref,str) and re.fullmatch("[a-f0-9]{64}",ref):
                entry["sourceRef"] = ref
                event = row.get("eventId")
                if isinstance(event,str) and event and event in event_ids:
                    entry["eventId"] = event
            return entry
        return portable(row,fields)
    weekly=plan.get("weekly",plan.get("items",[]))
    regular=weekly if "weekly" in plan or "finals" in plan else [
        row for row in weekly if not row.get("title","").startswith("期末 · ")]
    finals=plan.get("finals")
    legacy_finals = finals is None
    if legacy_finals:
        finals=[dict(r,title=r["title"][len("期末 · "):]) for r in plan.get("items",[]) if r.get("title","").startswith("期末 · ")]
    public_finals=[]
    for row in finals:
        if row.get("origin")!="finals":
            # Historical, already portable packets can be read by both generations.
            if legacy_finals:
                public_finals.append(portable(row,fields))
            continue
        term, ident = row.get("term"), row.get("id")
        if not term or not ident or not allowed("finals",term+"/"+ident):
            continue
        entry=portable(row,fields+("term","kind","examDate","examTime","examEnd","place","reviewDate"))
        for key in ("examDate","examTime","examEnd","reviewDate","place"):
            if key not in entry:
                entry[key]=None
        for name in ("sourceRef", "detailSourceRef"):
            ref = row.get(name)
            if isinstance(ref,str) and re.fullmatch("[a-f0-9]{64}",ref):
                entry[name] = ref
        entry.update(origin="finals",scope=[v[:600] for v in row.get("scope",[]) if isinstance(v,str)][:20],
                     sourceLabel="Wiki 期末复习")
        entry["reason"]=" · ".join(v for v in (
            "考核 "+entry["examDate"]+" "+(entry.get("examTime") or "") if entry.get("examDate") else "考核日期待核",
            "建议复习 "+entry["reviewDate"] if entry.get("reviewDate") else "") if v)
        if "workspace" in grants.get("allGroups",()):
            link=row.get("templateUrl","")
            if isinstance(link,str) and link.startswith("https://") and len(link)<=500:
                entry["templateUrl"]=link
            entry["reviewed"]=row.get("reviewed") is True
        public_finals.append(entry)
    today=[v for row in plan.get("study",[])[:3] if row.get("origin")=="study" and (v:=card(row)) is not None]
    all_study = "study" in grants.get("allGroups",())
    metadata = {}
    reviewed = plan.get("reviewed")
    if (today or all_study) and isinstance(reviewed,str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}",reviewed):
        metadata["reviewed"] = reviewed
    status = plan.get("reviewStatus")
    if (all_study and status in ("first","changed","unchanged")) or (
            (all_study or today or grants.get("study")) and status in ("cached","unavailable")):
        # A per-ID grant cannot disclose whether another study card changed.
        metadata["reviewStatus"] = status
    return dict(items=[v for row in regular[:8] if (v:=card(row)) is not None],
                study=today,
                goals=[v for row in plan.get("goals",[])[:3] if (v:=card(row)) is not None],
                finals=public_finals,**cloud_fields(plan,"fromDay throughDay"),**metadata)


def plan_for_android(plan, grants=None, events=()):
    event_ids = {e["id"] for e in events if e.get("id") and e.get("kind") in ACADEMIC_KINDS}
    result=plan_fields(plan,grants,event_ids)
    result["weekly"]=result["items"]
    # Older readers only consume items. Keep the grant identity across a legacy re-import.
    result["items"]=result["weekly"]+[dict(cloud_fields(row,"origin id term action reason sourceLabel"),
                                           title="期末 · "+row["title"]) for row in result["finals"]]
    return result


def project_fields(rows, grants):
    result=[]
    for row in rows:
        if row.get("wikiProject") and "projects" not in grants.get("allGroups",()) and row.get("id") not in grants.get("projects",()):
            if not row.get("knownProject"):
                continue
            result.append(dict(cloud_fields(row,"id name field"),phase="进展仅在电脑显示",description="",next="",date=""))
        else:
            result.append(cloud_fields(row,"id name field description phase next date wikiProject knownProject"))
    return result


def phone_catalog(docs):
    by_path = {doc["path"]: doc for doc in docs}
    return [dict(title=by_path[path]["title"][:100], updated=by_path[path]["updated"],
                 summary=by_path[path].get("summary","")[:160]) for path in PHONE_READING if path in by_path]


# The desktop calendar also accepts arbitrary CSV categories. Only academic
# categories from the course timetable and explicitly labelled imports go online.
def cloud_fields(row, names):
    return {key: row[key] for key in names.split() if isinstance(row.get(key), (str, int, float, bool))}


def time_pairs(rows):
    return [pair for pair in rows if isinstance(pair, (list, tuple)) and len(pair) == 2
            and all(isinstance(t, str) and len(t) == 5 and t[2] == ":" and
                    t[:2].isdigit() and t[3:].isdigit() for t in pair)]


def published_row(row, names):
    out=cloud_fields(row,names)
    if "cloudRevision" in row:out["revision"]=row["cloudRevision"]
    label=phone_source_label(row.get("sourceLabel"))
    if label:out["sourceLabel"]=label
    return out

def public_changes(rows):
    out=[]
    for row in rows[:60]:
        domain=row.get("domain")
        if domain not in CLOUD_FIELDS or row.get("action") not in ("added","updated","removed"):continue
        if not is_cloud_row(domain,{"kind":row.get("kind"),"category":row.get("kind")}):continue
        change=cloud_fields(row,"seq id domain kind action title revision at")
        label=phone_source_label(row.get("sourceLabel"))
        if label:change["sourceLabel"]=label
        change["fields"]=[cloud_fields(field,"key before after") for field in row.get("fields",[])
                          if field.get("key") in CLOUD_FIELDS[domain]]
        out.append(change)
    return out

def wiki_changes(packet,grants):
    if "wikiChanges" not in grants.get("allGroups",()):
        return []
    return [cloud_fields(row,"at section id title change") for row in packet.get("wikiChanges",[])[:12]]


def association_fields(rows,grants):
    extended="association" in grants.get("allGroups",())
    result=[]
    for row in rows:
        projected=row.get("projectedActivity") is True
        if projected and not extended:
            continue
        if not is_cloud_row("activities",row) and not (extended and projected and row.get("category")=="内部计划"):
            continue
        fields="id revision "+" ".join(CLOUD_FIELDS["activities"])
        result.append(published_row(row,fields+(" next" if extended else "")))
    return result


def cloud_snapshot(phone, grants=None):
    grants=study_permissions() if grants is None else grants
    snapshot = cloud_fields(phone, "version captured semester fromDate")
    events = []
    for source in phone["events"]:
        if source.get("kind") not in ACADEMIC_KINDS:
            continue
        event = published_row(source, "id revision title kind date start end slot place week status")
        if "periods" in source:
            event["periods"] = time_pairs(source["periods"])
        events.append(event)
    # Desktop warnings and transfers can name private events on the same day.
    # Generate them again using only the academic calendar.
    conflicts(events)
    plan = phone.get("plan", {})
    catalog = [cloud_fields(row, "title updated summary") for row in phone.get("wikiCatalog", [])[:50]]
    for entry in catalog:
        entry["title"] = entry["title"][:100]
        entry["summary"] = entry.get("summary", "")[:160]
    snapshot.update(
        events=events, schema=2, changes=public_changes(phone.get("cloudChanges",[])),
        periodTimes=time_pairs(phone.get("periodTimes", [])),
        unscheduled=[published_row(row, "id revision title kind weeks status note") for row in phone["unscheduled"]
                     if row.get("kind") in ACADEMIC_KINDS],
        tasks=[published_row(row, "id revision title due done") for row in phone.get("tasks", [])],
        projects=project_fields(phone["projects"],grants),
        plan=plan_for_android(plan,grants,events),
        wikiCatalog=catalog,
        activities=association_fields(phone.get("activities",[]),grants),
        wikiChanges=wiki_changes(phone,grants),
        features={k:True for k in ("workspace","images") if k in grants.get("allGroups",())},
    )
    snapshot["journalHead"]=max((c.get("seq",0) for c in snapshot["changes"]),default=0)
    return snapshot

def encrypt(body,key,aad=AAD):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    nonce = secrets.token_bytes(12)
    b64 = lambda x:base64.urlsafe_b64encode(x).decode("ascii").rstrip("=")
    return dump(dict(format="zhixing-sealed-v1",nonce=b64(nonce),ciphertext=b64(AESGCM(base64.urlsafe_b64decode(key+"=")).encrypt(nonce,body,aad))))

def upload(cfg,operation,body):
    from urllib.request import Request
    if len(body)>LIMIT:raise ValueError("单个密文超出云转发上限")
    req=Request(device_admin.device_url(cfg)+"?op="+operation,data=body,method="PUT",
                headers={"Authorization":"Bearer "+cfg["writeToken"],"Content-Type":"application/json"})
    timeout=60 if operation in ("release","upgrade") else 15
    with build_opener(ProxyHandler({}),HTTPSHandler(),device_admin.NoRedirect()).open(req,timeout=timeout) as response:
        if response.status!=204:raise ValueError("未收到转发服务确认")

class JournalRewind(ValueError):
    """The local database no longer contains the last published change."""

def attempt(export_path):
    global error
    if not CONFIG.is_file():
        return
    with LOCK:
        try:
            cfg=read_json(CONFIG)
            if cfg.get("enabled") is not True:
                return
            prev=read_json(STATE) if STATE.is_file() else {}
            payload=read_json(export_path)
            snapshot=cloud_snapshot(payload)
            # File-export timestamps can change when only a local activity changes.
            comparable={k:v for k,v in snapshot.items() if k!="captured"}
            fingerprint=hashlib.sha256(dump(comparable)+dump([cfg["url"],cfg["key"]])).hexdigest()
            if prev.get("hash")==fingerprint:
                error=""
                return
            origin=hashlib.sha256(dump([cfg["url"],cfg["key"]])).hexdigest()
            previous=prev.get("journal",0) if prev.get("origin")==origin else 0
            head=snapshot["journalHead"]
            if head<previous:
                raise JournalRewind()
            if previous and prev.get("journalTip"):
                from personal import cloud_history_page
                old_page=public_changes(cloud_history_page((previous-1)//16,previous))
                if not old_page or hashlib.sha256(dump(old_page[-1])).hexdigest()!=prev["journalTip"]:
                    raise JournalRewind()
            if head>previous:
                from personal import cloud_history_page
                for page in range(previous//16,(head-1)//16+1):
                    journal=public_changes(cloud_history_page(page,head))
                    expected=list(range(page*16+1,min((page+1)*16,head)+1))
                    if [row["seq"] for row in journal]!=expected:raise ValueError("变更记录缺页，稍后重试")
                    packet=encrypt(dump(dict(page=page,items=journal)),cfg["key"],f"zhixing-feed-v2/{page}".encode())
                    upload(cfg,"history&page="+str(page),packet)
            upload(cfg,"data",encrypt(dump(snapshot),cfg["key"]))
            write_state(dict(hash=fingerprint,captured=payload.get("captured",""),origin=origin,journal=head,
                             journalTip=hashlib.sha256(dump(snapshot["changes"][0])).hexdigest() if head else "",
                             published=datetime.now(timezone.utc).isoformat()))
            error=""
        except JournalRewind:
            error="本机变更记录早于已发布版本。请恢复匹配的数据库备份后继续同步。"
        except Exception as exc:
            error=f"云端转发未成功（{type(exc).__name__}）。稍后将自动重试。"

def status():
    try:
        cfg=read_json(CONFIG) if CONFIG.is_file() else {}
        state=read_json(STATE) if STATE.is_file() else {}
        return dict(configured=bool(cfg),enabled=(cfg.get("enabled") is True),captured=state.get("captured",""),error=error)
    except (OSError,ValueError,TypeError,AttributeError):
        return dict(configured=False,enabled=False,captured="",error="转发配置无法读取。")

def manage_devices(request):
    cfg=read_json(CONFIG)
    result=device_admin.devices(cfg,request)
    state=read_json(STATE) if STATE.is_file() else {}
    return dict(result,lastPublished=state.get("published",""),publishError=error)

migration_error=""
def migrate_existing_phone():
    global migration_error
    if not CONFIG.exists():return
    try:
        cfg=read_json(CONFIG)
        if cfg.get("enabled"):device_admin.migrate(cfg,CONFIG.parent/"device-migration-v2.json")
        migration_error=""
    except Exception as exc:
        migration_error=type(exc).__name__

def read_upgrade(cfg):
    from urllib.request import Request
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    opener=build_opener(ProxyHandler({}),device_admin.NoRedirect())
    # Preserve the already published 1.x cache during upgrade. After cutover this resource
    # is frozen; newly confirmed private events are only available to an approved v2 device.
    req=Request(endpoint(cfg["url"]),headers={"Authorization":"Bearer "+cfg["readToken"]})
    with opener.open(req,timeout=20) as r: envelope=json.load(r)
    raw=AESGCM(device_admin.decode(cfg["key"])).decrypt(device_admin.decode(envelope["nonce"]),
                    device_admin.decode(envelope["ciphertext"]),AAD)
    return json.loads(raw)


def send_software(cfg,capsule,previous):
    compatibility=dict(previous,softwareUpdate=capsule)
    bodies=(("release",dump(capsule)),("upgrade",encrypt(dump(compatibility),cfg["key"])))
    for operation,body in bodies:
        if len(body)>LIMIT:
            raise ValueError(f"{operation} 请求体 {len(body)} 字节，超过 {LIMIT} 字节上限")
    for operation,body in bodies:
        upload(cfg,operation,body)
    device_admin.post(cfg,{"action":"cutover"})


def publish_software(channel=None):
    """Make the same verified APK available to v2 and to the last 1.x clients."""
    cfg=read_json(CONFIG)
    if not cfg.get("enabled"):raise ValueError("电脑还未获准发布")
    capsule=mobile_capsule(channel)
    if not capsule or "apk" not in capsule:raise ValueError("没有可发布的签名 APK")
    send_software(cfg,capsule,read_upgrade(cfg))

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("action",choices=("enable","disable","status","publish-software","restore-1x-config"))
    action=parser.parse_args().action
    if action=="publish-software":publish_software()
    elif action=="restore-1x-config":windows_credentials.write(CONFIG,read_json(CONFIG),protect=False)
    elif action=="status":print(status())
    else:
        cfg=read_json(CONFIG);cfg["enabled"]=action=="enable"
        windows_credentials.write(CONFIG,cfg)
