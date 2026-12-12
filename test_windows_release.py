"""Exercise the Windows release lifecycle without contacting a real workstation."""
from contextlib import closing, nullcontext
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

import android_release
import build_windows
import publish_release
import release_updates as updates
import windows_release as desktop
import workstation_paths


def entry(name, body):
    return dict(file=name, size=len(body), sha256=hashlib.sha256(body).hexdigest())


def release(build):
    return dict(build=build, version=f"test.{build}",
                android=entry(f"android-{build}.apk", f"apk{build}".encode()),
                windows=entry(f"windows-{build}.exe", f"exe{build}".encode()))


class WindowsReleaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.profile = self.root / "profile"
        self.channel = self.root / "发布包/软件更新"
        self.phone = self.root / "发布包/安卓软件更新"
        self.cache = self.profile / "updates"
        for folder in (self.channel, self.phone, self.cache):
            folder.mkdir(parents=True)
        self.target = self.root / "知行工作站.exe"
        self.target.write_bytes(b"exe1")
        (self.root / "reviewed.json").write_bytes(b"private")
        (self.channel / "windows-1.exe").write_bytes(b"exe1")
        (self.channel / "android-1.apk").write_bytes(b"apk1")
        self.manifest = self.channel / "release.json"
        self.manifest.write_text(json.dumps(release(1)))
        self.marker = self.channel / "auto-install.enabled"
        self.marker.write_text(desktop.OPT_IN)
        self.receipt = self.channel / "auto-update.json"
        self.enterContext(patch.object(desktop, "ROOT", self.root))
        if os.name != "nt":
            self.enterContext(patch("release_owner.publishing", side_effect=lambda _: nullcontext()))
            self.enterContext(patch("subprocess.CREATE_NO_WINDOW", 0, create=True))
        self.enterContext(patch.object(workstation_paths, "LOCAL_PATHS", {"stationRoot": str(self.root)}))
        self.enterContext(patch.multiple(updates, RECORDS=self.profile, CACHE=self.cache))
        self.enterContext(patch.object(updates, "verify_manifest", side_effect=lambda raw, **kw: json.loads(raw)))
        self.enterContext(patch.object(desktop, "verify_exe"))
        self.signer = self.enterContext(patch.object(publish_release, "publish", side_effect=self.sign))
        self.configure(2)

    def configure(self, n):
        self.enterContext(patch.multiple(updates, BUILD=n, VERSION=f"test.{n}"))
        self.exe = self.root / "ready.exe"
        self.exe.write_bytes(f"exe{n}".encode())
        self.apk = self.phone / f"android-{n}.apk"
        self.apk.write_bytes(f"apk{n}".encode())
        (self.phone / "release.json").write_text(json.dumps(release(n)))

    def sign(self, exe, apk, folder):
        folder.mkdir()
        new = release(updates.BUILD)
        shutil.copyfile(exe, folder / new["windows"]["file"])
        shutil.copyfile(apk, folder / new["android"]["file"])
        (folder / "release.json").write_text(json.dumps(new))

    def prepare(self):
        return desktop.prepare(self.root, self.channel, self.apk, self.exe)

    def cache_update(self):
        shutil.copyfile(self.manifest, self.cache / "release.json")
        shutil.copyfile(self.channel / "windows-2.exe", self.cache / "windows-2.exe")

    def test_owner_setting_and_linked_worktrees_only(self):
        self.marker.unlink()
        self.assertFalse(desktop.deliver())
        self.marker.write_text(android_release.OPT_IN)
        self.assertFalse(desktop.deliver())
        self.marker.write_text(desktop.OPT_IN)
        with patch.object(desktop, "ROOT", self.root / "other"):
            with patch("release_owner.subprocess.check_output", return_value=str(self.root / ".git")):
                self.assertEqual(desktop.installation(), self.root)
            with patch("release_owner.subprocess.check_output", return_value=str(self.root / "unrelated")):
                self.assertIsNone(desktop.installation())
        self.signer.assert_not_called()

    def test_missing_or_mismatched_apk_does_not_change_running_build(self):
        (self.phone / "release.json").write_text(json.dumps(release(3)))
        self.assertFalse(desktop.deliver())
        (self.phone / "release.json").unlink()
        self.assertFalse(desktop.deliver())
        self.assertEqual(self.target.read_bytes(), b"exe1")
        self.signer.assert_not_called()

    def test_bad_files_disabled_delivery_and_newer_versions_do_not_promote(self):
        initial = self.manifest.read_bytes()
        self.exe.write_bytes(b"exeX")
        with self.assertRaises(ValueError):
            self.prepare()
        self.exe.write_bytes(b"exe2")
        self.marker.unlink()
        with self.assertRaises(ValueError):
            self.prepare()
        self.marker.write_text(desktop.OPT_IN)
        with patch.object(updates, "BUILD", 0), self.assertRaises(ValueError):
            self.prepare()
        (self.phone / "release.json").write_text(json.dumps(release(3)))
        with self.assertRaises(ValueError):
            self.prepare()
        self.assertEqual(self.manifest.read_bytes(), initial)
        self.assertEqual(self.target.read_bytes(), b"exe1")

    def test_backup_and_idempotent_installed_build(self):
        with closing(sqlite3.connect(self.profile / "personal.sqlite3")) as db, db:
            db.execute("CREATE TABLE fixture (id INTEGER PRIMARY KEY)")
            db.execute("INSERT INTO fixture VALUES(1)")
        self.prepare()
        self.assertEqual(json.loads(self.manifest.read_bytes()), release(2))
        tag = json.loads(self.receipt.read_bytes())["backup"]
        rollback = self.root / "发布包/Windows升级备份" / tag
        private = self.profile / "backups/windows" / tag
        self.assertEqual((rollback / "windows-1.exe").read_bytes(), b"exe1")
        self.assertFalse((rollback / "personal.sqlite3").exists())
        self.assertEqual((private / "reviewed.json").read_bytes(), b"private")
        with closing(sqlite3.connect(private / "personal.sqlite3")) as db:
            self.assertEqual(db.execute("SELECT * FROM fixture").fetchall(), [(1,)])
        self.target.write_bytes(b"exe2")
        with patch.object(desktop, "request") as req, patch.object(desktop, "machine") as machine:
            self.assertTrue(desktop.deliver())
            self.signer.assert_called_once()
            req.assert_not_called()
            machine.assert_not_called()
        self.exe.write_bytes(b"different")
        with self.assertRaises(ValueError):
            self.prepare()

    def test_pending_release_can_be_superseded_while_user_is_editing(self):
        old = self.prepare()
        prior = desktop.digest(self.manifest)
        with patch.object(desktop, "machine", return_value="window"), \
             patch("windows_release.subprocess.Popen") as child, patch.object(desktop, "request") as req:
            self.assertFalse(desktop.apply_or_defer(self.root, self.channel, old))
            child.assert_called_once()
            self.assertIn(prior, child.call_args.args[0])
            self.assertEqual(json.loads(self.receipt.read_bytes())["status"], "waiting")
            self.configure(3)
            new = self.prepare()
            tag, original = desktop.rollback_copy(self.root, self.channel, new)
            self.assertEqual(original["build"], 1)
            self.assertTrue(tag.startswith("build-1-"))
            desktop.resume(prior)
            req.assert_not_called()
            self.marker.unlink()
            desktop.resume(desktop.digest(self.manifest))
            self.assertEqual(self.target.read_bytes(), b"exe1")

    def test_damaged_update_cache_or_backup_never_requests_installation(self):
        new = self.prepare()
        self.cache_update()
        tag = json.loads(self.receipt.read_bytes())["backup"]
        with patch.object(desktop, "machine", return_value="running"), \
             patch.object(desktop, "wait_for", return_value={"build":2, "ready":True}), \
             patch.object(desktop, "request") as req:
            for path in (self.cache / "windows-2.exe", self.channel / "windows-2.exe",
                         self.root / "发布包/Windows升级备份" / tag / "windows-1.exe"):
                original = path.read_bytes()
                path.write_bytes(b"bad!")
                with self.assertRaises(ValueError):
                    desktop.apply_or_defer(self.root, self.channel, new)
                path.write_bytes(original)
                self.assertEqual(json.loads(self.receipt.read_bytes())["status"], "failed")
            req.assert_not_called()
            self.assertEqual(self.target.read_bytes(), b"exe1")

    def test_restart_must_report_new_build_and_match_on_disk(self):
        new = self.prepare()
        self.cache_update()
        hint = self.cache / ("background-" + new["windows"]["sha256"])
        def install(install):
            self.assertTrue(install and hint.exists())
            shutil.copyfile(self.exe, self.target)
            return {"ok":True}
        with patch.object(desktop, "machine", return_value="running"), \
             patch.object(desktop, "request", side_effect=install) as req, \
             patch.object(desktop, "wait_for", side_effect=[{"build":2,"ready":True},
                                                            {"installed":"test.2","ready":False}]) as wait:
            self.assertTrue(desktop.apply_or_defer(self.root, self.channel, new))
            self.assertEqual([call.args[0] for call in wait.call_args_list], [1, 2])
            self.assertEqual(json.loads(self.receipt.read_bytes())["status"], "installed")
            req.assert_called_once_with(install=True)
            self.assertFalse(hint.exists())

    def test_window_opening_during_preflight_blocks_restart(self):
        new = self.prepare()
        self.cache_update()
        with patch.object(desktop, "machine", side_effect=["running", "window"]), \
             patch.object(desktop, "wait_for", return_value={"build":2, "ready":True}), \
             patch.object(desktop, "request") as req:
            self.assertFalse(desktop.activate(self.root, self.channel, new))
            req.assert_not_called()
            self.assertEqual(self.target.read_bytes(), b"exe1")

    def test_wrong_restart_result_is_never_reported_as_success(self):
        new = self.prepare()
        self.cache_update()
        with patch.object(desktop, "machine", return_value="running"), \
             patch.object(desktop, "request", return_value={"ok":True}), \
             patch.object(desktop, "wait_for", side_effect=[{"build":2, "ready":True}, TimeoutError()]):
            with self.assertRaises(TimeoutError):
                desktop.apply_or_defer(self.root, self.channel, new)
        self.assertFalse(list(self.cache.glob("background-*")))
        self.assertEqual(json.loads(self.receipt.read_bytes())["status"], "failed")
        self.assertEqual(self.target.read_bytes(), b"exe1")

    def test_only_production_builds_can_trigger_automatic_delivery(self):
        with patch.object(desktop, "deliver", return_value=True) as auto, \
             patch("build_windows.build_window", side_effect=RuntimeError("isolated")):
            for args in (["--local-candidate"], ["--diary-preview"], ["--output-dir", str(self.root / "qa")]):
                with patch.object(sys, "argv", ["build_windows.py", *args]), \
                     patch.object(build_windows, "ROOT", self.root), self.assertRaisesRegex(RuntimeError, "isolated"):
                    build_windows.main()
            auto.assert_not_called()
            with patch.object(sys, "argv", ["build_windows.py", "--for-update"]):
                build_windows.main()
            auto.assert_called_once()

    def test_explicit_phone_only_and_both_remain_distinct(self):
        with patch.object(android_release, "after_build", return_value=True) as phone, \
             patch.object(desktop, "deliver", return_value=True) as auto:
            for mode in ("--android-only", "--both"):
                with patch.object(sys, "argv", ["publish_release.py", mode, "--android", str(self.apk)]):
                    publish_release.main()
                self.assertEqual(auto.call_count, int(mode == "--both"))
            self.assertEqual(phone.call_count, 2)


if __name__ == "__main__":
    unittest.main()
