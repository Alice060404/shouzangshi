"""
三家本书影的高清大图：从 Internet Archive 原扫描（.scans/ia/daozangNN_jp2.zip）重新裁出每叶，宽不超过 HD_W，
放在 .scans/site/sjb/{经编号}/hd/{文件}.webp，清单里有高清图的叶记 hd: true（经的清单顶层也记 hd: true）。
阅读页全屏放大到普通图看得出糊时才去取高清图，平常不多花流量。

    python backend/scripts/scans/sjb_hd.py [--only DZ0001,DZ0002] [--vols 1,2] [--force]

页框沿用 sjb_extract.py 记在 .scans/feat/NN.json 里的（同一解码分辨率），每叶对应哪一张扫描、哪一栏，与 build.py 的算法相同
（sjb-plan.json + sjb-align.json）。一张扫描只解码一次，三栏各自写到用到它的经下。已有的跳过（--force 重做）。
做完要 npm run scans:upload 上传。
只有 2–6、9、17、19、33、36 册（的大部分页）原扫描够大，其余各册扫描本身约 2000 宽，普通图已是原大，不出高清图；
够大的册里也夹着小的扫描页，逐张看，小的不出；高清图宽不到普通图 1.2 倍的也删掉不用。
"""

from __future__ import annotations

import argparse
import io
import json
import re
import sqlite3
import sys
import time
import zipfile
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from sjb_crop import crop_tiers  # noqa: E402
from sjb_extract import MIN_PAGE_W, whiten  # noqa: E402
from build import mark_hd  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
SC = ROOT / '.scans'
SITE = SC / 'site' / 'sjb'
DB = ROOT / 'backend' / 'data' / 'dao.db'
HD_W = 3200  # 高清图的宽（整叶，a、b 两面）
HIRES_PAGE_W = 3500  # 原扫描每页宽过此值的册才出高清图


def hires_vols() -> set[int]:
    """原扫描够大的册（看每册中间一张的文件头）"""
    out = set()
    for zp in sorted((SC / 'ia').glob('daozang??_jp2.zip')):
        with zipfile.ZipFile(zp) as z:
            ns = sorted(n for n in z.namelist() if n.lower().endswith('.jp2'))
            with Image.open(io.BytesIO(z.read(ns[len(ns) // 2]))) as im:
                if im.size[0] >= HIRES_PAGE_W:
                    out.add(int(zp.name[7:9]))
    return out
QUALITY = 70


def leaf_sources() -> dict[str, dict[str, tuple[int, int, int]]]:
    """漢籍リポジトリ编号 → {叶码 '卷-叶': (册, 扫描序号, 栏)}，与 build.py 的 build_sjb 同一算法"""
    plan = json.loads((SC / 'sjb-plan.json').read_text(encoding='utf-8'))
    align = json.loads((SC / 'sjb-align.json').read_text(encoding='utf-8'))
    segs = {int(v): x['segs'] for v, x in align['vols'].items()}
    missing = {int(v): set(x.get('missing', [])) for v, x in align['vols'].items()}

    def scan_of(v: int, slot: int) -> tuple[int | None, int]:
        page, tier = divmod(slot, 3)
        off = segs[v][0][1]
        for p0, o in segs[v]:
            if page >= p0:
                off = o
        return (None if page in missing[v] else page + off), tier

    out: dict[str, dict[str, tuple[int, int, int]]] = defaultdict(dict)
    for u in plan:
        rec = align['units'].get(f"{u['kr']}/{u['hjuan']}")
        if not rec or rec.get('start') is None or not u['leaves']:
            continue
        v = rec['v']
        for L in range(1, u['leaves'] + 1):
            scan, tier = scan_of(v, rec['start'] + L - 1)
            if scan is not None:
                out[u['kr']].setdefault(f"{u['hjuan']}-{L}", (v, scan, tier))
    return out


def one(job: tuple) -> tuple[int, int]:
    """一张扫描：按页框裁出要的栏，存成高清图。返回 (写了几张, 字节数)"""
    zpath, name, frame, wants = job
    with zipfile.ZipFile(zpath) as z:
        im = Image.open(io.BytesIO(z.read(name)))
    if im.size[0] < HIRES_PAGE_W:
        return 0, 0  # 这一张原扫描小（够大的册里也夹着几张），出了也不比普通图清楚
    r = 0
    while im.size[0] >> (r + 1) >= MIN_PAGE_W:
        r += 1
    im.reduce = r
    im.load()
    tiers = crop_tiers(im.convert('L'), frame)
    n = size = 0
    for tier, outs in wants.items():
        t = tiers[tier]
        if t.width > HD_W:
            t = t.resize((HD_W, round(t.height * HD_W / t.width)), Image.Resampling.LANCZOS)
        t = whiten(t)
        first = Path(outs[0])
        first.parent.mkdir(parents=True, exist_ok=True)
        t.save(first, 'WEBP', quality=QUALITY, method=4)
        for o in outs[1:]:
            Path(o).parent.mkdir(parents=True, exist_ok=True)
            Path(o).write_bytes(first.read_bytes())
        n += len(outs)
        size += first.stat().st_size * len(outs)
    return n, size


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', default='')
    ap.add_argument('--vols', default='')
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--workers', type=int, default=12)
    a = ap.parse_args()
    only = {x.strip() for x in a.only.split(',') if x.strip()}
    vols_only = {int(x) for x in a.vols.split(',') if x.strip()}

    Image.MAX_IMAGE_PIXELS = None
    hires = hires_vols()
    print(f'[hd] 原扫描够大的册：{sorted(hires)}', flush=True)
    src = leaf_sources()
    db = sqlite3.connect(DB)
    kr_of_tid: dict[str, str] = {}
    for tid, source in db.execute("select id, source from texts where source like '%KR5%'"):
        m = re.search(r'KR5[a-j]\d{4}', json.loads(source).get('digital', ''))
        if m:
            kr_of_tid[tid] = m.group(0)

    # (册, 扫描) → {栏: [输出路径…]}
    jobs: dict[tuple[int, int], dict[int, list[str]]] = defaultdict(lambda: defaultdict(list))
    manifests: list[Path] = []
    for mf in sorted(SITE.glob('*/index.json')):
        tid = mf.parent.name
        if only and tid not in only:
            continue
        kr = kr_of_tid.get(tid)
        if not kr:
            print(f'  ! {tid}：找不到漢籍リポジトリ编号', file=sys.stderr)
            continue
        manifests.append(mf)
        m = json.loads(mf.read_text(encoding='utf-8'))
        for p in m['pages']:
            loc = src[kr].get(p['n'])
            if not loc:
                print(f'  ! {tid} {p["n"]}：找不到对应的扫描', file=sys.stderr)
                continue
            v, scan, tier = loc
            if v not in hires or (vols_only and v not in vols_only):
                continue
            out = mf.parent / 'hd' / p['f']
            if out.exists() and not a.force:
                continue
            jobs[(v, scan)][tier].append(str(out))

    feats: dict[int, dict] = {}
    names: dict[int, dict[int, str]] = {}
    work = []
    for (v, scan), wants in sorted(jobs.items()):
        if v not in feats:
            feats[v] = json.loads((SC / 'feat' / f'{v:02d}.json').read_text(encoding='utf-8'))
            with zipfile.ZipFile(SC / 'ia' / f'daozang{v:02d}_jp2.zip') as z:
                names[v] = {int(Path(n).stem[-4:]): n for n in z.namelist() if n.lower().endswith('.jp2')}
        f = feats[v].get(str(scan), {}).get('f')
        if not f:
            print(f'  ! 第 {v} 册第 {scan} 张：没有页框', file=sys.stderr)
            continue
        work.append((str(SC / 'ia' / f'daozang{v:02d}_jp2.zip'), names[v][scan], f, dict(wants)))

    total = sum(len(o) for w in work for o in w[3].values())
    print(f'[hd] {len(work)} 张扫描，{total} 叶要做', flush=True)
    t0 = time.time()
    done = size = 0
    with ProcessPoolExecutor(max_workers=a.workers) as pool:
        for k, (n, b) in enumerate(pool.map(one, work, chunksize=2), 1):
            done += n
            size += b
            if k % 500 == 0:
                el = time.time() - t0
                print(f'[hd] {done}/{total} 叶，{size / 2**30:.2f} GB，{el / 60:.0f} 分，约剩 {el / k * (len(work) - k) / 60:.0f} 分', flush=True)

    # 清单：逐叶标 hd（build.py 的 mark_hd，不够大的删掉）
    marked = leaves = 0
    for mf in manifests:
        m = json.loads(mf.read_text(encoding='utf-8'))
        m.pop('hdScale', None)
        if mark_hd(mf.parent, m['pages']):
            m['hd'] = True
            marked += 1
            leaves += sum(1 for p in m['pages'] if p.get('hd'))
        else:
            m.pop('hd', None)
        mf.write_text(json.dumps(m, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'[hd] 做了 {done} 叶，{size / 2**30:.2f} GB，{(time.time() - t0) / 60:.0f} 分；有高清图的 {marked}/{len(manifests)} 部、{leaves} 叶', flush=True)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
