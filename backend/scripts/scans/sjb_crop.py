"""
三家本一页扫描 → 上中下三栏（每栏涵芬楼本一叶）。

页框是一个大方框，里面两条横线把它分成三栏：
  - 上下、左右边框：粗线；整页常略斜，所以把页面切成十几条，各条找局部的线，再取中位数；
  - 两条栏线：很淡的灰色细线，常断续，直接找不可靠；它们在框高的固定比例处，按比例定位，再在附近小范围内取最像线的一行。
找不到页框的页（封面、扉页等）返回 None。
"""

from __future__ import annotations

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None

DARK = 110  # 灰度低于此值算黑（框线、正文）
LIGHT = 200  # 栏线是很淡的灰色细线：找栏线时低于此值就算
BAND = 5  # 上下（左右）各看几像素，容得下扫描的轻微倾斜
SEP_AT = (0.3335, 0.668)  # 两条栏线在上下边框之间的位置
SEP_HALF = 7  # 栏线连同两旁留白的半宽（像素）


def _runs(mask: np.ndarray, min_gap: int = 8) -> list[tuple[int, int]]:
    """连续为真的区间 [起, 止]；相隔不到 min_gap 的并成一段"""
    idx = np.flatnonzero(mask)
    out: list[list[int]] = []
    for i in idx:
        if out and i - out[-1][1] <= min_gap:
            out[-1][1] = int(i)
        else:
            out.append([int(i), int(i)])
    return [(a, b) for a, b in out]


def _band_any(d: np.ndarray, axis: int) -> np.ndarray:
    """沿 axis 每个位置 ±BAND 内有没有黑点（布尔，同形状）"""
    c = np.cumsum(d, axis=axis, dtype=np.int32)
    pad = [(0, 0), (0, 0)]
    pad[axis] = (BAND + 1, BAND)
    c = np.pad(c, pad, mode='edge')
    if axis == 0:
        c[: BAND + 1] = 0
        return (c[2 * BAND + 1 :] - c[: -2 * BAND - 1]) > 0
    c[:, : BAND + 1] = 0
    return (c[:, 2 * BAND + 1 :] - c[:, : -2 * BAND - 1]) > 0


RELAX = 3  # 宽松找法：先把黑点上下各抹开几行（断续、细淡的框线连成片），再降到六成


def _smear(d: np.ndarray, k: int) -> np.ndarray:
    c = np.cumsum(np.pad(d, ((k + 1, k), (0, 0))), axis=0, dtype=np.int32)
    return (c[2 * k + 1 :] - c[: -2 * k - 1]) > 0


def _edge_lines(d: np.ndarray, n: int = 16, relaxed: bool = False) -> tuple[tuple[int, int], tuple[int, int]] | None:
    """
    d 的上下两条边框（横线）：把宽度切成 n 条，每条里找黑点占八成以上的行（局部近乎水平，容得下整页的轻微倾斜），
    取每条最靠上（上 25% 内）、最靠下（下 25% 内）的一段，各条取中位数；有边框的条不到三成就算找不到。
    """
    h, w = d.shape
    k = RELAX if relaxed else 0
    dd = _smear(d, k) if relaxed else d
    tops: list[tuple[int, int]] = []
    bots: list[tuple[int, int]] = []
    for c in range(n):
        runs = _runs(dd[:, c * w // n : (c + 1) * w // n].mean(axis=1) > (0.6 if relaxed else 0.8), min_gap=3)
        up = [r for r in runs if r[1] < h * 0.25]
        down = [r for r in runs if r[0] > h * 0.75]
        if up:
            tops.append((up[0][0] + k, up[0][1] - k))
        if down:
            bots.append((down[-1][0] + k, down[-1][1] - k))
    if len(tops) < n * 0.3 or len(bots) < n * 0.3:
        return None
    med = lambda rs: (int(np.median([r[0] for r in rs])), int(np.median([r[1] for r in rs])))
    return med(tops), med(bots)


def frame(im: Image.Image) -> dict | None:
    """页框：{'x': (左框内沿, 右框内沿), 'y': [(线上沿, 线下沿) × 4]}；找不到返回 None。先严后宽（印得淡、框线断续的页）"""
    g = np.asarray(im.convert('L'))
    return _frame(g, False) or _frame(g, True)


def _frame(g: np.ndarray, relaxed: bool) -> dict | None:
    d = g < DARK
    h, w = d.shape
    tb = _edge_lines(d, relaxed=relaxed)
    if not tb:
        return None
    top, bottom = tb
    if bottom[0] - top[1] < h * 0.5:
        return None
    lr = _edge_lines(d[top[1] + 1 : bottom[0]].T, relaxed=relaxed)
    if not lr:
        return None
    left, right = lr
    if right[0] - left[1] < w * 0.5:
        return None
    box = g[:, left[1] + 1 : right[0]] < LIGHT
    row = _band_any(box, axis=0).mean(axis=1)
    span = bottom[0] - top[1]
    seps = []
    # 栏线在框高的固定比例处（第 1 册 360 页实测 0.333±0.002、0.668±0.002）；栏线淡、断续，只在 ±0.6% 内找最像线的一行微调
    for frac in SEP_AT:
        mid = top[1] + int(span * frac)
        r = int(span * 0.006)
        y = mid - r + int(np.argmax(row[mid - r : mid + r + 1]))
        seps.append((y - SEP_HALF, y + SEP_HALF))
    return {'x': (left[1] + 1, right[0] - 1), 'y': [top, seps[0], seps[1], bottom]}


def crop_tiers(im: Image.Image, f: dict, pad: int = 4) -> list[Image.Image]:
    """按页框裁出三栏（不含框线），上中下"""
    x0, x1 = f['x']
    ys = f['y']
    return [im.crop((x0 + pad, ys[i][1] + pad, x1 - pad, ys[i + 1][0] - pad)) for i in range(3)]
