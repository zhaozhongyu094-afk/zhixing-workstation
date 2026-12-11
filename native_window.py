"""Run the native window independently of the self-updating workstation executable."""
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from sources import RECORDS

def launch_window(origin, *, preview=False):
    root=Path(__file__).resolve().parent
    cache=RECORDS/"window-host"
    cache.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="stage-",dir=cache) as stage:
        if getattr(sys,"frozen",False):
            payload=root/"window_payload"
        else:
            from windows.build_host import build
            payload=build(Path(stage)/"dev")
        files=sorted(p for p in payload.iterdir() if p.is_file())
        if not (payload/"StationWindow.exe").is_file():raise FileNotFoundError("原生窗口组件缺失。")
        hashes={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
        version=hashlib.sha256(repr(sorted(hashes.items())).encode()).hexdigest()
        target=cache/version
        if not target.is_dir():
            pending=Path(stage)/"complete";pending.mkdir()
            for p in files:shutil.copyfile(p,pending/p.name)
            try:pending.rename(target)
            except FileExistsError:pass
            except PermissionError:
                if not target.is_dir():raise
        if any(not (target/name).is_file() or hashlib.sha256((target/name).read_bytes()).hexdigest()!=digest
               for name,digest in hashes.items()):
            # A previous launch may still own a damaged cached file. Use fresh verified payloads.
            target=Path(tempfile.mkdtemp(prefix=version+"-",dir=cache))
            for p in files:shutil.copyfile(p,target/p.name)
        command=[str(target/"StationWindow.exe"),origin,str(RECORDS/"window-profile")]
        if preview:command.append("--preview")
        return subprocess.Popen(command,cwd=target,close_fds=True)
