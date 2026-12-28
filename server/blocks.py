"""
تمثيل موحّد لنص الصفحة: قائمة «كتل» يفهمها التطبيق أياً كان المحرك.

أنواع الكتل: heading, text, matn, sharh, margin, footnote, caption, verse, table, code, entry (سطر فهرس)
"""
from __future__ import annotations

import re
from html.parser import HTMLParser

THINK = re.compile(r"^\s*<think>.*?</think>\s*", re.S)
FENCE = re.compile(r"^```[a-z]*\n(.*?)\n```\s*$", re.S)
IMAGE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
HTML_TABLE = re.compile(r"<table.*?</table>", re.S | re.I)
# شطران بينهما فراغ واسع أو نجوم: «صدر البيت    عجز البيت» أو «صدر *** عجز»
VERSE = re.compile(r"^(\S.*?\S)(?:\s{4,}|\t+|\s*\*{2,3}\s*|\s*…{2,}\s*)(\S.*\S)$")
RULE_ROW = re.compile(r"^[\s|:\-]+$")


class _TableParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows: list[list[str]] = []
        self.cell = False

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.rows.append([])
        elif tag in ("td", "th"):
            if not self.rows:
                self.rows.append([])
            self.rows[-1].append("")
            self.cell = True

    def handle_endtag(self, tag):
        if tag in ("td", "th"):
            self.cell = False

    def handle_data(self, data):
        if self.cell:
            self.rows[-1][-1] += data


def _html_table(html: str) -> dict:
    p = _TableParser()
    p.feed(html)
    return {"type": "table", "rows": [[c.strip() for c in r] for r in p.rows if r]}


def clean_model_text(text: str) -> str:
    """يحذف كتلة التفكير الفارغة وسياج Markdown اللذين قد يضيفهما النموذج."""
    text = THINK.sub("", text).strip()
    m = FENCE.match(text)
    return m.group(1) if m else text


def blocks_from_markdown(md: str) -> list[dict]:
    """يحوّل مخرجات nuqta و mistral (نص أو Markdown) إلى كتل."""
    md = IMAGE.sub("", md)
    tables: list[dict] = []

    def stash(m):
        tables.append(_html_table(m.group(0)))
        return f"\n\x00{len(tables) - 1}\n"

    md = HTML_TABLE.sub(stash, md)
    blocks: list[dict] = []
    para: list[str] = []
    rows: list[list[str]] = []

    def flush():
        if para:
            blocks.append({"type": "text", "text": " ".join(para)})
            para.clear()
        if rows:
            blocks.append({"type": "table", "rows": list(rows)})
            rows.clear()

    for raw in md.splitlines():
        line = raw.strip()
        if line.startswith("|") and line.endswith("|") and len(line) > 1:
            if para:
                flush()
            if not RULE_ROW.match(line):
                rows.append([c.strip() for c in line.strip("|").split("|")])
            continue
        if rows:
            flush()
        if not line:
            flush()
        elif line.startswith("\x00"):
            flush()
            blocks.append(tables[int(line[1:])])
        elif line.startswith("#"):
            flush()
            blocks.append({"type": "heading", "text": line.lstrip("#").strip()})
        elif m := VERSE.match(line):
            flush()
            blocks.append({"type": "verse", "halves": [m.group(1), m.group(2)]})
        else:
            para.append(line)
    flush()
    return blocks


def plain_text(blocks: list[dict]) -> str:
    out = []
    for b in blocks:
        if b["type"] == "verse":
            out.append("    ".join(h for h in b["halves"] if h))
        elif b["type"] == "table":
            out.append("\n".join("\t".join(r) for r in b["rows"]))
        elif b["type"] == "entry":
            out.append(f"{b['text']}\t{b['page']}")
        else:
            out.append(b["text"])
    return "\n".join(out)
