import json
from contextlib import closing
import sqlite3
import tempfile
import unittest
from datetime import datetime,timedelta
from pathlib import Path
from wiki_daily import load,projection,TZ

class DailyTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);self.cache=self.root/"daily-cache.sqlite3"
        self.file=self.root/".zhixing-local/daily.json";self.file.parent.mkdir();(self.root/"wiki").mkdir()
        (self.root/"wiki/x.md").write_text("示例",encoding="utf8")
        self.date=datetime.now(TZ).date().isoformat()
        base=dict(id="shared",title="示例",next="示例下一步",source="wiki/x.md",updatedOn=self.date)
        self.feed=dict(schemaVersion=1,reviewedOn=self.date,projects=[dict(base,status="pending",progress="示例进展")],
                       study=[dict(base,status="suggested",doneWhen="标准",id=i) for i in ["z","a"]],
                       activities=[dict(base,status="archived",category="notice",dueAt=None)])
    def write(self):self.file.write_text(json.dumps(self.feed,ensure_ascii=False),encoding="utf8")
    def read(self):return load(self.root,self.cache)

    def test_review_outcomes_follow_content_and_survive_refresh(self):
        # Simulate two true reviews; opening a newer calendar day is not a review.
        yesterday = (datetime.now(TZ).date()-timedelta(days=1)).isoformat()
        self.feed["reviewedOn"] = yesterday
        for group in ("projects","study","activities"):
            for row in self.feed[group]:
                row["updatedOn"] = yesterday
        self.file.write_bytes(b"{")
        self.assertEqual(self.read()["reviewStatus"], "unavailable")
        self.assertEqual(self.read()["reviewedOn"], "")
        self.write()
        first = self.read()
        self.assertEqual(first["reviewedOn"], yesterday)
        self.assertEqual(first["reviewStatus"], "first")
        self.assertEqual(self.read(), first)
        self.feed["reviewedOn"] = self.date
        self.write()
        same = self.read()
        self.assertEqual((same["reviewedOn"], same["study"][0]["updatedOn"]), (self.date,yesterday))
        self.assertEqual((same["reviewStatus"],same["studyReviewStatus"]), ("unchanged","unchanged"))
        self.assertEqual(self.read(), same)
        self.feed["projects"][0]["updatedOn"] = self.date
        self.write()
        self.assertEqual(self.read()["reviewStatus"], "unchanged")
        self.feed["projects"][0]["progress"] = "已核实新结果"
        self.write()
        project_change = self.read()
        self.assertEqual((project_change["reviewStatus"],project_change["studyReviewStatus"]), ("changed","unchanged"))
        self.feed["study"][0]["next"] = "先检查实验记录"
        self.write()
        study_change = self.read()
        self.assertEqual(study_change["studyReviewStatus"], "changed")
        self.assertEqual(self.read(), study_change)
        self.file.write_bytes(b"{}")
        invalid = self.read()
        self.assertEqual((invalid["reviewStatus"],invalid["studyReviewStatus"]), ("cached","cached"))
        self.assertEqual((invalid["study"],invalid["reviewedOn"]), (study_change["study"],self.date))
        self.write()
        self.assertEqual(self.read(), study_change)

    def test_upgrade_preserves_known_date_without_guessing_outcome(self):
        self.write()
        self.read()
        with closing(sqlite3.connect(self.cache)) as db, db:
            db.execute("DROP TABLE review_outcomes")
        upgraded = self.read()
        self.assertEqual((upgraded["reviewedOn"], upgraded["reviewStatus"]), (self.date,""))
        self.assertEqual(self.read(), upgraded)
    def test_keys_order_manual_and_no_duplicate(self):
        self.write();first=self.read();self.assertEqual(self.read(),first)
        base=dict(projects=[dict(id="existing",name="手工项目")],activities=[dict(id="shared",next="我的说明",status="我已处理",date="",time="",owner="本人")])
        local=projection(base,first,{"shared":{"next":"我的说明","status":"我已处理","date":""}})
        self.assertEqual([x["id"] for x in local["study"]],["z","a"])
        self.assertTrue(local["projects"][1]["wikiOnly"]);self.assertNotIn("chats",local["projects"][1])
        self.assertTrue(local["activities"][0]["archived"])
        self.assertEqual((local["activities"][0]["next"],local["activities"][0]["status"]),("我的说明","我已处理"))
        self.assertNotIn("archived",base["activities"][0])
        self.feed["study"].reverse();self.feed["activities"][0]["status"]="open";self.write()
        self.assertEqual([x["id"] for x in self.read()["study"]],["a","z"])
        with closing(sqlite3.connect(self.cache)) as db:self.assertEqual(db.execute("SELECT COUNT(*) FROM cards").fetchone()[0],4)
    def test_fallback_order_restart_and_source(self):
        self.write();first=self.read()
        self.file.unlink();self.assertEqual(self.read()["reviewedOn"],self.date);self.assertTrue(self.read()["issue"])
        for invalid in (b"{",b'{"schemaVersion":8}',b"\xff",b'{"schemaVersion":1,"schemaVersion":1}'):
            self.file.write_bytes(invalid);state=self.read();self.assertEqual(state["activities"],first["activities"]);self.assertTrue(state["issue"])
        original = self.feed["study"][0]["title"]
        self.feed["study"][0]["title"] = "\ud800"
        self.file.write_text(json.dumps(self.feed),encoding="utf8")
        self.assertEqual(self.read()["reviewStatus"], "cached")
        self.feed["study"][0]["title"] = original
        older=(datetime.now(TZ).date()-timedelta(days=1)).isoformat();self.feed["reviewedOn"]=older
        for g in ("projects","study","activities"):
            for row in self.feed[g]:row["updatedOn"]=older
        self.write();self.assertEqual(self.read()["reviewedOn"],self.date)
        (self.root/"wiki/x.md").unlink();self.assertFalse(self.read()["study"][0]["sourceAvailable"])
    def test_same_id_duplicate_inside_group_rejects_whole_file(self):
        self.write();self.read();self.feed["projects"]*=2;self.write()
        self.assertTrue(self.read()["issue"]);self.assertEqual(len(self.read()["projects"]),1)

    def test_incomplete_feed_keeps_entire_previous_review(self):
        for group in ("activities", "projects"):
            self.feed[group].append(dict(self.feed[group][0], id=group+"-keep"))
        self.write()
        first = self.read()
        for group in ("activities", "projects"):
            missing = self.feed[group].pop()
            self.write()
            cached = self.read()
            self.assertIn(missing["id"], cached["issue"])
            for key in ("activities", "projects", "study", "reviewedOn"):
                self.assertEqual(cached[key], first[key])
            self.feed[group].append(missing)
        self.feed["study"].pop()
        self.write()
        self.assertEqual([row["id"] for row in self.read()["study"]], ["z"])

    def test_independent_date_time_and_edit_conflicts(self):
        row = self.feed["activities"][0]
        row["dueAt"] = "2026-12-06T23:59:00+08:00"
        base = dict(projects=[], activities=[dict(id=row["id"], revision=3)])
        def view(**manual):
            return projection(base, self.feed, {row["id"]:manual})["activities"][0]
        self.assertEqual((view(time="18:00")["date"],view(time="18:00")["time"]), ("2026-12-06","18:00"))
        self.assertEqual(view(date="2026-12-09")["time"], "23:59")
        self.assertEqual(view(date="",time="18:00")["time"], "")
        token = view()["editToken"]
        row["next"] = "更新后的下一步"
        self.assertNotEqual(view()["editToken"], token)
