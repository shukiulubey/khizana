"""
معالجة كتاب كامل دون واجهة، لـ Colab أو لحاسوب فيه كرت شاشة. يكمل من حيث توقف.

    python -m server.batch book.pdf --engine nuqta --out book.ocr.json
ثم من التطبيق: خيارات الكتاب > استورد نتائج Colab
"""
import argparse
import json
import os
import sys
import time
from pathlib import Path

from .config import load_config
from .engines import EngineUnavailable
from .jobs import Job, Processor


def save(path: Path, data: dict) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)  # انقطاع الجلسة أثناء الحفظ لا يتلف ما سبق


def run(pdf_path: Path, out: Path, processor: Processor, engine="auto", manuscript=False, first=1, last=None,
        deadline: float | None = None) -> int:
    import pypdfium2 as pdfium

    data = {"format": "khizana-ocr/1", "pages": []}
    if out.exists():
        data = json.loads(out.read_text(encoding="utf-8"))
    done = {p["page"] for p in data["pages"]}
    failed = 0
    pdf = pdfium.PdfDocument(pdf_path)
    last = min(last or len(pdf), len(pdf))
    for n in range(first, last + 1):
        if n in done:
            continue
        if deadline and time.monotonic() > deadline:
            print("انتهى الوقت المتاح. حُفظ ما أُنجز.")
            break
        page = pdf[n - 1]
        w, h = page.get_size()
        image = page.render(scale=(4e6 / (w * h)) ** 0.5).to_pil().convert("RGB")
        try:
            data["pages"].append({"page": n, **processor.process(Job(image, engine, manuscript=manuscript))})
        except EngineUnavailable as e:
            failed += 1
            print(f"صفحة {n}: {e}")
            if processor.engines.get(engine) and processor.engines[engine].check():
                break  # الخادم توقف، فلا فائدة من المتابعة
            continue
        except Exception as e:  # صفحة واحدة لا توقف الكتاب
            failed += 1
            print(f"::warning::صفحة {n}: {type(e).__name__}: {e}")
            continue
        save(out, data)
        print(f"{n}/{last}  {data['pages'][-1]['engine']}  {data['pages'][-1]['status']}")
    return failed


def main():
    ap = argparse.ArgumentParser(prog="python -m server.batch")
    ap.add_argument("pdf", type=Path)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--engine", choices=["auto", "waraqa", "nuqta"], default="auto")
    ap.add_argument("--manuscript", action="store_true")
    ap.add_argument("--first", type=int, default=1)
    ap.add_argument("--last", type=int)
    ap.add_argument("--endpoint", help="عنوان خادم nuqta")
    ap.add_argument("--model", help="اسم النموذج في Ollama")
    a = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    cfg = load_config()
    nuqta = cfg["engines"]["nuqta"]
    nuqta["endpoint"], nuqta["model"] = a.endpoint or nuqta.get("endpoint"), a.model or nuqta["model"]
    out = a.out or a.pdf.with_suffix(".ocr.json")
    sys.exit(bool(run(a.pdf, out, Processor(cfg), a.engine, a.manuscript, a.first, a.last)))


if __name__ == "__main__":
    main()
