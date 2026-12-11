import base64
import io
import json
import os
import tempfile
import unittest
import uuid
import zipfile
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import cloud_images
import device_admin
import finals_plan
import mobile_sync
import relay_sync
import wiki_images
from test_relay_snapshot import synthetic_state
from workspace_sync import Workspace


class WorkspaceTests(unittest.TestCase):
    def test_review_migration_undo_conflict_and_receipt(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/"test.sqlite3"
            store=Workspace(path);term="2026-2027-1";id="test";key="review:"+term+"/"+id
            packet=dict(term=term,subjects=[dict(id=id,status="active")])
            with closing(finals_plan.database(path)) as db,db:
                db.execute("INSERT INTO finals_cache VALUES(1,?)",(json.dumps(packet),))
                db.execute("INSERT INTO reviewed_subjects VALUES(?,?)",(term,id))
            self.assertEqual(store.show()["entries"],[dict(id=key,rev=1,text="true")])
            op=dict(schemaVersion=1,date="workspace",type="work.set",itemId=key,baseRev=1,
                    text="false",opId=str(uuid.uuid4()))
            self.assertEqual(store.apply(op)["status"],"applied")
            self.assertEqual(store.apply(op)["rev"],2)
            self.assertEqual(store.apply(dict(op,opId=str(uuid.uuid4())))["status"],"conflict")
            with closing(store.database()) as db:
                self.assertEqual(db.execute("SELECT count(*) FROM reviewed_subjects").fetchone()[0],0)
            self.assertEqual(store.show()["entries"][0]["text"],"false")

    def test_review_http_retry_and_stale_actions(self):
        import app
        from email.message import Message
        from types import SimpleNamespace
        with tempfile.TemporaryDirectory() as tmp:
            store=Workspace(Path(tmp)/"study.db")
            term,subject="2026-2027-1","alpha"
            with closing(store.database()) as db,db:
                packet={"term":term,"subjects":[{"id":subject,"status":"active"}]}
                db.execute("INSERT INTO finals_cache VALUES(1,?)",(json.dumps(packet),))
            def submit(**change):
                data=dict(term=term,id=subject,baseRev=0,reviewed=True,opId=op)
                raw=json.dumps(dict(data,**change)).encode()
                host=f"127.0.0.1:{app.PORT}"
                headers=Message()
                for k,v in {"Host":host,"Origin":"http://"+host,"Content-Type":"application/json","Content-Length":str(len(raw))}.items():
                    headers[k]=v
                request=SimpleNamespace(path="/api/finals/review",headers=headers,rfile=io.BytesIO(raw),reply=lambda code,body:(code,body))
                return app.Handler.dispatch(request,True)
            op=str(uuid.uuid4())
            with patch.object(app,"WORKSPACE",store),patch.object(app.mobile_sync,"wake_publisher"):
                self.assertEqual(submit()[0],200)
                self.assertEqual(submit()[0],200)
                self.assertEqual(store.show()["entries"][0]["rev"],1)
                self.assertEqual(submit(reviewed=False)[0],409)
                self.assertEqual(submit(id="another")[0],409)
                for values in ({"reviewed":1},{"reviewed":"true"},{"baseRev":False},{"baseRev":1.0}):
                    self.assertEqual(submit(opId=str(uuid.uuid4()),**values)[0],400)
                self.assertEqual(store.show()["entries"],[dict(id="review:"+term+"/"+subject,rev=1,text="true")])
                conflict=submit(reviewed=False,opId=str(uuid.uuid4()))
                self.assertEqual(conflict[0],409)
                self.assertEqual(conflict[1]["current"]["text"],"true")
                self.assertEqual(submit(baseRev=1,reviewed=False,opId=str(uuid.uuid4()))[0],200)
                self.assertEqual(submit()[0],200)
                self.assertEqual(store.show()["entries"][0]["text"],"false")

    def test_authorized_metadata_only(self):
        state=synthetic_state()
        state.update(studyActivities=[dict(id="club:test",category="内部计划",title="draft",next="step",owner="SECRET")],
                     studyProjects=[dict(id="wiki:test",wikiReview=True,name="test",phase="active",next="go",chats="SECRET")],
                     wikiChanges=[dict(section="项目",id="test",title="project",at="now",change="added",source="SECRET")])
        grants={"allGroups":{"projects","association","wikiChanges","workspace","images"}}
        local=mobile_sync.phone_data(state,grants);packet=relay_sync.cloud_snapshot(local,grants)
        self.assertEqual(packet["activities"][0]["next"],"step")
        self.assertEqual(packet["projects"][0]["next"],"go")
        self.assertEqual(packet["wikiChanges"][0]["title"],"project")
        self.assertNotIn("SECRET",str(packet))
        closed=relay_sync.cloud_snapshot(local,{})
        self.assertFalse(closed["wikiChanges"] or closed["projects"] or closed["activities"] or closed["features"])

    def test_images_atomic_retry_and_exact_bytes(self):
        import hmac,hashlib
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);folder=root/"raw/90-Attachments";folder.mkdir(parents=True)
            content=os.urandom(330000);(folder/"photo.png").write_bytes(content)
            (folder/"unreferenced.jpg").write_bytes(b"PRIVATE")
            (folder/"private.pdf").write_bytes(b"PRIVATE")
            notes=[dict(path="wiki/summaries/one.md",body="![[raw/90-Attachments/photo.png]] ![[raw/90-Attachments/private.pdf]]")]
            key=os.urandom(32);cfg=dict(url="fixture",key=base64.urlsafe_b64encode(key).decode().rstrip("="))
            cache=root/"head";stored={}
            def send(c,k,box):stored[k]=json.loads(box)
            def fail(c,k,box):
                if k.endswith("head"):raise OSError()
                send(c,k,box)
            def decrypt(box,aad):
                return AESGCM(hmac.digest(key,b"zhixing-images-key-v1","sha256")).decrypt(device_admin.decode(box["nonce"]),device_admin.decode(box["ciphertext"]),aad)
            with patch.object(wiki_images,"WIKI",root):
                with self.assertRaises(OSError):cloud_images.publish(cfg,notes,cache,fail)
                self.assertFalse(cache.exists() or "images&part=head" in stored)
                cloud_images.publish(cfg,notes,cache,send)
                head=json.loads(decrypt(stored["images&part=head"],b"zx-images/head"))
                blob=b"".join(decrypt(stored["images&part="+head["slot"]+"-"+str(i)],("zx-images/"+tag).encode()) for i,tag in enumerate(head["chunks"]))
                self.assertEqual(hashlib.sha256(blob).hexdigest(),head["revision"])
                with zipfile.ZipFile(io.BytesIO(blob)) as z:
                    self.assertEqual(z.namelist(),["manifest.json","raw/90-Attachments/photo.png"])
                    self.assertEqual(z.read(z.namelist()[1]),content)
                cloud_images.publish(cfg,notes,cache,lambda *args:self.fail("unchanged upload"))
                (folder/"photo.png").write_bytes(b"next");cloud_images.publish(cfg,notes,cache,send)
                self.assertNotEqual(json.loads(decrypt(stored["images&part=head"],b"zx-images/head"))["slot"],head["slot"])
