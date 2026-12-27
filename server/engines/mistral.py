"""mistral: سحابي. لا يعمل إلا إذا فُعّل في الإعدادات، ووُجد المفتاح، ووافق المستخدم على رفع الصفحة."""
from __future__ import annotations

import base64
import io
import json
import os
import urllib.error
import urllib.request

from ..blocks import blocks_from_markdown
from .base import EngineUnavailable, OCREngine, PageText


class MistralEngine(OCREngine):
    name = "mistral"
    uploads = True

    def check(self):
        if not self.spec.get("enabled"):
            return "معطّل. لتفعيله اجعل enabled تساوي true في config/models.json"
        if not os.environ.get(self.spec["api_key_env"]):
            return f"المفتاح غير موجود في متغير البيئة {self.spec['api_key_env']}"
        return None

    def recognize(self, image):
        if reason := self.check():
            raise EngineUnavailable(reason)
        buf = io.BytesIO()
        image.convert("RGB").save(buf, "JPEG", quality=90)
        body = {
            "model": self.spec["model"],
            "document": {
                "type": "image_url",
                "image_url": "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode(),
            },
        }
        req = urllib.request.Request(self.spec["endpoint"], json.dumps(body).encode(), {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + os.environ[self.spec["api_key_env"]],
        })
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                pages = json.load(r).get("pages", [])
        except urllib.error.HTTPError as e:
            why = {401: "المفتاح غير صحيح", 429: "تجاوزت حد الاستخدام"}.get(e.code, f"رمز {e.code}")
            raise EngineUnavailable(f"رفض Mistral الطلب: {why}.") from e
        except OSError as e:
            raise EngineUnavailable("تعذّر الاتصال بخدمة Mistral.") from e
        return PageText(blocks_from_markdown("\n\n".join(p.get("markdown", "") for p in pages)))
