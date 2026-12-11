"""Build the x64 .NET Framework WebView2 window from Microsoft's pinned NuGet SDK."""
import hashlib
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from urllib.request import urlopen

SDK_VERSION="1.0.3405.78"
SDK_SHA256="d035807b2aaba871e8c014759626f566e96934e6ce6f0587056ee81d5228c373"
PACKAGE="microsoft.web.webview2"
SDK_URL=f"https://api.nuget.org/v3-flatcontainer/{PACKAGE}/{SDK_VERSION}/{PACKAGE}.{SDK_VERSION}.nupkg"
ROOT=Path(__file__).resolve().parent
ASSETS={
    "lib/net462/Microsoft.Web.WebView2.Core.dll":"Microsoft.Web.WebView2.Core.dll",
    "lib/net462/Microsoft.Web.WebView2.WinForms.dll":"Microsoft.Web.WebView2.WinForms.dll",
    "runtimes/win-x64/native/WebView2Loader.dll":"WebView2Loader.dll",
    "LICENSE.txt":"WebView2-LICENSE.txt",
    "NOTICE.txt":"WebView2-NOTICE.txt",
}

def acquire_sdk():
    cache=Path(os.environ["LOCALAPPDATA"])/"StudyWorkbench"/"build-cache"
    cache.mkdir(exist_ok=True,parents=True)
    sdk=cache/f"{PACKAGE}.{SDK_VERSION}.nupkg"
    if sdk.is_file() and hashlib.sha256(sdk.read_bytes()).hexdigest()==SDK_SHA256:
        return sdk
    # The override supports disconnected build machines, with the identical digest check.
    offline=os.environ.get("ZHIXING_WEBVIEW2_NUPKG")
    with (Path(offline).open("rb") if offline else urlopen(SDK_URL,timeout=45)) as source:
        package=source.read(16*1024*1024)
    if hashlib.sha256(package).hexdigest()!=SDK_SHA256:
        raise ValueError("WebView2 SDK 校验失败。")
    with tempfile.NamedTemporaryFile(dir=cache,delete=False) as stage:
        stage.write(package)
    try:os.replace(stage.name,sdk)
    finally:Path(stage.name).unlink(missing_ok=True)
    return sdk

def build(dest):
    dest.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(acquire_sdk()) as sdk:
        for name,target in ASSETS.items():
            with sdk.open(name) as source,(dest/target).open("wb") as out:shutil.copyfileobj(source,out)
    compiler=Path(os.environ["WINDIR"])/"Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    subprocess.run([compiler,"/nologo","/noconfig","/target:winexe","/platform:x64","/optimize+","/codepage:65001",
                    "/reference:System.dll","/reference:System.Core.dll","/reference:System.Drawing.dll","/reference:System.Windows.Forms.dll",
                    "/reference:"+str(dest/"Microsoft.Web.WebView2.Core.dll"),"/reference:"+str(dest/"Microsoft.Web.WebView2.WinForms.dll"),
                    "/win32manifest:"+str(ROOT/"window.manifest"),"/win32icon:"+str(ROOT.parent/"static/workstation.ico"),
                    "/out:"+str(dest/"StationWindow.exe"),ROOT/"StationWindow.cs"],check=True)
    return dest
