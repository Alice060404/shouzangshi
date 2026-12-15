/**
 * 行类型待确认清单：按经列出转换程序拿不准的两种行，供项目负责人逐部确认。
 *
 *   npm run kanripo:convert -- --src .kanripo/src --out .kanripo/data --dump-split .kanripo/split.jsonl
 *   npm run kanripo:line-review -- [--split .kanripo/split.jsonl] [--data .kanripo/data]
 *
 * 写 docs/gaps/7-行类型待确认.csv，每部经每类一行：
 * - 乙「低格折行」：低三格以上一行行写满接下去，但只接了两行或含三字以上小注，现在逐行显示（与名号、景神列表分不出）；
 *   填「合并」则这部经的此类一律合成一句，填「照旧」则保持逐行。
 * - 「两行小标题」：低两格的单行两行连着，都作了小标题（短药方与「卷题／篇题」分不出）；
 *   填「列表」则这部经的此类改作偈、不进卷内目录，填「照旧」则仍作小标题。
 * 重跑时保留已填的「处理（填）」「备注（填）」。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { csvCell } from '../glyphs/csv.js';
import { readCsvRecords } from '../glyphs/recognized.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
import { LINE_REVIEW_CSV } from './line-decisions.js';
const args = process.argv.slice(2);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const cwd = process.env.INIT_CWD ?? process.cwd();
const splitFile = path.resolve(cwd, value('--split') ?? path.join(REPO_ROOT, '.kanripo', 'split.jsonl'));
const dataDir = path.resolve(cwd, value('--data') ?? path.join(REPO_ROOT, '.kanripo', 'data'));
const SITE = 'https://dao.litcheng.com';

if (!fs.existsSync(splitFile)) {
  console.error(`找不到 ${splitFile}；先运行 npm run kanripo:convert -- … --dump-split ${path.relative(cwd, splitFile)}`);
  process.exit(2);
}

interface Item {
  id: string;
  kr: string;
  title: string;
  kind: string;
  juans: Set<number>;
  firstJuan: number;
  samples: string[];
  count: number;
}
const items = new Map<string, Item>();
const add = (id: string, kr: string, title: string, kind: string, juan: number, sample: string) => {
  const key = `${id}\t${kind}`;
  let it = items.get(key);
  if (!it) items.set(key, (it = { id, kr, title, kind, juans: new Set(), firstJuan: juan, samples: [], count: 0 }));
  it.count++;
  it.juans.add(juan);
  if (it.samples.length < 3) it.samples.push(sample);
};
const cut = (s: string, n: number) => ([...s].length > n ? [...s].slice(0, n).join('') + '…' : s);

// 乙：低格折行拆回逐行的
for (const line of fs.readFileSync(splitFile, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const x = JSON.parse(line) as { kr: string; id: string; title: string; juan: number; lines: number; reason: string; text: string };
  add(x.id, x.kr, x.title, '低格折行', x.juan, `${cut(x.text, 30)}（${x.lines} 行，${x.reason}）`);
}

// 两行连着的小标题（前后都不是小标题）
const inner = (l: string) => l.slice(l.indexOf(':') + 1, -1).replace(/\[页:[^\]]*\]/g, '');
for (const id of fs.readdirSync(dataDir)) {
  const dir = path.join(dataDir, id);
  if (!fs.statSync(dir).isDirectory() || !fs.existsSync(path.join(dir, 'text.json'))) continue;
  const tj = JSON.parse(fs.readFileSync(path.join(dir, 'text.json'), 'utf8')) as { title: string; source?: { digital?: string } };
  const kr = tj.source?.digital?.match(/KR5[a-z]\d{4}/)?.[0] ?? '';
  for (const f of fs.readdirSync(dir).filter((x) => /^\d{3}\.txt$/.test(x))) {
    const L = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
    const h = (i: number) => i >= 0 && i < L.length && L[i].startsWith('[题2:');
    for (let i = 0; i + 1 < L.length; i++)
      if (h(i) && h(i + 1) && !h(i - 1) && !h(i + 2)) add(id, kr, tj.title, '两行小标题', Number(f.slice(0, 3)), `${cut(inner(L[i]), 16)}／${cut(inner(L[i + 1]), 16)}`);
  }
}

// 保留已填的两列
const old = readCsvRecords(LINE_REVIEW_CSV);
const iDo = old.head.indexOf('处理（填）');
const iNote = old.head.indexOf('备注（填）');
const kept = new Map<string, [string, string]>();
const oldRows = new Map<string, string[]>();
for (const c of old.rows) {
  kept.set(`${c[0]}\t${c[3]}`, [iDo >= 0 ? (c[iDo] ?? '') : '', iNote >= 0 ? (c[iNote] ?? '') : '']);
  oldRows.set(`${c[0]}\t${c[3]}`, c);
}

const head = ['本站编号', 'KR 编号', '经名', '类型', '处数', '涉及卷', '网址（首见卷）', '例子', '可填', '处理（填）', '备注（填）'];
const rows = [...items.values()].sort((a, b) => a.kind.localeCompare(b.kind) || b.count - a.count || a.id.localeCompare(b.id));
const out = rows.map((it) => {
  const [d, n] = kept.get(`${it.id}\t${it.kind}`) ?? ['', ''];
  const juans = [...it.juans].sort((a, b) => a - b);
  return [
    it.id,
    it.kr,
    it.title,
    it.kind,
    String(it.count),
    juans.length > 6 ? `${juans.slice(0, 6).join('、')} 等 ${juans.length} 卷` : juans.join('、'),
    `${SITE}/daozang/${it.id.toLowerCase()}/${it.firstJuan}`,
    it.samples.join(' ｜ '),
    it.kind === '低格折行' ? '合并 / 合并两行 / 照旧' : '列表 / 照旧',
    d,
    n,
  ];
});
// 已填了处理、转换后不再出现的（已按经处理过）：原样留着，转换程序靠它处理，删掉的话下次转换又会还原
for (const [key, c] of oldRows) {
  if (items.has(key) || !(iDo >= 0 && c[iDo]?.trim() && c[iDo].trim() !== '照旧')) continue;
  out.push(head.map((_, i) => c[i] ?? ''));
}
fs.writeFileSync(LINE_REVIEW_CSV, '﻿' + [head, ...out].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n', 'utf8');
const by = (k: string) => rows.filter((r) => r.kind === k);
console.log(
  `[line-review] ${path.relative(cwd, LINE_REVIEW_CSV)}：低格折行 ${by('低格折行').length} 部（${by('低格折行').reduce((a, r) => a + r.count, 0)} 处），` +
    `两行小标题 ${by('两行小标题').length} 部（${by('两行小标题').reduce((a, r) => a + r.count, 0)} 处）`,
);
