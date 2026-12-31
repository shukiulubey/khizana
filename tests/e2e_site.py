"""موقع القراءة كما يُنشر: ملفات ثابتة بلا خدمة، وتابلت بشبكة ضعيفة. بعد: npm run build"""
import functools
import shutil
import subprocess
import sys
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from PIL import Image, ImageDraw
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))
from server.library import main as convert  # noqa: E402
from test_server import Fake, proc  # noqa: E402

shots = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(tempfile.mkdtemp())
shots.mkdir(parents=True, exist_ok=True)
tmp = Path(tempfile.mkdtemp())
site = tmp / "khizana"  # GitHub Pages ينشر في مجلد فرعي
(tmp / "pdf").mkdir()
page = Image.new("RGB", (600, 850), "white")
ImageDraw.Draw(page).rectangle((60, 60, 540, 790), outline="black", width=6)
page.save(tmp / "pdf/كتاب الموقع - مؤلف.pdf", save_all=True, append_images=[page] * 2)
convert(proc(waraqa=Fake("waraqa", "# باب العلم\n\n" + "هذا نص طويل للقراءة. " * 60)), ["--pdf", str(tmp / "pdf"), "--out", str(tmp / "library")])
subprocess.run(["node", "scripts/make-library.mjs", str(tmp / "library")], cwd=ROOT / "app", check=True)
shutil.copytree(ROOT / "app/dist", site, ignore=shutil.ignore_patterns("library"))
shutil.copytree(tmp / "library", site / "library")


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): ...


srv = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=tmp))
threading.Thread(target=srv.serve_forever, daemon=True).start()
with sync_playwright() as pw:
    try:
        br = pw.chromium.launch(channel="chrome")
    except Exception:
        br = pw.chromium.launch()
    ctx = br.new_context(viewport={"width": 800, "height": 1180}, has_touch=True, locale="ar")
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(f"http://127.0.0.1:{srv.server_port}/khizana/")
    expect(pg.get_by_role("heading", name="كتب الموقع")).to_be_visible()
    expect(pg.get_by_role("link", name="المراجعة")).to_have_count(0)
    pg.wait_for_timeout(500)
    pg.screenshot(path=shots / "site-1.png")
    pg.get_by_role("button", name="كتاب الموقع").click()
    expect(pg.locator(".where")).not_to_be_empty()
    pg.keyboard.press("ArrowLeft")
    pg.wait_for_timeout(900)
    pg.screenshot(path=shots / "site-2.png")
    srv.shutdown()  # انقطعت الشبكة: الكتاب المفتوح محفوظ على الجهاز
    pg.evaluate("location.hash = '#/'")
    expect(pg.locator(".resume")).to_be_visible()
    pg.locator(".resume .button").click()
    expect(pg.locator(".where")).not_to_be_empty()
    assert not errors, errors
    br.close()
print("نجح اختبار موقع القراءة")
