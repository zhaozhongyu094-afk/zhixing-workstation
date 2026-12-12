"""The release flow is exercised with isolated channels and a synthetic relay."""
import hashlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import android_release as auto
import relay_sync
import release_updates as updates
import workstation_paths


class AndroidDeliveryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.mobile = self.root / "发布包/安卓软件更新"
        self.mobile.mkdir(parents=True)
        self.apk = self.root / "accepted.apk"
        self.apk.write_bytes(b"accepted-36")
        self.entry = dict(file="android-36.apk", size=self.apk.stat().st_size,
                          sha256=hashlib.sha256(self.apk.read_bytes()).hexdigest())
        self.release = dict(version="3.0", build=36, android=self.entry)
        self.cap = dict(manifest="test", apk="dGVzdA==")

    def test_machine_setting_and_repo_scope(self):
        with patch.object(workstation_paths, "LOCAL_PATHS", {"stationRoot":str(self.root)}):
            self.assertIsNone(auto.installation())
            (self.mobile/"auto-publish.enabled").write_text(auto.OPT_IN, encoding="utf8")
            with patch("release_owner.subprocess.check_output",return_value=str(self.root / "other")):
                self.assertIsNone(auto.installation())
            with patch("release_owner.subprocess.check_output",return_value=str(self.root / ".git")):
                self.assertEqual(auto.installation(),self.root)

    def test_signature_and_delivery_before_promotion_and_duplicate_skip(self):
        def sign(exe, apk, staging, build, version):
            self.assertIsNone(exe)
            self.assertEqual((build,version),(36,"3.0"))
            staging.mkdir(exist_ok=True)
            (staging/self.entry["file"]).write_bytes(apk.read_bytes())
            (staging/"release.json").write_bytes(b"verified")
        with patch("publish_release.publish", side_effect=sign) as signer, \
             patch.object(updates,"verify_manifest",return_value=self.release), \
             patch.object(updates,"mobile_capsule",return_value=self.cap), \
             patch.object(auto,"sync_verified",side_effect=[TimeoutError(),None]) as sync:
            with self.assertRaises(TimeoutError):
                auto.deliver(self.root,self.apk,36,"3.0")
            self.assertFalse((self.mobile/"release.json").exists())
            self.assertTrue((self.mobile/"待同步"/self.entry["file"]).exists())
            auto.deliver(self.root,self.apk,36,"3.0")
            auto.deliver(self.root,self.apk,36,"3.0")
            self.assertEqual((signer.call_count,sync.call_count),(2,2))
            self.assertFalse((self.root/"发布包/软件更新").exists())
            updates.validated(self.mobile/self.entry["file"],self.entry)
            self.assertEqual((self.mobile/"published.sha256").read_text(),self.entry["sha256"])
            self.apk.write_bytes(b"replaced-36")
            with self.assertRaises(ValueError):
                auto.deliver(self.root,self.apk,36,"3.0")
            with self.assertRaises(ValueError):
                auto.deliver(self.root,self.apk,35,"2.4")
            self.assertEqual(sync.call_count,2)

    def test_remote_ahead_or_build_collision_cannot_write(self):
        previous = dict(softwareUpdate=self.cap)
        for newer in (dict(self.release,build=37),dict(self.release,android=dict(self.entry,sha256="0"*64))):
            with patch.object(relay_sync,"read_json",return_value={"enabled":True}), \
                 patch.object(relay_sync,"read_upgrade",return_value=previous), \
                 patch.object(updates,"verify_manifest",return_value=newer), \
                 patch.object(relay_sync,"send_software") as send:
                with self.assertRaises(ValueError):
                    auto.sync_verified(self.release,self.cap)
                send.assert_not_called()

    def test_retry_and_preserve_snapshot(self):
        old = {"version":1,"events":[{"id":"course-a"}]}
        with patch.object(relay_sync,"read_json",return_value={"enabled":True}), \
             patch.object(relay_sync,"read_upgrade",side_effect=[old,old,dict(old,softwareUpdate=self.cap)]), \
             patch.object(relay_sync,"send_software",side_effect=[TimeoutError(),None]) as send, \
             patch.object(auto.time,"sleep"):
            auto.sync_verified(self.release,self.cap)
            self.assertEqual(send.call_count,2)
            self.assertNotIn("softwareUpdate",old)

    def test_bad_readback_is_not_success(self):
        with patch.object(relay_sync,"read_json",return_value={"enabled":True}), \
             patch.object(relay_sync,"read_upgrade",return_value={"version":1}), \
             patch.object(relay_sync,"send_software") as send,patch.object(auto.time,"sleep"):
            with self.assertRaisesRegex(OSError,"回读"):
                auto.sync_verified(self.release,self.cap)
            self.assertEqual(send.call_count,3)

    def test_oversize_rejected_locally(self):
        self.apk.write_bytes(b"x"*266241)
        with patch("publish_release.publish") as signer, patch.object(auto,"sync_verified") as sync:
            with self.assertRaisesRegex(ValueError,"260 KiB"):
                auto.deliver(self.root,self.apk,36,"3.0")
            signer.assert_not_called()
            sync.assert_not_called()
