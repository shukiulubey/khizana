#!/usr/bin/env python3
"""يشغّل nuqta عبر llama-server بالنسخة المحددة في config/models.json. أوقفه بـ Ctrl+C."""
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from server.config import load_config  # noqa: E402
from server.models import model_dir  # noqa: E402


def command(cfg):
    spec = cfg["engines"]["nuqta"]
    prof, folder = spec["profiles"][cfg["profile"]], model_dir(spec)
    cmd = ["llama-server", "-m", str(folder / prof["model_file"]), "--mmproj", str(folder / prof["mmproj_file"]),
           "-c", "8192", "--image-max-tokens", "4096", "--temp", "0",
           "--host", "127.0.0.1", "--port", str(urlsplit(spec["endpoint"]).port or 8080)]
    return cmd + (["-ngl", "99"] if cfg["profile"] == "gpu" else [])


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    cmd = command(load_config())
    if not shutil.which("llama-server"):
        sys.exit("برنامج llama-server غير مثبت. راجع docs/guide.md، قسم nuqta.")
    if not Path(cmd[2]).exists() or not Path(cmd[4]).exists():
        sys.exit("النموذج غير منزّل. شغّل: python scripts/setup_models.py --engine nuqta")
    try:
        sys.exit(subprocess.call(cmd))
    except KeyboardInterrupt:
        pass
