"""
الواجهة الموحدة لمحركات OCR.

أي محرك جديد ينفّذ OCREngine فقط، ولا يلزم تغيير بقية التطبيق.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class OCRResult:
    """نتيجة التعرف على صفحة واحدة."""

    text: str
    engine: str
    has_diacritics: bool = False
    confidence: float | None = None
    # علامات المراجعة: "table" "numbers" "verse" "manuscript"
    review_flags: list[str] = field(default_factory=list)


class OCREngine(ABC):
    """عقد موحّد: الإدخال صورة صفحة، والإخراج نص عربي بترتيب القراءة."""

    name: str = "base"

    @abstractmethod
    def load(self) -> None:
        """تحميل النموذج أو فتح الاتصال بالخادم. تُستدعى مرة واحدة."""

    @abstractmethod
    def recognize(self, image_path: Path) -> OCRResult:
        """التعرف على صورة صفحة واحدة."""

    def close(self) -> None:
        """تحرير الموارد. اختياري."""


_REGISTRY: dict[str, type[OCREngine]] = {}


def register(cls: type[OCREngine]) -> type[OCREngine]:
    """ديكوريتر لتسجيل محرك باسمه."""
    _REGISTRY[cls.name] = cls
    return cls


def create_engine(name: str, **kwargs) -> OCREngine:
    """إنشاء محرك حسب الاسم من config/models.json."""
    # الاستيراد هنا يسجّل المحركات
    from . import mistral, nuqta, waraqa  # noqa: F401

    if name not in _REGISTRY:
        raise ValueError(f"محرك غير معروف: {name}. المتاح: {sorted(_REGISTRY)}")
    engine = _REGISTRY[name](**kwargs)
    engine.load()
    return engine
