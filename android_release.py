"""Opt-in automatic Android delivery for the owner's installation and its worktrees."""
import os
from pathlib import Path
import subprocess
import time
from urllib.error import HTTPError
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parent
OPT_IN = "zhixing-android-auto-v1"


def installation():
    from workstation_paths import LOCAL_PATHS
    root = Path(LOCAL_PATHS.get("stationRoot", ROOT)).resolve()
    marker = root / "发布包/安卓软件更新/auto-publish.enabled"
    if not marker.is_file() or marker.read_text(encoding="utf8").strip() != OPT_IN:
        return None
    if ROOT != root:
        common = subprocess.check_output(
            ["git", "-C", str(ROOT), "rev-parse", "--path-format=absolute", "--git-common-dir"],
            encoding="utf8").strip()
        if Path(common).resolve() != (root / ".git").resolve():
            return None
    return root


def check_version(candidate, previous):
    if previous["build"] > candidate["build"]:
        raise ValueError("已有更高的安卓构建号，停止推送")
    if previous["build"] == candidate["build"] and (
            previous["android"] != candidate["android"] or previous["version"] != candidate["version"]):
        raise ValueError("同一安卓构建号已用于其他安装包，请提升构建号")


def sync_verified(candidate, capsule):
    import relay_sync as relay
    from release_updates import verify_manifest
    cfg = relay.read_json(relay.CONFIG)
    if not cfg.get("enabled"):
        raise ValueError("工作站未开启同步")
    for attempt in range(3):
        try:
            old = relay.read_upgrade(cfg)
            current = old.get("softwareUpdate")
            if current:
                check_version(candidate, verify_manifest(current["manifest"].encode("utf8")))
            relay.send_software(cfg, capsule, old)
            # Both PUTs require 204. The owner can also read the frozen legacy resource.
            if relay.read_upgrade(cfg) != dict(old, softwareUpdate=capsule):
                raise OSError("软件更新回读不一致")
            return
        except OSError as exc:
            if attempt == 2 or (isinstance(exc, HTTPError) and exc.code not in (408,429,500,502,503,504)):
                raise
            time.sleep(2 ** attempt)


def deliver(root, apk, build, version):
    import publish_release
    import release_updates as updates
    mobile = root / "发布包/安卓软件更新"
    pending = mobile / "待同步"
    if apk.stat().st_size > 260 * 1024:
        raise ValueError("签名 APK 超过 260 KiB，未推送")
    # Keep signed files available for a retry if connectivity fails after a PUT.
    previous = []
    for folder in (root / "发布包/软件更新", mobile, pending):
        manifest = folder / "release.json"
        if manifest.is_file():
            prior = updates.verify_manifest(manifest.read_bytes())
            if prior["build"] > build:
                raise ValueError("已有更高的安卓构建号，停止推送")
            previous.append((folder, prior))
    for folder, prior in previous:
        if prior["build"] == build:
            updates.validated(apk, prior["android"])
            if version != prior["version"]:
                raise ValueError("已有同一构建号的其他版本")
    receipt = mobile / "published.sha256"
    for folder, prior in previous:
        if (folder == mobile and prior["build"] == build and receipt.is_file()
                and receipt.read_text(encoding="ascii").strip() == prior["android"]["sha256"]
                and updates.mobile_capsule(mobile)):
            print(f"安卓 build {build} 已在软件更新，无需重复推送。")
            return
    publish_release.publish(None, apk, pending, build, version)
    capsule = updates.mobile_capsule(pending)
    if not capsule or "apk" not in capsule:
        raise ValueError("待推送 APK 校验失败")
    release = updates.verify_manifest(capsule["manifest"].encode("utf8"))
    entry = release["android"]
    for _, prior in previous:
        check_version(release, prior)
    if (mobile / entry["file"]).exists():
        updates.validated(mobile / entry["file"], entry)
    sync_verified(release, capsule)
    updates.validated(pending / entry["file"], entry)
    os.replace(pending / entry["file"], mobile / entry["file"])
    os.replace(pending / "release.json", mobile / "release.json")
    if updates.mobile_capsule(mobile) != capsule:
        raise ValueError("云端已接收，本地通道复核失败")
    receipt.write_text(entry["sha256"], encoding="ascii")
    print(f"安卓 {version} (build {build}) 已推送，兼容通道回读一致。")


def after_build(apk):
    root = installation()
    if root is None:
        return False
    ns = "{http://schemas.android.com/apk/res/android}"
    metadata = ElementTree.parse(ROOT / "android/AndroidManifest.xml").getroot().attrib
    # The OS releases the byte-range lock even if the build process is interrupted.
    import msvcrt
    with (root / "发布包/安卓软件更新/.publish.lock").open("a+b") as lock:
        lock.seek(0)
        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        try:
            deliver(root, Path(apk), int(metadata[ns+"versionCode"]), metadata[ns+"versionName"])
        finally:
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
    return True
