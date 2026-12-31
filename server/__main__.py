"""
خدمة OCR المحلية، وتقدّم أيضاً واجهة التطبيق.

    python -m server          للجهاز نفسه فقط
    python -m server --lan    ليتصل بها هاتفك على الشبكة نفسها
"""
from __future__ import annotations

import argparse
import hmac
import io
import json
import logging
import mimetypes
import secrets
import socket
import sys
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from PIL import Image

from .config import ROOT, load_config
from .jobs import Job, Processor, lower_priority

MAX_BODY = 40 * 1024 * 1024
DIST = ROOT / "app" / "dist"
# مصادر التطبيق المغلّف: أندرويد (Capacitor) وسطح المكتب (Electron) والتطوير
ORIGINS = {"https://localhost", "http://localhost", "app://khizana", "http://localhost:5173"}
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("font/woff2", ".woff2")


def get_token() -> str:
    """رمز ثابت محفوظ في data/ حتى لا يعيد المستخدم الربط كل مرة."""
    path = ROOT / "data" / "token"
    if not path.exists():
        path.parent.mkdir(exist_ok=True)
        path.write_text(secrets.token_urlsafe(12))
        path.chmod(0o600)
    return path.read_text().strip()


def make_handler(processor: Processor, token: str, dist: Path = DIST):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "Khizana"
        sys_version = ""

        def log_message(self, *a): ...

        def _headers(self, code, ctype, length):
            self.send_response(code)
            origin = self.headers.get("Origin")
            if origin in ORIGINS:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Headers", "X-Token, Content-Type")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE")
                self.send_header("Access-Control-Allow-Private-Network", "true")
                self.send_header("Vary", "Origin")
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(length))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()

        def _json(self, code, data):
            body = json.dumps(data, ensure_ascii=False).encode()
            self._headers(code, "application/json; charset=utf-8", len(body))
            self.wfile.write(body)

        def _fail(self, code, message):
            self.close_connection = True  # قد يكون جسم الطلب لم يُقرأ
            self._json(code, {"error": message})

        def _authorized(self):
            if hmac.compare_digest(self.headers.get("X-Token", "").encode(), token.encode()):
                return True
            self._fail(401, "رمز الربط غير صحيح")
            return False

        def do_OPTIONS(self):
            self._headers(204, "text/plain", 0)

        def do_GET(self):
            path = urlsplit(self.path).path
            if not path.startswith("/api/"):
                return self._static(path)
            if not self._authorized():
                return
            if path == "/api/status":
                return self._json(200, processor.status())
            job = processor.jobs.get(path.removeprefix("/api/ocr/"))
            return self._json(200, job.view()) if job else self._fail(404, "المهمة غير موجودة")

        def do_DELETE(self):
            if self._authorized():
                processor.cancel(urlsplit(self.path).path.removeprefix("/api/ocr/"))
                self._json(200, {})

        def do_POST(self):
            url = urlsplit(self.path)
            if not self._authorized():
                return
            parts = url.path.split("/")
            if parts[:3] == ["", "api", "engines"] and parts[4:] == ["install"] and parts[3] in processor.engines:
                processor.engines[parts[3]].install()
                self.close_connection = True
                return self._json(202, processor.status())
            if url.path != "/api/ocr":
                return self._fail(404, "غير موجود")
            try:
                size = int(self.headers.get("Content-Length", ""))
            except ValueError:
                return self._fail(411, "حجم الطلب مفقود")
            if not 0 < size <= MAX_BODY:
                return self._fail(413, "صورة الصفحة كبيرة جداً")
            data = self.rfile.read(size)
            try:
                image = Image.open(io.BytesIO(data), formats=("PNG", "JPEG", "WEBP"))
                image.load()
            except Exception:
                return self._fail(400, "ملف الصورة غير صالح")
            q = {k: v[0] for k, v in parse_qs(url.query).items()}
            try:
                job = processor.submit(Job(
                    image, q.get("engine", "auto"), manuscript=q.get("manuscript") == "1",
                    allow_upload=q.get("allow_upload") == "1", batch=q.get("batch") == "1"))
            except ValueError as e:
                return self._fail(400, str(e))
            self._json(202, job.view())

        def _static(self, path):
            target = (dist / path.lstrip("/")).resolve()
            if target.is_dir():
                target /= "index.html"
            if not target.is_relative_to(dist.resolve()) or not target.is_file():
                return self._fail(404, "غير موجود")
            body = target.read_bytes()
            ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            if ctype.startswith("text/"):
                ctype += "; charset=utf-8"
            self._headers(200, ctype, len(body))
            self.wfile.write(body)

    return Handler


class Server(ThreadingHTTPServer):
    # في ويندوز يسمح هذا الخيار لنسختين بالمنفذ نفسه، فيجيب التطبيقَ برنامجٌ قديم دون أن يُلاحظ
    allow_reuse_address = sys.platform != "win32"


def lan_ip() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))  # لا يرسل شيئاً، يعرف فقط عنوان الجهاز
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def main():
    ap = argparse.ArgumentParser(prog="python -m server")
    ap.add_argument("--lan", action="store_true", help="السماح لأجهزة الشبكة المنزلية بالاتصال")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(message)s")

    lower_priority()
    token = get_token()
    processor = Processor(load_config())
    try:
        httpd = Server(("0.0.0.0" if args.lan else "127.0.0.1", args.port), make_handler(processor, token))
    except OSError:
        sys.exit("نسخة أخرى من الخدمة تعمل الآن. أغلق نافذتها السوداء، ثم أعد التشغيل.\n"
                 "Another copy is already running. Close its window, then start again.")
    processor.start()
    for engine in processor.engines.values():
        engine.prepare()
    url = f"http://127.0.0.1:{args.port}/"
    print(f"الخدمة تعمل: {url}")
    print(f"رمز الربط: {token}")
    if args.lan:
        print(f"للهاتف، اكتب في إعدادات التطبيق العنوان: http://{lan_ip()}:{args.port}")
        print("استعمل هذا الوضع في شبكة تثق بها فقط: الاتصال داخلها غير مشفّر.")
    for name, e in processor.status()["engines"].items():
        print(f"  {name}: {'جاهز' if e['ready'] else e['reason']}")
    if not args.no_browser and DIST.exists():
        webbrowser.open(f"{url}#token={token}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("أُوقفت الخدمة")
        processor.stop()


if __name__ == "__main__":
    main()
