#!/usr/bin/env python3
"""
تنزيل النماذج من Hugging Face إلى مجلد models/ (لا يُرفع إلى GitHub).

    python scripts/setup_models.py                         waraqa فقط (نحو 224 ميغابايت)
    python scripts/setup_models.py --engine nuqta          نسخة 0.8B للمعالج (نحو 765 ميغابايت)
    python scripts/setup_models.py --engine nuqta --profile gpu   نسخة 4B لكرت الشاشة (نحو 3.6 غيغابايت)
    أضف --dry-run لرؤية ما سيُنزّل دون تنزيله
"""
import argparse
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from server.config import load_config  # noqa: E402


def setup_waraqa(spec, dry):
    dest = ROOT / spec["dir"]
    print(f"waraqa {spec['version']} -> {dest}")
    if dry:
        return
    from waraqa.book import resolve_model_paths

    p = resolve_model_paths(version=spec["version"], model_dir=dest)
    files = {f"models/{spec['version']}.onnx": p.reader, "book/lines.onnx": p.lines, "book/layout.onnx": p.layout,
             "book/couplets.onnx": p.couplets, "book/english.onnx": p.english, "book/tables.onnx": p.tables}
    for name, src in files.items():
        out = dest / name
        if src and Path(src).resolve() != out.resolve():
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, out)


def setup_nuqta(spec, profile, dry):
    prof, dest = spec["profiles"][profile], ROOT / spec["dir"]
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
        sys.exit(f"تعذّر التنزيل ({type(e).__name__}). تأكد من الاتصال بالإنترنت ومن المساحة، ثم أعد المحاولة.")
