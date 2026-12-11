"""Regression checks for local-only full-text indexing across old and new workstations."""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from contextlib import closing
from unittest.mock import patch

import sources
from relay_sync import phone_catalog


class WikiExportTests(unittest.TestCase):
    def test_exact_scope_full_text_and_existing_catalog(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            texts={
                "wiki/index.md":"# 索引\n",
                "wiki/summaries/样例.md":"# 样例\n正文独有的查询词\n",
                "raw/40-Learning/电路/例.md":"# 电路\n第二份正文\n",
                "raw/10-Projects/水声/例.md":"# 水声\n第三份正文\n",
                "raw/01-Daily/日记.md":"不导入",
                "output/reports/报告.md":"不导入",
            }
            for path,body in texts.items():
                f=root/path
                f.parent.mkdir(parents=True,exist_ok=True)
                f.write_text(body,encoding="utf8")
            index=root/"index.sqlite3"
            with closing(sqlite3.connect(index)) as db, db:
                db.execute("CREATE TABLE docs(path TEXT PRIMARY KEY,stamp TEXT,title TEXT,summary TEXT,updated TEXT)")
                f=root/"wiki/index.md"
                st=f.stat()
                db.execute("INSERT INTO docs VALUES(?,?,?,?,?)",("wiki/index.md",f"2-{st.st_mtime_ns}-{st.st_size}","索引","","2026-01-01"))
            with patch.object(sources,"WIKI",root),patch.object(sources,"INDEX",index):
                result=sources.wiki_packet()
                self.assertEqual(result["count"],4)
                self.assertEqual({r["path"]:r["body"] for r in result["documents"]},dict(list(texts.items())[:4]))
                self.assertEqual(sources.search_note_paths("正文独有"),["wiki/summaries/样例.md"])
                self.assertEqual(phone_catalog(result["documents"]),[])
                (root/"wiki/summaries/样例.md").unlink()
                self.assertEqual(sources.wiki_packet()["count"],3)
                self.assertEqual(sources.search_note_paths("正文独有"),[])

