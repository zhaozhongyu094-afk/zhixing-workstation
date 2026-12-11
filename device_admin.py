"""Owner operations run on the authorized Windows workstation. Only public metadata reaches its UI."""
import base64
import hashlib
import hmac
import json
import os
import re
import threading
import time
from urllib.parse import urlsplit, urlunsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def device_url(cfg):
    url=urlsplit(cfg["url"])
    if url.scheme!="https" or url.netloc!="sync.nolansage.online" or url.path!="/api/zhixing" or url.query or url.fragment:
        raise ValueError("同步服务地址无效")
    return urlunsplit((url.scheme,url.netloc,"/api/device","",""))

def post(cfg,body):
    req=Request(device_url(cfg),data=json.dumps(body).encode(),method="POST",headers={
        "Authorization":"Bearer "+cfg["writeToken"],"Content-Type":"application/json","Cache-Control":"no-store"})
    with build_opener(ProxyHandler({}),NoRedirect()).open(req,timeout=12) as r:
        return json.load(r) if r.status==200 else {}

def decode(value):
    return base64.urlsafe_b64decode(value+'='*(-len(value)%4))

def approve(cfg,row):
    ident=row["id"]
    der=decode(row["publicKey"])
    key=serialization.load_der_public_key(der)
    if not isinstance(key,rsa.RSAPublicKey) or key.key_size!=2048 or hashlib.sha256(der).hexdigest()!=ident:
        raise ValueError("设备公钥与申请不匹配")
    sealed=key.encrypt(decode(cfg["key"]),padding.OAEP(mgf=padding.MGF1(hashes.SHA1()),algorithm=hashes.SHA256(),label=None))
    return post(cfg,{"action":"approve","id":ident,"wrappedKey":base64.urlsafe_b64encode(sealed).decode().rstrip('=')})

def devices(cfg,request):
    action=request.get("action")
    if action not in ("list","approve","revoke"):raise ValueError("未知的设备操作")
    if action!="list":
        ident=request.get("id")
        if not isinstance(ident,str) or not re.fullmatch(r"[a-f0-9]{64}",ident):raise ValueError("设备编号无效")
        if action=="approve":
            row=next((r for r in post(cfg,{"action":"list"})["devices"] if r["id"]==ident),None)
            if not row or row["state"]=="revoked":raise ValueError("申请已过期或设备已撤销")
            if row["state"]=="pending":approve(cfg,row)
        else:post(cfg,{"action":"revoke","id":ident})
    rows=post(cfg,{"action":"list"})["devices"]
    return {"publisher":"此电脑","devices":[{k:r[k] for k in ("id","name","state","created","code")} for r in rows]}

migration_lock=threading.Lock()
next_poll=0

def migrate(cfg,marker):
    """Only the first legacy holder migrates automatically. Later devices require explicit approval."""
    global next_poll
    with migration_lock:
        if marker.exists():
            saved=json.loads(marker.read_text(encoding="utf8"))
            if saved.get("complete"):return
        else:saved={}
        if time.monotonic()<next_poll:return
        next_poll=time.monotonic()+30
        def matches(row):
            if not row or row.get("state")!="pending":return False
            ident=row["id"]
            expected=hmac.new(decode(cfg["key"]),("zhixing-migrate-v2\n"+ident+"\n"+cfg["readToken"]).encode(),hashlib.sha256).hexdigest()
            return hmac.compare_digest(expected,row.get("migrationProof") or "")
        if saved:
            existing=next((r for r in post(cfg,{"action":"list"})["devices"] if r["id"]==saved["id"]),None)
            if existing and existing["state"] in ("active","revoked"):
                tmp=marker.with_suffix(".tmp")
                tmp.write_text(json.dumps({"id":saved["id"],"complete":True}),encoding="utf8")
                os.replace(tmp,marker)
                return
            row=existing
        else:
            row=post(cfg,{"action":"legacyCandidate"}).get("device")
            if row and not matches(row):
                row=next((r for r in post(cfg,{"action":"list"})["devices"] if matches(r)),None)
        if not matches(row):return
        ident=row["id"]
        def save(complete):
            tmp=marker.with_suffix(".tmp");tmp.write_text(json.dumps({"id":ident,"complete":complete}),encoding="utf8")
            os.replace(tmp,marker)
        save(False)
        approve(cfg,row)
        save(True)
