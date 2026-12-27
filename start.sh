#!/bin/sh
# يجهّز كل شيء في المرة الأولى، ثم يفتح التطبيق. للهاتف: ./start.sh --lan
set -e
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
[ -f app/dist/index.html ] || (cd app && npm ci && npm run build)
[ -f models/waraqa/models/v1.onnx ] || .venv/bin/python scripts/setup_models.py || echo "تعذّر تنزيل النموذج. القراءة تعمل، واستخراج النص لا."
exec .venv/bin/python -m server "$@"
