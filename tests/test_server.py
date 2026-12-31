import io
import json
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from server.__main__ import make_handler
from server.blocks import blocks_from_markdown
from server.config import load_config
from server.engines import ENGINES, EngineUnavailable, OCREngine, PageText
from server.engines.nuqta import NuqtaEngine
from server.jobs import Job, Processor
from server.review import classify

IMG = Image.new("RGB", (60, 80), "white")


class Fake(OCREngine):
    def __init__(self, name, text="نص", ready=True, uploads=False, delay=0):
        self.name, self.text, self.ready, self.uploads, self.delay = name, text, ready, uploads, delay
        self.calls, self.closed = 0, 0

    def check(self):
        return None if self.ready else "غير جاهز"

    def recognize(self, image):
        time.sleep(self.delay)
        self.calls += 1
        if self.text is None:
            raise RuntimeError("boom")
        return PageText(blocks_from_markdown(self.text))

    def close(self):
        self.closed += 1


def proc(can_batch=lambda: True, **over):
    engines = {n: Fake(n, uploads=n == "mistral") for n in ENGINES} | over
    return Processor(load_config(), engines, can_batch)


def wait(job, state="done", t=5):
    end = time.time() + t
    while job.state != state and time.time() < end:
        time.sleep(0.01)
    assert job.state == state, (job.state, job.error)


# --- التصنيف ---

@pytest.mark.parametrize("md,flags", [
    ("نص عادي بلا شيء", []),
    ("قال المصنف (١) رحمه الله [2]", []),
    ("توفي سنة ٧٢٨ هـ", ["numbers"]),
    ("قفا نبك من ذكرى حبيب ومنزل    بسقط اللوى بين الدخول فحومل", ["verse"]),
    ("| أ | ب |\n|---|---|\n| ج | د |", ["table"]),
    ("", ["empty"]),
])
def test_flags(md, flags):
    r = classify(blocks_from_markdown(md), manuscript=False)
    assert r["flags"] == flags
    assert r["status"] == ("to_check" if flags else "auto")


def test_manuscript_is_never_auto_or_reviewed():
    for md in ("نص نظيف", "سنة ٧٢٨", ""):
        assert classify(blocks_from_markdown(md), manuscript=True)["status"] == "unverified_manuscript"


def test_markdown_html_table_and_think():
    text = ("# باب\n<table><tr><td>أ</td><td>١</td></tr></table>\nسطر\nتابع")
    assert blocks_from_markdown(text) == [
        {"type": "heading", "text": "باب"}, {"type": "table", "rows": [["أ", "١"]]},
        {"type": "text", "text": "سطر تابع"}]


# --- waraqa على أصنافه الحقيقية ---

def test_waraqa_page_conversion():
    pytest.importorskip("waraqa")
    from waraqa.book.page import Asset, Line, Page
    from waraqa.book.roles import Role

    from server.engines.waraqa import page_to_text

    def ln(y, text, role=Role.BODY, start=False, x=(0, 100)):
        return Line((x[0], y, x[1], y + 10), text, text, role, start)

    page = Page("p", 100, 200, [
        ln(0, "رأس الصفحة", Role.HEADER), ln(20, "باب", Role.HEADING, True), ln(40, "أول", start=True),
        ln(50, "الفقرة"), ln(70, "صدر", Role.POETRY, True, (50, 100)), ln(70, "عجز", Role.POETRY, False, (0, 50)),
        ln(100, "خلية", Role.TABLE), ln(150, "حاشية", Role.FOOTNOTE, True), ln(190, "٥", Role.PAGE_NUMBER),
    ], list(range(9)), [(4, 5)], [Asset("table", (0, 95, 100, 130), "t.png", 1.0, [["خلية", "٢"]])])
    out = page_to_text(page)
    assert out.blocks == [
        {"type": "heading", "text": "باب"}, {"type": "text", "text": "أول الفقرة"},
        {"type": "verse", "halves": ["صدر", "عجز"]}, {"type": "table", "rows": [["خلية", "٢"]]},
        {"type": "footnote", "text": "حاشية"}]
    assert out.lines[1] == {"text": "باب", "box": [0, 0.1, 1, 0.15]}
    page.rotation = 90
    assert page_to_text(page).lines == []
    toc = Page("p", 100, 200, [ln(0, "باب الطهارة", start=True), ln(0, "١٢")], [0, 1], [], [], entries=[(0, 1)])
    assert page_to_text(toc).blocks == [{"type": "entry", "text": "باب الطهارة", "page": "١٢"}]
    index = Page("p", 100, 200, [ln(i * 12, f"٥{i} ذكر الملك") for i in range(6)], list(range(6)), [], [])
    assert len(page_to_text(index).blocks) == 6


# --- nuqta على خادم وهمي متوافق مع OpenAI ---

@pytest.fixture
def openai_server():
    state = {"finish": "stop", "content": "<think></think>\nنص", "requests": []}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): ...

        def reply(self, d):
            b = json.dumps(d).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)

        def do_GET(self):
            self.reply({"data": []})

        def do_POST(self):
            state["requests"].append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            self.reply({"choices": [{"finish_reason": state["finish"], "message": {"content": state["content"]}}]})

    s = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    state["url"] = f"http://127.0.0.1:{s.server_port}/v1"
    yield state
    s.shutdown()


def test_nuqta_external_server(openai_server):
    cfg = load_config()
    e = NuqtaEngine({**cfg["engines"]["nuqta"], "endpoint": openai_server["url"]}, cfg)
    assert e.check() is None and e.progress() is None
    page = Image.effect_noise((600, 800), 80)
    openai_server["content"] = "# باب\n\nنص"
    assert e.recognize(page).blocks == [{"type": "heading", "text": "باب"}, {"type": "text", "text": "نص"}]
    body = openai_server["requests"][0]
    assert body["temperature"] == 0 and "Markdown" in json.dumps(body)
    openai_server["content"] = "كلام مكرر " * 400  # النموذج دخل في حلقة
    out = e.recognize(page)
    assert out.flags == ["unreliable"] and len(out.blocks[0]["text"]) < 100
    assert classify(out.blocks, False, out.flags)["status"] == "to_check"


@pytest.mark.skipif(sys.platform == "win32", reason="مشغّل وهمي بصيغة يونكس")
def test_nuqta_managed_server(tmp_path):
    """التنزيل ثم تشغيل الخادم عند الحاجة ثم إغلاقه، بمشغّل وهمي."""
    cfg = load_config()
    e = NuqtaEngine({**cfg["engines"]["nuqta"], "dir": str(tmp_path / "n")}, cfg)
    assert "لم تُنزّل" in e.check() and not e.progress()["running"]
    (tmp_path / "n/runner").mkdir(parents=True)
    for f in e.store.files:
        (tmp_path / "n" / f["file"]).write_text("x")
    exe = tmp_path / "n/runner/llama-server"
    exe.write_text(f"""#!{sys.executable}
import json, os, sys
from http.server import *
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): ...
    def r(self, d):
        b = json.dumps(d).encode(); self.send_response(200); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self): self.r({{}})
    def do_POST(self):
        assert self.headers["Authorization"] == "Bearer " + os.environ["LLAMA_API_KEY"]
        self.rfile.read(int(self.headers["Content-Length"])); self.r({{"choices": [{{"finish_reason": "stop", "message": {{"content": "نص"}}}}]}})
HTTPServer(("127.0.0.1", int(sys.argv[sys.argv.index("--port") + 1])), H).serve_forever()
""")
    exe.chmod(0o755)
    assert e.check() is None
    assert e.recognize(IMG).blocks == [{"type": "text", "text": "نص"}]
    proc_ = e.proc
    e.close()
    assert proc_.poll() is not None
    exe.write_text("#!/bin/sh\nexit 1\n")
    with pytest.raises(EngineUnavailable, match="الذاكرة"):
        e.recognize(IMG)


# --- الطابور ---

def test_auto_prefers_waraqa_and_never_uploads():
    p = proc()
    assert p.process(Job(IMG, "auto"))["engine"] == "waraqa"
    assert p.process(Job(IMG, "auto", manuscript=True))["engine"] == "nuqta"
    p = proc(waraqa=Fake("waraqa", ready=False), nuqta=Fake("nuqta", ready=False))
    with pytest.raises(EngineUnavailable):
        p.process(Job(IMG, "auto", allow_upload=True))
    assert p.engines["mistral"].calls == 0


def test_cloud_needs_consent():
    p = proc()
    with pytest.raises(EngineUnavailable):
        p.process(Job(IMG, "mistral"))
    assert p.engines["mistral"].calls == 0
    assert p.process(Job(IMG, "mistral", allow_upload=True))["engine"] == "mistral"


def test_batch_waits_for_charger_but_open_page_does_not():
    plugged = {"v": False}
    p = proc(lambda: plugged["v"]).start()
    batch = p.submit(Job(IMG, "auto", batch=True))
    now = p.submit(Job(IMG, "auto"))
    wait(now)
    assert batch.state == "queued" and p.status()["paused"]
    plugged["v"] = True
    wait(batch)
    p.stop()


def test_failure_does_not_kill_worker_and_model_unloads():
    p = proc(waraqa=Fake("waraqa", None))
    p.cfg["power"] = {**p.cfg["power"], "unload_after_seconds": 0}
    p.start()
    bad = p.submit(Job(IMG, "waraqa"))
    wait(bad, "error")
    assert "boom" not in bad.error
    good = p.submit(Job(IMG, "nuqta"))
    wait(good)
    time.sleep(1.3)
    assert p.engines["nuqta"].closed and good.image is None
    p.stop()


def test_cancel():
    p = proc(lambda: False)
    j = p.submit(Job(IMG, "auto", batch=True))
    p.cancel(j.id)
    assert j.state == "cancelled"


# --- الشبكة ---

@pytest.fixture
def api(tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("ok")
    (tmp_path / "secret").write_text("no")
    p = proc().start()
    s = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(p, "tok", dist))
    threading.Thread(target=s.serve_forever, daemon=True).start()

    def call(path, data=None, token="tok", **h):
        req = urllib.request.Request(f"http://127.0.0.1:{s.server_port}{path}", data, {"X-Token": token, **h})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers

    yield call
    s.shutdown()
    p.stop()


def test_api(api):
    buf = io.BytesIO()
    IMG.save(buf, "PNG")
    code, body, _ = api("/api/ocr?engine=auto&manuscript=1", buf.getvalue())
    assert code == 202
    jid = json.loads(body)["id"]
    for _ in range(100):
        job = json.loads(api(f"/api/ocr/{jid}")[1])
        if job["state"] == "done":
            break
        time.sleep(0.02)
    assert job["result"]["status"] == "unverified_manuscript"
    assert api("/api/ocr", b"junk")[0] == 400
    assert api("/api/ocr?engine=x", buf.getvalue())[0] == 400


def test_api_security(api):
    assert api("/api/status", token="wrong")[0] == 401
    assert api("/")[1] == b"ok"
    assert api("/../secret")[0] == 404
    assert api("/%2e%2e/secret")[0] == 404
    assert "Access-Control-Allow-Origin" not in api("/api/status", Origin="https://evil.example")[2]
    assert api("/api/status", Origin="app://khizana")[2]["Access-Control-Allow-Origin"] == "app://khizana"


# --- معالجة كتاب كامل ---

def test_batch_resumes(tmp_path):
    pytest.importorskip("pypdfium2")
    from server.batch import run

    pdf, out = tmp_path / "b.pdf", tmp_path / "b.json"
    IMG.save(pdf, save_all=True, append_images=[IMG, IMG])
    p = proc()
    assert run(pdf, out, p, "waraqa", manuscript=True, last=2) == 0
    assert run(pdf, out, p, "waraqa", manuscript=True) == 0
    pages = json.loads(out.read_text())["pages"]
    assert [x["page"] for x in pages] == [1, 2, 3] and p.engines["waraqa"].calls == 3
    assert {x["status"] for x in pages} == {"unverified_manuscript"}


# --- مكتبة الموقع ---

def test_library_converts_resumes_and_survives_bad_book(tmp_path):
    pytest.importorskip("pypdfium2")
    from server.library import main, sources, split_name

    assert split_name("العقد الثمين - أحمد كمال (مخطوط)") == ("العقد الثمين", "أحمد كمال", True)
    pdf, out = tmp_path / "pdf", tmp_path / "library"
    pdf.mkdir()
    IMG.save(pdf / "كتاب - مؤلف.pdf", save_all=True, append_images=[IMG, IMG])
    (pdf / "تالف.pdf").write_bytes(b"%PDF junk")
    p = proc()
    assert main(p, ["--pdf", str(pdf), "--out", str(out), "--minutes", "0"]) == 2
    assert main(p, ["--pdf", str(pdf), "--out", str(out)]) == 1  # التالف وحده
    book = json.loads(next(out.glob("*/book.json")).read_text(encoding="utf-8"))
    assert book["complete"] and book["done"] == 3 and book["author"] == "مؤلف"
    calls = p.engines["waraqa"].calls
    main(p, ["--pdf", str(pdf), "--out", str(out)])
    assert p.engines["waraqa"].calls == calls  # المكتمل لا يُعاد


def test_library_links(tmp_path):
    from server.library import sources

    (tmp_path / "links.txt").write_text("# تعليق\nاسم - مؤلف | https://x.example/a.pdf\nبلا رابط\nخطر | file:///etc/passwd\n", encoding="utf-8")
    assert list(sources(tmp_path)) == [("اسم - مؤلف", None, "https://x.example/a.pdf")]


def test_waraqa_table_inside_paragraph():
    from types import SimpleNamespace as N

    from server.engines.waraqa import page_to_text

    line = lambda t, y, start: N(text=t, role="body", start=start, box=(0, y, 100, y + 10))
    page = N(order=[0, 1], lines=[line("أول الفقرة", 0, True), line("وآخرها", 50, False)], pairs=[], entries={},
             assets=[N(label="table", cells=[["أ", "ب"]], box=(0, 20, 100, 40))], rotation=0, width=100, height=100)
    assert page_to_text(page).blocks == [{"type": "text", "text": "أول الفقرة وآخرها"}, {"type": "table", "rows": [["أ", "ب"]]}]


def test_library_one_bad_page_keeps_the_rest(tmp_path):
    pytest.importorskip("pypdfium2")
    from server.library import main

    (tmp_path / "pdf").mkdir()
    IMG.save(tmp_path / "pdf/كتاب.pdf", save_all=True, append_images=[IMG, IMG])
    p = proc()
    process, n = p.process, iter(range(99))
    p.process = lambda job: process(job) if next(n) != 1 else 1 / 0
    assert main(p, ["--pdf", str(tmp_path / "pdf"), "--out", str(tmp_path / "library")]) == 1
    book = json.loads(next((tmp_path / "library").glob("*/book.json")).read_text(encoding="utf-8"))
    assert book["done"] == 2 and not book["complete"]
    assert main(p, ["--pdf", str(tmp_path / "pdf"), "--out", str(tmp_path / "library")]) == 0  # تُعاد الصفحة وحدها
