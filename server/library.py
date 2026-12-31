"""
تحويل كتب مجلد pdf/ على خوادم GitHub (يشغّله .github/workflows/library.yml).

كل كتاب له مجلد library/<id>/ فيه النص المستخرج والغلاف. بعده يصنع app/scripts/make-library.mjs ملفات EPUB.
إذا انتهى الوقت قبل الكتاب، يُحفظ ما أُنجز ويكمل التشغيل التالي من حيث توقف.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import logging
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

import pypdfium2 as pdfium

from .batch import run
from .config import ROOT, load_config
from .jobs import Processor

MAX_PDF = 300_000_000
log = logging.getLogger("khizana")


def split_name(name: str) -> tuple[str, str, bool]:
    """«العنوان - المؤلف (مخطوط)» ← العنوان، المؤلف، مخطوط؟"""
    manuscript = "(مخطوط)" in name
    title, _, author = name.replace("(مخطوط)", "").replace("_", " ").strip().partition(" - ")
    return title.strip(), author.strip(), manuscript


def sources(folder: Path):
    """كتب المجلد: ملفات PDF مرفوعة، وروابط في links.txt بصيغة: الاسم | الرابط"""
    for f in sorted(folder.glob("*")):
        if f.suffix.lower() == ".pdf":
            yield f.stem, f, None
    links = folder / "links.txt"
    for line in links.read_text(encoding="utf-8").splitlines() if links.exists() else []:
        if line.strip() and not line.lstrip().startswith("#"):
            name, _, url = line.rpartition("|")
            url = url.strip()
            if name.strip() and url.startswith("https://"):
                yield name.strip(), None, url
            else:
                log.warning("سطر غير مفهوم في links.txt: %s", line)


def fetch(url: str, out: Path):
    url = urllib.parse.quote(url, safe=":/?&=%#+,;@~()!$*'")
    req = urllib.request.Request(url, headers={"User-Agent": "khizana-library/1.0 (https://github.com/shukiulubey/khizana)"})
    size = 0
    with urllib.request.urlopen(req, timeout=120) as r, out.open("wb") as w:
        while part := r.read(1 << 20):
            size += len(part)
            if size > MAX_PDF:
                raise ValueError("الملف أكبر من 300 ميغابايت")
            w.write(part)
    with out.open("rb") as f:
        if b"%PDF" not in f.read(1024):
            raise ValueError("الرابط لا يقود إلى ملف PDF مباشر")


def save_image(page, path: Path, width: int, quality: int):
    path.parent.mkdir(exist_ok=True, parents=True)
    page.render(scale=width / page.get_width()).to_pil().convert("RGB").save(path, "JPEG", quality=quality, optimize=True)


def convert(name: str, file: Path | None, url: str | None, library: Path, processor: Processor, deadline: float) -> bool:
    key = url.encode() if url else file.read_bytes()
    folder = library / hashlib.sha256(key).hexdigest()[:12]
    info_file = folder / "book.json"
    title, author, manuscript = split_name(name)
    info = json.loads(info_file.read_text(encoding="utf-8")) if info_file.exists() else {}
    info |= {"title": title, "author": author, "manuscript": manuscript, "source": url or file.name}
    folder.mkdir(parents=True, exist_ok=True)
    if not info.get("complete"):
        with tempfile.TemporaryDirectory() as tmp:
            if url:
                file = Path(tmp) / "book.pdf"
                log.info("تنزيل: %s", title)
                fetch(url, file)
            pdf = pdfium.PdfDocument(file)
            info["pages"] = len(pdf)
            if not (folder / "cover.jpg").exists():
                save_image(pdf[0], folder / "cover.jpg", 420, 80)
            log.info("تحويل: %s (%s صفحة)", title, len(pdf))
            failed = run(file, folder / "ocr.json", processor, "waraqa", manuscript, deadline=deadline)
            pages = json.loads((folder / "ocr.json").read_text(encoding="utf-8"))["pages"] if (folder / "ocr.json").exists() else []
            for p in pages:  # صفحة بلا نص (غلاف أو لوحة) تبقى صورة، إلا البيضاء
                out = folder / "images" / f"{p['page']}.jpg"
                if not p["blocks"] and not out.exists():
                    gray = pdf[p["page"] - 1].render(scale=0.4).to_pil().convert("L")
                    dark = sum(gray.histogram()[:160]) / (gray.width * gray.height)
                    if dark > 0.004:
                        save_image(pdf[p["page"] - 1], out, 1000, 72)
            # تشغيلان متتاليان بالنتيجة نفسها: الصفحات الباقية متعذرة، فلا نعيدها في كل مرة
            stuck = failed and failed == info.get("failed") and len(pages) + failed == len(pdf)
            info["done"], info["failed"] = len(pages), failed
            info["complete"] = len(pages) == len(pdf) or bool(stuck)
            pdf.close()
    info_file.write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
    return info["complete"]


def main(processor: Processor | None = None, argv=None) -> int:
    ap = argparse.ArgumentParser(prog="python -m server.library")
    ap.add_argument("--pdf", type=Path, default=ROOT / "pdf")
    ap.add_argument("--out", type=Path, default=ROOT / "library")
    ap.add_argument("--minutes", type=float, default=300)
    ap.add_argument("--threads", type=int, default=2)
    a = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stdout)
    if processor is None:
        cfg = load_config()
        cfg["power"]["threads"] = a.threads
        processor = Processor(cfg)
        processor.engines["waraqa"].store.ensure()
    deadline = time.monotonic() + a.minutes * 60
    unfinished = 0
    for name, file, url in sources(a.pdf):
        if time.monotonic() > deadline:
            unfinished += 1
            continue
        try:
            unfinished += not convert(name, file, url, a.out, processor, deadline)
        except Exception as e:  # كتاب تالف لا يوقف بقية الكتب
            log.exception("تعذّر تحويل «%s»", name)
            print(f"::error::تعذّر تحويل «{name}»: {e}")
            unfinished += 1
    if unfinished:
        print(f"::warning::كتب لم تكتمل: {unfinished}. شغّل العملية مرة أخرى لتكمل من حيث توقفت.")
    return unfinished


if __name__ == "__main__":
    main()
