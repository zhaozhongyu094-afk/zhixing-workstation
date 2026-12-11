"""Run the Windows candidate beside the installed workstation, with per-run local state."""
import argparse
from contextlib import contextmanager
import os
from pathlib import Path
from http.server import ThreadingHTTPServer
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit


PREVIEW_STYLE = """
#nav a:not(:is([href="#home"],[href="#study"],[href="#calendar"],[href="#knowledge"])), #appUpdate, #devices, #quick, [data-requires-write],
:is(#main,#dialog) :is(
  [data-view-action=tasks], [data-view-action=sharedNotebook], [data-view-action=finalReview],
  [data-view-action=editRecord], [data-view-action=import], [data-act=project], [data-act=continue], [data-act=open-source],
  [data-act=go]:not(:is([data-page=study],[data-page=calendar],[data-page=knowledge])), .note-tools a,
  a[href^="/api/import-original"], a[href^="/api/wiki-export"], a[href^="/api/wiki-image-pack"]
) {display:none}
.preview-label {color:var(--muted);font-size:.85rem}
"""
PREVIEW_SCRIPT = """
document.documentElement.dataset.preview="readonly";
function limitPreviewPage(){
  if(location.hash && !["#main","#home","#study","#calendar","#knowledge"].includes(location.hash)) location.replace("#home");
}
limitPreviewPage();
window.addEventListener("hashchange",limitPreviewPage);
"""


@contextmanager
def profile():
    temporary = tempfile.TemporaryDirectory(prefix="zhixing-local-candidate-")
    directory = Path(temporary.name)
    try:
        # sources.py selects its SQLite paths at import time. Only this process sees the override.
        os.environ["LOCALAPPDATA"] = str(directory)
        os.environ.pop("ZHIXING_DIARY_PREVIEW", None)
        yield directory
    finally:
        # WebView2 can retain profile handles briefly after its owner exits.
        for attempt in range(40):
            try:
                temporary.cleanup()
                break
            except PermissionError:
                if attempt == 39:
                    raise
                time.sleep(.25)


def use_fixture(app, wiki):
    """Exercise the normal projection and cache using synthetic sources only."""
    import sources
    app.WIKI = sources.WIKI = app.wiki_images.WIKI = wiki.resolve()

    def fixture_base(force=False):
        docs, _, subjects, issues = sources.knowledge()
        today = sources.now()[:10]
        return dict(docs=docs, subjects=subjects, issues=issues, sources={}, baseEvents=[], unscheduled=[],
                    projects=[], activities=[], trace=[], checked=sources.now(), semester=today, fromDate=today,
                    periodTimes=[])

    app.refresh = fixture_base


def serve(options):
    import app
    import release_updates

    if options.wiki:
        use_fixture(app, options.wiki)
    app.personal.initialize()

    class CandidateHandler(app.Handler):
        timeout = 10

        def dispatch(self, post):
            host = self.headers.get("Host")
            if host not in (f"127.0.0.1:{app.PORT}", f"localhost:{app.PORT}"):
                return self.reply(403, {"error":"仅允许本机访问。"})
            path = urlsplit(self.path).path
            if post:
                if options.serve and path == "/api/preview/close" and self.headers.get("Origin") == "http://"+host:
                    self.reply(200, {"closed":True})
                    self.server.shutdown()
                    return
                if path != "/api/refresh":
                    return self.reply(403, {"error":"本地候选仅供只读预览。"})
            elif path == "/":
                html = (app.ASSETS/"index.html").read_text(encoding="utf8")
                html = html.replace("</head>", '<link rel="stylesheet" href="/candidate.css"><script src="/candidate.js"></script></head>')
                html = html.replace('<div class="top-tools">', f'<div class="top-tools"><span class="preview-label">{release_updates.VERSION} 本地候选 · 只读预览</span>')
                return self.reply(200, html.encode("utf8"), "text/html; charset=utf-8")
            elif path == "/candidate.css":
                return self.reply(200, PREVIEW_STYLE.encode(), "text/css")
            elif path == "/candidate.js":
                return self.reply(200, PREVIEW_SCRIPT.encode(), "text/javascript")
            elif path == "/api/health":
                return self.reply(200, {"app":"zhixing-local-candidate","version":release_updates.VERSION})
            elif path == "/api/software-update":
                return self.reply(200, {"installed":release_updates.VERSION,"ready":False})
            elif path.startswith("/api/") and path not in ("/api/state","/api/document","/api/wiki-image","/api/wiki-search"):
                return self.reply(403, {"error":"本地候选仅供只读预览。"})
            return super().dispatch(post)

    with ThreadingHTTPServer(("127.0.0.1",options.port),CandidateHandler) as server:
        # Finish any pending snapshot before closing its temporary SQLite files.
        server.daemon_threads = False
        app.PORT = server.server_port
        url = f"http://127.0.0.1:{app.PORT}"
        if options.serve:
            if sys.stdout:
                print(url, flush=True)
            server.serve_forever()
        else:
            from native_window import launch_window
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                launch_window(url,preview=True).wait()
            finally:
                server.shutdown()
                thread.join()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serve", action="store_true", help="仅启动只读回环服务，供本地验收")
    parser.add_argument("--port", type=int, default=0, help="验收端口（默认由系统选择）")
    parser.add_argument("--wiki", type=Path, help="仅在 --serve 验收时使用的合成 Wiki 目录")
    options = parser.parse_args()
    if options.port and (not options.serve or not 1024 <= options.port <= 65535 or options.port in (8765,8766)):
        parser.error("请指定空闲的非工作站验收端口。")
    if options.wiki and (not options.serve or not options.wiki.is_dir()):
        parser.error("合成 Wiki 目录必须存在且与 --serve 一起使用。")
    if not options.serve and not getattr(sys,"frozen",False):
        parser.error("源代码验收请使用 --serve，双击候选 EXE 可打开原生窗口。")
    # The preview isolates databases and WebView state but uses the installed data locations.
    if options.wiki:
        os.environ.pop("ZHIXING_PATHS_FILE", None)
    else:
        data_dir = Path(os.environ.get("LOCALAPPDATA", Path.home()))
        os.environ.setdefault("ZHIXING_PATHS_FILE", str(data_dir / "StudyWorkbench" / "workstation-paths.json"))
    with profile():
        serve(options)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        if "--serve" not in sys.argv and os.name == "nt":
            import ctypes
            ctypes.windll.user32.MessageBoxW(0,str(exc),"知行工作站 · 本地只读候选",16)
        raise
