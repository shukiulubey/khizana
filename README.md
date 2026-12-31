# خِزانة

قارئ كتب عربي للويب وأندرويد وسطح المكتب. يعرض EPUB بخطوط عربية واتجاه صحيح، ويعرض الكتب المصورة بصورها الأصلية مع نص مستخرج اختياري، ويحوّلها إلى كتب EPUB.

«خِزانة» اسم مؤقت. لتغييره: `app/index.html` و`app/capacitor.config.json` و`desktop/package.json`.

## التشغيل

تحتاج [Python](https://www.python.org/downloads/) 3.10 أو أحدث. ثم:

- ويندوز: انقر مرتين على `start.bat`
- ماك ولينكس: `./start.sh`

أول تشغيل ينزّل المكتبات، ثم ينزّل نماذج waraqa في الخلفية (نحو 290 ميغابايت). بقية التفاصيل في [docs/guide.md](docs/guide.md)، والمعمارية في [docs/architecture.md](docs/architecture.md).

## للمطوّر

```
cd app && npm ci && npm run dev      # الواجهة. ضع عنوان الخدمة ورمزها في الإعدادات
python -m server --no-browser        # خدمة استخراج النص
cd app && npm test                   # اختبارات الواجهة
pytest -q tests                      # اختبارات الخدمة
python tests/e2e.py shots            # التطبيق كاملاً في متصفح (بعد npm run build)
```

## المكونات الخارجية

foliate-js (MIT)، PDF.js (Apache-2.0)، waraqa وwaraqa-turath-h96 وPP-OCRv6 ونقطة (Apache-2.0)، llama.cpp (MIT)، خطوط أميري وشهرزاد ونوتو نسخ وIBM Plex (OFL).
