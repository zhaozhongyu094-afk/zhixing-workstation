"""Build and sign the personal APK with the installed Android SDK and JDK."""
import base64
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SDK = Path(os.environ.get("ANDROID_HOME", "E:/DevEnvironment/SDKs/Android"))
JAVA = Path(os.environ.get("JAVA_HOME", "C:/Program Files/Java/jdk-17")) / "bin"
TOOLS = SDK / "build-tools/35.0.0"
PLATFORM = SDK / "platforms/android-36/android.jar"
OUT = Path(os.environ["ZHIXING_APK_OUT"]) if "ZHIXING_APK_OUT" in os.environ else ROOT / "安卓/知行工作站.apk"
KEY_DIR = Path(os.environ["LOCALAPPDATA"]) / "StudyWorkbench/android-signing"


def run(*args, env=None):
    subprocess.run([str(v) for v in args], check=True, env=env)


def sign_env():
    passwd = KEY_DIR / "password"
    keystore = KEY_DIR / "release.p12"
    if not passwd.is_file() or not keystore.is_file():
        raise FileNotFoundError("缺少原版签名文件，请恢复本机的 android-signing 备份。")
    return dict(os.environ, WORKSTATION_KEY_PASS=passwd.read_text(encoding="ascii")), keystore


def main():
    OUT.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        classes = tmp/"classes"
        classes.mkdir()
        boot = os.pathsep.join(map(str, (TOOLS/"core-lambda-stubs.jar", PLATFORM)))
        profile=HERE/"src/local/zhixing/station/StationProfile.java"
        manifest=HERE/"AndroidManifest.xml";resources=HERE/"res"
        stage_ca=os.environ.get("ZHIXING_DIARY_STAGE_CA")
        if stage_ca:
            profile=tmp/"StationProfile.java"
            profile.write_text((HERE/"src/local/zhixing/station/StationProfile.java").read_text().replace("DIARY_STAGE=false","DIARY_STAGE=true")
                .replace('STAGE_ORIGIN=""','STAGE_ORIGIN="https://localhost:18767"'),encoding="utf8")
            text=manifest.read_text(encoding="utf8").replace('package="local.zhixing.station"','package="local.zhixing.station.diarytest"')
            text=text.replace('android:name=".','android:name="local.zhixing.station.').replace('local.zhixing.station.install','local.zhixing.station.diarytest.install')
            text=text.replace('android:versionName="2.2.1"','android:versionName="2.2.1-preview.1"')
            text=text.replace('android:label="知行工作站"','android:label="知行日记验收"').replace('<application ','<application android:networkSecurityConfig="@xml/diary_stage_tls" ')
            manifest=tmp/"AndroidManifest.xml";manifest.write_text(text,encoding="utf8")
            resources=tmp/"res";shutil.copytree(HERE/"res",resources)
            (resources/"raw").mkdir(exist_ok=True);shutil.copyfile(stage_ca,resources/"raw/stage_ca.pem")
            (resources/"xml/diary_stage_tls.xml").write_text('<network-security-config><domain-config cleartextTrafficPermitted="false"><domain>localhost</domain><trust-anchors><certificates src="@raw/stage_ca"/></trust-anchors></domain-config></network-security-config>',encoding="utf8")
        run(JAVA/"javac.exe", "-encoding", "UTF-8", "-source", "8", "-target", "8", "-bootclasspath", boot,
            "-d", classes, HERE/"src/local/zhixing/station/MainActivity.java", HERE/"src/local/zhixing/station/StatusLine.java",
            HERE/"src/local/zhixing/station/OfflineWiki.java", HERE/"src/local/zhixing/station/WikiImages.java", HERE/"src/local/zhixing/station/SoftwareUpdate.java",
            HERE/"src/local/zhixing/station/InstallFile.java", HERE/"src/local/zhixing/station/CloudWiki.java", HERE/"src/local/zhixing/station/CloudImages.java", HERE/"src/local/zhixing/station/WorkspaceSync.java",
            HERE/"src/local/zhixing/station/DeviceAccess.java", HERE/"src/local/zhixing/station/StationSync.java",
            HERE/"src/local/zhixing/station/SyncJob.java", HERE/"src/local/zhixing/station/ChangeJournal.java",
            HERE/"src/local/zhixing/station/StationWidget.java", HERE/"src/local/zhixing/station/LiveStatus.java",
            HERE/"src/local/zhixing/station/TimetableSlot.java", HERE/"src/local/zhixing/station/ClassReminder.java",
            HERE/"src/local/zhixing/station/ChangeNotice.java", profile, HERE/"src/local/zhixing/station/DiaryBook.java", HERE/"src/local/zhixing/station/DiarySync.java")
        run(JAVA/"jar.exe", "cf", tmp/"classes.jar", "-C", classes, ".")
        run(JAVA/"java.exe", "-cp", TOOLS/"lib/d8.jar", "com.android.tools.r8.D8", "--release", "--min-api", "34",
            "--lib", PLATFORM, "--output", tmp, tmp/"classes.jar")
        assets = tmp/"assets"
        shutil.copytree(HERE/"assets", assets)
        page = assets/"dashboard.html"
        html = page.read_text(encoding="utf-8")
        # Bundle the shared material from the desktop entry points for fully offline rendering.
        for ext, element in (("css", "style"), ("js", "script")):
            tag = f"<!-- workstation-material:{ext} -->"
            source = (ROOT/"static"/f"workstation.{ext}").read_text(encoding="utf-8")
            material, boundary, desktop = source.partition("/* Desktop workstation */")
            if html.count(tag) != 1 or not boundary or not desktop.strip():
                raise ValueError(f"Missing workstation material boundary in {ext}")
            html = html.replace(tag, f"<{element}>{material}</{element}>")
        for name, element in (("timetable.js","script"),("timetable.css","style"),("reader-vendor/markdown-it.min.js","script"),
                             ("reader-vendor/temml.min.js","script"),("reader-vendor/temml.css","style"),
                             ("diary.js","script"),("diary.css","style"),("notereader.css","style"),("notereader.js","script")):
            tag = f"<!-- shared:{name} -->"
            if html.count(tag) != 1:
                raise ValueError(f"Missing shared asset {name}")
            source=(ROOT/"static"/name).read_text(encoding="utf8")
            if name.endswith("temml.css"):
                font=base64.b64encode((ROOT/"static/reader-vendor/Temml.woff2").read_bytes()).decode()
                source=source.replace("url('Temml.woff2')","url(data:font/woff2;base64,"+font+")")
            if element=="script":source=source.replace("</script",r"<\/script")
            html=html.replace(tag,f"<{element}>{source}</{element}>")
        licenses=assets/"licenses";licenses.mkdir(exist_ok=True)
        for notice in (ROOT/"static/reader-vendor").glob("*LICENSE*.txt"):
            shutil.copy2(notice,licenses/notice.name)
        for name, tag in (("chrome.css","<!-- phone:chrome.css -->"),("chrome.js","/* phone:chrome.js */")):
            if html.count(tag)!=1:raise ValueError(f"Missing Android UI asset {name}")
            material=(HERE/"ui"/name).read_text(encoding="utf8")
            html=html.replace(tag,f"<style>{material}</style>" if name.endswith(".css") else material)
        page.write_text(html, encoding="utf-8")
        run(TOOLS/"aapt.exe", "package", "-f", "-M", manifest, "-I", PLATFORM,
            "-S", resources, "-A", assets, "-F", tmp/"raw.apk")
        with zipfile.ZipFile(tmp/"raw.apk", "a", zipfile.ZIP_DEFLATED) as apk:
            apk.write(tmp/"classes.dex", "classes.dex")
        run(TOOLS/"zipalign.exe", "-P", "16", "-f", "4", tmp/"raw.apk", tmp/"aligned.apk")
        env, key = sign_env()
        signer = (JAVA/"java.exe", "-jar", TOOLS/"lib/apksigner.jar")
        run(*signer,"sign", "--ks", key, "--ks-pass", "env:WORKSTATION_KEY_PASS", "--ks-key-alias", "station",
            "--v4-signing-enabled", "false", "--out", tmp/"signed.apk", tmp/"aligned.apk", env=env)
        certificate = subprocess.check_output([*signer, "verify", "--print-certs", tmp/"signed.apk"], encoding="utf8")
        original = "eeb70017412c96f57113f62f54878af3be68add79c4de7b48377b99c43214a03"
        if f"Signer #1 certificate SHA-256 digest: {original}" not in certificate:
            raise ValueError("签名与已发行的 1.7 不一致。")
        run(*signer,"verify","--verbose",tmp/"signed.apk")
        stage = OUT.with_suffix(".partial")
        shutil.copyfile(tmp/"signed.apk",stage)
        os.replace(stage,OUT)
    print(OUT)


if __name__ == "__main__":
    main()
