/**
 * 界面语言表：
 *
 *   npm run i18n            生成繁体表，列出英文缺译与已不用的条目
 *   npm run i18n -- --check 只检查：繁体表是否最新、英文有无缺译、占位是否对得上；有问题时退出码 1
 *
 * 键是前端代码里 t('…') 等的简体原文（收集见 frontend/scripts/i18n-keys.ts）。
 *   - frontend/src/i18n/zh-Hant.json：由本脚本用 opencc（简体 → 台湾正体，连词汇）从键生成，请勿手改；
 *     转得不对的，在 zh-Hant.fix.json 里写「键: 正确繁体」，再跑一次。
 *   - frontend/src/i18n/en.json：人工翻译。缺译的键显示简体原文；本脚本把缺的列出来，已不用的提示删除。
 *
 * 说明数据（「关于本站」、栏目简介等，见 frontend/scripts/i18n-data.ts 的 DATA_NAMES）：
 *   - frontend/src/i18n/data/<name>.zh-Hant.json：由 src/data/<name>.json 逐字符串转成繁体，请勿手改；
 *     转得不对的词，在 zh-Hant.phrases.json 里写「转出的繁体: 正确繁体」（整段文字里逐处替换）。
 *   - frontend/src/i18n/data/<name>.en.json：人工翻译，结构须与原件一致；本脚本列出对不上的地方。
 *   按条翻译的（三洞四辅短注、道历规则、神仙圣诞、道韵简介，见 ITEM_DATA）：译本是 { 条目 id: { 字段: 译文 } }，
 *   繁体同样生成，英文手写；原件加了条目或改了要译的字段，本脚本列出英文缺的。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import * as OpenCC from 'opencc-js';
import { DATA_NAMES, ITEM_DATA, compareItems, compareShape, itemTexts, mapText } from '../../frontend/scripts/i18n-data.js';
import { collectKeys, placeholders } from '../../frontend/scripts/i18n-keys.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(ROOT, 'frontend/src');
const DIR = path.join(SRC, 'i18n');
const check = process.argv.includes('--check');

const read = (f: string): Record<string, string> => {
  const p = path.join(DIR, f);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
};
const json = (o: Record<string, string>) => JSON.stringify(o, null, 2) + '\n';

const keys = collectKeys(SRC);
const sorted = [...keys.keys()].sort();

// 繁体：opencc 简体 → 台湾正体（twp：连「软件 → 軟體」等词汇），再套人工改正
const toTw = OpenCC.Converter({ from: 'cn', to: 'twp' });
const fix = read('zh-Hant.fix.json');
const hant: Record<string, string> = {};
for (const k of sorted) hant[k] = fix[k] ?? toTw(k);
const hantText = json(hant);
const hantFile = path.join(DIR, 'zh-Hant.json');

let bad = false;
if (check) {
  if (!fs.existsSync(hantFile) || fs.readFileSync(hantFile, 'utf8') !== hantText) {
    console.error('zh-Hant.json 不是最新的：请运行 npm run i18n');
    bad = true;
  }
} else {
  fs.writeFileSync(hantFile, hantText);
  console.log(`zh-Hant.json：${sorted.length} 条`);
}
for (const k of Object.keys(fix)) if (!keys.has(k)) console.warn(`zh-Hant.fix.json 里的键已不用：${k}`);

// 英文
const en = read('en.json');
const missing = sorted.filter((k) => !en[k]);
const unused = Object.keys(en).filter((k) => !keys.has(k));
// 英文里可以省去某个占位（如量词），但不能出现键里没有的占位
const mismatch = sorted.filter((k) => en[k] && placeholders(en[k]).some((p) => !placeholders(k).includes(p)));
if (missing.length) {
  console.log(`\n英文缺译 ${missing.length} 条：`);
  for (const k of missing) console.log(`  ${JSON.stringify(k)}  ← ${keys.get(k)!.join(', ')}`);
}
if (unused.length) {
  console.log(`\nen.json 里已不用的 ${unused.length} 条（可删）：`);
  for (const k of unused) console.log(`  ${JSON.stringify(k)}`);
}
if (mismatch.length) {
  console.log(`\n占位对不上的 ${mismatch.length} 条：`);
  for (const k of mismatch) console.log(`  ${JSON.stringify(k)} → ${JSON.stringify(en[k])}`);
}
if (check && (missing.length || mismatch.length)) bad = true;
if (!missing.length && !unused.length && !mismatch.length) console.log('英文：齐全');

// 说明数据
const phrases = read('zh-Hant.phrases.json');
const toTwData = (s: string) => Object.entries(phrases).reduce((x, [a, b]) => x.split(a).join(b), toTw(s));
const DATA_DIR = path.join(DIR, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const usedPhrases = new Set<string>();
for (const name of DATA_NAMES) {
  const base = JSON.parse(fs.readFileSync(path.join(SRC, 'data', `${name}.json`), 'utf8'));
  const text = JSON.stringify(mapText(base, (s) => {
    const raw = toTw(s);
    for (const a of Object.keys(phrases)) if (raw.includes(a)) usedPhrases.add(a);
    return toTwData(s);
  }), null, 2) + '\n';
  const file = path.join(DATA_DIR, `${name}.zh-Hant.json`);
  if (check) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) {
      console.error(`data/${name}.zh-Hant.json 不是最新的：请运行 npm run i18n`);
      bad = true;
    }
  } else fs.writeFileSync(file, text);

  const enFile = path.join(DATA_DIR, `${name}.en.json`);
  if (!fs.existsSync(enFile)) {
    console.log(`data/${name}.en.json：还没有英文版（英文界面暂显示简体）`);
    continue;
  }
  const problems = compareShape(base, JSON.parse(fs.readFileSync(enFile, 'utf8')), name);
  if (problems.length) {
    console.log(`\ndata/${name}.en.json 与原件对不上 ${problems.length} 处：`);
    for (const p of problems) console.log(`  ${p}`);
    if (check) bad = true;
  } else console.log(`data/${name}.en.json：与原件一致`);
}
// 按条翻译的说明数据
const DB_FILE = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(ROOT, 'backend/data/dao.db');
for (const [name, spec] of Object.entries(ITEM_DATA)) {
  let base: unknown;
  if (spec.fromDb) {
    // 提要、时代说明在数据库里：读本地库（没有库就跳过，不当作错误）
    if (!fs.existsSync(DB_FILE)) {
      console.log(`data/${name}：没有数据库 ${DB_FILE}，跳过`);
      continue;
    }
    const db = new Database(DB_FILE, { readonly: true, fileMustExist: true });
    base = { texts: db.prepare('SELECT id, summary, dynasty_note FROM texts ORDER BY id').all() };
    db.close();
  } else base = JSON.parse(fs.readFileSync(path.join(SRC, 'data', `${name}.json`), 'utf8'));
  const src = itemTexts(spec, base);
  const hantTr = Object.fromEntries(
    Object.entries(src).map(([id, f]) => [id, Object.fromEntries(Object.entries(f).map(([k, s]) => {
      const raw = toTw(s);
      for (const a of Object.keys(phrases)) if (raw.includes(a)) usedPhrases.add(a);
      return [k, mapText(s, toTwData) as string];
    }))])
  );
  const text = JSON.stringify(hantTr, null, 2) + '\n';
  const file = path.join(DATA_DIR, `${name}.zh-Hant.json`);
  if (check) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) {
      console.error(`data/${name}.zh-Hant.json 不是最新的：请运行 npm run i18n`);
      bad = true;
    }
  } else fs.writeFileSync(file, text);
  const enFile = path.join(DATA_DIR, `${name}.en.json`);
  if (!check && !fs.existsSync(enFile)) fs.writeFileSync(enFile, '{}\n');
  const problems = fs.existsSync(enFile) ? compareItems(spec, base, JSON.parse(fs.readFileSync(enFile, 'utf8')), 'en') : ['还没有英文版'];
  if (problems.length) {
    console.log(`\ndata/${name}.en.json 对不上 ${problems.length} 处：`);
    for (const p of problems.slice(0, 40)) console.log(`  ${p}`);
    if (check) bad = true;
  } else console.log(`data/${name}.en.json：齐全`);
}
for (const a of Object.keys(phrases)) if (!usedPhrases.has(a)) console.warn(`zh-Hant.phrases.json 里的「${a}」已用不上`);
process.exit(bad ? 1 : 0);
