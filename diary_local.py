"""The Wiki CLI owns diary state and receipts. No diary SQL or plaintext diagnostic logs."""
import json
import os
import shutil
import subprocess
from datetime import datetime
from pathlib import Path
from wiki_daily import TZ, day


class DiaryCLI:
    def __init__(self, root, python=None):
        self.script=Path(root)/".llm-wiki/zhixing_diary.py"
        self.python=python or shutil.which("python")

    def command(self,args,payload=None):
        if not self.python or not self.script.is_file():raise OSError("日记程序不可用")
        body=json.dumps(payload,ensure_ascii=False,separators=(",",":")).encode() if payload is not None else None
        if body is not None and len(body)>65536:return {"status":"rejected"}
        try:
            run=subprocess.run([self.python,"-X","utf8",str(self.script),*args],input=body,
                    stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=15,
                    creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
            value=json.loads(run.stdout.decode("utf8"))
        except (OSError,ValueError,subprocess.TimeoutExpired):raise OSError("日记程序暂时不可用") from None
        if run.returncode==0 or (args[0]=="apply" and run.returncode in (1,3)):return value
        raise ValueError("日记接口拒绝本次请求")

    def show(self,date):
        day(date)
        if date==datetime.now(TZ).date().isoformat():
            # An older/missing daily file must not hide notes already written today.
            try:self.command(["seed"])
            except ValueError:pass
        return self.command(["show",date])

    def apply(self,op):
        return self.command(["apply","-"],op)
