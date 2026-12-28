"""
تجهيز صفحات الطبعات القديمة قبل القراءة:
  1. حذف خطوط الإطار والأعمدة المطبوعة، لأنها تُقرأ حروفاً وتدمج العمودين.
  2. كشف الأسطر بدقة أعلى، مع فصل ما يعبر خط العمود.
  3. استعادة الأسطر التي لم يرها الكاشف، من الحبر الباقي خارج الصناديق.
"""
from __future__ import annotations

import cv2
import numpy as np


def _ink(gray: np.ndarray) -> np.ndarray:
    level, _ = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    return (gray <= min(level, 200)).astype(np.uint8)


def remove_rules(gray: np.ndarray) -> tuple[np.ndarray, list[tuple[int, int, int]]]:
    """يعيد الصفحة بلا خطوط، ومواضع الخطوط الرأسية الطويلة: (س، أعلى، أسفل)."""
    h, w = gray.shape
    ink = _ink(gray)
    # الخط المطبوع يميل قليلاً، لذلك نبحث عن قطع مستقيمة أطول من أي حرف ثم نجمعها
    tall = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((max(40, h // 22), 1), np.uint8))
    wide = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((1, max(80, w // 9)), np.uint8))
    joined = cv2.dilate(tall, np.ones((h // 12, max(5, w // 150)), np.uint8))
    rules, mask = [], np.zeros_like(ink)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(joined)
    for k in range(1, count):
        x, y, bw, bh = stats[k][:4]
        if bh > 0.3 * h and bw < 0.08 * w:
            mask |= tall & (labels == k)
            rules.append((int(x + bw / 2), int(y), int(y + bh)))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(cv2.dilate(wide, np.ones((5, w // 20), np.uint8)))
    for k in range(1, count):
        if stats[k][2] > 0.35 * w and stats[k][3] < 0.04 * h:
            mask |= wide & (labels == k)
    if not mask.any():
        return gray, []
    out = gray.copy()
    out[cv2.dilate(mask, np.ones((5, 5), np.uint8)) > 0] = np.percentile(gray, 90)
    return out, rules


def split_at_rules(boxes, rules, gap=4):
    out = []
    for x0, y0, x1, y1 in boxes:
        cuts = sorted(x for x, top, bottom in rules if x0 + 12 < x < x1 - 12 and top < (y0 + y1) / 2 < bottom)
        left = x0
        for x in cuts:
            out.append((left, y0, x - gap, y1))
            left = x + gap
        out.append((left, y0, x1, y1))
    return out


def missed_lines(gray: np.ndarray, boxes, rules):
    """أسطر فيها حبر كثير ولا يغطيها أي صندوق."""
    if len(boxes) < 4:
        return []
    h, w = gray.shape
    heights = np.array([b[3] - b[1] for b in boxes])
    line = float(np.median(heights))
    left = _ink(gray)
    for x0, y0, x1, y1 in boxes:
        left[int(y0):int(y1) + 1, max(0, int(x0 - line * 0.4)):int(x1 + line * 0.4)] = 0
    for x, top, bottom in rules:
        left[top:bottom, max(0, x - 6):x + 7] = 0
    # نتجاهل ما هو خارج منطقة النص، كظلال حواف المسح
    tx0, tx1 = min(b[0] for b in boxes) - line, max(b[2] for b in boxes) + line
    left[:, :max(0, int(tx0))] = 0
    left[:, int(tx1):] = 0
    blobs = cv2.morphologyEx(left, cv2.MORPH_CLOSE, np.ones((1, max(3, int(line * 1.2))), np.uint8))
    count, _, stats, _ = cv2.connectedComponentsWithStats(blobs)
    parts = [(x, y, x + bw, y + bh) for x, y, bw, bh, _ in stats[1:count] if bh > 0.15 * line and bw > 0.15 * line]
    rows: list[list] = []
    for p in sorted(parts, key=lambda p: (p[1] + p[3]) / 2):
        cy = (p[1] + p[3]) / 2
        for r in rows:
            if abs(cy - (r[1] + r[3]) / 2) < 0.45 * line and p[0] < r[2] + 1.5 * line and p[2] > r[0] - 1.5 * line:
                r[:] = min(r[0], p[0]), min(r[1], p[1]), max(r[2], p[2]), max(r[3], p[3])
                break
        else:
            rows.append(list(p))
    found = []
    for x0, y0, x1, y1 in rows:
        ink = left[int(y0):int(y1), int(x0):int(x1)].mean()
        if x1 - x0 > 2 * line and 0.45 * line < y1 - y0 < 2.2 * line and ink > 0.05:
            found.append((float(x0), float(y0), float(x1), float(y1)))
    return found


class PageLines:
    """يحل محل كاشف الأسطر في waraqa، وله الدالة نفسها detect."""

    def __init__(self, detector):
        self.detector = detector
        self.rules: list[tuple[int, int, int]] = []
        self.shape = None

    def start_page(self, shape, rules):
        self.shape, self.rules = shape, rules

    def detect(self, gray: np.ndarray):
        # waraqa يجرّب أحياناً تدوير الصفحة، وعندها لا تنطبق مواضع الخطوط
        rules = self.rules if gray.shape == self.shape else []
        boxes = split_at_rules(self.detector.detect(gray), rules)
        return boxes + split_at_rules(missed_lines(gray, boxes, rules), rules)
