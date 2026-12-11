import json
import sqlite3
import unittest
from contextlib import closing
from copy import deepcopy

from mobile_sync import phone_data
from relay_sync import cloud_snapshot
from station_records import initialize, reconcile
from test_relay_snapshot import synthetic_state
from wiki_daily import update_shared_activities


class MobileActivityTests(unittest.TestCase):
    def test_reviewed_archive_deadline_and_history_share_one_revision(self):
        feed = synthetic_state()
        event = dict(id="club:test", title="校内活动", category="正式通知", date="",
                     archived=False, status="最终日期待核", timing="两个旧候选日期")
        deadline = dict(event,id="club:deadline",category="成员提交截止",date="2026-12-01",time="20:00")
        internal = dict(event,id="club:internal",category="内部计划",title="PRIVATE_INTERNAL")
        original = [event,deadline,internal]
        base = dict(id=event["id"], title="PRIVATE_DRAFT_TITLE", next="PRIVATE_LOCAL_TEXT",
                    source="wiki/PRIVATE_FILE.md", dueAt=None, category="notice",status="archived")
        reviews = [base,dict(base,id=deadline["id"],category="deadline",status="open",
                             dueAt="2026-12-06T23:59:00+08:00"),
                   dict(base,id=internal["id"]),dict(base,id="club:new-private")]
        with closing(sqlite3.connect(":memory:")) as db:
            initialize(db)
            def capture(items):
                state = deepcopy(feed)
                state["activities"] = deepcopy(original)
                for key in ("tasks","events","unscheduled"):
                    state[key] = []
                update_shared_activities(state["activities"],items,{deadline["id"]:{"time":"18:00"}})
                with db:reconcile(db,state,"2026-11-30T23:00:00+08:00")
                return cloud_snapshot(phone_data(state, grants={}), grants={})
            prev=capture([])
            fresh=capture(reviews)
            rows={r["id"]:r for r in fresh["activities"]}
            self.assertEqual(set(rows),{event["id"],deadline["id"]})
            self.assertTrue(rows[event["id"]]["archived"])
            self.assertEqual(rows[event["id"]]["status"],"已归档")
            self.assertFalse(rows[event["id"]].get("timing"))
            self.assertEqual((rows[deadline["id"]]["date"],rows[deadline["id"]]["time"]),("2026-12-06","18:00"))
            self.assertEqual(prev["activities"][0]["revision"]+1,rows[event["id"]]["revision"])
            change=next(c for c in fresh["changes"] if c["id"]==event["id"])
            self.assertEqual(change["revision"],rows[event["id"]]["revision"])
            self.assertIn("archived",[f["key"] for f in change["fields"]])
            self.assertEqual(capture(reviews)["journalHead"],fresh["journalHead"])
            for marker in ("PRIVATE_DRAFT_TITLE","PRIVATE_LOCAL_TEXT","PRIVATE_FILE","PRIVATE_INTERNAL","club:new-private"):
                self.assertNotIn(marker,json.dumps(fresh,ensure_ascii=False))
            private=capture([dict(base,category="internal"),reviews[1]])
            self.assertNotIn(event["id"],[r["id"] for r in private["activities"]])
            self.assertEqual(next(c for c in private["changes"] if c["id"]==event["id"])["action"],"removed")
