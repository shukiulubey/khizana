"""محرك mistral السحابي. لا يعمل إلا بعد موافقة صريحة من المستخدم على رفع الصفحات."""
from __future__ import annotations

import base64
import json
import os
import urllib.request
from pathlib import Path

from .engine import OCREngine, OCRResult, register


@register
class MistralEngine(OCREngine):
    name = "mistral"

    def __init__(self, endpoint: str, api_key_env: str, user_consented: bool = False):
        if not user_consented:
            raise PermissionError("رفع الصفحات إلى mistral يتطلب موافقة المستخدم أولاً")
        self.endpoint = endpoint
        self.api_key = os.environ.get(api_key_env, "")

    def load(self) -> None:
        if not self.api_key:
            raise RuntimeError("مفتاح Mistral غير مضبوط في متغيرات البيئة")

    def recognize(self, image_path: Path) -> OCRResult:
        b64 = base64.b64encode(image_path.read_bytes()).decode()
        payload = {
            "model": "mistral-ocr-latest",
            "document": {"type": "image_url", "image_url": f"data:image/png;base64,{b64}"},
        }
        req = urllib.request.Request(
            self.endpoint,
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {self.api_key}"},
        )
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read())
        text = "\n".join(p.get("markdown", "") for p in data.get("pages", []))
        return OCRResult(text=text, engine=self.name)
