"""
讳字 SVG：按 data/huizi/huizi.json 各条的 char，从 fonts-src 里的 Jigmo 字体（CC0）取字形，写成 data/huizi/{svg}。

    python -I backend/scripts/huizi/font2svg.py            # 只写还没有的
    python -I backend/scripts/huizi/font2svg.py --force    # 全部重写

需要 fontTools（pip install fonttools）。字体按 Jigmo、Jigmo2、Jigmo3 的顺序找，第一个有这个字的为准。
视框取正方形（字面中心居中，边长为 em），填色用 currentColor，可随深浅主题变色。
"""
import json
import os
import sys

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
DATA = os.path.join(ROOT, 'data', 'huizi')
FONTS = [os.path.join(ROOT, 'fonts-src', f) for f in ('Jigmo.ttf', 'Jigmo2.ttf', 'Jigmo3.ttf')]


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    force = '--force' in sys.argv
    fonts = [TTFont(f) for f in FONTS if os.path.exists(f)]
    if not fonts:
        sys.exit('fonts-src 里没有 Jigmo 字体')
    entries = json.load(open(os.path.join(DATA, 'huizi.json'), encoding='utf8'))['entries']
    # 主字形与其他写法（alt_forms）都取
    forms = [(e['id'], e) for e in entries] + [(f"{e['id']}·{a['label']}", a) for e in entries for a in e.get('alt_forms', [])]
    for fid, e in forms:
        if not e.get('char'):
            continue  # Unicode 未收的：写了 ids 的用 npm run huizi:compose 组字，其余手工做
        out = os.path.join(DATA, e['svg'])
        if os.path.exists(out) and not force:
            continue
        cp = ord(e['char'])
        font = next((f for f in fonts if cp in f.getBestCmap()), None)
        if font is None:
            print(f"{fid}：Jigmo 没有 U+{cp:04X}，需另做字形")
            continue
        gs = font.getGlyphSet()
        glyph = gs[font.getBestCmap()[cp]]
        bp = BoundsPen(gs)
        glyph.draw(bp)
        x0, y0, x1, y1 = bp.bounds
        side = max(font['head'].unitsPerEm, x1 - x0, y1 - y0)
        pen = SVGPathPen(gs, ntos=lambda v: ('%.1f' % v).rstrip('0').rstrip('.'))
        glyph.draw(TransformPen(pen, (1, 0, 0, -1, side / 2 - (x0 + x1) / 2, side / 2 + (y0 + y1) / 2)))
        s = round(side)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, 'w', encoding='utf8') as f:
            f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {s} {s}" fill="currentColor"><path d="{pen.getCommands()}"/></svg>\n')
        print(f"{fid}：U+{cp:04X} → {e['svg']}")


if __name__ == '__main__':
    main()
