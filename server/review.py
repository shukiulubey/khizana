"""
التصنيف الأولي للصفحة وقرار المراجعة (to_check).

ثلاث حالات فقط يمنحها البرنامج، وليس بينها «محقق»:
  auto                   نص آلي لم يظهر فيه ما يستدعي المراجعة
  to_check               فيه جدول أو أرقام أو أبيات، أو لا نص فيه، أو شكّ فيه المحرك نفسه: يُراجع
  unverified_manuscript  مخطوط: غير محقق مهما كانت النتيجة
الحالة الرابعة «reviewed» يضعها القارئ بنفسه من التطبيق، ولا يصدرها هذا الملف أبداً.
"""
from __future__ import annotations

import re

from .blocks import plain_text

DIGITS = re.compile(r"[0-9٠-٩۰-۹]+")
# علامات الحواشي مثل (١) و [12] موجودة في كل صفحة تراثية تقريباً، فلا تُعد «أرقاماً»
NOTE_MARK = re.compile(r"[(\[⦗﴿]\s*[0-9٠-٩۰-۹]{1,2}\s*[)\]⦘﴾]")


def classify(blocks: list[dict], manuscript: bool, engine_flags: list[str] = ()) -> dict:
    kinds = {b["type"] for b in blocks}
    text = plain_text(blocks)
    flags = list(engine_flags)
    if manuscript:
        flags.append("manuscript")
    if "table" in kinds:
        flags.append("table")
    if "verse" in kinds:
        flags.append("verse")
    if DIGITS.search(NOTE_MARK.sub("", text)):
        flags.append("numbers")
    if not text.strip():
        flags.append("empty")

    if manuscript:
        status = "unverified_manuscript"
    else:
        status = "to_check" if flags else "auto"
    return {"flags": flags, "status": status}
