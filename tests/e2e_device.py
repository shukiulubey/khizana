"""
التحويل داخل المتصفح كما يراه القارئ في الموقع: من ملف ومن رابط، ثم القراءة والموقع مقطوع الشبكة.
بعد: npm run build && node scripts/site.mjs && python scripts/web_models.py --out app/dist/ocr
    python tests/e2e_device.py <كتاب مصور.pdf> [مجلد اللقطات]
"""
import functools
import sys
import tempfile
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parent.parent / "app/dist"
scan = Path(sys.argv[1]).resolve()
shots = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(tempfile.mkdtemp())
shots.mkdir(parents=True, exist_ok=True)
state = {"down": False, "parts": 0}


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if state["down"]:
            return self.connection.close()
        if self.path.endswith(".bin"):
            state["parts"] += 1
            if state["parts"] == 3:  # انقطاع أثناء التنزيل
                return self.connection.close()
        if self.path == "/scan.pdf":
            data = scan.read_bytes()
            start = int((self.headers.get("Range") or "bytes=0-")[6:-1])
            self.send_response(206 if start else 200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Length", str(len(data) - start))
            self.end_headers()
            if start:
                return self.wfile.write(data[start:])
            self.wfile.write(data[:len(data) // 2])  # انقطاع في منتصف الكتاب
            return self.connection.close()
        super().do_GET()

    def log_message(self, *a): ...


srv = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=DIST))
threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{srv.server_port}"
with sync_playwright() as pw:
    try:
        br = pw.chromium.launch(channel="chrome")
    except Exception:
        br = pw.chromium.launch()
    # كتاب رقمي يصنعه المتصفح نفسه
    maker = br.new_page()
    maker.set_content("<html lang=ar dir=rtl><body style='font:20px serif'><h1 style='text-align:center'>باب في العلم</h1>" + "<p>هذا نص من كتاب رقمي في فضل العلم على سائر الأعمال، وقد قال بعضهم إن العلم نور من عند الله لا يهدى إلى عاص.</p>" * 40)
    digital = Path(tempfile.mkdtemp()) / "كتاب رقمي.pdf"
    digital.write_bytes(maker.pdf())
    pg = br.new_context(viewport={"width": 800, "height": 1180}, has_touch=True, locale="ar").new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: print("  متصفح:", m.text[:200]) if m.type == "error" else None)
    pg.goto(url)
    for _ in range(60):  # الصفحة تعيد التحميل مرة واحدة في أول زيارة
        pg.wait_for_timeout(500)
        try:
            if pg.evaluate("crossOriginIsolated"):
                break
        except Exception:
            continue
    else:
        raise SystemExit("لم تتفعل القراءة على كل الأنوية: " + pg.evaluate("String(!!navigator.serviceWorker.controller)"))

    pg.get_by_role("button", name="أضف كتاباً").click()
    pg.screenshot(path=shots / "device-1.png")
    with pg.expect_file_chooser() as fc:
        pg.get_by_role("button", name="اختر ملفاً من جهازي").click()
    fc.value.set_files(digital)
    expect(pg.get_by_text("نص هذا الكتاب موجود داخل الملف")).to_be_visible(timeout=20000)
    pg.get_by_role("button", name="ابدأ التحويل").click()
    pg.get_by_role("button", name="اقرأ الآن").click(timeout=20000)
    pg.wait_for_timeout(1500)
    pg.keyboard.press("ArrowLeft")
    pg.wait_for_timeout(900)
    pg.screenshot(path=shots / "device-2.png")
    assert state["parts"] == 0, "الكتاب الرقمي لا يحتاج النموذج"

    pg.evaluate("location.hash = '#/'")
    pg.get_by_role("button", name="أضف كتاباً").click()
    pg.get_by_label("رابط الكتاب").fill(f"{url}/scan.pdf")
    pg.get_by_role("button", name="أضف من الرابط").click()
    try:
        expect(pg.get_by_text("أول مرة فقط")).to_be_visible(timeout=20000)
    except AssertionError:
        raise SystemExit("لم يُضف الكتاب: " + pg.locator("body").inner_text()[-400:])
    pg.screenshot(path=shots / "device-3.png")
    t = time.time()
    pg.get_by_role("button", name="ابدأ التحويل").click()
    expect(pg.locator(".batch")).to_contain_text("تنزيل ملف القراءة", timeout=20000)
    expect(pg.locator(".batch")).to_contain_text(": ١ من", timeout=200000)
    state["down"] = True  # النموذج نزل: بقية العمل بلا شبكة
    pg.screenshot(path=shots / "device-4.png")
    pg.get_by_role("button", name="اقرأ الآن").click(timeout=400000)
    print(f"تحويل الكتاب المصور: {time.time() - t:.0f} ثانية")
    pg.wait_for_timeout(1500)
    pg.keyboard.press("ArrowLeft")
    pg.wait_for_timeout(900)
    pg.screenshot(path=shots / "device-5.png")
    pg.reload()  # فتح الموقع من جديد دون إنترنت
    expect(pg.locator(".where")).not_to_be_empty(timeout=15000)
    pg.evaluate("location.hash = '#/'")
    expect(pg.locator(".resume")).to_be_visible()
    pg.screenshot(path=shots / "device-6.png")
    text = pg.evaluate("""async () => { const r = indexedDB.open('khizana'); const db = await new Promise(o => r.onsuccess = () => o(r.result));
      const q = db.transaction('ocr').objectStore('ocr').getAll(); const all = await new Promise(o => q.onsuccess = () => o(q.result));
      return all.filter(p => p.engine === 'device').map(p => `${p.page} [${p.status}] ` + p.blocks.map(b => `${b.type}: ${b.text ?? b.halves?.join(' * ') ?? ''}`).join('\\n')).join('\\n---\\n') }""")
    (shots / "device.txt").write_text(text, encoding="utf-8")
    assert len(text) > 200 and not errors, errors
    br.close()
print("نجح التحويل داخل المتصفح ودون إنترنت")
