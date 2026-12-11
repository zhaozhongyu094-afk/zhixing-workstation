"""Build the standalone ZIP used by EdgeOne Direct Upload."""
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT.parent / "发布包" / "zhixing-sync-relay.zip"
BLOB = "@edgeone/pages-blob"
ESBUILD = "0.28.2"


def build():
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["dependencies"][BLOB]
    with tempfile.TemporaryDirectory(prefix="zhixing-upload-") as scratch:
        workspace = Path(scratch)
        npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
        if not npm:
            raise RuntimeError("需要在 PATH 中安装 npm。")
        subprocess.run([
            npm, "install", "--prefix", str(workspace), "--no-package-lock", "--no-audit",
            "--no-fund", f"{BLOB}@{version}", f"esbuild@{ESBUILD}",
        ], cwd=workspace, check=True)
        sdk_manifest = workspace / "node_modules" / BLOB / "package.json"
        if json.loads(sdk_manifest.read_text(encoding="utf-8"))["version"] != version:
            raise RuntimeError("Blob SDK 版本不符。")
        (workspace / "sdk-entry.mjs").write_text(f"export {{ getStore }} from '{BLOB}';", encoding="utf-8")
        subprocess.run(["node", "-e", """
require('esbuild').buildSync({
  entryPoints: ['sdk-entry.mjs'], outfile: 'blob-sdk.js', bundle: true,
  platform: 'node', target: 'node20', format: 'esm', legalComments: 'inline'
});
"""], cwd=workspace, check=True)

        files = {
            "index.html": (ROOT / "public/index.html").read_bytes(),
            "cloud-functions/blob-sdk.js": (workspace / "blob-sdk.js").read_bytes(),
        }
        for route in ("zhixing", "wiki", "device"):
            name=f"cloud-functions/api/{route}.js"
            entry=(ROOT/name).read_text(encoding="utf-8")
            if entry.count(f"'{BLOB}'") != 1:
                raise ValueError("请核对云函数中的 SDK 导入。")
            module="devices" if route=="device" else "relay"
            shared=(ROOT/f"cloud-functions/{module}.js").read_text(encoding="utf-8")
            entry_lines=[line for line in entry.splitlines() if f"from '../{module}.js'" not in line]
            entry="\n".join(entry_lines)+"\n"
            shared=shared.replace("export async function ", "async function ").replace("export function ", "function ")
            shared="\n".join(line for line in shared.split("\n") if not line.startswith("export { accepted,"))
            files[name]=(shared+"\n"+entry.replace(f"'{BLOB}'", "'../blob-sdk.js'")).encode()
        # Direct Upload discovers the literal default handler declaration.
        # Bundle only its dependencies and preserve the same entry shape as the other routes.
        diary = "cloud-functions/api/diary.js"
        subprocess.run(["node", "-e", """
require('esbuild').buildSync({
  entryPoints: [process.argv[1]], outfile: 'diary-core.js', bundle: true,
  platform: 'node', target: 'node20', format: 'esm', minify: false
});
""", str(ROOT/"cloud-functions/diary.js")], cwd=workspace, check=True)
        core=(workspace/"diary-core.js").read_text(encoding="utf8")
        exports="export {\n  handleDiary\n};"
        if core.count(exports)!=1:raise ValueError("请核对日记入口")
        entry=(ROOT/diary).read_text(encoding="utf8")
        entry=entry.replace("import {handleDiary} from '../diary.js';","")
        files[diary]=(core.replace(exports,"")+"\n"+entry.replace(f"'{BLOB}'","'../blob-sdk.js'")).encode("utf8")
        OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=OUTPUT.parent, suffix=".tmp", delete=False) as file:
            pending = Path(file.name)
        try:
            with zipfile.ZipFile(pending, "w") as archive:
                for name, content in files.items():
                    info = zipfile.ZipInfo(name)
                    info.compress_type = zipfile.ZIP_DEFLATED
                    archive.writestr(info, content)
            os.replace(pending, OUTPUT)
        finally:
            pending.unlink(missing_ok=True)
    print(f"{OUTPUT} (Blob SDK {version})")


if __name__ == "__main__":
    build()
