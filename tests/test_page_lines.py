import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from server.engines.page_lines import PageLines, remove_rules


def page():
    """صفحة بإطار وعمودين، وفي كل عمود ثمانية أسطر."""
    g = np.full((1400, 1000), 245, np.uint8)
    for x in (60, 500, 936):
        g[60:1340, x:x + 5] = 10
    for y in (60, 1335):
        g[y:y + 5, 60:940] = 10
    lines = []
    for i in range(8):
        for x0, x1 in ((90, 470), (530, 910)):
            y = 150 + i * 120
            for x in range(x0, x1, 24):
                g[y + 8:y + 32, x:x + 15] = 20
            lines.append((x0, y, x1, y + 40))
    return g, lines


class Detector:
    def __init__(self, boxes):
        self.boxes = boxes

    def detect(self, gray):
        return list(self.boxes)


def test_rules_removed_and_text_kept():
    g, lines = page()
    clean, rules = remove_rules(g)
    assert len(rules) == 3 and clean[100:1300, 500:505].min() > 200 and clean[60:65, 100:900].min() > 200
    for x0, y0, x1, y1 in lines:
        assert np.array_equal(clean[y0:y1, x0:x1], g[y0:y1, x0:x1])


def test_page_without_frame_is_untouched():
    g = np.full((1400, 1000), 245, np.uint8)
    g[200:230, 100:900:20] = 0
    clean, rules = remove_rules(g)
    assert rules == [] and clean is g


def test_merged_columns_split_and_missed_line_recovered():
    g, lines = page()
    clean, rules = remove_rules(g)
    boxes = lines[2:-1]                                  # السطر الأخير ساقط
    boxes.append((90, 150, 910, 190))                    # العمودان مدموجان في الأول
    pl = PageLines(Detector(boxes))
    pl.start_page(clean.shape, rules)
    out = pl.detect(clean)
    assert len(out) == 16
    assert not any(b[0] < 480 and b[2] > 520 for b in out)
    x0, y0, x1, y1 = lines[-1]
    assert any(abs(b[0] - x0) < 15 and abs(b[1] - y0) < 15 and abs(b[2] - x1) < 25 for b in out)
