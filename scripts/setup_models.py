#!/usr/bin/env python3
"""
تنزيل النماذج من Hugging Face إلى مجلد models/ (لا يُرفع إلى GitHub).

    python scripts/setup_models.py                         waraqa فقط (نحو 300 ميغابايت). لا يعيد تنزيل الموجود
    python scripts/setup_models.py --engine nuqta          نسخة 0.8B للمعالج (نحو 765 ميغابايت)
    python scripts/setup_models.py --engine nuqta --profile gpu   نسخة 4B لكرت الشاشة (نحو 3.6 غيغابايت)
    أضف --dry-run لرؤية ما سيُنزّل دون تنزيله
"""
import argparse
import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from server.config import load_config  # noqa: E402


def fetch(item, dest):
    """ينزّل ملفاً، ويرفضه إن لم تطابق بصمته النسخة التي اختبرناها."""
    out = dest / item["file"]
    if out.exists():
        return
    import httpx

    print(f"  {item['file']}")
    data = bytearray()
    with httpx.stream("GET", item["url"], follow_redirects=True, timeout=60) as r:
        r.raise_for_status()
        for part in r.iter_bytes():
            data += part
    if "inside" in item:
        data = zipfile.ZipFile(io.BytesIO(data)).read(item["inside"])
    if hashlib.sha256(data).hexdigest() != item["sha256"]:
        raise RuntimeError("بصمة الملف لا تطابق المتوقع")
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".part")
    tmp.write_bytes(data)
    tmp.replace(out)


def setup_waraqa(spec, dry):
    dest = ROOT / spec["dir"]
    print(f"waraqa -> {dest}")
    if dry:
        return
    for item in (spec["reader"], spec["detector"]):
        fetch(item, dest)
    from huggingface_hub import hf_hub_download

    for name, needed in (("layout", True), ("couplets", True), ("english", False), ("tables", False)):
        if (dest / f"book/{name}.onnx").exists():
            continue
        try:
            hf_hub_download("ieasybooks-org/waraqa", f"book/{name}.onnx", local_dir=dest)
        except Exception:
            if needed:
                raise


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
