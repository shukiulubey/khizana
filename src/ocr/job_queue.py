"""
قائمة انتظار OCR بحماية للجهاز.

- عامل واحد (خيط واحد) لتجنب إرهاق المعالج.
- لا تبدأ المهمة إلا إذا سمح `can_run()` (مثلاً: الجهاز على الشحن أو في حالة خمول).
- يُحمَّل المحرك عند الحاجة فقط، ويُفرَّغ من الذاكرة بعد مدة من الخمول.
"""
from __future__ import annotations

import os
import queue
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .engine import OCREngine, OCRResult, create_engine

# تقليل عدد خيوط المكتبات الرقمية (تُضبط قبل استيراد المحركات الثقيلة)
os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "2")


@dataclass
class OCRJob:
    page_id: str
    image_path: Path


class OCRQueue:
    def __init__(
        self,
        engine_name: str,
        engine_kwargs: dict | None = None,
        can_run: Callable[[], bool] = lambda: True,
        idle_unload_seconds: float = 120.0,
        poll_seconds: float = 2.0,
    ):
        self.engine_name = engine_name
        self.engine_kwargs = engine_kwargs or {}
        self.can_run = can_run
        self.idle_unload_seconds = idle_unload_seconds
        self.poll_seconds = poll_seconds

        self._jobs: queue.Queue[OCRJob] = queue.Queue()
        self._results: dict[str, OCRResult | Exception] = {}
        self._engine: OCREngine | None = None
        self._last_used = 0.0
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True, name="ocr-worker")

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._thread.join(timeout=10)
        self._unload()

    def submit(self, page_id: str, image_path: Path) -> None:
        self._jobs.put(OCRJob(page_id, image_path))

    def result(self, page_id: str) -> OCRResult | Exception | None:
        return self._results.get(page_id)

    def pending(self) -> int:
        return self._jobs.qsize()

    # ----- داخلياً -----

    def _ensure_engine(self) -> OCREngine:
        if self._engine is None:
            self._engine = create_engine(self.engine_name, **self.engine_kwargs)
        self._last_used = time.monotonic()
        return self._engine

    def _unload(self) -> None:
        if self._engine is not None:
            self._engine.close()
            self._engine = None

    def _run(self) -> None:
        while not self._stop.is_set():
            # إفراغ المحرك إن خمل مدة طويلة
            if self._engine and time.monotonic() - self._last_used > self.idle_unload_seconds:
                self._unload()

            try:
                job = self._jobs.get(timeout=self.poll_seconds)
            except queue.Empty:
                continue

            # انتظار حتى يسمح الجهاز بالتشغيل، دون إسقاط المهمة
            while not self._stop.is_set() and not self.can_run():
                time.sleep(self.poll_seconds)

            try:
                engine = self._ensure_engine()
                self._results[job.page_id] = engine.recognize(job.image_path)
            except Exception as exc:  # نحفظ الخطأ لعرضه لاحقاً بدل إسقاط العامل
                self._results[job.page_id] = exc
            finally:
                self._jobs.task_done()
