"""محرك waraqa: ONNX يعمل على CPU، مناسب للكتب المطبوعة الطويلة."""
from __future__ import annotations

from pathlib import Path

from .engine import OCREngine, OCRResult, register


@register
class WaraqaEngine(OCREngine):
    name = "waraqa"

    def __init__(self, model_id: str = "v1"):
        self.model_id = model_id
        self._ocr = None

    def load(self) -> None:
        # الاستيراد داخل الدالة حتى لا يفشل التطبيق إن لم تُثبَّت الحزمة
        from waraqa import Waraqa  # pip install waraqa

        self._ocr = Waraqa.from_hub(self.model_id)

    def recognize(self, image_path: Path) -> OCRResult:
        if self._ocr is None:
            raise RuntimeError("يجب استدعاء load() أولاً")
        text = self._ocr.read(str(image_path))
        return OCRResult(text=text, engine=self.name, has_diacritics=True)
