"""
طابور المعالجة. قواعده لحماية الجهاز:
- صفحة واحدة في الوقت نفسه، وبأولوية منخفضة لدى نظام التشغيل.
- الصفحة المفتوحة أمام القارئ تسبق معالجة الكتاب كاملاً.
- معالجة الكتاب كاملاً تتوقف مؤقتاً إذا فُصل الشاحن.
- يُحذف النموذج من الذاكرة بعد مدة بلا عمل.
"""
from __future__ import annotations

import heapq
import itertools
import logging
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Callable

from PIL import Image

from .engines import ENGINES, EngineUnavailable, OCREngine
from .review import classify

log = logging.getLogger("khizana")
KEEP_FINISHED = 500


@dataclass
class Job:
    image: Image.Image | None
    engine: str
    manuscript: bool = False
    allow_upload: bool = False
    batch: bool = False
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    state: str = "queued"  # queued | running | done | error | cancelled
    result: dict | None = None
    error: str | None = None

    def view(self) -> dict:
        return {"id": self.id, "state": self.state, "result": self.result, "error": self.error}


def charger_ok() -> bool:
    try:
        import psutil

        b = psutil.sensors_battery()
    except Exception:
        return True
    return b is None or b.power_plugged is not False


def lower_priority() -> None:
    try:
        import psutil

        p = psutil.Process()
        p.nice(psutil.BELOW_NORMAL_PRIORITY_CLASS if psutil.WINDOWS else 10)
    except Exception:
        log.warning("تعذّر خفض أولوية العملية")


class Processor:
    def __init__(self, cfg: dict, engines: dict[str, OCREngine] | None = None,
                 can_batch: Callable[[], bool] = charger_ok):
        self.cfg = cfg
        self.engines = engines or {n: cls(cfg["engines"][n], cfg) for n, cls in ENGINES.items()}
        self.can_batch = (lambda: True) if not cfg["power"]["batch_requires_charger"] else can_batch
        self.jobs: dict[str, Job] = {}
        self._heap: list[tuple[int, int, Job]] = []
        self._seq = itertools.count()
        self._cv = threading.Condition()
        self._stopping = False
        self._last_work = time.monotonic()
        self._loaded = False
        self._thread = threading.Thread(target=self._run, daemon=True)

    def start(self):
        self._thread.start()
        return self

    def stop(self):
        with self._cv:
            self._stopping = True
            self._cv.notify()
        self._thread.join(timeout=10)

    def submit(self, job: Job) -> Job:
        if job.engine != "auto" and job.engine not in self.engines:
            raise ValueError("محرك غير معروف")
        with self._cv:
            self.jobs[job.id] = job
            heapq.heappush(self._heap, (int(job.batch), next(self._seq), job))
            done = [j.id for j in self.jobs.values() if j.state in ("done", "error", "cancelled")]
            for old in done[:max(0, len(done) - KEEP_FINISHED)]:
                del self.jobs[old]
            self._cv.notify()
        return job

    def cancel(self, job_id: str) -> None:
        with self._cv:
            job = self.jobs.get(job_id)
            if job and job.state == "queued":
                job.state, job.image = "cancelled", None

    def status(self) -> dict:
        waiting = [j for j in list(self.jobs.values()) if j.state == "queued"]
        return {
            "engines": {n: {"ready": (r := e.check()) is None, "reason": r, "uploads": e.uploads}
                        for n, e in self.engines.items()},
            "default_engine": self.cfg["default_engine"],
            "queued": len(waiting),
            "paused": bool(waiting) and all(j.batch for j in waiting) and not self.can_batch(),
        }

    # ---- العامل ----

    def _next(self) -> Job | None:
        """يعيد مهمة قابلة للتنفيذ الآن، أو None بعد انتظار قصير."""
        with self._cv:
            while self._heap and self._heap[0][2].state != "queued":
                heapq.heappop(self._heap)
            if not self._heap or (self._heap[0][0] and not self.can_batch()):
                self._cv.wait(1.0)
                return None
            job = heapq.heappop(self._heap)[2]
            job.state = "running"
            return job

    def _run(self):
        while not self._stopping:
            job = self._next()
            if job is None:
                idle = time.monotonic() - self._last_work
                if self._loaded and idle > self.cfg["power"]["unload_after_seconds"]:
                    self._unload()
                continue
            try:
                self._loaded = True
                job.result = self.process(job)
                job.state = "done"
            except EngineUnavailable as e:
                job.error, job.state = str(e), "error"
            except Exception:
                log.exception("فشلت معالجة صفحة")
                job.error, job.state = "تعذّرت معالجة هذه الصفحة. التفاصيل في نافذة الخدمة.", "error"
            finally:
                job.image = None
                self._last_work = time.monotonic()
        self._unload()

    def _unload(self):
        for e in self.engines.values():
            e.close()
        self._loaded = False

    def process(self, job: Job) -> dict:
        name = self._choose(job)
        out = self._recognize(name, job)
        # 0.8B قد يبدّل أعمدة الجداول؛ لذلك لا نحيل الجداول إلا إلى نسخة 4B
        if (job.engine == "auto" and name == "waraqa" and self.cfg["profile"] == "gpu"
                and any(b["type"] == "table" for b in out.blocks) and self.engines["nuqta"].check() is None):
            name = "nuqta"
            out = self._recognize(name, job)
        return {"engine": name, "blocks": out.blocks, "lines": out.lines, **classify(out.blocks, job.manuscript)}

    def _choose(self, job: Job) -> str:
        """auto لا يختار محركاً سحابياً أبداً."""
        if job.engine != "auto":
            return job.engine
        order = ("nuqta", "waraqa") if job.manuscript else ("waraqa", "nuqta")
        for n in order:
            if self.engines[n].check() is None:
                return n
        raise EngineUnavailable(self.engines["waraqa"].check())

    def _recognize(self, name: str, job: Job):
        engine = self.engines[name]
        if engine.uploads and not job.allow_upload:
            raise EngineUnavailable("هذا المحرك يرسل الصفحة إلى الإنترنت، ولم تُعطَ الموافقة.")
        if reason := engine.check():
            raise EngineUnavailable(reason)
        return engine.recognize(job.image)
