"""Publish a matching Windows build and apply it once the owner's window closes."""
from contextlib import closing
from datetime import datetime
import dis
import hashlib
from http.client import HTTPException
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from urllib.request import ProxyHandler, Request, build_opener

import release_owner

ROOT = Path(__file__).resolve().parent
SETTING = "软件更新/auto-install.enabled"
OPT_IN = "zhixing-windows-auto-v1"
ORIGIN = "http://127.0.0.1:8765"


def installation():
    return release_owner.installation(ROOT, SETTING, OPT_IN)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify_exe(exe, build, version):
    """Check the entry point and embedded version without running the candidate."""
    from PyInstaller.archive.readers import CArchiveReader
    archive = CArchiveReader(str(exe))
    if "app" not in archive.toc or "local_candidate" in archive.toc:
        raise ValueError("Windows 更新必须使用可写的正式程序")
    code = archive.open_embedded_archive("PYZ.pyz").extract("release_updates")
    values = {}
    previous = None
    for inst in dis.get_instructions(code):
        if inst.opname == "STORE_NAME" and previous and previous.opname == "LOAD_CONST":
            values[inst.argval] = previous.argval
        previous = inst
    if (values.get("BUILD"), values.get("VERSION")) != (build, version):
        raise ValueError("Windows 程序内的版本与发布清单不一致")
    if str(Path("window_payload/StationWindow.exe")) not in archive.toc:
        raise ValueError("Windows 安装包缺少桌面窗口")
    for asset in (ROOT / "static").rglob("*"):
        if not asset.is_file():
            continue
        name = str(asset.relative_to(ROOT))
        if name not in archive.toc or archive.extract(name) != asset.read_bytes():
            raise ValueError("Windows 程序的界面资源与当前源码不一致")


def rollback_copy(root, channel, new):
    """A newer release may supersede the pending one before the user closes the app."""
    import release_updates as updates
    record = json.loads((channel / "auto-update.json").read_text(encoding="utf8"))
    tag = record["backup"]
    if record["sha256"] != new["windows"]["sha256"] or Path(tag).name != tag or not tag.startswith("build-"):
        raise ValueError("缺少与本次升级匹配的旧版备份")
    folder = root / "发布包/Windows升级备份" / tag
    old = updates.verify_manifest((folder / "release.json").read_bytes(), desktop=True)
    if old["build"] >= new["build"]:
        raise ValueError("自动更新不能降级")
    for key in ("windows", "android"):
        updates.validated(folder / old[key]["file"], old[key])
    updates.validated(root / "知行工作站.exe", old["windows"])
    return tag, old


def snapshot(root, private):
    import release_updates as updates
    private.mkdir(parents=True)
    for source in (root / "reviewed.json", updates.RECORDS / "workstation-paths.json"):
        if source.is_file():
            dest = private / source.name
            shutil.copyfile(source, dest)
            if digest(source) != digest(dest):
                raise ValueError("工作站配置备份校验失败")
    for name in ("personal.sqlite3", "study-view-v1.sqlite3", "desktop-wiki-daily.sqlite3"):
        source = updates.RECORDS / name
        if source.is_file():
            with closing(sqlite3.connect(source.resolve().as_uri()+"?mode=ro", uri=True)) as live, \
                    closing(sqlite3.connect(private / name)) as copy:
                live.backup(copy)
                if copy.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                    raise ValueError("本地数据库备份不完整")


def backup(root, channel, old):
    """Keep signed rollback files separate from private profile snapshots."""
    import release_updates as updates
    target = root / "知行工作站.exe"
    if digest(target) != old["windows"]["sha256"]:
        return rollback_copy(root, channel, old)
    updates.validated(target, old["windows"])
    tag = f"build-{old['build']}-" + datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    folder = root / "发布包/Windows升级备份" / tag
    folder.mkdir(parents=True)
    for key in ("windows", "android"):
        entry = old[key]
        source = target if key == "windows" else channel / entry["file"]
        dest = folder / entry["file"]
        shutil.copyfile(source, dest)
        updates.validated(dest, entry)
    shutil.copyfile(channel / "release.json", folder / "release.json")
    if updates.verify_manifest((folder / "release.json").read_bytes(), desktop=True) != old:
        raise ValueError("备份期间桌面清单已变化")
    snapshot(root, updates.RECORDS / "backups/windows" / tag)
    return tag, old


def official_apk(root):
    import release_updates as updates
    folder = root / "发布包/安卓软件更新"
    manifest = folder / "release.json"
    if not manifest.is_file():
        return None
    data = updates.verify_manifest(manifest.read_bytes())
    if (data["build"], data["version"]) != (updates.BUILD, updates.VERSION):
        return None
    path = folder / data["android"]["file"]
    updates.validated(path, data["android"])
    return path


def prepare(root, channel, apk, exe):
    import publish_release
    import release_updates as updates
    old = updates.verify_manifest((channel / "release.json").read_bytes(), desktop=True)
    if old["build"] > updates.BUILD:
        raise ValueError("桌面已有更新的版本，停止发布")
    if old["build"] == updates.BUILD:
        if old["version"] != updates.VERSION:
            raise ValueError("此 Windows 构建号已用于其他版本")
        updates.validated(apk, old["android"])
        if exe is not None:
            updates.validated(exe, old["windows"])
        for key in ("windows", "android"):
            updates.validated(channel / old[key]["file"], old[key])
        return old
    with tempfile.TemporaryDirectory(dir=channel) as tmp:
        if exe is None:
            # Explicit output directories never publish, including this nested build.
            subprocess.run([sys.executable, "-B", str(ROOT / "build_windows.py"),
                            "--for-update", "--output-dir", tmp], cwd=ROOT, check=True)
            exe = Path(tmp) / "知行工作站.exe"
        else:
            # Inspect and sign the same private copy, even if an external build is still running.
            local = Path(tmp) / "candidate.exe"
            shutil.copyfile(exe, local)
            exe = local
        verify_exe(exe, updates.BUILD, updates.VERSION)
        staged = Path(tmp) / "signed"
        publish_release.publish(exe, apk, staged)
        manifest = staged / "release.json"
        new = updates.verify_manifest(manifest.read_bytes(), desktop=True)
        if (new["build"], new["version"]) != (updates.BUILD, updates.VERSION):
            raise ValueError("新清单的版本不符")
        for key in ("windows", "android"):
            entry = new[key]
            updates.validated(staged / entry["file"], entry)
            if (channel / entry["file"]).exists():
                updates.validated(channel / entry["file"], entry)
        # Recheck the other channel after packaging: it may have advanced meanwhile.
        mobile = root / "发布包/安卓软件更新"
        mobile.mkdir(exist_ok=True)
        with release_owner.publishing(mobile):
            if (mobile / "release.json").is_file():
                other = updates.verify_manifest((mobile / "release.json").read_bytes())
                if (other["build"] > new["build"] or
                        (other["build"] == new["build"] and other["android"] != new["android"])):
                    raise ValueError("安卓通道已前进或构建号冲突")
            tag, installed = backup(root, channel, old)
            if installation() != root or updates.verify_manifest(
                    (channel / "release.json").read_bytes(), desktop=True) != old:
                raise ValueError("发布前自动更新设置或桌面清单已变化")
            updates.validated(root / "知行工作站.exe", installed["windows"])
            for key in ("windows", "android"):
                name = new[key]["file"]
                os.replace(staged / name, channel / name)
            write_status(channel, "pending", new, backup=tag)
            os.replace(manifest, channel / "release.json")
            print(f"Windows build {new['build']} 已签名发布。旧版备份 {tag}。")
        return new


def write_status(channel, state, new, **extra):
    data = dict(build=new["build"], status=state, at=datetime.now().astimezone().isoformat(timespec="seconds"),
                sha256=new["windows"]["sha256"], **extra)
    temp = channel / "auto-update.tmp"
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf8")
    os.replace(temp, channel / "auto-update.json")


def machine(root, wait=False):
    """Check the actual window host and the executable behind the loopback listener."""
    command = r"""
$ErrorActionPreference='Stop'
$base = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'StudyWorkbench\window-host')) + '\'
$hostWindow = [Diagnostics.Process]::GetProcessesByName('StationWindow') |
    Where-Object { $_.MainModule.FileName.StartsWith($base,[StringComparison]::OrdinalIgnoreCase) } |
    Select-Object -First 1
if ($hostWindow) {
    if ($env:ZHIXING_WAIT_WINDOW -eq '1') { [void]$hostWindow.WaitForExit(30000) }
    'window'
    exit
}
$svc = Get-NetTCPConnection -State Listen -ErrorAction Stop |
    Where-Object { $_.LocalPort -eq 8765 -and $_.LocalAddress -eq '127.0.0.1' }
if (!$svc) { 'stopped' }
elseif ((Get-Process -Id $svc.OwningProcess).Path -eq $env:ZHIXING_TARGET_EXE) { 'running' }
else { 'other' }
"""
    shell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    state = subprocess.check_output([str(shell), "-NoProfile", "-NonInteractive", "-Command", command],
        env=dict(os.environ, ZHIXING_WAIT_WINDOW=str(int(wait)), ZHIXING_TARGET_EXE=str(root / "知行工作站.exe")),
        creationflags=subprocess.CREATE_NO_WINDOW, timeout=50).decode("ascii").strip()
    if state not in ("stopped", "running", "window"):
        raise ValueError("工作站端口被其他进程占用，未安装")
    return state


def request(install=False):
    path = "/api/install-update" if install else "/api/software-update"
    req = Request(ORIGIN + path, data=b"{}" if install else None,
                  headers={"Origin": ORIGIN, "Content-Type": "application/json"})
    with build_opener(ProxyHandler({})).open(req, timeout=30 if install else 5) as response:
        return json.load(response)


def wait_for(build):
    deadline = time.monotonic() + 75
    while time.monotonic() < deadline:
        try:
            result = request()
            if result.get("installedBuild") == build:
                return result
        except (OSError, ValueError, HTTPException):
            pass
        time.sleep(.6)
    raise TimeoutError("工作站未报告预期版本，请核对升级回执与旧版备份")


def activate(root, channel, new):
    import release_updates as updates
    target = root / "知行工作站.exe"
    entry = new["windows"]
    if digest(target) == entry["sha256"]:
        updates.validated(target, entry)
        print(f"Windows build {new['build']} 已安装，跳过重复更新。")
        return True
    for key in ("windows", "android"):
        updates.validated(channel / new[key]["file"], new[key])
    # Resume only a release prepared by this machine with a verified rollback copy.
    tag, old = rollback_copy(root, channel, new)
    if installation() != root:
        return False
    state = machine(root)
    if state == "window":
        return False
    if state == "stopped":
        subprocess.Popen([str(target), "--serve"], cwd=root, creationflags=subprocess.CREATE_NO_WINDOW)
    status = wait_for(old["build"])
    if status.get("build") != new["build"] or not status.get("ready"):
        raise ValueError("运行中的工作站未确认升级包")
    if (updates.verify_manifest((updates.CACHE / "release.json").read_bytes(), desktop=True) != new
            or updates.verify_manifest((channel / "release.json").read_bytes(), desktop=True) != new):
        raise ValueError("桌面更新缓存与发布清单不一致")
    updates.validated(updates.CACHE / entry["file"], entry)
    if json.loads((channel / "auto-update.json").read_text(encoding="utf8"))["status"] != "pending":
        # Include edits made while this release was waiting on the user's window.
        snapshot(root, updates.RECORDS / "backups/windows" / tag / datetime.now().strftime("close-%Y%m%d-%H%M%S-%f"))
    if machine(root) != "running" or installation() != root:
        return False
    if updates.verify_manifest((channel / "release.json").read_bytes(), desktop=True) != new:
        raise ValueError("切换前更新清单已变化")
    updates.validated(target, old["windows"])
    # The new installer will restart the service without reopening a window the user closed.
    hint = updates.CACHE / ("background-" + entry["sha256"])
    hint.touch()
    try:
        if not request(install=True).get("ok"):
            raise ValueError("更新程序没有确认启动")
        latest = wait_for(new["build"])
        updates.validated(target, entry)
        if latest.get("installed") != new["version"] or latest.get("ready"):
            raise ValueError("重启后版本与清单不一致")
    finally:
        hint.unlink(missing_ok=True)
    write_status(channel, "installed", new, backup=tag)
    print(f"Windows {new['version']} (build {new['build']}) 已安装并重启。")
    return True


def apply_or_defer(root, channel, new, *, background=False):
    try:
        if activate(root, channel, new):
            return True
    except Exception as exc:
        record_failure(channel, new, exc)
        raise
    if installation() == root and not background:
        tag, _ = rollback_copy(root, channel, new)
        write_status(channel, "waiting", new, backup=tag)
        subprocess.Popen([sys.executable, "-B", str(Path(__file__).resolve()), "--resume",
                          digest(channel / "release.json")], cwd=ROOT, creationflags=subprocess.CREATE_NO_WINDOW,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
        print("Windows 更新已备妥。关闭工作站窗口后将自动安装。")
    return False


def record_failure(channel, new, exc):
    receipt = channel / "auto-update.json"
    if receipt.is_file():
        record = json.loads(receipt.read_text(encoding="utf8"))
        if record.get("sha256") == new["windows"]["sha256"] and "backup" in record:
            write_status(channel, "failed", new, backup=record["backup"], error=type(exc).__name__)


def resume(expected):
    """One child of a release, bound to this exact signed manifest. No scheduled task."""
    import release_updates as updates
    root = installation()
    if root is None:
        return
    channel = root / "发布包/软件更新"
    manifest = channel / "release.json"
    while installation() == root and digest(manifest) == expected:
        try:
            if machine(root, wait=True) == "window":
                continue
        except Exception as exc:
            with release_owner.publishing(channel):
                if digest(manifest) == expected:
                    record_failure(channel, updates.verify_manifest(manifest.read_bytes(), desktop=True), exc)
            raise
        with release_owner.publishing(channel):
            if installation() != root or digest(manifest) != expected:
                return
            new = updates.verify_manifest(manifest.read_bytes(), desktop=True)
            if apply_or_defer(root, channel, new, background=True):
                return


def deliver(apk=None, exe=None):
    root = installation()
    if root is None:
        return False
    channel = root / "发布包/软件更新"
    with release_owner.publishing(channel):
        apk = apk or official_apk(root)
        if apk is None:
            print("暂缺同版本的签名 APK，保留原 Windows 版本。")
            return False
        new = prepare(root, channel, apk, exe)
        apply_or_defer(root, channel, new)
    return True


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--resume":
        resume(sys.argv[2])
    elif len(sys.argv) == 1:
        if not deliver():
            raise SystemExit("此安装未启用自动更新，或配套 APK 尚未就绪。")
    else:
        raise SystemExit("用法：python windows_release.py")
