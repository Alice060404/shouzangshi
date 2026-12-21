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
            if L > u['leaves'] - rec.get('trim', 0):
                lost.setdefault((u['kr'], u['hjuan']), []).append(f"{u['hjuan']}-{leaf_no}（{v}-{page}-{'上中下'[tier]}，与下一卷起处重叠，分不清是哪一卷的）")
            elif scan is not None and (v, scan, tier) in black:
                lost.setdefault((u['kr'], u['hjuan']), []).append(f"{u['hjuan']}-{leaf_no}（{v}-{page}-{'上中下'[tier]}，扫描页全黑）")
            elif src and src.exists():
                leaves.setdefault(u['kr'], []).append((f"{u['hjuan']}-{leaf_no}", src))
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
                src = SC / 'tiers' / f'{v0:02d}' / f'{scan:04d}-{tier}.webp' if scan is not None else None
                if scan is None or (v0, scan, tier) in black or not src or not src.exists():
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
            manifest = {
                'edition': 'sjb', 'edition_name': EDITIONS['sjb'], 'label': f'第{v0}册{{v}}页{{l}}栏',
                'faces': True, 'exact': False, 'unanchored': True, 'text': tid,
                'pages': pages, 'vols': ranges,
            }
            if mark_hd(dest, pages):
                manifest['hd'] = True
            (dest / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            n += 1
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
    n += build_wyg(out_root, only, a.force)
    n += build_djy(out_root, only, a.force)
    n += build_idp(out_root, only, a.force)
    n += build_sjb(out_root, only, a.force)
    texts = write_index(out_root)
    pages = json.loads((out_root / 'index.json').read_text(encoding='utf-8'))['pages']
    size = sum(f.stat().st_size for f in out_root.rglob('*.webp'))
    print(f'[scans] 本次处理 {n} 部；共 {len(texts)} 部、{pages} 页，图片合计 {size / 1048576:.1f} MB')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
    main()
