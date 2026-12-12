"""Build the Windows desktop EXE with PyInstaller using the current Python environment."""
import argparse
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from windows.build_host import build as build_window

ROOT = Path(__file__).resolve().parent
NAME = "知行工作站"


def main():
    if os.name != "nt":
        raise SystemExit("请在 Windows 上构建桌面版。")
    parser=argparse.ArgumentParser()
    parser.add_argument("--for-update",action="store_true",help="构建到待发布目录，保留正在运行的 EXE")
    parser.add_argument("--diary-preview",action="store_true")
    parser.add_argument("--local-candidate",action="store_true",help="构建并排运行的本地只读候选")
    parser.add_argument("--output-dir",type=Path,help="构建到指定本地目录")
    options=parser.parse_args()
    if options.local_candidate and (options.for_update or options.diary_preview):
        parser.error("本地候选须单独构建。")
    if not (options.local_candidate or options.diary_preview or options.output_dir):
        import windows_release
        if windows_release.installation() is not None:
            if windows_release.deliver():
                return
            # Android may be built second. Never overwrite the live EXE while waiting.
            options.for_update = True
    dest = ROOT/"发布包/待发布" if options.for_update else ROOT
    if options.diary_preview:dest=ROOT/"发布包/日报与日记验收"
    if options.local_candidate:dest=ROOT/"发布包/本地候选"
    if options.output_dir:dest=options.output_dir
    dest.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="build-windows-", dir=dest.resolve()) as directory:
        staging = Path(directory)
        output = staging / "dist"
        window = build_window(staging/"native-window")
        subprocess.run([
            sys.executable, "-m", "PyInstaller", "--onefile", "--windowed", "--noupx",
            "--name", NAME, "--icon", str(ROOT / "static/workstation.ico"),
            "--add-data", f"{ROOT / 'static'}:static",
            "--add-data", f"{window}:window_payload",
            "--specpath", str(staging), "--workpath", str(staging / "work"),
            "--distpath", str(output), str(ROOT / ("local_candidate.py" if options.local_candidate else "app.py")),
        ], cwd=ROOT, check=True)
        filename=NAME+"-本地候选.exe" if options.local_candidate else NAME+".exe"
        target = dest / ("知行工作站-日记验收.exe" if options.diary_preview else filename)
        (output / (NAME + ".exe")).replace(target)
        print(target)


if __name__ == "__main__":
    main()
