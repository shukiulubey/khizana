#!/bin/sh
# يجهّز كل شيء في المرة الأولى، ثم يفتح التطبيق. للهاتف: ./start.sh --lan
# uv يجلب بايثون 3.13 خاصاً بالمشروع، لأن مكتبة OCR لا تدعم كل نسخ بايثون
set -e
cd "$(dirname "$0")"
if ! .venv/bin/python -c "import waraqa, onnxruntime, psutil" 2>/dev/null; then
  [ -x .uv/bin/python ] || python3 -m venv .uv
  [ -x .uv/bin/uv ] || .uv/bin/python -m pip install -q --disable-pip-version-check uv
  .uv/bin/uv venv --clear --managed-python --python 3.13 .venv
  .uv/bin/uv pip install --python .venv/bin/python -r requirements.txt
fi
[ -f app/dist/index.html ] || (cd app && npm ci && npm run build)
[ -f models/waraqa/models/v1.onnx ] || .venv/bin/python scripts/setup_models.py || echo "تعذّر تنزيل النموذج. القراءة تعمل، واستخراج النص لا."
exec .venv/bin/python -m server "$@"
