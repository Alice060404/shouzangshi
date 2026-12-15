"""
三家本：每册扫描 → 裁出的栏（每栏涵芬楼一叶）与墨量。

    python backend/scripts/scans/sjb_extract.py 1 2 3 ...     （册号；不给则做 .scans/ia 下已下载、还没做的各册）
    python backend/scripts/scans/sjb_extract.py --fix [册号 ...]   只补做已做各册里找不到页框的页
    python backend/scripts/scans/sjb_extract.py --whiten [册号 ...]  把已裁好的栏底色提成白色（见 whiten）

读 .scans/ia/daozangNN_jp2.zip，每页找页框、按栏线裁成上中下三栏：
    .scans/tiers/NN/{扫描序号:04d}-{0上 1中 2下}.webp   宽不超过 1800 像素
    .scans/feat/NN.json   每页：{"f": 页框 | null, "ink": [[上栏 a 面, b 面], [中…], [下…]]}（黑点比例；a 面在右半、b 面在左半）
正文页里严、宽两种找法都找不到页框的，借前后最近几张找到了的页框（按比例的中位数，略放宽）来裁，feat 里记 "fb": true。
墨量用来定每册扫描序号与印刷页码的偏移、核对每卷起栏（sjb_align.py）：字多的叶墨多，卷末叶常只有半叶字。
"""

from __future__ import annotations

import io
import json
import sys
import time
import zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from sjb_crop import DARK, crop_tiers, frame  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
IA = ROOT / '.scans' / 'ia'
TIERS = ROOT / '.scans' / 'tiers'
FEAT = ROOT / '.scans' / 'feat'
TIER_W = 1800  # 存下的栏宽（像素）；各册扫描分辨率不一（第 1 册每页约 2000 宽，多数册是 600 ppi 原图约 8300 宽），小的不放大
MIN_PAGE_W = 2800  # JP2 降分辨率解码（每降一级宽高减半，快得多），但解出来不窄于此


def whiten(t: Image.Image) -> Image.Image:
    """多数册的扫描近乎黑白两色、底色是 128 灰：按底色（中位数）线性拉到白，黑字不变；底色本来就白的照旧"""
    a = np.asarray(t)
    bg = float(np.median(a))
    if bg >= 200 or bg < 60:
        return t
    return Image.fromarray(np.clip(a.astype(np.float32) * (255.0 / bg), 0, 255).astype(np.uint8))


def whiten_file(f: str) -> bool:
    with Image.open(f) as im:
        im.load()
        t = im.convert('L')
    w = whiten(t)
    if w is t:
        return False
    w.save(f, 'WEBP', quality=80, method=4)  # 原地重写（同一文件，.scans/site 里的硬链接跟着变）
    return True


def one(args: tuple) -> tuple[str, dict]:
    zpath, name, out, rel = args if len(args) == 4 else (*args, None)
    with zipfile.ZipFile(zpath) as z:
        im = Image.open(io.BytesIO(z.read(name)))
    r = 0
    while im.size[0] >> (r + 1) >= MIN_PAGE_W:
        r += 1
    im.reduce = r
    im.load()
    rec: dict = {'f': None, 'ink': None}
    f = frame(im)
    if f is None and rel is not None:
        # 借来的页框（按比例）；左右上下各放宽 0.6%
        w, h = im.size
        (l, rr), ys = rel['x'], rel['y']  # ys：四条横线各 [起, 止]
        e = 0.006
        shift = [-e, 0, 0, e]
        f = {'x': (max(0, round((l - e) * w)), min(w, round((rr + e) * w))),
             'y': [[min(h - 1, max(0, round((a + d) * h))), min(h - 1, max(0, round((b + d) * h)))] for (a, b), d in zip(ys, shift)]}
        rec['fb'] = True
    rec['f'] = f
    if f:
        g = im.convert('L')
        inks = []
        for k, t in enumerate(crop_tiers(g, f)):
            if t.width > TIER_W:
                t = t.resize((TIER_W, round(t.height * TIER_W / t.width)), Image.Resampling.LANCZOS)
            whiten(t).save(out / f'{Path(name).stem[-4:]}-{k}.webp', 'WEBP', quality=80, method=4)
            a = np.asarray(t) < DARK
            w = a.shape[1]
            inks.append([round(float(a[:, w // 2 :].mean()), 4), round(float(a[:, : w // 2].mean()), 4)])
        rec['ink'] = inks
    return name, rec


def page_size(z: zipfile.ZipFile, name: str) -> tuple[int, int]:
    """按 one() 的降级规则解码后的宽高（只读文件头）"""
    w, h = Image.open(io.BytesIO(z.read(name))).size
    r = 0
    while w >> (r + 1) >= MIN_PAGE_W:
        r += 1
    return -(-w // (1 << r)), -(-h // (1 << r))


def fallback(v: int, feat: dict, pool: ProcessPoolExecutor) -> list[str]:
    """正文页（第一张到最后一张找到页框的之间）里找不到页框的，借前后最近 6 张的页框比例中位数来裁"""
    zpath = IA / f'daozang{v:02d}_jp2.zip'
    good = sorted(int(k) for k, r in feat.items() if r['f'] and not r.get('fb'))
    if not good:
        return []
    # 找不到页框的（先按新的宽松找法重找，再不行借邻页）；以前借过邻页的也重做
    bad = [int(k) for k, r in feat.items() if (not r['f'] or r.get('fb')) and good[0] < int(k) < good[-1]]
    if not bad:
        return []
    with zipfile.ZipFile(zpath) as z:
        names = {int(Path(n).stem[-4:]): n for n in z.namelist() if n.lower().endswith('.jp2')}
        sizes: dict[int, tuple[int, int]] = {}
        jobs = []
        for k in bad:
            near = sorted(good, key=lambda g: abs(g - k))[:6]
            rels = []
            for g in near:
                if g not in sizes:
                    sizes[g] = page_size(z, names[g])
                w, h = sizes[g]
                f = feat[str(g)]['f']
                rels.append([f['x'][0] / w, f['x'][1] / w] + [y / h for pair in f['y'] for y in pair])
            m = [float(x) for x in np.median(np.array(rels), axis=0)]
            jobs.append((str(zpath), names[k], TIERS / f'{v:02d}', {'x': (m[0], m[1]), 'y': [m[2:4], m[4:6], m[6:8], m[8:10]]}))
    for name, rec in pool.map(one, jobs):
        feat[str(int(Path(name).stem[-4:]))] = rec
    return [str(k) for k in bad]


def volume(v: int, pool: ProcessPoolExecutor) -> None:
    zpath = IA / f'daozang{v:02d}_jp2.zip'
    out = TIERS / f'{v:02d}'
    out.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zpath) as z:
        names = sorted(n for n in z.namelist() if n.lower().endswith('.jp2'))
    t = time.time()
    feat = {}
    for name, rec in pool.map(one, [(str(zpath), n, out) for n in names], chunksize=4):
        feat[str(int(Path(name).stem[-4:]))] = rec
    fixed = fallback(v, feat, pool)
    FEAT.mkdir(parents=True, exist_ok=True)
    (FEAT / f'{v:02d}.json').write_text(json.dumps(feat), encoding='utf-8')
    bad = [k for k, r in feat.items() if not r['f']]
    print(f'[extract] 第 {v} 册：{len(names)} 张，找不到页框 {len(bad)} 张（{", ".join(bad[:15])}{"…" if len(bad) > 15 else ""}），'
          f'宽松找法补上 {len(fixed) - sum(1 for k in fixed if feat[k].get("fb"))} 张，借邻页页框的 {sum(1 for k in fixed if feat[k].get("fb"))} 张，{time.time() - t:.0f} 秒', flush=True)


def main() -> None:
    if sys.argv[1:2] == ['--whiten']:
        vols = [int(x) for x in sys.argv[2:]] or sorted(int(p.name) for p in TIERS.iterdir() if p.name.isdigit())
        with ProcessPoolExecutor(max_workers=16) as pool:
            for v in vols:
                fs = [str(f) for f in sorted((TIERS / f'{v:02d}').glob('*.webp'))]
                n = sum(pool.map(whiten_file, fs, chunksize=32))
                print(f'[extract] 第 {v} 册：{len(fs)} 栏，底色提白 {n} 栏', flush=True)
        return
    if sys.argv[1:2] == ['--fix']:
        vols = [int(x) for x in sys.argv[2:]] or sorted(int(p.stem) for p in FEAT.glob('*.json'))
        with ProcessPoolExecutor(max_workers=16) as pool:
            for v in vols:
                f = FEAT / f'{v:02d}.json'
                feat = json.loads(f.read_text(encoding='utf-8'))
                fixed = fallback(v, feat, pool)
                f.write_text(json.dumps(feat), encoding='utf-8')
                fb = [k for k in fixed if feat[k].get('fb')]
                print(f'[extract] 第 {v} 册：重找页框 {len(fixed)} 张，其中仍借邻页页框的 {len(fb)} 张（{", ".join(fb)}）', flush=True)
        return
    vols = [int(x) for x in sys.argv[1:]] or [
        int(p.name[7:9]) for p in sorted(IA.glob('daozang??_jp2.zip')) if not (FEAT / f'{p.name[7:9]}.json').exists()
    ]
    with ProcessPoolExecutor(max_workers=16) as pool:
        for v in vols:
            volume(v, pool)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
