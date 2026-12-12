"""Local release preferences never travel with the source checkout."""
from contextlib import contextmanager
from pathlib import Path
import subprocess


def installation(source, setting, value):
    from workstation_paths import LOCAL_PATHS
    root = Path(LOCAL_PATHS.get("stationRoot", source)).resolve()
    marker = root / "发布包" / setting
    if not marker.is_file() or marker.read_text(encoding="utf8").strip() != value:
        return None
    if source != root:
        common = subprocess.check_output(
            ["git", "-C", str(source), "rev-parse", "--path-format=absolute", "--git-common-dir"],
            encoding="utf8").strip()
        if Path(common).resolve() != (root / ".git").resolve():
            return None
    return root


@contextmanager
def publishing(folder):
    """Windows releases the byte range lock even if the publisher exits early."""
    import msvcrt
    with (folder / ".publish.lock").open("a+b") as lock:
        lock.seek(0)
        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        try:
            yield
        finally:
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
