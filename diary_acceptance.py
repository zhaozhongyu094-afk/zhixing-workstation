"""Exercise the real relay handlers, Windows CLI consumer and Android Java client over test TLS."""
import argparse
import hashlib
import json
import os
import socket
import subprocess
import tempfile
import time
import uuid
from datetime import timedelta
from pathlib import Path
from urllib.error import HTTPError

from diary_local import DiaryCLI
from diary_preview import provision,fixture
from diary_worker import Owner,unseal,context
from sources import WIKI,ROOT
from wiki_daily import TZ
from datetime import datetime

def run(jar):
    with tempfile.TemporaryDirectory(prefix="zx-diary-e2e-") as stage:
        folder=Path(stage);sdk=Path(os.environ["ANDROID_HOME"])/"platforms/android-36/android.jar"
        java=Path(os.environ["JAVA_HOME"])/"bin";src=ROOT/"android/src/local/zhixing/station"
        cp=os.pathsep.join(map(str,[folder,jar,sdk]))
        sources=[src/(name+".java") for name in ["DiaryBook","DiarySync","DeviceAccess","StationProfile"]]
        subprocess.run([java/"javac","-encoding","UTF-8","-cp",cp,"-d",folder,*sources,ROOT/"android/tests/DiaryPeer.java"],check=True)
        with socket.socket() as s:s.bind(("127.0.0.1",0));port=s.getsockname()[1]
        cfg=provision(folder,port);vault=fixture(folder,WIKI);cli=DiaryCLI(vault);owner=Owner(cfg,cli)
        assert vault.resolve().is_relative_to(folder) and cfg["origin"].startswith("https://localhost:")
        relay=subprocess.Popen(["node",str(ROOT/"relay-edgeone/diary-stage.mjs"),str(folder)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.hazmat.primitives import serialization
        from diary_worker import b64
        identity_key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
        test_keys=dict(aes=b64(os.urandom(32)),pub=b64(identity_key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)),
                      priv=b64(identity_key.private_bytes(serialization.Encoding.DER,serialization.PrivateFormat.PKCS8,serialization.NoEncryption())))
        def start_peer():
            p=subprocess.Popen([java/"java","-Dfile.encoding=UTF-8","-cp",cp,"local.zhixing.station.DiaryPeer",str(folder),cfg["origin"],"--test-identity-stdin"],
                               stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,encoding="utf8")
            p.stdin.write(json.dumps(test_keys)+"\n");p.stdin.flush();return p
        peer=start_peer()
        today=datetime.now(TZ).date();d=today.isoformat()
        def ask(cmd,**kwargs):
            peer.stdin.write(json.dumps(dict(cmd=cmd,**kwargs),ensure_ascii=True)+"\n");peer.stdin.flush()
            raw=peer.stdout.readline()
            if not raw:raise RuntimeError("验收设备进程退出")
            return json.loads(raw)
        def cycle():assert ask("round",date=d).get("ok")
        def view():return ask("view",date=d)
        def row(g,id):return next(x for x in view()[g] if x["id"]==id)
        def op(kind,item,rev,**value):
            return dict(schemaVersion=1,type=kind,itemId=item,baseRev=rev,date=d,opId=str(uuid.uuid4()),**value)
        def settle():cycle();owner.pump();cycle()
        try:
            for _ in range(80):
                try:owner.request("/api/diary?kind=work");break
                except OSError:time.sleep(.1)
            device=ask("register");identity=device["id"]
            assert device["state"]=="pending" and ask("round",date=d)["http"]==403
            people=owner.devices({"action":"list"})["devices"];assert people[0]["code"]==device["code"]
            owner.devices(dict(action="approve",id=identity));cycle();owner.pump();cycle()
            task=view()["cards"][0];assert not task["done"] and task["rev"]==0
            ask("connect",online=False)
            assert ask("apply",op=op("check.set",task["id"],0,done=True))["status"]=="pending"
            assert ask("apply",op=op("check.set",task["id"],1,done=False))["status"]=="pending"
            note=str(uuid.uuid4());marker="fixture-private-"+str(uuid.uuid4())
            event=op("entry.set",note,0,text=marker)
            ask("apply",op=event);assert "error" in ask("round",date=d)
            assert row("entries",note)["syncState"]=="pending" and marker not in (folder/"peer.enc").read_text()
            peer.terminate();peer.wait(timeout=8);peer=start_peer()
            assert row("entries",note)["text"]==marker and row("cards",task["id"])["rev"]==2
            ask("connect",online=True);cycle();cycle()
            assert row("entries",note)["syncState"]=="waiting" and not cli.show(d)["entries"]
            work=owner.request("/api/diary?kind=work")["devices"][0]
            assert len(work["pending"])==2
            staged=owner.request("/api/diary?kind=op&device="+identity+"&id="+event["opId"])
            original=unseal(owner.secret(identity),context(identity,"op",event["opId"]),staged["body"])
            # Simulate a process dying immediately after a real CLI commit, before the relay gets a receipt.
            assert cli.apply(original)["status"]=="applied" and row("entries",note)["syncState"]=="waiting"
            assert cli.apply(dict(original,text=marker+"-changed"))["status"]=="rejected"
            owner=Owner(cfg,cli);owner.pump()
            encrypted=owner.request("/api/diary?kind=receipt&device="+identity+"&id="+event["opId"])
            assert unseal(owner.secret(identity),context(identity,"receipt",event["opId"]),encrypted)["status"]=="duplicate"
            cycle();assert "syncState" not in row("entries",note) and len(cli.show(d)["entries"])==1
            settle();assert row("cards",task["id"])["rev"]==2 and not row("cards",task["id"])["done"]
            assert cli.apply(op("check.set",task["id"],2,done=True))["status"]=="applied"
            assert cli.apply(op("check.set",task["id"],3,done=False))["status"]=="applied"
            phone_text=marker+"-phone";windows_text=marker+"-windows"
            ask("apply",op=op("entry.set",note,1,text=phone_text))
            assert cli.apply(op("entry.set",note,1,text=windows_text))["status"]=="applied"
            settle();conf=row("entries",note)
            assert conf["syncState"]=="conflict" and conf["text"]==phone_text and conf["problem"]["current"]["text"]==windows_text
            assert cli.show(d)["entries"][0]["text"]==windows_text
            ask("resolve",date=d,type="entry.set",item=note,keep=True,rev=2);settle()
            assert cli.show(d)["entries"][0]["text"]==phone_text and row("entries",note)["rev"]==3
            ask("apply",op=op("entry.set",note,3,text=marker+"-later"));cli.apply(op("entry.set",note,3,text=windows_text))
            settle();ask("resolve",date=d,type="entry.set",item=note,keep=False,rev=4)
            assert row("entries",note)["text"]==windows_text and "syncState" not in row("entries",note)
            old=(today-timedelta(days=1)).isoformat();assert not cli.show(old)["cards"]
            changed=json.loads((vault/".zhixing-local/daily.json").read_text(encoding="utf8"))
            changed["study"][0]["title"]="另一条测试建议"
            (vault/".zhixing-local/daily.json").write_text(json.dumps(changed),encoding="utf8")
            after=cli.show(d);assert after["cards"][0]["title"]==task["title"] and after["cards"][0]["rev"]==4
            assert after["entries"][0]["text"]==windows_text
            from mobile_sync import phone_data
            from test_relay_snapshot import synthetic_state
            base=synthetic_state();mobile=phone_data(base)
            augmented=dict(base,desktopDaily={"study":[{"next":marker}]},diary=after)
            from relay_sync import cloud_snapshot
            exported=phone_data(augmented)
            assert dict(exported,captured=mobile["captured"])==mobile and marker not in json.dumps(cloud_snapshot(exported),ensure_ascii=False)
            import sources
            assert all(not (vault/".zhixing-local/diary").is_relative_to(vault/path) for path in sources.NOTE_ROOTS)
            for f in (folder/"diary-ciphertext").glob("*.json"):assert marker.encode() not in f.read_bytes()
            from workspace_sync import Workspace
            workspace=Workspace(folder/"personal-workspace.sqlite3");worker=Owner(cfg,workspace)
            def work_op(id,rev,text):
                return dict(schemaVersion=1,date="workspace",type="work.set",opId=str(uuid.uuid4()),itemId=id,baseRev=rev,text=text)
            def work_cycle():
                one=ask("work-round");assert one.get("ok"),one
                worker.pump()
                two=ask("work-round");assert two.get("ok"),two
            record="note:123456789";content=json.dumps(dict(title=marker+"-work",done=False,due="",focusDay=""))
            edit=work_op(record,0,content);ask("connect",online=False)
            assert ask("work-apply",op=edit)["status"]=="pending"
            peer.terminate();peer.wait(timeout=10);peer=start_peer()
            assert ask("work-view")["entries"][0]["text"]==content
            work_cycle();assert ask("work-view")["entries"][0]["syncState"]=="waiting"
            work_cycle();assert ask("work-view")["entries"][0]["rev"]==1 and "syncState" not in ask("work-view")["entries"][0]
            assert workspace.apply(edit)["rev"]==1
            changed=json.dumps(dict(title="desktop sample",done=True));phone=json.dumps(dict(title="phone sample",done=False))
            assert ask("work-apply",op=work_op(record,1,phone))["status"]=="pending"
            assert workspace.apply(work_op(record,1,changed))["status"]=="applied"
            work_cycle();conf=ask("work-view")["entries"][0]
            assert conf["problem"]["current"]["text"]==changed and conf["text"]==phone
            assert ask("work-resolve",item=record,keep=True,rev=2).get("ok")
            work_cycle();assert workspace.show()["entries"][0]["text"]==phone
            focus=json.dumps(dict(until=1796152222000,duration=1500,finished=False,focusCount=1))
            focus_op=work_op("focus",0,focus)
            assert workspace.apply(focus_op)==workspace.apply(focus_op)
            work_cycle();assert any(r["id"]=="focus" and r["text"]==focus for r in ask("work-view")["entries"])
            for file in (folder/"workspace-ciphertext").glob("*.json"):
                assert marker.encode() not in file.read_bytes() and phone.encode() not in file.read_bytes()
            assert cli.show(d)["entries"][0]["text"]==windows_text and len(cli.show(d)["entries"])==1
            owner.devices(dict(action="revoke",id=identity))
            assert ask("work-round")["http"]==403 and not worker.request("/api/diary?scope=workspace&kind=work")["devices"]
            print("PASS: work queue survives restart, duplicate receipt, desktop conflict and resolution, absolute focus deadline, encrypted namespace and revocation.")
            assert ask("round",date=d)["http"]==403 and not owner.request("/api/diary?kind=work")["devices"]
            print("PASS: approval/revocation, offline checks and undo, ciphertext-only queue/relay, TLS retry, applied/duplicate receipt, two conflict choices, seed freeze and previous day.")
        finally:
            peer.terminate();peer.wait(timeout=10);relay.terminate();relay.wait(timeout=10)

if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("--json-jar",type=Path,required=True);run(parser.parse_args().json_jar)
