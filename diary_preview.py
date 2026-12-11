"""Local acceptance fixture. Real diary commands and production relay are never run here."""
import json
import os
import secrets
import shutil
import subprocess
import sys
import time
import threading
from datetime import datetime,timedelta,timezone
from pathlib import Path
from cryptography import x509
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID,ExtendedKeyUsageOID
from diary_local import DiaryCLI
from diary_worker import Owner
from wiki_daily import TZ

PREVIEW=os.environ.get("ZHIXING_DIARY_PREVIEW")=="1" or Path(sys.executable).stem=="知行工作站-日记验收"
STAGE=Path(os.environ.get("LOCALAPPDATA",Path.home()))/"StudyWorkbenchDiaryPreview"
ORIGIN="https://localhost:18767"

def provision(folder=STAGE,port=18767):
    folder.mkdir(exist_ok=True,parents=True)
    conf=folder/"stage.json"
    cfg=json.loads(conf.read_text(encoding="utf8")) if conf.is_file() else dict(
        origin=f"https://localhost:{port}",key=secrets.token_urlsafe(32),writeToken=secrets.token_urlsafe(32))
    if cfg.get("tlsProfile")==2:return cfg
    signing=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    server_key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,"Zhixing Diary Acceptance CA")])
    now=datetime.now(timezone.utc)
    def base(subject,key):
        return (x509.CertificateBuilder().subject_name(subject).issuer_name(name).public_key(key.public_key())
                .serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=365))
                .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()),False)
                .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(signing.public_key()),False))
    ca=(base(name,signing).add_extension(x509.BasicConstraints(ca=True,path_length=0),True)
        .add_extension(x509.KeyUsage(False,False,False,False,False,True,True,False,False),True).sign(signing,hashes.SHA256()))
    cert=(base(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,"localhost")]),server_key)
          .add_extension(x509.BasicConstraints(ca=False,path_length=None),True)
          .add_extension(x509.KeyUsage(True,False,True,False,False,False,False,False,False),True)
          .add_extension(x509.SubjectAlternativeName([x509.DNSName("localhost")]),False)
          .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]),False).sign(signing,hashes.SHA256()))
    ca_file=folder/"stage-ca.pem";ca_file.write_bytes(ca.public_bytes(serialization.Encoding.PEM))
    (folder/"server-key.pem").write_bytes(server_key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
    (folder/"server-cert.pem").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    cfg.update(ca=str(ca_file),tlsProfile=2)
    temp=conf.with_suffix(".tmp");temp.write_text(json.dumps(cfg),encoding="utf8");os.replace(temp,conf)
    return cfg

def fixture(folder,wiki):
    vault=folder/"fixture-vault";tools=vault/".llm-wiki";tools.mkdir(parents=True,exist_ok=True)
    for name in ("zhixing_daily.py","zhixing_diary.py"):
        shutil.copyfile(wiki/".llm-wiki"/name,tools/name)
    (vault/"wiki").mkdir(exist_ok=True);(vault/"wiki"/"fixture.md").write_text("# 验收素材\n",encoding="utf8")
    refresh_fixture(vault)
    return vault

def refresh_fixture(vault):
    d=datetime.now(TZ).date().isoformat();folder=vault/".zhixing-local";folder.mkdir(exist_ok=True)
    target=folder/"daily.json"
    if target.is_file() and json.loads(target.read_text(encoding="utf8"))["reviewedOn"]==d:return
    common=dict(updatedOn=d,source="wiki/fixture.md",next="记录一项验收观察")
    data=dict(schemaVersion=1,reviewedOn=d,projects=[dict(common,id="sample",title="示例项目",status="active",progress="验收中")],
              study=[dict(common,id="study:sample",title="示例练习",status="suggested",doneWhen="可复述观察结果")],
              activities=[dict(common,id="club:sample",title="示例活动",status="pending",dueAt=None,category="internal")])
    temp=target.with_suffix(".tmp");temp.write_text(json.dumps(data,ensure_ascii=False),encoding="utf8");os.replace(temp,target)

class Preview:
    def __init__(self,project,wiki,folder=STAGE):
        self.vault=fixture(folder,wiki);cfg=provision(folder);self.cli=DiaryCLI(self.vault)
        self.owner=Owner(cfg,self.cli);self.wake=threading.Event();self.status="等待验收服务"
        self.server=subprocess.Popen([shutil.which("node") or "node",str(project/"relay-edgeone/diary-stage.mjs"),str(folder)],
                    stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        import atexit
        atexit.register(self.server.terminate)
        threading.Thread(target=self.run,daemon=True).start()
    def run(self):
        while True:
            try:
                refresh_fixture(self.vault);self.owner.pump();self.status="验收中转在线"
            except (OSError,ValueError,KeyError):self.status="验收中转暂不可用"
            self.wake.wait(6);self.wake.clear()
