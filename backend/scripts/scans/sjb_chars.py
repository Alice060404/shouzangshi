"""
每一叶涵芬楼本 a、b 面的字数（漢籍リポジトリ原文里两个叶码标记之间的汉字数），供墨量比对用。
括号里的双行小注两字占一个大字的位置，按半字算（第 1 册实测与墨量更相关）。
"""

from __future__ import annotations

import glob
import json
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
REPOS = ROOT / '.kanripo' / 'src' / 'repos'
SLICES_F = Path(__file__).with_name('sjb-slices.json')
SLICES: dict[str, dict] = json.loads(SLICES_F.read_text(encoding='utf-8')) if SLICES_F.exists() else {}
MARK = re.compile(r'<(?:md|pb):KR5\w+?_HFL_(\d+)-(\d+)([ab])>')
HAN = re.compile(r'[㐀-鿿\U00020000-\U0003134f豈-﫿&]')


def _count(seg: str) -> int:
    return len(HAN.findall(seg)) + seg.count('＿')


def _map_leaf(kr: str, hj: int, leaf: int) -> tuple[int, int] | None:
    rule = SLICES.get(f'{kr}/{hj}')
    if not rule:
        return hj, leaf
    if rule.get('drop'):
        return None
    lo, hi = rule.get('min', 1), rule.get('max')
    if leaf < lo or (hi is not None and leaf > hi):
        return None
    out_hj = int(rule.get('out_hjuan', hj))
    out_l = (leaf - lo + int(rule['renumber'])) if 'renumber' in rule else leaf
    return out_hj, out_l


def leaf_chars(kr: str) -> dict[tuple[int, int], list[int]]:
    """{(卷号, 叶号): [a 面字数, b 面字数]}"""
    out: dict[tuple[int, int], list[int]] = {}
    for f in sorted(glob.glob(str(REPOS / kr / f'{kr}_*.txt'))):
        with open(f, encoding='utf-8') as fh:
            s = re.sub(r'(?m)^#\+.*$', '', fh.read())
        s = re.sub(r'<pb:(?![^>]*_HFL_)[^>]*>', '', re.sub(r'&[^;]*;', '&', s))  # 校本页码去掉；组字式、外字算一字
        s = re.sub(r'\(([^()]*)\)', lambda m: '＿' * ((len(HAN.findall(m.group(1))) + 1) // 2), s)
        cur = None
        last = 0
        for m in MARK.finditer(s):
            if cur:
                mapped = _map_leaf(kr, cur[0], cur[1])
                if mapped is not None:
                    out.setdefault(mapped, [0, 0])[cur[2]] += _count(s[last : m.start()])
            cur = (int(m.group(1)), int(m.group(2)), 0 if m.group(3) == 'a' else 1)
            last = m.end()
        if cur:
            mapped = _map_leaf(kr, cur[0], cur[1])
            if mapped is not None:
                out.setdefault(mapped, [0, 0])[cur[2]] += _count(s[last:])
    return out


if __name__ == '__main__':
    import sys

    sys.stdout.reconfigure(encoding='utf-8')
    c = leaf_chars(sys.argv[1] if len(sys.argv) > 1 else 'KR5a0001')
    print(len(c), list(c.items())[:5])
    _ = os
