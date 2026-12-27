"""
تصنيف أولي للصفحات وسجلّ المراجعة to_check.

القاعدة: نص المخطوطات لا يُوسم أبداً بأنه «محقق آلياً».
"""
from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass
from pathlib import Path

# الكلمات والأنماط التي تشير إلى مخطوط أو بيت شعر
VERSE_RE = re.compile(r"[\u060C\u061B]\s*\n|\s{3,}\S+\s{3,}")
DIGITS_RE = re.compile(r"[0-9\u0660-\u0669\u06F0-\u06F9]{2,}")


@dataclass
class PageClass:
    page: int
    flags: list[str]
    status: str  # "auto" | "to_check" | "manuscript_unverified"


def classify_page(page: int, text: str, is_manuscript: bool = False) -> PageClass:
    flags: list[str] = []
    if "|" in text or "┃" in text:
        flags.append("table")
    if DIGITS_RE.search(text):
        flags.append("numbers")
    if VERSE_RE.search(text):
        flags.append("verse")
    if is_manuscript:
        flags.append("manuscript")

    if is_manuscript:
        status = "manuscript_unverified"  # لا يُوسم بأنه محقق آلياً أبداً
    elif flags:
        status = "to_check"
    else:
        status = "auto"
    return PageClass(page=page, flags=flags, status=status)


class ToCheckLog:
    """سجل JSON بسيط يُحفظ بجانب الكتاب."""

    def __init__(self, path: Path):
        self.path = path
        self.entries: dict[int, dict] = {}
        if path.exists():
            self.entries = {e["page"]: e for e in json.loads(path.read_text(encoding="utf-8"))}

    def add(self, cls: PageClass, engine: str) -> None:
        if cls.status == "auto":
            return
        self.entries[cls.page] = {**asdict(cls), "engine": engine, "reviewed": False}

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        data = [self.entries[k] for k in sorted(self.entries)]
        self.path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
