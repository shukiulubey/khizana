"""
تنزيل نماذج المحركات والتحقق منها. تعمل في خلفية الخدمة، فيرى المستخدم التقدم والسبب داخل التطبيق.
التنزيل يكمل من حيث انقطع، وكل ملف يُرفض إن لم تطابق بصمته المتوقع.
"""
from __future__ import annotations

import hashlib
import logging
import os
import shutil
import ssl
import sys
import tarfile
import threading
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

from .config import ROOT

log = logging.getLogger("khizana")
CHUNK = 1 << 18


def model_dir(spec: dict) -> Path:
    return ROOT / Path(spec["dir"]).expanduser()


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while part := f.read(1 << 20):
            h.update(part)
    return h.hexdigest()


def _contexts():
    """شهادات النظام أولاً: برامج الحماية في ويندوز تضيف شهادتها هناك. ثم شهادات certifi."""
    yield ssl.create_default_context()
    try:
        import certifi

        yield ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return


def _open(url: str, start: int):
    req = urllib.request.Request(url, headers={"User-Agent": "khizana", **({"Range": f"bytes={start}-"} if start else {})})
    last: Exception | None = None
    for ctx in _contexts():
        try:
            return urllib.request.urlopen(req, timeout=20, context=ctx)
        except urllib.error.HTTPError:
            raise
        except urllib.error.URLError as e:
            last = e
            if not isinstance(e.reason, ssl.SSLError):
                raise
    raise last


def explain(e: Exception) -> str:
    reason = getattr(e, "reason", e)
    if isinstance(e, urllib.error.HTTPError):
        return f"رفض الموقع التنزيل (رمز {e.code})"
    if isinstance(reason, ssl.SSLError):
        return "منع برنامج حماية أو إعداد شبكة الاتصال الآمن"
    if isinstance(e, OSError) and e.errno == 28:
        return "لا توجد مساحة كافية على القرص"
    if isinstance(e, PermissionError):
        return "منع النظام أو برنامج الحماية حفظ الملف"
    if isinstance(e, (OSError, EOFError)):
        return "انقطع الاتصال بالإنترنت"
    return str(e) or type(e).__name__


class ModelStore:
    def __init__(self, spec: dict, name: str = "ورقة", retry_seconds: float = 30):
        self.name = name
        self.files = [f for f in spec["files"] if f.get("platform") in (None, sys.platform)]
        self.dest = model_dir(spec)
        self.retry_seconds = retry_seconds
        self.error: str | None = None
        self.current: str | None = None
        self.received = 0
        self.speed = 0.0  # بايت في الثانية
        self._thread: threading.Thread | None = None

    def missing(self, required_only=True) -> list[dict]:
        return [f for f in self.files if not (self.dest / f["file"]).exists() and not (required_only and f.get("optional"))]

    def begun(self) -> bool:
        return self.dest.exists() and any(p.is_file() for p in self.dest.rglob("*"))

    def progress(self) -> dict | None:
        """حالة التنزيل لعرضها في التطبيق، أو None إن اكتمل الضروري."""
        if not self.missing():
            return None
        total = sum(f["size"] for f in self.files)
        done = sum(f["size"] for f in self.files if (self.dest / f["file"]).exists()) + self.received
        running = bool(self._thread and self._thread.is_alive())
        return {"running": running, "percent": min(99, done * 100 // total), "megabytes": total // 1_000_000,
                "speed": round(self.speed / 1000), "error": self.error if not self.speed else None, "file": self.current}

    def reason(self) -> str | None:
        p = self.progress()
        if p is None:
            return None
        if p["error"]:
            return f"تعذّر تنزيل ملفات {self.name} ({p['file']}): {p['error']}. تُعاد المحاولة تلقائياً."
        if p["running"]:
            return f"يجري تنزيل ملفات {self.name}: {p['percent']}٪ من {p['megabytes']} ميغابايت، بسرعة {p['speed']} كيلوبايت في الثانية."
        return f"لم تُنزّل ملفات {self.name} بعد ({p['megabytes']} ميغابايت)."

    def start(self) -> None:
        if self.missing(False) and not (self._thread and self._thread.is_alive()):
            self._thread = threading.Thread(target=self._loop, daemon=True)
            self._thread.start()

    def _loop(self):
        while self.missing(False):
            try:
                self.ensure()
            except Exception as e:
                log.warning("تعذّر تنزيل %s: %s (%s: %s)", self.current, explain(e), type(e).__name__, e)
                self.error = explain(e)
                time.sleep(self.retry_seconds)
        log.info("ملفات %s جاهزة", self.name)

    def ensure(self) -> None:
        """ينزّل كل الناقص. الملفات الضرورية أولاً."""
        failure = None
        for f in sorted(self.missing(False), key=lambda f: bool(f.get("optional"))):
            self.current, self.received = f["file"], 0
            log.info("تنزيل %s", f["file"])
            out = self.dest / f["file"]
            out.parent.mkdir(parents=True, exist_ok=True)
            if self._reuse(f, out):
                continue
            for url in (f["url"], *f.get("mirrors", ())):
                try:
                    self._download({**f, "url": url}, out)
                    break
                except Exception as e:  # نجرب المصدر البديل، ثم بقية الملفات، ولا نتوقف عند ملف واحد
                    log.warning("%s من %s: %s: %s", f["file"], url.split("/")[2], type(e).__name__, e)
                    last = e
                finally:
                    self.speed = 0.0
            else:
                failure = failure or (f["file"], last)
        self.current = None
        if failure:
            self.current, error = failure
            raise error
        self.error = None

    def _reuse(self, f: dict, out: Path) -> bool:
        """نسخة سابقة من المشروع ربما نزّلت الملف نفسه."""
        hub = Path(os.environ.get("HF_HOME", Path.home() / ".cache" / "huggingface")) / "hub"
        name = f.get("archive", f["file"])
        found = [ROOT / "models" / self.dest.name / name, *hub.glob(f"models--*/snapshots/*/{name}")]
        for old in found:
            if old.is_file() and old != out and _sha256(old) == f["sha256"]:
                if "archive" in f:
                    self._unpack(old, out)
                else:
                    self._place(old, out, copy=True)
                return True
        return False

    @staticmethod
    def _unpack(archive: Path, out: Path):
        """يفك حزمة المشغّل كاملة في مجلد جديد ثم يبدّله دفعة واحدة، فلا يبقى مجلد نصف مفكوك."""
        folder = out.parent
        tmp = folder.with_name(folder.name + ".new")
        shutil.rmtree(tmp, ignore_errors=True)
        tmp.mkdir(parents=True)
        if archive.name.endswith((".tar.gz", ".part")) and tarfile.is_tarfile(archive):
            with tarfile.open(archive) as t:
                t.extractall(tmp, filter="data")
        else:
            with zipfile.ZipFile(archive) as z:
                z.extractall(tmp)
        root = next(tmp.rglob(out.name)).parent
        shutil.rmtree(folder, ignore_errors=True)
        os.replace(root, folder)
        shutil.rmtree(tmp, ignore_errors=True)

    @staticmethod
    def _place(src: Path, out: Path, copy=False):
        if copy:
            tmp = out.with_suffix(".copy")
            shutil.copyfile(src, tmp)
            src = tmp
        os.replace(src, out)

    def _download(self, f: dict, out: Path):
        part = self.dest / (f["archive"] + ".part") if "archive" in f else out.with_suffix(".part")
        self.received = start = part.stat().st_size if part.exists() else 0
        try:
            response = _open(f["url"], start)
        except urllib.error.HTTPError as e:
            if e.code != 416:  # 416: الجزء المحفوظ كامل أصلاً
                raise
        else:
            with response as r:
                if start and r.status != 206:  # الخادم لا يدعم الإكمال
                    start = 0
                left = r.headers.get("Content-Length")
                expected = start + int(left) if left else None
                self.received = start
                with part.open("ab" if start else "wb") as w:
                    began, got = time.monotonic(), 0
                    while data := r.read1(CHUNK):
                        w.write(data)
                        self.received += len(data)
                        got += len(data)
                        self.speed = got / max(0.5, time.monotonic() - began)
                        if time.monotonic() - began > 60 and self.speed < 3000:
                            raise TimeoutError("too slow")
            if expected and self.received < expected:
                raise EOFError("incomplete")
        ready = part
        if "inside" in f:
            ready = out.with_suffix(".unpacked")
            try:
                with zipfile.ZipFile(part) as z:
                    ready.write_bytes(z.read(f["inside"]))
            except zipfile.BadZipFile:
                part.unlink()
                raise RuntimeError("وصل الملف تالفاً") from None
        if _sha256(ready) != f["sha256"]:
            part.unlink(missing_ok=True)
            ready.unlink(missing_ok=True)
            raise RuntimeError("وصل الملف تالفاً")
        if "archive" in f:
            self._unpack(ready, out)
        else:
            self._place(ready, out)
        part.unlink(missing_ok=True)
