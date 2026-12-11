"""2.0 regression coverage with a temporary personal database and synthetic records."""
import json
import sqlite3
import tempfile
import threading
import unittest
from contextlib import ExitStack, closing
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, ProxyHandler, build_opener

import app
import mobile_sync
import personal
import sources
import station_records


def event(ident="course-a:w14"):
    return dict(id=ident,title="实验练习",kind="实验",date="2026-11-30",start="08:00",end="09:40",
                source="demo",slot=1,week=14,periods=[["08:00","08:45"],["08:55","09:40"]],place="A302")


def activity():
    return dict(id="demo-notice",title="提交实验记录",category="成员提交截止",status="待确认",
                date="",time="",next="示例下一步",sourceLabel="测试通知")


class JournalTests(unittest.TestCase):
    def test_baseline_scope_transition_and_reappearance(self):
        state=dict(semester="2026-08-31",events=[event()],activities=[activity()],tasks=[],unscheduled=[])
        stamp="2026-11-30T10:45:00+08:00"
        with closing(sqlite3.connect(":memory:")) as db, db:
            station_records.initialize(db)
            station_records.reconcile(db,state,stamp)
            self.assertEqual((state["changes"],state["cloudChanges"]),([],[]))
            state["activities"][0].update(title="私人筹备事项",category="内部计划",next="私人工作")
            station_records.reconcile(db,state,stamp)
            local,cloud=state["changes"][0],state["cloudChanges"][0]
            self.assertEqual(local["action"],"updated")
            self.assertEqual((cloud["action"],cloud["title"],cloud["seq"]),("removed","提交实验记录",1))
            self.assertNotIn("私人",str(cloud))
            state["activities"][0]["next"]="内部修订"
            station_records.reconcile(db,state,stamp)
            self.assertEqual(state["cloudChanges"],[cloud])
            state["activities"][0]=activity()
            station_records.reconcile(db,state,stamp)
            self.assertEqual(state["cloudChanges"][0]["revision"],3)
            self.assertEqual(state["cloudChanges"][0]["seq"],2)
            station_records.reconcile(db,state,stamp)
            self.assertEqual(len(state["cloudChanges"]),2)

    def test_source_ids_survive_room_time_edits_and_reordering(self):
        review=dict(semesterStart="2026-08-31",fromDate="2026-08-31",periodTimes=[["08:00","08:45"],["08:55","09:40"]],
                    labWeeks={},courses=[["课A",1,1,"1-2","A302","甲"],["课B",2,1,"1", "C101","乙"]],circuit=[],
                    digital=[["实验一",1,2,"13:00","15:00"]],recordIds={"courses":{"课A|1|1":"s-a","课B|2|1":"s-b"},
                                                                     "digital":{"实验一":"s-lab"}})
        refs={key:{"status":"已核对原件"} for key in ("classes","metal","bells","digital")}
        before=sources.events(refs,review)
        review["courses"].reverse()
        review["courses"][1][4]="B205"
        review["courses"][1][1]=3
        review["digital"][0][1:]=[2,4,"14:10","16:10"]
        after=sources.events(refs,review)
        self.assertEqual({r["id"] for r in before},{r["id"] for r in after})
        self.assertEqual(len({r["id"] for r in after}),4)

    def test_invalid_batch_leaves_history_untouched(self):
        state=dict(semester="2026-08-31",events=[event()],activities=[],tasks=[],unscheduled=[])
        with closing(sqlite3.connect(":memory:")) as db:
            station_records.initialize(db)
            with db: station_records.reconcile(db,state,"first")
            state["events"][0]["place"]="B205"
            state["events"].append(event())
            with self.assertRaises(ValueError), db:
                station_records.reconcile(db,state,"second")
            self.assertEqual(db.execute("SELECT count(*) FROM record_feed").fetchone()[0],0)
            self.assertEqual(db.execute("SELECT max(revision) FROM record_versions").fetchone()[0],1)


class LocalEntryTests(unittest.TestCase):
    def setUp(self):
        self.stack=ExitStack(); self.addCleanup(self.stack.close)
        self.folder=Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        for name,value in (("PERSONAL",self.folder/"personal.sqlite3"),("RECORDS",self.folder)):
            self.stack.enter_context(patch.object(personal,name,value))
        # Create a 1.x-format database before running the normal upgrade.
        with closing(sqlite3.connect(personal.PERSONAL)) as db, db:
            db.execute("CREATE TABLE tasks(id TEXT PRIMARY KEY,title TEXT NOT NULL,due TEXT NOT NULL DEFAULT '',done INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL)")
            db.execute("INSERT INTO tasks VALUES('01234567-0123-4321-8765-000000000000','旧待办','',0,'2026')")
        personal.initialize()

    def test_offline_archive_pages_survive_the_sixty_row_summary(self):
        state=dict(semester="2026-08-31",events=[event()],activities=[activity()],tasks=[],unscheduled=[])
        with closing(personal.connect()) as db, db:
            station_records.reconcile(db,state,"initial")
            for n in range(1,72):
                state["events"][0]["place"]="Room-"+str(n)
                station_records.reconcile(db,state,"revision")
            self.assertEqual(state["cloudChanges"][0]["seq"],71)
            self.assertEqual(state["cloudChanges"][-1]["seq"],12)
            self.assertEqual(db.execute("SELECT count(*) FROM record_feed WHERE scope='local'").fetchone()[0],71)
        pages=[personal.cloud_history_page(page,69) for page in range(5)]
        self.assertEqual([row["seq"] for page in pages for row in page],list(range(1,70)))
        self.assertEqual(pages[4][-1]["fields"],[dict(key="place",before="Room-68",after="Room-69")])
        self.assertEqual(len(personal.cloud_history_page(4,71)),7)
        self.assertEqual(personal.cloud_history_page(0,0),[])
        self.assertEqual(personal.cloud_history_page(5,71),[])

    def test_http_revise_and_optimistic_conflict(self):
        src=dict(semester="2026-08-31",fromDate="2026-11-09",baseEvents=[event()],periodTimes=[],docs=[],activities=[activity()],
                 unscheduled=[],projects=[],sources={"demo":{"label":"模拟课表"}},subjects=[],issues=[],trace=[],checked="test")
        self.stack.enter_context(patch.object(app,"refresh",return_value=src))
        self.stack.enter_context(patch.object(app.learning_plan,"suggestions",return_value={}))
        self.stack.enter_context(patch.object(app,"WIKI",self.folder))
        self.stack.enter_context(patch.object(app,"RECORDS",self.folder))
        wake=threading.Event()
        self.stack.enter_context(patch.object(mobile_sync,"wake_publisher",wake))
        server=app.ThreadingHTTPServer(("127.0.0.1",0),app.Handler)
        self.stack.callback(server.server_close);self.stack.callback(server.shutdown)
        self.stack.enter_context(patch.object(app,"PORT",server.server_port))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        origin=f"http://127.0.0.1:{server.server_port}"
        def request(path,data=None):
            req=Request(origin+path,data=json.dumps(data).encode() if data is not None else None,
                        headers={"Origin":origin,"Content-Type":"application/json"})
            with build_opener(ProxyHandler({})).open(req,timeout=4) as reply:
                return json.load(reply)
        baseline=request("/api/state")
        self.assertEqual(baseline["changes"],[])
        self.assertEqual(baseline["tasks"][0]["title"],"旧待办")
        proposed=dict(domain="events",id=event()["id"],expectedRevision=1,
                      changes={"place":"B205","date":"2026-12-08","start":"10:00","end":"12:00"})
        success=request("/api/records",proposed)
        self.assertEqual(success["revision"],2)
        self.assertTrue(wake.is_set())
        with self.assertRaises(HTTPError) as err:
            request("/api/records",proposed)
        self.assertEqual(err.exception.code,409)
        state=request("/api/state")
        row=state["events"][0]; change=state["changes"][0]
        self.assertEqual((row["id"],row["place"],row["week"]),(event()["id"],"B205",15))
        self.assertNotIn("periods",row);self.assertNotIn("slot",row)
        self.assertEqual(change["id"],row["id"])
        self.assertIn({"key":"place","before":"A302","after":"B205"},change["fields"])
        self.assertEqual(state["tasks"],baseline["tasks"])
        phone=mobile_sync.phone_data(state)
        self.assertEqual(phone["cloudChanges"][0]["revision"],2)
        self.assertEqual(phone["events"][0]["id"],row["id"])
        self.assertFalse(any(x["domain"]=="activities" for x in phone["changes"]))
        with self.assertRaises(HTTPError) as disabled:
            request("/api/phone",{"action":"enable"})
        self.assertEqual(disabled.exception.code,410)
        self.assertEqual(request("/api/records",dict(proposed,expectedRevision=2))["revision"],2)

    def test_legacy_csv_explicit_identity_and_idempotency(self):
        header="日期,事项,类别,开始,结束,地点"
        initial="2026-11-30,测试实验,实验,08:00,09:00,A302"
        revised=initial.replace("A302","B205")
        original=header+"\n"+initial
        self.assertEqual(personal.import_events("课表.csv",original)["added"],1)
        ident=personal.personal_schedule()[0][0]["id"]
        with self.assertRaisesRegex(ValueError,"事项编号"):
            personal.preview_import("课表.csv",header+"\n"+revised)
        content=header+",事项编号\n"+revised+","+ident
        preview=personal.preview_import("课表.csv",content)
        self.assertEqual(preview[0]["importAction"],"updated")
        self.assertEqual(personal.import_events("课表.csv",content,confirmation=preview[0]["confirmation"]),
                         dict(added=0,updated=1))
        self.assertEqual(personal.import_events("课表.csv",original),dict(added=0,updated=0))
        rows,refs=personal.personal_schedule()
        self.assertEqual([(r["id"],r["place"]) for r in rows],[(ident,"B205")])
        self.assertEqual(len(refs),2)
