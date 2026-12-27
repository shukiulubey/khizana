#!/usr/bin/env python3
"""
تنزيل النماذج المطلوبة حسب config/models.json.

الاستخدام:
    python scripts/setup_models.py                 # ينزّل المحركات المفعّلة
    python scripts/setup_models.py --engine nuqta  # محرك واحد
    python scripts/setup_models.py --mode gpu      # وضع GPU/Colab
    python scripts/setup_models.py --dry-run       # عرض الخطة فقط
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config" / "models.json"


def load_config() -> dict:
    with CONFIG.open(encoding="utf-8") as f:
        return json.load(f)


def setup_nuqta(spec: dict, dest: Path, dry_run: bool) -> None:
    """يحمّل ملفات GGUF من Hugging Face. الملفات الفعلية تُحدَّد بعد التحقق من المستودع."""
    print(f"[nuqta] المستودع: {spec['repo_id']} -> {dest}")
    if dry_run:
        return
    from huggingface_hub import snapshot_download  # pip install huggingface_hub

    snapshot_download(
        repo_id=spec["repo_id"],
        local_dir=str(dest),
        allow_patterns=["*.gguf", "*.json", "*.txt"],
    )


def setup_waraqa(spec: dict, dest: Path, dry_run: bool) -> None:
    """يثبت حزمة waraqa؛ النموذج يُحمَّل عند أول استدعاء from_hub."""
    print(f"[waraqa] تثبيت الحزمة: {spec['package']} (نموذج {spec['model_id']})")
    if dry_run:
        return
    subprocess.run([sys.executable, "-m", "pip", "install", "--upgrade", spec["package"]], check=True)
    dest.mkdir(parents=True, exist_ok=True)


def setup_mistral(spec: dict, dest: Path, dry_run: bool) -> None:
    """لا يُنزَّل شيء محلياً؛ يُتحقق فقط من وجود مفتاح API."""
    import os

    if not spec.get("enabled"):
        print("[mistral] معطّل في الإعدادات، تُخطّى.")
        return
    if not os.environ.get(spec["api_key_env"]):
        print(f"[mistral] تحذير: المتغير {spec['api_key_env']} غير موجود.")


HANDLERS = {
    "local_vlm": setup_nuqta,
    "local_onnx": setup_waraqa,
    "cloud_api": setup_mistral,
}


def main() -> None:
    parser = argparse.ArgumentParser(description="تنزيل نماذج OCR")
    parser.add_argument("--engine", help="اسم محرك واحد فقط")
    parser.add_argument("--mode", choices=["cpu", "gpu"], help="وضع التشغيل")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    cfg = load_config()
    mode = args.mode or cfg.get("run_mode", "cpu")
    print(f"وضع التشغيل: {mode}")

    for name, spec in cfg["engines"].items():
        if args.engine and name != args.engine:
            continue
        if mode == "cpu" and spec.get("gpu_recommended") and name == "nuqta":
            print(f"[{name}] يُنصح بـ GPU؛ سيُنزَّل مع ذلك لأنه محدد صراحة.")
        handler = HANDLERS.get(spec["type"])
        if handler is None:
            print(f"[{name}] نوع غير معروف: {spec['type']}")
            continue
        handler(spec, ROOT / spec.get("files_dir", f"models/{name}"), args.dry_run)


if __name__ == "__main__":
    main()
