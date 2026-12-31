"""
اختبار التطبيق كاملاً في متصفح حقيقي مع الخدمة الحقيقية.
النموذج وحده محاكى، لأن أوزانه لا تُرفع مع المشروع.
    pip install playwright && python tests/e2e.py [مجلد لقطات الشاشة]
"""
import io
import subprocess
import sys
import tempfile
import threading
import zipfile
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from server.__main__ import make_handler  # noqa: E402
from server.config import load_config  # noqa: E402
from server.engines import ENGINES, OCREngine, PageText  # noqa: E402
from server.jobs import Processor  # noqa: E402

SHOTS = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(tempfile.mkdtemp())
SHOTS.mkdir(parents=True, exist_ok=True)

PARA = "هذا نص تجريبي كُتِبَ لاختبار القارئ، وفيه فقرات طويلة تكفي لملء الصفحة، وتشكيلٌ في بعض الكلمات حتى يظهر أثر الخط وتباعد الأسطر. "


class Fake(OCREngine):
    def __init__(self, name):
        self.name, self.uploads = name, name == "mistral"

    def check(self):
        return None

    def recognize(self, image):
        return PageText(
            [{"type": "heading", "text": "بَابُ الْعِلْمِ"}, {"type": "text", "text": PARA * 2},
             {"type": "verse", "halves": ["هذا مثال الشطر الأول في السطر", "وذاك مثال الشطر الثاني في الأثر"]},
             {"type": "table", "rows": [["الباب", "الصفحة"], ["الأول", "١٢"]]}, {"type": "footnote", "text": "(١) حاشية."}],
            [{"text": "بَابُ الْعِلْمِ", "box": [0.35, 0.08, 0.65, 0.13]}])


def epub() -> bytes:
    """بلا dir ولا page-progression، ولغته مكتوبة خطأً، وفيه شيفرة وصورة تتبع خارجية."""
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("mimetype", "application/epub+zip", zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
        items = "".join(f'<item id="c{i}" href="c{i}.xhtml" media-type="application/xhtml+xml"/>' for i in (1, 2))
        z.writestr("c.opf", f'<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">t</dc:identifier><dc:title>كتاب &lt;img src=x onerror=window.top.PWN=1&gt; التجربة</dc:title><dc:creator>مؤلف تجريبي</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="n" href="n.xhtml" media-type="application/xhtml+xml" properties="nav"/>{items}</manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>')
        z.writestr("n.xhtml", '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">الفصل الأول</a></li><li><a href="c2.xhtml">الفصل الثاني</a></li></ol></nav></body></html>')
        for i, t in ((1, "الفصل الأول"), (2, "الفصل الثاني")):
            extra = "<p>وهنا كلمةٌ نَادِرَةٌ جِدًّا للبحث.</p>" if i == 2 else ""
            z.writestr(f"c{i}.xhtml", f'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title><script>window.top.PWN=1</script></head><body dir="ltr" onload="window.top.PWN=1"><h1>{t}</h1><img src="https://tracker.example/x.png" alt=""/>{f"<p>{PARA * 3}</p>" * 8}{extra}</body></html>')
    return b.getvalue()


def main():
    p = Processor(load_config(), {n: Fake(n) for n in ENGINES}, lambda: True).start()
    srv = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(p, "tok"))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}/"
    tmp = Path(tempfile.mkdtemp())
    (tmp / "a.epub").write_bytes(epub())
    with sync_playwright() as pw:
        try:
            br = pw.chromium.launch(channel="chrome")
        except Exception:
            br = pw.chromium.launch()
        pg = br.new_page()
        pg.set_content(f'<html dir=rtl><style>@page{{size:A5;margin:18mm}}body{{font:15pt/1.9 serif}}h2{{text-align:center}}div{{break-after:page}}</style>{"".join(f"<div><h2>باب العلم {i}</h2><p>{PARA * 4}</p></div>" for i in (1, 2, 3))}</html>')
        png = pg.screenshot()
        (tmp / "كتاب مصور.pdf").write_bytes(pg.pdf(prefer_css_page_size=True))
        (tmp / "p1.png").write_bytes(png)
        (tmp / "p2.png").write_bytes(png)
        pg.close()

        ctx = br.new_context(viewport={"width": 1280, "height": 800}, locale="ar")
        pg = ctx.new_page()
        errors, outside = [], []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        # المتصفح يسجل الطلب ثم يحجبه، فالمهم سبب الفشل: يجب أن يكون سياسة الحماية لا خطأ الشبكة
        def ended(r):
            if r.url.startswith("http") and not r.url.startswith(base) and r.failure != "csp":
                outside.append((r.url, r.failure))
        pg.on("requestfailed", ended)
        pg.on("requestfinished", ended)
        shot = lambda n: pg.screenshot(path=SHOTS / f"{n}.png")  # noqa: E731

        pg.goto(base + "#token=tok")
        assert "token" not in pg.url
        expect(pg.get_by_role("heading", name="أضف أول كتاب إلى خزانتك")).to_be_visible()
        shot("01-empty")

        def add(*names):
            with pg.expect_file_chooser() as fc:
                pg.locator("main button.main", has_text="أضف كتاباً").click()
            fc.value.set_files([tmp / n for n in names])

        add("a.epub", "كتاب مصور.pdf")
        expect(pg.locator(".shelf .book")).to_have_count(2)
        add("p1.png", "p2.png")
        expect(pg.locator(".shelf .book")).to_have_count(3)
        add("a.epub")
        expect(pg.locator(".toast")).to_contain_text("موجود")
        expect(pg.locator(".shelf .book")).to_have_count(3)

        # ---- EPUB ----
        pg.locator(".shelf a", has_text="التجربة").click()
        expect(pg.locator(".where")).to_contain_text("الفصل الأول")
        def frame():
            """إطار الفصل الحالي. قد يُستبدل لحظة تغيير المظهر، فننتظره."""
            for _ in range(50):
                found = [f for f in pg.frames if f.url.startswith("blob:")]
                if found:
                    return found[-1]
                pg.wait_for_timeout(100)
            raise AssertionError("لم يظهر محتوى الكتاب")

        assert frame().evaluate("getComputedStyle(document.body).direction") == "rtl"
        assert frame().evaluate("document.fonts.ready.then(()=>document.fonts.check('20px \"Amiri Reader\"','نص') && [...document.fonts].some(f=>f.status=='loaded'))")
        pg.wait_for_timeout(500)
        shot("02-epub")
        start = pg.locator(".where").inner_text()
        pg.keyboard.press("ArrowLeft")  # في الكتاب العربي اليسار هو الصفحة التالية
        expect(pg.locator(".where")).not_to_have_text(start)
        after = pg.locator(".where").inner_text()
        pg.wait_for_timeout(700)
        pg.reload()
        expect(pg.locator(".where")).to_have_text(after)
        pg.get_by_role("button", name="بحث في الكتاب").click()
        pg.get_by_role("searchbox").fill("نادرة جدا")
        pg.keyboard.press("Enter")
        expect(pg.locator(".results li")).to_have_count(1)
        pg.locator(".results button").click()
        expect(pg.locator(".where")).to_contain_text("الفصل الثاني")
        shot("03-search")
        pg.get_by_role("button", name="المظهر").click()
        pg.get_by_role("button", name="ليلي").click()
        pg.get_by_role("button", name="شهرزاد").click()
        pg.wait_for_timeout(500)
        shot("04-night")
        assert "Scheherazade" in frame().evaluate("getComputedStyle(document.querySelector('p')).fontFamily")
        pg.get_by_role("button", name="ورقي").click()
        pg.get_by_role("button", name="الفهرس").click()
        pg.get_by_role("button", name="الفصل الأول").click()
        expect(pg.locator(".where")).to_contain_text("الفصل الأول")
        assert pg.evaluate("window.PWN") is None, "شيفرة داخل الكتاب عملت"

        # ---- كتاب مصور ----
        pg.get_by_role("button", name="المكتبة").click()
        pg.locator(".shelf a", has_text="كتاب مصور").last.click()
        expect(pg.locator(".where")).to_have_text("١ من ٣")
        pg.wait_for_timeout(700)
        ink = pg.evaluate("(()=>{const c=document.querySelector('canvas'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=4)n+=d[i]<100;return n})()")
        assert ink > 1000, "الصفحة فارغة"
        assert pg.evaluate("getComputedStyle(document.querySelector('canvas')).direction") == "ltr", "حروف PDF ستتفكك"
        shot("05-scan")
        pg.get_by_role("button", name="صورة ونص").click()
        pg.get_by_role("button", name="استخرج النص").click()
        expect(pg.locator(".verdict strong")).to_have_text("يحتاج مراجعة")
        expect(pg.locator(".verse span")).to_have_count(2)
        expect(pg.locator(".layer span")).to_have_text("بَابُ الْعِلْمِ")
        w = pg.evaluate("document.querySelector('.layer span').getBoundingClientRect().width/document.querySelector('.layer').getBoundingClientRect().width")
        assert abs(w - 0.3) < 0.03, w
        shot("06-ocr")
        pg.get_by_role("button", name="صحّح").click()
        pg.locator("textarea").fill("نص صححته بيدي")
        pg.get_by_role("button", name="احفظ التصحيح").click()
        expect(pg.locator(".verdict strong")).to_have_text("راجعته بنفسك")

        # مخطوط: لا يصبح «نص آلي» أبداً، والمراجعة اليدوية تبقى
        pg.get_by_role("button", name="خيارات الكتاب").click()
        pg.get_by_role("checkbox").check()
        shot("07-menu")
        pg.locator("dialog").get_by_role("button", name="إلغاء").click()

        # التحويل إلى EPUB
        pg.locator(".convert").click()
        expect(pg.get_by_role("radio", name="مخطوط")).to_be_checked()
        shot("07b-convert")
        expect(pg.get_by_role("button", name="ابدأ التحويل")).to_be_in_viewport()
        pg.get_by_role("button", name="ابدأ التحويل").click()
        expect(pg.get_by_role("heading", name="الكتاب جاهز")).to_be_visible(timeout=20000)
        with pg.expect_download() as dl:
            pg.get_by_role("button", name="نزّل الملف").click()
        made = SHOTS / "converted.epub"
        dl.value.save_as(made)
        assert dl.value.suggested_filename == "كتاب مصور.epub"
        check = subprocess.run([sys.executable, "-m", "epubcheck", str(made)], capture_output=True, text=True)
        if "No module" not in check.stderr:
            assert "ERROR" not in check.stdout + check.stderr, check.stdout + check.stderr
        expect(pg.locator(".verdict strong")).to_have_text("راجعته بنفسك")
        pg.keyboard.press("ArrowLeft")
        expect(pg.locator(".where")).to_have_text("٢ من ٣")
        expect(pg.locator(".verdict strong")).to_have_text("مخطوط غير محقق")

        # السحابي يسأل أولاً
        pg.goto(base + "#/settings")
        expect(pg.locator(".engines .ok")).to_have_count(3)
        shot("08-settings")
        pg.get_by_role("radio", name="Mistral").check()
        pg.goto(base + "#/review")
        expect(pg.locator(".log tbody tr")).to_have_count(2)
        shot("09-review")
        pg.locator(".log a").first.click()
        pg.get_by_role("button", name="أعد الاستخراج").click()
        expect(pg.locator("dialog")).to_contain_text("Mistral")
        pg.locator("dialog").get_by_role("button", name="إلغاء").click()
        assert not any(j.engine == "mistral" for j in p.jobs.values())

        pg.goto(base + "#/")
        expect(pg.locator(".resume")).to_be_visible()
        expect(pg.locator(".shelf .book")).to_have_count(4)
        pg.wait_for_timeout(400)
        shot("10-library")

        # النسخة المحولة تُقرأ ككتاب نصي، ورابط الكتاب المصور يقود إليها
        pg.get_by_role("link", name="اقرأ نسخة EPUB").click()
        expect(pg.locator(".where")).not_to_be_empty()
        pg.get_by_role("button", name="الفهرس").click()
        shot("10b-converted-toc")
        pg.locator(".toc button").first.click()
        pg.wait_for_timeout(500)
        shot("10c-converted")
        text = " ".join(f.evaluate("document.body?.innerText ?? ''") for f in pg.frames if f.url.startswith("blob:"))
        assert "نص صححته بيدي" in text or "الْعِلْمِ" in text, text[:200]
        pg.goto(base + "#/")
        pg.get_by_role("button", name="كتب نصية").click()
        expect(pg.locator(".shelf .book")).to_have_count(2)
        pg.get_by_role("button", name="الكل").click()

        # ---- هاتف ----
        pg.set_viewport_size({"width": 375, "height": 760})
        shot("11-phone-library")
        assert pg.evaluate("document.documentElement.scrollWidth") <= 375
        pg.locator(".shelf a", has_text="كتاب مصور").last.click()
        expect(pg.locator(".where")).to_contain_text("من ٣")
        pg.wait_for_timeout(700)
        shot("12-phone-scan")
        box = pg.locator(".modes").bounding_box()
        assert box["x"] >= 0 and box["x"] + box["width"] <= 375, box
        pg.goto(base + "#/")
        pg.locator(".shelf a", has_text="التجربة").click()
        expect(pg.locator(".where")).to_contain_text("الفصل")
        pg.wait_for_timeout(700)
        shot("13-phone-epub")
        assert pg.evaluate("document.documentElement.scrollWidth") <= 375
        assert not errors, errors
        assert not outside, outside
        br.close()
    srv.shutdown()
    p.stop()
    print("نجح اختبار التطبيق كاملاً")


main()
