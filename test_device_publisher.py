"""Regression checks for resuming device enrollment and publishing change pages before the dashboard."""
import hashlib
import hmac
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import device_admin
import relay_sync
import mobile_sync
from test_relay_snapshot import synthetic_state

class OwnerMigrationTests(unittest.TestCase):
    def test_corrupt_owner_profile_does_not_block_local_startup(self):
        with tempfile.TemporaryDirectory() as tmp:
            config=Path(tmp)/"owner";config.write_text("{")
            with patch.object(relay_sync,"CONFIG",config),patch.object(relay_sync,"error",""):
                relay_sync.activate_desktop()
                self.assertTrue(relay_sync.error)
                self.assertEqual(config.read_text(),"{")

    def test_interrupted_approval_finishes_once_and_unrelated_device_stays_pending(self):
        cfg={"key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","readToken":"old-phone-only"}
        ident="1"*64
        proof=hmac.new(device_admin.decode(cfg["key"]),("zhixing-migrate-v2\n"+ident+"\n"+cfg["readToken"]).encode(),hashlib.sha256).hexdigest()
        row={"id":ident,"migrationProof":proof,"state":"pending"}
        with tempfile.TemporaryDirectory() as tmp:
            marker=Path(tmp)/"migrated.json"
            with patch.object(device_admin,"next_poll",0),patch.object(device_admin,"post",side_effect=[{"device":dict(row,migrationProof="0"*64)},{"devices":[]}]),patch.object(device_admin,"approve") as approve:
                device_admin.migrate(cfg,marker)
                self.assertFalse(marker.exists())
                approve.assert_not_called()
            marker.write_text(json.dumps({"id":ident,"complete":False}))
            with patch.object(device_admin,"next_poll",0),patch.object(device_admin,"post",return_value={"devices":[dict(row,state="active")]}) as calls,patch.object(device_admin,"approve") as approve:
                device_admin.migrate(cfg,marker)
                device_admin.migrate(cfg,marker)
                calls.assert_called_once_with(cfg,{"action":"list"})
                self.assertTrue(json.loads(marker.read_text())["complete"])
                approve.assert_not_called()

class PublishOrderTests(unittest.TestCase):
    def test_exposes_curated_timetable_label_only(self):
        from sources import REVIEW
        allowed=REVIEW["sources"]["classes"][2]
        self.assertEqual(relay_sync.published_row({"sourceLabel":allowed},"title")["sourceLabel"],allowed)
        self.assertNotIn("sourceLabel",relay_sync.published_row({"sourceLabel":"X:/fixture/list.csv"},"title"))
        self.assertNotIn("sourceLabel",relay_sync.published_row({"sourceLabel":"PRIVATE SOURCE"},"title"))

    def test_failed_page_never_advances_head_and_retry_publishes_all(self):
        change=lambda n:dict(seq=n,id="demo",domain="events",kind="实验",action="updated",title="测量",revision=n,fields=[],at="2026-11-30")
        phone=mobile_sync.phone_data(synthetic_state())
        phone["cloudChanges"]=[change(n) for n in range(69,9,-1)]
        cfg={"enabled":True,"url":"https://sync.nolansage.online/api/zhixing","key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}
        def page(i,head):return [change(n) for n in range(i*16+1,min((i+1)*16,head)+1)]
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            export=folder/"data";export.write_text(json.dumps(phone))
            config=folder/"cfg";config.write_text(json.dumps(cfg))
            state=folder/"state"
            with patch.object(relay_sync,"CONFIG",config),patch.object(relay_sync,"STATE",state),patch("personal.cloud_history_page",side_effect=page):
                with patch.object(relay_sync,"upload",side_effect=[None,OSError("offline")]) as upl:
                    relay_sync.attempt(export)
                    self.assertFalse(state.exists())
                    self.assertEqual([c.args[1] for c in upl.call_args_list],["history&page=0","history&page=1"])
                with patch.object(relay_sync,"upload") as upl:
                    relay_sync.attempt(export)
                    relay_sync.attempt(export)
                    self.assertEqual([c.args[1] for c in upl.call_args_list],[f"history&page={i}" for i in range(5)]+["data"])
                    self.assertEqual(json.loads(state.read_text())["journal"],69)
                    phone["cloudChanges"]=phone["cloudChanges"][10:]
                    export.write_text(json.dumps(phone))
                    relay_sync.attempt(export)
                    self.assertIn("早于",relay_sync.error)
                    self.assertEqual(json.loads(state.read_text())["journal"],69)
                    self.assertEqual(len(upl.call_args_list),6)
