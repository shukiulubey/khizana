"""محرك nuqta: نموذج رؤية-لغة يعمل عبر llama-server (OpenAI-compatible)."""
from __future__ import annotations

import base64
import json
import urllib.request
from pathlib import Path

from .engine import OCREngine, OCRResult, register

PROMPT = "استخرج النص العربي من هذه الصفحة كما هو، مع التشكيل، بترتيب القراءة."


@register
class NuqtaEngine(OCREngine):
    name = "nuqta"

    def __init__(self, endpoint: str = "http://127.0.0.1:8080/v1", model: str = "nuqta"):
        self.endpoint = endpoint.rstrip("/")
        self.model = model

    def load(self) -> None:
        # التحقق من أن الخادم يعمل
        with urllib.request.urlopen(f"{self.endpoint}/models", timeout=5):
            pass

    def recognize(self, image_path: Path) -> OCRResult:
        b64 = base64.b64encode(image_path.read_bytes()).decode()
        payload = {
            "model": self.model,
            "temperature": 0,
            "messages": [{
                "role": "user",
                "content": [
                    {"type": "text", "text": PROMPT},
                    {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64}"}},
                ],
            }],
        }
        req = urllib.request.Request(
            f"{self.endpoint}/chat/completions",
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=300) as resp:
            text = json.loads(resp.read())["choices"][0]["message"]["content"]
        return OCRResult(text=text, engine=self.name, has_diacritics=True)
