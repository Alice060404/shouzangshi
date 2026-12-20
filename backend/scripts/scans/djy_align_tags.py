"""
对齐《重刊道藏辑要》Kanripo 源文的 <pb:CK-KZ_...> / <pb:CK-BS_...> 面码到 dao.db 现有 volumes.raw：
- 只按汉字序列对齐（忽略标点、空白、¶、○/〇 与 [题:/注:/偈:/...] 标记），生成补丁计划 JSON；
- 绝不直接修改 dao.db；配合 backend/scripts/scans/djy-apply-tags.ts 做字节级无损校验后再原地注入；
- 禁止把 [页:...] 插进 [校:...] / [图:...] / [字:...] / [字图:...] / [页:...] 等标记内部。

用法：
    python backend/scripts/scans/djy_align_tags.py --out .scans/djy/tag-plan.json [--only KR5I0001,KR5I0058]
"""

from __future__ import annotations

import argparse
import difflib
import json
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DB = ROOT / 'backend' / 'data' / 'dao.db'
REPOS = ROOT / '.kanripo' / 'src' / 'repos'
DJY_BOOKS = Path(__file__).with_name('djy-books.json')

# Unicode CJK Unified Ideographs + Ext A-G + Compatibility Ideographs
HAN_RE = re.compile(r'[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U0002ebef\U00030000-\U0003134f]')
PB_RE = re.compile(r'<(pb|md):(CK-KZ|CK-BS)_[^_]+_(\d+)p(\d+)([ab])>')
# 允许进入内部取汉字的容器标记（markup.ts 明确允许 [页:…] 放在这些标记里）；
# 其他所有 […]（包括 [校:…] [图:…] [字:…] [圈:…] [框:…] [页:…] [缺] 与无冒号的组字式 [⿰…]）一律整体跳过，绝不插进内部！
ALLOWED_CONTAINERS = {'注', '疏', '题', '题2', '偈', '阵', '引', '诗', '白'}


def is_han(ch: str) -> bool:
    return bool(HAN_RE.match(ch))


def extract_db_hans(raw: str) -> list[tuple[str, int]]:
    """返回 [(汉字, 在 raw 中的 UTF-16 偏移), ...]；仅采集正文及允许容器内的汉字。"""
    out: list[tuple[str, int]] = []
    stack: list[str] = []
    u16 = 0
    i = 0
    n = len(raw)

    def advance(k: int) -> None:
        nonlocal i, u16
        for c in raw[i:i + k]:
            u16 += 2 if ord(c) > 0xFFFF else 1
        i += k

    while i < n:
        ch = raw[i]
        if ch == '\\' and i + 1 < n and raw[i + 1] in '[]\\':
            advance(2)
            continue
        if ch == '[':
            # 允许进入的容器标记头：[注: / [疏: / [题: / [题2: / [偈: / ...
            m = re.match(r'\[([^:\]\n]{1,6}):', raw[i:])
            if m and m.group(1) in ALLOWED_CONTAINERS and (not stack or stack[-1] in ALLOWED_CONTAINERS):
                stack.append(m.group(1))
                advance(len(m.group(0)))
                continue
            # 其余任何 […]（组字式 [⿰…]、[圈:…]、[框:…]、[校:…]、[图:…]、[字:…]、[页:…]、[缺] 等）配平跳至 ]
            depth = 1
            j = i + 1
            while j < n and depth > 0:
                if raw[j] == '\\' and j + 1 < n and raw[j + 1] in '[]\\':
                    j += 2
                    continue
                if raw[j] == '[':
                    depth += 1
                elif raw[j] == ']':
                    depth -= 1
                j += 1
            advance(j - i)
            continue
        if ch == ']':
            if stack:
                stack.pop()
            advance(1)
            continue
        if is_han(ch):
            out.append((ch, u16))
        advance(1)
    return out


def extract_src_hans(tid: str, tag_mode: str = 'pb') -> tuple[list[tuple[str, list[str]]], list[str], str]:
    """
    从 Kanripo 仓提取 [(汉字, [紧接其前的叶面标签...]), ...]。
    优先 <pb:CK-KZ_...>，其次 <pb:CK-BS_...>；tag_mode='md' 时取 <md:CK-KZ_...>。
    返回 (chars, ordered_unique_leaves, edition_code)。
    """
    repo = REPOS / ('KR5i' + tid[4:])
    if not repo.exists():
        return [], [], ''
    files = sorted(repo.glob('*.txt'))
    # 自动决定用 CK-KZ 还是 CK-BS
    all_raw = '\n'.join(f.read_text(encoding='utf-8') for f in files)
    if tag_mode == 'md':
        want_kind, want_ed = 'md', 'CK-KZ'
    elif re.search(r'<pb:CK-KZ_', all_raw):
        want_kind, want_ed = 'pb', 'CK-KZ'
    elif re.search(r'<pb:CK-BS_', all_raw):
        want_kind, want_ed = 'pb', 'CK-BS'
    else:
        return [], [], ''

    chars: list[tuple[str, list[str]]] = []
    leaves_seen: set[str] = set()
    ordered_leaves: list[str] = []
    pending: list[str] = []

    for f in files:
        for line in f.read_text(encoding='utf-8').splitlines():
            if line.startswith('#'):
                continue
            pos = 0
            while pos < len(line):
                if line[pos] == '<':
                    end = line.find('>', pos)
                    if end > pos:
                        tok = line[pos:end + 1]
                        m = PB_RE.fullmatch(tok)
                        if m and m.group(1) == want_kind and m.group(2) == want_ed:
                            v, lv, fc = int(m.group(3)), int(m.group(4)), m.group(5)
                            leaf = f'{v}-{lv}'
                            if leaf not in leaves_seen:
                                leaves_seen.add(leaf)
                                ordered_leaves.append(leaf)
                            pending.append(f'{v}-{lv}{fc}')
                        pos = end + 1
                        continue
                if line[pos] == '&':
                    end = line.find(';', pos)
                    if end > pos and end - pos < 16:
                        pos = end + 1
                        continue
                ch = line[pos]
                if is_han(ch):
                    chars.append((ch, pending))
                    pending = []
                pos += 1
    return chars, ordered_leaves, f'{want_kind}:{want_ed}'


def align_book(db: sqlite3.Connection, tid: str, site_manifest: Path, tag_mode: str = 'pb') -> dict:
    src_chars, ordered_leaves, ed_code = extract_src_hans(tid, tag_mode=tag_mode)
    if not src_chars or not ed_code:
        return {'tid': tid, 'ok': False, 'reason': 'no source tags'}
    # 读 DB 各卷
    vols = db.execute('SELECT juan_no, raw, raw_hash FROM volumes WHERE text_id=? ORDER BY juan_no', (tid,)).fetchall()
    db_stream: list[tuple[int, int, str]] = []  # (juan_no, u16_pos, ch)
    vol_hashes: dict[str, str] = {}
    for juan, raw, rhash in vols:
        vol_hashes[str(juan)] = rhash
        for ch, u16 in extract_db_hans(raw or ''):
            db_stream.append((juan, u16, ch))
    db_only = ''.join(x[2] for x in db_stream)
    src_only = ''.join(x[0] for x in src_chars)

    # SequenceMatcher 对齐（autojunk=False 防止高频道经字被误标 junk）
    sm = difflib.SequenceMatcher(None, src_only, db_only, autojunk=False)
    blocks = sm.get_matching_blocks()
    matched_chars = sum(b.size for b in blocks)
    src_cov = matched_chars / len(src_only) if src_only else 0.0
    db_cov = matched_chars / len(db_only) if db_only else 0.0

    # 将每个 src 索引映射到最接近的 db 索引（落在匹配块内则精确；块间间隙取下一块起始或上一块末尾）
    src_to_db: list[int | None] = [None] * len(src_chars)
    for b in blocks:
        if b.size == 0:
            continue
        for k in range(b.size):
            src_to_db[b.a + k] = b.b + k

    # 若带叶码的那个汉字正好删改了（比如卷首题被去掉），往后找 ≤40 字内第一个精确匹配的汉字，
    # 再不行就往前找最近匹配汉字，避免整叶丢失！
    inserts_by_vol: dict[str, list[tuple[int, str]]] = {}
    exact_hits = 0
    near_hits = 0
    missed_tags: list[str] = []
    total_tags = 0
    for si, (_, tags) in enumerate(src_chars):
        if not tags:
            continue
        for lab in tags:
            total_tags += 1
            di = src_to_db[si]
            if di is not None:
                exact_hits += 1
            else:
                # 向后寻找最近匹配（不超过 80 字，典型为卷首题/撰者题署删去）
                found = None
                for step in range(1, 81):
                    if si + step < len(src_chars) and src_to_db[si + step] is not None:
                        found = src_to_db[si + step]
                        break
                if found is None:
                    missed_tags.append(lab)
                    continue
                di = found
                near_hits += 1
            juan, u16_pos, _ = db_stream[di]
            inserts_by_vol.setdefault(str(juan), []).append((u16_pos, lab))

    # 同一位置多个标签保持原序；去重同标签
    clean_inserts: dict[str, list[list]] = {}
    seen_labels: set[str] = set()
    for j_s, lst in inserts_by_vol.items():
        out_lst = []
        for pos, lab in lst:
            if lab in seen_labels:
                continue
            seen_labels.add(lab)
            out_lst.append([pos, lab])
        clean_inserts[j_s] = out_lst

    # 与当前 .scans/site/self/<tid>/index.json 对比叶数
    m_data = json.loads(site_manifest.read_text(encoding='utf-8')) if site_manifest.exists() else {'pages': []}
    pdf_leaves = len(m_data['pages'])
    return {
        'tid': tid,
        'ok': True,
        'ed_code': ed_code,
        'src_chars': len(src_only),
        'db_chars': len(db_only),
        'src_cov': round(src_cov, 4),
        'db_cov': round(db_cov, 4),
        'total_tags': total_tags,
        'exact_hits': exact_hits,
        'near_hits': near_hits,
        'placed_tags': len(seen_labels),
        'missed_tags': missed_tags,
        'src_leaves': len(ordered_leaves),
        'pdf_leaves': pdf_leaves,
        'ordered_leaves': ordered_leaves,
        'vol_hashes': vol_hashes,
        'inserts': clean_inserts,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--only', default='')
    ap.add_argument('--tag-mode', choices=['pb', 'md'], default='pb')
    a = ap.parse_args()
    only = {s.strip().upper() for s in re.split(r'[,，]', a.only) if s.strip()}
    books = json.loads(DJY_BOOKS.read_text(encoding='utf-8'))
    targets = [t for t in sorted(books) if t.startswith('KR5I') and (not only or t in only)]
    db = sqlite3.connect(DB)
    plan: dict[str, dict] = {}
    for tid in targets:
        mf = ROOT / '.scans' / 'site' / 'self' / tid / 'index.json'
        res = align_book(db, tid, mf, tag_mode=a.tag_mode)
        plan[tid] = res
        if not res.get('ok'):
            print(f"  [SKIP] {tid}: {res.get('reason')}", flush=True)
        else:
            diff = res['src_leaves'] - res['pdf_leaves']
            print(
                f"  {tid} [{res['ed_code']}] src_cov={res['src_cov']*100:5.1f}% db_cov={res['db_cov']*100:5.1f}% "
                f"tags={res['placed_tags']}/{res['total_tags']} (exact={res['exact_hits']}, near={res['near_hits']}, miss={len(res['missed_tags'])}) "
                f"leaves={res['src_leaves']}/{res['pdf_leaves']} ({diff:+d})",
                flush=True,
            )
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(plan, ensure_ascii=False), encoding='utf-8')
    print(f"wrote {out}: {len(plan)} books")


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
    main()
