import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from ocr import engine as eng  # noqa: E402
from ocr.engine import OCREngine, OCRResult  # noqa: E402
from ocr.job_queue import OCRQueue  # noqa: E402


class FakeEngine(OCREngine):
    name = "fake"
    loads = 0

    def load(self):
        FakeEngine.loads += 1

    def recognize(self, image_path):
        return OCRResult(text=f"نص {image_path.name}", engine=self.name)


def _patch(monkeypatch):
    monkeypatch.setattr(eng, "_REGISTRY", {"fake": FakeEngine})
    monkeypatch.setattr("ocr.job_queue.create_engine", lambda name, **kw: _make())


def _make():
    e = FakeEngine()
    e.load()
    return e


def test_job_runs_and_result_saved(monkeypatch, tmp_path):
    _patch(monkeypatch)
    q = OCRQueue("fake")
    q.start()
    q.submit("p1", tmp_path / "1.png")
    for _ in range(100):
        if q.result("p1") is not None:
            break
        time.sleep(0.05)
    q.stop()
    assert isinstance(q.result("p1"), OCRResult)


def test_waits_until_allowed(monkeypatch, tmp_path):
    _patch(monkeypatch)
    allowed = {"ok": False}
    q = OCRQueue("fake", can_run=lambda: allowed["ok"], poll_seconds=0.05)
    q.start()
    q.submit("p2", tmp_path / "2.png")
    time.sleep(0.3)
    assert q.result("p2") is None  # لم يُسمح بعد
    allowed["ok"] = True
    for _ in range(100):
        if q.result("p2") is not None:
            break
        time.sleep(0.05)
    q.stop()
    assert isinstance(q.result("p2"), OCRResult)
