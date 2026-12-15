/**
 * 讳字的数据：data/huizi/huizi.json（一讳一条）与 data/huizi/svg/*.svg。
 * 空库首次启动时自动导入；改了数据后用 `npm run huizi:import` 重新导入（整表替换）。
 */
import type Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HUIZI_OCC_SCHEMA, rebuildHuiziOcc } from './huizi-occ.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** 讳字数据目录：默认 data/huizi，可用 HUIZI_DIR 覆盖 */
export const HUIZI_DIR = process.env.HUIZI_DIR ? path.resolve(process.env.HUIZI_DIR) : path.resolve(__dirname, '../../data/huizi');

/** 没写 glyph_source 时的字形来源 */
export const DEFAULT_GLYPH_SOURCE = 'Jigmo 字体（CC0），即 Unicode 码表字形';

export type HuiziSource =
  | { type: 'daozang'; text_id: string; juan: number; quote: string; note?: string }
  | { type: 'ref'; title: string; detail?: string; url?: string };

export interface HuiziEntry {
  id: string;
  name: string;
  deity: string;
  category: string;
  char?: string;
  ids?: string;
  /** 组字时按这个结构排版（只影响字形，如「罡」上部挤进雨头时写 ⿱雨⿱罒正）；不写即按 ids */
  compose_ids?: string;
  svg: string;
  glyph_source?: string;
  sources: HuiziSource[];
  /** 释义：这个讳是谁的、怎么用，只写出处里有的 */
  meaning?: string;
  /** 用途：在科仪、符箓里怎么用 */
  usage?: string;
  /** 释义、用途从哪里来（如「核心讳字表（项目整理，待核）」）；不写即据本条出处 */
  meaning_source?: string;
  /** 出处原文，如「《灵宝无量度人上经大法》卷二十六（亦见《道法会元》卷一）」；网页上本站有的经、卷加链接 */
  origin?: string;
  note?: string;
  /** 主字形的名称，有别的写法时写，如真武讳的「玄讳」 */
  form?: string;
  /** 同一个讳的别的写法（如真武讳的「武讳」），各有字形 */
  alt_forms?: HuiziAltForm[];
  /** 经文里同字但不作讳用的地方：「本站经文中所见」不列，阅读页也不标 */
  occ_skip?: HuiziOccSkip[];
}

/** 不算这个讳的出现处：一部经（不写 juan 即全经）或其中一卷，note 写为什么 */
export interface HuiziOccSkip {
  text_id: string;
  juan?: number;
  note?: string;
}

/** 同一个讳的另一个字形 */
export interface HuiziAltForm {
  /** 名称，如「武讳」 */
  label: string;
  char?: string;
  ids?: string;
  compose_ids?: string;
  svg: string;
  glyph_source?: string;
}

/** 导入后的另一个字形：SVG 内容已读入，码位已算好 */
export interface HuiziAltFormRow {
  label: string;
  char: string;
  codepoint: string;
  ids: string;
  svg: string;
  glyph_source: string;
}

export interface HuiziCategory {
  name: string;
  /** 这一类收什么 */
  note?: string;
}

export interface HuiziCategoryRow {
  name: string;
  sort: number;
  note: string;
}

export interface HuiziRow {
  id: string;
  sort: number;
  name: string;
  deity: string;
  category: string;
  char: string;
  codepoint: string;
  ids: string;
  svg: string;
  glyph_source: string;
  sources: string;
  meaning: string;
  usage: string;
  meaning_source: string;
  origin: string;
  note: string;
  form: string;
  /** JSON 数组，见 HuiziAltFormRow */
  alt_forms: string;
  /** JSON 数组，见 HuiziOccSkip */
  occ_skip: string;
}

export const HUIZI_SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS huizi (
  id           TEXT PRIMARY KEY,          -- 如 ziwei
  sort         INTEGER NOT NULL,          -- 在 huizi.json 中的次序
  name         TEXT NOT NULL,             -- 讳名，如「紫微讳」
  deity        TEXT NOT NULL,             -- 所属的神
  category     TEXT NOT NULL,             -- 三清 / 四御 / 雷部…
  char         TEXT NOT NULL DEFAULT '',  -- Unicode 已收时的字
  codepoint    TEXT NOT NULL DEFAULT '',  -- 如 U+3328C
  ids          TEXT NOT NULL DEFAULT '',  -- 结构式，如 ⿱雨聻
  svg          TEXT NOT NULL,             -- 字形（内联 SVG，fill=currentColor）
  glyph_source TEXT NOT NULL DEFAULT '',  -- 字形从哪里来
  sources      TEXT NOT NULL DEFAULT '[]',-- 出处（JSON 数组，见 HuiziSource）
  meaning      TEXT NOT NULL DEFAULT '',  -- 释义
  usage        TEXT NOT NULL DEFAULT '',  -- 用途
  meaning_source TEXT NOT NULL DEFAULT '', -- 释义、用途从哪里来
  origin       TEXT NOT NULL DEFAULT '',  -- 出处原文（见 parseOrigin）
  note         TEXT NOT NULL DEFAULT '',
  form         TEXT NOT NULL DEFAULT '',  -- 主字形的名称（有别的写法时），如「玄讳」
  alt_forms    TEXT NOT NULL DEFAULT '[]', -- 别的写法（JSON 数组，见 HuiziAltFormRow），如真武讳的「武讳」
  occ_skip     TEXT NOT NULL DEFAULT '[]'  -- 同字不作讳用的经、卷（JSON 数组，见 HuiziOccSkip）
);
CREATE INDEX IF NOT EXISTS idx_huizi_category ON huizi(category);
CREATE TABLE IF NOT EXISTS huizi_category (
  name TEXT PRIMARY KEY,                  -- 如「三清三宝」
  sort INTEGER NOT NULL,                  -- 在 huizi.json categories 中的次序，即筛选按钮的次序
  note TEXT NOT NULL DEFAULT ''           -- 这一类收什么
);
`;

/** 结构不对的 huizi 表（演示版、或缺新加的列的）删掉重建，随后由 data/huizi 重新导入 */
export function migrateHuiziTable(db: Database.Database) {
  const cols = (db.prepare('PRAGMA table_info(huizi)').all() as { name: string }[]).map((c) => c.name);
  if (cols.length && !['deity', 'meaning', 'usage', 'meaning_source', 'origin', 'form', 'alt_forms', 'occ_skip'].every((c) => cols.includes(c))) db.exec('DROP TABLE huizi');
  db.exec(HUIZI_SCHEMA);
  db.exec(HUIZI_OCC_SCHEMA);
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const codepointOf = (ch: string) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;

/** 出处原文的一段：引到经的那段带经名（简体）与卷序（没写卷的为 null），其余是普通文字 */
export type OriginPart = { text: string; title?: string; juan?: number | null };

/** 汉字卷数转数字：「二百六十三」→ 263；阿拉伯数字照读 */
export function juanNumber(s: string): number {
  if (/^\d+$/.test(s)) return Number(s);
  let n = 0;
  let cur = 0;
  for (const ch of s) {
    if (ch === '百') (n += (cur || 1) * 100), (cur = 0);
    else if (ch === '十') (n += (cur || 1) * 10), (cur = 0);
    else cur = '〇一二三四五六七八九'.indexOf(ch);
  }
  return n + cur;
}

/** 把出处原文切成段：「《经名》」或「《经名》卷N」一段，其余原样（〈篇名〉、「亦见」、括号等不加链接） */
export function parseOrigin(origin: string): OriginPart[] {
  const parts: OriginPart[] = [];
  const re = /《([^》]+)》(?:卷([〇一二三四五六七八九十百\d]+))?/g;
  let last = 0;
  for (const m of origin.matchAll(re)) {
    if (m.index! > last) parts.push({ text: origin.slice(last, m.index) });
    parts.push({ text: m[0], title: m[1], juan: m[2] ? juanNumber(m[2]) : null });
    last = m.index! + m[0].length;
  }
  if (last < origin.length) parts.push({ text: origin.slice(last) });
  return parts;
}

/** 读 huizi.json 与 SVG，查出格式错误（errors）；出处里的经、卷对不上本库的列在 warnings（经文可能还没导入） */
export function loadHuizi(
  dir = HUIZI_DIR,
  db?: Database.Database
): { rows: HuiziRow[]; categories: HuiziCategoryRow[]; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const file = path.join(dir, 'huizi.json');
  if (!fs.existsSync(file)) return { rows: [], categories: [], errors: [`找不到 ${file}`], warnings };
  let entries: HuiziEntry[];
  let cats: HuiziCategory[];
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    entries = json.entries;
    cats = json.categories;
    if (!Array.isArray(entries)) throw new Error('缺少 entries 数组');
    if (!Array.isArray(cats)) throw new Error('缺少 categories 数组');
  } catch (e) {
    return { rows: [], categories: [], errors: [`${file}：${(e as Error).message}`], warnings };
  }
  const categories: HuiziCategoryRow[] = [];
  cats.forEach((c, i) => {
    if (!isStr(c?.name) || !c.name.trim()) errors.push(`分类第 ${i + 1} 项：缺少 name`);
    else if (categories.some((x) => x.name === c.name)) errors.push(`分类「${c.name}」重复`);
    else categories.push({ name: c.name, sort: i + 1, note: c.note ?? '' });
  });
  const catNames = new Set(categories.map((c) => c.name));
  const seen = new Set<string>();
  const hasVolume = db?.prepare('SELECT 1 FROM volumes WHERE text_id = ? AND juan_no = ?');
  const rows: HuiziRow[] = [];
  entries.forEach((e, i) => {
    const at = `第 ${i + 1} 条（${e?.id ?? '无 id'}）`;
    for (const k of ['id', 'name', 'deity', 'category', 'svg'] as const) if (!isStr(e?.[k]) || !e[k].trim()) errors.push(`${at}：缺少 ${k}`);
    if (!isStr(e?.id)) return;
    if (!/^[a-z0-9-]+$/.test(e.id)) errors.push(`${at}：id 只能用小写字母、数字和连字符`);
    if (isStr(e.category) && e.category && !catNames.has(e.category)) errors.push(`${at}：分类「${e.category}」不在 categories 里`);
    if (seen.has(e.id)) errors.push(`${at}：id 重复`);
    seen.add(e.id);
    if (e.char && [...e.char].length !== 1) errors.push(`${at}：char 应为一个字`);
    if (!Array.isArray(e.sources ?? [])) errors.push(`${at}：sources 应为数组`);
    else if (!e.sources?.length && !e.origin?.trim()) errors.push(`${at}：至少要有一条出处（sources 或 origin）`);
    for (const s of e.sources ?? []) {
      if (s.type === 'daozang') {
        if (!isStr(s.text_id) || !Number.isInteger(s.juan) || !isStr(s.quote)) errors.push(`${at}：道藏出处要有 text_id、juan、quote`);
        else if (hasVolume && !hasVolume.get(s.text_id, s.juan)) warnings.push(`${at}：本库没有 ${s.text_id} 卷 ${s.juan}`);
      } else if (s.type === 'ref') {
        if (!isStr(s.title)) errors.push(`${at}：文献出处要有 title`);
      } else errors.push(`${at}：出处 type 只能是 daozang 或 ref`);
    }
    const readSvg = (file: unknown) => {
      const svgFile = isStr(file) ? path.join(dir, file) : '';
      if (!svgFile || !fs.existsSync(svgFile)) {
        errors.push(`${at}：找不到字形文件 ${file}`);
        return '';
      }
      const svg = fs.readFileSync(svgFile, 'utf8').trim();
      if (!svg.startsWith('<svg') || /<script|\son\w+=/i.test(svg)) errors.push(`${at}：${file} 不是干净的 SVG`);
      return svg;
    };
    const svg = readSvg(e.svg);
    const alts: HuiziAltFormRow[] = [];
    if (e.alt_forms !== undefined && !Array.isArray(e.alt_forms)) errors.push(`${at}：alt_forms 应为数组`);
    for (const [k, a] of (Array.isArray(e.alt_forms) ? e.alt_forms : []).entries()) {
      if (!isStr(a?.label) || !a.label.trim()) errors.push(`${at}：alt_forms 第 ${k + 1} 项缺少 label`);
      if (a?.char && [...a.char].length !== 1) errors.push(`${at}：alt_forms 第 ${k + 1} 项 char 应为一个字`);
      alts.push({
        label: a?.label ?? '',
        char: a?.char ?? '',
        codepoint: a?.char ? codepointOf(a.char) : '',
        ids: a?.ids ?? '',
        svg: readSvg(a?.svg),
        glyph_source: a?.glyph_source || DEFAULT_GLYPH_SOURCE,
      });
    }
    if (alts.length && !e.form?.trim()) errors.push(`${at}：有 alt_forms 时要写 form（主字形的名称）`);
    if (e.occ_skip !== undefined && !Array.isArray(e.occ_skip)) errors.push(`${at}：occ_skip 应为数组`);
    const skips = (Array.isArray(e.occ_skip) ? e.occ_skip : []).map((k) => ({ text_id: k?.text_id, ...(k?.juan != null ? { juan: k.juan } : {}), note: k?.note ?? '' }));
    for (const [k, x] of skips.entries())
      if (!isStr(x.text_id) || (x.juan !== undefined && !Number.isInteger(x.juan))) errors.push(`${at}：occ_skip 第 ${k + 1} 项要有 text_id，juan 为整数`);
    rows.push({
      id: e.id,
      sort: i + 1,
      name: e.name,
      deity: e.deity,
      category: e.category,
      char: e.char ?? '',
      codepoint: e.char ? codepointOf(e.char) : '',
      ids: e.ids ?? '',
      svg,
      glyph_source: e.glyph_source || DEFAULT_GLYPH_SOURCE,
      sources: JSON.stringify(e.sources ?? []),
      meaning: e.meaning ?? '',
      usage: e.usage ?? '',
      meaning_source: e.meaning_source ?? '',
      origin: e.origin ?? '',
      note: e.note ?? '',
      form: e.form ?? '',
      alt_forms: JSON.stringify(alts),
      occ_skip: JSON.stringify(skips),
    });
  });
  return { rows, categories, errors, warnings };
}

/** 整表替换。有格式错误时不动数据库，抛出错误 */
export function importHuizi(db: Database.Database, dir = HUIZI_DIR) {
  const res = loadHuizi(dir, db);
  if (res.errors.length) throw new Error(`讳字数据有误：\n${res.errors.join('\n')}`);
  const ins = db.prepare(
    'INSERT INTO huizi (id, sort, name, deity, category, char, codepoint, ids, svg, glyph_source, sources, meaning, usage, meaning_source, origin, note, form, alt_forms, occ_skip) VALUES (@id, @sort, @name, @deity, @category, @char, @codepoint, @ids, @svg, @glyph_source, @sources, @meaning, @usage, @meaning_source, @origin, @note, @form, @alt_forms, @occ_skip)'
  );
  const insCat = db.prepare('INSERT INTO huizi_category (name, sort, note) VALUES (@name, @sort, @note)');
  db.transaction(() => {
    db.exec('DELETE FROM huizi; DELETE FROM huizi_category;');
    for (const c of res.categories) insCat.run(c);
    for (const r of res.rows) ins.run(r);
  })();
  // 讳字变了，经文中的出现处跟着重算
  rebuildHuiziOcc(db);
  return res;
}
