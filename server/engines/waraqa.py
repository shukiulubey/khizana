"""
waraqa: محلي خفيف على المعالج. تحليل الصفحة من waraqa نفسه، مع تبديلين أثبتهما القياس على طبعة بولاق:
قارئ أسطر مدرّب على المطبوع التراثي (turath-h96)، وكاشف أسطر أحدث يسبقه حذف خطوط الإطار.
"""
from __future__ import annotations

import importlib.util
import re

import numpy as np
from PIL import Image

from ..config import ROOT
from .base import EngineUnavailable, OCREngine, PageText
from .page_lines import PageLines, remove_rules

TYPES = {
    "heading": "heading", "matn": "matn", "sharh": "sharh", "marginalia": "margin",
    "footnote": "footnote", "caption": "caption", "code": "code",
}
NUMBERED = re.compile(r"^[0-9٠-٩۰-۹]{1,4}\s*[\u0620-\u064a]")  # «٥٢ ذكر مآثر الملك»: سطر فهرس رقمه في أوله
SKIP = {"header", "pagenum", "figure_text", "other"}
REQUIRED = ("book/layout.onnx", "book/couplets.onnx")
MAX_SIDE = 2200  # حد waraqa نفسه: يكفي للتشكيل، وما فوقه بطء بلا فائدة


class WaraqaEngine(OCREngine):
    name = "waraqa"

    def __init__(self, spec, cfg):
        super().__init__(spec, cfg)
        self.dir = ROOT / spec["dir"]
        self._models = None

    def check(self):
        if importlib.util.find_spec("waraqa") is None:
            return "حزمة waraqa غير مثبتة. شغّل ملف البدء start مرة أخرى."
        need = (self.spec["reader"]["file"], self.spec["detector"]["file"], *REQUIRED)
        if any(not (self.dir / f).exists() for f in need):
            return "نموذج waraqa غير منزّل. شغّل: python scripts/setup_models.py"
        return None

    def recognize(self, image: Image.Image) -> PageText:
        from waraqa.book.analyze import analyze_page
        from waraqa.ocr import to_luma_image

        if self._models is None:
            if reason := self.check():
                raise EngineUnavailable(reason)
            self._models = self._load()
        page = to_luma_image(image)
        page.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
        gray, rules = remove_rules(np.asarray(page))
        self._models.lines.start_page(gray.shape, rules)
        return page_to_text(analyze_page(self._models, "page", Image.fromarray(gray)).page)

    def _load(self):
        from waraqa.book.convert import ModelPaths, load_models_from_paths
        from waraqa.book.text_lines import DBSettings, TextLineDetector

        def path(name, optional=False):
            return None if optional and not (self.dir / name).exists() else str(self.dir / name)

        threads, detector = self.cfg["power"]["threads"], self.spec["detector"]
        models = load_models_from_paths(ModelPaths(
            reader=path(self.spec["reader"]["file"]), lines=path(detector["file"]), layout=path("book/layout.onnx"),
            couplets=path("book/couplets.onnx"), english=path("book/english.onnx", True),
            tables=path("book/tables.onnx", True)), threads=threads)
        models.lines = PageLines(TextLineDetector(path(detector["file"]), DBSettings(detector["long_side"]), threads))
        return models

    def close(self):
        self._models = None


def page_to_text(page) -> PageText:
    order = page.order or list(range(len(page.lines)))
    partner = {i: pair for pair in page.pairs for i in pair}
    tables = [a for a in page.assets if a.label == "table" and any(c.strip() for r in a.cells for c in r)]
    blocks: list[dict] = []
    done_pairs = set()
    # فهرس المحتويات: العنوان ورقم صفحته سطران عند waraqa، ونعرضهما صفاً واحداً
    number_of = dict(page.entries)
    numbers = set(number_of.values())
    index_page = sum(bool(NUMBERED.match(x.text.strip())) for x in page.lines) >= 5

    def add_tables(before_y=None):
        while tables and (before_y is None or tables[0].box[1] < before_y):
            blocks.append({"type": "table", "rows": tables.pop(0).cells})

    tables.sort(key=lambda a: a.box[1])
    prev = None
    for i in order:
        line = page.lines[i]
        role, text = str(line.role), line.text.strip()
        if i in numbers or role in SKIP or not text:
            continue
        if role == "table":
            if page.assets and any(a.label == "table" and a.cells for a in page.assets):
                continue  # نصه موجود في خلايا الجدول
            role = "body"
        add_tables(line.box[1])
        if i in partner:
            if partner[i] not in done_pairs:
                done_pairs.add(partner[i])
                blocks.append({"type": "verse", "halves": [page.lines[j].text.strip() for j in partner[i]]})
            prev = None
            continue
        if role == "poetry":
            blocks.append({"type": "verse", "halves": [text]})
            prev = None
            continue
        if i in number_of:
            blocks.append({"type": "entry", "text": text, "page": page.lines[number_of[i]].text.strip()})
            prev = None
            continue
        kind = TYPES.get(role, "text")
        if line.start or (index_page and NUMBERED.match(text)) or prev != kind or kind == "code":
            blocks.append({"type": kind, "text": text})
        else:
            blocks[-1]["text"] += " " + text
        prev = kind
    add_tables()

    lines = []
    if not page.rotation:  # المواضع محسوبة بعد التدوير، فلا تنطبق على الصورة الأصلية
        w, h = page.width, page.height
        for i in order:
            x0, y0, x1, y1 = page.lines[i].box
            if page.lines[i].text.strip():
                lines.append({
                    "text": page.lines[i].text.strip(),
                    "box": [round(x0 / w, 5), round(y0 / h, 5), round(x1 / w, 5), round(y1 / h, 5)],
                })
    return PageText(blocks, lines)
