import copy
import json
import tempfile
import unittest
from pathlib import Path

import finals_plan as finals
import learning_plan
import mobile_sync
import relay_sync
from test_relay_snapshot import synthetic_state


class StudyViewTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        (self.root/"wiki").mkdir()
        (self.root/"wiki/x.md").write_text("test",encoding="utf8")
        (self.root/".zhixing-local").mkdir()
        self.file=self.root/".zhixing-local/finals.json"
        self.cache=self.root/"view.db"
        self.row=dict(id="alpha",title="A",kind="笔试",status="active",examDate=None,examTime=None,examEnd=None,
                      place=None,reviewDate="2026-11-30",action="闭卷复做",scope=["范围 A"],source="wiki/x.md",detailSource=None)
        self.packet=dict(schemaVersion=1,term="2026-2027-1",reviewedOn="2026-11-29",
                         subjects=[self.row,dict(self.row,id="beta",title="B")])
        self.project=dict(id="p",title="项目",status="active",progress="已编译",next="实测",updatedOn="2026-11-29")
        self.daily=dict(reviewedOn="2026-11-29",issue="",projects=[self.project])
    def read(self):
        return finals.load(self.root,self.cache,self.daily)
    def write(self):
        self.file.write_text(json.dumps(self.packet,ensure_ascii=False),encoding="utf8")
    def test_reload_order_empty_conflict_and_first_seen(self):
        self.write()
        first=self.read()
        self.assertEqual(first["changes"],[])
        finals.set_reviewed(self.cache,self.packet["term"],"alpha",True)
        self.packet["reviewedOn"]="2026-11-30"
        self.project["updatedOn"]="2026-11-30"
        self.packet["subjects"].reverse()
        self.write()
        next_view=self.read()
        self.assertEqual([r["id"] for r in next_view["subjects"]],["beta","alpha"])
        self.assertTrue(next_view["subjects"][1]["reviewed"])
        self.assertIsNone(next_view["subjects"][1]["examDate"])
        self.assertEqual(next_view["changes"],[])
        self.row["scope"]=["修订范围"];self.project["status"]="pending";self.write()
        changed=self.read()
        self.assertEqual({c["section"] for c in changed["changes"]},{"期末/2026-2027-1","项目"})
        self.assertEqual(len(changed["changes"]),2)
        self.assertEqual(self.read(),changed)
        valid=self.file.read_bytes()
        for bad in (b"{",b'{"schemaVersion":2}',valid.replace(b'"beta"',b'"alpha"'),valid.replace(b'wiki/x.md',b'../x.md')):
            self.file.write_bytes(bad)
            cached=self.read()
            self.assertTrue(cached["issue"])
            self.assertEqual(cached["subjects"],changed["subjects"])
            self.assertEqual(cached["changes"],changed["changes"])
        self.packet["subjects"]=[];self.write();empty=self.read()
        self.assertEqual((empty["subjects"],empty["issue"]),([],""))
        self.file.unlink()
        self.assertEqual(self.read()["subjects"],[])
        with self.assertRaises(ValueError):
            finals.set_reviewed(self.cache,"2026-2027-1","alpha",False)
        self.packet["subjects"]=[self.row];self.write()
        self.assertTrue(self.read()["subjects"][0]["reviewed"])
        self.packet["term"]="2027-2028-1";self.write()
        self.assertFalse(self.read()["subjects"][0]["reviewed"])
    def test_owner_group_grants_follow_new_suggestions_and_semesters(self):
        from unittest.mock import patch
        permissions=self.root/"mobile-study-permissions.json"
        permissions.write_text(json.dumps({"schemaVersion":1,"allGroups":["study","finals","unrecognized"]}),encoding="utf8")
        with patch.object(relay_sync,"RECORDS",self.root):
            self.assertEqual(relay_sync.study_permissions()["allGroups"],{"study","finals"})
            for seq in (1,2):
                ident=f"study:new-{seq}"
                suggestion=dict(id=ident,title="新建议",next="测试动作",doneWhen="验收目标",source="wiki/x.md")
                plan=learning_plan.suggestions(dict(today="2026-12-01"),daily={"study":[suggestion]})
                term=f"{2025+seq}-{2026+seq}-1"
                plan["finals"]=[dict(self.row,id=f"new-{seq}",term=term,origin="finals",reviewed=True,
                                     templateUrl="https://example.invalid/local")]
                state=synthetic_state()
                state["plan"]=plan
                state["studyProjects"]=[dict(id="internal",name="PRIVATE_PROJECT",wikiReview={"id":"internal"})]
                local=mobile_sync.phone_data(state)
                cloud=relay_sync.cloud_snapshot(local)
                self.assertEqual([r["id"] for r in cloud["plan"]["weekly"]],[ident])
                self.assertEqual([r["id"] for r in cloud["plan"]["study"]],[ident])
                self.assertEqual(cloud["plan"]["goals"][0]["action"],"验收目标")
                final=cloud["plan"]["finals"][0]
                self.assertEqual((final["term"],final["id"]),(term,f"new-{seq}"))
                self.assertFalse({"templateUrl","source","detailSource","reviewed"} & final.keys())
                self.assertEqual(cloud["projects"],[])
            permissions.write_text('{"schemaVersion":1,"allGroups":"study"}',encoding="utf8")
            revoked=relay_sync.cloud_snapshot(local)
            self.assertFalse(any(revoked["plan"][k] for k in ("study","weekly","goals","items","finals")))

    def test_device_allowlist_is_checked_twice(self):
        state=synthetic_state()
        state["today"]="2026-11-30"
        daily=dict(study=[dict(id="study:a",title="电路 · 验收",source="wiki/x.md",next="PRIVATE_ACTION",doneWhen="PRIVATE_GOAL")])
        original=copy.deepcopy(state)
        plan=learning_plan.suggestions(state,daily=daily)
        self.assertEqual(original,state)
        self.assertEqual(plan["goals"][0]["action"],"PRIVATE_GOAL")
        self.assertEqual(sum(r.get("id")=="study:a" for r in plan["items"]),1)
        state["plan"]=plan
        state["studyProjects"]=[dict(state["projects"][0],wikiReview={},phase="PRIVATE_PHASE",next="PRIVATE_NEXT"),
                               dict(id="only",name="PRIVATE_PROJECT",wikiReview={"id":"only"},path="PRIVATE_PATH")]
        state["studyProjects"][0]["wikiReview"]={"id":"demo"}
        deny,allow={},{"study":{"study:a"},"projects":{"demo"}}
        local=mobile_sync.phone_data(state,allow)
        for payload in (local,relay_sync.cloud_snapshot(local,allow)):
            self.assertEqual(payload["plan"]["goals"][0]["action"],"PRIVATE_GOAL")
            self.assertEqual(payload["projects"][0]["phase"],"PRIVATE_PHASE")
            self.assertNotIn("PRIVATE_PROJECT",json.dumps(payload["projects"]))
            self.assertNotIn("wiki/x.md",str(payload["plan"]))
        for payload in (mobile_sync.phone_data(state,deny),relay_sync.cloud_snapshot(local,deny)):
            self.assertNotIn("PRIVATE_GOAL",str(payload))
            self.assertNotIn("PRIVATE_ACTION",str(payload))
            self.assertNotIn("PRIVATE_PHASE",str(payload))
            self.assertNotIn("PRIVATE_NEXT",str(payload))
            self.assertEqual(payload["plan"]["study"],[])


if __name__=="__main__":
    unittest.main()

