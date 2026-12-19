"""
书影（原书影像）：生成网站用的图片与清单。

    npm run scans:build [-- --out <目录>] [--only DZ0080,DZ0141] [--force]

输出目录默认 .scans/site（不进 git；不放 frontend/public，免得 Vite 监视、构建时整个拷进 dist。本地开发时由 vite.config.ts 的
daoScans 插件在 /mock-assets/scans/ 下提供；发布时 deploy/scans-upload.ps1 原样同步到 R2 的 scans/，路径不变）：

    scans/index.json                      总索引：哪部经有哪些版本的书影（阅读页据此决定显不显示「书影」按钮）
    scans/{版本}/{经编号}/index.json       一部经的清单：pages 页码（与正文 [页:…] 一致）→ 图片文件、宽高；
                                          vols 各卷的页序范围 [起, 止)；label 页码的读法；exact 是否每页都有锚点
    scans/{版本}/{经编号}/{文件}.webp      原图，长边不超过 2000px（原图更小的照原样复制，不放大、不重压）
    scans/{版本}/{经编号}/thumb/{文件}.webp 缩略图，长边约 300px
    scans/sjb/{经编号}/hd/{文件}.webp      高清大图（只三家本原扫描够大的页有，由 sjb_hd.py 出；本脚本只按已有的在清单里逐叶标 hd）

现有的版本：
    self  本站录入所据原书影像：项目负责人整理经文时所据的影像（docs/gaps/file/<编号>_<经名>/chapters/*/images/page-NNNN.webp），
          正文里的 [页:N] 就是 book.json 里的 pageNum。按 data/<经编号>/text.json 的经名对上整理稿目录。
          另有据公版影印本录文的（IA_BOOKS，如 OT0163《老子本义》）：Internet Archive 各册的单页影像包放在
          .scans/src/<经编号>/v<册>.zip（缺了自动下载），正文的 [页:册-页] 即该册第几张影像。
    sjb   三家本《道藏》（1988 年文物出版社、上海书店、天津古籍出版社合印，缩印涵芬楼本；Internet Archive daozang05_202201 的扫描）：
          每栏一叶，由 sjb_extract.py 裁好（.scans/tiers），sjb_plan.py / sjb_align.py 定出每卷起栏与每册扫描偏移（.scans/sjb-align.json）。
          文件名与页码是涵芬楼「卷-叶」（如 1-16）；正文的 [页:1-16a]、[页:1-16b] 都对到这一叶（阅读页去掉 a/b 再找）。
          本站经编号据数据库 texts.source 里的漢籍リポジトリ编号；只出起栏已定的卷。图片用硬链接（同盘），不另占空间。

已生成、且比原图新的文件跳过（--force 全部重做）；清单每次重写。
"""

from __future__ import annotations

import argparse
import io
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import shutil
import sqlite3
import sys
import urllib.request
import zipfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / 'data'
SELF_SRC = ROOT / 'docs' / 'gaps' / 'file'
MAX_EDGE = 2000
THUMB_EDGE = 300
EDITIONS = {'self': '本站录入所据原书影像', 'sjb': '三家本《道藏》（1988 年影印，缩印涵芬楼本）'}
SC = ROOT / '.scans'
# 据 Internet Archive 公版影印本录文、正文页码为「册-张」的经：版本名（显示在书影栏）、各册的 IA 编号、裁去白边后留下的范围（左上右下，占原图比例）
IA_BOOKS: dict[str, dict] = {
    'OT0163': {'name': '清光绪庚子（1900）袁昶渐西村舍刻本', 'items': ['02092060.cn', '02092061.cn'],
               'crop': (0.03, 0.07, 0.95, 0.945)},
}
DB = ROOT / 'backend' / 'data' / 'dao.db'
PAGE_RE = re.compile(r'\[页:([^\]]+)\]')


def volume_labels(text_dir: Path) -> list[tuple[int, list[str], bool]]:
    """各卷（按卷号）：正文里出现的页码（按出现先后）、第一个页码之前有没有字"""
    out = []
    for f in sorted(text_dir.glob('*.txt'), key=lambda f: int(f.stem)):
        s = f.read_text(encoding='utf-8')
        m = PAGE_RE.search(s)
        before = s[: m.start()] if m else s
        out.append((int(f.stem), PAGE_RE.findall(s), bool(re.search(r'[^\s\[\]:a-z0-9题注偈]', before))))
    return out


def page_labels(text_dir: Path) -> list[str]:
    """正文里出现的页码，按出现先后、去重"""
    seen: dict[str, None] = {}
    for _, labels, _ in volume_labels(text_dir):
        for x in labels:
            seen.setdefault(x, None)
    return list(seen)


def volume_ranges(text_dir: Path, index: dict[str, int], total: int) -> dict[str, list[int]]:
    """
    每卷在清单里的页序范围 [起, 止)：阅读页在两个锚点之间按字数比例估页，卷末一段要知道估到哪一页为止。
    起：本卷第一个锚点那页；但卷首到第一个锚点之间有字的，这些字在上一个锚点那页，起于上一个锚点；
    止：下一卷第一个锚点那页（末卷取清单末页之后）。
    """
    vols = [(j, [index[x] for x in labels if x in index], before) for j, labels, before in volume_labels(text_dir)]
    out: dict[str, list[int]] = {}
    last: int | None = None
    for k, (juan, idx, before) in enumerate(vols):
        nxt = next((v[0] for _, v, _ in vols[k + 1:] if v), total)
        start = idx[0] if idx and (not before or last is None) else (last if last is not None else 0)
        out[str(juan)] = [start, max(nxt, start + 1)]
        if idx:
            last = idx[-1]
    return out


def fresh(src: Path, out: Path) -> bool:
    return out.exists() and out.stat().st_mtime >= src.stat().st_mtime


def write_image(src: Path, out: Path, edge: int, quality: int, force: bool) -> tuple[int, int]:
    """长边超过 edge 的缩小并存成 WebP；不超过的 WebP 原样复制。返回输出图的宽高"""
    out.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as im:
        w, h = im.size
        if not force and fresh(src, out):
            with Image.open(out) as done:
                return done.size
        if max(w, h) <= edge and src.suffix.lower() == '.webp':
            shutil.copyfile(src, out)
            return w, h
        im = im.convert('RGB')
        if max(w, h) > edge:
            im.thumbnail((edge, edge), Image.Resampling.LANCZOS)
        im.save(out, 'WEBP', quality=quality, method=6)
        return im.size


def self_books() -> list[tuple[str, Path, list[str]]]:
    """本站录入、正文带 [页:N] 的经 → (经编号, 整理稿目录, 正文页码)"""
    dirs = [d for d in SELF_SRC.iterdir() if d.is_dir() and (d / 'book.json').exists() and any(d.glob('chapters/*/images/*'))]
    out = []
    for text_json in sorted(DATA.glob('*/text.json')):
        meta = json.loads(text_json.read_text(encoding='utf-8'))
        if '自行录入' not in meta.get('source', {}).get('digital', ''):
            continue
        labels = page_labels(text_json.parent)
        if not labels:
            continue
        hits = [d for d in dirs if d.name.split('_', 1)[-1] == meta['title']]
        if len(hits) != 1:
            print(f'  ! {meta["id"]}《{meta["title"]}》：整理稿目录{"找不到" if not hits else "不止一个"}，跳过', file=sys.stderr)
            continue
        out.append((meta['id'], hits[0], labels))
    return out


def build_self(out_root: Path, only: set[str], force: bool) -> int:
    n = 0
    for tid, book_dir, labels in self_books():
        if only and tid not in only:
            continue
        book = json.loads((book_dir / 'book.json').read_text(encoding='utf-8'))
        # pageNum → 图片；同一页的图在两章里各放一份的（金华冲碧丹经秘旨传第 11 页），取先出现的
        images: dict[str, Path] = {}
        for ch in book['chapters']:
            ch_dirs = list((book_dir / 'chapters').glob(f'{int(ch["order"]):04d}_*'))
            for p in ch.get('pages') or []:
                label = str(int(p['pageNum']))
                if label in images or not ch_dirs:
                    continue
                f = ch_dirs[0] / p['image']
                if f.exists():
                    images[label] = f
        missing = [x for x in labels if x not in images]
        if missing:
            print(f'  ! {tid}：正文页码 {", ".join(missing[:10])} 没有影像', file=sys.stderr)
        dest = out_root / 'self' / tid
        pages = []
        for label in sorted(images, key=int):
            src = images[label]
            name = f'{int(label):04d}.webp'
            w, h = write_image(src, dest / name, MAX_EDGE, 82, force)
            write_image(src, dest / 'thumb' / name, THUMB_EDGE, 70, force)
            pages.append({'n': label, 'f': name, 'w': w, 'h': h})
        index = {p['n']: i for i, p in enumerate(pages)}
        # exact：正文是否每页都有锚点（自录经多只在每章开头记页，阅读页显示「约第 N 页」）
        exact = len(labels) >= len(pages)
        manifest = {
            'edition': 'self', 'edition_name': EDITIONS['self'], 'label': '第{n}页', 'exact': exact, 'text': tid,
            'pages': pages, 'vols': volume_ranges(DATA / tid, index, len(pages)),
        }
        (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        print(f'  {tid}  {book_dir.name}  {len(pages)} 页（正文用到 {len(labels)} 页）')
        n += 1
    return n


def ia_pages(tid: str, items: list[str], crop: tuple) -> dict[str, Path]:
    """各册影像包解开到 .scans/src/<经编号>/<册>/，返回 页码「册-张」→ 图片"""
    out: dict[str, Path] = {}
    for v, item in enumerate(items, 1):
        base = SC / 'src' / tid
        pack = base / f'v{v}.zip'
        if not pack.exists():
            base.mkdir(parents=True, exist_ok=True)
            part = pack.with_suffix('.part')
            urllib.request.urlretrieve(f'https://archive.org/download/{item}/{item}_tif.zip', part)
            part.replace(pack)
        with zipfile.ZipFile(pack) as z:
            for name in z.namelist():
                m = re.search(r'_(\d+)\.tif$', name)
                if not m:
                    continue
                f = base / str(v) / f'{int(m[1]):04d}.png'
                if not f.exists():
                    f.parent.mkdir(parents=True, exist_ok=True)
                    with Image.open(io.BytesIO(z.read(name))) as im:
                        gray = im.convert('L')
                        box = tuple(round(k * s) for k, s in zip(crop, (*im.size, *im.size)))
                        gray.crop(box).save(f)
                out[f'{v}-{int(m[1])}'] = f
    return out


def build_ia(out_root: Path, only: set[str], force: bool) -> int:
    n = 0
    for tid, book in IA_BOOKS.items():
        if only and tid not in only:
            continue
        labels = page_labels(DATA / tid)
        images = ia_pages(tid, book['items'], book['crop'])
        missing = [x for x in labels if x not in images]
        if missing:
            print(f'  ! {tid}：正文页码 {", ".join(missing[:10])} 没有影像', file=sys.stderr)
        dest = out_root / 'self' / tid

        def put(label: str) -> dict:
            v, p = label.split('-')
            name = f'{v}-{int(p):04d}.webp'
            w, h = write_image(images[label], dest / name, MAX_EDGE, 82, force)
            write_image(images[label], dest / 'thumb' / name, THUMB_EDGE, 70, force)
            return {'n': label, 'f': name, 'w': w, 'h': h}

        # 只出正文有页码的（封面不出）
        with ThreadPoolExecutor(max_workers=8) as pool:
            pages = list(pool.map(put, [x for x in labels if x in images]))
        index = {p['n']: i for i, p in enumerate(pages)}
        manifest = {
            'edition': 'self', 'edition_name': book['name'], 'label': '第{v}册第{l}页', 'exact': True, 'text': tid,
            'pages': pages, 'vols': volume_ranges(DATA / tid, index, len(pages)),
        }
        (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        print(f'  {tid}  {len(pages)} 页（正文页码 {len(labels)} 处）')
        n += 1
    return n


HD_MIN_SCALE = 1.2  # 高清图宽不到普通图的这么多倍，就不算高清（原扫描小的页）


def mark_hd(dest: Path, pages: list[dict]) -> bool:
    """
    按叶标高清图（sjb_hd.py 出的 hd/）：比普通图宽出 HD_MIN_SCALE 倍以上的叶，清单该叶记 hd: true；
    不够大的高清图删掉（免得白传）。返回本经有没有一叶高清图（清单顶层记 hd）。
    """
    hd = dest / 'hd'
    anyhd = False
    for p in pages:
        p.pop('hd', None)
        f = hd / p['f']
        if not f.exists():
            continue
        with Image.open(f) as im:
            w = im.size[0]
        if w >= p['w'] * HD_MIN_SCALE:
            p['hd'] = True
            anyhd = True
        else:
            f.unlink()
    if hd.is_dir() and not any(hd.iterdir()):
        hd.rmdir()
    return anyhd


def link_or_copy(src: Path, dst: Path) -> bool:
    """硬链接（跨盘则复制）。返回 dst 是不是新放的，或换成了另一张图（起栏改过）"""
    if dst.exists():
        if os.path.samefile(src, dst) or (dst.stat().st_size == src.stat().st_size and dst.read_bytes() == src.read_bytes()):
            return False
        dst.unlink()
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(src, dst)
    except OSError:
        shutil.copyfile(src, dst)
    return True


def build_sjb(out_root: Path, only: set[str], force: bool) -> int:
    align_f = SC / 'sjb-align.json'
    if not align_f.exists():
        print('  （没有 .scans/sjb-align.json，跳过三家本）')
        return 0
    plan = json.loads((SC / 'sjb-plan.json').read_text(encoding='utf-8'))
    align = json.loads(align_f.read_text(encoding='utf-8'))
    segs = {int(v): x['segs'] for v, x in align['vols'].items()}

    missing = {int(v): set(x.get('missing', [])) for v, x in align['vols'].items()}

    # 扫描页全黑的栏（先用 feat 里的墨量筛出候选，再缩小核对平均灰度 < 60），当作缺叶不出图
    black: set[tuple[int, int, int]] = set()
    for feat_f in sorted((SC / 'feat').glob('*.json')):
        v = int(feat_f.stem)
        feat = json.loads(feat_f.read_text(encoding='utf-8'))
        for sc_s, r in feat.items():
            if not r.get('ink'):
                continue
            for t, ab in enumerate(r['ink']):
                if sum(ab) / 2 < 0.45:
                    continue
                p = SC / 'tiers' / f'{v:02d}' / f'{int(sc_s):04d}-{t}.webp'
                if p.exists():
                    with Image.open(p) as im:
                        g = im.convert('L').resize((64, 64))
                        if sum(g.tobytes()) / (64 * 64) < 60:
                            black.add((v, int(sc_s), t))

    def scan_of(v: int, slot: int) -> tuple[int | None, int, int]:
        page, tier = divmod(slot, 3)
        off = segs[v][0][1]
        for p0, o in segs[v]:
            if page >= p0:
                off = o
        return (None if page in missing[v] else page + off), page, tier

    # 漢籍リポジトリ编号 → 各叶影像（按卷序、叶序）
    leaves: dict[str, list[tuple[str, Path]]] = {}
    lost: dict[tuple[str, int], list[str]] = {}  # 起栏已定、但这几叶没有影像（扫描缺页、全黑，或页框认不出）
    for u in plan:
        rec = align['units'].get(f"{u['kr']}/{u['hjuan']}")
        if not rec or rec.get('start') is None or not u['leaves']:
            continue
        v = rec['v']
        for L in range(1, u['leaves'] + 1):
            scan, page, tier = scan_of(v, rec['start'] + L - 1)
            src = SC / 'tiers' / f'{v:02d}' / f'{scan:04d}-{tier}.webp' if scan is not None else None
            if L > u['leaves'] - rec.get('trim', 0):
                lost.setdefault((u['kr'], u['hjuan']), []).append(f"{u['hjuan']}-{L}（{v}-{page}-{'上中下'[tier]}，与下一卷起处重叠，分不清是哪一卷的）")
            elif scan is not None and (v, scan, tier) in black:
                lost.setdefault((u['kr'], u['hjuan']), []).append(f"{u['hjuan']}-{L}（{v}-{page}-{'上中下'[tier]}，扫描页全黑）")
            elif src and src.exists():
                leaves.setdefault(u['kr'], []).append((f"{u['hjuan']}-{L}", src))
            else:
                why = '扫描缺此页' if scan is None else f'扫描第 {scan} 张认不出页框'
                lost.setdefault((u['kr'], u['hjuan']), []).append(f"{u['hjuan']}-{L}（{v}-{page}-{'上中下'[tier]}，{why}）")
    db = sqlite3.connect(DB)
    kr_of: dict[str, list[str]] = {}
    for tid, source in db.execute("select id, source from texts where source like '%KR5%'"):
        m = re.search(r'KR5[a-j]\d{4}', json.loads(source).get('digital', ''))
        if m:
            kr_of.setdefault(m.group(0), []).append(tid)
    write_sjb_gaps(plan, align, segs, db, kr_of, lost)
    n = 0
    built_tids: set[str] = set()
    pool = ThreadPoolExecutor(max_workers=16)  # 缩略图：Pillow 编码时放开 GIL，线程就够
    for kr, items in leaves.items():
        for tid in kr_of.get(kr, []):
            built_tids.add(tid)
            if only and tid not in only:
                continue
            vols: dict[int, list[str]] = {}
            for juan, raw in db.execute('select juan_no, raw from volumes where text_id = ? order by juan_no', (tid,)):
                vols[juan] = PAGE_RE.findall(raw or '')
            dest = out_root / 'sjb' / tid
            def put(item: tuple[str, Path]) -> dict:
                label, src = item
                name = f'{label}.webp'
                changed = link_or_copy(src, dest / name)
                # 换了图的叶：缩略图重做，旧的高清图删掉（再跑 sjb_hd.py 补）
                write_image(src, dest / 'thumb' / name, THUMB_EDGE, 70, force or changed)
                if changed:
                    (dest / 'hd' / name).unlink(missing_ok=True)
                with Image.open(src) as im:
                    w, h = im.size
                return {'n': label, 'f': name, 'w': w, 'h': h}

            pages = list(pool.map(put, items))
            valid_files = {p['f'] for p in pages}
            for sub in (dest, dest / 'thumb', dest / 'hd'):
                if sub.exists():
                    for old_f in sub.glob('*.webp'):
                        if old_f.name not in valid_files:
                            old_f.unlink()
            index = {p['n']: i for i, p in enumerate(pages)}
            ranges = {}
            for juan, labels in vols.items():
                idx = [index[x] for x in (re.sub(r'[ab]$', '', y) for y in labels) if x in index]
                if idx:
                    ranges[str(juan)] = [min(idx), max(idx) + 1]
            used = sum(1 for labels in vols.values() for y in labels if re.sub(r'[ab]$', '', y) in index)
            total = sum(len(labels) for labels in vols.values())
            manifest = {
                'edition': 'sjb', 'edition_name': EDITIONS['sjb'], 'label': '{juan}第{l}叶', 'faces': True, 'exact': True, 'text': tid,
                'pages': pages, 'vols': ranges,
            }
            if mark_hd(dest, pages):
                manifest['hd'] = True
            (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            n += 1
            if n % 100 == 0 or only:
                print(f'  {tid}  {kr}  {len(pages)} 叶（正文叶码 {total} 处，有影像 {used} 处）', flush=True)
    # 清理不再有任何有效叶（例如全部为黑页）的旧目录，免得总索引里留着旧黑图
    sjb_dir = out_root / 'sjb'
    if sjb_dir.exists():
        for d in sjb_dir.iterdir():
            if d.is_dir() and d.name not in built_tids and (not only or d.name in only):
                shutil.rmtree(d)
    return n


SJB_GAPS = ROOT / 'docs' / 'gaps' / '27-三家本书影待对.csv'
HOW = {'anchor': '漢籍リポジトリ锚点', 'derived': '前后两头推算一致', 'forward': '只能从前面推', 'backward': '只能从后面推',
       'conflict': '前后推算不一致', 'unknown': '前后都推不到'}


def write_sjb_gaps(plan: list, align: dict, segs: dict, db: sqlite3.Connection, kr_of: dict, lost: dict) -> None:
    """起栏没定、不出书影的卷：docs/gaps/27-三家本书影待对.csv（填好的「实际起始（填）」sjb_plan.py 读作锚点）"""
    import csv

    keep: dict[tuple[str, str], dict] = {}
    if SJB_GAPS.exists():
        with SJB_GAPS.open(encoding='utf-8-sig', newline='') as fh:
            for r in csv.DictReader(fh):
                if (r.get('实际起始（填）') or '').strip() or (r.get('备注（填）') or '').strip():
                    keep[(r['KR编号'], r['涵芬楼卷'])] = r
    aligned = {int(v) for v in align['vols']}
    titles = dict(db.execute('select id, title_s from texts'))
    dz = dict(db.execute('select id, dz_no from texts'))
    rows, done = [], []
    for u in plan:
        if not u['leaves']:
            continue
        rec = align['units'].get(f"{u['kr']}/{u['hjuan']}")
        if rec is None and u['how'] != 'unknown':
            vs = {x[0] for x in (u.get('start'), u.get('fwd'), u.get('bwd')) if x}
            if not vs & aligned:
                continue  # 所在册还没对
        resolved = rec is not None and rec.get('start') is not None
        k = (u['kr'], str(u['hjuan']))
        gone = lost.get((u['kr'], u['hjuan']))
        if resolved and k not in keep and not gone:
            continue
        guess = ''
        if rec and rec.get('guess') is not None:
            p, t = divmod(rec['guess'], 3)
            guess = f"{rec['v']}-{p}-{'上中下'[t]}"
        why = HOW.get(u['how'], u['how'])
        if rec and rec.get('why'):
            why += f"；影像比对：{rec['why']}"
        if resolved and gone:
            why = f'起始已定，缺 {len(gone)} 叶影像：' + '；'.join(gone)
        for tid in kr_of.get(u['kr'], []) or ['']:
            juan, head = '', ''
            if tid:
                for j, raw in db.execute('select juan_no, raw from volumes where text_id = ? order by juan_no', (tid,)):
                    i = (raw or '').find(f"[页:{u['hjuan']}-1a]")
                    if i < 0:
                        i = (raw or '').find(f"[页:{u['hjuan']}-")
                    if i >= 0:
                        juan = j
                        lab = raw[i:raw.index(']', i) + 1]
                        txt = re.sub(r'\[[^\]]*\]|[\[\]]|\s', '', raw[i + len(lab):i + len(lab) + 200])
                        head = f'【{lab[3:-1]}】{txt[:24]}'
                        break
            old = keep.get(k, {})
            row = [tid, titles.get(tid, ''), juan, f"https://dao.litcheng.com/daozang/{tid.lower()}/{juan}" if tid else '', u['kr'], u['hjuan'],
                   u['leaves'], f"DZ{dz[tid]}" if tid and dz.get(tid) else '', head, guess, why,
                   ('缺叶' if gone else '已对上') if resolved else '', old.get('实际起始（填）', ''), old.get('备注（填）', '')]
            (rows if not resolved or gone else done).append(row)
    head = ['本站编号', '经名', '卷', '网址', 'KR编号', '涵芬楼卷', '叶数', 'DZ编号', '开头（【】为叶码）', '推算起始（册-页-栏）', '为什么没对上',
            '状态', '实际起始（填）', '备注（填）']
    with SJB_GAPS.open('w', encoding='utf-8-sig', newline='') as fh:
        csv.writer(fh).writerows([head, *rows, *done])  # 默认行尾 \r\n
    print(f'  待对清单：{len(rows)} 卷（已对上、留在表末 {len(done)}）→ {SJB_GAPS.relative_to(ROOT)}')


def write_index(out_root: Path) -> dict[str, list[str]]:
    """按已生成的各部清单重写总索引"""
    texts: dict[str, list[str]] = {}
    for f in sorted(out_root.glob('*/*/index.json')):
        texts.setdefault(f.parent.name, []).append(f.parent.parent.name)
    used = {e for eds in texts.values() for e in eds}
    index = {'editions': {k: v for k, v in EDITIONS.items() if k in used}, 'texts': texts}
    (out_root / 'index.json').write_text(json.dumps(index, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    return texts


def main() -> None:
    ap = argparse.ArgumentParser(description='生成书影图片与清单')
    ap.add_argument('--out', default=str(ROOT / '.scans' / 'site'))
    ap.add_argument('--only', default='', help='只做这几部（经编号，逗号分隔）')
    ap.add_argument('--force', action='store_true', help='已生成的图也重做')
    a = ap.parse_args()
    out_root = Path(a.out).resolve()
    out_root.mkdir(parents=True, exist_ok=True)
    only = {s.strip().upper() for s in re.split(r'[,，]', a.only) if s.strip()}
    print(f'[scans] 输出：{out_root}')
    n = build_self(out_root, only, a.force)
    n += build_ia(out_root, only, a.force)
    n += build_sjb(out_root, only, a.force)
    texts = write_index(out_root)
    pages = sum(len(json.loads(f.read_text(encoding='utf-8'))['pages']) for f in out_root.glob('*/*/index.json'))
    size = sum(f.stat().st_size for f in out_root.rglob('*.webp'))
    print(f'[scans] 本次处理 {n} 部；共 {len(texts)} 部、{pages} 页，图片合计 {size / 1048576:.1f} MB')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
    main()
