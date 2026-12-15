/**
 * 生成组字式对照表：npm run kanripo:composites [-- --src .kanripo/src --data .kanripo/data]
 *
 * 扫描漢籍リポジトリ源文件里 kanripoIds 表达不了的组字式（含「+」「@」等），按 composite.ts 的规则求解：
 *   - 写出 backend/scripts/kanripo/composites.tsv（进 git）：源文件写法 → 正文标记；转换程序（kanripo:convert）只查这张表；
 *   - 求不出或需要核对的，写进 docs/gaps/3-组字式-无法转换.csv。在「改为（填）」列填上结果
 *     （一个字、组字式如 ⿰口血，或 [圈:神] [框:註] 这样的标记），重跑本脚本即收进对照表（方式记为「人工」）。
 * 需要 .glyph-cache/IDS.TXT（npm run glyphs -- --fetch 会下载）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { csvCell } from '../glyphs/csv.js';
import { buildCharIdsMap, loadBabelStoneIds } from '../glyphs/lib.js';
import { readCsvRecords } from '../glyphs/recognized.js';
import { COMPOSITES_TSV, resolveComposite } from './composite.js';
import { KANRIPO_IDS_ALIASES, kanripoIds } from './lib.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const args = process.argv.slice(2);
const value = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const base = process.env.INIT_CWD ?? process.cwd();
const srcDir = path.resolve(base, value('--src') ?? '.kanripo/src');
const dataDir = path.resolve(base, value('--data') ?? '.kanripo/data');
const idsTxt = path.join(REPO, '.glyph-cache', 'IDS.TXT');
const GAPS = path.join(REPO, 'docs', 'gaps', '3-组字式-无法转换.csv');
const FILL = '改为（填）';
const NOTE = '备注（填）';

if (!fs.existsSync(idsTxt)) {
  console.error(`找不到 ${idsTxt}：先运行 npm run glyphs -- --fetch 下载 BabelStone IDS.TXT`);
  process.exit(1);
}

/* ---------- 本站编号：读转换后的 text.json（source.digital 里有 KR 编号） ---------- */
const site = new Map<string, { id: string; title: string }>();
if (fs.existsSync(dataDir))
  for (const d of fs.readdirSync(dataDir)) {
    const f = path.join(dataDir, d, 'text.json');
    if (!fs.existsSync(f)) continue;
    const j = JSON.parse(fs.readFileSync(f, 'utf8')) as { id: string; title: string; source?: { digital?: string } };
    const kr = j.source?.digital?.match(/KR\d[a-z]\d{4}/)?.[0];
    if (kr) site.set(kr, { id: j.id.toLowerCase(), title: j.title });
  }

/* ---------- 扫描源文件 ---------- */
interface Seen {
  n: number;
  texts: Set<string>;
  kr: string;
  file: string;
  juan: number;
  ctx: string;
}
const seen = new Map<string, Seen>();
const reposDir = path.join(srcDir, 'repos');
for (const kr of fs.readdirSync(reposDir).sort()) {
  const dir = path.join(reposDir, kr);
  if (!fs.statSync(dir).isDirectory()) continue;
  const files = fs.readdirSync(dir).filter((f) => new RegExp(`^${kr}_\\d{3}\\.txt$`).test(f)).sort();
  const hasFront = files.length > 1 && files[0].endsWith('_000.txt');
  files.forEach((f, idx) => {
    const t = fs.readFileSync(path.join(dir, f), 'utf8').replace(/<[^>]*>|¶|\r?\n/g, '');
    for (const m of t.matchAll(/\[([^[\]\r\n]{1,30})\]/g)) {
      const e = m[1];
      if (KANRIPO_IDS_ALIASES[e] || kanripoIds(e) || !/[*/\-+@]/.test(e)) continue;
      const s = seen.get(e);
      if (s) {
        s.n++;
        s.texts.add(kr);
        continue;
      }
      const ctx = `${t.slice(Math.max(0, m.index! - 20), m.index)}【${m[0]}】${t.slice(m.index! + m[0].length, m.index! + m[0].length + 20)}`;
      seen.set(e, { n: 1, texts: new Set([kr]), kr, file: f, juan: hasFront ? idx : idx + 1, ctx });
    }
  });
}

/* ---------- 人工填写的结果 ---------- */
const old = readCsvRecords(GAPS);
const iFill = old.head.indexOf(FILL);
const iNote = old.head.indexOf(NOTE);
const filled = new Map<string, { fill: string; note: string }>();
for (const r of old.rows) {
  const fill = (r[iFill] ?? '').trim();
  const note = (r[iNote] ?? '').trim();
  if (r[0] && (fill || note)) filled.set(r[0], { fill, note });
}
/** 人工填的：单字或组字式原样；以组字符开头而没加方括号的补上 */
const asMarkup = (s: string) => (/^[⿰-⿿㇯]/.test(s) ? `[${s}]` : s);

/* ---------- 求解 ---------- */
const db = await loadBabelStoneIds(idsTxt);
const ctx = { db, charIds: buildCharIdsMap(db) };
const rows = [...seen].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]));
const table: string[] = ['源文件写法\t正文标记\t方式\t说明'];
const gaps: string[] = [
  '﻿' +
    ['源文件写法', '处理', '自动结果', '说明', '出现次数', '涉及经数', '首见', '首见网址', 'KR 编号', '源文件', '上下文', FILL, NOTE].join(','),
];
let auto = 0;
let review = 0;
let manual = 0;
let open = 0;
let occOpen = 0;
for (const [expr, s] of rows) {
  const r = resolveComposite(expr, ctx);
  const f = filled.get(expr);
  const where = site.get(s.kr);
  const firstSeen = where ? `${where.title} 卷${s.juan}` : `${s.kr} ${s.file}`;
  const url = where ? `https://dao.litcheng.com/daozang/${where.id}/${s.juan}` : '';
  let status: string;
  if (f?.fill) {
    table.push(`${expr}\t${asMarkup(f.fill)}\t人工\t${f.note}`);
    status = '已人工填写';
    manual++;
  } else if (r.markup) {
    table.push(`${expr}\t${r.markup}\t${r.review ? '自动·需核对' : '自动'}\t${r.note}`);
    if (!r.review) {
      auto++;
      continue; // 自动求出、不需核对的不进清单
    }
    status = '已自动转换·需核对';
    review++;
  } else {
    status = '未能转换（正文显示为「缺」）';
    open++;
    occOpen += s.n;
  }
  gaps.push(
    [expr, status, r.markup ?? '', r.note, s.n, s.texts.size, firstSeen, url, s.kr, s.file, s.ctx, f?.fill ?? '', f?.note ?? '']
      .map(csvCell)
      .join(','),
  );
}
fs.writeFileSync(COMPOSITES_TSV, table.join('\n') + '\n', 'utf8');
fs.writeFileSync(GAPS, gaps.join('\r\n') + '\r\n', 'utf8');
const occ = rows.reduce((a, [, s]) => a + s.n, 0);
console.log(`[composites] 源文件中表达不了的组字式 ${rows.length} 种、${occ} 处`);
console.log(`[composites] 自动 ${auto}，自动·需核对 ${review}，人工 ${manual}，未能转换 ${open} 种（${occOpen} 处）`);
console.log(`[composites] 对照表：${path.relative(REPO, COMPOSITES_TSV)}`);
console.log(`[composites] 清单：${path.relative(REPO, GAPS)}`);
console.log('[composites] 下一步：npm run kanripo:convert 重新转换，再导入');
