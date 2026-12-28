#!/usr/bin/env python3
"""
تنزيل النماذج من Hugging Face إلى ~/.khizana/models (خارج المشروع، فلا تُرفع إلى GitHub ولا تُعاد مع كل تحديث).

    python scripts/setup_models.py                         waraqa (الخدمة تنزّله وحدها أيضاً عند التشغيل)
    python scripts/setup_models.py --engine nuqta          نسخة 0.8B للمعالج (نحو 765 ميغابايت)
    python scripts/setup_models.py --engine nuqta --profile gpu   نسخة 4B لكرت الشاشة (نحو 3.6 غيغابايت)
    أضف --dry-run لرؤية ما سيُنزّل دون تنزيله
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from server.config import load_config  # noqa: E402
from server.models import ModelStore, explain, model_dir  # noqa: E402


def setup_waraqa(spec, dry):
    store = ModelStore(spec)
    for f in store.missing(False):
        print(f"  {f['file']} -> {store.dest}")
    if not dry:
        store.ensure()


def setup_nuqta(spec, profile, dry):
    prof, dest = spec["profiles"][profile], model_dir(spec)
    for f in (prof["model_file"], prof["mmproj_file"]):
        print(f"{prof['repo']}/{f} -> {dest}")
        if not dry:
            from huggingface_hub import hf_hub_download

            hf_hub_download(prof["repo"], f, local_dir=dest)


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="تنزيل نماذج OCR")
    ap.add_argument("--engine", choices=["waraqa", "nuqta", "all"], default="waraqa")
    ap.add_argument("--profile", choices=["cpu", "gpu"], help="يُحفظ في config/models.json")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    cfg = load_config()
    if a.profile and a.profile != cfg["profile"]:
        cfg["profile"] = a.profile
        if not a.dry_run:
            (ROOT / "config/models.json").write_text(
                json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if a.engine in ("waraqa", "all"):
        setup_waraqa(cfg["engines"]["waraqa"], a.dry_run)
    if a.engine in ("nuqta", "all"):
        setup_nuqta(cfg["engines"]["nuqta"], cfg["profile"], a.dry_run)
    print("هذه معاينة فقط، لم يُنزّل شيء." if a.dry_run else "تم.")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        sys.exit(f"تعذّر التنزيل: {explain(e)} ({type(e).__name__}).")
