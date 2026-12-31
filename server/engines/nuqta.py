"""
نقطة: نموذج رؤية ولغة، بالطريقة نفسها التي توصي بها قناة Python Arabic:
مكتبة nuqta-ocr الرسمية، والنموذج 0.8B على المعالج، عبر llama-server.
التطبيق ينزّل الملفات بضغطة زر، ويشغّل الخادم عند الحاجة، ويغلقه بعد الانتهاء لتحرير الذاكرة.

لاستعمال خادم على جهاز آخر (كرت شاشة أو Colab): ضع عنوانه في endpoint داخل config/models.json.
"""
from __future__ import annotations

import atexit
import os
import secrets
import shutil
import socket
import subprocess
import time
import urllib.error
import urllib.request
import warnings

from ..blocks import blocks_from_markdown
from ..config import ROOT
from ..models import ModelStore
from .base import EngineUnavailable, OCREngine, PageText

START_TIMEOUT = 240
PAGE_TIMEOUT = 1800  # الصفحة الكثيفة على معالج ضعيف قد تأخذ دقائق


class NuqtaEngine(OCREngine):
    name = "nuqta"

    def __init__(self, spec, cfg):
        super().__init__(spec, cfg)
        self.store = ModelStore(spec, name="نقطة")
        self.proc: subprocess.Popen | None = None
        self.url = self.key = None
        self._seen = (0.0, None)
        atexit.register(self.close)

    # ---- الحالة والتثبيت ----

    def check(self):
        if self.spec.get("endpoint"):
            return self._ping_external()
        if reason := self.store.reason():
            return reason
        return None if self._runner() else "مشغّل llama.cpp غير موجود. في ماك ثبّته بالأمر: brew install llama.cpp"

    def progress(self):
        return None if self.spec.get("endpoint") else self.store.progress()

    def install(self):
        self.store.start()

    def prepare(self):
        if not self.spec.get("endpoint") and self.store.begun():  # إكمال تنزيل بدأه المستخدم سابقاً
            self.store.start()

    def _ping_external(self):
        when, reason = self._seen
        if when and time.monotonic() - when < 5:
            return reason
        try:
            url = self.spec["endpoint"].rstrip("/")  # بلا v1 في آخره: خادم Ollama
            with urllib.request.urlopen(url + ("/models" if url.endswith("/v1") else "/api/version"), timeout=1.5):
                reason = None
        except (OSError, ValueError):
            reason = f"لا يستجيب خادم نقطة على العنوان {self.spec['endpoint']}"
        self._seen = (time.monotonic(), reason)
        return reason

    # ---- التشغيل ----

    def _runner(self) -> str | None:
        exe = self.store.dest / "runner" / ("llama-server.exe" if os.name == "nt" else "llama-server")
        return str(exe) if exe.exists() else shutil.which("llama-server")

    def _start(self):
        if self.proc and self.proc.poll() is None:
            return
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        self.url, self.key = f"http://127.0.0.1:{port}", secrets.token_hex(16)
        threads = str(max(2, min(4, os.cpu_count() or 2)))
        d = self.store.dest
        cmd = [self._runner(), "-m", str(d / self.spec["model_file"]), "--mmproj", str(d / self.spec["mmproj_file"]),
               "--offline", "-ngl", "0", "--no-mmproj-offload", "-t", threads, "--threads-batch", threads,
               "-c", "16384", "-np", "1", "--image-max-tokens", "4096", "--jinja", "--temp", "0", "--reasoning", "off",
               "--host", "127.0.0.1", "--port", str(port)]
        (ROOT / "data").mkdir(exist_ok=True)
        with (ROOT / "data" / "nuqta.log").open("wb") as out:
            self.proc = subprocess.Popen(cmd, stdout=out, stderr=out, stdin=subprocess.DEVNULL,
                                         env={**os.environ, "LLAMA_API_KEY": self.key})
        end = time.monotonic() + START_TIMEOUT
        while time.monotonic() < end:
            if self.proc.poll() is not None:
                raise EngineUnavailable("توقف مشغّل نقطة عند البدء. الذاكرة غير كافية على الأرجح: أغلق برامج أخرى وأعد "
                                        "المحاولة. التفاصيل في الملف data/nuqta.log")
            try:
                with urllib.request.urlopen(self.url + "/health", timeout=2):
                    return
            except OSError:  # 503 أثناء تحميل النموذج، أو لم يفتح المنفذ بعد
                time.sleep(0.4)
        self.close()
        raise EngineUnavailable("تأخر تحميل نموذج نقطة كثيراً على هذا الجهاز.")

    def recognize(self, image):
        from nuqta import OCR

        if external := self.spec.get("endpoint"):
            url, key = external, None
        else:
            self._start()
            url, key = self.url + "/v1", self.key
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            ocr = OCR(self.spec.get("model", "nuqta-0.8b"), base_url=url, api_key=key, timeout=PAGE_TIMEOUT)
            try:
                page = ocr.read(image, mode="markdown").pages[0]
            except RuntimeError as e:
                raise EngineUnavailable("لم يستجب خادم نقطة لهذه الصفحة.") from e
        # المكتبة تكشف تكرار النموذج للكلام نفسه وتقصّه، فنوسم الصفحة ليراجعها القارئ
        return PageText(blocks_from_markdown(page.text), flags=["unreliable"] if page.failed and page.text else [])

    def close(self):
        proc, self.proc = self.proc, None
        if proc and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
