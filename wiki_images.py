"""Local raster attachments cited by the workstation's Markdown notes."""
import io
import json
import re
import zipfile
from pathlib import Path
from urllib.parse import unquote

from sources import NOTE_ROOTS, WIKI

FORMATS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
ROOTS = (*NOTE_ROOTS, "raw/90-Attachments")
IMAGE = re.compile(r"!\[\[([^\]\n]+)\]\]|!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^\s)]+))")


def image_file(path):
    rel = Path(path)
    if rel.anchor or ".." in rel.parts or ":" in path or rel.suffix.lower() not in FORMATS:
        return None
    if rel.parts[:3]==("raw","90-Attachments","教材"):return None
    file = (WIKI / rel).resolve()
    return file if any(file.is_relative_to(WIKI.resolve() / root) for root in ROOTS) and file.is_file() else None


def references(notes):
    files = {}
    base = WIKI.resolve()
    for note in notes:
        for match in IMAGE.finditer(note["body"]):
            raw = (match[1].split("|")[0] if match[1] else match[2] or match[3]).split("#")[0]
            ref = unquote(raw)
            if not ref or ":" in ref or "\\" in ref or ref.startswith("/"):
                continue
            path = Path(ref) if ref.startswith(("wiki/", "raw/")) else Path(note["path"]).parent / ref
            resolved = (base / path).resolve()
            if resolved.is_relative_to(base):
                name = resolved.relative_to(base).as_posix()
                if name not in files and (file := image_file(name)):
                    files[name] = file
    return files


def image_pack(notes):
    files = references(notes)
    sizes = [f.stat().st_size for f in files.values()]
    if len(files) > 3000 or any(size > 16 * 1024**2 for size in sizes) or sum(sizes) > 120 * 1024**2:
        raise ValueError("本次配图超出手机离线包容量。")
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as archive:
        archive.writestr(zipfile.ZipInfo("manifest.json"), json.dumps({"format":"zhixing-images-v1","count":len(files)}))
        for name, file in sorted(files.items()):
            archive.writestr(zipfile.ZipInfo(name), file.read_bytes())
    return out.getvalue()
