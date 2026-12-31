#!/usr/bin/env python3
"""
تنزيل النماذج إلى ~/.khizana/models (خارج المشروع، فلا تُرفع إلى GitHub ولا تُعاد مع كل تحديث).
التطبيق يفعل هذا وحده؛ السكربت لمن يريد التجهيز مسبقاً أو على Colab.

    python scripts/setup_models.py                  ورقة (290 ميغابايت)
    python scripts/setup_models.py --engine nuqta   نقطة 0.8B مع المشغّل (نحو 790 ميغابايت)
    أضف --dry-run لرؤية ما سيُنزّل دون تنزيله
"""
import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from server.config import load_config  # noqa: E402
from server.models import ModelStore, explain  # noqa: E402


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="تنزيل نماذج OCR")
    ap.add_argument("--engine", choices=["waraqa", "nuqta", "all"], default="waraqa")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    for name in ("waraqa", "nuqta") if a.engine == "all" else (a.engine,):
        store = ModelStore(load_config()["engines"][name], name=name)
        for f in store.missing(False):
            print(f"  {f['file']} -> {store.dest}")
        if not a.dry_run:
            store.ensure()
    print("هذه معاينة فقط، لم يُنزّل شيء." if a.dry_run else "تم.")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        sys.exit(f"تعذّر التنزيل: {explain(e)} ({type(e).__name__}).")
