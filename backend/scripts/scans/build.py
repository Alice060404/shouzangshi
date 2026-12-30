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
    'OT0164': {'name': '清宣统元年（1909）长沙思贤讲舍刻本',
               'items': ['02092150.cn', '02092151.cn', '02092152.cn', '02092153.cn', '02092154.cn'],
               'crop': (0.03, 0.07, 0.96, 0.94)},
    'OT0165': {'name': '明刻本《老子集解》二卷附《老子考异》',
               'items': ['02092058.cn', '02092059.cn'],
               'crop': (0.03, 0.06, 0.96, 0.95)},
    'OT0166': {'name': '旧抄本《关尹子阐玄》三卷',
               'items': ['02092155.cn'],
               'crop': (0.03, 0.01, 0.95, 0.99)},
    'OT0167': {'name': '清嘉庆石研斋刻本《列子》卢重元注',
               'items': ['02092156.cn', '02092157.cn', '02092158.cn'],
               'crop': (0.04, 0.08, 0.945, 0.917)},
    'OT0168': {'name': '清康熙此藏轩刻本《药地炮庄》',
               'items': [f'0209{n}.cn' for n in range(2123, 2134)],
               'crop': (0.056, 0.047, 0.917, 0.95)},
    'OT0169': {'name': '明嘉靖浩然斋刻本《庄子通义》附《义海纂微》',
               'items': [f'0209{n}.cn' for n in range(2084, 2094)],
               'crop': (0.021, 0.08, 0.963, 0.909)},
    'OT0170': {'name': '明天启刻本《南华发覆》',
               'items': [f'0209{n}.cn' for n in range(2117, 2123)],
               'crop': (0.087, 0.084, 0.908, 0.915)},
    'OT0171': {'name': '明万历刻本《南华真经旁注》',
               'items': [f'0209{n}.cn' for n in range(2112, 2117)],
               'crop': (0.088, 0.077, 0.908, 0.922)},
    'OT0172': {'name': '明万历郑氏光裕堂刻本《庄子通》',
               'items': [f'0209{n}.cn' for n in range(2103, 2112)],
               'crop': (0.05, 0.075, 0.93, 0.932)},
    # 单册公开扫描包（页码不含册号，显式给出 页码 → 包内文件名；末页含当代刊记者用 page_crop 裁去）
    'OT0128': {'name': '清光绪十三年（1887）一清道人重刊刻本（民国修补、1995年重印）',
               'items': ['xmzwgkj_images'], 'pack': 'xmzwgkj_images.zip', 'label': '页 {n}',
               'crop': (0.0, 0.0, 1.0, 1.0),
               'map': {**{f'序{i}': f'{i+2}.jpg' for i in range(1, 7)}, **{str(i): f'{i+8}.jpg' for i in range(1, 90)}}},
    'OT0131': {'name': '清末民国宫观通行经摺装木刻本',
               'items': ['xuehufachan'], 'pack': 'xuehufachan_images.zip', 'label': '第{n}页',
               'crop': (0.0, 0.0, 1.0, 1.0),
               'map': {str(i): f'Scan {i}.png' for i in range(1, 46)}},
    'OT0132': {'name': '清末民国通行《财神经》科诵本（已裁去末页当代刊记）',
               'items': ['xuantancaishenjing'], 'pack': 'caishenjing_images.zip', 'label': '第{n}页',
               'crop': (0.0, 0.0, 1.0, 1.0),
               'page_crop': {'28': (0.389, 0.0, 1.0, 1.0)},
               'map': {str(i): f'Scan {i+1}.jpeg' for i in range(1, 29)}},
    'OT0135': {'name': '清末民国民间通行单行刻本（三经合册本之《血盆经》）',
               'items': ['xuepenjingimages'], 'pack': 'Xuepenjing_images.zip', 'label': '第{n}页',
               'crop': (0.0, 0.0, 1.0, 1.0),
               'map': {str(i): ('08jpg.jpg' if i == 7 else f'{i+1:02d}.jpg') for i in range(1, 10)}},
    'OT0136': {'name': '清末民国通行仿木刻句读本（《中华道典》）',
               'items': ['tyj_images'], 'pack': 'tyj_images.zip', 'label': '第{n}页',
               'crop': (0.0, 0.0, 1.0, 1.0),
               'map': {str(i): f'{i+2}.jpeg' for i in range(1, 17)}},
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


# 自录经中确为空白叶背、无经文可锚的页（与 page-anchors.json 同步略去，避免出现虚假「约」标）
SELF_SKIP_PAGES: dict[str, set[str]] = {
    'DZ0914A': {'10'},
    'DZ1050': {'2', '42', '64'},
}


def build_self(out_root: Path, only: set[str], force: bool) -> int:
    n = 0
    for tid, book_dir, labels in self_books():
        if only and tid not in only:
            continue
        book = json.loads((book_dir / 'book.json').read_text(encoding='utf-8'))
        # pageNum → 图片；同一页的图在两章里各放一份的（金华冲碧丹经秘旨传第 11 页），取先出现的
        skip = SELF_SKIP_PAGES.get(tid, set())
        images: dict[str, Path] = {}
        for ch in book['chapters']:
            ch_dirs = list((book_dir / 'chapters').glob(f'{int(ch["order"]):04d}_*'))
            for p in ch.get('pages') or []:
                label = str(int(p['pageNum']))
                if label in skip or label in images or not ch_dirs:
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


def ia_pages(tid: str, book: dict) -> dict[str, Path]:
    """各册影像包解开到 .scans/src/<经编号>/<册>/，返回 页码 → 图片"""
    items: list[str] = book['items']
    crop: tuple = book['crop']
    out: dict[str, Path] = {}
    if 'map' in book:
        base = SC / 'src' / tid
        pack = base / 'v1.zip'
        if not pack.exists():
            base.mkdir(parents=True, exist_ok=True)
            part = pack.with_suffix('.part')
            urllib.request.urlretrieve(f"https://archive.org/download/{items[0]}/{book['pack']}", part)
            part.replace(pack)
        page_crop: dict[str, tuple] = book.get('page_crop', {})
        with zipfile.ZipFile(pack) as z:
            for k, (label, name) in enumerate(book['map'].items(), 1):
                f = base / '1' / f'{k:04d}.png'
                if not f.exists():
                    f.parent.mkdir(parents=True, exist_ok=True)
                    with Image.open(io.BytesIO(z.read(name))) as im:
                        gray = im.convert('L')
                        c = page_crop.get(label, crop)
                        box = tuple(round(r * s) for r, s in zip(c, (*im.size, *im.size)))
                        gray.crop(box).save(f)
                out[label] = f
        return out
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
        images = ia_pages(tid, book)
        missing = [x for x in labels if x not in images]
        if missing:
            print(f'  ! {tid}：正文页码 {", ".join(missing[:10])} 没有影像', file=sys.stderr)
        dest = out_root / 'self' / tid
        valid = [x for x in labels if x in images]
        seq = {x: i for i, x in enumerate(valid, 1)}

        def put(label: str) -> dict:
            if '-' in label and 'map' not in book:
                v, p = label.split('-')
                name = f'{v}-{int(p):04d}.webp'
            else:
                name = f'{seq[label]:04d}.webp'
            w, h = write_image(images[label], dest / name, MAX_EDGE, 82, force)
            write_image(images[label], dest / 'thumb' / name, THUMB_EDGE, 70, force)
            return {'n': label, 'f': name, 'w': w, 'h': h}

        # 只出正文有页码的（封面不出）
        with ThreadPoolExecutor(max_workers=8) as pool:
            pages = list(pool.map(put, valid))
        index = {p['n']: i for i, p in enumerate(pages)}
        manifest = {
            'edition': 'self', 'edition_name': book['name'], 'label': book.get('label', '第{v}册第{l}页'),
            'exact': len(pages) == len(labels), 'text': tid,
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
        base = u.get('leaf_start', 1)
        for L in range(1, u['leaves'] + 1):
            leaf_no = base + L - 1
            scan, page, tier = scan_of(v, rec['start'] + L - 1)
            src = SC / 'tiers' / f'{v:02d}' / f'{scan:04d}-{tier}.webp' if scan is not None else None
            alt = SC / 'tiers' / f'{v:02d}' / f'p{page:04d}-{tier}.webp'
            if L > u['leaves'] - rec.get('trim', 0):
                lost.setdefault((u['kr'], u['hjuan']), []).append(f"{u['hjuan']}-{leaf_no}（{v}-{page}-{'上中下'[tier]}，与下一卷起处重叠，分不清是哪一卷的）")
            elif scan is not None and (v, scan, tier) in black:
                lost.setdefault((u['kr'], u['hjuan']), []).append(f"{u['hjuan']}-{leaf_no}（{v}-{page}-{'上中下'[tier]}，扫描页全黑）")
            elif src and src.exists():
                leaves.setdefault(u['kr'], []).append((f"{u['hjuan']}-{leaf_no}", src))
            elif scan is None and alt.exists():
                leaves.setdefault(u['kr'], []).append((f"{u['hjuan']}-{leaf_no}", alt))
            else:
                why = '扫描缺此页' if scan is None else f'扫描第 {scan} 张认不出页框'
                lost.setdefault((u['kr'], u['hjuan']), []).append(f"{u['hjuan']}-{leaf_no}（{v}-{page}-{'上中下'[tier]}，{why}）")
    db = sqlite3.connect(DB)
    kr_of: dict[str, list[str]] = {}
    for tid, source in db.execute("select id, source from texts where source like '%KR5%'"):
        m = re.search(r'KR5[a-j]\d{4}', json.loads(source).get('digital', ''))
        if m:
            kr_of.setdefault(m.group(0), []).append(tid)
    # 维基文库补全的正统道藏缺残本（source.digital 标维基文库而非 KR5），显式绑定三家本对应的 KR 编号
    for kr_id, tid in (('KR5a0061', 'DZ0061'), ('KR5b0020', 'DZ0336')):
        if tid not in kr_of.get(kr_id, []):
            kr_of.setdefault(kr_id, []).append(tid)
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
    # 无涵芬楼叶码（如源文件头标 HFL 但正文实为四库 WYG）的三家本经：按 sjb-unanchored.json 人工核定的卷起止栏出图，
    # 标 exact=False、unanchored=True（阅读页忽略正文里的他本叶码，按卷内字数比例估页），叶码用三家本印刷「页-栏」
    unanchored_f = Path(__file__).with_name('sjb-unanchored.json')
    if unanchored_f.exists():
        def parse_slot(s: str) -> tuple[int, int]:
            m = re.fullmatch(r'(\d+)-(\d+)-([上中下])', s.strip())
            if not m:
                raise SystemExit(f'{unanchored_f.name}：栏位格式错误：{s}')
            return int(m[1]), int(m[2]) * 3 + '上中下'.index(m[3])

        for tid, cfg in json.loads(unanchored_f.read_text(encoding='utf-8')).items():
            built_tids.add(tid)
            if only and tid not in only:
                continue
            v0, s_start = parse_slot(cfg['start'])
            v1, s_end = parse_slot(cfg['end'])
            if v0 != v1 or v0 != cfg['vol'] or s_end < s_start:
                raise SystemExit(f'{unanchored_f.name}：{tid} 起止栏位不在同一册或顺序有误')
            items_u: list[tuple[str, str, Path]] = []
            slot_idx: dict[int, int] = {}
            for slot in range(s_start, s_end + 1):
                scan, page, tier = scan_of(v0, slot)
                src = SC / 'tiers' / f'{v0:02d}' / f'{scan:04d}-{tier}.webp' if scan is not None else SC / 'tiers' / f'{v0:02d}' / f'p{page:04d}-{tier}.webp'
                if (scan is not None and (v0, scan, tier) in black) or not src.exists():
                    continue
                slot_idx[slot] = len(items_u)
                items_u.append((f"{page}-{'上中下'[tier]}", f'{page}-{tier}.webp', src))
            if not items_u:
                print(f'  [跳过] {tid}  无有效三家本栏图')
                continue
            dest = out_root / 'sjb' / tid

            def put_u(item: tuple[str, str, Path]) -> dict:
                label, name, src = item
                changed = link_or_copy(src, dest / name)
                write_image(src, dest / 'thumb' / name, THUMB_EDGE, 70, force or changed)
                if changed:
                    (dest / 'hd' / name).unlink(missing_ok=True)
                with Image.open(src) as im:
                    w, h = im.size
                return {'n': label, 'f': name, 'w': w, 'h': h}

            pages = list(pool.map(put_u, items_u))
            valid_files = {p['f'] for p in pages}
            for sub in (dest, dest / 'thumb', dest / 'hd'):
                if sub.exists():
                    for old_f in sub.glob('*.webp'):
                        if old_f.name not in valid_files:
                            old_f.unlink()
            ranges = {}
            for juan_s, (a_s, b_s) in cfg['vols'].items():
                va, sa = parse_slot(a_s)
                vb, sb = parse_slot(b_s)
                if va != v0 or vb != v0 or sb < sa:
                    raise SystemExit(f'{unanchored_f.name}：{tid} 卷 {juan_s} 栏位有误：{a_s}..{b_s}')
                idx = [slot_idx[s] for s in range(sa, sb + 1) if s in slot_idx]
                if idx:
                    ranges[str(juan_s)] = [min(idx), max(idx) + 1]
            is_anchored = bool(cfg.get('anchored'))
            if is_anchored:
                total_anc = 0
                matched_anc = 0
                ranges_a: dict[str, list[int]] = {}
                page_idx = {p['n']: i for i, p in enumerate(pages)}
                for juan, raw in db.execute('select juan_no, raw from volumes where text_id = ? order by juan_no', (tid,)):
                    lbs = PAGE_RE.findall(raw or '')
                    total_anc += len(lbs)
                    hits = [page_idx[re.sub(r'[ab]$', '', x)] for x in lbs if re.sub(r'[ab]$', '', x) in page_idx]
                    matched_anc += len(hits)
                    if hits:
                        ranges_a[str(juan)] = [min(hits), max(hits) + 1]
                exact = total_anc > 0 and matched_anc == total_anc
                manifest = {
                    'edition': 'sjb', 'edition_name': EDITIONS['sjb'], 'label': f'第{v0}册{{v}}页{{l}}栏',
                    'faces': True, 'exact': exact, 'text': tid,
                    'pages': pages, 'vols': ranges_a,
                }
            else:
                manifest = {
                    'edition': 'sjb', 'edition_name': EDITIONS['sjb'], 'label': f'第{v0}册{{v}}页{{l}}栏',
                    'faces': True, 'exact': False, 'unanchored': True, 'text': tid,
                    'pages': pages, 'vols': ranges,
                }
            if mark_hd(dest, pages):
                manifest['hd'] = True
            (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            n += 1
            if is_anchored:
                print(f'  {tid}  {cfg.get("kr", "")}  {len(pages)} 栏（三家本锚点 {matched_anc}/{total_anc}，exact={exact}，{len(ranges_a)} 卷）', flush=True)
            else:
                print(f'  {tid}  {cfg.get("kr", "")}  {len(pages)} 栏（无涵芬楼叶码，exact=false，{len(ranges)} 卷）', flush=True)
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
    pages = 0
    for f in sorted(out_root.glob('*/*/index.json')):
        texts.setdefault(f.parent.name, []).append(f.parent.parent.name)
        pages += len(json.loads(f.read_text(encoding='utf-8'))['pages'])
    used = {e for eds in texts.values() for e in eds}
    # pages：全部书影的影像总数（关于页统计「计 … 幅」用；一部经配了两个版本的两边都算）
    index = {'editions': {k: v for k, v in EDITIONS.items() if k in used}, 'texts': texts, 'pages': pages}
    (out_root / 'index.json').write_text(json.dumps(index, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    return texts


def build_ndl(out_root: Path, only: set[str], force: bool) -> int:
    """日本国立国会图书馆（NDL）IIIF 双页扫本（如 ZW0275《白云观志》）：按核定卷起止帧拆成单页、去黑边、出 exact:false 清单"""
    cfg_f = Path(__file__).with_name('ndl-books.json')
    if not cfg_f.exists():
        return 0
    n = 0
    for tid, cfg in json.loads(cfg_f.read_text(encoding='utf-8')).items():
        if only and tid not in only:
            continue
        raw_dir = SC / 'src' / tid / 'raw'
        raw_dir.mkdir(parents=True, exist_ok=True)
        # 收集所有需要的 (帧号, 左/右半)，按阅读顺序（右先左后）去重
        seq: list[tuple[int, str]] = []
        seen: set[tuple[int, str]] = set()
        vol_spans: dict[str, list[tuple[int, str]]] = {}
        for juan_s, spec in cfg['vols'].items():
            # spec: ["5L", "6R", "6L"] 或 {"from": "38L", "to": "52L", "skip": ["82L"]}
            items: list[tuple[int, str]] = []
            if isinstance(spec, list):
                items = [(int(s[:-1]), s[-1]) for s in spec]
            else:
                fa, sa = int(spec['from'][:-1]), spec['from'][-1]
                fb, sb = int(spec['to'][:-1]), spec['to'][-1]
                skip = set(spec.get('skip', []))
                for fr in range(fa, fb + 1):
                    for side in ('R', 'L'):
                        if fr == fa and sa == 'L' and side == 'R':
                            continue
                        if fr == fb and sb == 'R' and side == 'L':
                            continue
                        if f'{fr}{side}' in skip:
                            continue
                        items.append((fr, side))
            vol_spans[juan_s] = items
            for it in items:
                if it not in seen:
                    seen.add(it)
                    seq.append(it)
        # 补下载缺失帧
        for fr in sorted({f for f, _ in seq}):
            p = raw_dir / f'R{fr:07d}.jpg'
            if not p.exists():
                url = f"https://dl.ndl.go.jp/api/iiif/{cfg['pid']}/R{fr:07d}/full/2600,/0/default.jpg"
                part = p.with_suffix('.part')
                urllib.request.urlretrieve(url, part)
                part.replace(p)
        # 裁去扫描黑边、按中缝分左右半页（缓存到 .scans/src/<tid>/pages/）
        page_dir = SC / 'src' / tid / 'pages'
        page_dir.mkdir(parents=True, exist_ok=True)
        dest = out_root / 'self' / tid
        pos_of: dict[tuple[int, str], int] = {it: i for i, it in enumerate(seq)}
        # 每帧只读一次
        by_frame: dict[int, list[str]] = {}
        for fr, side in seq:
            by_frame.setdefault(fr, []).append(side)
        for fr, sides in sorted(by_frame.items()):
            needed = [s for s in sides if force or not (page_dir / f'{fr:04d}-{s}.png').exists()]
            if not needed:
                continue
            with Image.open(raw_dir / f'R{fr:07d}.jpg') as im:
                gray = im.convert('L')
                w, h = gray.size
                px = gray.load()
                # 按抽样像素定位纸张亮区（灰度 > 135）
                xs = [x for x in range(0, w, 4) if sum(1 for y in range(0, h, 8) if px[x, y] > 135) > (h // 8) * 0.5]
                ys = [y for y in range(0, h, 4) if sum(1 for x in range(0, w, 8) if px[x, y] > 135) > (w // 8) * 0.5]
                x0 = xs[0] if xs else 0
                x1 = xs[-1] if xs else w
                y0 = ys[0] if ys else 0
                y1 = ys[-1] if ys else h
                # 书脊中缝：中段 [0.47, 0.53] 内垂直平均亮度最低的列
                mid_x = min(range(int(w * 0.47), int(w * 0.53), 2),
                            key=lambda x: sum(px[x, y] for y in range(y0, y1, 8)))
                for side in needed:
                    box = (x0, y0, mid_x, y1) if side == 'L' else (mid_x, y0, x1, y1)
                    gray.crop(box).save(page_dir / f'{fr:04d}-{side}.png')

        def put(idx_item: tuple[int, tuple[int, str]]) -> dict:
            i, (fr, side) = idx_item
            name = f'{i + 1:04d}.webp'
            src = page_dir / f'{fr:04d}-{side}.png'
            w, h = write_image(src, dest / name, MAX_EDGE, 82, force)
            write_image(src, dest / 'thumb' / name, THUMB_EDGE, 70, force)
            return {'n': str(i + 1), 'f': name, 'w': w, 'h': h}

        with ThreadPoolExecutor(max_workers=8) as pool:
            pages = list(pool.map(put, enumerate(seq)))
        vols = {j: [pos_of[items[0]], pos_of[items[-1]] + 1] for j, items in vol_spans.items() if items}
        db = sqlite3.connect(DB)
        try:
            page_idx = {p['n']: i for i, p in enumerate(pages)}
            matched = 0
            total = 0
            exact_vols: dict[str, list[int]] = {}
            for juan, raw in db.execute('SELECT juan_no, raw FROM volumes WHERE text_id=? ORDER BY juan_no', (tid,)):
                lbs = PAGE_RE.findall(raw or '')
                total += len(lbs)
                idxs = [page_idx[x] for x in lbs if x in page_idx]
                matched += len(idxs)
                if idxs:
                    exact_vols[str(juan)] = [min(idxs), max(idxs) + 1]
        finally:
            db.close()
        for j_s, r in exact_vols.items():
            vols[j_s] = r
        is_exact = total > 0 and matched == total
        manifest = {
            'edition': 'self', 'edition_name': cfg['name'], 'label': '第{n}页',
            'exact': is_exact, 'text': tid,
            'pages': pages, 'vols': vols,
        }
        if total == 0:
            manifest['unanchored'] = True
        (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        print(f'  {tid}  {len(pages)} 页（NDL IIIF pid/{cfg["pid"]}，正文锚点 {matched}/{total}，exact={is_exact}，{len(vols)} 卷）')
        n += 1
    return n


def build_naj(out_root: Path, only: set[str], force: bool, cfg_name: str = 'naj-books.json', tag: str = 'NAJ IIIF') -> int:
    """日本国立公文書館（NAJ）或京都大学 RMDA IIIF 公版彩图跨页扫本：
    源图存于 .scans/src/<src_dir>/（单册 p_0001.jpg 或多册 v1_0001.jpg），
    按配置跳过封面/空白叶，faces=True 与 DB [页:...] 锚点 1:1 精确对齐。"""
    cfg_f = Path(__file__).with_name(cfg_name)
    if not cfg_f.exists():
        return 0
    books = json.loads(cfg_f.read_text(encoding='utf-8'))
    targets = [(tid, cfg) for tid, cfg in books.items() if not only or tid in only]
    if not targets:
        return 0
    db = sqlite3.connect(DB)
    n = 0
    try:
        for tid, cfg in targets:
            src_dir = SC / 'src' / cfg['src_dir']
            dest = out_root / 'self' / tid
            thumb_dir = dest / 'thumb'
            dest.mkdir(parents=True, exist_ok=True)
            thumb_dir.mkdir(parents=True, exist_ok=True)
            items: list[tuple[str, str, Path]] = []  # (label, out_name, src_path)
            if 'parts' in cfg:
                for part in cfg['parts']:
                    pv = int(part['vol'])
                    p0, p1 = part['range']
                    skip = set(part.get('skip_pages', ()))
                    for pno in range(p0, p1 + 1):
                        if pno in skip:
                            continue
                        sp = src_dir / f'v{pv}_{pno:04d}.jpg'
                        if not sp.exists():
                            raise FileNotFoundError(f'{tid} 缺少 NAJ 源图：{sp}')
                        items.append((f'{pv}-{pno}', f'v{pv:02d}_{pno:04d}.webp', sp))
            else:
                p0, p1 = cfg['range']
                skip = set(cfg.get('skip_pages', ()))
                for pno in range(p0, p1 + 1):
                    if pno in skip:
                        continue
                    sp = src_dir / f'p_{pno:04d}.jpg'
                    if not sp.exists():
                        raise FileNotFoundError(f'{tid} 缺少 NAJ 源图：{sp}')
                    items.append((str(pno), f'{pno:04d}.webp', sp))

            def put_n(item: tuple[str, str, Path]) -> dict:
                label, name, sp = item
                w, h = write_image(sp, dest / name, MAX_EDGE, 78, force)
                write_image(sp, thumb_dir / name, THUMB_EDGE, 68, force)
                return {'n': label, 'f': name, 'w': w, 'h': h}

            with ThreadPoolExecutor(max_workers=8) as pool:
                pages = list(pool.map(put_n, items))
            valid_files = {p['f'] for p in pages}
            for sub in (dest, thumb_dir):
                for old_f in sub.glob('*.webp'):
                    if old_f.name not in valid_files:
                        old_f.unlink()
            index = {p['n']: i for i, p in enumerate(pages)}
            is_faces = bool(cfg.get('faces', True))
            is_unanchored = bool(cfg.get('unanchored', False))
            total_anc = 0
            matched_anc = 0
            vols: dict[str, list[int]] = {}
            missing_anc: list[str] = []
            if is_unanchored:
                vols = {str(k): list(v) for k, v in cfg.get('vol_pages', {}).items()}
                exact = False
            else:
                for juan, raw in db.execute('SELECT juan_no, raw FROM volumes WHERE text_id=? ORDER BY juan_no', (tid,)):
                    lbs = PAGE_RE.findall(raw or '')
                    total_anc += len(lbs)
                    hits = []
                    for lb in lbs:
                        k = re.sub(r'[ab]$', '', lb) if is_faces else lb
                        if k in index:
                            hits.append(index[k])
                        else:
                            missing_anc.append(f'{juan}:{lb}')
                    matched_anc += len(hits)
                    if hits:
                        vols[str(juan)] = [min(hits), max(hits) + 1]
                if missing_anc:
                    print(f'  ! {tid} 未命中锚点 {len(missing_anc)}：{missing_anc[:10]}', file=sys.stderr)
                exact = total_anc > 0 and matched_anc == total_anc
            manifest = {
                'edition': 'self',
                'edition_name': cfg['name'],
                'label': cfg.get('label', '第{v}册第{l}叶' if 'parts' in cfg else '第{n}叶'),
                'exact': exact,
                'text': tid,
                'pages': pages,
                'vols': vols,
            }
            if is_unanchored:
                manifest['unanchored'] = True
            if is_faces:
                manifest['faces'] = True
            (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            print(f'  {tid}  {len(pages)} 跨页（{tag}，faces={is_faces}，DB 锚点 {matched_anc}/{total_anc}，exact={exact}，unanchored={is_unanchored}，{len(vols)} 卷）', flush=True)
            n += 1
    finally:
        db.close()
    return n


def build_wyg(out_root: Path, only: set[str], force: bool) -> int:
    """清乾隆《文渊阁四库全书》（浙江大学图书馆 060*.cn _tif.zip）：单面一图，与 Kanripo 的 WYG [页:卷-叶a/b] 1:1 精确对齐"""
    cfg_f = Path(__file__).with_name('wyg-books.json')
    if not cfg_f.exists():
        return 0
    db = sqlite3.connect(DB)
    n = 0
    for tid, cfg in json.loads(cfg_f.read_text(encoding='utf-8')).items():
        if only and tid not in only:
            continue
        base = SC / 'src' / tid
        page_dir = base / 'pages'
        page_dir.mkdir(parents=True, exist_ok=True)
        entries: list[tuple[str, str, Path]] = []  # (label, fname, png_path)
        for v, zspec in enumerate(cfg['zips'], 1):
            pack = base / f'v{v}.zip'
            if not pack.exists():
                base.mkdir(parents=True, exist_ok=True)
                part = pack.with_suffix('.part')
                it = zspec['item']
                urllib.request.urlretrieve(f'https://archive.org/download/{it}/{it}_tif.zip', part)
                part.replace(pack)
            skip = set(zspec.get('skip', []))
            omit = set(zspec.get('omit_faces', []))
            expected_labels = [
                f'{j}-{leaf}{face}'
                for j, cnt in zspec['juans']
                for leaf in range(1, cnt + 1)
                for face in ('a', 'b')
                if f'{j}-{leaf}{face}' not in omit
            ]
            with zipfile.ZipFile(pack) as z:
                tifs = [nm for idx, nm in enumerate(sorted(x for x in z.namelist() if x.lower().endswith('.tif')), 1) if idx not in skip]
                if len(tifs) != len(expected_labels):
                    raise SystemExit(f'{tid} v{v}: 张数 {len(tifs)} 与 2×叶数 {len(expected_labels)} 不符')
                for label, nm in zip(expected_labels, tifs):
                    fn = f'{label}.webp'
                    png = page_dir / f'{label}.png'
                    if force or not png.exists():
                        with Image.open(io.BytesIO(z.read(nm))) as im:
                            im.convert('L').save(png)
                    entries.append((label, fn, png))
        dest = out_root / 'self' / tid

        def put_w(item: tuple[str, str, Path]) -> dict:
            label, fn, src = item
            w, h = write_image(src, dest / fn, MAX_EDGE, 82, force)
            write_image(src, dest / 'thumb' / fn, THUMB_EDGE, 70, force)
            return {'n': label, 'f': fn, 'w': w, 'h': h}

        with ThreadPoolExecutor(max_workers=8) as pool:
            pages = list(pool.map(put_w, entries))
        index = {p['n']: i for i, p in enumerate(pages)}
        db_vols = db.execute('SELECT juan_no, raw FROM volumes WHERE text_id=? ORDER BY juan_no', (tid,)).fetchall()
        ranges: dict[str, list[int]] = {}
        matched = 0
        total = 0
        for juan, raw in db_vols:
            lbs = PAGE_RE.findall(raw or '')
            total += len(lbs)
            idxs = [index[x] for x in lbs if x in index]
            matched += len(idxs)
            if idxs:
                ranges[str(juan)] = [min(idxs), max(idxs) + 1]
        # 卷 0（提要）在四库里通常并入卷 1 前页，按 DB 实际卷范围即可
        manifest = {
            'edition': 'self', 'edition_name': cfg['name'], 'label': '{juan}第{l}面',
            'exact': matched == total and total > 0, 'text': tid,
            'pages': pages, 'vols': ranges,
        }
        (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        print(f'  {tid}  {len(pages)} 面（正文叶码 {total} 处，命中 {matched} 处，exact={manifest["exact"]}）', flush=True)
        n += 1
    db.close()
    return n


DJY_DEFAULT_NAME = '清光绪三十二年成都二仙庵《重刊道藏辑要》本'
DJY_DEFAULT_CROP = (0.05, 0.06, 0.95, 0.95)


def build_djy(out_root: Path, only: set[str], force: bool) -> int:
    """《重刊道藏辑要》（Archive.org chongkedaozangjiyao 28 集 PDF）：一页一折叶（右 a 左 b，faces=True），按 djy-books.json 核定起止页（0-based 闭区间）出图"""
    cfg_f = Path(__file__).with_name('djy-books.json')
    if not cfg_f.exists():
        return 0
    books = json.loads(cfg_f.read_text(encoding='utf-8'))
    targets = [(tid, cfg) for tid, cfg in books.items() if not only or tid in only]
    if not targets:
        return 0
    import pymupdf

    pdf_dir = SC / 'djy' / 'pdf'
    open_docs: dict[str, pymupdf.Document] = {}
    db = sqlite3.connect(DB)
    n = 0
    try:
        for tid, cfg in targets:
            pdf_name = cfg['pdf']
            pdf_path = pdf_dir / pdf_name
            if not pdf_path.exists():
                print(f'  [跳过] {tid}  缺少 PDF：{pdf_name}', file=sys.stderr)
                continue
            doc = open_docs.get(pdf_name)
            if doc is None:
                doc = pymupdf.open(pdf_path)
                open_docs[pdf_name] = doc
            crop = tuple(cfg.get('crop', DJY_DEFAULT_CROP))
            skip_pages = {int(x) for x in cfg.get('skip_pages', [])}
            seq: list[int] = []
            seen: set[int] = set()
            vol_spans: dict[str, tuple[int, int]] = {}
            for juan_s, (p0, p1) in cfg['vols'].items():
                if not (0 <= p0 <= p1 < len(doc)):
                    raise SystemExit(f'djy-books.json：{tid} 卷 {juan_s} 页码越界 {p0}..{p1}（共 {len(doc)} 页）')
                vol_spans[str(juan_s)] = (p0, p1)
                for p in range(p0, p1 + 1):
                    if p not in seen and p not in skip_pages:
                        seen.add(p)
                        seq.append(p)
            # 可选：leaf_labels（PDF 0-based 页号 → "卷-叶"）或 label_runs（[[卷, 起叶, p0, p1], ...]）用于与 dao.db 的 [页:卷-叶a/b] 精确对齐
            leaf_map: dict[int, str] = {}
            if 'leaf_labels' in cfg:
                leaf_map = {int(k): str(v) for k, v in cfg['leaf_labels'].items()}
            elif 'label_runs' in cfg:
                for v_no, start_l, rp0, rp1 in cfg['label_runs']:
                    for off, rp in enumerate(range(rp0, rp1 + 1)):
                        leaf_map[rp] = f'{v_no}-{start_l + off}'
            dest = out_root / 'self' / tid
            thumb_dir = dest / 'thumb'
            dest.mkdir(parents=True, exist_ok=True)
            thumb_dir.mkdir(parents=True, exist_ok=True)

            # 仅对缺失或 --force 的页从 PDF 提取内嵌 1-bit 无损原图；纯空白分隔页（无内嵌图且灰度全白）跳过
            raw_jobs: list[tuple[int, str, bytes | None]] = []
            skipped_blank: list[int] = []
            for p in seq:
                fn = f'{p + 1:04d}.webp'
                need = force or not (dest / fn).exists() or not (thumb_dir / fn).exists()
                raw_bytes: bytes | None = None
                if need:
                    imgs = doc[p].get_images(full=True)
                    if not imgs:
                        pix = doc[p].get_pixmap(matrix=pymupdf.Matrix(0.05, 0.05), colorspace=pymupdf.csGRAY)
                        if not any(b < 200 for b in pix.samples):
                            skipped_blank.append(p)
                            continue
                        raise SystemExit(f'djy-books.json：{tid} ({pdf_name}) 第 {p} 页无内嵌图像且非空白')
                    raw_bytes = doc.extract_image(imgs[0][0])['image']
                raw_jobs.append((p, fn, raw_bytes))
            if skipped_blank:
                print(f'  （{tid} 跳过 {len(skipped_blank)} 张空白页：{skipped_blank}）', flush=True)

            def put_d(job: tuple[int, str, bytes | None]) -> dict:
                p, fn, raw_bytes = job
                out_p = dest / fn
                th_p = thumb_dir / fn
                label = leaf_map.get(p, str(p + 1))
                if raw_bytes is None:
                    with Image.open(out_p) as im:
                        w, h = im.size
                    return {'n': label, 'f': fn, 'w': w, 'h': h}
                with Image.open(io.BytesIO(raw_bytes)) as im:
                    gray = im.convert('L')
                    box = tuple(round(r * s) for r, s in zip(crop, (*gray.size, *gray.size)))
                    cropped = gray.crop(box)
                    w, h = cropped.size
                    if max(w, h) > MAX_EDGE:
                        k = MAX_EDGE / max(w, h)
                        full = cropped.resize((round(w * k), round(h * k)), Image.Resampling.LANCZOS)
                    else:
                        full = cropped
                    full.save(out_p, 'WEBP', quality=82, method=4)
                    fw, fh = full.size
                    tk = THUMB_EDGE / max(w, h)
                    cropped.resize((max(1, round(w * tk)), max(1, round(h * tk))), Image.Resampling.LANCZOS).save(
                        th_p, 'WEBP', quality=70, method=4
                    )
                return {'n': label, 'f': fn, 'w': fw, 'h': fh}

            with ThreadPoolExecutor(max_workers=8) as pool:
                pages = list(pool.map(put_d, raw_jobs))
            pos_of = {p: i for i, (p, _, _) in enumerate(raw_jobs)}
            vols = {}
            for j, (p0, p1) in vol_spans.items():
                idxs = [pos_of[p] for p in range(p0, p1 + 1) if p in pos_of]
                if idxs:
                    vols[j] = [min(idxs), max(idxs) + 1]
            valid_files = {p['f'] for p in pages}
            for sub in (dest, thumb_dir):
                for old_f in sub.glob('*.webp'):
                    if old_f.name not in valid_files:
                        old_f.unlink()
            if leaf_map:
                page_idx = {p['n']: i for i, p in enumerate(pages)}
                matched = 0
                total = 0
                exact_vols: dict[str, list[int]] = {}
                for juan, raw in db.execute('SELECT juan_no, raw FROM volumes WHERE text_id=? ORDER BY juan_no', (tid,)):
                    lbs = PAGE_RE.findall(raw or '')
                    total += len(lbs)
                    hits = [page_idx[re.sub(r'[ab]$', '', x)] for x in lbs if re.sub(r'[ab]$', '', x) in page_idx]
                    matched += len(hits)
                    if hits:
                        exact_vols[str(juan)] = [min(hits), max(hits) + 1]
                # 优先用锚点命中的卷范围，避免无锚点/空白页偏移
                for j_s, r in exact_vols.items():
                    vols[j_s] = r
                is_exact = total > 0 and (matched == total or (cfg.get('allow_missing_leaves') and matched >= total * 0.90))
                manifest = {
                    'edition': 'self',
                    'edition_name': cfg.get('name', DJY_DEFAULT_NAME),
                    'label': cfg.get('label', '{juan}第{l}叶'),
                    'faces': True,
                    'exact': is_exact,
                    'text': tid,
                    'pages': pages,
                    'vols': vols,
                }
                if total == 0:
                    manifest['unanchored'] = True
                (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
                print(f'  {tid}  {len(pages)} 叶（{pdf_name}，正文锚点 {matched}/{total}，exact={is_exact}，{len(vols)} 卷）', flush=True)
            else:
                manifest = {
                    'edition': 'self',
                    'edition_name': cfg.get('name', DJY_DEFAULT_NAME),
                    'label': cfg.get('label', f"{cfg['lodge']}集第{{n}}叶"),
                    'faces': True,
                    'exact': False,
                    'unanchored': True,
                    'text': tid,
                    'pages': pages,
                    'vols': vols,
                }
                (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
                print(f'  {tid}  {len(pages)} 叶（{pdf_name}，exact=false，{len(vols)} 卷）', flush=True)
            n += 1
    finally:
        db.close()
        for doc in open_docs.values():
            doc.close()
    return n


def build_idp(out_root: Path, only: set[str], force: bool) -> int:
    """国际敦煌项目（IDP data.idp.bl.uk IIIF 3.0）：按 idp-books.json 的 GUID 拉取敦煌写本彩图（默认只取正面 Recto 分幅，跳过 Stitched 拼接长条）"""
    cfg_f = Path(__file__).with_name('idp-books.json')
    if not cfg_f.exists():
        return 0
    books = json.loads(cfg_f.read_text(encoding='utf-8'))
    targets = [(tid, cfg) for tid, cfg in books.items() if not only or tid in only]
    if not targets:
        return 0
    import time

    ua = {'User-Agent': 'Mozilla/5.0 (compatible; shouzangshi-archive/1.0)'}

    def fetch_bytes(url: str, retries: int = 3) -> bytes:
        for attempt in range(retries):
            try:
                req = urllib.request.Request(url, headers=ua)
                with urllib.request.urlopen(req, timeout=30) as r:
                    return r.read()
            except Exception:
                if attempt + 1 >= retries:
                    raise
                time.sleep(1.5 * (attempt + 1))
        raise RuntimeError(f'fetch failed: {url}')

    db = sqlite3.connect(DB)
    n = 0
    try:
        for tid, cfg in targets:
            base = SC / 'src' / tid
            raw_dir = base / 'raw'
            raw_dir.mkdir(parents=True, exist_ok=True)
            mf_path = base / 'manifest.json'
            if not mf_path.exists():
                mf_url = f'https://data.idp.bl.uk/iiif/3/manifest/{cfg["guid"]}'
                mf_path.write_bytes(fetch_bytes(mf_url))
            manifests = [json.loads(mf_path.read_text(encoding='utf-8'))]
            for ei, eguid in enumerate(cfg.get('extra_guids', []), 1):
                ep = base / f'manifest_{ei}.json'
                if not ep.exists():
                    ep.write_bytes(fetch_bytes(f'https://data.idp.bl.uk/iiif/3/manifest/{eguid}'))
                manifests.append(json.loads(ep.read_text(encoding='utf-8')))
            want_side = str(cfg.get('side', 'recto')).lower()
            canvases: list[tuple[int, str, str]] = []
            for manifest_src in manifests:
                for idx, it in enumerate(manifest_src.get('items', [])):
                    grp = ''
                    for md in it.get('metadata', []):
                        if 'Group' in str(md.get('label', '')):
                            vals = md.get('value', {}).get('en', [])
                            if vals:
                                grp = str(vals[0])
                    gl = grp.lower()
                    if 'stitched' in gl:
                        continue
                    if want_side and want_side != 'all':
                        if want_side not in gl:
                            continue
                    body = it['items'][0]['items'][0]['body']
                    svc = body.get('service') or []
                    img_url = f"{svc[0]['id'].rstrip('/')}/full/max/0/default.jpg" if svc else body['id']
                    canvases.append((idx, img_url, grp))
            if cfg.get('group1_first'):
                # 法藏 Pelliot chinois 清单中 "1 - ... - Recto"（带色卡的首幅）被排在 "0 - ... - RECTO" 之后
                g1 = [c for c in canvases if c[2].startswith('1 -')]
                g0 = [c for c in canvases if not c[2].startswith('1 -')]
                if g1 and g0:
                    canvases = g1 + g0
            if not canvases:
                print(f'  ! {tid}  IDP manifest {cfg["guid"]} 无匹配 {want_side} 分幅，跳过', file=sys.stderr)
                continue
            dest = out_root / 'self' / tid
            dest.mkdir(parents=True, exist_ok=True)
            # 先按清单原序缓存到 raw/（避免重排触发重复下载），再按可选 order（1-based）重排输出
            raw_files: list[Path] = []
            for k, (_, img_url, _) in enumerate(canvases, 1):
                src_f = raw_dir / f'{k:04d}.jpg'
                if not src_f.exists() or src_f.stat().st_size == 0:
                    src_f.write_bytes(fetch_bytes(img_url))
                    time.sleep(0.1)
                raw_files.append(src_f)
            if 'order' in cfg:
                ordered = [raw_files[int(idx) - 1] for idx in cfg['order']]
                force_out = True
            else:
                ordered = raw_files
                force_out = force
            pages = []
            for k, src_f in enumerate(ordered, 1):
                name = f'{k:04d}.webp'
                w, h = write_image(src_f, dest / name, MAX_EDGE, 82, force_out)
                write_image(src_f, dest / 'thumb' / name, THUMB_EDGE, 70, force_out)
                pages.append({'n': str(k), 'f': name, 'w': w, 'h': h})
            valid_files = {p['f'] for p in pages}
            for sub in (dest, dest / 'thumb'):
                if sub.exists():
                    for old_f in sub.glob('*.webp'):
                        if old_f.name not in valid_files:
                            old_f.unlink()
            page_idx = {p['n']: i for i, p in enumerate(pages)}
            db_vols = db.execute('SELECT juan_no, raw FROM volumes WHERE text_id=? ORDER BY juan_no', (tid,)).fetchall()
            matched = 0
            total = 0
            vols: dict[str, list[int]] = {}
            for juan, raw in db_vols:
                lbs = PAGE_RE.findall(raw or '')
                total += len(lbs)
                idxs = [page_idx[x] for x in lbs if x in page_idx]
                matched += len(idxs)
                if idxs:
                    vols[str(juan)] = [min(idxs), max(idxs) + 1]
            if not vols and len(db_vols) == 1:
                vols[str(db_vols[0][0])] = [0, len(pages)]
            elif not vols and db_vols:
                for juan, _ in db_vols:
                    vols[str(juan)] = [0, len(pages)]
            is_exact = total > 0 and matched == total
            manifest = {
                'edition': 'self',
                'edition_name': cfg['name'],
                'label': cfg.get('label', '第{n}幅'),
                'exact': is_exact,
                'text': tid,
                'pages': pages,
                'vols': vols,
            }
            if total == 0:
                manifest['unanchored'] = True
            (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            print(f'  {tid}  {len(pages)} 幅（IDP {cfg["pressmark"]}，正文锚点 {matched}/{total}，exact={is_exact}，{len(vols)} 卷）', flush=True)
            n += 1
    finally:
        db.close()
    return n


def build_commons(out_root: Path, only: set[str], force: bool) -> int:
    """Wikimedia Commons 公开扫描本（PDF / DjVu）：按正文 [页:N] 逐页渲染为 WebP 与缩略图，出 exact:true 清单"""
    import hashlib
    import subprocess

    COMMONS_BOOKS: dict[str, dict] = {
        'OT0099': {
            'name': '民国十四年无锡黄氏藏版（Wikimedia Commons 公版扫描本）',
            'file': 'OT0099_10-15老子玄玄解.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/e/e0/10-15%E8%80%81%E5%AD%90%E7%8E%84%E7%8E%84%E8%A7%A3.pdf',
            'sha1': '87cd59d2fd16488478e9decdffe4cf7c50566c64',
        },
        'OT0089': {
            'name': '清道光刊本、民国十六年聚珍板重印（Wikimedia Commons 公版扫描本）',
            'file': 'OT0089_06-04玄妙觀志.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/c/c1/06-04%E7%8E%84%E5%A6%99%E8%A7%80%E5%BF%97.pdf',
            'sha1': '41c0a068a08ed9390d5b56eba5ad1ce40ef1a45c',
        },
        'ZW0236': {
            'name': '民国二十五年排印本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0236_CADAL06030040_長春觀志：四卷.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/d/d0/CADAL06030040_%E9%95%B7%E6%98%A5%E8%A7%80%E5%BF%97%EF%BC%9A%E5%9B%9B%E5%8D%B7.djvu',
            'sha1': 'de60d518b7f49d6e6cf3e99b7e8728ed8207546c',
        },
        # 2026-12-22 核验接入：38-书影暂缺经命中 3 部（KR5D0038 同版精确对齐；KR5C0077/KR5C0076 同书异版）+ 本地已核 3 部同版
        'KR5D0038': {
            'name': '文渊阁四库全书（Wikimedia Commons 公版扫描本）',
            'file': 'KR5D0038_17-07亢倉子注.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/c/ce/17-07%E4%BA%A2%E5%80%89%E5%AD%90%E6%B3%A8.pdf',
            'sha1': '37c6ec9d466395f270049a9f5d63f15e617e9215',
            'source': 'db',
            'label': '{juan}第{l}叶',
            # p2..p81 对应 1-1a..1-40b（80 面），p82..p83 对应 2-1a..2-1b（後跋 2 面），p1 为题签页跳过
            'page_map': {
                **{2 * k: f'1-{k}a' for k in range(1, 41)},
                **{2 * k + 1: f'1-{k}b' for k in range(1, 41)},
                82: '2-1a',
                83: '2-1b',
            },
        },
        'KR5C0077': {
            'name': '清乾隆二十五年洄溪徐大椿注原刻本（Wikimedia Commons 公版扫描本）',
            'file': 'KR5C0077_09-15道德經注.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/a/af/09-15%E9%81%93%E5%BE%B7%E7%B6%93%E6%B3%A8.pdf',
            'sha1': '53fce4ba40ff429f3ae8a05b15e906d4372441c8',
        },
        'KR5C0076': {
            'name': '元赵孟頫书刻本（Wikimedia Commons 公版扫描本）',
            'file': 'KR5C0076_07-12道德寶章.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/c/cb/07-12%E9%81%93%E5%BE%B7%E5%AF%B6%E7%AB%A0.pdf',
            'sha1': '0aafec0efc10f5a296d8af14345c035d40e28825',
        },
        'OT0084': {
            'name': '民国甲子东陆书局出版江左书林顺记发行本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0084_01-06歷代神仙史.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/9/9b/01-06%E6%AD%B7%E4%BB%A3%E7%A5%9E%E4%BB%99%E5%8F%B2.pdf',
            'sha1': '8a17f0c348d2e09ebb55d10c39e67febf3ad5071',
        },
        'OT0098': {
            'name': '民国十一年刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0098_10-13老解老.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/5/56/10-13%E8%80%81%E8%A7%A3%E8%80%81.pdf',
            'sha1': '80dd16d3ccb2bb137fce0db5bd05a647aff667d3',
            'page_range': (2, 419),
            'skip_pages': {5, 27, 415},
            'vol_pages': {
                '1': [2, 15], '2': [16, 21], '3': [22, 26], '4': [28, 69],
                '5': [70, 397], '6': [398, 411], '7': [412, 419],
            },
        },
        'ZW0134': {
            'name': '清嘉庆丁卯开雕光绪己卯重梓本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0134_05-06金鼓洞志.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/e/e5/05-06%E9%87%91%E9%BC%93%E6%B4%9E%E5%BF%97.pdf',
            'sha1': 'c84313aa398a907d200ad25dd4824eb2cbc94c95',
        },
        # 2026-12-22 核验接入：OT0173（清王夫之《庄子通》43 页）+ OT0176（明万历刻本《南华真经副墨》1,472 页，GPU 右缘 OCR 精确对齐 exact:true）
        'OT0173': {
            'name': '清同治刻《船山遗书》本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0173_14-07莊子通.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/c/c8/14-07%E8%8E%8A%E5%AD%90%E9%80%9A.pdf',
            'sha1': '810ec8b4f686d3378643969d131fc1824ae66eb0',
        },
        'OT0176': {
            'name': '明万历刻本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0176_11-04南華真經副墨.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/c/c9/11-04%E5%8D%97%E8%8F%AF%E7%9C%9F%E7%B6%93%E5%89%AF%E5%A2%A8.pdf',
            'sha1': 'a3eb5c1f0944536b23f30534c514a228066f0716',
        },
        # 2026-12-22 第五批续道藏公版核验接入：5 部 exact:true（OT0087/OT0096/OT0097/ZW0009/ZW0135，共 386 页）+ 2 部同版暂 exact:false（OT0100/ZW0008，共 165 页）
        'OT0087': {
            'name': '明万历丙戌钞本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0087_03-04閤皁山志.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/b/b6/03-04%E9%96%A4%E7%9A%81%E5%B1%B1%E5%BF%97.pdf',
            'sha1': '87bdf33941f290144f573fe8ac13e93d55eb332c',
        },
        'OT0096': {
            'name': '清光绪间求盛斋刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0096_10-08道德經經問.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/8/8a/10-08%E9%81%93%E5%BE%B7%E7%B6%93%E7%B6%93%E5%95%8F.pdf',
            'sha1': 'b936c81eac93ab0666b3069f3d75b2d763fcabf5',
        },
        'OT0097': {
            'name': '民国九年玉津阁丛书甲集本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0097_10-11道德經達詁.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/d/db/10-11%E9%81%93%E5%BE%B7%E7%B6%93%E9%81%94%E8%A9%81.pdf',
            'sha1': 'fd435cb3abf82df2537e80b5afe3d78de3f23489',
        },
        'OT0100': {
            'name': '民国十五年上海医学书局刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0100_10-16老子道德經箋注.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/0/02/10-16%E8%80%81%E5%AD%90%E9%81%93%E5%BE%B7%E7%B6%93%E7%AE%8B%E6%B3%A8.pdf',
            'sha1': 'ebbd3c1439f868088fc3a2da22c1f46888133bc1',
        },
        'ZW0008': {
            'name': '民国刊本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0008_17-17陰符經真詮.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/c/c1/17-17%E9%99%B0%E7%AC%A6%E7%B6%93%E7%9C%9F%E8%A9%AE.pdf',
            'sha1': 'bfdf7a64f52b6c49c8df5eec251fca1a88394b8e',
            'page_range': (2, 55),
            'skip_pages': {9},
            'vol_pages': {'1': [2, 55]},
        },
        'ZW0009': {
            'name': '民国刊本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0009_17-18補過齋讀陰符經日記.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/5/5e/17-18%E8%A3%9C%E9%81%8E%E9%BD%8B%E8%AE%80%E9%99%B0%E7%AC%A6%E7%B6%93%E6%97%A5%E8%A8%98.pdf',
            'sha1': '61a7d83e6e2f9b8bb2553deee39ad318b0a24140',
        },
        'ZW0135': {
            'name': '清光绪辛巳钱塘丁氏刊本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0135_05-07城北天后宫志.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/8/82/05-07%E5%9F%8E%E5%8C%97%E5%A4%A9%E5%90%8E%E5%AE%AB%E5%BF%97.pdf',
            'sha1': '083371f153fee2d06480de57c7b69229910d048d',
        },
        # 2026-12-22 第六批续道藏公版核验接入：2 部 exact:true（OT0149/OT0110，共 208 页）+ 8 部暂 exact:false（7 部同版旧录待整、ZW0080 道藏辑要异版，共 1,189 页）
        'OT0149': {
            'name': '清同治刻《船山遗书》本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0149a_09-03老子衍.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/4/48/09-03%E8%80%81%E5%AD%90%E8%A1%8D.pdf',
            'sha1': 'f566339aecdf7828f8c42bdbae009664209a04a7',
        },
        'OT0110': {
            'name': '清光绪丁丑年桂林唐文光堂刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0110_18-02清微三品真經.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/8/8a/18-02%E6%B8%85%E5%BE%AE%E4%B8%89%E5%93%81%E7%9C%9F%E7%B6%93.pdf',
            'sha1': '47149f200f70ac0fef886c96a42578e88bee32e0',
        },
        'OT0094': {
            'name': '清康熙四十三年乐善堂刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0094_09-06道德眼.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/d/d3/09-06%E9%81%93%E5%BE%B7%E7%9C%BC.pdf',
            'sha1': '1a057632c434be260cb4901fe64f6d0108107bde',
            'page_range': (2, 191),
            'skip_pages': {17, 31, 129},
            'vol_pages': {'1': [2, 57], '2': [58, 111], '3': [112, 191]},
        },
        'OT0095': {
            'name': '清嘉庆十二年南城遇安居刊老佛五经同函本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0095_09-12道德經輯注.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/6/6b/09-12%E9%81%93%E5%BE%B7%E7%B6%93%E8%BC%AF%E6%B3%A8.pdf',
            'sha1': '646290270eaaed757fa4b1c83fd8dfd9454b88f4',
            'page_range': (2, 183),
            'skip_pages': {7, 15},
            'vol_pages': {'1': [2, 13], '2': [14, 15], '3': [16, 51], '4': [52, 113], '5': [114, 183]},
        },
        'ZW0080': {
            'name': '《道藏辑要·空集二》本（异版，Wikimedia Commons 公版扫描本）',
            'file': 'ZW0080_18-10金華宗旨.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/e/e4/18-10%E9%87%91%E8%8F%AF%E5%AE%97%E6%97%A8.pdf',
            'sha1': '4994a820f5e168625ad916db0109b3f116ac3827',
            'unanchored': True,
            'page_range': (2, 131),
            'vol_pages': {'1': [2, 131]},
        },
        'ZW0133': {
            'name': '民国即墨黄于斯堂刊本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0133_03-07嶗山志.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/a/a8/03-07%E5%B6%97%E5%B1%B1%E5%BF%97.pdf',
            'sha1': 'a92e66229b8e6366d0a1c359969a7f3295f25fd4',
            'page_range': (2, 176),
            'skip_pages': {4, 12, 14, 16, 22, 42, 56, 70, 108},
            'vol_pages': {'0': [2, 18], '1': [19, 21], '2': [23, 64], '3': [65, 176]},
        },
        'ZW0226': {
            'name': '清道光二十八年戊申刊本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0226_01-09白雲仙表.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/1/1c/01-09%E7%99%BD%E9%9B%B2%E4%BB%99%E8%A1%A8.pdf',
            'sha1': '6d97915a614ed8e99d61f389d7006ec9adb1a66e',
            'page_range': (2, 131),
            'skip_pages': {9, 15, 21, 35, 47, 59, 63, 77, 81, 89, 93, 99, 105, 109, 119, 131},
            'vol_pages': {'1': [2, 8], '2': [10, 130]},
        },
        'ZW0233': {
            'name': '明宣德七年刊本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0233_04-04武當嘉慶圖.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/b/b3/04-04%E6%AD%A6%E7%95%B6%E5%98%89%E6%85%B6%E5%9C%96.pdf',
            'sha1': '7474936d8140691b31d83025b36677ccf692920a',
            'page_range': (2, 166),
            'skip_pages': {33, 105, 117, 135, 153},
            'vol_pages': {'1': [2, 5], '2': [6, 166]},
        },
        'ZW0256': {
            'name': '明刻本（Wikimedia Commons 公版扫描本，与 OT0109 同书同版）',
            'file': 'ZW0256_17-21清静經圖注.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/c/ce/17-21%E6%B8%85%E9%9D%99%E7%B6%93%E5%9C%96%E6%B3%A8.pdf',
            'sha1': '62b67e5d5355b11b7332afede74a61d64b9b9c1e',
            'page_range': (2, 113),
            'vol_pages': {'1': [2, 113]},
        },
        'ZW0258': {
            'name': '清抄本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0258_18-03吕注北斗九皇丹經.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/2/22/18-03%E5%90%95%E6%B3%A8%E5%8C%97%E6%96%97%E4%B9%9D%E7%9A%87%E4%B8%B9%E7%B6%93.pdf',
            'sha1': '7665b79639a5097a49f6f3c8dd7c882a3daad2b9',
            'page_range': (2, 117),
            'vol_pages': {'1': [2, 117]},
        },
        # 2026-12-22 第七批续道藏公版核验接入：3 部 exact:true（OT0105/OT0092/ZW0231，共 895 页）+ 2 部同版暂 exact:false（OT0093/OT0091，共 646 页）；ZW0262（07-06）核验非同书未接入
        'OT0105': {
            'name': '清道光十五年刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0105_13-05南華本義附録.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/0/02/13-05%E5%8D%97%E8%8F%AF%E6%9C%AC%E7%BE%A9%E9%99%84%E9%8C%B2.pdf',
            'sha1': '57b053a2afd73c8f674600963659e4b3df18fec5',
        },
        'OT0092': {
            'name': '明吉水罗栋刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0092_08-15老子或問.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/d/dc/08-15%E8%80%81%E5%AD%90%E6%88%96%E5%95%8F.pdf',
            'sha1': 'f0ce9fc0186903d16fc541813a78e10182be53ea',
        },
        'OT0093': {
            'name': '民国刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0093_09-05太上道德經講義.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/4/41/09-05%E5%A4%AA%E4%B8%8A%E9%81%93%E5%BE%B7%E7%B6%93%E8%AC%9B%E7%BE%A9.pdf',
            'sha1': 'ad51e48a0974c803b8ab82f1d82ccb684afe1864',
            'page_range': (2, 278),
            'vol_pages': {'1': [2, 5], '2': [6, 69], '3': [70, 278]},
        },
        'OT0091': {
            'name': '中华续道藏公版扫描本（Wikimedia Commons）',
            'file': 'OT0091_07-09孚佑帝君淺註道德經.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/1/18/07-09%E5%AD%9A%E4%BD%91%E5%B8%9D%E5%90%9B%E6%B7%BA%E8%A8%BB%E9%81%93%E5%BE%B7%E7%B6%93.pdf',
            'sha1': '8f3307da798b201c71b7d3905e5cdd5b4948ba83',
            'page_range': (2, 371),
            'skip_pages': {32, 86, 90},
            'vol_pages': {'1': [2, 76], '2': [77, 85], '3': [87, 89], '4': [91, 236], '5': [237, 364], '6': [365, 371]},
        },
        'ZW0231': {
            'name': '民国间东莞陈氏聚德堂丛书本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0231_05-04浮山志.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/3/31/05-04%E6%B5%AE%E5%B1%B1%E5%BF%97.pdf',
            'sha1': '47c39242a90ffc58868e31b8426caeea1aa327e7',
        },
        # 2026-12-23 第八批续道藏公版核验接入：7 部 exact:true（ZW0232/ZW0224/OT0103/OT0086/OT0113/OT0101/OT0104，共 5,506 页）+ 1 部同版多图暂 exact:false（ZW0273，638 页）；OT0104 采用 13-04（929p 足本），排除 15-04（204p 仅内篇）
        'ZW0232': {
            'name': '民国九年刊本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0232_05-05羅浮志補.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/e/e7/05-05%E7%BE%85%E6%B5%AE%E5%BF%97%E8%A3%9C.pdf',
            'sha1': '87511032466aaf7ae29a65bceb9f423bf4cbb6fb',
        },
        'ZW0224': {
            'name': '民国间东莞陈氏聚德堂丛书刊本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0224_01-08長春道教源流.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/3/3e/01-08%E9%95%B7%E6%98%A5%E9%81%93%E6%95%99%E6%BA%90%E6%B5%81.pdf',
            'sha1': 'e07d1e3600f85f2357773aaaff1979ce410dc7bd',
        },
        'ZW0273': {
            'name': '明万历间新都汪云鹏刊本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0273_01-04列仙全傳.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/1/18/01-04%E5%88%97%E4%BB%99%E5%85%A8%E5%82%B3.pdf',
            'sha1': '363e1ead4dad5454eb347f1ee490cea23e927591',
            'page_range': (2, 639),
            'skip_pages': {27, 257, 463},
            'vol_pages': {
                '0': [2, 26], '1': [28, 103], '2': [104, 185], '3': [186, 256], '4': [258, 327],
                '5': [328, 397], '6': [398, 462], '7': [464, 537], '8': [538, 597], '9': [598, 639],
            },
        },
        'OT0103': {
            'name': '明刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0103_12-05南華經因然.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/a/a2/12-05%E5%8D%97%E8%8F%AF%E7%B6%93%E5%9B%A0%E7%84%B6.pdf',
            'sha1': 'cf6945efa00a5cc263faa2db4c65d29b029fe9d6',
        },
        'OT0086': {
            'name': '清乾隆五年刊道光十二年修补本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0086_03-03重修龍虎山志.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/d/d8/03-03%E9%87%8D%E4%BF%AE%E9%BE%8D%E8%99%8E%E5%B1%B1%E5%BF%97.pdf',
            'sha1': '1a3c96d78c4de39033983ba1a3132205aa206c15',
        },
        'OT0113': {
            'name': '清咸丰间刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0113_19-07吕祖彙集.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/f/f6/19-07%E5%90%95%E7%A5%96%E5%BD%99%E9%9B%86.pdf',
            'sha1': '840bb188ddf70c71107bc9115a0763e4c5de99a6',
        },
        'OT0101': {
            'name': '民国十五年刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0101_10-18補過齋讀老子日記.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/3/38/10-18%E8%A3%9C%E9%81%8E%E9%BD%8B%E8%AE%80%E8%80%81%E5%AD%90%E6%97%A5%E8%A8%98.pdf',
            'sha1': '58d9f285b12b7634104f375b49302bbff7c71032',
        },
        'OT0104': {
            'name': '清道光十五年刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0104a_13-04南華本義.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/3/37/13-04%E5%8D%97%E8%8F%AF%E6%9C%AC%E7%BE%A9.pdf',
            'sha1': '3a956d1014676296db1298a9c00a97d8ba7f014d',
        },
        # 2026-12-23 第九批（前 3 部）续道藏公版核验接入：ZW0234/ZW0251 exact:true（2,293 页）+ OT0106 同版暂 exact:false（1,123 页，已剔除 p1 与 p1126–p1129 新文丰 1999 版权/CIP/封底）
        'OT0106': {
            'name': '清光绪二十年思贤讲舍刊本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0106_16-05莊子集釋.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/9/98/16-05%E8%8E%8A%E5%AD%90%E9%9B%86%E9%87%8B.pdf',
            'sha1': 'b5aebd40720533e1c41742b9d926db3d4a25ae1f',
            'page_range': (2, 1125),
            'skip_pages': {527},
            'vol_pages': {
                '1': [2, 9], '2': [10, 59], '3': [60, 137], '4': [138, 153], '5': [154, 211],
                '6': [212, 249], '7': [250, 317], '8': [318, 341], '9': [342, 365], '10': [366, 403],
                '11': [404, 441], '12': [442, 493], '13': [494, 526], '14': [528, 567], '15': [568, 591],
                '16': [592, 661], '17': [662, 725], '18': [726, 789], '19': [790, 835], '20': [836, 891],
                '21': [892, 933], '22': [934, 975], '23': [976, 1029], '24': [1030, 1077], '25': [1078, 1125],
            },
        },
        'ZW0234': {
            'name': '清道光九年绩溪罗氏尺木轩重刊本（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0234_06-02武夷山志.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/b/be/06-02%E6%AD%A6%E5%A4%B7%E5%B1%B1%E5%BF%97.pdf',
            'sha1': 'b8b5c98a0e4bbe0e9280d97a14c233fca571ccb6',
        },
        'ZW0251': {
            'name': '清乾隆刘体恕辑三十二卷本（Wikimedia Commons 公版扫描本）',
            'file': 'LZ1906_19-06吕祖全書.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/9/9e/19-06%E5%90%95%E7%A5%96%E5%85%A8%E6%9B%B8.pdf',
            'sha1': '2ea27c101c4ada50109c00e2b6ccf7f3de777aa3',
        },
        'OT0085': {
            'name': '清刻本（Wikimedia Commons 公版扫描本）',
            'file': 'OT0085_02-02古今列仙通紀.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/f/f1/02-02%E5%8F%A4%E4%BB%8A%E5%88%97%E4%BB%99%E9%80%9A%E7%B4%80.pdf',
            'sha1': 'c91e8e7868028a18072dfc3fe72a77160d208aec',
        },
        'OT0125': {
            'name': '清乾隆邵志琳增辑六十四卷本（Wikimedia Commons 公版扫描本）',
            'file': 'LZ2002_20-02吕祖全書.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/f/f7/20-02%E5%90%95%E7%A5%96%E5%85%A8%E6%9B%B8.pdf',
            'sha1': '155e8ff91b34df48a3498e9fff13992c413b1912',
        },
        # 2026-12-23 第十批（41- 子串候选收官）：4 部 exact:true（OT0027/OT0107/OT0109/OT0112，共 630 页）+ 4 部同版暂 exact:false（OT0090/OT0108/ZW0227/ZW0139，共 929 页；已剔除 01-10 p221–p224 与 15-09 p556–p559 新文丰 1999 版权/CIP/封底）
        'OT0027': {
            'name': '清刻本《穹窿山志》卷三（Wikimedia Commons 公版扫描本）',
            'file': 'SUB_03-06穹窿山志.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/8/80/03-06%E7%A9%B9%E7%AA%BF%E5%B1%B1%E5%BF%97.pdf',
            'sha1': '717eb24fc6cb3bf6b39543b54f25ed47f3f70914',
        },
        'OT0107': {
            'name': '民国刊本（Wikimedia Commons 公版扫描本，与 ZW0009 同书同版）',
            'file': 'ZW0009_17-18補過齋讀陰符經日記.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/5/5e/17-18%E8%A3%9C%E9%81%8E%E9%BD%8B%E8%AE%80%E9%99%B0%E7%AC%A6%E7%B6%93%E6%97%A5%E8%A8%98.pdf',
            'sha1': '61a7d83e6e2f9b8bb2553deee39ad318b0a24140',
        },
        'OT0109': {
            'name': '明刻本（Wikimedia Commons 公版扫描本，与 ZW0256 同书同版）',
            'file': 'ZW0256_17-21清静經圖注.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/c/ce/17-21%E6%B8%85%E9%9D%99%E7%B6%93%E5%9C%96%E6%B3%A8.pdf',
            'sha1': '62b67e5d5355b11b7332afede74a61d64b9b9c1e',
        },
        'OT0112': {
            'name': '清刻空青洞天本（Wikimedia Commons 公版扫描本）',
            'file': 'SUB_19-05吕祖年譜海山奇遇仙蹟.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/e/ea/19-05%E5%90%95%E7%A5%96%E5%B9%B4%E8%AD%9C%E6%B5%B7%E5%B1%B1%E5%A5%87%E9%81%87%E4%BB%99%E8%B9%9F.pdf',
            'sha1': 'e544da96e980f488bab41de3bcea397e19cdac5b',
        },
        'OT0090': {
            'name': '清宣统三年（1911）重校刊本（依咸丰十一年道善约编本，Wikimedia Commons 公版扫描本）',
            'file': 'SUB_07-08道德經解.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/1/12/07-08%E9%81%93%E5%BE%B7%E7%B6%93%E8%A7%A3.pdf',
            'sha1': 'd3be51ba993e78c6004cd166c2a8301e3a9a2e5f',
            'page_range': (2, 75),
            'skip_pages': {7},
            'vol_pages': {'1': [2, 11], '2': [12, 75]},
        },
        'OT0108': {
            'name': '民国三年刊本（Wikimedia Commons 公版扫描本）',
            'file': 'SUB_17-20清静經原旨.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/4/46/17-20%E6%B8%85%E9%9D%99%E7%B6%93%E5%8E%9F%E6%97%A8.pdf',
            'sha1': 'a1e28352bb48a97c6e5f267ea0723804feaf1e22',
            'page_range': (2, 89),
            'skip_pages': {83},
            'vol_pages': {'1': [2, 5], '2': [6, 82], '3': [84, 89]},
        },
        'ZW0227': {
            'name': '民国十六年刊本（Wikimedia Commons 公版扫描本）',
            'file': 'SUB_01-10覺雲本支道統薪傳.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/6/6e/01-10%E8%A6%BA%E9%9B%B2%E6%9C%AC%E6%94%AF%E9%81%93%E7%B5%B1%E8%96%AA%E5%82%B3.pdf',
            'sha1': '486c25a8110472f890ff60ae999d337f5689394a',
            'page_range': (2, 220),
            'skip_pages': {5, 138},
            'vol_pages': {
                '1': [2, 4], '2': [6, 9], '3': [10, 12],
                '4': [13, 16], '5': [17, 137], '6': [139, 220],
            },
        },
        'ZW0139': {
            'name': '清同治五至六年刊本（Wikimedia Commons 公版扫描本）',
            'file': 'SUB_15-09南華經解.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/0/0a/15-09%E5%8D%97%E8%8F%AF%E7%B6%93%E8%A7%A3.pdf',
            'sha1': '0955d3a318cde5e97764b314566c4d959f31838e',
            'page_range': (2, 555),
            'skip_pages': {7, 11, 19, 23, 323, 539, 555},
            'vol_pages': {
                '0': [2, 22], '1': [24, 93], '2': [94, 187],
                '3': [188, 403], '4': [404, 554],
            },
        },
        # 2026-12-24 增补 4 部 Wikimedia Commons 公版扫描本并全部升级 exact:true（OT0088/OT0111/ZW0044/ZW0123，共 1,139 页）
        'OT0088': {
            'name': '中华续道藏公版扫描本（Wikimedia Commons）',
            'file': 'OT0088_03-09岷陽前後志.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/e/ec/03-09%E5%B2%B7%E9%99%BD%E5%89%8D%E5%BE%8C%E5%BF%97.pdf',
            'sha1': '68cc6a7637e8043954678d6a7b9dae36d3e63829',
        },
        'OT0111': {
            'name': '清道光二十六年空青洞天藏版（Wikimedia Commons 公版扫描本）',
            'file': 'OT0111_CADAL06030196_純陽先生詩集.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/1/11/CADAL06030196_%E7%B4%94%E9%99%BD%E5%85%88%E7%94%9F%E8%A9%A9%E9%9B%86%EF%BC%9A%E5%85%A8%E4%B8%80%E5%8D%B7.djvu',
            'sha1': '9dffdb9364fc3a7564992a5ff9354c41d84e138e',
        },
        'ZW0044': {
            'name': '清光绪庚辰《道书十一种》翼化堂藏版（Wikimedia Commons 公版扫描本）',
            'file': 'ZW0044_CADAL06030403_悟真直指.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/6/65/CADAL06030403_%E6%82%9F%E7%9C%9F%E7%9B%B4%E6%8C%87.djvu',
            'sha1': '5e627430c3ee6f75e7e195d59477de292af5d953',
        },
        'ZW0123': {
            'name': '清光绪三年刻本（光绪十六年李经述石印重序，Wikimedia Commons 公版扫描本）',
            'file': 'ZW0123_CADAL06030574_玉歷至寶鈔.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/b/b5/CADAL06030574_%E7%8E%89%E6%AD%B7%E8%87%B3%E5%AF%B6%E9%88%94.djvu',
            'sha1': '9dcc660897402d745b05e100df207a77dbaeed83',
        },
        # 2026-12-24 华盛顿大学图书馆藏清康熙刻本《历代神仙通鉴三集》（多册 PDF，整叶双面 faces:true；全本卷首序目与 119 幅版画 + 首集卷一至八 + 二集卷九至十六 + 三集卷十七至二十二：v01 p1–127 至 v15 p1–85，跳过 v08 p106 重复扫描页，共 1,851 跨页）
        'ZW0274': {
            'name': '清康熙刻本《历代神仙通鉴三集》（华盛顿大学图书馆藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'src_subdir': 'commons-verify',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0274_UW_01_歷代神仙通鑑三集.pdf', 'range': (1, 127)},
                {'vol': 2, 'file': 'ZW0274_UW_02_歷代神仙通鑑三集.pdf', 'range': (1, 126)},
                {'vol': 3, 'file': 'ZW0274_UW_03_歷代神仙通鑑三集.pdf', 'range': (1, 126)},
                {'vol': 4, 'file': 'ZW0274_UW_04_歷代神仙通鑑三集.pdf', 'range': (1, 126)},
                {'vol': 5, 'file': 'ZW0274_UW_05_歷代神仙通鑑三集.pdf', 'range': (1, 126)},
                {'vol': 6, 'file': 'ZW0274_UW_06_歷代神仙通鑑三集.pdf', 'range': (1, 126)},
                {'vol': 7, 'file': 'ZW0274_UW_07_歷代神仙通鑑三集.pdf', 'range': (1, 126)},
                {'vol': 8, 'file': 'ZW0274_UW_08_歷代神仙通鑑三集.pdf', 'range': (1, 128), 'skip_pages': (106,)},
                {'vol': 9, 'file': 'ZW0274_UW_09_歷代神仙通鑑三集.pdf', 'range': (1, 125)},
                {'vol': 10, 'file': 'ZW0274_UW_10_歷代神仙通鑑三集.pdf', 'range': (1, 126)},
                {'vol': 11, 'file': 'ZW0274_UW_11_歷代神仙通鑑三集.pdf', 'range': (1, 126)},
                {'vol': 12, 'file': 'ZW0274_UW_12_歷代神仙通鑑三集.pdf', 'range': (1, 127)},
                {'vol': 13, 'file': 'ZW0274_UW_13_歷代神仙通鑑三集.pdf', 'range': (1, 126)},
                {'vol': 14, 'file': 'ZW0274_UW_14_歷代神仙通鑑三集.pdf', 'range': (1, 126)},
                {'vol': 15, 'file': 'ZW0274_UW_15_歷代神仙通鑑三集.pdf', 'range': (1, 85)},
            ],
        },
        # 2026-12-24 补收 19-清末民国流行经文 中优先级三部公版新经（P018 / P064 / P022）
        'OT0177': {
            'name': '清抄本影印（CADAL06030759，Wikimedia Commons 公版扫描本，剔除第1页现代封面）',
            'file': 'OT0177_CADAL06030759_清微十王轉案儀制全集.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/f/f5/CADAL06030759_%E6%B8%85%E5%BE%AE%E5%8D%81%E7%8E%8B%E8%BD%89%E6%A1%88%E5%84%80%E5%88%B6%E5%85%A8%E9%9B%86.djvu',
            'sha1': '285a55dd774fab955abf1ec403e613417e42a206',
        },
        'OT0178': {
            'name': '清康熙三十九年（1700）刊本（国图藏 NLC892，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0178_NLC892_泰山東嶽十王寶卷_第1冊.pdf', 'range': (2, 76)},
                {'vol': 2, 'file': 'OT0178_NLC892_泰山東嶽十王寶卷_第2冊.pdf', 'range': (2, 73)},
            ],
        },
        'OT0179': {
            'name': '明天顺七年（1463）刊本（国图藏 NLC892，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0179_NLC892_佛說壽生經.pdf', 'range': (2, 11)},
            ],
        },
        # 2026-12-26 补齐 38-书影暂缺经 5 部 Wikimedia Commons 公版扫描本（3 部文渊阁四库全书同版 exact:true + 2 部国图藏 NLC892 善本）
        'KR5C0384': {
            'name': '清乾隆《文渊阁四库全书》本（浙江大学图书馆藏，Wikimedia Commons 公版扫描本）',
            'file': 'KR5C0384_CADAL06048953.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/6/64/CADAL06048953_%E5%BE%A1%E5%AE%9A%E9%81%93%E5%BE%B7%E7%B6%93%E8%A8%BB%C2%B7%E4%B8%8A%E7%AF%87~%E4%B8%8B%E7%AF%87.djvu',
            'sha1': '193d89b4933e9dfa978221ea2139d217609e05df',
            'source': 'db',
            'label': '{juan}第{l}叶',
            # p1 蓝皮封面、p2 上篇题页、p73 下篇题页跳过；p3..10=0-1a..0-4b，p11..72=1-1a..1-31b，p74..141=2-1a..2-34b
            'page_map': {
                **{2 + 2 * k - 1: f'0-{k}a' for k in range(1, 5)},
                **{2 + 2 * k: f'0-{k}b' for k in range(1, 5)},
                **{10 + 2 * k - 1: f'1-{k}a' for k in range(1, 32)},
                **{10 + 2 * k: f'1-{k}b' for k in range(1, 32)},
                **{73 + 2 * k - 1: f'2-{k}a' for k in range(1, 35)},
                **{73 + 2 * k: f'2-{k}b' for k in range(1, 35)},
            },
        },
        'KR5C0385': {
            'name': '清乾隆《文渊阁四库全书》本（浙江大学图书馆藏，Wikimedia Commons 公版扫描本）',
            'file': 'KR5C0385_CADAL06048954.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/e/e1/CADAL06048954_%E8%80%81%E5%AD%90%E8%AA%AA%E7%95%A5%C2%B7%E5%8D%B7%E4%B8%8A~%E5%8D%B7%E4%B8%8B.djvu',
            'sha1': '5ce3da42772ee02d48e59cf0f3f907255956faa5',
            'source': 'db',
            'label': '{juan}第{l}叶',
            # p1 蓝皮封面、p2 题页跳过；p3..8=0-1a..0-3b，p9..74=1-1a..1-33b，p75..146=2-1a..2-36b
            'page_map': {
                **{2 + 2 * k - 1: f'0-{k}a' for k in range(1, 4)},
                **{2 + 2 * k: f'0-{k}b' for k in range(1, 4)},
                **{8 + 2 * k - 1: f'1-{k}a' for k in range(1, 34)},
                **{8 + 2 * k: f'1-{k}b' for k in range(1, 34)},
                **{74 + 2 * k - 1: f'2-{k}a' for k in range(1, 37)},
                **{74 + 2 * k: f'2-{k}b' for k in range(1, 37)},
            },
        },
        'KR5D0029': {
            'name': '清乾隆《文渊阁四库全书》本（浙江大学图书馆藏，Wikimedia Commons 公版扫描本）',
            'file': 'KR5D0029_CADAL06051373.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/3/3c/CADAL06051373_%E5%B8%AD%E4%B8%8A%E8%85%90%E8%AB%87%C2%B7%E5%8D%B7%E4%B8%8A~%E5%8D%B7%E4%B8%8B.djvu',
            'sha1': '7d7845c4329851f97f3770945f7a4d05aa9c0910',
            'source': 'db',
            'label': '{juan}第{l}叶',
            # p1 蓝皮封面、p2 题页跳过；p3..6=0-1a..0-2b，p7..58=1-1a..1-26b，p59..118=2-1a..2-30b
            'page_map': {
                **{2 + 2 * k - 1: f'0-{k}a' for k in range(1, 3)},
                **{2 + 2 * k: f'0-{k}b' for k in range(1, 3)},
                **{6 + 2 * k - 1: f'1-{k}a' for k in range(1, 27)},
                **{6 + 2 * k: f'1-{k}b' for k in range(1, 27)},
                **{58 + 2 * k - 1: f'2-{k}a' for k in range(1, 31)},
                **{58 + 2 * k: f'2-{k}b' for k in range(1, 31)},
            },
        },
        # 2026-12-26 增补 OT0162《庄子翼附录（含庄子阙误）》文渊阁四库全书同版（Wikimedia Commons CADAL06048986，跳过 p1 封面、p2 衔名叶及 p24 空白叶）
        'OT0162': {
            'name': '清乾隆《文渊阁四库全书》本《庄子翼·阙误·附录》（Wikimedia Commons 公版扫描本）',
            'file': 'OT0162_CADAL06048986.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/f/f0/CADAL06048986_%E8%8E%8A%E5%AD%90%E7%BF%BC%C2%B7%E9%97%95%E8%AA%A4%C2%B7%E9%99%84%E9%8C%B2.djvu',
            'sha1': '143e3be4d9433899c38c87d651617d8214d21689',
            'source': 'db',
            'label': '第{n}页',
            'page_map': {p: str(p) for p in list(range(3, 24)) + list(range(25, 105))},
        },
        # 2026-12-26 增补 OT0102《南华经大意解悬参注》清稿本（Wikimedia Commons CADAL06030114，无巴蜀包装，跳过 p1 题名页）
        'OT0102': {
            'name': '清稿本《藏云山房南华经大意解悬参注》（Wikimedia Commons 公版扫描本）',
            'file': 'OT0102_CADAL06030114.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/a/ab/CADAL06030114_%E5%8D%97%E8%8F%AF%E7%B6%93%E5%A4%A7%E6%84%8F%E8%A7%A3%E6%87%B8%E5%8F%83%E6%B3%A8%EF%BC%9A%E4%BA%94%E5%8D%B7.djvu',
            'sha1': 'b7fabc42ca3026c1738874519c497d630662fec7',
            'source': 'db',
            'label': '第{n}页',
            'page_map': {p: str(p) for p in range(2, 209)},
        },
        # 2026-12-26 增补 ZW0002《蟾仙解老》丛书集成初编0537排印《宝颜堂秘笈》本（白玉蟾注，p72-p95）
        'ZW0002': {
            'name': '民国商务印书馆《丛书集成初编》本《蟾仙解老》（白玉蟾注，Wikimedia Commons 公版扫描本）',
            'file': 'ZW0002_CSJC0537.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/f/f0/%E5%8F%A2%E6%9B%B8%E9%9B%86%E6%88%90%E5%88%9D%E7%B7%A80537_%E8%80%81%E5%AD%90%E8%A7%A3_%E8%9F%BE%E4%BB%99%E8%A7%A3%E8%80%81_%E9%81%93%E5%BE%B7%E7%9C%9F%E7%B6%93%E9%9B%86%E8%A7%A3.djvu?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original',
            'sha1': '59eb4f5f67e2ff7dcac01f99428db7c126d17064',
            'source': 'db',
            'label': '第{n}页',
            'page_map': {p: str(p) for p in range(72, 96)},
        },
        'ZW0207': {
            'name': '旧钞本《朱将军大法附高天丁秘旨》（国图藏 NLC892，Wikimedia Commons 公版扫描本）',
            'file': 'ZW0207_NLC892_165157.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/4/4e/NLC892-412000001155-165157_%E6%9C%B1%E5%B0%87%E8%BB%8D%E5%A4%A7%E6%B3%95.pdf',
            'sha1': 'd9138b4f0fb3e8657f72a13e8ba28d7a2cd77956',
            'source': 'db',
            'label': '第{n}叶',
            'page_map': {p: str(p) for p in range(2, 18)},
        },
        'ZW0208': {
            'name': '旧钞本《诸阶火雷大法》（国图藏 NLC892，Wikimedia Commons 公版扫描本）',
            'file': 'ZW0208_NLC892_165266.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/9/99/NLC892-412000001157-165266_%E8%AB%B8%E9%9A%8E%E7%81%AB%E9%9B%B7%E5%A4%A7%E6%B3%95.pdf',
            'sha1': '94c9b8bad1440852628335d0f7545f224119b6d7',
            'source': 'db',
            'label': '第{n}叶',
            'page_map': {p: str(p) for p in range(2, 13)},
        },
        # 2026-12-26 续补 38-书影暂缺经 Wikimedia Commons 公版扫描本（ZW0036 明天顺四年刻本 exact:true + KR5I0108；ZW0229 已迁入 naj-books.json，KR5D0037 已升级为日本国立公文书馆彩图《珠丛别录》本并迁入 naj-books.json）
        'ZW0036': {
            'name': '明天顺四年（1460）序刊本《新刊道书全集》本（Wikimedia Commons 公版扫描本，NCL-09236-0013）',
            'file': 'ZW0036_ncl.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/e/e8/NCL-09236-0013_%E7%8E%84%E5%AE%97%E5%85%A7%E5%85%B8%E8%AB%B8%E7%B6%93%E8%A8%BB.pdf',
            'sha1': '5c53a5dcb44159d0cb6a7a2c7e7c48f7be0f2760',
            'source': 'db',
            'label': '第{n}叶',
            # p4 为《青天歌注序》，跳过；p1–p3 正对玄宗内典诸经注序与目录
            'page_map': {1: '1', 2: '2', 3: '3'},
        },
        'KR5I0108': {
            'name': '民国二十四年（1935）玄学会重刊本（Wikimedia Commons 公版扫描本，太清十二部）',
            'file': 'KR5I0108.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/2/2e/18-04%E5%A4%AA%E4%B8%8A%E7%84%A1%E6%A5%B5%E5%A4%A7%E9%81%93%E4%B8%89%E5%8D%81%E5%85%AD%E9%83%A8%E5%B0%8A%E7%B6%93.pdf',
            'sha1': 'd06435ad4986d7becf6fe2e34d27e01edfbae7d2',
            'source': 'db',
            'label': '第{n}页',
            # p268 圣像、p269 目录、p270–p335 卷上（太清经第一至真一经第六）、p336–p396 卷下（集灵经第七至小劫经第十二）及附赞
            'page_map': {p: str(p) for p in range(268, 397)},
        },
        'ZW0240': {
            'name': '清光绪刻本《清虚诗集》（国图藏 NLC892，Wikimedia Commons 公版扫描本）',
            'file': 'ZW0240_NLC892_270414.pdf',
            'kind': 'pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/5/50/NLC892-GBZX0301013638-270414_%E6%B8%85%E8%99%9B%E8%A9%A9%E9%9B%86_%E4%B8%80%E5%8D%B7.pdf',
            'sha1': 'bed601fc8782befec47579f6265c38a3bf45bbe3',
            'source': 'db',
            'label': '第{n}叶',
            # p1 封面、p52 封底跳过；p2–p10 序、p11 目次、p12–p51 卷一与跋
            'page_range': (2, 51),
            'vol_pages': {'0': (2, 10), '1': (11, 11), '2': (12, 51)},
            'page_map': {p: str(p) for p in range(2, 52)},
        },
        'KR5C0142': {
            'name': '《四部丛刊三编》景宋刊本《新雕洞灵真经》（常熟瞿氏铁琴铜剑楼藏，Wikimedia Commons 公版扫描本）',
            'file': 'KR5C0142_SBCK393.djvu',
            'kind': 'djvu',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/1/14/Sibu_Congkan_Sanbian393-%E7%8E%8B%E5%A3%AB%E5%85%83-%E6%96%B0%E9%9B%95%E6%B4%9E%E9%9D%88%E7%9C%9F%E7%B6%93-1-1.djvu',
            'sha1': '6b1b03a57177a4f38bd973be17fc980cb3fc2e35',
            'source': 'db',
            'label': '{juan}第{l}叶',
            # p1-p3 封面/题页/景印说明跳过；p76-p77=0-1a..0-1b（校记）；p4-p17=1-1a..1-7b；p18-p33=2-1a..2-8b；p34-p49=3-1a..3-8b；p50-p59=4-1a..4-5b；p60-p74=5-1a..5-8a
            'page_map': {
                76: '0-1a',
                77: '0-1b',
                **{3 + 2 * k - 1: f'1-{k}a' for k in range(1, 8)},
                **{3 + 2 * k: f'1-{k}b' for k in range(1, 8)},
                **{17 + 2 * k - 1: f'2-{k}a' for k in range(1, 9)},
                **{17 + 2 * k: f'2-{k}b' for k in range(1, 9)},
                **{33 + 2 * k - 1: f'3-{k}a' for k in range(1, 9)},
                **{33 + 2 * k: f'3-{k}b' for k in range(1, 9)},
                **{49 + 2 * k - 1: f'4-{k}a' for k in range(1, 6)},
                **{49 + 2 * k: f'4-{k}b' for k in range(1, 6)},
                **{59 + 2 * k - 1: f'5-{k}a' for k in range(1, 8)},
                **{59 + 2 * k: f'5-{k}b' for k in range(1, 8)},
                74: '5-8a',
            },
        },
        # 2026-12-27 增补正统道藏最后 3 部无书影经（Wikimedia Commons 台湾国家图书馆藏公版扫描本 {{PD-scan|PD-old}}，保留原馆水印）
        'KR5C0057': {
            'name': '明末乌程闵氏朱墨套印三经音义本《老子道德真经》（台湾国家图书馆藏 312.1 09039，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'KR5C0057_NCL09039.pdf', 'range': [9, 28]}],
        },
        'KR5C0124': {
            'name': '明末乌程闵氏朱墨套印三经音义本《列子冲虚真经》（台湾国家图书馆藏 312.1 09084，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'KR5C0124_NCL09084.pdf', 'range': [4, 103]}],
        },
        'KR5C0126': {
            'name': '明新安黄正位刊巾箱本《南华真经》（台湾国家图书馆藏 312.1 09090，Wikimedia Commons 公版扫描本；原藏本间有装订错叶，书影锚点已逐叶对应）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'KR5C0126_NCL09090.pdf', 'range': [6, 346], 'skip_pages': [78]}],
        },
        # 2026-12-27 增补清光绪庚辰《道书十二种》上海翼化堂藏版《周易阐真》（DS12 v01–v03，266 跨页 exact:true）
        'ZW0037': {
            'name': '清光绪庚辰《道书十二种》上海翼化堂藏版（Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v01.pdf', 'range': [2, 83]},
                {'vol': 2, 'file': 'DS12_v02.pdf', 'range': [2, 85]},
                {'vol': 3, 'file': 'DS12_v03.pdf', 'range': [2, 101]},
            ],
        },
        # 2026-12-27 增补清光绪庚辰《道书十二种》上海翼化堂藏版《孔易阐真》（DS12 v10，81 跨页 exact:true）
        'ZW0038': {
            'name': '清光绪庚辰《道书十二种》上海翼化堂藏版（Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v10.pdf', 'range': [2, 82]},
            ],
        },
        # 2026-12-27 增补清光绪庚辰《道书十二种》上海翼化堂藏版《参同直指笺注》《参同直指三相类》（DS12 v16，共用 p48 跨页）
        'ZW0042': {
            'name': '清光绪庚辰《道书十二种》上海翼化堂藏版（Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v16.pdf', 'range': [2, 48]},
            ],
        },
        'ZW0043': {
            'name': '清光绪庚辰《道书十二种》上海翼化堂藏版（Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v16.pdf', 'range': [48, 65]},
            ],
        },
        # 2026-12-27 OT0124《无根树》配同书清光绪庚辰《道书十二种》刘一明《无根树解》（DS12 v18 p2–p39，24 首逐首对应原叶）
        'OT0124': {
            'name': '清光绪庚辰《道书十二种》上海翼化堂藏版《无根树解》（同书注本，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v18.pdf', 'range': [2, 39]},
            ],
        },
        # 2026-12-27 增补清光绪六年（1880）《参同契经文直指》（NLC892 天津图书馆藏，p3–p63）
        'ZW0041': {
            'name': '清光绪六年（1880）上海翼化堂藏板刻本（天津图书馆藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0041_NLC892_249598.pdf', 'range': [3, 63]},
            ],
        },
        # 2026-12-27 增补清嘉庆二十一年（1816）《悟道录》（NCPSSD-71005262 湖南常德府护国庵藏板后刷本，p2–p87）
        'ZW0046': {
            'name': '清嘉庆二十一年（1816）湖南常德府护国庵藏板后刷本（国家哲学社会科学文献中心藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0046_NCPSSD71005262.pdf', 'range': [2, 87]},
            ],
        },
        # 2026-12-27 增补清光绪七年辛巳（1881）《阴骘文广义》三卷（NLC892 播州义佳禅院存版，天津图书馆藏，v1 p2–95, v2 p2–100, v3 p2–97）
        'ZW0266': {
            'name': '清光绪七年辛巳（1881）播州义佳禅院存版刻本（天津图书馆藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0266_v1.pdf', 'range': [2, 95]},
                {'vol': 2, 'file': 'ZW0266_v2.pdf', 'range': [2, 100]},
                {'vol': 3, 'file': 'ZW0266_v3.pdf', 'range': [2, 97]},
            ],
        },
        # 2026-12-27 增补清同治七年（1868）重刊《关帝君觉世格言》刻本（NLC892 国家图书馆藏，p4–p6）
        'OT0114': {
            'name': '清同治七年（1868）重刊《关帝君觉世格言》刻本（国家图书馆藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0114_NLC892_403112.pdf', 'range': [4, 6]},
            ],
        },
        # 2026-12-27 增补清光绪二十三年（1897）沔阳卢氏刻本《西学书目表 读西学书法》（NLC892 国家图书馆藏，p3–p64）
        'OT0031': {
            'name': '清光绪二十三年（1897）沔阳卢氏刻本（国家图书馆藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0031_NLC892_317280.pdf', 'range': [3, 64]},
            ],
        },
        # 2026-12-27 增补清光绪二十五年（1899）仪征吴氏有福读书堂丛刻本《丹桂籍注案》四卷二册（NLC892 天津图书馆藏）
        'ZW0122': {
            'name': '清光绪二十五年（1899）有福读书堂丛刻本（天津图书馆藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0122_v1.pdf', 'range': [2, 93]},
                {'vol': 2, 'file': 'ZW0122_v2.pdf', 'range': [2, 84]},
            ],
        },
        # 2026-12-27 增补元张雨《句曲外史贞居先生集》旧钞本七卷附录一卷（NCL-11005，p4–p252，高置信逐面实文对应）
        'ZW0238': {
            'name': '旧钞本《句曲外史贞居先生集》（厉鹗樊榭校，台湾「国家图书馆」藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0238_NCL11005.pdf', 'range': [4, 252]},
            ],
        },
        # 2026-12-27 增补清宣统元年（1909）叶德辉郎园校刊《绘图三教源流搜神大全》七卷二册（NCPSSD-30153670/71，全量重录）
        'ZW0228': {
            'name': '清宣统元年（1909）长沙叶德辉郎园校刊本（国家哲学社会科学文献中心藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0228_v1.pdf', 'range': [7, 82]},
                {'vol': 2, 'file': 'ZW0228_v2.pdf', 'range': [5, 104]},
            ],
        },
        # 2026-12-27 增补清光绪十五年（1889）京都永盛斋刻本《道源精微歌》二卷二册（NCPSSD-71005073/74，全量重录）
        'ZW0155': {
            'name': '清光绪十五年（1889）京都永盛斋刻本（国家哲学社会科学文献中心藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0155_v1.pdf', 'range': [2, 74]},
                {'vol': 2, 'file': 'ZW0155_v2.pdf', 'range': [2, 98]},
            ],
        },
        # 2026-12-27 增补清光绪十三年（1887）江西乙照斋重刻本《新镌道书樵阳经》二卷（NCPSSD-71005057，全量重录）
        'ZW0116': {
            'name': '清光绪十三年（1887）江西乙照斋重刻本（国家哲学社会科学文献中心藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0116.pdf', 'range': [2, 42]},
            ],
        },
        # 2026-12-27 增补清光绪三十二年（1906）成都二仙庵刻本《祈雨科》一卷（NCPSSD-71005433，全量重录）
        'ZW0213': {
            'name': '清光绪三十二年（1906）成都二仙庵刻本（国家哲学社会科学文献中心藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0213.pdf', 'range': [3, 31]},
            ],
        },
        # 2026-12-27 增补清光绪二十七年（1901）体善堂初刊本《阐道篇》二卷附《学庸解》三册（NCPSSD-71005253..55，补录 10 面脱叶）
        'ZW0160': {
            'name': '清光绪二十七年（1901）体善堂初刊本（国家哲学社会科学文献中心藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0160_v1.pdf', 'range': [2, 70]},
                {'vol': 2, 'file': 'ZW0160_v2.pdf', 'range': [2, 68]},
                {'vol': 3, 'file': 'ZW0160_v3.pdf', 'range': [2, 21]},
            ],
        },
        # 2026-12-27 增补清光绪三十一年（1905）刻本《玄妙镜》三卷（NCPSSD-71005247，全量重录，含 13 幅内丹木刻图）
        'ZW0181': {
            'name': '清光绪三十一年（1905）刻本《玄妙镜入道真诠三卷》（国家哲学社会科学文献中心藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0181.pdf', 'range': [2, 70]},
            ],
        },
        # 2026-12-27 增补明抄本《太上老君混元上德皇帝实录》七卷七册（国家图书馆善本书号 03918，NLC892-411999009109）
        'ZW0128': {
            'name': '明抄本《太上老君混元上德皇帝实录》（明嘉靖三十一年沈与文跋，国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999009109）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0128_v1.pdf', 'range': [2, 55]},
                {'vol': 2, 'file': 'ZW0128_v2.pdf', 'range': [2, 55]},
                {'vol': 3, 'file': 'ZW0128_v3.pdf', 'range': [2, 60]},
                {'vol': 4, 'file': 'ZW0128_v4.pdf', 'range': [2, 63]},
                {'vol': 5, 'file': 'ZW0128_v5.pdf', 'range': [2, 59]},
                {'vol': 6, 'file': 'ZW0128_v6.pdf', 'range': [2, 58]},
                {'vol': 7, 'file': 'ZW0128_v7.pdf', 'range': [2, 75]},
            ],
        },
        # 2026-12-27 增补清道光二十五年（1845）鄞邑姚燮聚珍版《玉枢经籥》二十四卷六册（哈佛燕京图书馆藏，Harvard drs 53690245）
        'ZW0015': {
            'name': '清道光二十五年（1845）鄞邑姚燮聚珍版《玉枢经籥》（哈佛燕京图书馆藏，Wikimedia Commons 公版扫描本 drs 53690245）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0015_v1.pdf', 'range': [3, 80]},
                {'vol': 2, 'file': 'ZW0015_v2.pdf', 'range': [3, 80]},
                {'vol': 3, 'file': 'ZW0015_v3.pdf', 'range': [3, 87]},
                {'vol': 4, 'file': 'ZW0015_v4.pdf', 'range': [3, 91]},
                {'vol': 5, 'file': 'ZW0015_v5.pdf', 'range': [2, 91]},
                {'vol': 6, 'file': 'ZW0015_v6.pdf', 'range': [2, 80]},
            ],
        },
        # 2026-12-27 增补清海盐张谦（云槎）编《道家诗纪》稿本四册（存二十三卷，上海图书馆藏，Wikimedia Commons 公版扫描本）
        'ZW0241': {
            'name': '清张谦编《道家诗纪》稿本（上海图书馆藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0241_p1.pdf', 'range': [1, 189]},
                {'vol': 2, 'file': 'ZW0241_p2.pdf', 'range': [1, 189]},
                {'vol': 3, 'file': 'ZW0241_p3.pdf', 'range': [1, 189]},
                {'vol': 4, 'file': 'ZW0241_p4.pdf', 'range': [1, 36]},
            ],
        },
        # 2026-12-27 增补清道光二十二年（1842）京都重刊本《暗室灯》天地二册（CNTS-00047977003，单页）
        'ZW0199': {
            'name': '清道光二十二年（1842）京都重刊本《暗室灯》（韩国国立中央图书馆藏 CNTS-00047977003，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': False,
            'label': '第{v}册第{l}页',
            'parts': [
                {'vol': 1, 'file': 'ZW0199_cnts1.pdf', 'range': [2, 154]},
                {'vol': 2, 'file': 'ZW0199_cnts2.pdf', 'range': [2, 129]},
            ],
        },
        # 2026-12-27 增补明王穉登手录、清黄丕烈（士礼居）藏跋《玉笈金箱》全彩稿本（上海图书馆藏）
        'ZW0152': {
            'name': '明王穉登手录、清黄丕烈士礼居藏跋《玉笈金箱》稿本（上海图书馆藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0152.pdf', 'range': [2, 332]},
            ],
        },
        # 2026-12-27 增补清光绪三十二年（1906）成都二仙庵刻本《重刊道藏辑要》星集八《文昌帝君本传》（NCPSSD-71006295）
        'KR5I0083': {
            'name': '清光绪三十二年（1906）成都二仙庵刻本《重刊道藏辑要》（星集八，国家哲学社会科学文献中心藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'KR5I0083_71006295.pdf', 'range': [2, 14]},
            ],
        },
        # 2026-12-27 增补明广居堂家藏板《性命宗指》二卷二册（国家图书馆藏 NLC892-411999022459）
        'ZW0067': {
            'name': '明广居堂家藏板《性命宗指》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999022459）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0067_v1.pdf', 'range': [3, 40]},
                {'vol': 2, 'file': 'ZW0067_v2.pdf', 'range': [2, 38]},
            ],
        },
        # 2026-12-27 增补清道光间刊本《顶批金丹真传》二卷（傅金铨顶批，NCPSSD-71009464）
        'ZW0171': {
            'name': '清道光间刊本《顶批金丹真传》（国家哲学社会科学文献中心藏，Wikimedia Commons 公版扫描本 NCPSSD-71009464）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0171.pdf', 'range': [4, 74]},
            ],
        },
        # 2026-12-27 Batch 31: 11 部 Wave-4 公版扫描本（含元代宋德方《玄都宝藏》本 ZW0001、Shanghai、NCL 夷门广牍、NLC892、IOC.UTokyo）
        'ZW0190': {
            'name': '旧刊本《锦身机要三卷 明真玄要一卷》（上海图书馆藏，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0190.pdf', 'range': [1, 30]}],
        },
        'ZW0137': {
            'name': '清刻本《青羊万寿宫万字碑》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-412000001147-165623）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0137.pdf', 'range': [2, 25]}],
        },
        'ZW0132': {
            'name': '明《夷门广牍》本《韩仙传》（台湾国家图书馆藏，Wikimedia Commons 公版扫描本 NCL-15308-0073）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0132.pdf', 'range': [1, 26]}],
        },
        'ZW0210': {
            'name': '明内府抄本《太上正一飞神谒帝章法》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-412000000576-165455）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0210.pdf', 'range': [2, 19]}],
        },
        'OT0033': {
            'name': '清光绪二十四年（1898）刻本《中西普通书目表》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-312001057045-316400）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'OT0033.pdf', 'range': [2, 39]}],
        },
        'ZW0270': {
            'name': '《无上玉皇心印经》（李简易注本，东京大学东洋文化研究所藏，Wikimedia Commons 公版扫描本 IOC.UTokyo-008011）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0270.pdf', 'range': [3, 14]}],
        },
        'ZW0072': {
            'name': '明万历二十五年《夷门广牍》本《玉函秘典》（台湾国家图书馆藏，Wikimedia Commons 公版扫描本 NCL-15275-0020）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0072.pdf', 'range': [1, 24]}],
        },
        'ZW0071': {
            'name': '明《夷门广牍》本《逍遥子导引诀》（台湾国家图书馆藏，Wikimedia Commons 公版扫描本 NCL-15275-0022）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0071.pdf', 'range': [1, 9]}],
        },
        'ZW0211': {
            'name': '《斗母急告心章》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-412000001154-165267）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0211.pdf', 'range': [2, 13]}],
        },
        'ZW0001': {
            'name': '元刻《玄都宝藏》本《太清风露经》（宋德方等刊 1237–1244，中国国家图书馆藏，Wikimedia Commons 公版扫描本 ZHSY000673 原刻影叶）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0001.pdf', 'range': [5, 13]}],
        },
        'ZW0127': {
            'name': '明《夷门广牍》本《灵笈宝章》（台湾国家图书馆藏，Wikimedia Commons 公版扫描本 NCL-15275-0056）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0127.pdf', 'range': [1, 10]}],
        },
        # 2026-12-27 Batch 32: 14 部公版扫描本（含《真仙上乘》合刻 6 部、明《夷门广牍》3 部、Harvard drs OT0082、NCL、NLC892）
        'ZW0074': {
            'name': '明《夷门广牍》本《炼形内旨》（台湾国家图书馆藏，Wikimedia Commons 公版扫描本 NCL-15275-0019）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0074.pdf', 'range': [1, 10]}],
        },
        'ZW0073': {
            'name': '明《夷门广牍》本《金笥玄玄》（台湾国家图书馆藏，Wikimedia Commons 公版扫描本 NCL-15275-0021）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0073.pdf', 'range': [1, 16]}],
        },
        'ZW0030': {
            'name': '明《道言内外秘诀全书》本《地元真诀》（台湾国家图书馆藏，Wikimedia Commons 公版扫描本 NCL-09241-0021）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0030.pdf', 'range': [1, 20]}],
        },
        'ZW0069': {
            'name': '清刻本《金精直指注论》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999024745-43778）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0069.pdf', 'range': [2, 11]}],
        },
        'ZW0204': {
            'name': '明内府抄本《祈祷里社行移》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-412000001153-165021）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0204.pdf', 'range': [2, 18]}],
        },
        'ZW0051': {
            'name': '《真仙上乘》第二册所收《太上元玄心印镜》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75162）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0051.pdf', 'range': [32, 39]}],
        },
        'ZW0052': {
            'name': '《真仙上乘》第二册所收《授时历要法》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75162）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0051.pdf', 'range': [40, 45]}],
        },
        'ZW0062': {
            'name': '《真仙上乘》第五册所收《紫团真人丹经》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75306）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0064.pdf', 'range': [31, 48]}],
        },
        'ZW0063': {
            'name': '《真仙上乘》第五册所收《玄武赞》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75306）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0064.pdf', 'range': [48, 48]}],
        },
        'ZW0064': {
            'name': '《真仙上乘》第五册所收《金丹上乘龙虎交并返还口诀》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75306）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0064.pdf', 'range': [49, 60]}],
        },
        'ZW0065': {
            'name': '《真仙上乘》第五册所收《朱陵洞天青霞蒋真人金丹口诀》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75306）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0064.pdf', 'range': [60, 65]}],
        },
        'ZW0173': {
            'name': '《悟性穷原》（涵谷子著，国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-GBZX0301014464-272136）',
            'kind': 'multi_pdf',
            'faces': False,
            'label': '第{l}面',
            'parts': [{'vol': 1, 'file': 'ZW0173.pdf', 'range': [3, 48]}],
        },
        'ZW0239': {
            'name': '明《夷门广牍》本《鹤月瑶笙》（台湾国家图书馆藏，Wikimedia Commons 公版扫描本 NCL-15275-0101）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZW0239.pdf', 'range': [1, 77]}],
        },
        'OT0082': {
            'name': '明刊本《太上正一朝天百拜谢罪宝忏》（哈佛燕京图书馆藏，Wikimedia Commons 公版扫描本 Harvard drs 54241807，同册合装《高上玉皇本行集经卷中》）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'OT0082.pdf', 'range': [2, 148]}],
        },
        # 2026-12-27 Batch 33: 15 部公版扫描本（《真仙上乘》第 1/3/4 册合刻 11 部、《双梅景暗丛书》OT0158/159、ZW0154、ZW0203）
        'ZW0049': {
            'name': '《真仙上乘》第一册所收《渔庄录》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75161）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZXSC_v1.pdf', 'range': [2, 25]}],
        },
        'ZW0050': {
            'name': '《真仙上乘》第一册所收《太上老君金谷歌注解》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75161）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZXSC_v1.pdf', 'range': [25, 46]}],
        },
        'ZW0053': {
            'name': '《真仙上乘》第三册所收《太上玉函玄秘群书》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75212）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZXSC_v3.pdf', 'range': [23, 24]}],
        },
        'ZW0054': {
            'name': '《真仙上乘》第三册所收《太上玄秘玉华灵书》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75212）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZXSC_v3.pdf', 'range': [24, 27]}],
        },
        'ZW0055': {
            'name': '《真仙上乘》第三册所收《石室玉函秘藏太上玄镜》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75212）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZXSC_v3.pdf', 'range': [38, 42]}],
        },
        'ZW0056': {
            'name': '《真仙上乘》第三册所收《石室玉函秘藏上清玄格》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75212）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZXSC_v3.pdf', 'range': [43, 47]}],
        },
        'ZW0057': {
            'name': '《真仙上乘》第四册所收《太上玉函玄秘三清真录》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75260）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZXSC_v4.pdf', 'range': [2, 5]}],
        },
        'ZW0058': {
            'name': '《真仙上乘》第四册所收《太上玉函玄秘中黄秘诀》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75260）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZXSC_v4.pdf', 'range': [5, 7]}],
        },
        'ZW0059': {
            'name': '《真仙上乘》第四册所收《石室玉函玄秘西山群仙会真篇》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75260）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZXSC_v4.pdf', 'range': [7, 12]}],
        },
        'ZW0060': {
            'name': '《真仙上乘》第四册所收《石室玉函秘藏西山真人通玄记》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75260）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZXSC_v4.pdf', 'range': [13, 15]}],
        },
        'ZW0061': {
            'name': '《真仙上乘》第四册所收《六时行持法》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020547-75260）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [{'vol': 1, 'file': 'ZXSC_v4.pdf', 'range': [38, 42]}],
        },
        'OT0158': {
            'name': '清光绪丁未（1907）长沙叶德辉《双梅景闇丛书》刻本《素女经》（上海图书馆藏，Wikimedia Commons 公版扫描本 NLC511-027032013013515-17881）',
            'kind': 'multi_pdf',
            'faces': False,
            'label': '第{l}面',
            'parts': [{'vol': 1, 'file': 'NLC511_sm.pdf', 'range': [9, 29]}],
        },
        'OT0159': {
            'name': '清光绪丁未（1907）长沙叶德辉《双梅景闇丛书》刻本《洞玄子》（上海图书馆藏，Wikimedia Commons 公版扫描本 NLC511-027032013013515-17881）',
            'kind': 'multi_pdf',
            'faces': False,
            'label': '第{l}面',
            'parts': [{'vol': 1, 'file': 'NLC511_sm.pdf', 'range': [76, 84]}],
        },
        'ZW0154': {
            'name': '清光绪戊戌（1898）刻本《瀊熻易考》二卷（Wikimedia Commons 公版全彩扫描本 NCPSSD-71004993/71004994）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0154_1.pdf', 'range': [2, 74]},
                {'vol': 2, 'file': 'ZW0154_2.pdf', 'range': [2, 79]},
            ],
        },
        'ZW0203': {
            'name': '清宣统二年（1910）天津广善堂刻本《天律纲纪》二卷（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-GBZX0301011242-255573/255574）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0203_1.pdf', 'range': [2, 57]},
                {'vol': 2, 'file': 'ZW0203_2.pdf', 'range': [2, 61]},
            ],
        },
        # 2026-12-27 Batch 34: 3 部公版扫描本（ZW0244 西泠仙咏、ZW0247 修真宝传、OT0030 古今算学丛书编目）
        'ZW0244': {
            'name': '清道光丁亥（1827）西湖怀仙阁藏板本《西泠仙咏》（Wikimedia Commons 公版扫描本 File:西泠仙詠 - 清 (1821-1850).pdf）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0244_alt.pdf', 'range': [2, 130]},
            ],
        },
        'ZW0247': {
            'name': '清刻本《修真宝传》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-GBZX0301010537-249847/249848/249914）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0247_1.pdf', 'range': [2, 32]},
                {'vol': 2, 'file': 'ZW0247_2.pdf', 'range': [2, 31]},
                {'vol': 3, 'file': 'ZW0247_3.pdf', 'range': [2, 28]},
            ],
        },
        'OT0030': {
            'name': '清光绪二十四年（1898）算学书局石印本《若水斋古今算学书录》八卷（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-002318246-315351/315350/315353/315352）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0030_1.pdf', 'range': [3, 67]},
                {'vol': 2, 'file': 'OT0030_2.pdf', 'range': [2, 54]},
                {'vol': 3, 'file': 'OT0030_3.pdf', 'range': [3, 53]},
                {'vol': 4, 'file': 'OT0030_4.pdf', 'range': [2, 55]},
            ],
        },
        # 2026-12-27 Batch 35: ZW0068《玄宗印古》明崇祯庚辰（1640）琴川凌氏刊本
        'ZW0068': {
            'name': '明崇祯庚辰（1640）琴川凌氏刊本《玄宗印古》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999024563-68203）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0068_b35.pdf', 'range': [2, 42]},
            ],
        },
        # 2026-12-27 Batch 36: OT0121《增补玉匣记》清光绪六年（1880）扫叶山房藏板（Internet Archive 20241205_20241205_0310）
        'OT0121': {
            'name': '清光绪六年（1880）扫叶山房藏板《绘图增广玉匣记》（Internet Archive 20241205_20241205_0310，Google Books 公版扫描）',
            'kind': 'multi_pdf',
            'faces': False,
            'label': '第{l}页',
            'parts': [
                {'vol': 1, 'file': '../ia_b36/OT0121_ia.pdf', 'range': [14, 203], 'skip_pages': [128, 129, 130, 131, 169]},
            ],
        },
        # 2026-12-27 Batch 38: ZW0120《阴骘文图证》卷上（清道光甲辰刊、同治九年待鹤斋重刊本）
        'ZW0120': {
            'name': '清道光甲辰（1844）刊、同治九年（1870）待鹤斋重刊本《阴骘文图证》卷上（Wikimedia Commons 公版扫描本 CNTS-00115843112）',
            'kind': 'multi_pdf',
            'faces': False,
            'label': '第{l}页',
            'parts': [
                {'vol': 1, 'file': '../commons_b38/ZW0120_yinzhitu.pdf', 'range': [32, 146]},
            ],
        },
        # 2026-12-27 Batch 38: ZW0235《穹窿山志》（民国三十二年重印全彩木刻本，四册）
        'ZW0235': {
            'name': '民国三十二年（1943）重印刻本《穹窿山志》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC403-312001072080）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b38/ZW0235_1.pdf', 'range': [2, 51]},
                {'vol': 2, 'file': '../commons_b38/ZW0235_2.pdf', 'range': [1, 22]},
                {'vol': 3, 'file': '../commons_b38/ZW0235_3.pdf', 'range': [1, 40]},
                {'vol': 4, 'file': '../commons_b38/ZW0235_4.pdf', 'range': [1, 3]},
            ],
        },
        # 2026-12-27 Batch 38: ZW0259《新刻修真秘要》（明正德十年王蔡序、钱塘胡文焕校刻本，二册）
        'ZW0259': {
            'name': '明刻《格致丛书》本《新刻修真秘要》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999031300）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b38/ZW0259_1.pdf', 'range': [3, 29]},
                {'vol': 2, 'file': '../commons_b38/ZW0259_2.pdf', 'range': [2, 30]},
            ],
        },
        # 2026-12-27 Batch 39: ZW0029《还金术》明万历彭好古《道言内外秘诀全书》第16册
        'ZW0029': {
            'name': '明万历圣益斋刻《道言内外秘诀全书》第十六册《还金术》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999032202-150648）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b39/DY_v16.pdf', 'range': [25, 32]},
            ],
        },
        # 2026-12-27 Batch 39: ZW0031《答论神丹书》明万历彭好古《道言内外秘诀全书》第16册
        'ZW0031': {
            'name': '明万历圣益斋刻《道言内外秘诀全书》第十六册《答论神丹书》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999032202-150648）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b39/DY_v16.pdf', 'range': [48, 59]},
            ],
        },
        # 2026-12-28 Batch 40: ZW0027《火莲经》明万历彭好古《道言内外秘诀全书》第10册
        'ZW0027': {
            'name': '明万历圣益斋刻《道言内外秘诀全书》第十册《火莲经》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999032202）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b39/DY_v10.pdf', 'range': [24, 28]},
            ],
        },
        # 2026-12-28 Batch 40: ZW0248《列仙酒牌》清咸丰四年萧山蔡照初刻本（任熊绘、蔡照初镌）
        'ZW0248': {
            'name': '清咸丰四年（1854）萧山蔡照初刻本《列仙酒牌》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999028637-160337）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b38/ZW0248_liexianjiupai.pdf', 'range': [2, 56]},
            ],
        },
        # 2026-12-28 Batch 40: ZW0129《群仙集》（《全真群仙集》）明成化十九年癸卯（1483）御制序刊插图本五册（按原文次序 4→1→2→5→3 编排）
        'ZW0129': {
            'name': '明成化十九年癸卯（1483）御制序刊插图本《全真群仙集》五册（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999020530）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 4, 'file': '../commons_b40/ZW0129_4.pdf', 'range': [2, 25]},
                {'vol': 1, 'file': '../commons_b40/ZW0129_1.pdf', 'range': [2, 26], 'skip_pages': [4]},
                {'vol': 2, 'file': '../commons_b40/ZW0129_2.pdf', 'range': [2, 31]},
                {'vol': 5, 'file': '../commons_b40/ZW0129_5.pdf', 'range': [2, 38]},
                {'vol': 3, 'file': '../commons_b40/ZW0129_3.pdf', 'range': [2, 17]},
            ],
        },
        # 2026-12-28 Batch 41: ZW0028《古文参同契笺注》明万历圣益斋刻《道言内外秘诀全书》第十二册
        'ZW0028': {
            'name': '明万历圣益斋刻《道言内外秘诀全书》第十二册《古文参同契笺注》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999032202）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b39/DY_v12.pdf', 'range': [2, 43]},
            ],
        },
        # 2026-12-28 Batch 41: ZW0237《陈眉公订正黄帝祠额解》明刻本（台湾「国家图书馆」藏 NCL-15308-0091，已还原第 12–14 跨页错叶）
        'ZW0237': {
            'name': '明刻本《陈眉公订正黄帝祠额解》（台湾「国家图书馆」藏，Wikimedia Commons 公版扫描本 NCL-15308-0091，已正错叶）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b41/ZW0237_repaired.pdf', 'range': [1, 16]},
            ],
        },
        # 2026-12-28 Batch 42: ZW0209《天罡玄秘都雷法》旧钞本（国家图书馆藏 NLC892-412000000573-161983）
        'ZW0209': {
            'name': '旧钞本《天罡玄秘都雷法》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-412000000573-161983）',
            'kind': 'multi_pdf',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b42/ZW0209_tiangang.pdf', 'range': [2, 14]},
            ],
        },
        # 2026-12-28 Batch 42: ZW0167《听心斋客问》民国二十五年商务印书馆《丛书集成初编》排印《宝颜堂秘笈》本
        'ZW0167': {
            'name': '民国二十五年（1936）商务印书馆《丛书集成初编》本《听心斋客问》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC416-06jh007336-1954）',
            'kind': 'multi_pdf',
            'faces': False,
            'label': '第{l}页',
            'parts': [
                {'vol': 1, 'file': '../commons_b42/ZW0167_tingxinzhai_b.pdf', 'range': [5, 18]},
            ],
        },
        # 2026-12-28 Batch 42: OT0007《乩仙偶录》清钞本（南京图书馆藏 NJlib-3012189-0001，已裁黑边色卡）
        'OT0007': {
            'name': '清钞本《养心书屋乩仙偶录》（南京图书馆藏，Wikimedia Commons 公版扫描本 NJlib-3012189-0001，已裁黑边色卡）',
            'kind': 'multi_pdf',
            'faces': False,
            'label': '第{l}页',
            'parts': [
                {'vol': 1, 'file': '../commons_b42/OT0007_clean.pdf', 'range': [1, 60], 'skip_pages': (10, 32, 40, 52)},
            ],
        },
        # 2026-12-28 Batch 43: ZW0070《胎息经疏略》与 ZW0166《南岳遇师本末》（《丛书集成初编》0684 公版扫描）
        'ZW0070': {
            'name': '民国二十五年（1936）商务印书馆《丛书集成初编》本《胎息经疏略》（第 0684 册，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': False,
            'label': '第{l}页',
            'parts': [
                {'vol': 1, 'file': '../commons_b43/ZW0070_csjc0684.pdf', 'range': [1, 2]},
            ],
        },
        'ZW0166': {
            'name': '民国二十五年（1936）商务印书馆《丛书集成初编》本《南岳遇师本末》（第 0684 册，Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': False,
            'label': '第{l}页',
            'parts': [
                {'vol': 1, 'file': '../commons_b43/ZW0166_csjc0684.pdf', 'range': [1, 8]},
            ],
        },
        # 2026-12-28 Batch 45: OT0004《清微金箓祝延万寿好事三昼夜科》南京图书馆藏朱笔句读旧钞本 NJlib-0131861-0001..0009（全 9 册，414 叶面，已裁黑边色卡）
        'OT0004': {
            'name': '旧钞本《清微金箓祝延万寿好事三昼夜科》（南京图书馆藏朱笔句读本，Wikimedia Commons 公版扫描本 NJlib-0131861-0001..0009，已裁黑边色卡）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': False,
            'label': '第{v}册第{l}页',
            'parts': [
                {'vol': 1, 'file': '../commons_b45/OT0004_v1_clean.pdf', 'range': [1, 57]},
                {'vol': 2, 'file': '../commons_b45/OT0004_v2_clean.pdf', 'range': [1, 32]},
                {'vol': 3, 'file': '../commons_b45/OT0004_v3_clean.pdf', 'range': [1, 58]},
                {'vol': 4, 'file': '../commons_b45/OT0004_v4_clean.pdf', 'range': [1, 52]},
                {'vol': 5, 'file': '../commons_b45/OT0004_v5_clean.pdf', 'range': [1, 40]},
                {'vol': 6, 'file': '../commons_b45/OT0004_v6_clean.pdf', 'range': [1, 52]},
                {'vol': 7, 'file': '../commons_b45/OT0004_v7_clean.pdf', 'range': [1, 59]},
                {'vol': 8, 'file': '../commons_b45/OT0004_v8_clean.pdf', 'range': [1, 34]},
                {'vol': 9, 'file': '../commons_b45/OT0004_v9_clean.pdf', 'range': [1, 30]},
            ],
        },
        # 2026-12-28 Batch 46: ZW0168《金丹大要玄学正宗》明刻《金丹正理大全》本（台湾「国家图书馆」藏 NCL-09236-0006，51 跨页 101 叶面，已裁色卡黑边）
        'ZW0168': {
            'name': '明刻《金丹正理大全·玄学正宗》（台湾「国家图书馆」藏，Wikimedia Commons 公版扫描本 NCL-09236-0006，已裁色卡黑边）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b46/ZW0168_clean.pdf', 'range': [1, 53], 'skip_pages': (28, 36)},
            ],
        },
        # 2026-12-28 Batch 47: ZW0162《仙佛合宗语录》清书业堂梓四册配本（国家图书馆藏 NLC892-GBZX0301013772-270900..03，225 跨页 450 半叶面）
        'ZW0162': {
            'name': '清书业堂梓四册配本《仙佛合宗语录》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-GBZX0301013772-270900..03）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b47/XF_v1.pdf', 'range': [3, 61]},
                {'vol': 2, 'file': '../commons_b47/XF_v2.pdf', 'range': [2, 61]},
                {'vol': 3, 'file': '../commons_b47/XF_v3.pdf', 'range': [2, 51]},
                {'vol': 4, 'file': '../commons_b47/XF_v4.pdf', 'range': [2, 57]},
            ],
        },
        # 2026-12-28 Batch 48: ZW0262《太上十三经注解》清道光刊本三册（NCPSSD-71005063..65，裁除黑边后 155 跨页 310 半叶面）
        'ZW0262': {
            'name': '清道光刊本《太上十三经注》（Wikimedia Commons 公版扫描本 NCPSSD-71005063..65，已裁黑边）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b48/T13_v1_clean.pdf', 'range': [1, 51]},
                {'vol': 2, 'file': '../commons_b48/T13_v2_clean.pdf', 'range': [1, 48]},
                {'vol': 3, 'file': '../commons_b48/T13_v3_clean.pdf', 'range': [1, 56]},
            ],
        },
        # 2026-12-28 Batch 49: ZW0205 / ZW0212 / ZW0142（国家图书馆藏旧钞本与清光绪己卯刻本，共 96 跨页 192 半叶面）
        'ZW0205': {
            'name': '旧钞本《祈祷家书立限便宜檄》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-412000001161-224883）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b49_gems/ZW0205.pdf', 'range': [2, 16]},
            ],
        },
        'ZW0212': {
            'name': '旧钞本《太乙三山木郎祈雨神咒》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-412000000574-162688）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b49_gems/ZW0212.pdf', 'range': [2, 11]},
            ],
        },
        'ZW0142': {
            'name': '清光绪己卯（1879）京都永盛斋刻本《吕祖三品经》（国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-GBZX0301013853-270986）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b49_gems/ZW0142.pdf', 'range': [3, 73]},
            ],
        },
        # 2026-12-28 Batch 50: ZW0175《养生编》（国家图书馆藏海昌观复堂旧钞本，24 跨页 48 半叶面）
        'ZW0175': {
            'name': '清旧钞本《养生编》（海昌观复堂辑，国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-411999023629-44000）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b50/ZW0175.pdf', 'range': [2, 25]},
            ],
        },
        # 2026-12-28 Batch 50: OT0032《国朝耆献类征初编总目》（国家图书馆藏全彩刻本 NLC892-312001056900-316988，267 跨页 534 半叶面）
        'OT0032': {
            'name': '清光绪刻本《国朝耆献类征初编总目》（李桓辑，国家图书馆藏，Wikimedia Commons 公版扫描本 NLC892-312001056900-316988）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b50/OT0032.pdf', 'range': [3, 269]},
            ],
        },
        # 2026-12-29 Batch 51: OT0157《洗髓经》（清道光三年市隐斋藏板，济一子傅金铨较刊，23 单面 p87–p109）
        'OT0157': {
            'name': '清道光三年市隐斋藏板《易筋经·洗髓经》（傅金铨较刊，Wikimedia Commons 公版扫描本 SSID-13617977）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': False,
            'label': '第{l}面',
            'parts': [
                {'vol': 1, 'file': '../commons_b51/OT0157_SSID13617977.pdf', 'range': [87, 109]},
            ],
        },
        # 2026-12-29 Batch 51: OT0016《玉历钞传警世》（北京中央刻经院《玉历宝钞劝世文》，剔除现代出版广告叶，112 单页 p5–p116）
        'OT0016': {
            'name': '民国三十二年北京中央刻经院印本《玉历宝钞劝世文》（Wikimedia Commons 公版扫描本 NLC416-06jh003594-76479）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': False,
            'label': '第{l}页',
            'parts': [
                {'vol': 1, 'file': '../commons_b51/OT0016_NLC416.pdf', 'range': [5, 116]},
            ],
        },
        # 2026-12-29 Batch 52: ZW0194《太上宝筏图说》（清光绪壬辰 1892 鸿文书局石印全八册孝第忠信礼义廉耻，1,047 单面）
        'ZW0194': {
            'name': '清光绪壬辰（1892）上海仁济善堂鸿文书局石印本《太上宝筏图说》全八册（Wikimedia Commons 公版扫描本 SSID-13464103..13463898）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': False,
            'label': '第{v}册第{l}面',
            'parts': [
                {'vol': 1, 'file': '../commons_b51/ZW0194_1xiao.pdf',  'range': [3, 132]},
                {'vol': 2, 'file': '../commons_b51/ZW0194_2di.pdf',    'range': [3, 139]},
                {'vol': 3, 'file': '../commons_b51/ZW0194_3zhong.pdf', 'range': [3, 130]},
                {'vol': 4, 'file': '../commons_b51/ZW0194_4xin.pdf',   'range': [3, 134]},
                {'vol': 5, 'file': '../commons_b51/ZW0194_5li.pdf',    'range': [3, 134]},
                {'vol': 6, 'file': '../commons_b51/ZW0194_6yi.pdf',    'range': [3, 130]},
                {'vol': 7, 'file': '../commons_b51/ZW0194_7lian.pdf',  'range': [3, 142]},
                {'vol': 8, 'file': '../commons_b51/ZW0194_8chi.pdf',   'range': [3, 122]},
            ],
        },
        # 2026-12-29 Batch 53: ZW0180《祝由医学十三科》（民国元年上海江东书局石印本《轩辕碑记医学祝由十三科》，46 单面 p2–p47）
        'ZW0180': {
            'name': '民国元年（1912）上海江东书局石印本《轩辕碑记医学祝由十三科》（Wikimedia Commons 公版扫描本 SSID-12662220）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': False,
            'label': '第{l}面',
            'parts': [
                {'vol': 1, 'file': '../commons_b53/ZW0180_ssid12662220.pdf', 'range': [2, 47]},
            ],
        },
        # 2026-12-29 Batch 54: ZW0215《钦定太常寺则例》（节录七卷：卷99/100/101/106/107/108/109，188 跨页 376 半叶面）
        'ZW0215': {
            'name': '清官修刻本《钦定太常寺则例》（节录七卷，台湾「国家图书馆」藏 213.22 04575，Wikimedia Commons 公版扫描本 NCL-04575 3）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{v}卷第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b54/NCL_04575_3.pdf', 'range': [82, 101]},
                {'vol': 2, 'file': '../commons_b54/NCL_04575_3.pdf', 'range': [103, 122]},
                {'vol': 3, 'file': '../commons_b54/NCL_04575_3.pdf', 'range': [123, 141]},
                {'vol': 4, 'file': '../commons_b54/NCL_04575_3.pdf', 'range': [199, 232]},
                {'vol': 5, 'file': '../commons_b54/NCL_04575_3.pdf', 'range': [233, 266]},
                {'vol': 6, 'file': '../commons_b54/NCL_04575_3.pdf', 'range': [267, 298]},
                {'vol': 7, 'file': '../commons_b54/NCL_04575_3.pdf', 'range': [299, 327]},
            ],
        },
        # 2026-12-29 Batch 55: OT0156《归藏（辑佚本）》（清同治十三年娜嬛馆补校《玉函山房辑佚书（二）》p32–p79，48 单面）
        'OT0156': {
            'name': '清同治十三年（1874）娜嬛馆补校《玉函山房辑佚书·经编易类》刻本（Internet Archive 公版扫描本 02097568.cn）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': False,
            'label': '第{l}面',
            'parts': [
                {'vol': 1, 'file': '../commons_b55/IA_02097568_yhsf2.pdf', 'range': [32, 79]},
            ],
        },
        # 2026-12-29 Batch 56: ZW0117《顶批上阳子原注参同契》（明姚汝循校刊《古文参同契分节解》，NCPSSD-71009461 净版 p1–p98，98 跨页 196 半叶面）
        'ZW0117': {
            'name': '明万历姚汝循校刊《古文参同契分节解》（国家哲学社会科学文献中心藏，Wikimedia Commons 公版扫描本 NCPSSD-71009461）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../commons_b56/ZW0117_clean.pdf', 'range': [1, 98]},
            ],
        },
        # 2026-12-29 Batch 57: ZW0131《轩辕黄帝传》（清嘉庆《宛委别藏》影抄本，净版 p1–p98，98 单面，含阮元提要）
        'ZW0131': {
            'name': '清嘉庆《宛委别藏》影抄本《轩辕黄帝传》（附阮元《四库未收书提要》，Wikimedia Commons 公版扫描本 宛委別藏 097）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': False,
            'label': '第{l}面',
            'parts': [
                {'vol': 1, 'file': '../commons_b57/ZW0131_clean.pdf', 'range': [1, 98]},
            ],
        },
        # 2026-12-29 Batch 59: OT0180《悟真篇集註》（清康熙仇兆鳌集补，NCPSSD-71009474..76 净版三册 190 跨页）
        'OT0180': {
            'name': '清康熙间仇兆鳌（知几子）集补刊本《悟真篇集註》（国家哲学社会科学文献中心藏，Wikimedia Commons 公版扫描本 NCPSSD-71009474–71009476）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../ncpssd_b58/OT0180_v1_clean.pdf', 'range': [1, 64]},
                {'vol': 2, 'file': '../ncpssd_b58/OT0180_v2_clean.pdf', 'range': [1, 65]},
                {'vol': 3, 'file': '../ncpssd_b58/OT0180_v3_clean.pdf', 'range': [1, 61]},
            ],
        },
        # 2026-12-29 Batch 60: OT0181《阴符经解》（明焦竑撰、万历辛丑顾起元引，东京大学藏森鸥外 1918 手校本，8 跨页）
        'OT0181': {
            'name': '明万历刊本《阴符经解》（东京大学综合图书馆藏森鸥外旧藏手校本，Internet Archive ogai-deda1725）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../ia_b59/OT0181_clean.pdf', 'range': [1, 8]},
            ],
        },
        # 2026-12-29 Batch 61: ZW0032《玄机通》（明隆庆《百陵学山》本鳞号，CNTS-00047976251 v10 p2–p9，8 单面）
        'ZW0032': {
            'name': '明隆庆王文禄辑刊《百陵学山》本《玄机通》（韩国国立中央图书馆藏，Wikimedia Commons 公版扫描本 CNTS-00047976251 第 10 册）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': False,
            'label': '第{l}面',
            'parts': [
                {'vol': 1, 'file': '../commons_b61/ZW0032_clean.pdf', 'range': [1, 8]},
            ],
        },
        # 2026-12-29 Batch 61: ZW0033《天仙真诀》（明隆庆《百陵学山》本吊号，CNTS-00047976251 v14 p92–p101，10 单面）
        'ZW0033': {
            'name': '明隆庆王文禄辑刊《百陵学山》本《天仙真诀》（韩国国立中央图书馆藏，Wikimedia Commons 公版扫描本 CNTS-00047976251 第 14 册）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': False,
            'label': '第{l}面',
            'parts': [
                {'vol': 1, 'file': '../commons_b61/ZW0033_clean.pdf', 'range': [1, 10]},
            ],
        },
        # 2026-12-29 Batch 62: ZW0098《玄谭全集》卷二附录（明万历二十六年重锓本《玄譚》，日本国立公文书馆 1078674 / 子237-0007，CC0，10 跨页）
        'ZW0098': {
            'name': '明万历二十六年（1598）重锓本《玄譚》（日本国立公文书馆内阁文库藏，1078674 / 子237-0007，CC0）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': True,
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': '../naj_b62/ZW0098_naj_clean.pdf', 'range': [1, 10]},
            ],
        },
        # 2026-12-29 Batch 63: OT0182《广成子疏略》（明隆庆《百陵学山》巨号，CNTS-00047976251 v8 p36–p55，20 单面）
        'OT0182': {
            'name': '明隆庆王文禄辑刊《百陵学山》本《广成子疏略》（韩国国立中央图书馆藏，Wikimedia Commons 公版扫描本 CNTS-00047976251 第 8 册）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': False,
            'label': '第{l}面',
            'parts': [
                {'vol': 1, 'file': '../commons_b63/OT0182_clean.pdf', 'range': [1, 20]},
            ],
        },
        # 2026-12-29 Batch 63: OT0183《阴符经疏略》（明隆庆《百陵学山》阙号，CNTS-00047976251 v8 p56–p77，22 单面）
        'OT0183': {
            'name': '明隆庆王文禄辑刊《百陵学山》本《阴符经疏略》（韩国国立中央图书馆藏，Wikimedia Commons 公版扫描本 CNTS-00047976251 第 8 册）',
            'kind': 'multi_pdf',
            'source': 'db',
            'faces': False,
            'label': '第{l}面',
            'parts': [
                {'vol': 1, 'file': '../commons_b63/OT0183_clean.pdf', 'range': [1, 22]},
            ],
        },
        # 2026-12-26 增补 OT0133《梵音斗科》清雍正时期四色套印刊本（Wikimedia Commons 公版扫描本，SHA-1 99bb64df49867436c21da1c0a19317b57e3904e6）
        'OT0133': {
            'name': '清雍正间四色套印刊本《梵音斗科》（Wikimedia Commons 公版扫描本）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0133_梵音斗科.pdf', 'range': (5, 82), 'skip_pages': (44, 45, 46, 47, 48, 49)},
                {'vol': 2, 'file': 'OT0133_梵音斗科.pdf', 'range': (89, 167), 'skip_pages': (128, 129, 130, 131, 132, 133)},
            ],
        },
        # 2026-12-26 增补 OT0155《御製周顛僊人傳》明《紀錄彙編》卷六刻本（Wikimedia Commons 公版扫描本 NCL-15264-0006）
        'OT0155': {
            'name': '明《纪录汇编》卷六刻本《御制周颠仙人传》（Wikimedia Commons 公版扫描本 NCL-15264-0006）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0155_NCL_15264.pdf', 'range': (1, 7)},
            ],
        },
        # 2026-12-26 增补 OT0175《庄子内篇注》明天启元年姑苏毗耶室刻本（Wikimedia Commons 公版扫描本 NLC892-158543，SHA-1 20a2bfefd5ccd557d3382bc2b2c66e93890a2d69；跳过重拍 p12/p128 及缺叶占位 p154）
        'OT0175': {
            'name': '明天启元年姑苏毗耶室刻本《庄子内篇注》（Wikimedia Commons 公版扫描本 NLC892-158543）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0175_NLC892_158543.pdf', 'range': (3, 156), 'skip_pages': (12, 128, 154)},
            ],
        },
        # 2026-12-26 增补 OT0118《太上感应篇直讲》民国十七年排印本（Wikimedia Commons 公版扫描本 NLC511-13056608-69054，SHA-1 b95c99b8d99bdfcf546de9c32d7d8857d01fe6f7）
        'OT0118': {
            'name': '民国十七年排印本《太上感应篇直讲》（Wikimedia Commons 公版扫描本 NLC511-13056608-69054）',
            'kind': 'multi_pdf',
            'faces': False,
            'source': 'db',
            'label': '第{l}页',
            'parts': [
                {'vol': 1, 'file': 'OT0118_NLC511_69054.pdf', 'range': (2, 87), 'skip_pages': tuple(range(5, 28))},
            ],
        },
        # 2026-12-26 增补 OT0122《洞冥宝记》民国十八年己巳岁印行本（Wikimedia Commons 公版扫描本 SSID-13717785，SHA-1 96e5361dbf69aa0fcaf9914994f9394b79eafa96）
        'OT0122': {
            'name': '民国十八年己巳岁印行本《洞冥宝记》（Wikimedia Commons 公版扫描本 SSID-13717785）',
            'kind': 'multi_pdf',
            'faces': False,
            'source': 'db',
            'label': '第{l}页',
            'parts': [
                {'vol': 1, 'file': 'OT0122_SSID_13717785.pdf', 'range': (3, 450), 'skip_pages': (76, 112, 160, 248, 338, 390)},
            ],
        },
        # 2026-12-26 增补 OT0123《八仙得道传》民国二十年（1931）天然书局初版八册（Wikimedia Commons 公版扫描本 NLC511，跳过封面/序目/封底及 55 处章末空白页）
        'OT0123': {
            'name': '民国二十年天然书局初版《八仙得道传》（Wikimedia Commons 公版扫描本 NLC511）',
            'kind': 'multi_pdf',
            'faces': False,
            'source': 'db',
            'label': '第{v}册第{l}页',
            'parts': [
                {'vol': 1, 'file': 'OT0123_v1.pdf', 'range': (12, 205), 'skip_pages': (29, 45, 79, 111, 127, 173, 191, 205)},
                {'vol': 2, 'file': 'OT0123_v2.pdf', 'range': (4, 191), 'skip_pages': (23, 35, 67, 103, 179)},
                {'vol': 3, 'file': 'OT0123_v3.pdf', 'range': (4, 181), 'skip_pages': (17, 45, 61, 75, 103, 117, 133)},
                {'vol': 4, 'file': 'OT0123_v4.pdf', 'range': (4, 183), 'skip_pages': (47, 63, 79, 127, 141, 155, 171)},
                {'vol': 5, 'file': 'OT0123_v5.pdf', 'range': (4, 243), 'skip_pages': (21, 37, 85, 115, 147, 161, 177, 225)},
                {'vol': 6, 'file': 'OT0123_v6.pdf', 'range': (4, 199), 'skip_pages': (19, 53, 87, 107, 123, 199)},
                {'vol': 7, 'file': 'OT0123_v7.pdf', 'range': (4, 213), 'skip_pages': (21, 37, 79, 97, 113, 147, 179, 213)},
                {'vol': 8, 'file': 'OT0123_v8.pdf', 'range': (5, 206), 'skip_pages': (40, 58, 76, 94, 144, 176)},
            ],
        },
        # 2026-12-26 增补 ZW0023《华阳金仙证论》哈佛燕京图书馆藏清嘉庆四年（1799）补刊本（乾隆癸丑原刻，全彩跨页 faces:true，SHA-1 见 commons_batch2_meta）
        'ZW0023': {
            'name': '清嘉庆四年补刊本《华阳金仙证论》（哈佛燕京图书馆藏，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0023_v1.pdf', 'range': (3, 30)},
                {'vol': 2, 'file': 'ZW0023_v2.pdf', 'range': (3, 31)},
                {'vol': 3, 'file': 'ZW0023_v3.pdf', 'range': (3, 25)},
            ],
        },
        # 2026-12-26 增补 ZW0022《慧命经》哈佛燕京图书馆藏清嘉庆四年（1799）补刊本（乾隆甲寅原序，全彩跨页 faces:true，含 8 幅内丹木刻图）
        'ZW0022': {
            'name': '清嘉庆四年补刊本《慧命经》（哈佛燕京图书馆藏，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0022_v1.pdf', 'range': (3, 20)},
                {'vol': 2, 'file': 'ZW0022_v2.pdf', 'range': (3, 30)},
                {'vol': 3, 'file': 'ZW0022_v3.pdf', 'range': (3, 24)},
            ],
        },
        # 2026-12-26 增补 ZW0035《昆阳子龙门心法》清同治十年（1871）白云观藏板（NCPSSD / Wikimedia Commons 公版全彩跨页 faces:true）
        'ZW0035': {
            'name': '清同治十年白云观藏板《龙门心法》（NCPSSD，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0035_v1.pdf', 'range': (3, 62)},
                {'vol': 2, 'file': 'ZW0035_v2.pdf', 'range': (3, 59)},
            ],
        },
        # 2026-12-26 增补 OT0017《南宋初河北新道教考》民国三十年（1941）北平辅仁大学原刊铅印本（Wikimedia Commons NLC416-05jh000036-483，SHA-1 05c555c1ed008b6cef6d448669784d06fa2eba87）
        'OT0017': {
            'name': '民国三十年北平辅仁大学原刊本《南宋初河北新道教考》（Wikimedia Commons 公版扫描本）',
            'kind': 'pdf',
            'file': 'OT0017_NLC416_483.pdf',
            'url': 'https://upload.wikimedia.org/wikipedia/commons/0/00/NLC416-05jh000036-483_%E5%8D%97%E5%AE%8B%E5%88%9D%E6%B2%B3%E5%8C%97%E6%96%B0%E9%81%93%E6%95%99%E8%80%83.pdf?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=original',
            'sha1': '05c555c1ed008b6cef6d448669784d06fa2eba87',
            'label': '第{n}页',
            'source': 'db',
        },
        # 2026-12-26 增补 ZW0250《性命圭旨》栋鄂堂藏板全四册（Harvard-Yenching drs 53691835，Wikimedia Commons 公版全彩跨页 faces:true，含 51 幅原刻内丹图示）
        'ZW0250': {
            'name': '栋鄂堂藏板《性命双修万神圭旨》（Harvard-Yenching / Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'ZW0250_v1.pdf', 'range': (3, 53)},
                {'vol': 2, 'file': 'ZW0250_v2.pdf', 'range': (2, 58)},
                {'vol': 3, 'file': 'ZW0250_v3.pdf', 'range': (2, 43)},
                {'vol': 4, 'file': 'ZW0250_v4.pdf', 'range': (2, 33), 'skip_pages': (24,)},
            ],
        },
        # 2026-12-26 增补 ZW0253《神室八法》清光绪六年上海翼化堂藏版《道书十二种》第13册（NCPSSD-71009441，Wikimedia Commons 公版全彩跨页 faces:true）
        'ZW0253': {
            'name': '清光绪六年上海翼化堂藏版《神室八法》（NCPSSD，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v13.pdf', 'range': (3, 18)},
            ],
        },
        # 2026-12-26 增补 ZW0252《修真辨难》清光绪六年上海翼化堂藏版《道书十二种》第11-12册（NCPSSD-71009439/40，Wikimedia Commons 公版全彩跨页 faces:true）
        'ZW0252': {
            'name': '清光绪六年上海翼化堂藏版《修真辨难》（NCPSSD，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v11.pdf', 'range': (3, 55)},
                {'vol': 2, 'file': 'DS12_v12.pdf', 'range': (2, 49)},
            ],
        },
        # 2026-12-26 增补 ZW0264《指南针》（七卷全辑）清光绪六年上海翼化堂藏版《道书十二种》第4、13、14、18册（NCPSSD，Wikimedia Commons 公版全彩跨页 faces:true）
        'ZW0264': {
            'name': '清光绪六年上海翼化堂藏版《指南针》七卷（NCPSSD《道书十二种》，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{v}部第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v04.pdf', 'range': (9, 72), 'skip_pages': (27,)},
                {'vol': 2, 'file': 'DS12_v13.pdf', 'range': (19, 39)},
                {'vol': 3, 'file': 'DS12_v14.pdf', 'range': (2, 37)},
                {'vol': 4, 'file': 'DS12_v18.pdf', 'range': (3, 49)},
            ],
        },
        # 2026-12-26 增补 ZW0045《指玄访道篇》清光绪六年上海翼化堂藏版《道书十二种》第4册（NCPSSD-71009432，Wikimedia Commons 公版全彩跨页 faces:true）
        'ZW0045': {
            'name': '清光绪六年上海翼化堂藏版《指玄访道篇》（NCPSSD《道书十二种》，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v04.pdf', 'range': (7, 9)},
            ],
        },
        # 2026-12-26 增补 ZW0048《会心外集》清光绪六年上海翼化堂藏版《道书十二种》第5-6册（NCPSSD-71009433/34，Wikimedia Commons 公版全彩跨页 faces:true）
        'ZW0048': {
            'name': '清光绪六年上海翼化堂藏版《会心外集》（NCPSSD《道书十二种》，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v05.pdf', 'range': (3, 37)},
                {'vol': 2, 'file': 'DS12_v06.pdf', 'range': (2, 36)},
            ],
        },
        # 2026-12-26 增补 ZW0039《象言破疑》清光绪六年上海翼化堂藏版《道书十二种》第9册（NCPSSD-71009437，Wikimedia Commons 公版全彩跨页 faces:true）
        'ZW0039': {
            'name': '清光绪六年上海翼化堂藏版《象言破疑》（NCPSSD《道书十二种》，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v09.pdf', 'range': (3, 76)},
            ],
        },
        # 2026-12-26 增补 ZW0040《通关文》清光绪六年上海翼化堂藏版《道书十二种》第7-8册（NCPSSD-71009435/36，Wikimedia Commons 公版全彩跨页 faces:true）
        'ZW0040': {
            'name': '清光绪六年上海翼化堂藏版《通关文》（NCPSSD《道书十二种》，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'faces': True,
            'source': 'db',
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'DS12_v07.pdf', 'range': (3, 49)},
                {'vol': 2, 'file': 'DS12_v08.pdf', 'range': (2, 55)},
            ],
        },
        # 2026-12-30 新收 OT0185《秘诀奇书·祝由科》清乾隆六年（1741）徐焯留存抄本五册（台湾「国家图书馆」藏 304.1 05953，Wikimedia Commons 公版全彩跨页 faces:true）
        'OT0185': {
            'name': '清乾隆六年（1741）徐焯留存抄本《秘诀奇书·祝由科》（台湾「国家图书馆」藏 NCL-05953，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'src_subdir': '../commons',
            'faces': True,
            'source': 'db',
            'label': '第{v}册第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0185_NCL-05953_祝由科.pdf', 'range': (2, 54)},
                {'vol': 2, 'file': 'OT0185_NCL-05953_祝由科.pdf', 'range': (56, 93)},
                {'vol': 3, 'file': 'OT0185_NCL-05953_祝由科.pdf', 'range': (95, 134)},
                {'vol': 4, 'file': 'OT0185_NCL-05953_祝由科.pdf', 'range': (136, 175)},
                {'vol': 5, 'file': 'OT0185_NCL-05953_祝由科.pdf', 'range': (177, 208)},
            ],
        },
        # 2026-12-30 新收 OT0188–OT0192（Wikimedia Commons NCPSSD / 天一阁公版全彩跨页 faces:true）
        'OT0188': {
            'name': '清嘉庆八年（1803）姑苏陈松风刊、兰州金天观藏板《修身正印》（NCPSSD-71005248，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'src_subdir': '../commons',
            'faces': True,
            'source': 'db',
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0188_NCPSSD-71005248_修身正印.pdf', 'range': (4, 42)},
            ],
        },
        'OT0189': {
            'name': '清光绪十七年（1891）重镌大字本《純陽普渡妙經》（NCPSSD-71005223，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'src_subdir': '../commons',
            'faces': True,
            'source': 'db',
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0189_NCPSSD-71005223_普度妙經.pdf', 'range': (2, 41)},
            ],
        },
        'OT0190': {
            'name': '清道光二十三年（1843）刻本后印《太上刪正玉皇尊經善本》三卷附《太上刪訂玉皇寶懺》（NCPSSD-71005231，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'src_subdir': '../commons',
            'faces': True,
            'source': 'db',
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0190_NCPSSD-71005231_太上刪正玉皇尊經善本.pdf', 'range': (4, 81)},
            ],
        },
        'OT0191': {
            'name': '清雍正十二年（1734）汉阳滋树堂藏版《道德經集註》二卷（天一阁藏 330000-1705-0004615，Wikimedia Commons 公版全彩跨页，无水印）',
            'kind': 'multi_pdf',
            'src_subdir': '../commons',
            'faces': True,
            'source': 'db',
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0191_Tianyige-0004615_道德經集註.pdf', 'range': (1, 59)},
            ],
        },
        'OT0192': {
            'name': '清同治二年（1863）法藏寺经房重刊本《儒釋道平心論》二卷（封面题《三教平心論》，NCPSSD-71004325，Wikimedia Commons 公版全彩跨页）',
            'kind': 'multi_pdf',
            'src_subdir': '../commons',
            'faces': True,
            'source': 'db',
            'label': '第{l}叶',
            'parts': [
                {'vol': 1, 'file': 'OT0192_NCPSSD-71004325_儒釋道平心論.pdf', 'range': (2, 54)},
            ],
        },
    }
    ddjvu_candidates = [
        Path(r'C:\Program Files (x86)\DjVuLibre\ddjvu.exe'),
        Path(r'C:\Program Files\DjVuLibre\ddjvu.exe'),
    ]
    src_dir = SC / 'src' / 'commons_verify'
    src_dir.mkdir(parents=True, exist_ok=True)
    n = 0
    for tid, cfg in COMMONS_BOOKS.items():
        if only and tid not in only:
            continue
        if cfg['kind'] == 'multi_pdf':
            import pymupdf
            base_dir = SC / 'src' / cfg.get('src_subdir', 'commons_verify')
            dest = out_root / 'self' / tid
            thumb_dir = dest / 'thumb'
            dest.mkdir(parents=True, exist_ok=True)
            thumb_dir.mkdir(parents=True, exist_ok=True)
            pages = []
            valid_files = set()
            is_faces = bool(cfg.get('faces'))

            def save_spread(job: tuple[str, str, int, int, bytes]) -> dict:
                label, name, pw, ph, samples = job
                out_f = dest / name
                t_f = thumb_dir / name
                im = Image.frombytes('RGB', [pw, ph], samples)
                if max(im.size) > MAX_EDGE:
                    im.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
                im.save(out_f, 'WEBP', quality=78, method=4)
                w, h = im.size
                im.thumbnail((THUMB_EDGE, THUMB_EDGE), Image.Resampling.LANCZOS)
                im.save(t_f, 'WEBP', quality=68, method=4)
                return {'n': label, 'f': name, 'w': w, 'h': h}

            all_items: list[tuple[str, str]] = []
            by_name: dict[str, dict] = {}
            for part in cfg['parts']:
                pv = int(part['vol'])
                p0, p1 = part['range']
                skip_p = set(part.get('skip_pages', ()))
                src_file = base_dir / part['file']
                if not src_file.exists():
                    raise FileNotFoundError(f'{tid} 缺少分册 PDF：{src_file}')
                doc = pymupdf.open(str(src_file))
                pending: list[tuple[str, str, int, int, bytes]] = []
                for pno in range(p0, p1 + 1):
                    if pno in skip_p:
                        continue
                    label = f'{pv}-{pno}'
                    name = f'v{pv:02d}_{pno:04d}.webp'
                    all_items.append((label, name))
                    valid_files.add(name)
                    out_f = dest / name
                    t_f = thumb_dir / name
                    if not force and out_f.exists() and t_f.exists():
                        with Image.open(out_f) as im_done:
                            by_name[name] = {'n': label, 'f': name, 'w': im_done.size[0], 'h': im_done.size[1]}
                    else:
                        pg = doc[pno - 1]
                        scale = min(4.0, (MAX_EDGE * 1.15) / max(pg.rect.width, pg.rect.height))
                        pix = pg.get_pixmap(matrix=pymupdf.Matrix(scale, scale))
                        pending.append((label, name, pix.width, pix.height, pix.samples))
                doc.close()
                if pending:
                    with ThreadPoolExecutor(max_workers=8) as pool:
                        for rec in pool.map(save_spread, pending):
                            by_name[rec['f']] = rec
            pages = [by_name[nm] for _, nm in all_items]
            for sub in (dest, thumb_dir):
                for old_f in sub.glob('*.webp'):
                    if old_f.name not in valid_files:
                        old_f.unlink()
            index = {p['n']: i for i, p in enumerate(pages)}
            if cfg.get('unanchored'):
                manifest = {
                    'edition': 'self',
                    'edition_name': cfg['name'],
                    'label': cfg.get('label', '第{v}册第{l}叶'),
                    'exact': False,
                    'unanchored': True,
                    'text': tid,
                    'pages': pages,
                    'vols': {},
                }
                if is_faces:
                    manifest['faces'] = True
                (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
                print(f'  {tid}  {len(pages)} 跨页（Commons 多册 PDF，faces={is_faces}，exact=False，unanchored=True）', flush=True)
                n += 1
                continue
            total_anc = 0
            matched_anc = 0
            vols: dict[str, list[int]] = {}
            missing_anc: list[str] = []
            if cfg.get('source') == 'db':
                db = sqlite3.connect(DB)
                try:
                    vol_rows = [(j, raw or '') for j, raw in db.execute('SELECT juan_no, raw FROM volumes WHERE text_id=? ORDER BY juan_no', (tid,))]
                finally:
                    db.close()
            else:
                vol_rows = [(int(p_txt.stem), p_txt.read_text(encoding='utf-8')) for p_txt in sorted((DATA / tid).glob('[0-9][0-9][0-9].txt'))]
            for juan, raw in vol_rows:
                lbs = PAGE_RE.findall(raw)
                total_anc += len(lbs)
                hits = []
                for lb in lbs:
                    k = re.sub(r'[ab]$', '', lb) if is_faces else lb
                    if k in index:
                        hits.append(index[k])
                    else:
                        missing_anc.append(f'{juan}:{lb}')
                matched_anc += len(hits)
                if hits:
                    vols[str(juan)] = [min(hits), max(hits) + 1]
            exact = total_anc > 0 and matched_anc == total_anc
            if missing_anc:
                print(f'  ! {tid} 未命中锚点 {len(missing_anc)}：{missing_anc[:10]}', file=sys.stderr)
            manifest = {
                'edition': 'self',
                'edition_name': cfg['name'],
                'label': cfg.get('label', '第{v}册第{l}叶'),
                'exact': exact,
                'text': tid,
                'pages': pages,
                'vols': vols,
            }
            if is_faces:
                manifest['faces'] = True
            (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            print(f'  {tid}  {len(pages)} 跨页（Commons 多册 PDF，faces={is_faces}，正文锚点 {matched_anc}/{total_anc}，exact={exact}，{len(vols)} 卷）', flush=True)
            n += 1
            continue
        is_unanchored = bool(cfg.get('unanchored'))
        page_map: dict[int, str] | None = cfg.get('page_map')
        if is_unanchored:
            p0, p1 = cfg['page_range']
            skip_p = set(cfg.get('skip_pages', ()))
            items = [(p, str(p)) for p in range(p0, p1 + 1) if p not in skip_p]
        elif page_map:
            items = sorted((int(p), str(lbl)) for p, lbl in page_map.items())
        else:
            labels = page_labels(DATA / tid)
            if not labels:
                print(f'  ! {tid}：正文没有 [页:N] 锚点，跳过', file=sys.stderr)
                continue
            items = [(int(lb), lb) for lb in labels]
        src_file = src_dir / cfg['file']
        if not src_file.exists():
            req = urllib.request.Request(cfg['url'], headers={'User-Agent': 'QingweiArchiveScans/1.0 (https://dao.litcheng.com)'})
            with urllib.request.urlopen(req, timeout=300) as resp:
                raw = resp.read()
            if hashlib.sha1(raw).hexdigest() != cfg['sha1']:
                raise RuntimeError(f'{tid} SHA1 不符：{src_file.name}')
            src_file.write_bytes(raw)
        dest = out_root / 'self' / tid
        thumb_dir = dest / 'thumb'
        dest.mkdir(parents=True, exist_ok=True)
        thumb_dir.mkdir(parents=True, exist_ok=True)
        pages: list[dict] = []
        valid_files: set[str] = set()
        if cfg['kind'] == 'pdf':
            import pymupdf
            doc = pymupdf.open(str(src_file))
            def save_pdf_job(job: tuple[int, str, str, int, int, bytes]) -> dict:
                pno, label, name, pw, ph, samples = job
                out_f = dest / name
                t_f = thumb_dir / name
                im = Image.frombytes('RGB', [pw, ph], samples)
                if max(im.size) > MAX_EDGE:
                    im.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
                im.save(out_f, 'WEBP', quality=78, method=4)
                w, h = im.size
                im.thumbnail((THUMB_EDGE, THUMB_EDGE), Image.Resampling.LANCZOS)
                im.save(t_f, 'WEBP', quality=68, method=4)
                return {'n': label, 'f': name, 'w': w, 'h': h}

            pending: list[tuple[int, str, str, int, int, bytes]] = []
            by_pno: dict[int, dict] = {}
            for pno, label in items:
                name = f'{pno:04d}.webp'
                out_f = dest / name
                t_f = thumb_dir / name
                valid_files.add(name)
                if not force and out_f.exists() and t_f.exists():
                    with Image.open(out_f) as im_done:
                        by_pno[pno] = {'n': label, 'f': name, 'w': im_done.size[0], 'h': im_done.size[1]}
                else:
                    pg = doc[pno - 1]
                    scale = min(4.0, (MAX_EDGE * 1.15) / max(pg.rect.width, pg.rect.height))
                    pix = pg.get_pixmap(matrix=pymupdf.Matrix(scale, scale))
                    pending.append((pno, label, name, pix.width, pix.height, pix.samples))
            doc.close()
            if pending:
                with ThreadPoolExecutor(max_workers=8) as pool:
                    for job, rec in zip(pending, pool.map(save_pdf_job, pending)):
                        by_pno[job[0]] = rec
            pages = [by_pno[pno] for pno, _ in items]
        else:
            import tempfile
            ddjvu = next((p for p in ddjvu_candidates if p.exists()), None)
            if ddjvu is None:
                print(f'  ! {tid}：未找到 ddjvu.exe（可运行 winget install DjVuLibre.DjView），跳过', file=sys.stderr)
                continue
            # Windows 版 ddjvu 对含零宽字符/中文的路径会报 Cannot create djvu context，改用纯 ASCII 临时副本与工作目录
            with tempfile.TemporaryDirectory(prefix='djvu_') as tmp:
                tmp_dir = Path(tmp)
                ascii_src = tmp_dir / f'{tid}.djvu'
                shutil.copy2(src_file, ascii_src)

                def render_one(item: tuple[int, str]) -> dict:
                    pno, label = item
                    name = f'{pno:04d}.webp'
                    out_f = dest / name
                    t_f = thumb_dir / name
                    if not force and out_f.exists() and t_f.exists():
                        with Image.open(out_f) as im_done:
                            return {'n': label, 'f': name, 'w': im_done.size[0], 'h': im_done.size[1]}
                    ppm = tmp_dir / f'p{pno:04d}.ppm'
                    r = subprocess.run([str(ddjvu), '-format=ppm', f'-page={pno}', '-size=1200x1700', str(ascii_src), str(ppm)],
                                       capture_output=True, cwd=str(ddjvu.parent))
                    if r.returncode != 0:
                        raise RuntimeError(f'{tid} ddjvu p{pno} 失败：{r.stderr.decode(errors="ignore")}')
                    with Image.open(ppm) as im:
                        im = im.convert('RGB')
                        if max(im.size) > MAX_EDGE:
                            im.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
                        im.save(out_f, 'WEBP', quality=78, method=4)
                        w, h = im.size
                        im.thumbnail((THUMB_EDGE, THUMB_EDGE), Image.Resampling.LANCZOS)
                        im.save(t_f, 'WEBP', quality=68, method=4)
                    ppm.unlink(missing_ok=True)
                    return {'n': label, 'f': name, 'w': w, 'h': h}

                with ThreadPoolExecutor(max_workers=8) as pool:
                    pages = list(pool.map(render_one, items))
                valid_files = {p['f'] for p in pages}
        for sub in (dest, thumb_dir):
            for old_f in sub.glob('*.webp'):
                if old_f.name not in valid_files:
                    old_f.unlink()
        index = {p['n']: i for i, p in enumerate(pages)}
        if is_unanchored:
            pos_of = {pno: i for i, (pno, _) in enumerate(items)}
            vols: dict[str, list[int]] = {}
            for j_s, (vp0, vp1) in cfg['vol_pages'].items():
                idxs = [pos_of[p] for p in range(vp0, vp1 + 1) if p in pos_of]
                if idxs:
                    vols[str(j_s)] = [min(idxs), max(idxs) + 1]
            manifest = {
                'edition': 'self', 'edition_name': cfg['name'], 'label': cfg.get('label', '第{n}页'),
                'exact': False, 'unanchored': True, 'text': tid, 'pages': pages, 'vols': vols,
            }
            (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            print(f'  {tid}  {len(pages)} 页（Commons {cfg["kind"].upper()}，exact=False，unanchored=True，{len(vols)} 卷）', flush=True)
        elif cfg.get('source') == 'db':
            db = sqlite3.connect(DB)
            total_anc = 0
            matched_anc = 0
            vols = {}
            try:
                for juan, raw in db.execute('SELECT juan_no, raw FROM volumes WHERE text_id=? ORDER BY juan_no', (tid,)):
                    lbs = PAGE_RE.findall(raw or '')
                    total_anc += len(lbs)
                    hits = [index[x] for x in lbs if x in index]
                    matched_anc += len(hits)
                    if hits:
                        vols[str(juan)] = [min(hits), max(hits) + 1]
            finally:
                db.close()
            exact = total_anc > 0 and matched_anc == total_anc
            manifest = {
                'edition': 'self', 'edition_name': cfg['name'], 'label': cfg.get('label', '第{n}页'),
                'exact': exact, 'text': tid, 'pages': pages, 'vols': vols,
            }
            (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            print(f'  {tid}  {len(pages)} 页（Commons {cfg["kind"].upper()}，DB 锚点 {matched_anc}/{total_anc}，exact={exact}，{len(vols)} 卷）', flush=True)
        else:
            exact = len(pages) == len(items)
            manifest = {
                'edition': 'self', 'edition_name': cfg['name'], 'label': cfg.get('label', '第{n}页'), 'exact': exact, 'text': tid,
                'pages': pages, 'vols': volume_ranges(DATA / tid, index, len(pages)),
            }
            (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            print(f'  {tid}  {len(pages)} 页（Commons {cfg["kind"].upper()}，正文页码 {len(items)} 处，exact={exact}）', flush=True)
        n += 1
    return n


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
    n += build_ndl(out_root, only, a.force)
    n += build_naj(out_root, only, a.force)
    n += build_naj(out_root, only, a.force, 'rmda-books.json', 'RMDA IIIF')
    n += build_wyg(out_root, only, a.force)
    n += build_djy(out_root, only, a.force)
    n += build_idp(out_root, only, a.force)
    n += build_commons(out_root, only, a.force)
    n += build_sjb(out_root, only, a.force)
    texts = write_index(out_root)
    pages = json.loads((out_root / 'index.json').read_text(encoding='utf-8'))['pages']
    size = sum(f.stat().st_size for f in out_root.rglob('*.webp'))
    print(f'[scans] 本次处理 {n} 部；共 {len(texts)} 部、{pages} 页，图片合计 {size / 1048576:.1f} MB')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
    main()
