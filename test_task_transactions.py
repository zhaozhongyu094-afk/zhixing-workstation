"""Task journal and optimistic completion tests. Only temporary SQLite files are used."""
import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, ProxyHandler, build_opener
from uuid import uuid4

import app
import personal
import station_records


class TaskTransactions(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        folder = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        for module, name, value in ((personal, "RECORDS", folder), (personal, "PERSONAL", folder/"personal.sqlite3"),
                                    (app, "RECORDS", folder), (app, "WIKI", folder)):
            stack.enter_context(patch.object(module, name, value))
        self.wake = threading.Event()
        stack.enter_context(patch.object(app.mobile_sync, "wake_publisher", self.wake))
        personal.initialize()
        self.ident = str(uuid4())
        self.add = dict(action="add", id=self.ident, title="检查电路", due="2026-12-16")
        self.toggle = dict(action="set", id=self.ident, expectedRevision=1, done=True, opId=str(uuid4()))
        self.state = dict(tasks=[], events=[dict(id="fixed", kind="课程", title="电路")],
                          activities=[], unscheduled=[])
        with closing(personal.connect()) as db, db:
            station_records.reconcile(db, self.state, "initial")
        personal.update_task(self.add)

    def test_receipt_undo_and_journal_isolation(self):
        self.assertFalse(personal.update_task(self.add)["changed"])
        with self.assertRaises(station_records.RevisionConflict):
            personal.update_task(dict(self.add, title="另一条待办"))
        accepted = personal.update_task(self.toggle)
        self.assertTrue(accepted["changed"])
        self.assertEqual(accepted["revision"], 2)
        replay = personal.update_task(self.toggle)
        self.assertFalse(replay["changed"])
        self.assertEqual(replay["undo"], accepted["undo"])
        with self.assertRaises(station_records.RevisionConflict):
            personal.update_task(dict(self.toggle, done=False))
        reverted = personal.update_task(accepted["undo"])
        self.assertEqual(reverted["revision"], 3)
        self.assertFalse(reverted["tasks"][0]["done"])
        with self.assertRaises(station_records.RevisionConflict):
            personal.update_task(dict(accepted["undo"], expectedRevision=3))
        with closing(personal.connect()) as db, db:
            self.state["tasks"] = personal.tasks(db)
            station_records.reconcile(db, self.state, "after")
        for scope in ("changes", "cloudChanges"):
            changes = self.state[scope]
            self.assertEqual([x["domain"] for x in changes], ["tasks"]*3)
            self.assertEqual([x["revision"] for x in changes], [3,2,1])
            self.assertNotIn(self.toggle["opId"], json.dumps(changes))
        self.assertEqual(self.state["events"][0]["revision"], 1)

    def test_aba_conflict_and_legacy_writes(self):
        undo = personal.update_task(self.toggle)["undo"]
        for done in (False, True):
            personal.update_task(dict(action="set", id=self.ident, done=done))
        for stale in (self.toggle, undo, dict(self.toggle, opId=str(uuid4()))):
            with self.assertRaises(station_records.RevisionConflict):
                personal.update_task(stale)
        self.assertTrue(personal.tasks()[0]["done"])
        for invalid in (dict(action="undo", id=self.ident),
                        *(dict(self.toggle, expectedRevision=x) for x in (None, True, 0, "4", -1))):
            with self.assertRaises(ValueError):
                personal.update_task(invalid)

    def test_backup_failure_reports_committed_state(self):
        with patch.object(personal, "backup", side_effect=OSError("disk")):
            result = personal.update_task(self.toggle)
        self.assertIn("备份", result["warning"])
        self.assertTrue(result["changed"])
        self.assertTrue(personal.tasks()[0]["done"])
        self.assertFalse(personal.update_task(result["undo"])["tasks"][0]["done"])

    def test_late_failure_rolls_back_row_and_both_feeds(self):
        with patch.object(station_records, "log_change", side_effect=RuntimeError("test")):
            with self.assertRaises(RuntimeError):
                personal.update_task(self.toggle)
        self.assertFalse(personal.tasks()[0]["done"])
        self.assertEqual(personal.update_task(self.toggle)["revision"], 2)

    def test_http_concurrent_writes_and_stale_undo(self):
        with ExitStack() as stack:
            stack.enter_context(patch.object(app, "snapshot", return_value=self.state))
            server = app.ThreadingHTTPServer(("127.0.0.1",0), app.Handler)
            stack.callback(server.server_close)
            stack.callback(server.shutdown)
            stack.enter_context(patch.object(app, "PORT", server.server_port))
            threading.Thread(target=server.serve_forever, daemon=True).start()
            origin = f"http://127.0.0.1:{server.server_port}"

            def post(data):
                req = Request(origin+"/api/tasks", data=json.dumps(data).encode(),
                              headers={"Origin":origin, "Content-Type":"application/json"})
                try:
                    with build_opener(ProxyHandler({})).open(req,timeout=5) as reply:
                        return reply.status, json.load(reply)
                except HTTPError as error:
                    with error:
                        return error.code, json.load(error)

            with ThreadPoolExecutor(max_workers=2) as pool:
                replies = list(pool.map(post, [self.toggle, dict(self.toggle, opId=str(uuid4()))]))
            self.assertEqual(sorted(status for status,_ in replies), [200,409])
            self.assertTrue(self.wake.is_set())
            undo = next(body["undo"] for status,body in replies if status == 200)
            self.assertEqual(post(undo)[0], 200)
            self.wake.clear()
            self.assertEqual(post(undo)[0], 409)
            self.assertFalse(self.wake.is_set())
