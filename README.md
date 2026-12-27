# قارئ الكتب العربية

قارئ كتب عربي يخدم طلبة العلم والكتب التراثية والمصورة، مع تعرف ضوئي (OCR) على النصوص.

## الحالة
هيكل أولي فقط. الميزات تُضاف لاحقاً.

## التشغيل
```bash
pip install huggingface_hub waraqa
python scripts/setup_models.py --dry-run     # عرض الخطة
python scripts/setup_models.py --engine waraqa
```

المحركات: `nuqta` (افتراضي، يحتاج llama-server)، `waraqa` (CPU)، `mistral` (سحابي، معطّل افتراضياً).

تفاصيل المعمارية في `docs/architecture.md`.
