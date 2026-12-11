import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener


class LocalCandidateTest(unittest.TestCase):
    def test_readonly_lifecycle_and_isolated_daily_cache(self):
        checkout = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory(dir=checkout, prefix=".candidate-test-") as directory:
            root = Path(directory)
            wiki, profile = root/"vault", root/"temp"
            profile.mkdir()
            (wiki/"wiki").mkdir(parents=True)
            (wiki/".zhixing-local").mkdir()
            (wiki/"wiki/index.md").write_text("# 合成索引\n", encoding="utf8")
            note = "wiki/source.md"
            (wiki/note).write_text("# 合成笔记\n用于来源核对",encoding="utf8")
            row = dict(id="alpha", title="合成学习卡", next="复述步骤", source=note, updatedOn="2026-11-30")
            packet = dict(schemaVersion=1, reviewedOn="2026-11-30",
                          projects=[dict(row,status="pending",progress="准备中")],
                          study=[dict(row,status="suggested",doneWhen="独立复述")],
                          activities=[dict(row,status="open",category="internal",dueAt=None)])
            daily = wiki/".zhixing-local/daily.json"
            daily.write_text(json.dumps(packet),encoding="utf8")
            user_data = root/"simulated-existing-install"
            user_data.mkdir()
            env = dict(os.environ,LOCALAPPDATA=str(user_data),TEMP=str(profile),TMP=str(profile),
                       PYTHONDONTWRITEBYTECODE="1",ZHIXING_DIARY_PREVIEW="1",PYTHONUTF8="1")
            with subprocess.Popen([sys.executable,str(checkout/"local_candidate.py"),"--serve","--wiki",str(wiki)],
                                  env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,encoding="utf8") as process:
                try:
                    url = process.stdout.readline().strip()
                    self.assertTrue(url.startswith("http://127.0.0.1:"),url)
                    client = build_opener(ProxyHandler({}))
                    def request(path, post=False):
                        req = Request(url+path,data=b"{}" if post else None,
                                      headers={"Origin":url,"Content-Type":"application/json"})
                        with client.open(req,timeout=5) as response:
                            return json.load(response)
                    self.assertEqual(request("/api/health")["app"],"zhixing-local-candidate")
                    state = request("/api/state")
                    self.assertEqual(state["tasks"],[])
                    self.assertFalse(state["diaryAvailable"])
                    self.assertEqual(state["desktopDaily"]["study"][0]["next"],row["next"])
                    self.assertEqual(state["desktopDaily"]["studyReviewStatus"],"first")
                    self.assertIn("用于来源核对",request("/api/document?path="+note)["body"])
                    packet["reviewedOn"] = "2026-12-01"
                    daily.write_text(json.dumps(packet),encoding="utf8")
                    self.assertEqual(request("/api/refresh",True)["desktopDaily"]["studyReviewStatus"],"unchanged")
                    daily.write_text("{",encoding="utf8")
                    self.assertEqual(request("/api/state")["desktopDaily"]["studyReviewStatus"],"cached")
                    for endpoint in ("/api/tasks","/api/diary/show","/api/backup","/api/phone","/api/install-update"):
                        with self.assertRaises(HTTPError) as error:
                            request(endpoint,True)
                        self.assertEqual(error.exception.code,403)
                    self.assertEqual(request("/api/preview/close",True),{"closed":True})
                    self.assertEqual(process.wait(timeout=10),0)
                finally:
                    if process.poll() is None:
                        process.kill()
            self.assertEqual(list(user_data.iterdir()),[])
            self.assertEqual(list(profile.iterdir()),[])


if __name__ == "__main__":
    unittest.main()
