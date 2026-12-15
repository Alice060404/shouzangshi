"""
云篆对照：把「云篆度人经」字体仓库的逐字云篆字图，对到本站 DZ0080《云篆度人妙经》正文的每一个字上。

  python -I backend/scripts/yunzhuan/build.py <字体仓库的本地目录>

字体仓库：https://github.com/Lawrence-of-AnKing/yunzhuan-duren （执笔之龙整理，字形与标注 SIL OFL 1.1）。
先 git clone 到本地任一目录（不放进本仓库），再运行本脚本。用到 Pillow。

读：
  <仓库>/glyphs/pNN/items.json   每个云篆的位置与释文（按原书阅读顺序）
  <仓库>/glyphs/pNN/*.png        单字字图（透明底，笔画在 alpha 通道）
  data/DZ0080/001.txt            本站正文
写（frontend/public/yunzhuan/DZ0080/，随前端发布）：
  pNN.webp      每页一张拼图：每格 CELL×CELL，字图按原大小居中（不放大，保留各字大小之别），COLS 格一行；
                只存 alpha（笔画），前端当遮罩用、随正文颜色，深色模式也看得清
  index.json    { chars: 本站正文的汉字序列, g: 每字对应的云篆（0 为没有；否则 拼图序号*SLOT + 格号 + 1）, ... }
  OFL.txt       许可证全文（OFL 要求随字形一起分发）

对字：本站正文与字体释文逐字比对（difflib）。相同的字、以及长度相同的替换（异体写法不同，如 炁/气、徧/遍）一一对上；
长度不等的出入（如本站有、原书云篆部分没有的尾题）不配云篆。前端按 chars 逐字核对，正文改过、对不上的字不显示云篆。
"""
import difflib
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
TEXT_ID = 'DZ0080'
OUT = ROOT / 'frontend' / 'public' / 'yunzhuan' / TEXT_ID
CELL = 64
COLS = 21
SLOT = 1000
# 与前端 lib/yunzhuan.ts 的 CJK 同一范围
CJK = re.compile(r'[㐀-鿿\U00020000-\U0003ffff]')


def our_chars() -> str:
    t = (ROOT / 'data' / TEXT_ID / '001.txt').read_text(encoding='utf-8')
    t = re.sub(r'\[页:[^\]]*\]', '', t)
    t = t.replace('[缺]', '')
    if '[' in t:
        raise SystemExit(f'{TEXT_ID}/001.txt 里有未处理的标记：{t[t.index("["):t.index("[") + 20]}')
    return ''.join(CJK.findall(t))


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    src = Path(sys.argv[1]).resolve()
    pages = sorted(p for p in (src / 'glyphs').iterdir() if p.is_dir())
    items: list[tuple[int, dict]] = []
    for si, p in enumerate(pages):
        for it in json.loads((p / 'items.json').read_text(encoding='utf-8')):
            items.append((si, it))
    theirs = ''.join(it['label'] for _, it in items)
    ours = our_chars()

    g = [0] * len(ours)
    sm = difflib.SequenceMatcher(None, theirs, ours, autojunk=False)
    unmatched = []
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == 'equal' or (tag == 'replace' and i2 - i1 == j2 - j1):
            for k in range(i2 - i1):
                g[j1 + k] = -(i1 + k) - 1  # 先记字体里的序号，下面换成拼图格号
        else:
            unmatched.append((tag, theirs[i1:i2], ours[j1:j2]))

    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob('*.webp'):
        old.unlink()
    slot_of: dict[int, int] = {}
    sheets = []
    for si, p in enumerate(pages):
        mine = [(n, it) for n, (s, it) in enumerate(items) if s == si]
        rows = (len(mine) + COLS - 1) // COLS
        sheet = Image.new('LA', (COLS * CELL, rows * CELL), (0, 0))
        for k, (n, it) in enumerate(mine):
            im = Image.open(p / f'{it["id"]}.png').convert('RGBA')
            a = im.getchannel('A')
            if max(a.size) > CELL - 2:
                r = (CELL - 2) / max(a.size)
                a = a.resize((max(1, round(a.width * r)), max(1, round(a.height * r))), Image.LANCZOS)
            x = (k % COLS) * CELL + (CELL - a.width) // 2
            y = (k // COLS) * CELL + (CELL - a.height) // 2
            sheet.paste(Image.merge('LA', (Image.new('L', a.size, 0), a)), (x, y))
            slot_of[n] = si * SLOT + k + 1
        name = f'{p.name}.webp'
        sheet.save(OUT / name, 'WEBP', quality=50, alpha_quality=60, method=6)
        sheets.append({'f': name, 'rows': rows})

    g = [slot_of[-v - 1] if v < 0 else 0 for v in g]
    try:
        commit = subprocess.run(['git', '-C', str(src), 'rev-parse', '--short', 'HEAD'], capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        commit = ''
    manifest = {
        'text': TEXT_ID,
        'source': {
            'name': '云篆度人经（全字版）',
            'author': '执笔之龙',
            'url': 'https://github.com/Lawrence-of-AnKing/yunzhuan-duren',
            'commit': commit,
            'license': 'SIL Open Font License 1.1',
        },
        'cell': CELL,
        'cols': COLS,
        'slot': SLOT,
        'sheets': sheets,
        'chars': ours,
        'g': g,
    }
    (OUT / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    shutil.copyfile(src / 'OFL.txt', OUT.parent / 'OFL.txt')

    size = sum(f['f'] and (OUT / f['f']).stat().st_size for f in sheets)
    print(f'[yunzhuan] 字体 {len(theirs)} 个云篆，本站 {len(ours)} 字，配上 {sum(1 for x in g if x)} 字；拼图 {len(sheets)} 张，共 {size / 1024:.0f} KB')
    for tag, a, b in unmatched:
        print(f'[yunzhuan] 未配：{tag} 字体「{a}」 本站「{b}」')


if __name__ == '__main__':
    main()
