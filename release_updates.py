"""Signed workstation releases. The release channel contains application binaries only."""
import base64
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

from sources import ROOT, RECORDS

BUILD = 39
VERSION = "3.0.0-beta.4"
CHANNEL = ROOT / "发布包" / "软件更新"
MOBILE_CHANNEL = ROOT / "发布包" / "安卓软件更新"
PIN = "eeb70017412c96f57113f62f54878af3be68add79c4de7b48377b99c43214a03"
CACHE = RECORDS / "updates"
LOCK = threading.Lock()


def verify_manifest(raw, *, desktop=False):
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding
    data=json.loads(raw)
    cert=base64.b64decode(data["certificate"],validate=True)
    if hashlib.sha256(cert).hexdigest()!=PIN:
        raise ValueError("更新签名不匹配")
    body=base64.b64decode(data["payload"],validate=True)
    x509.load_der_x509_certificate(cert).public_key().verify(
        base64.b64decode(data["signature"],validate=True),body,padding.PKCS1v15(),hashes.SHA256())
    release=json.loads(body)
    if release.get("format")!="zhixing-release-v1" or type(release.get("build")) is not int or release["build"]<1:
        raise ValueError("更新清单格式不符")
    mobile_only=release.get("scope")=="android"
    if mobile_only and (desktop or "windows" in release):
        raise ValueError("安卓独立清单不能用于桌面更新")
    entries=(("android","apk"),) if mobile_only else (("windows","exe"),("android","apk"))
    for platform,ext in entries:
        obj=release[platform]
        if obj["file"]!=f"{platform}-{release['build']}.{ext}" or not 0<obj["size"]<=128*1024*1024 or len(obj["sha256"])!=64:
            raise ValueError("更新文件信息不符")
    return release


def validated(path,entry):
    if path.stat().st_size!=entry["size"]:
        raise ValueError("更新包大小不符")
    with path.open("rb") as stream:
        if hashlib.file_digest(stream,"sha256").hexdigest()!=entry["sha256"]:
            raise ValueError("更新包校验失败")


def mobile_capsule(channel=None):
    """Read only the publisher's verified release, never caller-supplied attachments."""
    try:
        directories=(CHANNEL,MOBILE_CHANNEL) if channel is None else (channel,)
        candidates=[]
        for folder in directories:
            manifest=folder/"release.json"
            if not manifest.is_file():continue
            raw=manifest.read_bytes()
            release=verify_manifest(raw)
            candidates.append((release,raw,folder))
        if not candidates:return None
        release,raw,directory=max(candidates,key=lambda candidate:candidate[0]["build"])
        if any(other["build"]==release["build"] and other["android"]!=release["android"] for other,_,_ in candidates):
            raise ValueError("同一安卓构建号存在不同发布文件")
        entry=release["android"]
        capsule={"manifest":raw.decode("utf8")}
        if entry["size"]<=260*1024:
            apk=(directory/entry["file"]).read_bytes()
            if len(apk)!=entry["size"] or hashlib.sha256(apk).hexdigest()!=entry["sha256"]:
                return None
            capsule["apk"]=base64.b64encode(apk).decode("ascii")
        return capsule
    except Exception:
        return None


def desktop_status():
    info=dict(installed=VERSION,installedBuild=BUILD,available=False,ready=False)
    try:
        with LOCK:
            raw=(CHANNEL/"release.json").read_bytes()
            release=verify_manifest(raw,desktop=True)
            info.update(latest=release["version"],build=release["build"])
            if release["build"]<=BUILD:return info
            info["available"]=True
            entry=release["windows"]
            CACHE.mkdir(parents=True,exist_ok=True)
            dest=CACHE/entry["file"]
            try:validated(dest,entry)
            except (OSError,ValueError):
                stage=dest.with_suffix(".partial")
                shutil.copyfile(CHANNEL/entry["file"],stage)
                validated(stage,entry)
                os.replace(stage,dest)
            tmp=CACHE/"release.tmp";tmp.write_bytes(raw);os.replace(tmp,CACHE/"release.json")
            info["ready"]=True
    except FileNotFoundError:
        info["error"]="还没有可读取的发布清单或安装包"
    except Exception:
        info["error"]="获取或校验更新失败，可稍后重试"
    return info


def start_installer():
    if not getattr(sys,"frozen",False):
        raise ValueError("请从 Windows EXE 安装桌面更新")
    state=desktop_status()
    if not state["ready"]:raise ValueError("没有已校验的较新版本")
    release=verify_manifest((CACHE/"release.json").read_bytes(),desktop=True)
    path=CACHE/release["windows"]["file"]
    validated(path,release["windows"])
    marker=CACHE/("ready-"+secrets.token_hex(12))
    process=subprocess.Popen([str(path),"--install-update",marker.name],cwd=ROOT,
                             env=dict(os.environ,PYINSTALLER_RESET_ENVIRONMENT="1"),creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        for _ in range(120):
            if marker.exists():return
            if process.poll() is not None:break
            time.sleep(.1)
        raise ValueError("新版未准备好，当前工作站继续运行")
    finally:
        marker.unlink(missing_ok=True)


def finish_install():
    release=verify_manifest((CACHE/"release.json").read_bytes(),desktop=True)
    entry=release["windows"]; running=Path(sys.executable).resolve()
    if running!=(CACHE/entry["file"]).resolve() or release["build"]!=BUILD:
        raise ValueError("更新来源或版本不匹配")
    validated(running,entry)
    if len(sys.argv)!=3 or not re.fullmatch(r"ready-[0-9a-f]{24}",sys.argv[2]):
        raise ValueError("更新请求无效")
    marker=CACHE/sys.argv[2]
    install_dir=Path.cwd().resolve()
    target=install_dir/"知行工作站.exe"
    if not target.is_file() or not (install_dir/"reviewed.json").is_file():
        raise ValueError("安装目录不符")
    stage=install_dir/"知行工作站.安装.tmp"
    shutil.copyfile(running,stage);validated(stage,entry)
    marker.touch(exist_ok=False)
    installed=False
    # Windows releases the one-file bootloader handle after the old HTTP worker exits.
    try:
        for attempt in range(80):
            try:
                os.replace(stage,target)
                installed=True
                break
            except PermissionError:
                if attempt==79:raise
                time.sleep(.25)
    finally:
        marker.unlink(missing_ok=True)
        stage.unlink(missing_ok=True)
        background=(CACHE/("background-"+entry["sha256"])).is_file()
        command=[str(target)] if installed and not background else [str(target),"--serve"]
        subprocess.Popen(command,cwd=install_dir,env=dict(os.environ,PYINSTALLER_RESET_ENVIRONMENT="1"),
                         creationflags=subprocess.CREATE_NO_WINDOW)
