"""Resolve installation-specific paths without putting them in the source tree."""
import json
import os
import sys
from pathlib import Path

profile = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "StudyWorkbench"
config = Path(os.environ.get("ZHIXING_PATHS_FILE", profile / "workstation-paths.json"))
LOCAL_PATHS = json.loads(config.read_text(encoding="utf-8-sig")) if config.is_file() else {}

# A standalone release can sit beside reviewed.json or refer to its installation.
if getattr(sys, "frozen", False):
    install_dir = Path(sys.executable).resolve().parent
    ROOT = install_dir if (install_dir / "reviewed.json").is_file() else Path(LOCAL_PATHS.get("stationRoot", install_dir))
else:
    ROOT = Path(__file__).resolve().parent
WIKI = ROOT / LOCAL_PATHS.get("wikiRoot", "wiki-vault")
