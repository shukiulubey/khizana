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
from server.blocks import blocks_from_markdown, clean_model_text
from server.config import load_config
from server.engines import ENGINES, EngineUnavailable, OCREngine, PageText
from server.engines.nuqta import NuqtaEngine, fit_page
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


def proc(can_batch=lambda: True, profile="cpu", **over):
    engines = {n: Fake(n, uploads=n == "mistral") for n in ENGINES} | over
    return Processor({**load_config(), "profile": profile}, engines, can_batch)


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
    text = clean_model_text("<think>\n\n</think>\n# باب\n<table><tr><td>أ</td><td>١</td></tr></table>\nسطر\nتابع")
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


def test_nuqta(openai_server):
    cfg = load_config()
    e = NuqtaEngine({**cfg["engines"]["nuqta"], "endpoint": openai_server["url"]}, cfg)
    assert e.check() is None
    assert e.recognize(IMG).blocks == [{"type": "text", "text": "نص"}]
    assert openai_server["requests"][0]["temperature"] == 0
    openai_server["finish"] = "length"
    with pytest.raises(EngineUnavailable):
        e.recognize(IMG)


def test_nuqta_image_size():
    w, h = fit_page(Image.new("RGB", (1000, 1400))).size
    assert 2_300_000 < w * h <= 2_400_000
    assert fit_page(Image.new("RGB", (600, 60))).size == (600, 60)


# --- الطابور ---

def test_auto_prefers_waraqa_and_never_uploads():
    p = proc()
    assert p.process(Job(IMG, "auto"))["engine"] == "waraqa"
    assert p.process(Job(IMG, "auto", manuscript=True))["engine"] == "nuqta"
    p = proc(waraqa=Fake("waraqa", ready=False), nuqta=Fake("nuqta", ready=False))
    with pytest.raises(EngineUnavailable):
        p.process(Job(IMG, "auto", allow_upload=True))
    assert p.engines["mistral"].calls == 0


def test_tables_escalate_only_to_4b():
    table = Fake("waraqa", "| أ | ب |")
    assert proc(waraqa=table).process(Job(IMG, "auto"))["engine"] == "waraqa"
    assert proc(waraqa=table, profile="gpu").process(Job(IMG, "auto"))["engine"] == "nuqta"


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
