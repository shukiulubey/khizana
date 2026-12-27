"""waraqa: محلي خفيف على المعالج. نستعمل محلل الصفحات الكامل لا قارئ السطر الواحد."""
from __future__ import annotations

import importlib.util

from PIL import Image

from ..config import ROOT
from .base import EngineUnavailable, OCREngine, PageText

TYPES = {
    "heading": "heading", "matn": "matn", "sharh": "sharh", "marginalia": "margin",
    "footnote": "footnote", "caption": "caption", "code": "code",
}
SKIP = {"header", "pagenum", "figure_text", "other"}
REQUIRED = ("book/lines.onnx", "book/layout.onnx", "book/couplets.onnx")


class WaraqaEngine(OCREngine):
    name = "waraqa"

    def __init__(self, spec, cfg):
        super().__init__(spec, cfg)
        self.dir = ROOT / spec["dir"]
        self._models = None

    def check(self):
        if importlib.util.find_spec("waraqa") is None:
            return "حزمة waraqa غير مثبتة. شغّل ملف البدء start مرة أخرى."
        need = (f"models/{self.spec['version']}.onnx", *REQUIRED)
        if any(not (self.dir / f).exists() for f in need):
            return "نموذج waraqa غير منزّل. شغّل: python scripts/setup_models.py"
        return None

    def recognize(self, image: Image.Image) -> PageText:
        from waraqa.book.analyze import analyze_page

        if self._models is None:
            if reason := self.check():
                raise EngineUnavailable(reason)
            from waraqa.book import load_models

            self._models = load_models(
                version=self.spec["version"],
                model_dir=self.dir,
                english=(self.dir / "book/english.onnx").exists(),
                threads=self.cfg["power"]["threads"],
            )
        return page_to_text(analyze_page(self._models, "page", image).page)

    def close(self):
        self._models = None


def page_to_text(page) -> PageText:
    order = page.order or list(range(len(page.lines)))
    partner = {i: pair for pair in page.pairs for i in pair}
    tables = [a for a in page.assets if a.label == "table" and any(c.strip() for r in a.cells for c in r)]
    blocks: list[dict] = []
    done_pairs = set()

    def add_tables(before_y=None):
        while tables and (before_y is None or tables[0].box[1] < before_y):
            blocks.append({"type": "table", "rows": tables.pop(0).cells})

    tables.sort(key=lambda a: a.box[1])
    prev = None
    for i in order:
        line = page.lines[i]
        role, text = str(line.role), line.text.strip()
        if role in SKIP or not text:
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
        kind = TYPES.get(role, "text")
        if line.start or prev != kind or kind == "code":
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
