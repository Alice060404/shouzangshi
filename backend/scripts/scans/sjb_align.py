"""
三家本：用墨量核对、补全每卷起栏，定每册扫描偏移。

    python backend/scripts/scans/sjb_align.py [册号 ...]     → .scans/sjb-align.json，并打印每册情况

读 .scans/sjb-plan.json（sjb_plan.py）与 .scans/feat/NN.json（sjb_extract.py）。比对的依据：每一栏 a、b 面的墨量与漢籍リポジトリ原文这一叶
a、b 面的字数（sjb_chars.py）大体成正比；字数差别大的叶（卷末、序跋、图）最能分出对错。

1. 每册偏移：扫描序号 = 印刷页码 + 偏移。用起栏已定的卷（锚点、两头推一致、看影像补的）搜 0–40，取相关最高的；
   再每 50 页一段在附近重搜，某段明显换了偏移（漏扫、重扫）就从那段起分段。
2. 起栏没定或要核对的卷（单向推、冲突、锚点）：候选为已有的推算值及其前后 3 栏，取相关最高的；
   叶数够（≥ 3 叶）、相关 ≥ 0.5、比次好的高 0.15 以上才采用，否则不出书影（列入待核）。
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from sjb_chars import leaf_chars  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
SC = ROOT / '.scans'
PLAN = SC / 'sjb-plan.json'
OUT = SC / 'sjb-align.json'
SURE = {'anchor', 'derived'}
MISSING = Path(__file__).with_name('sjb-missing.tsv')


def known_missing(v: int) -> set[int]:
    """人工看出扫描缺的印刷页（该页的位置上是别页的废片，偏移不变，比对看不出来）"""
    rows = [ln.split('\t') for ln in MISSING.read_text(encoding='utf-8').splitlines()[1:] if ln.strip()]
    return {int(r[1]) for r in rows if int(r[0]) == v}


def corr(xs: list[float], ys: list[float]) -> float:
    if len(xs) < 6:
        return float('nan')
    a, b = np.asarray(xs, float), np.asarray(ys, float)
    if a.std() == 0 or b.std() == 0:
        return float('nan')
    return float(np.corrcoef(a, b)[0, 1])


class Vol:
    def __init__(self, v: int):
        self.v = v
        feat = json.loads((SC / 'feat' / f'{v:02d}.json').read_text(encoding='utf-8'))
        self.ink = {int(k): r['ink'] for k, r in feat.items() if r['ink']}
        self.nscan = len(feat)
        self.segs: list[tuple[int, int]] = []  # (起页, 偏移)：扫描序号 = 印刷页码 + 偏移
        self.missing: set[int] = known_missing(v)  # 扫描里缺的印刷页

    def off_at(self, page: int) -> int:
        off = self.segs[0][1]
        for p, o in self.segs:
            if page >= p:
                off = o
        return off

    def scan(self, page: int) -> int | None:
        return None if page in self.missing else page + self.off_at(page)

    def at(self, slot: int, off: int | None = None) -> list[float] | None:
        page, tier = divmod(slot, 3)
        s = page + off if off is not None else self.scan(page)
        r = self.ink.get(s) if s is not None else None
        return r[tier] if r else None


def find_offsets(vol: Vol, sure: dict[int, list[int]], block: int = 50) -> list[str]:
    """每 block 页一段搜偏移（0–40）；相邻两段偏移不同时，逐页找变化处。偏移变小 d，就是扫描缺了变化处之前的 d 页"""
    log = []
    nz = lambda x: float(np.nan_to_num(x, nan=-1))
    best = max(range(0, 41), key=lambda o: nz(corr(*pairs(vol, sure, off=o))))
    blocks = []
    top = max((s // 3 for s in sure), default=0)
    for p0 in range(0, top + 1, block):
        part = {s: ab for s, ab in sure.items() if p0 <= s // 3 < p0 + block}
        if len(part) < 30:
            continue
        # 只比对得上本段大多数栏的偏移（册尾一段推到扫描之外时，剩下几栏的相关不可信）
        sc = sorted(((nz(corr(xs, ys)) if len(xs) >= 1.2 * len(part) else -1.0, o)
                     for o in range(0, 41) for xs, ys in [pairs(vol, part, off=o)]), reverse=True)
        if sc[0][0] >= 0.6 and sc[0][0] - sc[1][0] >= 0.2:
            blocks.append((p0, sc[0][1]))
    if not blocks:
        vol.segs = [(0, best)]
        return log
    vol.segs = [(0, blocks[0][1])]
    for (a0, oa), (b0, ob) in zip(blocks, blocks[1:]):
        if oa == ob:
            continue
        d = oa - ob
        # 逐页打分：每页 3 栏 × 2 面的墨量与字数（各自标准化）差的平方和，越小越合；变化处取前段按 oa、后段按 ob 总分最好的
        part = {s: ab for s, ab in sure.items() if a0 <= s // 3 < b0 + block}
        xs, ys = pairs(vol, part, off=oa)
        mx, sx = float(np.mean(xs)), float(np.std(xs)) or 1.0
        my, sy = float(np.mean(ys)), float(np.std(ys)) or 1.0

        def fit(page: int, off: int) -> float | None:
            r = vol.ink.get(page + off)
            e, n = 0.0, 0
            for t in range(3):
                ab = part.get(page * 3 + t)
                if ab and r:
                    for c, k in zip(ab, r[t]):
                        e += ((c - mx) / sx - (k - my) / sy) ** 2
                        n += 1
            return -e / n if n else None

        pages_ = range(a0, b0 + block)
        # 各页相对自己较合的一种记分（较合的 0，另一种为负；有一种没影像或字数的两种都记 0）；当作缺页的记较差的那种
        fa, fb = {}, {}
        for q in pages_:
            x, y = fit(q, oa), fit(q, ob)
            top_ = max(x, y) if x is not None and y is not None else None
            fa[q], fb[q] = (x - top_, y - top_) if top_ is not None else (0.0, 0.0)
        scored = []
        for p in range(a0 + max(d, 1), b0 + block):
            gone = range(p - max(d, 0), p)
            scored.append((sum(fa[q] for q in pages_ if q < p - max(d, 0)) + sum(fb[q] for q in pages_ if q >= p) + sum(min(fa[q], fb[q]) for q in gone), -p))
        r, p = max(scored)
        p = -p
        vol.segs = vol.segs + [(p, ob)]
        if d > 0:
            vol.missing |= set(range(p - d, p))
        log.append(f'第 {p} 页起偏移 {oa}→{ob}' + (f'（扫描缺第 {p - d}–{p - 1} 页）' if d > 1 else f'（扫描缺第 {p - 1} 页）' if d == 1 else f'（多出 {-d} 张）') )
    return log



def pairs(vol: Vol, exp: dict[int, list[int]], shift: int = 0, off: int | None = None) -> tuple[list[float], list[float]]:
    xs: list[float] = []
    ys: list[float] = []
    for s, ab in exp.items():
        v = vol.at(s + shift, off)
        if v:
            xs += ab
            ys += v
    return xs, ys


def resolve_overlaps(result: dict, us: list[dict], leaf_exp) -> list[str]:
    """
    两卷占了同一些栏（锚点记错、推算或影像定错其一）：各算自己起栏处的相关，明显好的（≥ 0.5 且高出 0.25）留下，另一卷改为待核；
    两卷字数逐叶相同（漢籍リポジトリ把同一部经收了两次）的都留；只重叠三栏以内、两卷又都合（≥ 0.6）的都留，
    前一卷重叠的末几叶不出书影（记 trim）；分不出好坏的两卷都改为待核。
    手工锚点（sjb-anchors.tsv）照留。裁叶要等哪些卷作废都定了再算：与作废的卷重叠不裁。
    """
    size = {f"{u['kr']}/{u['hjuan']}": u for u in us}
    occ: dict[tuple[int, int], str] = {}
    pairs_: set[tuple[str, str]] = set()
    for k, r in result['units'].items():
        if r.get('start') is None or k not in size:
            continue
        for s_ in range(r['start'], r['start'] + size[k]['leaves']):
            o = occ.setdefault((r['v'], s_), k)
            if o != k:
                pairs_.add((o, k))
    vols: dict[int, Vol] = {}

    def score(k: str) -> float:
        r = result['units'][k]
        v = r['v']
        if v not in vols:
            vols[v] = Vol(v)
            x = result['vols'][str(v)]
            vols[v].segs, vols[v].missing = [tuple(s_) for s_ in x['segs']], set(x.get('missing', []))
        return float(np.nan_to_num(corr(*pairs(vols[v], leaf_exp(size[k], r['start']))), nan=0.0))

    log = []
    drop: dict[str, str] = {}
    trims: list[tuple[str, str, int, str]] = []  # (前一卷, 后一卷, 重叠栏数, 说明)
    for k in result['units']:
        result['units'][k].pop('trim', None)
    for a, b in sorted(pairs_):
        A, B = result['units'][a], result['units'][b]
        if A['start'] > B['start']:
            a, b, A, B = b, a, B, A
        ov = A['start'] + size[a]['leaves'] - B['start']
        ea, eb = leaf_exp(size[a], A['start']), leaf_exp(size[b], B['start'])
        common = sorted(set(ea) & set(eb))
        if [ea[s_] for s_ in common] == [eb[s_] for s_ in common]:
            continue
        ma, mb = bool(size[a].get('manual')), bool(size[b].get('manual'))
        if ma and mb:
            trims.append((a, b, ov, f'{a}：与手工锚点 {b} 重叠 {ov} 栏，两卷均保留，{a} 末 {ov} 叶不出书影'))
            continue
        if mb and not ma:
            if ov >= size[a]['leaves']:
                drop.setdefault(a, f'与手工锚点 {b} 占了同一些栏，保留手工锚点 {b}')
            else:
                trims.append((a, b, ov, f'{a}：与手工锚点 {b} 重叠 {ov} 栏，保留手工锚点 {b}，{a} 末 {ov} 叶不出书影'))
            continue
        if ma and not mb:
            if size[b]['i'] > size[a]['i'] and A['start'] < B['start'] and ov < size[a]['leaves'] and score(b) >= 0.5:
                trims.append((a, b, ov, f'{a}：与手工锚点后的 {b}（{score(b):.2f}）重叠 {ov} 栏，保留两者，{a} 末 {ov} 叶不出书影'))
            else:
                drop.setdefault(b, f'与手工锚点 {a} 占了同一些栏，保留手工锚点 {a}')
            continue
        ra, rb = score(a), score(b)
        if ov <= 3 and ra >= 0.6 and rb >= 0.6:
            trims.append((a, b, ov, f'{a}：与 {b} 重叠 {ov} 栏，两卷都合（{ra:.2f}、{rb:.2f}），末 {ov} 叶不出书影'))
            continue
        if ra >= 0.5 and ra - rb >= 0.25:
            drop.setdefault(b, f'与 {a} 占了同一些栏，影像比对 {a} 较合（{ra:.2f} 比 {rb:.2f}）')
        elif rb >= 0.5 and rb - ra >= 0.25:
            drop.setdefault(a, f'与 {b} 占了同一些栏，影像比对 {b} 较合（{rb:.2f} 比 {ra:.2f}）')
        else:
            drop.setdefault(a, f'与 {b} 占了同一些栏，影像比对分不清（{ra:.2f}、{rb:.2f}）')
            drop.setdefault(b, f'与 {a} 占了同一些栏，影像比对分不清（{rb:.2f}、{ra:.2f}）')
    for a, b, ov, why in trims:
        if a in drop or b in drop:
            continue
        result['units'][a]['trim'] = max(result['units'][a].get('trim', 0), ov)
        log.append(why)
    for k, why in drop.items():
        r = result['units'][k]
        result['units'][k] = {kk: vv for kk, vv in r.items() if kk not in ('start', 'by')} | {'start': None, 'guess': r['start'], 'why': why}
        log.append(f'{k}：{why}')
    return log


def main() -> None:
    sys.stdout.reconfigure(encoding='utf-8')
    args = [a for a in sys.argv[1:] if a != '--no-rerun']
    no_rerun = '--no-rerun' in sys.argv[1:]
    had_last = OUT.exists() and any(x.get('last') for x in json.loads(OUT.read_text(encoding='utf-8')).get('vols', {}).values())
    us = json.loads(PLAN.read_text(encoding='utf-8'))
    done = sorted(int(p.stem) for p in (SC / 'feat').glob('*.json'))
    vols = [int(x) for x in args] or done
    chars: dict[str, dict] = {}

    def leaf_exp(u: dict, start: int) -> dict[int, list[int]]:
        if u['kr'] not in chars:
            chars[u['kr']] = leaf_chars(u['kr'])
        c = chars[u['kr']]
        base = u.get('leaf_start', 1)
        return {start + L - 1: c.get((u['hjuan'], base + L - 1), [0, 0]) for L in range(1, u['leaves'] + 1)}

    result = json.loads(OUT.read_text(encoding='utf-8')) if OUT.exists() else {'vols': {}, 'units': {}}
    for v in vols:
        vol = Vol(v)
        mine = [u for u in us if (u.get('start') or u.get('fwd') or u.get('bwd') or [0])[0] == v or (u.get('bwd') or [0])[0] == v]
        # 与下一卷之间夹着叶数不知道的东西，或下一卷不在本册
        for k, u in enumerate(mine):
            u['_gap'] = u['gap_after'] or k + 1 == len(mine) or mine[k + 1]['i'] != u['i'] + 1
        sure: dict[int, list[int]] = {}
        for u in mine:
            if u['how'] in SURE and u['start'][0] == v:
                sure.update(leaf_exp(u, u['start'][1]))
        # 1. 偏移
        seg_log = find_offsets(vol, sure)
        r0 = corr(*pairs(vol, sure))
        # 2. 各卷起栏：先看影像
        run_log: list[str] = []
        dec: dict[int, dict] = {}  # mine 下标 → 结果
        for i, u in enumerate(mine):
            if not u['leaves']:
                continue
            base = [x for x in (u.get('start'), u.get('fwd'), u.get('bwd')) if x and x[0] == v]
            if u['how'] != 'anchor' and not any(vol.at(b[1]) for b in base):
                continue  # 推到本册扫描之外（顺推越过册尾、倒推早于册首）：归别的册
            claimed = u['start'][1] if u.get('start') and u['start'][0] == v else None
            cands = sorted({b[1] + d for b in base for d in range(-3, 4) if b[1] + d >= 3})
            scores = {c: corr(*pairs(vol, leaf_exp(u, c))) for c in cands}
            ranked = sorted((sc, c) for c, sc in scores.items() if sc == sc)
            top_s, top_c = ranked[-1] if ranked else (float('nan'), None)
            second = ranked[-2][0] if len(ranked) > 1 else -1.0
            rec = {'v': v, 'how': u['how']}
            if ranked:
                rec |= {'r': round(top_s, 3), 'margin': round(top_s - second, 3)}
            clear = u['leaves'] >= 3 and top_s >= 0.5 and top_s - second >= 0.15
            if u.get('manual') and claimed is not None:
                rec |= {'start': claimed, 'by': 'plan'}  # 看影像补的，不再改
                at = scores.get(claimed, float('nan'))
                if u['leaves'] >= 6 and top_c != claimed and top_s >= 0.5 and (at != at or top_s - at >= 0.25):
                    print(f'[align] ! 手工锚点 {u["kr"]}/{u["hjuan"]} 记在 {v}-{claimed // 3}-{"上中下"[claimed % 3]}（相关 {at:.2f}），'
                          f'{v}-{top_c // 3}-{"上中下"[top_c % 3]} 更合（{top_s:.2f}），请看影像核对', flush=True)
            elif claimed is not None and not all(vol.at(claimed + k) for k in range(u['leaves'])):
                # 推算的位置在本册扫描之外（或有扫描页认不出页框）：多半是锚点标错了册
                g = top_c if ranked and clear else None
                rec |= {'start': g, 'by': 'image'} if g is not None else {'start': None, 'guess': claimed, 'why': '推算的位置超出本册扫描或页面认不出'}
                if g is not None:
                    rec['claimed'] = claimed
            elif u['how'] in SURE and claimed is not None:
                # 已定的卷照原定；仅当原定位置几乎无关（< 0.15）且别处极强（≥ 0.75、高出次好 ≥ 0.35）才改
                at = scores.get(claimed, float('nan'))
                if clear and top_c != claimed and top_s >= 0.75 and top_s - second >= 0.35 and (at != at or at < 0.15):
                    rec |= {'start': top_c, 'claimed': claimed, 'by': 'image'}
                else:
                    rec |= {'start': claimed, 'by': 'plan'}
            elif clear:
                rec |= {'start': top_c, 'by': 'image'}
                if claimed is not None and claimed != top_c:
                    rec['claimed'] = claimed
            else:
                g = top_c if ranked else (claimed if claimed is not None else (base[0][1] if base else None))
                rec |= {'start': None, 'guess': g, 'why': f'叶数 {u["leaves"]}' + (f'，最好 {top_s:.2f}（栏 {top_c}），次好 {second:.2f}' if ranked else '，无可比')}
            dec[i] = rec
        # 2b. 连着几卷都没定（同一条推算链整段偏了几栏到几十栏，多是中间有一部没有叶码的经）：整段一起在推算处前后 150 栏内找，
        #     一段叶数多、相关明显高出才采用，段内各卷按叶数排
        k = 0
        while k < len(mine):
            if not (k in dec and dec[k].get('start') is None and dec[k].get('guess') is not None):
                k += 1
                continue
            run = [k]
            while run[-1] + 1 < len(mine) and not mine[run[-1]].get('_gap') and run[-1] + 1 in dec and dec[run[-1] + 1].get('start') is None:
                run.append(run[-1] + 1)
            k = run[-1] + 1
            rel, exp0 = 0, {}
            for i in run:
                for s_, ab in leaf_exp(mine[i], rel).items():
                    exp0[s_] = ab
                rel += mine[i]['leaves']
            if rel < 15:
                continue
            g0 = dec[run[0]]['guess']
            sc = sorted(((float(np.nan_to_num(corr(xs, ys), nan=-1)) if len(xs) >= 1.6 * len(exp0) else -1.0, c)
                         for c in range(max(3, g0 - 150), g0 + 151) for xs, ys in [pairs(vol, exp0, shift=c)]), reverse=True)
            (r1, c1), (r2, _) = sc[0], sc[1]
            # 次好的若紧挨着最好的（错一两栏），看隔开 3 栏以外的次好
            r2 = max((r for r, c in sc[1:] if abs(c - c1) > 2), default=-1.0)
            if r1 >= 0.6 and r1 - r2 >= 0.2:
                pos = c1
                for i in run:
                    dec[i] = {k2: v2 for k2, v2 in dec[i].items() if k2 not in ('why', 'guess')} | {'start': pos, 'by': 'image', 'r': round(r1, 3), 'margin': round(r1 - r2, 3), 'run': len(run)}
                    pos += mine[i]['leaves']
                run_log.append(f'{mine[run[0]]["kr"]}/{mine[run[0]]["hjuan"]} 起 {len(run)} 卷整段移 {c1 - g0:+d} 栏（相关 {r1:.2f}）')
        # 3. 影像定下来的卷当新锚点，夹在中间的短卷、说不清的卷照叶数补：前后两头一致才算，
        #    只有一头（另一头是册首册尾或中间夹着叶数不知道的东西）时只补紧挨着已定卷的
        for _ in range(3):
            fwd = {}
            cur = None
            for i, u in enumerate(mine):
                if i in dec and dec[i].get('start') is not None:
                    cur = dec[i]['start']
                elif cur is not None:
                    fwd[i] = cur
                cur = cur + u['leaves'] if cur is not None and u['leaves'] and not u.get('_gap') else None
            bwd = {}
            cur = None
            for i in range(len(mine) - 1, -1, -1):
                u = mine[i]
                if i in dec and dec[i].get('start') is not None:
                    cur = dec[i]['start']
                    continue
                if cur is not None and u['leaves'] and not u.get('_gap'):
                    cur -= u['leaves']
                    bwd[i] = cur
                else:
                    cur = None
            added = 0
            for i in dec:
                if dec[i].get('start') is not None:
                    continue
                f, b = fwd.get(i), bwd.get(i)
                if f is not None and b is not None and f == b:
                    dec[i] |= {'start': f, 'by': 'neighbors'}
                    added += 1
            if not added:
                break
        units_out = {}
        stat = {'plan': 0, 'image': 0, 'moved': 0, 'neighbors': 0, 'unsure': 0}
        for i, rec in dec.items():
            u = mine[i]
            units_out[f"{u['kr']}/{u['hjuan']}"] = rec
            if rec.get('start') is None:
                stat['unsure'] += 1
            elif rec.get('claimed') is not None:
                stat['moved'] += 1
            else:
                stat[rec['by']] += 1
        print(f'[align] 第 {v} 册：偏移 {vol.segs}，相关 {r0:.2f}；卷 {len(dec)}：照原定 {stat["plan"]}，影像定 {stat["image"]}，影像改 {stat["moved"]}，'
              f'夹推 {stat["neighbors"]}，待核 {stat["unsure"]}' + (f'；{"；".join(seg_log)}' if seg_log else '') + (f'；{"；".join(run_log)}' if run_log else ''), flush=True)
        last = max((p for p in range(0, vol.nscan) if vol.scan(p) is not None and vol.scan(p) in vol.ink), default=None)
        result['vols'][str(v)] = {'segs': vol.segs, 'missing': sorted(vol.missing), 'r': round(r0, 3), 'nscan': vol.nscan, 'last': last}
        for k, rec in units_out.items():
            old = result['units'].get(k)
            # 同一卷两册都推得到时（册尾册首之交），不拿没定的盖掉别册定了的
            if old and old['v'] != v and old.get('start') is not None and rec.get('start') is None:
                continue
            result['units'][k] = rec
    ov = resolve_overlaps(result, us, leaf_exp)
    print(f'[align] 起栏重叠改为待核 {len(ov)} 卷', flush=True)
    for x in ov:
        print(f'  {x}', flush=True)
    OUT.write_text(json.dumps(result, ensure_ascii=False), encoding='utf-8')
    if not had_last and not no_rerun and not args and any(x.get('last') for x in result['vols'].values()):
        print('[align] 首次算出各册末页（last），自动重跑一遍 sjb_plan 与 sjb_align…', flush=True)
        subprocess.run([sys.executable, '-X', 'utf8', str(Path(__file__).with_name('sjb_plan.py'))], check=True)
        subprocess.run([sys.executable, '-X', 'utf8', str(Path(__file__)), '--no-rerun'], check=True)


if __name__ == '__main__':
    main()
