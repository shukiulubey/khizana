"""العقد الموحّد لكل محرك OCR: صورة صفحة كاملة تدخل، وكتل نصية تخرج."""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field

from PIL import Image


class EngineUnavailable(RuntimeError):
    """المحرك غير جاهز. نص الخطأ يُعرض للمستخدم كما هو."""


@dataclass
class PageText:
    blocks: list[dict]
    # أسطر بمواضعها (نِسَب 0..1 من الصفحة) لطبقة النص فوق الصورة. فارغة إن لم يوفرها المحرك.
    lines: list[dict] = field(default_factory=list)
    flags: list[str] = field(default_factory=list)  # أسباب مراجعة يعرفها المحرك نفسه


class OCREngine(ABC):
    name: str
    uploads = False  # هل يرسل الصفحة خارج الجهاز؟

    def __init__(self, spec: dict, cfg: dict):
        self.spec = spec
        self.cfg = cfg

    @abstractmethod
    def check(self) -> str | None:
        """None إن كان جاهزاً، وإلا سبب عدم الجاهزية. يجب أن يكون سريعاً."""

    def progress(self) -> dict | None:
        """تقدم تنزيل ملفات المحرك، أو None إن لم يكن ينقصه شيء."""
        return None

    def install(self) -> None:
        """يبدأ تنزيل ملفات المحرك بطلب من المستخدم."""

    def prepare(self) -> None:
        """تجهيز ما ينقص في الخلفية عند بدء الخدمة، كتنزيل النموذج."""

    @abstractmethod
    def recognize(self, image: Image.Image) -> PageText: ...

    def close(self) -> None:
        """تحرير الذاكرة."""
