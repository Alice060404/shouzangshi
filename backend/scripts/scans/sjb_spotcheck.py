"""
三家本书影抽查页：从最可能出错的三类卷各随机抽若干卷，把卷首第一叶栏图与录文开头并排，生成本地 HTML 供人工核对。

    python -X utf8 backend/scripts/scans/sjb_spotcheck.py [--n 10] [--seed 42] [--out .scans/spotcheck.html]

三类：
  1. 比对改过位置（claimed != None）：推算的起栏与影像比对不同，以比对为准；
  2. 影像比对找到（by == 'image' 且无 claimed）：推算不出、靠单卷或整段比对定出；
  3. 相邻卷顺推（by == 'neighbors'）：由前后已定卷夹推出来。
"""

from __future__ import annotations

import argparse
import html
import json
import random
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SC = ROOT / '.scans'
DB = ROOT / 'backend' / 'data' / 'dao.db'


def scan_of(segs: dict[int, list], missing: dict[int, set[int]], v: int, slot: int) -> tuple[int | None, int, int]:
    page, tier = divmod(slot, 3)
    off = segs[v][0][1]
    for p0, o in segs[v]:
        if page >= p0:
            off = o
    return (None if page in missing[v] else page + off), page, tier


def opening_text(db: sqlite3.Connection, tid: str, hjuan: int) -> tuple[str, str]:
    if not tid:
        return '', ''
    for j, raw in db.execute('select juan_no, raw from volumes where text_id = ? order by juan_no', (tid,)):
        s = raw or ''
        i = s.find(f'[页:{hjuan}-1a]')
        if i < 0:
            i = s.find(f'[页:{hjuan}-')
        if i >= 0:
            lab = s[i : s.index(']', i) + 1]
            txt = re.sub(r'\[[^\]]*\]|[\[\]]|\s', '', s[i + len(lab) : i + len(lab) + 400])
            return str(j), f'【{lab[3:-1]}】{txt[:140]}'
    return '', ''


def main() -> None:
    sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description='生成三家本书影随机抽查对照页')
    ap.add_argument('--n', type=int, default=10, help='每类抽查卷数（默认 10）')
    ap.add_argument('--seed', type=int, default=None, help='随机种子（不给则每次随机）')
    ap.add_argument('--out', default=str(SC / 'spotcheck.html'), help='输出 HTML 路径')
    a = ap.parse_args()

    plan = {f"{u['kr']}/{u['hjuan']}": u for u in json.loads((SC / 'sjb-plan.json').read_text(encoding='utf-8'))}
    align = json.loads((SC / 'sjb-align.json').read_text(encoding='utf-8'))
    segs = {int(v): x['segs'] for v, x in align['vols'].items()}
    missing = {int(v): set(x.get('missing', [])) for v, x in align['vols'].items()}

    groups: dict[str, list[tuple[str, dict]]] = {'moved': [], 'image': [], 'neighbors': []}
    for k, rec in align['units'].items():
        if rec.get('start') is None or k not in plan or not plan[k]['leaves']:
            continue
        if rec.get('claimed') is not None:
            groups['moved'].append((k, rec))
        elif rec.get('by') == 'image':
            groups['image'].append((k, rec))
        elif rec.get('by') == 'neighbors':
            groups['neighbors'].append((k, rec))

    rng = random.Random(a.seed)
    db = sqlite3.connect(DB)
    titles = dict(db.execute('select id, title_s from texts'))
    kr_of: dict[str, list[str]] = {}
    for tid, source in db.execute("select id, source from texts where source like '%KR5%'"):
        m = re.search(r'KR5[a-j]\d{4}', json.loads(source).get('digital', ''))
        if m:
            kr_of.setdefault(m.group(0), []).append(tid)

    out_path = Path(a.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    rel_tiers = Path('tiers') if out_path.parent == SC.resolve() else (SC / 'tiers')

    labels = [
        ('moved', '一、比对改过位置（推算与影像不同，以影像为准）'),
        ('image', '二、靠影像比对找到（单卷或整段比对）'),
        ('neighbors', '三、由前后相邻卷顺推（neighbors）'),
    ]

    sections = []
    for key, heading in labels:
        pool = groups[key]
        picked = rng.sample(pool, min(a.n, len(pool)))
        cards = []
        for k, rec in picked:
            u = plan[k]
            v = rec['v']
            sc, pg, tr = scan_of(segs, missing, v, rec['start'])
            tier_name = f"{v}-{pg}-{'上中下'[tr]}"
            img_rel = f"{rel_tiers.as_posix()}/{v:02d}/{sc:04d}-{tr}.webp" if sc is not None else ''
            tids = kr_of.get(u['kr'], [])
            tid = tids[0] if tids else ''
            juan, excerpt = opening_text(db, tid, u['hjuan'])
            title = titles.get(tid, '')
            meta = f"{tid}《{title}》" if tid else u['kr']
            if juan:
                meta += f" 卷 {juan}"
            extra = f"KR={k} · 共 {u['leaves']} 叶 · {tier_name}"
            if rec.get('r') is not None:
                extra += f" · r={rec['r']}"
            if rec.get('claimed') is not None:
                cp, ct = divmod(rec['claimed'], 3)
                extra += f" · 原推 {v}-{cp}-{'上中下'[ct]}"
            img_html = (
                f'<img src="{html.escape(img_rel)}" loading="lazy" alt="{html.escape(tier_name)}">'
                if img_rel
                else '<div class="miss">（缺此叶影像）</div>'
            )
            cards.append(
                f'''<article class="card">
  <header>
    <label><input type="checkbox"> <strong>{html.escape(meta)}</strong></label>
    <span class="meta">{html.escape(extra)}</span>
  </header>
  <div class="row">
    <div class="imgbox">{img_html}</div>
    <div class="txt">{html.escape(excerpt or '（库中未找到对应叶码开头）')}</div>
  </div>
</article>'''
            )
        sections.append(f'<section><h2>{html.escape(heading)}（共 {len(pool)} 卷，抽 {len(picked)} 卷）</h2>' + '\n'.join(cards) + '</section>')

    doc = f'''<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8">
<title>三家本书影抽查对照</title>
<style>
  body {{ font-family: system-ui, "Noto Serif SC", serif; margin: 16px auto; max-width: 1400px; background: #f6f3ec; color: #222; }}
  h1 {{ font-size: 20px; margin: 0 0 8px; }}
  h2 {{ font-size: 16px; margin: 24px 0 10px; border-bottom: 1px solid #ccc; padding-bottom: 4px; }}
  .tip {{ color: #666; font-size: 13px; margin-bottom: 16px; }}
  .card {{ background: #fff; border: 1px solid #ddd; border-radius: 6px; padding: 10px 12px; margin-bottom: 12px; }}
  .card header {{ display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; margin-bottom: 8px; }}
  .meta {{ font-size: 12px; color: #666; }}
  .row {{ display: grid; grid-template-columns: minmax(0, 2fr) minmax(240px, 1fr); gap: 12px; align-items: start; }}
  .imgbox img {{ width: 100%; height: auto; display: block; border: 1px solid #e5e5e5; }}
  .txt {{ font-size: 15px; line-height: 1.8; background: #faf8f3; padding: 10px; border-radius: 4px; word-break: break-all; }}
  .miss {{ padding: 24px; text-align: center; color: #a33; background: #fee; }}
</style>
</head>
<body>
<h1>三家本书影随机抽查对照</h1>
<div class="tip">每条左侧为起栏（第 1 叶）书影（古书 a 面在右），右侧为本站录文开头；核对无误可打勾。种子：{html.escape(str(a.seed))}</div>
{''.join(sections)}
</body>
</html>'''
    out_path.write_text(doc, encoding='utf-8')
    print(f'[spotcheck] 已生成：{out_path}（moved {len(groups["moved"])}、image {len(groups["image"])}、neighbors {len(groups["neighbors"])}，各抽 {a.n} 卷）')


if __name__ == '__main__':
    main()
