import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from review.to_check import classify_page  # noqa: E402


def test_manuscript_never_auto():
    cls = classify_page(1, "نص بسيط", is_manuscript=True)
    assert cls.status == "manuscript_unverified"


def test_plain_text_is_auto():
    assert classify_page(2, "نص بسيط بلا أرقام").status == "auto"


def test_numbers_flagged():
    cls = classify_page(3, "الصفحة ١٢٣ من الكتاب")
    assert "numbers" in cls.flags and cls.status == "to_check"
