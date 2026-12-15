/**
 * 首页「每日一段」：npm run daily
 *
 * 读 data/daily/passages.txt（每行「本站编号 文句」），逐条到本地数据库里那部经中找原文（只比汉字，异体归一），
 * 定出卷次，写成 frontend/src/data/daily.json。找不到的列出来，不收。
 * 顺序打乱（固定种子，同一部经不相邻），首页按日序轮流取一条。
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { T2S_FROM, T2S_TO } from '../src/t2s.js';
import { foldVariants } from '../src/variants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = path.join(ROOT, 'data/daily/passages.txt');
const OUT = path.join(ROOT, 'frontend/src/data/daily.json');
const DB = process.env.DB_PATH ?? path.join(ROOT, 'backend/data/dao.db');

const db = new Database(DB, { readonly: true });
const han = (s: string) => [...s].filter((c) => /\p{Script=Han}/u.test(c)).join('');
const norm = (s: string) => foldVariants(han(s));

interface Passage { tid: string; text: string; line: number }
const passages: Passage[] = [];
fs.readFileSync(SRC, 'utf8')
  .split(/\r?\n/)
  .forEach((l, i) => {
    const m = l.trim().match(/^([A-Z0-9]+)\s+(.+)$/);
    if (m && !l.trim().startsWith('#')) passages.push({ tid: m[1], text: m[2].trim(), line: i + 1 });
  });

const volsOf = db.prepare('SELECT juan_no, title_s, body, raw FROM volumes WHERE text_id = ? ORDER BY juan_no');
const TO = [...T2S_TO];
const T2S = new Map([...T2S_FROM].map((c, i) => [c, TO[i]]));
const t2s = (s: string) => [...s].map((c) => T2S.get(c) ?? c).join('');
/** 阅读页一个个文字节点里的字：录文的行、页码与注、校等标记都会把字切开 */
const segmentsOf = (raw: string) =>
  raw
    .split(/\n|\[[^\]:]*:|\]/)
    .map((x) => norm(t2s(x)))
    .filter(Boolean);
const textOf = db.prepare('SELECT title_s FROM texts WHERE id = ?');
const cache = new Map<string, { juan: number; vol: string; body: string; lines: string[] }[]>();

/** 高亮用的一截：整个落在某一行里的最长分句，没有就取分句里落在一行之内的最长一截（异体归一是逐字的，下标对得上） */
function pickQ(clauses: string[], lines: string[]) {
  const inLine = (s: string) => lines.some((l) => l.includes(foldVariants(s)));
  const whole = clauses.filter(inLine).sort((a, b) => b.length - a.length)[0];
  if (whole) return whole;
  let best = '';
  for (const c of clauses)
    for (let i = 0; i < c.length; i++)
      for (let j = c.length; j - i > best.length; j--)
        if (inLine(c.slice(i, j))) {
          best = c.slice(i, j);
          break;
        }
  return best;
}

interface Item { text: string; tid: string; juan: number; title: string; vol: string; q: string }
const items: Item[] = [];
const missing: string[] = [];
const split: string[] = []; // 分句隔开找到的，列出来看一眼
const GAP = 400;
const short: string[] = []; // 高亮不足三字的
for (const p of passages) {
  const t = textOf.get(p.tid) as { title_s: string } | undefined;
  if (!t) {
    missing.push(`第 ${p.line} 行 ${p.tid}：本站没有这部经`);
    continue;
  }
  if (!cache.has(p.tid))
    cache.set(
      p.tid,
      (volsOf.all(p.tid) as { juan_no: number; title_s: string; body: string; raw: string }[]).map((v) => ({
        juan: v.juan_no,
        vol: v.title_s,
        body: norm(v.body),
        lines: segmentsOf(v.raw),
      }))
    );
  const key = norm(p.text);
  const vs = cache.get(p.tid)!;
  // 整段连着找不到时，再按分句依次找：注本里经文常被注、赞隔开（如《太上感应篇》每句后有「赞曰」），
  // 各分句按顺序都在同一卷、前后相隔不超过 GAP 字也算
  const clauses = p.text.split(/[，。；：、？！]/).map(norm).filter(Boolean);
  const inOrder = (body: string) => {
    let at = body.indexOf(clauses[0]);
    if (at < 0) return false;
    for (const c of clauses.slice(1)) {
      const i = body.indexOf(c, at + 1);
      if (i < 0 || i - at > GAP) return false;
      at = i;
    }
    return true;
  };
  let v = vs.find((x) => x.body.includes(key));
  if (!v && clauses.length > 1 && (v = vs.find((x) => inOrder(x.body)))) split.push(`第 ${p.line} 行 ${p.tid}《${t.title_s}》${v.vol}：「${p.text}」`);
  if (!v) {
    missing.push(`第 ${p.line} 行 ${p.tid}《${t.title_s}》：找不到「${p.text}」`);
    continue;
  }
  // 阅读页用 ?q= 高亮并滚到这里。阅读页逐行比对，跨了行（录文按底本行款折行，如《南华真经》）就高亮不上，
  // 所以取整个落在某一行里的最长分句；没有的话取分句里落在一行之内的最长一截。不跨标点，加了标点的经文里也找得到
  const q = pickQ(p.text.split(/[，。；：、？！「」『』（）]/).map(han).filter(Boolean), v.lines);
  if (q.length < 3) short.push(`第 ${p.line} 行 ${p.tid}《${t.title_s}》${v.vol}：只能高亮「${q}」`);
  // 只有一卷的经不写卷次
  items.push({ text: p.text, tid: p.tid, juan: v.juan, title: t.title_s, vol: vs.length > 1 ? v.vol : '', q });
}

// 固定种子打乱，再把相邻同经的往后挪
let seed = 20261204;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
for (let i = items.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [items[i], items[j]] = [items[j], items[i]];
}
for (let i = 1; i < items.length; i++) {
  if (items[i].tid !== items[i - 1].tid) continue;
  const k = items.findIndex((x, j) => j > i && x.tid !== items[i - 1].tid && (j + 1 >= items.length || items[j + 1].tid !== items[i].tid));
  if (k > 0) [items[i], items[k]] = [items[k], items[i]];
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(
  OUT,
  JSON.stringify(
    { 说明: '首页「每日一段」，由 npm run daily 据 data/daily/passages.txt 生成，不要手改。q 是阅读页高亮用的分句。', items },
    null,
    1
  ) + '\n'
);
const books = new Set(items.map((x) => x.tid)).size;
console.log(`收 ${items.length} 段（${books} 部经），找不到 ${missing.length} 段 → ${path.relative(ROOT, OUT)}`);
for (const m of missing) console.log('  ' + m);
if (split.length) console.log(`分句隔开找到的 ${split.length} 段（中间夹着注文，看一眼是否连得上）：`);
for (const m of split) console.log('  ' + m);
if (short.length) console.log(`高亮不足三字的 ${short.length} 段（句子跨行太碎）：`);
for (const m of short) console.log('  ' + m);
