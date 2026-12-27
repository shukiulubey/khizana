"""
nuqta: نموذج رؤية ولغة يعمل خلف خادم متوافق مع OpenAI (llama-server أو Ollama).
لتشغيله على جهاز آخر فيه كرت شاشة يكفي تغيير endpoint في config/models.json.
"""
from __future__ import annotations

import base64
import io
import json
import math
import time
import urllib.error
import urllib.request

from PIL import Image

from ..blocks import blocks_from_markdown, clean_model_text
from .base import EngineUnavailable, OCREngine, PageText

# صيغة الطلب من بطاقة النموذج: تطلب ألا يضيف تشكيلاً غير مطبوع
PROMPT = (
    "Convert this document to Markdown: headings, paragraphs, lists and tables in reading order. "
    "Include only the diacritics visible in the image."
)
MAX_PIXELS = 2_400_000  # الدقة التي دُرّب عليها النموذج


def fit_page(image: Image.Image) -> Image.Image:
    """صفحة كاملة تُكبَّر أو تُصغَّر إلى 2.4 ميغابكسل، والقصاصات لا تُكبَّر."""
    w, h = image.size
    page_like = max(w, h) / min(w, h) <= 2 and min(w, h) >= 450
    scale = math.sqrt(MAX_PIXELS / (w * h))
    if scale < 1 or page_like:
        image = image.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)
    return image.convert("RGB")


class NuqtaEngine(OCREngine):
    name = "nuqta"
    _seen = (0.0, None)

    def check(self):
        when, reason = self._seen
        if when and time.monotonic() - when < 5:
            return reason
        try:
            with urllib.request.urlopen(self.spec["endpoint"].rstrip("/") + "/models", timeout=1.5):
                reason = None
        except (OSError, ValueError):
            reason = "خادم nuqta متوقف. شغّل: python scripts/run_nuqta.py"
        self._seen = (time.monotonic(), reason)
        return reason

    def recognize(self, image):
        buf = io.BytesIO()
        fit_page(image).save(buf, "PNG")
        url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
        body = {
            "model": self.spec["model"],
            "temperature": 0,
            "max_tokens": 4096,
            "chat_template_kwargs": {"enable_thinking": False},
            "messages": [{"role": "user", "content": [
                {"type": "image_url", "image_url": {"url": url}},
                {"type": "text", "text": PROMPT},
            ]}],
        }
        req = urllib.request.Request(
            self.spec["endpoint"].rstrip("/") + "/chat/completions",
            json.dumps(body).encode(), {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=900) as r:
                choice = json.load(r)["choices"][0]
        except urllib.error.HTTPError as e:
            raise EngineUnavailable(f"رفض خادم nuqta الطلب (رمز {e.code}).") from e
        except OSError as e:
            raise EngineUnavailable("انقطع الاتصال بخادم nuqta.") from e
        if choice.get("finish_reason") == "length":
            raise EngineUnavailable("لم يُكمل nuqta الصفحة (تجاوز الحد)، فلم يُحفظ نص ناقص.")
        return PageText(blocks_from_markdown(clean_model_text(choice["message"]["content"])))
