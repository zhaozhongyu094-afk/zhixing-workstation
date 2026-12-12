"""Publish the built EXE and APK as an atomic, signed release in the local distribution folder."""
import argparse
import base64
import hashlib
import json
import os
import shutil
import tempfile
from pathlib import Path
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.serialization.pkcs12 import load_key_and_certificates
import release_updates as updates


def publish(exe,apk,channel=updates.CHANNEL,build=updates.BUILD,version=updates.VERSION):
    import subprocess
    # Verify the metadata of the actual APK, including the signer, before signing the release manifest.
    sdk=Path(os.getenv("ANDROID_HOME") or os.getenv("ANDROID_SDK_ROOT") or Path(os.environ["LOCALAPPDATA"])/"Android/Sdk")/"build-tools/35.0.0"
    java=Path(os.environ["JAVA_HOME"])/"bin/java.exe" if os.getenv("JAVA_HOME") else "java"
    with tempfile.TemporaryDirectory() as tmp:
        staged=Path(tmp)/"package.apk";shutil.copyfile(apk,staged)
        verified_digest=hashlib.sha256(staged.read_bytes()).hexdigest()
        details=subprocess.check_output([sdk/"aapt.exe","dump","badging",staged]).splitlines()[0].decode("utf8")
        if f"name='local.zhixing.station' versionCode='{build}' versionName='{version}'" not in details:
            raise ValueError("APK 版本与发布清单不一致")
        signer=subprocess.check_output([java,"-jar",sdk/"lib/apksigner.jar","verify","--print-certs",staged]).decode("utf8")
        if f"Signer #1 certificate SHA-256 digest: {updates.PIN}" not in signer.splitlines():
            raise ValueError("APK 签名不符")
    keys=Path(os.environ["LOCALAPPDATA"])/"StudyWorkbench/android-signing"
    key,cert,_=load_key_and_certificates((keys/"release.p12").read_bytes(),(keys/"password").read_bytes().strip())
    channel.mkdir(parents=True,exist_ok=True)
    data=dict(format="zhixing-release-v1",build=build,version=version)
    platforms={"android":apk}
    if exe is None:data["scope"]="android"
    else:platforms["windows"]=exe
    with tempfile.TemporaryDirectory(dir=channel) as raw:
        temp=Path(raw)
        for platform,file in platforms.items():
            name=f"{platform}-{build}{file.suffix}";dest=temp/name;shutil.copyfile(file,dest)
            data[platform]=dict(file=name,size=dest.stat().st_size,sha256=hashlib.sha256(dest.read_bytes()).hexdigest())
        if data["android"]["sha256"]!=verified_digest:
            raise ValueError("签名校验后 APK 已变化，请重新发布")
        if channel in (updates.CHANNEL,updates.MOBILE_CHANNEL):
            other=updates.MOBILE_CHANNEL if channel==updates.CHANNEL else updates.CHANNEL
            if (other/"release.json").is_file():
                previous=updates.verify_manifest((other/"release.json").read_bytes())
                if previous["build"]==build and previous["android"]!=data["android"]:
                    raise ValueError("另一发布通道已使用此安卓构建号")
        payload=json.dumps(data,ensure_ascii=False,separators=(",",":")).encode()
        b64=lambda v:base64.b64encode(v).decode("ascii")
        envelope=dict(payload=b64(payload),signature=b64(key.sign(payload,padding.PKCS1v15(),hashes.SHA256())),
                      certificate=b64(cert.public_bytes(serialization.Encoding.DER)))
        manifest=json.dumps(envelope,separators=(",",":")).encode()
        updates.verify_manifest(manifest)
        for platform in platforms:
            obj=data[platform]
            existing=channel/obj["file"]
            if existing.exists():updates.validated(existing,obj)
        for platform in platforms:
            name=data[platform]["file"]
            os.replace(temp/name,channel/name)
        (temp/"release.json").write_bytes(manifest);os.replace(temp/"release.json",channel/"release.json")


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--windows",type=Path,help="验收通过的可写 Windows 程序")
    parser.add_argument("--android",type=Path,help="验收通过的签名 APK")
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument("--android-only",action="store_true",help="仅发布安卓，不触发桌面更新")
    mode.add_argument("--both",action="store_true",help="本机双端发布，自动构建或复用同版本 Windows 程序")
    args=parser.parse_args()
    import windows_release
    apk=args.android or updates.ROOT/"安卓/知行工作站.apk"
    if args.android_only or args.both:
        from android_release import after_build
        if args.both and windows_release.installation() is None:
            parser.error("本机未启用 Windows 自动更新")
        if after_build(apk):
            if args.both and not windows_release.deliver(exe=args.windows):
                raise ValueError("安卓已推送，桌面版本号不同，未更新 Windows")
            return
        if args.both:
            parser.error("本机未启用安卓自动推送")
        import xml.etree.ElementTree as ET
        manifest=ET.parse(updates.ROOT/"android/AndroidManifest.xml").getroot()
        ns="{http://schemas.android.com/apk/res/android}"
        publish(None,apk,updates.MOBILE_CHANNEL,int(manifest.attrib[ns+"versionCode"]),manifest.attrib[ns+"versionName"])
    elif windows_release.installation() is not None:
        if not windows_release.deliver(args.android, args.windows):
            raise ValueError("未找到同版本的签名 APK，桌面版保持不变")
    else:
        publish(args.windows or updates.ROOT/"发布包/待发布/知行工作站.exe", apk)


if __name__=="__main__":
    main()

