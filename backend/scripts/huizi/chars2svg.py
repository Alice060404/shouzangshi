"""
Batch extract Unicode characters from fonts-src/Jigmo{,2,3}.ttf to clean square SVGs.
Reads JSON array from stdin: [{"id": "01-1", "char": "𳉩", "out": ".../01-1.svg"}, ...]
Outputs JSON to stdout: {"ok": ["01-1", ...], "missing": ["...", ...]}
"""
import json
import os
import sys

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
FONTS = [os.path.join(ROOT, 'fonts-src', f) for f in ('Jigmo.ttf', 'Jigmo2.ttf', 'Jigmo3.ttf')]


def main():
    sys.stdin.reconfigure(encoding='utf-8')
    sys.stdout.reconfigure(encoding='utf-8')
    tasks = json.load(sys.stdin)

    fonts = []
    for f in FONTS:
        if os.path.exists(f):
            tt = TTFont(f)
            fonts.append((os.path.basename(f), tt, tt.getBestCmap()))

    ok = []
    missing = []

    for t in tasks:
        ch = t['char']
        out = t['out']
        cp = ord(ch)
        found = next(((name, tt, cmap) for name, tt, cmap in fonts if cp in cmap), None)
        if found is None:
            missing.append(t['id'])
            continue
        font_name, tt, cmap = found
        gs = tt.getGlyphSet()
        glyph = gs[cmap[cp]]
        bp = BoundsPen(gs)
        glyph.draw(bp)
        if bp.bounds is None:
            missing.append(t['id'])
            continue
        x0, y0, x1, y1 = bp.bounds
        side = max(tt['head'].unitsPerEm, x1 - x0, y1 - y0)
        pen = SVGPathPen(gs, ntos=lambda v: ('%.1f' % v).rstrip('0').rstrip('.'))
        glyph.draw(TransformPen(pen, (1, 0, 0, -1, side / 2 - (x0 + x1) / 2, side / 2 + (y0 + y1) / 2)))
        s = round(side)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        comment = f"<!-- {t['id']} U+{cp:04X} ({ch}) via {font_name} -->"
        with open(out, 'w', encoding='utf-8') as fp:
            fp.write(
                f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {s} {s}" fill="currentColor">\n'
                f'  {comment}\n'
                f'  <path d="{pen.getCommands()}"/>\n'
                f'</svg>\n'
            )
        ok.append({'id': t['id'], 'font': font_name})

    json.dump({'ok': ok, 'missing': missing}, sys.stdout, ensure_ascii=False)


if __name__ == '__main__':
    main()
