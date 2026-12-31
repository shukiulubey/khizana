# خِزانة

قارئ كتب عربي للويب وأندرويد وسطح المكتب. يعرض EPUB بخطوط عربية واتجاه صحيح، ويعرض الكتب المصورة بصورها الأصلية مع نص مستخرج اختياري، ويحوّلها إلى كتب EPUB.

«خِزانة» اسم مؤقت. لتغييره: `app/index.html` و`app/capacitor.config.json` و`desktop/package.json`.

## للقارئ

افتح https://shukiulubey.github.io/khizana/ ثم «أضف كتاباً»: ملف من جهازك أو رابط. يتحول الكتاب إلى نص داخل المتصفح نفسه، ويبقى على جهازك وحدك.
أول مرة يُنزّل ملف القراءة (نحو 44 ميغابايت)، ثم يعمل كل شيء دون إنترنت. الكتب التي نصها رقمي أصلاً لا تحتاجه.

## إضافة كتاب إلى رفوف الموقع (لصاحب الموقع)

1. افتح مجلد [`pdf`](pdf) هنا في GitHub، ثم Add file ← Upload files.
2. ارفع الكتاب باسم `العنوان - المؤلف.pdf` (حتى 25 ميغابايت). للمخطوط أضف `(مخطوط)` في آخر الاسم.
3. اضغط Commit changes. يتحول الكتاب إلى EPUB على خوادم GitHub ويظهر في الموقع.

الكتاب الأكبر، أو الموجود على الإنترنت، يكفي وضع رابطه في [`pdf/links.txt`](pdf/links.txt). المستودع والموقع عامّان، فأضف كتباً انتهت حقوقها فقط.

## التشغيل على جهازك (اختياري)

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

foliate-js (MIT)، PDF.js (Apache-2.0)، waraqa وwaraqa-turath-h96 وPP-OCRv6 ونقطة (Apache-2.0)، llama.cpp (MIT)، ONNX Runtime Web (MIT)، خطوط أميري وشهرزاد ونوتو نسخ وIBM Plex (OFL).
