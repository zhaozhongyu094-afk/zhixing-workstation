"""Windows diary owner transport; stored blobs contain authenticated ciphertext."""
import base64
import hashlib
import hmac
import json
import os
import ssl
import threading
from datetime import datetime
from urllib.error import HTTPError
from urllib.parse import urlencode,urlsplit
from urllib.request import Request,build_opener,ProxyHandler,HTTPSHandler
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.exceptions import InvalidSignature,InvalidTag
from device_admin import NoRedirect,decode,device_url
from wiki_daily import TZ

def b64(raw):return base64.urlsafe_b64encode(raw).decode().rstrip("=")
def packed(value):return json.dumps(value,ensure_ascii=False,separators=(",",":")).encode()
def context(device,purpose,key):return f"ZX-DIARY-1\n{device}\n{purpose}\n{key}".encode()
def seal(secret,aad,value):
    nonce=os.urandom(12)
    return {"n":b64(nonce),"ct":b64(AESGCM(secret).encrypt(nonce,packed(value),aad))}
def unseal(secret,aad,box):return json.loads(AESGCM(secret).decrypt(decode(box["n"]),decode(box["ct"]),aad))

class Owner:
    def __init__(self,cfg,cli):
        parsed=urlsplit(cfg["origin"])
        if cfg["origin"] == "https://sync.nolansage.online" and "ca" not in cfg:
            tls = ssl.create_default_context()
        elif parsed.scheme == "https" and parsed.hostname == "localhost" and not any(
                (parsed.username, parsed.password, parsed.path, parsed.query, parsed.fragment)):
            tls = ssl.create_default_context(cafile=cfg["ca"])
        else:
            raise ValueError("日记服务地址无效")
        self.origin=cfg["origin"];self.token=cfg["writeToken"];self.master=decode(cfg["key"]);self.cli=cli
        self.http=build_opener(ProxyHandler({}),HTTPSHandler(context=tls),NoRedirect())
        self.lock=threading.Lock();self.sent={}
        self.workspace=getattr(cli,"namespace","")=="workspace"
        self.prefix="/api/diary?"+("scope=workspace&" if self.workspace else "")
    def request(self,path,data=None,method=None):
        req=Request(self.origin+path,data=packed(data) if data is not None else None,method=method,
                    headers={"Authorization":"Bearer "+self.token,"Content-Type":"application/json"})
        with self.http.open(req,timeout=20) as res:
            raw=res.read(2*1024*1024)
            return json.loads(raw) if raw else {}
    def devices(self,msg):
        rows=self.request("/api/device",{"action":"list"})["devices"]
        if msg.get("action") in ("approve","revoke"):
            selected=next(r for r in rows if r["id"]==msg["id"])
            if msg["action"]=="approve" and selected["state"]=="pending":
                key=self.public(selected);wrapped=self.wrap(key,self.master)
                self.request("/api/device",dict(action="approve",id=selected["id"],wrappedKey=wrapped))
            elif msg["action"]=="revoke":self.request("/api/device",dict(action="revoke",id=selected["id"]))
            rows=self.request("/api/device",{"action":"list"})["devices"]
        return {"publisher":"日记验收电脑","devices":[{k:r[k] for k in ("id","name","code","created","state")} for r in rows]}
    @staticmethod
    def public(row):
        raw=decode(row["publicKey"])
        if hashlib.sha256(raw).hexdigest()!=row["id"]:raise ValueError("设备指纹不符")
        return serialization.load_der_public_key(raw)
    @staticmethod
    def wrap(key,secret):
        return b64(key.encrypt(secret,padding.OAEP(mgf=padding.MGF1(hashes.SHA1()),algorithm=hashes.SHA256(),label=None)))
    def secret(self,device):
        return hmac.digest(self.master,(b"station workspace key v1\0" if self.workspace else b"station diary key v1\0")+self.token.encode()+b"\0"+device.encode(),"sha256")
    def pump(self):
        with self.lock:
            accounts=self.request(self.prefix+"kind=work")["devices"]
            failed = False
            for row in accounts:
                try:
                    self.process(row)
                except Exception:
                    failed = True
            if failed:
                raise OSError("部分设备等待下次同步")
    def process(self,row):
        device=row["id"];public=self.public(row);secret=self.secret(device)
        def path(kind,**kw):return self.prefix+urlencode(dict(kind=kind,device=device,**kw))
        if not row["provisioned"]:self.request(path("key"),{"wrappedKey":self.wrap(public,secret)},"PUT")
        today=datetime.now(TZ).date().isoformat();days={today,*row["days"]}
        for opid in row["pending"]:
            record=self.request(path("op",id=opid))
            box=record["body"];proof=record["proof"]
            digest=hashlib.sha256((box["n"]+"."+box["ct"]).encode()).hexdigest()
            signed="\n".join(["ZX-DIARY-1","PUT",self.prefix+"kind=op&id="+opid,device,proof["stamp"],digest])
            try:
                public.verify(decode(proof["signature"]),signed.encode(),padding.PKCS1v15(),hashes.SHA256())
                op=unseal(secret,context(device,"op",opid),box)
                if op.get("opId")!=opid:raise ValueError()
            except (InvalidSignature,InvalidTag,ValueError,KeyError,TypeError):
                receipt={"status":"rejected"}
            else:
                # A failed show or transient CLI outage after commit must leave the op
                # queued. Its next apply returns the original durable receipt.
                receipt=self.cli.apply(op)
                if not self.workspace and receipt["status"] in ("applied","duplicate","conflict"):
                    view=self.cli.show(op["date"]);days.add(op["date"])
                    group="cards" if op["type"]=="check.set" else "entries"
                    receipt["current"]=next((x for x in view[group] if x["id"]==op["itemId"]),None)
            receipt["opId"]=opid;receipt["requestHash"]=digest
            self.request(path("receipt",id=opid),seal(secret,context(device,"receipt",opid),receipt),"PUT")
        if self.workspace:
            # The head is published only after all immutable, authenticated pages are available.
            rows=self.cli.show()["entries"]
            pages=[];batch=[];size=0
            for row in rows:
                length=len(packed(row))+1
                if batch and (len(batch)>=100 or size+length>220*1024):
                    pages.append(batch);batch=[];size=0
                batch.append(row);size+=length
            if batch:pages.append(batch)
            page_ids=[]
            for entries in pages:
                page=dict(schemaVersion=1,date="workspace",cards=[],entries=entries)
                tag=hmac.digest(secret,packed(page),"sha256").hex();page_ids.append(tag)
                if (device,tag) not in self.sent:
                    self.request(path("page",id=tag),seal(secret,context(device,"page",tag),page),"PUT")
                    self.sent[device,tag]=True
            if self.sent.get((device,"head"))!=page_ids:
                self.request(path("state"),seal(secret,context(device,"state","head"),dict(schema=1,pages=page_ids)),"PUT")
                self.sent[device,"head"]=page_ids
            return
        for date in days:
            view=self.cli.show(date)
            digest=hashlib.sha256(packed(view)).digest()
            if self.sent.get((device,date))!=digest or date in row["days"] or not row["provisioned"]:
                self.request(path("day",day=date),seal(secret,context(device,"day",date),view),"PUT")
                self.sent[device,date]=digest


class DiaryService:
    """Reuse the authorized desktop identity. Wake on local edits and retry after disconnects."""
    def __init__(self, cli, config):
        self.cli = cli
        self.config = config
        self.wake = threading.Event()
        threading.Thread(target=self.run, name="private-diary-sync", daemon=True).start()

    def run(self):
        owner = None
        previous = None
        delay = 30
        while True:
            self.wake.clear()
            try:
                cfg = self.config()
                if cfg.get("enabled") is True:
                    origin = device_url(cfg).removesuffix("/api/device")
                    settings = dict(origin=origin, writeToken=cfg["writeToken"], key=cfg["key"])
                    if settings != previous:
                        owner = Owner(settings, self.cli)
                        previous = settings
                    owner.pump()
                else:
                    owner = previous = None
                delay = 45
            except Exception:
                delay = min(180, max(30, delay * 2))
            self.wake.wait(delay)

