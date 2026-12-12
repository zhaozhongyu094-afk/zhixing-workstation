"""Desktop cloud export contract using a synthetic workstation and an in-memory HTTP peer."""
import base64
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

import learning_plan
import mobile_sync
import relay_sync
from sources import conflicts


def synthetic_state():
    def event(title, kind, start, end, room):
        return dict(title=title, kind=kind, start=start, end=end, date="2026-11-30", place=room)

    events = [
        event("数学", "理论课", "08:00", "09:00", "101"),
        event("PRIVATE_CLUB", "社团活动", "08:50", "09:00", "PRIVATE_ROOM"),
        event("电路测量", "电路实验", "09:05", "10:00", "201"),
        event("数电测量", "数电实验", "09:40", "10:30", "202"),
    ]
    conflicts(events)
    return dict(
        semester="2026-09-07", fromDate="2026-11-09", periodTimes=[["08:00", "08:45"]],
        events=events,
        unscheduled=[dict(kind="实验", title="实验待定", weeks="12", note="日期待定"),
                     dict(kind="私人安排", title="PRIVATE_UNSCHEDULED", weeks="12")],
        tasks=[dict(id=1, title="交作业", done=False, due="2026-12-01")],
        projects=[dict(id="demo", name="测试项目", phase="测试中", next="复核")],
        plan=dict(items=[dict(title="本周学习", action="练习", reason="复习", source="PRIVATE_SOURCE")],
                  goals=[dict(title="学期目标", action="完成项目")], reviewed="2026-11-30"),
        docs=[dict(path=learning_plan.CIRCUIT, title="摘要条目", updated="2026-11-29",
                   summary="一段摘要", body="PRIVATE_FULL_DOCUMENT"),
              dict(path="wiki/summaries/private.md", title="PRIVATE_COMPILED", updated="2026-11-30"),
              dict(path="raw/01-Daily/demo.md", title="PRIVATE_JOURNAL", updated="2026-11-30")],
        activities=[dict(title="PRIVATE_ACTIVITY", date="2026-12-02")], journal="PRIVATE_NOTES",
    )


class CloudSnapshotTests(unittest.TestCase):
    def test_export_round_trip_and_private_only_edit(self):
        local = mobile_sync.phone_data(synthetic_state())
        self.assertIn("PRIVATE_CLUB", str(local["events"][0]["warnings"]))
        self.assertIn("PRIVATE_ROOM", str(local["events"][2]["transfers"]))
        self.assertEqual(local["activities"][0]["title"], "PRIVATE_ACTIVITY")
        self.assertEqual(len(local["unscheduled"]), 2)

        # Unrecognized fields in a future desktop/file export also stay local.
        local["future"] = "PRIVATE_TOP_LEVEL"
        local["tasks"][0]["attachments"] = "PRIVATE_ATTACHMENT"
        local["projects"][0]["path"] = "PRIVATE_PROJECT_PATH"
        local["wikiCatalog"][0]["body"] = "PRIVATE_FULL_DOCUMENT"
        local["wikiCatalog"][0]["path"] = "PRIVATE_WIKI_PATH"
        local["plan"]["goals"][0]["source"] = "PRIVATE_SOURCE"
        local["periodTimes"].append(["08:00", "PRIVATE_TIME"])

        key = bytes(range(32))  # Public, deterministic test vector.
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path, cfg, state = (root / name for name in ("phone.json", "config.json", "state.json"))
            cfg.write_bytes(relay_sync.dump(dict(
                url="https://sync.nolansage.online/api/zhixing", enabled=True, writeToken="fake",
                key=base64.urlsafe_b64encode(key).decode("ascii").rstrip("="),
            )))
            path.write_bytes(relay_sync.dump(local))
            with patch.object(relay_sync, "CONFIG", cfg), patch.object(relay_sync, "STATE", state), \
                    patch.object(relay_sync, "build_opener") as build_opener:
                http = build_opener.return_value.open
                http.return_value.__enter__.return_value.status = 204
                relay_sync.attempt(path)
                self.assertEqual(relay_sync.error, "")
                request = http.call_args.args[0]
                sealed = json.loads(request.data)
                self.assertEqual(set(sealed), {"format", "nonce", "ciphertext"})
                nonce, ciphertext = [base64.urlsafe_b64decode(sealed[k] + "==") for k in ("nonce", "ciphertext")]
                plain = AESGCM(key).decrypt(nonce, ciphertext, b"zhixing-relay-v1")
                self.assertNotIn(b"PRIVATE_", plain)
                cloud = json.loads(plain)
                self.assertEqual(cloud["activities"], [])  # Android 1.7 compatibility
                course, lab, digital = cloud["events"]
                self.assertEqual(course["title"], "数学")
                self.assertEqual(lab["kind"], "电路实验")
                self.assertEqual(digital["kind"], "数电实验")
                self.assertIn("时间冲突 · 数电测量", lab["warnings"])
                self.assertEqual(course["transfers"][0]["second"], "电路测量")
                self.assertEqual(cloud["unscheduled"], [local["unscheduled"][0]])
                self.assertEqual(cloud["periodTimes"], [["08:00", "08:45"]])
                self.assertEqual(cloud["tasks"][0]["title"], "交作业")
                self.assertEqual(cloud["plan"]["items"][0]["title"], "本周学习")
                self.assertEqual(cloud["plan"]["goals"][0]["title"], "学期目标")
                self.assertEqual(cloud["projects"][0]["phase"], "测试中")
                self.assertEqual(cloud["wikiCatalog"], [
                    dict(title="摘要条目", updated="2026-11-29", summary="一段摘要")])

                local["captured"] = "2026-12-01T01:00:00+08:00"
                local["activities"].clear()
                path.write_bytes(relay_sync.dump(local))
                relay_sync.attempt(path)
                self.assertEqual(http.call_count, 1)
                local["tasks"][0]["done"] = True
                path.write_bytes(relay_sync.dump(local))
                relay_sync.attempt(path)
                self.assertEqual(http.call_count, 2)


class PlanningTests(unittest.TestCase):
    def test_authorized_review_and_offline_reference_through_both_projections(self):
        state = synthetic_state()
        state["today"] = "2026-12-02"
        source = "wiki/summaries/本地核对.md"
        state["docs"].append(dict(path=source,title="PRIVATE_NOTE_TITLE",updated="2026-12-01"))
        daily = dict(reviewedOn="2026-12-01",reviewStatus="changed",studyReviewStatus="unchanged",
                     study=[dict(id="study:one", title="合成练习", next="做一题", doneWhen="核对结果",
                                 source=source, sourceAvailable=True, updatedOn="2026-11-29")])
        state["plan"] = learning_plan.suggestions(state, daily=daily)
        faq = state["plan"]["study"][0]
        self.assertEqual((faq["source"],faq["sourceLabel"],faq["updatedOn"]), (source,"PRIVATE_NOTE_TITLE","2026-11-29"))
        all_study = {"allGroups":{"study"}}
        one_card = {"study":{"study:one"}}
        local = mobile_sync.phone_data(state,all_study)
        for projection in (local, relay_sync.cloud_snapshot(local,all_study)):
            plan = projection["plan"]
            self.assertEqual((plan["reviewed"],plan["reviewStatus"]), ("2026-12-01","unchanged"))
            reference = hashlib.sha256(source.encode("utf8")).hexdigest()
            for group in ("study","weekly","goals"):
                card = next(r for r in plan[group] if r.get("origin") == "study")
                self.assertEqual(card["sourceRef"], reference)
                self.assertFalse({"source","updatedOn","sourceAvailable"} & card.keys())
                self.assertEqual(card["sourceLabel"], "Wiki 学习建议")
            self.assertNotIn(source, str(plan))
            self.assertNotIn("PRIVATE_NOTE_TITLE", str(plan))
        subset = relay_sync.cloud_snapshot(local,one_card)["plan"]
        self.assertEqual((subset["reviewed"],subset["study"][0]["sourceRef"]), ("2026-12-01",reference))
        self.assertNotIn("reviewStatus",subset)
        revoked = relay_sync.cloud_snapshot(local,{})["plan"]
        self.assertFalse(revoked["study"])
        self.assertFalse({"reviewed","reviewStatus"} & revoked.keys())
        self.assertNotIn(reference,str(revoked))
        # When the phone has no older packet, distinguish invalid data from a closed grant.
        state["plan"] = learning_plan.suggestions(state,daily={"studyReviewStatus":"unavailable"})
        for grant in (all_study, one_card):
            empty = relay_sync.cloud_snapshot(mobile_sync.phone_data(state,grant),grant)["plan"]
            self.assertEqual(empty["reviewStatus"], "unavailable")
            self.assertNotIn("reviewed",empty)
        daily["studyReviewStatus"] = "cached"
        daily["study"][0]["sourceAvailable"] = False
        state["plan"] = learning_plan.suggestions(state,daily=daily)
        cached = relay_sync.cloud_snapshot(mobile_sync.phone_data(state,one_card),one_card)["plan"]
        self.assertEqual((cached["reviewed"], cached["reviewStatus"]), ("2026-12-01","cached"))
        self.assertNotIn("sourceRef",cached["study"][0])
        state["plan"]["study"][0]["sourceRef"] = source
        self.assertNotIn(source,str(mobile_sync.phone_data(state,all_study)["plan"]))

    def test_seven_day_window_and_read_only_sources(self):
        import copy
        state = synthetic_state()
        state["today"] = "2026-11-30"
        event = dict(title="RLC串联谐振电路", kind="电路实验", start="19:00", end="21:00")
        state["events"] = [dict(event, date="2026-11-30", start="07:00", end="08:00"),
                           dict(event, date="2026-12-06"), dict(event, date="2026-12-07")]
        state["docs"] = [dict(path=path, title=path.split("/")[-1][:-3], updated=state["today"])
                         for path in learning_plan.PHONE_READING]
        original = copy.deepcopy(state)
        daily = dict(study=[dict(id="study:circuit",title="电路实验",next="按 RLC 串联谐振电路讲义核对谐振频率",doneWhen="逐项复核测量表",source=learning_plan.CIRCUIT)])
        plan = learning_plan.suggestions(state, "09:00",daily)
        self.assertEqual(state, original)
        self.assertEqual(plan["throughDay"], "2026-12-06")
        self.assertEqual(len(plan["items"]), 2)
        lab = next(row for row in plan["items"] if row["title"] == "电路实验")
        self.assertEqual(lab["eventIndex"], 1)
        self.assertIn("谐振", lab["action"])
        self.assertTrue(all(row["sourceLabel"] for row in plan["items"] + plan["goals"]))
        mobile = relay_sync.plan_fields(plan, grants={})
        self.assertEqual(len(mobile["items"]), 1)
        self.assertEqual(plan["goals"][0]["action"],daily["study"][0]["doneWhen"])
        self.assertNotIn("wiki/", str(mobile))
        self.assertNotIn("eventIndex", str(mobile))
        self.assertEqual(mobile["throughDay"], plan["throughDay"])
        state["tasks"][0]["done"] = True
        state["events"] = state["events"][2:]
        future = learning_plan.suggestions(state, "09:00")
        self.assertNotIn("2026-12-07", str(future["items"]))
        self.assertNotIn("交作业", str(future["items"]))

    def test_specific_topic_needs_a_matching_session(self):
        def event(title, kind, day):
            return dict(title=title,kind=kind,date=day,start="16:00",end="18:00")
        state = dict(today="2026-12-02",events=[
            event("大学英语3","理论课","2026-12-02"),
            event("三相交流电路","电路实验","2026-12-03"),
            event("RLC串联谐振电路","电路实验","2026-12-04"),
            event("移位寄存器和有限状态机","数电实验","2026-12-04"),
            event("数字电子技术","理论课","2026-12-05"),
            event("电路","理论课","2026-12-06"),
        ])
        def weekly(heading):
            row = dict(id="study:practice", title=heading, next="做一组练习",doneWhen="核对答案",source="wiki/example.md")
            return learning_plan.suggestions(state, daily={"study":[row]})["items"][0]
        match = weekly("电路 · 串联 RLC 谐振")
        self.assertEqual(state["events"][match["eventIndex"]]["title"],"RLC串联谐振电路")
        self.assertEqual(weekly("数字电子技术")["eventIndex"],4)
        for heading in ("英语 · 六级听力","数电 · 110 序列检测","电路 · 其他实验"):
            self.assertNotIn("eventIndex",weekly(heading))
        state["events"].pop(2)
        self.assertNotIn("eventIndex",weekly("电路 · 串联 RLC 谐振"))
        # Two different experiments share a general topic. Neither has priority.
        state["events"].extend([event(title,"电路实验","2026-12-07")
                                for title in ("串联谐振电路","并联谐振电路")])
        self.assertNotIn("eventIndex",weekly("电路 · 谐振"))

    def test_course_link_is_scoped_to_visible_academic_events(self):
        state=synthetic_state()
        state["events"][0]["id"]="session-ok"
        state["events"][1]["id"]="session-private"
        grants={"study":{"study:one"}}
        for ident in ("session-ok","session-private","missing"):
            state["plan"]["items"]=[dict(id="study:one",title="例题",origin="study",
                                        eventId=ident,sourceRef="a"*64)]
            phone=mobile_sync.phone_data(state,grants)
            for result in (phone,relay_sync.cloud_snapshot(phone,grants)):
                card=result["plan"]["weekly"][0]
                self.assertEqual(card.get("eventId"),ident if ident=="session-ok" else None)
            self.assertFalse(relay_sync.cloud_snapshot(phone,{})["plan"]["weekly"])
            phone["events"]=[]
            self.assertNotIn("eventId",relay_sync.cloud_snapshot(phone,grants)["plan"]["weekly"][0])

    def test_finals_permissions_and_legacy_mirror(self):
        state=synthetic_state()
        state["plan"]["finals"]=[dict(origin="finals",id="c",term="2026-2027-1",title="测试课程",action="闭卷复做",
                                      scope=["受控范围"],examDate=None,reviewDate="2026-12-01",reviewed=True,
                                      source="wiki/PRIVATE.md",sourceRef="b"*64,detailSourceRef="wiki/PRIVATE.md",templateUrl="https://private.invalid")]
        grants={"finals":{"2026-2027-1/c"}}
        denied=mobile_sync.phone_data(state,{})
        self.assertFalse(denied["plan"]["finals"])
        self.assertNotIn("受控范围",str(denied))
        allowed=mobile_sync.phone_data(state,grants)
        for p in (allowed,relay_sync.cloud_snapshot(allowed,grants)):
            plan=p["plan"]
            self.assertEqual(plan["finals"][0]["id"],"c")
            self.assertEqual(plan["finals"][0]["scope"],["受控范围"])
            self.assertEqual(plan["finals"][0]["sourceRef"],"b"*64)
            self.assertNotIn("detailSourceRef",plan["finals"][0])
            self.assertNotIn("wiki/PRIVATE.md",str(plan))
            self.assertEqual(sum(r["title"]=="期末 · 测试课程" for r in plan["items"]),1)
            self.assertNotIn("期末 ·",str(plan["weekly"]))
            self.assertFalse({"templateUrl","reviewed","source"} & plan["finals"][0].keys())
        self.assertNotIn("受控范围",str(relay_sync.cloud_snapshot(allowed,{})))
        self.assertNotIn("测试课程",str(relay_sync.cloud_snapshot(allowed,{})))
        prefix_only=json.loads(json.dumps(allowed))
        for k in ("finals","weekly"):prefix_only["plan"].pop(k)
        self.assertNotIn("测试课程",str(relay_sync.cloud_snapshot(prefix_only,{})))
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        raw_key=bytes(range(32))
        projected=relay_sync.cloud_snapshot(allowed,grants)
        sealed=json.loads(relay_sync.encrypt(relay_sync.dump(projected),base64.urlsafe_b64encode(raw_key).decode().rstrip("=")))
        decode=lambda s:base64.urlsafe_b64decode(s+"="*(-len(s)%4))
        self.assertEqual(json.loads(AESGCM(raw_key).decrypt(decode(sealed["nonce"]),decode(sealed["ciphertext"]),relay_sync.AAD)),projected)
        old=relay_sync.plan_for_android({"items":[{"title":"期末 · 旧卡","action":"复习"}]}, {})
        self.assertEqual(old["finals"][0]["title"],"旧卡")

    def test_empty_sources_and_personal_site(self):
        plan = learning_plan.suggestions({"today":"2026-12-30"})
        self.assertEqual(plan["throughDay"], "2027-01-05")
        self.assertEqual((plan["items"],plan["goals"]), ([],[]))
        for host in ("nolansage.online", "www.nolansage.online"):
            with self.assertRaises(ValueError):
                relay_sync.endpoint("https://" + host + "/api/zhixing")


if __name__ == "__main__":
    unittest.main()
