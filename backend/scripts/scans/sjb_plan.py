"""
书影阶段三：三家本（1988 年文物出版社等合印《道藏》36 册，缩印涵芬楼本）每一叶落在哪册哪页哪栏。

    python backend/scripts/scans/sjb_plan.py            → .scans/sjb-plan.json，并打印统计

三家本每页上中下三栏，每栏是涵芬楼本一叶（a、b 两面），每卷另起一栏。把一册的栏从 0 起编号（第 p 页第 k 栏 = p*3+k，k：上 0 中 1 下 2），
漢籍リポジトリ在 386 部经、3806 卷的文件头标了三家本页码 LASTPB <pb:…_SJB_卷-册页栏>（如 010417b = 第 1 册 417 页中栏），
是本卷开始前的最后一个页码，本卷起于其下一栏；这些卷的起栏是准的；
其余的卷按漢籍リポジトリ的卷序（即《正统道藏》的次序）和每卷叶数（涵芬楼叶码里最大的叶号）推：
  - 从前一个锚点顺推、从后一个锚点倒推，两头一致 → 定（derived）；
  - 只有一头能推（同册里前或后没有锚点）→ 单向推（forward / backward），要用影像核对；
  - 两头不一致（中间夹着没有涵芬楼叶码、叶数不知道的卷，或卷序与三家本不同）→ 冲突（conflict），不出书影，列入待核。
以「经 + 涵芬楼卷号」为单位，每卷之内第 L 叶 = 起栏 + (L - 1)。
"""

from __future__ import annotations

import csv
import glob
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
REPOS = ROOT / '.kanripo' / 'src' / 'repos'
OUT = ROOT / '.scans' / 'sjb-plan.json'
# 看影像补的、改的锚点（漢籍リポジトリ没标或标错的卷首）
EXTRA = Path(__file__).with_name('sjb-anchors.tsv')
# 上游誤拼他經或沿用他卷叶码的裁切/重编表（sjb_chars.py、sjb_plan.py 共用）
SLICES_F = Path(__file__).with_name('sjb-slices.json')
SLICES: dict[str, dict] = json.loads(SLICES_F.read_text(encoding='utf-8')) if SLICES_F.exists() else {}
ALIGN = Path(__file__).resolve().parents[3] / '.scans' / 'sjb-align.json'
GAPS = Path(__file__).resolve().parents[3] / 'docs' / 'gaps' / '27-三家本书影待对.csv'

HFL = re.compile(r'<(?:md|pb):KR5\w+?_HFL_(\d+)-(\d+)([ab])>')


SJB_J = re.compile(r'<pb:KR5\w+?_SJB_(\d+)-(\d\d)(\d{4})([abc])>')


def units() -> list[dict]:
    """
    以「经 + 涵芬楼卷号」为单位（三家本按涵芬楼的卷另起一栏；漢籍リポジトリ的文件有时不按涵芬楼分卷，一个文件里有上一卷的尾巴）：
    一部经各文件里的涵芬楼叶码按卷号归组，按卷号首次出现的先后排；每卷叶数取最大叶号（sjb-slices.json 裁切过的卷按裁定区间算）。
    三家本锚点记在文件头（LASTPB），带卷号（如 002-010419a 的 002），对到同号的卷；LASTPB 是上一栏，本卷起于其下一栏。
    """
    out = []
    for d in sorted(os.listdir(REPOS)):
        if not d.startswith('KR5'):
            continue
        juans: dict[int, dict] = {}
        anchors: dict[int, list[int]] = {}
        for f in sorted(glob.glob(str(REPOS / d / f'{d}_*.txt'))):
            raw = open(f, encoding='utf-8').read()
            # 文件头（#+ 开头的行）里的 LASTPB 是本文件接续的那一页：涵芬楼叶码不算（是上一卷的末叶），三家本页码却只记在这里
            body = re.sub(r'(?m)^#\+.*$', '', raw)
            for m in HFL.finditer(body):
                hj, leaf = int(m.group(1)), int(m.group(2))
                rule = SLICES.get(f'{d}/{hj}')
                if rule:
                    if rule.get('drop'):
                        continue
                    lo, hi = rule.get('min', 1), rule.get('max')
                    if leaf < lo or (hi is not None and leaf > hi):
                        continue
                    out_hj = int(rule.get('out_hjuan', hj))
                    out_l = (leaf - lo + int(rule['renumber'])) if 'renumber' in rule else leaf
                    leaf_start = 1 if 'renumber' in rule else lo
                    leaf_cnt = out_l - leaf_start + 1
                else:
                    out_hj, leaf_start, leaf_cnt = hj, 1, leaf
                j = juans.setdefault(out_hj, {'kr': d, 'hjuan': out_hj, 'file': os.path.basename(f), 'leaves': 0})
                j['leaves'] = max(j['leaves'], leaf_cnt)
                if leaf_start > 1:
                    j['leaf_start'] = leaf_start
                # 卷首文件（_000）里偶有一处后面某卷的叶码（KR5c0049 的 002-035b），那一卷的次序以正文文件为准
                if out_hj and j['file'].endswith('_000.txt') and not f.endswith('_000.txt'):
                    del juans[out_hj]
                    juans[out_hj] = {**j, 'file': os.path.basename(f)}
            # LASTPB 是本卷开始之前的最后一个页码，即上一栏；本卷另起一栏，起于下一栏（第 1 册影像实测：错位 +1 时墨量与字数相关 0.7–0.96，错位 0 时近于 0）
            for m in SJB_J.finditer(raw):
                ahj = int(m.group(1))
                rule = SLICES.get(f'{d}/{ahj}')
                if rule and rule.get('drop'):
                    continue
                anchors.setdefault(int(rule.get('out_hjuan', ahj)) if rule else ahj, [int(m.group(2)), int(m.group(3)) * 3 + 'abc'.index(m.group(4)) + 1])
        for hj, j in juans.items():
            if hj in anchors:
                j['anchor'] = anchors[hj]
            out.append(j)
        # 没有涵芬楼叶码、却有三家本页码的卷：叶数不知道，占位（顺推到这里中断）
        for hj in anchors.keys() - juans.keys():
            out.append({'kr': d, 'hjuan': hj, 'file': '', 'leaves': 0, 'anchor': anchors[hj]})
    return out


def gaps_between(us: list[dict]) -> list[bool]:
    """
    us[i] 与 us[i+1] 之间是否夹着叶数不知道的东西：中间隔着整部没有涵芬楼叶码的经（漢籍リポジトリ目录里排在两者之间），
    或同一部经里卷号跳了（缺了一卷的叶码）。夹着的话，顺推、倒推都到此为止。
    """
    repos = sorted(d for d in os.listdir(REPOS) if d.startswith('KR5'))
    pos = {d: i for i, d in enumerate(repos)}
    with_leaves = {u['kr'] for u in us if u['leaves']}
    out = []
    for a, b in zip(us, us[1:]):
        if a['kr'] == b['kr']:
            out.append(a['hjuan'] > 0 and b['hjuan'] != a['hjuan'] + 1)
        else:
            between = repos[pos[a['kr']] + 1 : pos[b['kr']]]
            out.append(any(r not in with_leaves for r in between))
    return out + [True]


def shifted_anchors(us: list[dict]) -> list[str]:
    """
    有的经漢籍リポジトリ把三家本页码记错了一卷甚至两卷（如 KR5e0065：前 9 卷不偏，第 10 卷漏标后
    第 11–54 卷全偏 1 卷，第 55 卷又漏标后第 56–95 卷全偏 2 卷）。按经内「连续带锚点的段」分别比一比：
    照记（移 0 卷）与往前挪 k=1,2 卷，哪种「后锚点 - 前锚点 = 对应卷叶数」的对数最多；
    某段挪 k>0 至少命中 3 对且多出照记一倍以上的，把该段锚点挪给前 k 卷。
    """
    out = []
    by_kr: dict[str, list[int]] = {}
    for i, u in enumerate(us):
        by_kr.setdefault(u['kr'], []).append(i)
    for kr, idx in by_kr.items():
        if len(idx) < 4:
            continue
        # 按没有原始锚点（或手工改过）的位置切成若干连续段，每段独立判定偏移 0 / 1 / 2 卷
        segs: list[list[int]] = []
        cur: list[int] = []
        for pos, i in enumerate(idx):
            if 'anchor' in us[i] and not us[i].get('manual'):
                cur.append(pos)
            else:
                if cur:
                    segs.append(cur)
                    cur = []
        if cur:
            segs.append(cur)
        moved_parts = []
        new_anchors: dict[int, list[int]] = {}
        pop_idx: set[int] = set()
        for seg in segs:
            if len(seg) < 4:
                continue
            def score(k: int) -> int:
                return sum(
                    1
                    for p, q in zip(seg, seg[1:])
                    if p - k >= 0
                    and idx[q] == idx[p] + 1
                    and us[idx[p]]['anchor'][0] == us[idx[q]]['anchor'][0]
                    and us[idx[q]]['anchor'][1] - us[idx[p]]['anchor'][1] == us[idx[p - k]]['leaves']
                )
            s0 = score(0)
            best_k, best_s = max(((k, score(k)) for k in (1, 2)), key=lambda x: x[1])
            if best_s >= 3 and best_s > 2 * s0:
                for p in seg:
                    pop_idx.add(idx[p])
                    if p - best_k >= 0:
                        new_anchors[idx[p - best_k]] = us[idx[p]]['anchor']
                moved_parts.append(f'卷{us[idx[seg[0]]]["hjuan"]}–{us[idx[seg[-1]]]["hjuan"]} 挪-{best_k}（{best_s}对）')
        if moved_parts:
            for i in pop_idx:
                us[i].pop('anchor', None)
            for i, a in new_anchors.items():
                if not us[i].get('manual'):
                    us[i]['anchor'] = a
                    us[i]['shifted'] = True
            out.append(f'{kr}（{"；".join(moved_parts)}）')
    return out


def plan(us: list[dict]) -> None:
    n = len(us)
    gap = gaps_between(us)
    for i, u in enumerate(us):
        u['i'] = i
        u['gap_after'] = gap[i]
    # 顺推：从前一个锚点起累加叶数（同一册内）；叶数为 0（没有涵芬楼叶码）的卷之后就不知道了
    fwd: list[tuple[int, int] | None] = [None] * n
    cur: tuple[int, int] | None = None
    for i, u in enumerate(us):
        if 'anchor' in u:
            cur = tuple(u['anchor'])
        fwd[i] = cur
        if cur is not None:
            cur = (cur[0], cur[1] + u['leaves']) if u['leaves'] and not gap[i] else None
    # 倒推：从后一个锚点起往前减
    bwd: list[tuple[int, int] | None] = [None] * n
    cur = None
    for i in range(n - 1, -1, -1):
        u = us[i]
        if 'anchor' in u:
            cur = tuple(u['anchor'])
            bwd[i] = cur
            continue
        if cur is not None and u['leaves'] and not gap[i]:
            cur = (cur[0], cur[1] - u['leaves'])
            bwd[i] = cur if cur[1] >= 0 else None
        else:
            cur = None
    for i, u in enumerate(us):
        f, b = fwd[i], bwd[i]
        if 'anchor' in u:
            u['start'], u['how'] = u['anchor'], 'anchor'
        elif f and b:
            if f == b:
                u['start'], u['how'] = list(f), 'derived'
            else:
                u['how'] = 'conflict'
                u['fwd'], u['bwd'] = list(f), list(b)
        elif f:
            u['start'], u['how'] = list(f), 'forward'
        elif b:
            u['start'], u['how'] = list(b), 'backward'
        else:
            u['how'] = 'unknown'


def overflow_anchors(us: list[dict]) -> int:
    """
    锚点页码超过本册末页的，移到下一册（页码减去本册末页）：漢籍リポジトリ在第 30 册末接着编页，第 30 册之后的 32 卷其实在第 31 册
    （影像比对：减 953 页相关 0.80，次好 0.30）；第 7、29 册各有一卷的锚点正是本册最后一栏，下一卷从下一册第 1 页起。
    各册末页取 sjb_align.py 上次算出的（.scans/sjb-align.json 的 last）；第一次全量跑要连跑两遍。
    """
    if not ALIGN.exists():
        return 0
    last = {int(v): x['last'] for v, x in json.loads(ALIGN.read_text(encoding='utf-8'))['vols'].items() if x.get('last')}
    n = 0
    for u in us:
        a = u.get('anchor')
        while a and a[0] in last and a[1] // 3 > last[a[0]]:
            a = u['anchor'] = [a[0] + 1, a[1] - last[a[0]] * 3]
            u['overflow'] = True
        n += bool(u.get('overflow'))
    return n


def extra_anchors(us: list[dict]) -> int:
    by_key = {(u['kr'], u['hjuan']): u for u in us}
    n = 0
    for line in EXTRA.read_text(encoding='utf-8').splitlines()[1:]:
        if not line.strip():
            continue
        kr, hj, vol, page, tier, _, *more = line.split('	')
        u = by_key.get((kr, int(hj)))
        if u is None:
            # 漢籍リポジトリ整卷没有涵芬楼叶码的（如《南华真经》卷一）：末列「叶数」由影像数出，按卷序补一卷
            if not more or not more[0].strip():
                raise SystemExit(f'{EXTRA.name}：{kr} 卷 {hj} 没有涵芬楼叶码，要在末列填叶数')
            u = {'kr': kr, 'hjuan': int(hj), 'file': '', 'leaves': int(more[0])}
            at = next((i for i, x in enumerate(us) if (x['kr'], x['hjuan']) > (kr, int(hj))), len(us))
            us.insert(at, u)
            by_key[(kr, int(hj))] = u
        u['anchor'] = [int(vol), int(page) * 3 + '上中下'.index(tier)]
        u['manual'] = True
        n += 1
    # 待对清单里项目负责人填好的「实际起始（填）」：册-页-栏，如 3-417-中
    if GAPS.exists():
        with GAPS.open(encoding='utf-8-sig', newline='') as fh:
            for r in csv.DictReader(fh):
                m = re.fullmatch(r'\s*(\d+)\s*-\s*(\d+)\s*-\s*([上中下])\s*', r.get('实际起始（填）') or '')
                u = by_key.get((r['KR编号'], int(r['涵芬楼卷'])))
                if m and u:
                    u['anchor'] = [int(m[1]), int(m[2]) * 3 + '上中下'.index(m[3])]
                    u['manual'] = True
                    n += 1
    return n


def main() -> None:
    us = units()
    print(f'[sjb] 移到下一册的锚点 {overflow_anchors(us)} 条')
    print(f'[sjb] 补改锚点 {extra_anchors(us)} 条（{EXTRA.name}）')
    sh = shifted_anchors(us)
    print(f'[sjb] 锚点记错一卷、整部挪给前一卷的经 {len(sh)} 部：' + '，'.join(sh))
    plan(us)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(us, ensure_ascii=False), encoding='utf-8')
    from collections import Counter

    with_leaves = [u for u in us if u['leaves']]
    c = Counter(u['how'] for u in with_leaves)
    print(f'[sjb] 卷 {len(us)}，有涵芬楼叶码的 {len(with_leaves)}：' + '，'.join(f'{k} {v}' for k, v in c.most_common()))
    print(f'[sjb] 叶数：' + '，'.join(f'{k} {sum(u["leaves"] for u in with_leaves if u["how"] == k)}' for k, _ in c.most_common()))
    print(f'[sjb] → {OUT.relative_to(ROOT)}')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
