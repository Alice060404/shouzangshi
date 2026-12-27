/**
 * 道藏内容缺失清单：npm run gaps
 *
 * 读本地数据库（只读）与漢籍リポジトリ源文件（.kanripo/src，有则读），在 docs/gaps/ 写出：
 *   README.md          各类缺失的数目与补法
 *   1-未收经目.csv      漢籍リポジトリ目录（KR5）中有、本站没有的经
 *   2-缺编号.csv        《道藏》DZ 1–1487 中本站没有对应经的编号
 *   3-组字式.csv        Unicode 未收、以组字式表示的字（待补字图），按出现次数排序
 *   4-外字.csv          源文件中的外字实体 &KR…; 与私用区字符（导入时只能记为「缺」，可据源文件补回）
 *   5-缺字.csv          缺字：□（原文缺字）、⬤▲（录入时未能识别）、[缺]（字数不明），按卷列出
 *   9-时代不详.csv      时代不详的经；有识典古籍书目（docs/gaps/file/道教部书目）时附上书目的朝代作线索
 *   10-识典书目未收.csv  识典古籍「道教部」书目中有、本站没有的书（没有那份书目就不生成）
 *   11-讳字候选.csv      神仙讳字的候选：经文里雨字头的字（如玉清讳「霐」），每字一行
 *   12-讳字出处.csv      这些字在经文里的每一处，附前面「諱」处初拟的神名
 *   16-神仙圣诞终核.csv  道历页神仙圣诞的终核结果、出处核对与本站经文里的线索
 *   17-残卷.csv        同一部经别的卷都有正文、这一卷几乎没有的（如《南华真经》卷一、卷二）
 *   22-道史待核.csv    道史页每条大事的年份、出处，待对书核页码
 *   23-疑为误字.csv    不是异体、而是录入或识读时的错字（字与「疑为」人工定），每处一行
 *   24-疑似识读错误卷.csv  非漢籍リポジトリ来源、识读错误明显偏多的卷
 *   25-读者勘误.csv    读者在网站上提交的勘误（取回的线上 errata.db 在 backend/data/errata-server.db，没有就照旧）
 *   26-无叶码经.csv    正文里没有底本叶码 [页:] 的经（书影无法按叶自动对上）
 *   18-识典经分卷.csv  （由 npm run books:convert 生成，这里只登记）按识典编号整理的书的自动分卷
 *   27-三家本书影待对.csv （由 npm run scans:build 生成，这里只登记）三家本书影对不上、不出书影的卷
 *   32-书影校字.csv     （由 npm run proof:build 生成，这里只登记）有三家本书影的缺字 ⬤、[缺]、□，每处一行，供校字页 /proof 对照书影认字
 *   28-道韵曲目待补.csv  （人工整理，只登记）道韵页曲目清单
 *   29-道韵失效.csv、30-道韵最初出处待补.csv （由 npm run audio:check 生成，只登记）
 *   31-名经简介草稿.csv （人工整理，只登记）名经的简介与异名草稿，核定后由 npm run catalog:drafts 写进 data/title-alts.json
 *   34-缺段.csv         （人工整理，只登记）成段、成面的缺文：底本缺叶、漏拍、源文漏录
 *   35-药地炮庄眉批疑漏.csv （人工整理，只登记）《药地炮庄》书影有眉批、录文疑漏的页
 *   36-南华真经副墨经文疑脱.csv （人工整理，只登记）《副墨》所录《庄子》经文比通行本少字的地方
 * CSV 带 BOM，可直接用 Excel 打开。导入新数据后重跑即可更新。
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eraAdvice, eraOf, looksLikeVariant, shelfmark, similarity, sourceOf, titleKey, withoutShelfmark, type ShidianBook } from './catalog/shidian.js';
import { readCsvRecords } from './glyphs/recognized.js';
import { commonChars, findRainGlyphs, loadRainChars } from './huizi/glyphs.js';
import { parseOrigin } from '../src/huizi.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'docs/gaps');
const SRC = path.join(ROOT, '.kanripo/src');
const DB = process.env.DB_PATH ?? path.join(ROOT, 'backend/data/dao.db');
const SITE = 'https://dao.litcheng.com';

const db = new Database(DB, { readonly: true });
interface TextRow { id: string; dz_no: number | null; title_s: string; bu: string | null; collection: string; source: string }
interface VolRow { text_id: string; juan_no: number; title_s: string; raw: string }
const texts = db.prepare('SELECT id, dz_no, title_s, bu, collection, source FROM texts').all() as TextRow[];
const PAGE_RE = /\[(?:页|頁):[^\]]*\]/g;
const rawVols = db.prepare('SELECT text_id, juan_no, title_s, raw FROM volumes ORDER BY text_id, juan_no').all() as VolRow[];
/** 有底本叶码的经（第 26 项用）；其余各项一律先去掉叶码再看：叶码夹在字中间会挡住讳文、行首圈号的判断，也会挤短上下文片段 */
const pagedTexts = new Set(rawVols.filter((v) => /\[(?:页|頁):/.test(v.raw)).map((v) => v.text_id));
const vols = rawVols.map((v) => ({ ...v, raw: v.raw.replace(PAGE_RE, '') }));
const textById = new Map(texts.map((t) => [t.id, t]));
/** 对应的漢籍リポジトリ编号：取自漢籍リポジトリ的看 digital；自行整理的经在 notes 写「据漢籍リポジトリ目录 KR…」 */
const krOf = (t: TextRow) => {
  const s = JSON.parse(t.source) as { digital?: string; notes?: string };
  const m = s.digital?.match(/KR5[a-z]\d{4}/i) ?? s.notes?.match(/漢籍リポジトリ目录 (KR5[a-z]\d{4})/i)?.slice(1);
  return m?.[0]?.replace(/^kr/i, 'KR');
};
const siteByKr = new Map<string, TextRow>();
for (const t of texts) {
  const kr = krOf(t);
  if (kr && !siteByKr.has(kr)) siteByKr.set(kr, t);
}
const url = (id: string, juan?: number) => `${SITE}/daozang/${id.toLowerCase()}${juan ? `/${juan}` : ''}`;
const where = (v: VolRow) => `${textById.get(v.text_id)?.title_s ?? v.text_id} ${v.title_s}`;

/**
 * 标记文本 → 便于阅读的片段：注、疏、校、题等标记只去掉方括号与关键字，页码整个去掉；
 * 组字式与 [缺] 原样保留。片段可能从标记中间截起，配不上的 ] 直接丢掉
 */
function plain(s: string) {
  s = s.replace(/\[(?:页|頁):[^\]]*\]/g, '');
  let out = '';
  const stack: boolean[] = []; // true：这对方括号要保留
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '[') {
      const kw = s.slice(i + 1).match(/^(?:注|疏|校|偈|图|圖|字|题2?|題2?):/);
      if (kw) {
        stack.push(false);
        i += kw[0].length;
      } else {
        stack.push(true);
        out += ch;
      }
    } else if (ch === ']') {
      if (stack.pop()) out += ch;
    } else if (!/\s/.test(ch)) out += ch;
  }
  return out;
}
const around = (raw: string, i: number, len: number) => plain(raw.slice(Math.max(0, i - 24), i)) + '【' + raw.slice(i, i + len) + '】' + plain(raw.slice(i + len, i + len + 24));

function csv(name: string, header: string[], rows: (string | number)[][]) {
  const q = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
  fs.writeFileSync(path.join(OUT, name), '﻿' + [header, ...rows].map((r) => r.map(q).join(',')).join('\r\n') + '\r\n');
  return rows.length;
}
fs.mkdirSync(OUT, { recursive: true });

/* ---------- 1. 未收经目（据漢籍リポジトリ KR5 目录） ---------- */
interface CatEntry { kr: string; dz: string; title: string; bu: string; zhdz: string }
const catalog: CatEntry[] = [];
const catDir = path.join(SRC, 'KR-Catalog/KR');
const haveSrc = fs.existsSync(catDir);
if (haveSrc)
  for (const f of fs.readdirSync(catDir).filter((f) => /^KR5[a-z]\.txt$/.test(f)).sort()) {
    let bu = '';
    let cur: CatEntry | null = null;
    for (const line of fs.readFileSync(path.join(catDir, f), 'utf8').split(/\r?\n/)) {
      const sec = line.match(/^\*\* KR5[a-z] \S+ (.+)$/);
      if (sec) bu = sec[1].trim();
      const m = line.match(/^\*\*\* (KR5[a-z]\d{4}) (.+?)(?:--.*)?$/);
      if (m) catalog.push((cur = { kr: m[1], dz: '', title: m[2].trim(), bu, zhdz: '' }));
      const dz = line.match(/^:DZ:\s*(\S+)/);
      if (dz && cur) cur.dz = dz[1];
      // 《中华道藏》册与页，如 ZHDZ26p0035 → 第 26 册第 35 页（00p0000 表示未收）
      const zh = line.match(/^:ZHDZ:\s*ZHDZ(\d+)p(\d+)/);
      if (zh && cur && Number(zh[1])) cur.zhdz = `第 ${Number(zh[1])} 册第 ${Number(zh[2])} 页`;
    }
  }
const failures = new Set(
  fs.existsSync(path.join(SRC, 'fetch-failures.txt'))
    ? fs.readFileSync(path.join(SRC, 'fetch-failures.txt'), 'utf8').split(/\s+/).filter(Boolean)
    : []
);
const repoDir = path.join(SRC, 'repos');
/** 源文件里的汉字数（去掉 org 标头与标记）：太少说明漢籍リポジトリ只有目录信息、没有正文 */
const hanCount = (kr: string) => {
  const dir = path.join(repoDir, kr);
  if (!fs.existsSync(dir)) return -1;
  let n = 0;
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.txt')))
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/))
      if (!line.startsWith('#') && !line.startsWith(':')) n += (line.match(/\p{Script=Han}/gu) ?? []).length;
  return n;
};
const missingTexts = catalog
  .filter((c) => !siteByKr.has(c.kr))
  .map((c) => {
    const han = c.kr.startsWith('KR5j') || failures.has(c.kr) ? 0 : hanCount(c.kr);
    const reason = c.kr.startsWith('KR5j')
      ? '敦煌文献：漢籍リポジトリ未在 GitHub 公开'
      : failures.has(c.kr)
        ? '下载失败（GitHub 上取不到）'
        : han < 0
          ? '源文件不在本地'
          : han < 100
            ? '漢籍リポジトリ只有目录信息，没有正文'
            : fs.readdirSync(path.join(repoDir, c.kr)).some((f) => f.endsWith('.txt') && !new RegExp(`^${c.kr}_\\d{3}\\.txt$`).test(f))
              ? '有正文，但源文件名不合 KR…_NNN.txt（如 _000a），转换程序没有读到，可修'
              : '有正文但未导入（转换未通过，需查转换报告）';
    return [c.kr, /^DZ\d/.test(c.dz) ? c.dz : '', c.title, c.bu, c.zhdz, reason];
  })
  // 先列能找到出处的（非敦煌），再列敦煌文献
  .sort((a, b) => Number(String(a[5]).startsWith('敦煌')) - Number(String(b[5]).startsWith('敦煌')) || String(a[0]).localeCompare(String(b[0])));
const n1 = csv('1-未收经目.csv', ['KR 编号', 'DZ 编号', '经名（目录原文）', '部', '《中华道藏》位置', '原因'], missingTexts);
const byReason = new Map<string, number>();
for (const r of missingTexts) byReason.set(String(r[5]), (byReason.get(String(r[5])) ?? 0) + 1);

/* ---------- 2. 缺 DZ 编号 ---------- */
const haveDz = new Set(texts.map((t) => t.dz_no).filter((n): n is number => n != null));
const catByDz = new Map(catalog.filter((c) => c.dz).map((c) => [Number(c.dz.replace(/\D/g, '')), c]));
const missingDz = Array.from({ length: 1487 }, (_, i) => i + 1)
  .filter((n) => !haveDz.has(n))
  .map((n) => {
    const c = catByDz.get(n);
    return [`DZ${String(n).padStart(4, '0')}`, c?.kr ?? '', c?.title ?? '', c ? '目录中有，见 1-未收经目' : '漢籍リポジトリ目录中无此编号'];
  });
const n2 = csv('2-缺编号.csv', ['DZ 编号', 'KR 编号', '经名（目录原文）', '说明'], missingDz);

/* ---------- 3. 组字式 ---------- */
const ids = new Map<string, { n: number; texts: Set<string>; first: VolRow; ctx: string }>();
for (const v of vols)
  for (const m of v.raw.matchAll(/\[([⿰-⿿㇯][^[\]]*)\]/g)) {
    const e = ids.get(m[1]);
    if (e) {
      e.n++;
      e.texts.add(v.text_id);
    } else ids.set(m[1], { n: 1, texts: new Set([v.text_id]), first: v, ctx: around(v.raw, m.index!, m[0].length) });
  }
// 已有字图的（glyphs/index.json 登记、文件也在）填上文件名；没有的留空，即还要补的
const glyphIndexFile = path.join(ROOT, 'glyphs', 'index.json');
const glyphOf = new Map<string, string>();
if (fs.existsSync(glyphIndexFile))
  for (const [gid, k] of Object.entries(JSON.parse(fs.readFileSync(glyphIndexFile, 'utf8')) as Record<string, string>))
    if (!glyphOf.has(k) && fs.existsSync(path.join(ROOT, 'glyphs', `${gid}.svg`))) glyphOf.set(k, `glyphs/${gid}.svg`);
const n3 = csv(
  '3-组字式.csv',
  ['组字式', '出现次数', '涉及经数', '首见', '首见网址', '上下文', '字图文件'],
  [...ids]
    .sort((a, b) => b[1].n - a[1].n)
    .map(([k, e]) => [k, e.n, e.texts.size, where(e.first), url(e.first.text_id, e.first.juan_no), e.ctx, glyphOf.get(k) ?? ''])
);
const idsTotal = [...ids.values()].reduce((a, e) => a + e.n, 0);
const noGlyph = [...ids.keys()].filter((k) => !glyphOf.has(k));
const noGlyphOcc = noGlyph.reduce((a, k) => a + ids.get(k)!.n, 0);

/* ---------- 4. 外字（源文件中的实体与私用区字符） ---------- */
// 漢籍リポジトリ的经：转换时取 <md:> 与底本同版本的 <pb:>（涵芬楼 HFL、四库 WYG、四部丛刊 SBCK，见 kanripo/lib.ts）
const PG_EDITIONS = new Set(['HFL', 'WYG', 'SBCK']);
interface KrPageInfo { base: string; has: boolean; hasHfl: boolean; bodyTags: Set<string> }
const krPageInfo = new Map<string, KrPageInfo>();
const outer: (string | number)[][] = [];
if (fs.existsSync(repoDir))
  for (const r of fs.readdirSync(repoDir).filter((r) => r.startsWith('KR5')).sort()) {
    const pinfo: KrPageInfo = { base: '', has: false, hasHfl: false, bodyTags: new Set() };
    for (const f of fs.readdirSync(path.join(repoDir, r)).filter((f) => f.endsWith('.txt')).sort()) {
      const s = fs.readFileSync(path.join(repoDir, r, f), 'utf8');
      pinfo.base ||= s.match(/^#\+(?:PROPERTY:\s*)?BASEEDITION:?\s+(\S+)/m)?.[1] ?? '';
      const body = s.replace(/^#\+.*$/gm, '');
      for (const pm of body.matchAll(/<(md|pb):KR5\w+?_([A-Z0-9-]+)_/gi)) {
        const ed = pm[2].toUpperCase();
        pinfo.bodyTags.add(`${pm[1].toLowerCase()}:${ed}`);
        if (ed === 'HFL') pinfo.hasHfl = true;
      }
      if (body.includes('<md:') || (pinfo.base && PG_EDITIONS.has(pinfo.base) && body.includes(`_${pinfo.base}_`))) pinfo.has = true;
      const site = siteByKr.get(r);
      const juan = Number(f.match(/_(\d+)\.txt$/)?.[1] ?? 0);
      for (const m of s.matchAll(/&(KR\d+);|[-\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu)) {
        const code = m[1] ?? `U+${m[0].codePointAt(0)!.toString(16).toUpperCase()}`;
        const ctx = (s.slice(Math.max(0, m.index! - 30), m.index!) + '【' + code + '】' + s.slice(m.index! + m[0].length, m.index! + m[0].length + 30))
          .replace(/<[^>]*>|¶|\s+/g, '')
          .replace(/&KR\d+;/g, '◆');
        outer.push([code, r, f, site?.id ?? '', site ? url(site.id, juan || undefined) : '', ctx]);
      }
    }
    krPageInfo.set(r.toLowerCase(), pinfo);
  }
const n4 = csv('4-外字.csv', ['代码', 'KR 编号', '源文件', '本站编号', '本站网址', '源文件上下文（【】为该字）'], outer);

/* ---------- 5. 缺字 ---------- */
// □：原文缺字（每个一字）；⬤：源文件里录入时未能识别的字（每个一字）；
// [缺]：缺字数目不明。▲ 不算：多为原书有意隐去的神名讳字（如「三天隱名▲▲▲」）
const KINDS = [/□/g, /⬤/g, /\[缺\]/g];
const totals = [0, 0, 0];
const kindTexts = [new Set<string>(), new Set<string>(), new Set<string>()];
const gapRows: (string | number)[][] = [];
for (const v of vols) {
  const hits = KINDS.map((re) => [...v.raw.matchAll(re)]);
  if (hits.every((h) => !h.length)) continue;
  hits.forEach((h, k) => {
    totals[k] += h.length;
    if (h.length) kindTexts[k].add(v.text_id);
  });
  const first = hits.flat().sort((x, y) => x.index! - y.index!)[0];
  const t = textById.get(v.text_id);
  gapRows.push([v.text_id, t?.title_s ?? '', v.title_s, ...hits.map((h) => h.length), url(v.text_id, v.juan_no), around(v.raw, first.index!, first[0].length)]);
}
const sum = (r: (string | number)[]) => (r[3] as number) + (r[4] as number) + (r[5] as number);
gapRows.sort((a, b) => sum(b) - sum(a));
const n5 = csv(
  '5-缺字.csv',
  ['本站编号', '经名', '卷', '□（原文缺字）', '⬤（录入时未识别）', '[缺]（字数不明）', '网址', '首处上下文'],
  gapRows
);
const [boxes, dots, ques] = totals;

/* ---------- 识典古籍道教部书目（项目负责人自行整理，docs/gaps/file，不进 git；没有就跳过） ---------- */
const SHIDIAN = path.join(OUT, 'file/道教部书目/道教部书目.json');
const shidian: ShidianBook[] = fs.existsSync(SHIDIAN) ? JSON.parse(fs.readFileSync(SHIDIAN, 'utf8')).books : [];
/** 本站经 id → 书目里对得上的条目（不含朝代只记刊刻年代的《道藏》另一份目录） */
const shidianOf = new Map<string, ShidianBook[]>();
const missRows: { src: string; verdict: string; key: string; row: (string | number)[] }[] = [];
let shidianCovered = 0;
if (shidian.length) {
  const { Converter } = await import('opencc-js/t2cn');
  const toS = Converter({ from: 't', to: 'cn' });
  const site = db.prepare('SELECT id, dz_no, title_s, title_t, title_alt FROM texts').all() as { id: string; dz_no: number | null; title_s: string; title_t: string; title_alt: string }[];
  const byKey = new Map<string, string[]>();
  for (const t of site)
    for (const name of [t.title_t, t.title_s, ...(JSON.parse(t.title_alt || '[]') as string[])]) {
      const k = titleKey(name, toS);
      if (k && !byKey.get(k)?.includes(t.id)) byKey.set(k, [...(byKey.get(k) ?? []), t.id]);
    }
  const keys = [...byKey.keys()];
  const siteIds = new Set(site.map((t) => t.id));
  // 按识典编号整理导入的书（npm run books:convert）：source.notes 写着「识典编号 ZWDS0009、ZHXDZ008」
  const imported = new Set<string>();
  for (const t of db.prepare("SELECT source FROM texts WHERE source LIKE '%识典编号%'").all() as { source: string }[]) {
    const m = (JSON.parse(t.source) as { notes?: string }).notes?.match(/识典编号 ([^（；]+)/);
    for (const c of m?.[1].split('、') ?? []) imported.add(c.trim());
  }
  const note = (b: ShidianBook, ids: string[]) => {
    if (sourceOf(b) === '道藏（另一份目录）') return;
    for (const id of ids) shidianOf.set(id, [...(shidianOf.get(id) ?? []), b]);
  };
  const groups = new Map<string, { books: ShidianBook[]; near: string; score: number }>();
  for (const b of shidian) {
    const src = sourceOf(b);
    // DZ 编号与本站一致（分册 DZ0263c → DZ0263C）；DZ0001B 这类本站没有的分册号按经名比
    const dzId = src === '道藏' ? b.bookId.toUpperCase() : '';
    // 本站分作几部的（DZ0492 → DZ0492A–C）也算收了
    const dzHits = !dzId ? [] : siteIds.has(dzId) ? [dzId] : /^DZ\d{4}$/.test(dzId) ? [...siteIds].filter((id) => id.startsWith(dzId)) : [];
    // 《道藏》的另一份目录：本站 DZ 1–1487 俱全，对不上的只是经名写法不同（「宋徽宗御注西昇經」即 DZ0666 西昇經）
    if (dzHits.length || src === '道藏（另一份目录）') {
      note(b, dzHits);
      shidianCovered++;
      continue;
    }
    if (imported.has(b.bookId)) {
      shidianCovered++;
      continue;
    }
    const k = titleKey(b.bookName, toS);
    const exact = byKey.get(k) ?? byKey.get(titleKey(b.displayName, toS));
    if (exact) {
      // 同名的经不止一部时（「道德真經註」本站有 7 部）对不准是哪一部，不拿来补时代
      if (exact.length === 1) note(b, exact);
      shidianCovered++;
      continue;
    }
    let near = '', score = 0;
    for (const sk of keys) {
      const s = similarity(k, sk);
      if (s > score) [score, near] = [s, sk];
    }
    // 《道藏》《道藏辑要》的条目本站都有，对不上的只是经名写法不同（梓潼／梓童、言外旨／言外經旨）
    if ((src === '道藏' || src === '道藏（另一份目录）' || src === '道藏辑要') && score >= 0.6) {
      shidianCovered++;
      continue;
    }
    const gk = titleKey(b.bookName, toS, true);
    const g = groups.get(gk) ?? { books: [], near: score >= 0.6 ? near : '', score };
    g.books.push(b);
    groups.set(gk, g);
  }
  const SRC_ORDER = ['中华续道藏', '藏外道书', '道藏辑要', '道藏（另一份目录）', '道藏', '其他', '敦煌吐鲁番写本'];
  for (const [gk, g] of groups) {
    const b = g.books[0];
    const srcs = [...new Set(g.books.map(sourceOf))].sort((x, y) => SRC_ORDER.indexOf(x) - SRC_ORDER.indexOf(y));
    const nearIds = g.near ? byKey.get(g.near)! : [];
    const nearText = nearIds.map((id) => `${id} ${site.find((t) => t.id === id)!.title_t}`).join('；');
    const verdict = !g.near ? '未收' : looksLikeVariant(titleKey(b.bookName, toS), g.near) ? '经名只差一两字，疑即本站此经' : '本站有相近的经（注本、节本或异名），待核';
    const flags = [
      /^(NGJ|ZDCS)/.test(b.bookId) ? '似非道经（识典分类有误）' : '',
      /民国/.test(b.dynasty) ? '近人著作' : '',
      srcs[0] === '敦煌吐鲁番写本' && g.near ? '本站所收为传世本，写本可作校本或补缺卷' : '',
    ].filter(Boolean);
    missRows.push({
      src: srcs[0],
      verdict,
      key: gk,
      row: [
        withoutShelfmark(b.displayName),
        srcs.join('、'),
        g.books.map((x) => x.bookId).join('、'),
        [...new Set(g.books.map((x) => shelfmark(x.bookName)).filter(Boolean))].join('、'),
        [...new Set(g.books.map((x) => x.dynasty))].join('、'),
        [...new Set(g.books.map((x) => x.authorText))].join('；'),
        b.categoryPath.replace(/^道教部 \/ /, ''),
        nearText,
        verdict,
        flags.join('；'),
        b.url,
        '',
      ],
    });
  }
  const VERDICT_ORDER = ['未收', '本站有相近的经（注本、节本或异名），待核', '经名只差一两字，疑即本站此经'];
  missRows.sort((x, y) => SRC_ORDER.indexOf(x.src) - SRC_ORDER.indexOf(y.src) || VERDICT_ORDER.indexOf(x.verdict) - VERDICT_ORDER.indexOf(y.verdict) || x.key.localeCompare(y.key, 'zh'));
}
/** 已有 CSV 里填好的列（按第一列的编号），重跑时保留 */
function keepFilled(file: string, col: string, keyCol?: string): Map<string, string> {
  const f = path.join(OUT, file);
  if (!fs.existsSync(f)) return new Map();
  const { head, rows } = readCsvRecords(f);
  const i = head.indexOf(col);
  const k = keyCol ? Math.max(0, head.indexOf(keyCol)) : 0;
  return new Map(i < 0 ? [] : rows.filter((r) => r[i]?.trim()).map((r) => [r[k], r[i]]));
}
const n10 = shidian.length
  ? (() => {
      const filled = keepFilled('10-识典书目未收.csv', '处理（填）', '识典编号');
      return csv(
        '10-识典书目未收.csv',
        ['经名（识典）', '出处（据编号推断）', '识典编号', '写本馆藏号', '朝代（识典）', '撰者（识典）', '识典分类', '本站相近的经', '判断', '备注', '识典网址', '处理（填）'],
        missRows.map(({ row }) => {
          row[11] = filled.get(String(row[2])) ?? '';
          return row;
        })
      );
    })()
  : null;
const n10By = (f: (r: (typeof missRows)[number]) => boolean) => missRows.filter(f).length;

/* ---------- 9. 时代不详 ---------- */
// 目录没写时代、撰者也没有朝代的经：检索的「朝代」筛选里归入「不详」。有识典书目时附上书目的朝代作线索
const eraFilled = keepFilled('9-时代不详.csv', '时代（填）');
const noteFilled = keepFilled('9-时代不详.csv', '时代说明（填）');
let n9Hint = 0, n9Doubt = 0;
// 填过「时代（填）」、导入后已改正的经也留在表里（排在最后）：重新导入时还要靠这一列，删了就又变回「不详」
const eraTexts = (db.prepare('SELECT id, dz_no, title_s, bu, collection, authors, source, dynasty, dynasty_note FROM texts ORDER BY id').all() as (TextRow & { authors: string; dynasty: string | null; dynasty_note: string })[])
  .filter((t) => t.dynasty === '不详' || eraFilled.has(t.id) || noteFilled.has(t.id))
  .sort((a, b) => Number(a.dynasty !== '不详') - Number(b.dynasty !== '不详'));
const n9Done = eraTexts.filter((t) => t.dynasty !== '不详').length;
const eraRows = eraTexts.map((t) => {
  const src = JSON.parse(t.source) as { notes?: string };
  const zh = src.notes?.match(/ZHDZ(\d+)p(\d+)/);
  const au = (JSON.parse(t.authors || '[]') as { name: string; role: string }[]).map((a) => `${a.name} ${a.role}`).join('、');
  const hits = shidianOf.get(t.id) ?? [];
  const { hint, doubts, note } = eraAdvice(hits, t.collection);
  if (hits.length) n9Hint++;
  if (hint && doubts.length) n9Doubt++;
  return [
    t.id, t.title_s, t.bu ?? t.collection, t.dz_no ? `DZ${String(t.dz_no).padStart(4, '0')}` : '', au,
    zh && Number(zh[1]) ? `第 ${Number(zh[1])} 册第 ${Number(zh[2])} 页` : '', url(t.id),
    [...new Set(hits.map((b) => b.dynasty))].join('、'),
    [...new Set(hits.map((b) => b.authorText))].join('；'),
    hint, doubts.join('；'), note, hits[0]?.url ?? '',
    eraFilled.get(t.id) ?? '',
    noteFilled.get(t.id) ?? '',
    [t.dynasty !== '不详' ? `已改正为「${t.dynasty}」` : '', t.dynasty_note ? '已加时代说明' : ''].filter(Boolean).join('；'),
  ];
});
const n9 = csv('9-时代不详.csv', ['本站编号', '经名', '部', 'DZ 编号', '撰者', '《中华道藏》位置', '网址', '朝代（识典）', '撰者（识典）', '建议时代', '存疑', '建议说明', '识典网址', '时代（填）', '时代说明（填）', '状态'], eraRows);

/* ---------- 11、12. 讳字 ---------- */
// 神仙讳字（如玉清讳「霐」= ⿱雨泓）：每个雨字头的字一行（11），每处出现一行（12）。见 backend/scripts/huizi/glyphs.ts
const zhdzOf = (t: TextRow) => {
  const zh = (JSON.parse(t.source) as { notes?: string }).notes?.match(/ZHDZ(\d+)p(\d+)/);
  return zh && Number(zh[1]) ? `第 ${Number(zh[1])} 册第 ${Number(zh[2])} 页` : '';
};
const srcFileOf = (t: TextRow, juan: number) => {
  const kr = krOf(t);
  const f = kr ? `${kr}_${String(juan).padStart(3, '0')}.txt` : '';
  return kr && fs.existsSync(path.join(repoDir, kr, f)) ? f : '';
};
const dzOf = (t: TextRow) => (t.dz_no ? `DZ${String(t.dz_no).padStart(4, '0')}` : '');
const rainChars = loadRainChars(path.join(ROOT, '.glyph-cache/IDS.TXT'));
const hzGlyphs = findRainGlyphs(vols, rainChars, commonChars())
  .map((c) => ({ ...c, hui: c.occurrences.filter((o) => o.inHui).length, texts: new Set(c.occurrences.map((o) => o.vol.text_id)).size }))
  // 生僻字在前、常用字在后；各自在讳文里出现过的在前，再按在讳文中次数、总次数排
  .sort((a, b) => Number(a.common) - Number(b.common) || Number(b.hui > 0) - Number(a.hui > 0) || b.hui - a.hui || b.occurrences.length - a.occurrences.length || a.glyph.localeCompare(b.glyph));
const hzKeep = ['收（填）', '神名（填）', '讳名（填）', '备注（填）'].map((c) => keepFilled('11-讳字候选.csv', c, '讳字'));
const hzOccKeep = ['神名（填）', '备注（填）'].map((c) => keepFilled('12-讳字出处.csv', c, '编号'));
const hzRows: (string | number)[][] = [];
const hzOccRows: (string | number)[][] = [];
for (const c of hzGlyphs) {
  const isIds = c.glyph.startsWith('[');
  const key = isIds ? c.glyph.slice(1, -1) : c.glyph;
  // 首例取在讳文里的那处
  const ex = c.occurrences.find((o) => o.inHui) ?? c.occurrences[0];
  const t = textById.get(ex.vol.text_id)!;
  const names = [...new Set(c.occurrences.map((o) => o.name).filter(Boolean))];
  hzRows.push([
    key, c.ids, c.ids.slice(2), isIds ? '组字式' : `U+${c.glyph.codePointAt(0)!.toString(16).toUpperCase()}`, isIds ? glyphOf.get(key) ?? '' : '',
    c.common ? '常用字（只列讳文里的）' : '', c.occurrences.length, c.texts, c.hui, names.slice(0, 5).join('、') + (names.length > 5 ? ` 等 ${names.length} 个` : ''),
    `${t.title_s} ${ex.vol.juan_no ? (vols.find((v) => v === ex.vol)?.title_s ?? '') : ''}`.trim(), ex.page, url(ex.vol.text_id, ex.vol.juan_no), around(ex.vol.raw, ex.index, c.glyph.length),
    ...hzKeep.map((m) => m.get(key) ?? ''),
  ]);
  for (const o of c.occurrences) {
    const ot = textById.get(o.vol.text_id)!;
    const okey = `${o.vol.text_id}/${o.vol.juan_no}/${o.n}`;
    hzOccRows.push([
      okey, key, o.vol.text_id, ot.title_s, (o.vol as VolRow).title_s, o.page, url(o.vol.text_id, o.vol.juan_no), o.inHui ? '是' : '', o.name,
      around(o.vol.raw, o.index, c.glyph.length), dzOf(ot), zhdzOf(ot), krOf(ot) ?? '', srcFileOf(ot, o.vol.juan_no), ...hzOccKeep.map((m) => m.get(okey) ?? ''),
    ]);
  }
}
hzOccRows.sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'en', { numeric: true }));
const n11 = csv(
  '11-讳字候选.csv',
  ['讳字', '结构', '雨头下部件', '码位', '字图文件', '常用字', '出现次数', '涉及经数', '在讳文中次数', '神名线索', '首例', '首例原书页', '首例网址', '首例上下文（【】为该字）', '收（填）', '神名（填）', '讳名（填）', '备注（填）'],
  hzRows
);
const n12 = csv(
  '12-讳字出处.csv',
  ['编号', '讳字', '本站编号', '经名', '卷', '原书页', '网址', '在讳文中', '神名线索', '上下文（【】为该字）', 'DZ 编号', '《中华道藏》位置', 'KR 编号', '源文件', '神名（填）', '备注（填）'],
  hzOccRows
);
const hzInHui = hzGlyphs.filter((c) => c.hui > 0);
const hzIds = hzGlyphs.filter((c) => c.glyph.startsWith('['));
const hzTop = hzInHui.filter((c) => !c.common).slice(0, 10).map((c) => `${c.glyph.startsWith('[') ? c.glyph.slice(1, -1) : c.glyph}（${c.hui}）`).join('、');
/* ---------- README ---------- */
// npm run glyphs 生成的两份子清单（未跑过则不列）
const glyphList = (file: string) => {
  const f = path.join(OUT, file);
  if (!fs.existsSync(f)) return null;
  return fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim()).length - 1;
};
const nUni = glyphList('3-组字式-unicode反查.csv');
const uniFile = path.join(OUT, '3-组字式-unicode反查.csv');
const nUniDone = fs.existsSync(uniFile) ? fs.readFileSync(uniFile, 'utf8').split(/\r?\n/).filter((l) => l.includes(',已换回正文,')).length : 0;
const nSub = glyphList('3-组字式-减笔认字.csv');
const glyphRows = [
  nUni === null
    ? ''
    : `| ↳ [3-组字式-unicode反查.csv](3-组字式-unicode反查.csv) | ${nUni}（已换回正文 ${nUniDone}，待核对 ${nUni - nUniDone}） | 第 3 项中按 BabelStone IDS 反查到 Unicode 已收的字（由 \`npm run glyphs\` 生成） | 核对候选字与上下文，无误的在「采纳（填）」列填「是」，重新转换、导入那部经后正文即改用该字；换回正文的行留在表末、标「已换回正文」，不要删 |\n`,
  nSub === null
    ? ''
    : `| ↳ [3-组字式-减笔认字.csv](3-组字式-减笔认字.csv) | ${nSub} | 第 3 项中含减笔符 ㇯ 的组字式（由 \`npm run glyphs\` 生成） | 看上下文认字：是现成的字就在「认定字」列填上，重新转换、导入那部经后正文即改用该字（见 README）；确是未收字的，核对自动改写出的字图，「待手修」的在 \`glyphs/overrides.txt\` 补 KAGE 数据 |\n`,
].join('');
// npm run kanripo:composites 生成的：含「+」「@」、转换不了或需核对的组字式
const cxFile = path.join(OUT, '3-组字式-无法转换.csv');
const cxLines = fs.existsSync(cxFile) ? fs.readFileSync(cxFile, 'utf8').split(/\r?\n/).slice(1).filter((l) => l.trim()) : null;
const cxRow =
  cxLines === null
    ? ''
    : `| ↳ [3-组字式-无法转换.csv](3-组字式-无法转换.csv) | ${cxLines.length}（未能转换 ${cxLines.filter((l) => l.includes('未能转换')).length}，需核对 ${cxLines.filter((l) => l.includes('需核对')).length}） | 源文件里含「+」「@」等、IDS 直接表达不了的组字式中，求不出（正文显示为「缺」）或自动求出但需核对的（由 \`npm run kanripo:composites\` 生成） | 对照影印本，在「改为（填）」列填上字、组字式或 [圈:…] 这样的标记，重跑 \`npm run kanripo:composites\`，再重新转换、导入那部经 |\n`;
// npm run books:convert 生成的：自行整理的经文里待核的字
const selfFile = path.join(OUT, '6-自录经待核.csv');
const selfLines = fs.existsSync(selfFile) ? fs.readFileSync(selfFile, 'utf8').split(/\r?\n/).slice(1).filter((l) => l.trim()) : null;
const selfRow =
  selfLines === null
    ? ''
    : `| [6-自录经待核.csv](6-自录经待核.csv) | ${selfLines.length} | 项目负责人自行整理的经文（\`docs/gaps/file\`，见 README「自行整理的经文」）里，代替未录字的「1」、空格（暂显示为「缺」，项目负责人决定以后再补；录入残留的「/」转换时已删去），以及看出的缺文（由 \`npm run books:convert\` 生成） | 对照「影像页序」那一页的原书影像，在整理稿 book.json 里改正，重跑 \`npm run books:convert\`，再导入那部经 |\n`;
// npm run books:convert 生成的：自行整理的经文里按形式认作小标题的短句
const shFile = path.join(OUT, '8-自录经小标题.csv');
const shLines = fs.existsSync(shFile) ? fs.readFileSync(shFile, 'utf8').split(/\r?\n/).slice(1).filter((l) => l.trim()) : null;
const shRow =
  shLines === null
    ? ''
    : `| [8-自录经小标题.csv](8-自录经小标题.csv) | ${shLines.length}（作小标题 ${shLines.filter((l) => l.includes(',作小标题,')).length}） | 自行整理的经文里八字以内、不带标点、后接正文的短句（小节名），转换时认作小标题；看过上下文不作的写明原因（由 \`npm run books:convert\` 生成） | 核对「处理」：要改的在 \`backend/scripts/books/lib.ts\` 的 BOOKS 里加进或移出 notHeadings，重跑后导入 |\n`;
// npm run books:convert 生成的：按识典编号整理的书的自动分卷
const planFile = path.join(OUT, '18-识典经分卷.csv');
const planRecs = fs.existsSync(planFile) ? readCsvRecords(planFile) : null;
const planRow =
  planRecs === null
    ? ''
    : `| [18-识典经分卷.csv](18-识典经分卷.csv) | ${planRecs.rows.length}（「要看」不空的 ${planRecs.rows.filter((r) => r[planRecs.head.indexOf('要看')]?.trim()).length}，已填「改为」的 ${planRecs.rows.filter((r) => r[planRecs.head.indexOf('改为（填）')]?.trim()).length}） | 项目负责人按识典编号整理的书（\`docs/gaps/file\` 里与第 10 项「未收」对得上的）转换时的自动分卷：章名是「卷N」之类的各起一卷，其余整部一卷、各章作标题。「要看」列出没有卷名的卷、一卷超过 8 万字的、只有一章像卷名的（由 \`npm run books:convert\` 生成；本站编号记在 \`backend/scripts/books/shidian-ids.tsv\`，只追加不改） | 分得不对的在「改为（填）」写：\`一卷\`、\`每章一卷\`，或逐卷写 \`0:序=1-2；1:卷上=3-5；2:卷下=6,7\`（卷序:卷名=章节序号，0 为卷首），重跑 \`npm run books:convert\` 后导入那部经。重跑时已填的保留 |
`;
// npm run kanripo:line-review 生成的：行类型拿不准、要按经确认的
const lrFile = path.join(OUT, '7-行类型待确认.csv');
const lrLines = fs.existsSync(lrFile) ? fs.readFileSync(lrFile, 'utf8').split(/\r?\n/).slice(1).filter((l) => l.trim()) : null;
const lrRow =
  lrLines === null
    ? ''
    : `| [7-行类型待确认.csv](7-行类型待确认.csv) | ${lrLines.length}（低格折行 ${lrLines.filter((l) => l.includes(',低格折行,')).length} 部，两行小标题 ${lrLines.filter((l) => l.includes(',两行小标题,')).length} 部） | 转换程序分不清的两种行，按经列出、附例子：低三格以上写满接行、但只接两行或含长小注的（现逐行显示）；低两格两行连着的小标题（现进卷内目录）（由 \`npm run kanripo:line-review\` 生成） | 打开网址看那部经，在「处理（填）」填「合并」「合并两行」「列表」或「照旧」，重新转换、导入那部经即按此处理（现已全部按规则填好，见备注） |\n`;
const hzMd = `| [11-讳字候选.csv](11-讳字候选.csv) | ${n11}（在讳文中出现过的 ${hzInHui.length}；组字式 ${hzIds.length}） | 神仙讳字的候选：经文里雨字头的字（如玉清讳「霐」= ⿱雨泓），每字一行。Unicode 已收的据 BabelStone IDS 认出，组字式取 ⿱雨 开头的；常用字（雲、雷、霍…）只算出现在讳文里的那几处 | 先看「在讳文中次数」大于 0 的。是讳字的，「收（填）」填「收」，「神名（填）」填所属的神，「讳名（填）」填如「玉清讳」；不是的填「不收」。重跑时已填的保留 |\n| [12-讳字出处.csv](12-讳字出处.csv) | ${n12} | 第 11 项每个字在经文里的每一处，「神名线索」取前面四十字内「諱」处初拟的神名 | 一字归属不明、或不同经里归属不同时，在这里逐处填「神名（填）」。重跑时已填的保留 |\n`;
// 人工整理的：清末民国以来日常常见流行经文、科仪、宝忏、善书与丹经清单
const popFile = path.join(OUT, '19-清末民国流行经文.csv');
const popRecs = fs.existsSync(popFile) ? readCsvRecords(popFile) : null;
const popRow =
  popRecs === null
    ? ''
    : (() => {
        const idx = (k: string) => popRecs.head.indexOf(k);
        const rows = popRecs.rows.filter((r) => r[0]?.trim());
        const cnt = (col: string, val: string) => rows.filter((r) => r[idx(col)] === val).length;
        const done = rows.filter((r) => r[idx('处理（填）')]?.trim()).length;
        const high = cnt('收录优先级', '高');
        const highTodo = rows.filter((r) => r[idx('收录优先级')] === '高' && !r[idx('处理（填）')]?.trim()).length;
        const medTodo = rows.filter((r) => r[idx('收录优先级')] === '中' && !r[idx('处理（填）')]?.trim()).length;
        return `| [19-清末民国流行经文.csv](19-清末民国流行经文.csv) | ${rows.length}（未收 ${cnt('本站收录状态', '未收')}、仅收早期或异名本 ${cnt('本站收录状态', '仅收早期或异名本')}、仅收部分单篇或注本 ${cnt('本站收录状态', '仅收部分单篇或注本')}、已收 ${cnt('本站收录状态', '已收')}；高优先级待补 ${highTodo}（共 ${high} 条，已处理 ${high - highTodo}）、中优先级待补 ${medTodo}，已填「处理」的 ${done}） | 联网梳理并对照本站数据库核验的清末民国以来日常常见流行道教经文、科仪、宝忏、善书、丹经与日用通书（人工整理，不由脚本生成），涵盖宫观功课与宝诰 ${cnt('类别', '宫观功课与宝诰')}、斋醮科仪 ${cnt('类别', '斋醮科仪')}、通行宝忏与神明经 ${cnt('类别', '通行宝忏与神明经')}、善书鸾书与宝卷 ${cnt('类别', '善书鸾书与宝卷')}、内丹名著与道书丛编 ${cnt('类别', '内丹名著与道书丛编')}、日用通书与方术 ${cnt('类别', '日用通书与方术')} | 按「收录优先级」与「本站收录状态」筛选，优先补收「高」优先级条目（其中《性命圭旨》《吕祖全书》《正一天师科书集》《历代神仙通鉴》《列仙全传》《女金丹》等在 10 号识典未收清单已有线索）；找到公版底本整理导入后，在「处理（填）」「底本与备注（填）」登记 |\n`;
      })();
// 人工整理的：讳字大全里还缺字形或出处、要项目负责人去找的大讳
const hzTodoFile = path.join(OUT, '13-讳字待补.csv');
const hzTodo = fs.existsSync(hzTodoFile) ? readCsvRecords(hzTodoFile).rows.filter((r) => r[0]?.trim()) : null;
const hzTodoRow =
  hzTodo === null
    ? ''
    : `| [13-讳字待补.csv](13-讳字待补.csv) | ${hzTodo.length}（已填字形或出处的 ${hzTodo.filter((r) => r[6]?.trim() || r[7]?.trim()).length}） | 讳字大全（\`data/huizi\`）想收、但还缺字形或出处，或字形要对照原书核对的讳，按网页上的分类排（人工整理，不由脚本生成）。一组几个字的（如北斗七星讳）每字补一条 | 找到字形（图片或结构式）与出处（书名、版本、页码）填进「字形（填）」「出处（填）」，交给 Claude 补进 \`data/huizi\` 后运行 \`npm run huizi:import\` |
`;
/* ---------- 14. 核心讳字表待核 ---------- */
// 项目负责人提供的核心讳字表（data/huizi/core-table.json）：字形、释义、用途、出处都已收进讳字大全；2026-12-04 项目负责人已逐条核对。
// 逐条查本站录文：所引的经有没有、那一卷里有没有这个字、有没有「諱」。
type SiteForm = { id?: string; char?: string; ids?: string; alt_forms?: SiteForm[] };
type CoreItem = { id: string; name: string; deity: string; ids: string; unicode: string | null; category: string; tags: string[]; source: string; origin?: string; meaning?: string; usage: string };
const coreFile = path.join(ROOT, 'data/huizi/core-table.json');
const coreItems: CoreItem[] = fs.existsSync(coreFile) ? JSON.parse(fs.readFileSync(coreFile, 'utf8')).items : [];
const siteHuizi = new Map(
  (JSON.parse(fs.readFileSync(path.join(ROOT, 'data/huizi/huizi.json'), 'utf8')).entries as SiteForm[]).map((e) => [e.id, e])
);
// 表的前 7 条即讳字大全原有的 7 条，其余收作 hz-编号
// 2026-12-04 项目负责人更正：北帝即紫微大帝，北帝讳并入紫微讳；真武的玄讳、武讳是一位神的两种写法，合为一条
const CORE_OLD: Record<string, string> = { HZ_001: 'yuqing', HZ_002: 'shangqing', HZ_003: 'taiqing', HZ_004: 'ziwei', HZ_005: 'leizu', HZ_006: 'doumu', HZ_007: 'ziwei', HZ_018: 'hz-017' };
const CORE_MERGED: Record<string, string> = {
  HZ_007: '2026-12-04 并入紫微讳（北帝即紫微大帝），「聻」作紫微讳下部，单书亦称北帝讳',
  HZ_018: '2026-12-04 并入真武大帝讳，作其「武讳」写法',
};
// 对照 Jigmo 字体里的码表字形看出来的（2026-12-04）
const CORE_GLYPH_NOTE: Record<string, string> = { HZ_005: '表作 ⿱雨唬，码表字形下部不是「唬」，以码表字形为准' };
// 释义里与字形或本表别处对不上的地方（2026-12-04 读表时记下）
const CORE_MEANING_NOTE: Record<string, string> = {
  HZ_001: '所引「讳谱」原文没写是哪部书',
  HZ_002: '所引「讳谱」原文没写是哪部书',
  HZ_003: '码表字形 𳉩 是 ⿱雨𣷠（𣷠 即氵+明），与释义相合（2026-12-04 改正：此前误记作 ⿱雨淍）；维基百科「讳秘字」条据《广成仪制·玉帝正朝》页 100 也作太清隐讳。⿱雨明 在本表又是南方赤老讳',
  HZ_004: '「唐代《宣室志》」「二十八画暗合二十八宿」见《弘道》2015 年第 3 期吕师《道教神諱秘字探析》（后者该文记作民间说法），已加作出处',
  HZ_005: '释义据「唬」解字，码表字形下部不是「唬」',
  HZ_029: '2026-12-04 项目负责人更正为以方色入讳（据其说依《灵宝领教济度金书》《道法会元》的五老讳体系），释义已改写；本站这两部书的录文只见「五老祕諱」字样（济度金书卷59、62、70、106），没有字形，出处要对照原书核。Unicode 17.0 扩展 J 据《梵音斗科》《道教諱字匯集》所收的五方讳是口旁一系（𳉛 从哈、𳉲 从啼、⿱雨⿰口明、⿱雨𠯐，IRG N2716R，按草案码位推定），与方色一系不同；旧写法 𳉛（从哈）留作另一写法；也有以方位入讳作 ⿱雨東（𱁛 U+3105B）的',
  HZ_030: '2026-12-04 项目负责人更正为以方色入讳（据其说依《灵宝领教济度金书》《道法会元》的五老讳体系），释义已改写；本站这两部书的录文只见「五老祕諱」字样（济度金书卷59、62、70、106），没有字形，出处要对照原书核。Unicode 17.0 扩展 J 据《梵音斗科》《道教諱字匯集》所收的五方讳是口旁一系（𳉛 从哈、𳉲 从啼、⿱雨⿰口明、⿱雨𠯐，IRG N2716R，按草案码位推定），与方色一系不同；旧写法 𬯿（从明）留作另一写法；原释义提到古谱又作「唥」，没写出处',
  HZ_031: '2026-12-04 项目负责人更正为以方色入讳（据其说依《灵宝领教济度金书》《道法会元》的五老讳体系），释义已改写；本站这两部书的录文只见「五老祕諱」字样（济度金书卷59、62、70、106），没有字形，出处要对照原书核。Unicode 17.0 扩展 J 据《梵音斗科》《道教諱字匯集》所收的五方讳是口旁一系（𳉛 从哈、𳉲 从啼、⿱雨⿰口明、⿱雨𠯐，IRG N2716R，按草案码位推定），与方色一系不同；旧写法 ⿱雨吠 Unicode 未收，已替换',
  HZ_032: '2026-12-04 项目负责人更正为以方色入讳（据其说依《灵宝领教济度金书》《道法会元》的五老讳体系），释义已改写；本站这两部书的录文只见「五老祕諱」字样（济度金书卷59、62、70、106），没有字形，出处要对照原书核。Unicode 17.0 扩展 J 据《梵音斗科》《道教諱字匯集》所收的五方讳是口旁一系（𳉛 从哈、𳉲 从啼、⿱雨⿰口明、⿱雨𠯐，IRG N2716R，按草案码位推定），与方色一系不同；旧写法 𳉲（从啼）留作另一写法。又：项目负责人此前提到翊圣（黑杀）讳也作 ⿱雨黑，与北方黑老讳同形，要查清',
  HZ_033: '2026-12-04 项目负责人更正为以方色入讳（据其说依《灵宝领教济度金书》《道法会元》的五老讳体系），释义已改写；本站这两部书的录文只见「五老祕諱」字样（济度金书卷59、62、70、106），没有字形，出处要对照原书核。Unicode 17.0 扩展 J 据《梵音斗科》《道教諱字匯集》所收的五方讳是口旁一系（𳉛 从哈、𳉲 从啼、⿱雨⿰口明、⿱雨𠯐，IRG N2716R，按草案码位推定），与方色一系不同；旧写法 ⿱雨呾 Unicode 未收，已替换',
  HZ_006: '2026-12-04 项目负责人更正：正字为 ⿱雨⿰鬼宣，木刻本「鬼」旁讹作「禾」旁，释义已改写；但 Unicode 17.0 所收「斗母令秘」𳉞（U+3325E，据《梵音斗科》）下部是「桓」（木+亘），不是「禾」；所引《先天斗母奏告玄科》本站录文（DZ1452）里没有讳字，要对照原书。𳉞 留作另一写法；又作 ⿱雨宣、⿱雨梵（𳉥 U+33265）',
  HZ_007: '2026-12-04 项目负责人更正：北帝即紫微大帝；本条已并入紫微讳，释义里「对应北极紫微大帝 / 玄天上帝」的「玄天上帝」不再采用',
  HZ_015: '2026-12-04 项目负责人更正字形为 ⿱雨壽（亦见从「長」、从「生」者），释义已据《高上神霄玉清真王紫书大法》卷一改写；但 IRG N2716R 附录 A 所列「南极讳」（出《道教讳字汇集》，草案码位 33271）字形近 ⿱雨⿰𧾷叚，与 ⿱雨壽 不同，要对照原书核',
  HZ_017: '2026-12-04 项目负责人更正：⿱雨玄、⿱雨武 是真武大帝的玄讳、武讳，合为一条，释义已改写',
  HZ_018: '2026-12-04 项目负责人更正：⿱雨玄、⿱雨武 是真武大帝的玄讳、武讳，合为一条，释义已改写',
  HZ_024: '2026-12-04 项目负责人更正：下部用繁体「煙」，不用简体「烟」',
  HZ_026: '维基百科「讳秘字」条据《广成仪制·玉帝正朝》页 101 收的太阴隐讳是 ⿱雨朒，与本表 ⿱雨月 不同，已加作另一写法「从朒」',
  HZ_021: '项目负责人提到翊圣（黑杀）讳传统又作 ⿱雨黑、⿱雨煞；要找出处，找到的可作翊圣讳的其他写法收入',
  HZ_034: '2026-12-04 项目负责人更正为 ⿱雨執（𩅀 U+29140），说旧作 ⿱雨⿰火埶 是木刻本对「執」的讹变；释义已改写。但维基百科「讳秘字」条据《广成仪制·玉帝正朝》页 103 收的萨祖隐讳正是 ⿱雨⿰火埶（下部同「爇」），已留作另一写法「从爇」，要对照原书看哪个是正字。又作 ⿱雨薩、⿱雨堅，均未见出处',
  HZ_035: '2026-12-04 项目负责人更正为 ⿱雨心（𩂈 U+29088）；原配的 ⿱雨飛（䬠）据其说是飞捷报应使者（张使者）讳或飞神、飞符讳，本站尚未收这一讳，要找出处',
  HZ_048: '结构一直是 ⿱雨罡，旧组字把「罒」挤进雨头，看起来像 ⿱雨正（正一讳），已改按三层重组；据项目负责人补上从「煞」的写法。⿱雨煞 项目负责人此前也提到是翊圣（黑杀）讳的一种写法，要查清',
  HZ_046: '2026-12-04 项目负责人改正字形为 ⿱雨⿱品山（雨头、中品、下山）；释义仍说「雨」头下从「呂」（或从「純」），要按新字形改写',
};
// 2026-12-04 项目负责人确认这些讳按网站现有字形（含与 IRG/Unicode 不一致、一形两用的），不再改
const CORE_SETTLED = new Set(['HZ_006', 'HZ_015', 'HZ_021', 'HZ_024', 'HZ_029', 'HZ_030', 'HZ_031', 'HZ_032', 'HZ_033', 'HZ_048']);
const cnNum = (s: string) => {
  if (/^\d+$/.test(s)) return Number(s);
  let n = 0;
  let cur = 0;
  for (const ch of s) {
    if (ch === '百') (n += (cur || 1) * 100), (cur = 0);
    else if (ch === '十') (n += (cur || 1) * 10), (cur = 0);
    else cur = '〇一二三四五六七八九'.indexOf(ch);
  }
  return n + cur;
};
const common = commonChars();
const coreKeep = ['核对结果（填）', '出处（填）', '释义（填）', '备注（填）'].map((c) => keepFilled('14-讳字表待核.csv', c, '表中编号'));
const coreRows = coreItems.map((it) => {
  const sid = CORE_OLD[it.id] ?? `hz-${it.id.slice(3)}`;
  const site = siteHuizi.get(sid);
  // 一个讳有几种写法的，取与表中结构相同的那种；表中结构就是一个字的（北帝讳「聻」）用那个字
  const forms = site ? [site, ...(site.alt_forms ?? [])] : [];
  const form = forms.find((f) => f.ids === it.ids) ?? forms[0];
  const ch = [...it.ids].length === 1 ? it.ids : (form?.char ?? '');
  const glyphNotes: string[] = CORE_MERGED[it.id] ? [CORE_MERGED[it.id]] : [];
  if (!it.unicode && ch) glyphNotes.push(`表中未记码位，实已编码：${ch}（U+${ch.codePointAt(0)!.toString(16).toUpperCase()}）`);
  if (form?.ids && it.ids && it.ids !== ch && form.ids !== it.ids) glyphNotes.push(`本站结构作 ${form.ids}，表作 ${it.ids}，以码表字形为准`);
  if (CORE_GLYPH_NOTE[it.id]) glyphNotes.push(CORE_GLYPH_NOTE[it.id]);
  if (ch && common.has(ch)) glyphNotes.push(`「${ch}」是常用字，经文里多是普通用法`);
  // 所引的经与卷
  // 逐个查出处里引到的经（含「亦见」的）：本站有没有、那一卷里有没有这个字、有几处「諱」
  const pats = [`[${it.ids}]`, ch].filter(Boolean);
  const checks: string[] = [];
  let ctx = '';
  let link = '';
  let t0: TextRow | undefined;
  for (const c of parseOrigin(it.origin ?? it.source).filter((p) => p.title)) {
    const ts = texts.filter((t) => t.title_s === c.title).sort((a, b) => a.id.localeCompare(b.id));
    const juanTxt = c.text.match(/卷(.+)$/)?.[1];
    if (!ts.length) {
      const near = texts.filter((t) => t.title_s.length > 2 && (c.title!.includes(t.title_s.slice(0, 4)) && t.title_s.slice(-1) === c.title!.slice(-1)));
      checks.push(`《${c.title}》本站没有同名的经，不链接${near.length ? `（相近：${near.slice(0, 2).map((t) => `${t.id}《${t.title_s}》`).join('、')}）` : ''}`);
      continue;
    }
    t0 ??= ts[0];
    const dup = ts.length > 1 ? `（同名 ${ts.map((t) => t.id).join('、')}，链接到 ${ts.find((t) => c.juan == null || vols.some((v) => v.text_id === t.id && v.juan_no === c.juan))?.id ?? ts[0].id}）` : '';
    const scope = vols.filter((v) => ts.some((t) => t.id === v.text_id) && (c.juan == null || v.juan_no === c.juan));
    if (c.juan != null && !scope.length) {
      checks.push(`${c.text}：本站这部经没有卷${juanTxt}，链接到经目信息${dup}`);
      continue;
    }
    link ||= url(scope[0].text_id, c.juan ?? undefined);
    const hits = scope.filter((v) => pats.some((p) => v.raw.includes(p)));
    if (hits.length) {
      if (!ctx) {
        const p = pats.find((x) => hits[0].raw.includes(x))!;
        ctx = around(hits[0].raw, hits[0].raw.indexOf(p), p.length);
        link = url(hits[0].text_id, hits[0].juan_no);
      }
      checks.push(`${c.text}：此字见于${hits.slice(0, 3).map((v) => v.title_s).join('、')}${hits.length > 3 ? ` 等 ${hits.length} 卷` : ''}${dup}`);
    } else {
      const nHui = scope.reduce((a, v) => a + v.raw.split('諱').length - 1, 0);
      checks.push(`${c.text}：${c.juan != null ? '' : `全经 ${scope.length} 卷`}录文里没有此字，「諱」${nHui} 处${dup}`);
      // 只在引到某一卷时给「諱」的上下文；全经里第一处「諱」多半与这个讳无关
      const hui = c.juan != null ? scope.find((v) => v.raw.includes('諱')) : undefined;
      if (!ctx && hui) ctx = around(hui.raw, hui.raw.indexOf('諱'), 1);
    }
  }
  const check = checks.join('；');
  return [
    it.id,
    sid,
    it.name,
    it.deity,
    it.ids,
    ch ? `U+${ch.codePointAt(0)!.toString(16).toUpperCase()}` : '',
    `${SITE}/huizi/${sid}`,
    glyphNotes.join('；'),
    it.origin ?? it.source,
    it.meaning ?? '',
    [CORE_MEANING_NOTE[it.id], CORE_SETTLED.has(it.id) ? '2026-12-04 项目负责人确认按网站现有字形，不再改' : ''].filter(Boolean).join('；'),
    it.usage,
    check,
    ctx,
    link,
    t0 ? dzOf(t0) : '',
    t0 ? zhdzOf(t0) : '',
    ...coreKeep.map((k) => k.get(it.id) ?? ''),
  ];
});
const n14 = coreItems.length
  ? csv(
      '14-讳字表待核.csv',
      ['表中编号', '本站编号', '讳名', '神名', '结构', '码位', '本站网址', '字形说明', '表中出处', '表中释义', '释义说明', '表中用途', '本站录文核对', '上下文（【】为该字或「諱」）', '出处网址', 'DZ 编号', '《中华道藏》位置', '核对结果（填）', '出处（填）', '释义（填）', '备注（填）'],
      coreRows
    )
  : 0;
const n14Hit = coreRows.filter((r) => String(r[12]).includes('此字见于')).length;
const n14None = coreRows.filter((r) => String(r[12]).includes('本站没有同名的经')).length;
const n14Mean = coreRows.filter((r) => r[10]).length;
const n14Done = coreRows.filter((r) => String(r[17]).trim()).length;
const coreRow = n14
  ? `| [14-讳字表待核.csv](14-讳字表待核.csv) | ${n14}（已核对 ${n14Done}；所引经卷录文里有此字的 ${n14Hit}；引到本站没有的经的 ${n14None}；释义有疑的 ${n14Mean}） | 项目负责人提供的核心讳字表（\`data/huizi/core-table.json\`）：字形、释义、用途、出处（\`origin\`）都已收进讳字大全，出处里本站有同名的经就链接，网页上注明据核心讳字表。2026-12-04 项目负责人已逐条核对，无需修改（「核对结果（填）」均为「属实」）；其后又更正了几条：吕祖讳字形改作 ⿱雨⿱品山，北帝讳并入紫微讳（北帝即紫微大帝），真武的玄讳、武讳合为一条，南极长生讳改作 ⿱雨壽，斗母令秘改作 ⿱雨⿰鬼宣，天罡母讳改作 ⿱雨煙，五方五老改为以方色入讳（青、赤、白、黑、黃），有 Unicode 字形的旧写法留作另一写法，萨祖隐讳改作 ⿱雨執，天心讳改作 ⿱雨心，罡煞讳重组字形并补从「煞」的写法，见「释义说明」。「释义说明」是读表时看出的与字形或本表别处对不上的地方。「本站录文核对」是脚本逐个查出处里引到的经（含「亦见」）的结果：本站有没有、所引卷里有没有这个字、有几处「諱」，同名的经链接到哪一部 | 对照原书核实出处，有误的在「出处（填）」写正确的经名、卷、页与引文，释义、用途有误的在「释义（填）」写改正后的文字；「核对结果（填）」填「属实」「有误」「查不到」。交给 Claude 补进 \`data/huizi\`。重跑时已填的保留 |\n`
  : '';
/* ---------- 15. 讳字出处待查 ---------- */
// 讳字大全里还没有核实出处（sources 为空，只有核心讳字表的 origin 文字）的讳。2026-12-04 联网查过一遍，结果记在 HZ_WEB。
const HZ_WEB_DEFAULT = '只查到网文（搜狐、新浪、知乎、360doc 等），没有载此字形并注明原书的资料';
const HZ_WEB: Record<string, string> = {
  'hz-008': '网文（搜狐、新浪「道教神仙谱系中的天神代号，讳字」）把道宝、经宝、师宝讳列为三宝讳，不引原书',
  'hz-009': '同道宝讳',
  'hz-010': '同道宝讳',
  'hz-011': 'Unicode 17.0 扩展 J 已收（𳉍）；IRG N2716R 附录 A 有「玉皇号」「玉帝讳」等标注，但草案码位与定稿差一两位，没能确认对应的是这个字',
  'hz-012': 'Unicode 17.0 扩展 J 已收（𳉑），对应情况同玉皇讳（圭体）；《弘道》2015 年第 3 期《道教神諱秘字探析》说燈儀、「雷祖镇宅平安符」用玉皇总讳，字形只有图，未核是否即此字',
  'hz-016': '《弘道》2015 年第 3 期《道教神諱秘字探析》说《道法会元·帝令宝珠五雷祈祷大法》「总大合同令」中位有后土讳，字形只有图，未核',
  'hz-019': '知乎、百度百科只说天蓬尺上刻天蓬讳，没有字形与出处',
  'hz-025': '《弘道》2015 年第 3 期文提到天蓬尺、《安龙奠土科仪》用太阳讳，字形只有图，未核',
  'hz-027': 'Unicode 17.0 扩展 J 已收（𳉙），没查到对应到火星荧惑的说法',
  'hz-038': '网上只查到四帅的名讳（邓燮等），没有鬼旁讳字的字形出处',
  'hz-039': '同邓帅讳（辛帅名讳辛汉臣）',
  'hz-040': '同邓帅讳',
  'hz-041': '同邓帅讳（陶帅名讳公济）',
  'hz-044': '网文说祖天师讳字图公开资料罕见，没有出处',
  'hz-045': '只有民间博客列的几组写法（「雨鬼九天玄女」等），不引原书，不可靠',
};
const HZ_BOOKS = '《广成仪制·玉帝正朝下卷全集》页 100–103（维基百科「讳秘字」条所据，清宣统成都二仙庵刊本；识典古籍有录文）；《梵音斗科》（清雍正刊本，书格 shuge.org 有影印）；《道教諱字匯集》';
const hzAll = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/huizi/huizi.json'), 'utf8')).entries as {
  id: string; name: string; deity: string; char?: string; ids?: string; sources: unknown[]; origin?: string; alt_forms?: { label: string; char?: string; ids?: string }[];
}[];
const checkBySid = new Map<string, string>();
for (const r of coreRows) checkBySid.set(String(r[1]), [checkBySid.get(String(r[1])), String(r[12])].filter(Boolean).join('；'));
const srcKeep = keepFilled('15-讳字出处待查.csv', '出处（填）', '本站编号');
const srcRows = hzAll
  .filter((e) => !e.sources.length)
  .map((e) => [
    e.id,
    e.name,
    e.deity,
    e.char ?? '',
    e.char ? `U+${e.char.codePointAt(0)!.toString(16).toUpperCase()}` : '',
    e.ids ?? '',
    (e.alt_forms ?? []).map((a) => `${a.label} ${a.char ?? ''}${a.ids ?? ''}`).join('；'),
    `${SITE}/huizi/${e.id}`,
    e.origin ?? '',
    checkBySid.get(e.id) ?? '',
    HZ_WEB[e.id] ?? HZ_WEB_DEFAULT,
    HZ_BOOKS,
    srcKeep.get(e.id) ?? '',
  ]);
const n15 = csv(
  '15-讳字出处待查.csv',
  ['本站编号', '讳名', '神名', '字', '码位', '结构', '其他写法', '本站网址', '表中出处', '本站录文核对', '联网查找（2026-12-04）', '可查的书', '出处（填）'],
  srcRows
);
const srcRow = `| [15-讳字出处待查.csv](15-讳字出处待查.csv) | ${n15}（已填 ${srcRows.filter((r) => String(r[12]).trim()).length}） | 讳字大全里还没有核实出处的讳：网页上只有核心讳字表的出处文字，本站录文里也查不到这个字。2026-12-04 联网查过一遍，可靠的（维基百科「讳秘字」条所据《广成仪制》、IRG 文件、《弘道》论文）已加进出处，其余结果记在「联网查找」 | 对照「可查的书」的影印本（讳字在录文里多录不出，要看影像），找到载这个讳字形的书、卷、页填进「出处（填）」，交给 Claude 补进 \`data/huizi\`。重跑时已填的保留 |\n`;
/* ---------- 20. 讳字核对表（人工） ---------- */
const hzCheckFile = path.join(OUT, '20-讳字核对表.csv');
const hzCheck = fs.existsSync(hzCheckFile) ? readCsvRecords(hzCheckFile).rows.filter((r) => r[0]?.trim()) : null;
const hzCheckRow =
  hzCheck === null
    ? ''
    : `| [20-讳字核对表.csv](20-讳字核对表.csv) | ${hzCheck.length} | 讳字大全人工逐条核对记录表（人工整理，不由脚本生成）：记录讳字、当前的组字式、负责人核对的组字式（拟改成的组字式）及备注或说明 | 逐条核对后登记，全部定稿后统一更新 \`data/huizi/huizi.json\` 并重新生成字形与导入 |\n`;
/* ---------- 21. 讳字待考 ---------- */
// 讳字大全里所属不明、与本站录文不合、或本站录文里一处也没有的讳（据 data/huizi/huizi.json 算出）。
// 「待考」取释义里的「未断定」与说明里写「待核」的句子；2026-12-09 补讳字信息时逐条查过本站录文，查到的已加进出处
type HzFull = {
  id: string; name: string; deity: string; category: string; char?: string; ids?: string; meaning?: string; note?: string;
  sources: { type: string; text_id?: string; juan?: number; quote?: string; note?: string; title?: string; detail?: string }[];
  alt_forms?: { label: string; char?: string; ids?: string }[];
};
const HZ21 = '21-讳字待考.csv';
const hz21Keep = ['核对结果（填）', '出处（填）', '备注（填）'].map((c) => keepFilled(HZ21, c, '本站编号'));
const sentences = (s: string) => s.split(/[\n。]/).map((x) => x.trim()).filter(Boolean);
const hz21Rows = (JSON.parse(fs.readFileSync(path.join(ROOT, 'data/huizi/huizi.json'), 'utf8')).entries as HzFull[])
  .map((e) => {
    const dz = e.sources.filter((s) => s.type === 'daozang');
    // 只见神号、不见讳字的引文不算这个讳的出处
    const own = dz.filter((s) => !/只见神号|没有写出讳字|此处无讳字/.test(s.note ?? ''));
    const doubts = [
      ...(/未断定|未注是哪/.test(e.meaning ?? '') ? [sentences(e.meaning!).filter((x) => /未断定|未注|不断定/.test(x)).join('；')] : []),
      ...sentences(e.note ?? '').filter((x) => /待核|未断定|不断定/.test(x)),
    ];
    if (!own.length) doubts.push('本站录文里没有这个讳（或录作 ▲、□），出处只有讳字图谱或核心讳字表');
    return { e, dz, doubts: [...new Set(doubts)] };
  })
  .filter((r) => r.doubts.length)
  .map(({ e, dz, doubts }) => [
    e.id, e.name, e.deity, e.category,
    [e.char ?? '', e.ids ?? '', ...(e.alt_forms ?? []).map((a) => `${a.label} ${a.char ?? ''}${a.ids ?? ''}`)].filter(Boolean).join('；'),
    `${SITE}/huizi/${e.id}`,
    e.sources.filter((s) => s.type === 'ref').map((s) => `${s.title}${s.detail ? `（${s.detail}）` : ''}`).join('；'),
    dz.map((s) => `《${textById.get(s.text_id!)?.title_s ?? s.text_id}》（${s.text_id}）卷${s.juan}「${s.quote}」${s.note ? `：${s.note}` : ''}`).join('；'),
    doubts.join('；'),
    ...hz21Keep.map((m) => m.get(e.id) ?? ''),
  ]);
const n21 = csv(HZ21, ['本站编号', '讳名', '所属', '分类', '字形（字或结构）', '本站网址', '图谱等出处', '本站经文所见', '待考', '核对结果（填）', '出处（填）', '备注（填）'], hz21Rows);
const n21Doubt = hz21Rows.filter((r) => !/^本站录文里没有这个讳/.test(String(r[8]))).length;
const hz21Row = `| [${HZ21}](${HZ21}) | ${n21}（有具体疑点的 ${n21Doubt}，其余只是本站录文里没有） | 讳字大全里所属不明（图谱只题「某元帅」「灵官」等）、与本站录文不合（如东岳讳录文从「宗」、南斗第四讳录文从「夭」、《梵音斗科》称地皇讳为「天皇號」），或本站录文里一处也没有、出处只有讳字图谱与核心讳字表的讳（据 \`data/huizi/huizi.json\` 算出）。「本站经文所见」含只见神号、不见讳字的引文，供判断是哪一位 | 对照原书或科仪本，能定所属、找到载这个讳字形的书卷页的，填「核对结果（填）」「出处（填）」，交给 Claude 补进 \`data/huizi\`。重跑时已填的保留 |\n`;
/* ---------- 16. 神仙圣诞已核 ---------- */
// 道历页的神仙圣诞（frontend/src/data/shengdan.json）：2026-12-04 项目负责人逐条终核（填在本表的「填」列）。
// sources 是逐条读过原文、确实载这个日子的出处，网页上链到原卷；refs 是本站没有的书；unverified 是说明里与本站录文对不上的，列在这里待核。
// 「本站经文线索」是在录文里找月日（或节气）与神名相距不远的地方，只作线索（月、日分写的表格式记载找不到，如《玉匣记》圣诞表）。
interface SdItem {
  id: string; month?: number; day?: number; term?: string; name: string; deity: string; huizi?: string; texts?: string[][]; keys: string[]; note?: string;
  checked: boolean; sources?: (string | number)[][]; refs?: string; unverified?: string[][]; basis_kept?: boolean;
}
const sdItems = (JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend/src/data/shengdan.json'), 'utf8')) as { items: SdItem[] }).items;
const SD_FILE = '16-神仙圣诞终核.csv';
const CN = '〇一二三四五六七八九';
const cnDay = (d: number) => (d <= 10 ? `初?${d === 10 ? '十' : CN[d]}` : d < 20 ? `十${CN[d % 10]}` : d === 20 ? '二十' : d === 30 ? '三十' : `(?:二十|廿)${CN[d % 10]}`);
const cnMonth = (m: number) => (m === 1 ? '正月' : m === 11 ? '(?:十一月|冬月|仲冬)' : m === 12 ? '(?:十二月|臘月)' : `${m === 10 ? '十' : CN[m]}月`);
const lunarText = (s: SdItem) => (s.term ? s.term : `${s.month === 1 ? '正' : s.month === 11 ? '十一' : s.month === 12 ? '十二' : s.month === 10 ? '十' : CN[s.month!]}月${s.day! <= 10 ? '初' + (s.day === 10 ? '十' : CN[s.day!]) : s.day! < 20 ? '十' + CN[s.day! % 10] : s.day === 20 ? '二十' : s.day === 30 ? '三十' : '廿' + CN[s.day! % 10]}`);
const cnJuan = (n: number) => (n === 0 ? '卷首' : `卷${n < 10 ? CN[n] : n < 20 ? '十' + (n % 10 ? CN[n % 10] : '') : n < 100 ? CN[Math.floor(n / 10)] + '十' + (n % 10 ? CN[n % 10] : '') : n}`);
const sdKeep = ['核定日期（填）', '出处（填）', '说明（填）'].map((c) => keepFilled(SD_FILE, c, '编号'));
const verifiedText = (src: (string | number)[][]) => src.map(([tid, juan, title, quote]) => `《${title}》（${tid}）${cnJuan(Number(juan))}「${quote}」`).join('；');
const unverifiedText = (u: string[][]) => u.map(([where, why]) => `${where}：${why}`).join('；');
const KEPT = '已核定，说明照项目负责人（录文不合处见右）';
const statusOf = (checked: boolean, u?: string[][], kept?: boolean) => (!checked ? '待核' : u?.length ? (kept ? KEPT : '已核定，出处待核') : '已核定');
const sdRows = sdItems.map((s) => {
  const re = new RegExp(s.term ? s.term : `${cnMonth(s.month!)}${cnDay(s.day!)}日?`, 'g');
  const hits: { v: VolRow; i: number; len: number }[] = [];
  for (const v of vols) {
    for (const m of v.raw.matchAll(re)) {
      const near = v.raw.slice(Math.max(0, m.index! - 60), m.index! + m[0].length + 60);
      if (s.keys.some((k) => near.includes(k))) hits.push({ v, i: m.index!, len: m[0].length });
    }
  }
  const ex = hits.slice(0, 3).map((h) => [where(h.v), around(h.v.raw, h.i, h.len), url(h.v.text_id, h.v.juan_no)]);
  while (ex.length < 3) ex.push(['', '', '']);
  return [
    s.id, statusOf(s.checked, s.unverified, s.basis_kept), s.name, s.deity, lunarText(s), s.huizi ? `${SITE}/huizi/${s.huizi}` : '', (s.texts ?? []).map(([id, t]) => `${t}（${id}）`).join('；'),
    [verifiedText(s.sources ?? []), s.refs ? `另据（本站未收）：${s.refs}` : ''].filter(Boolean).join('；'), unverifiedText(s.unverified ?? []), hits.length, s.keys.join('、'), ...ex.flat(),
    ...sdKeep.map((m) => m.get(s.id) ?? ''),
  ];
});
// 规则：王侯腊取十二月初八（2026-12-04 核定）。早期经书只说「十二月腊日」，《玉匣记》圣诞表定在初八
sdRows.push([
  'rule-wanghoula', KEPT, '王侯腊（五腊之一）', '', '十二月初八', '', '赤松子章历（DZ0615）卷二；太上灵宝朝天谢罪大忏（DZ0189）卷四',
  '《诸神圣诞日玉匣记等集目录》（DZ1480A）卷一「十二月……初八日王侯臘之辰」',
  '说明所引《云笈七签》（DZ1032）卷三十七：原文作「十二月節日名侯王臘」（另一处作「十二月節日名侯王臘齋」），没有「正臘」，也没有写八日；《天皇至道太清玉册》（DZ1483）：五腊日条作「十一月八日名王矦臘」，另一处作「十二月臘日王侯臘」，没有十二月初八。网页上王侯腊据《玉匣记》圣诞表',
  '', '', '', '', '', '', '', '', '', '', '', ...sdKeep.map((m) => m.get('rule-wanghoula') ?? ''),
]);
const n16 = csv(
  SD_FILE,
  ['编号', '状态', '圣诞', '神名', '农历日期（本站现用）', '讳字页', '相关经卷', '网页所引出处（已查实）', '出处待核（所引之处对不上）', '本站经文线索数', '找线索用的神名', '线索1 经卷', '线索1 上下文（【】为日期）', '线索1 网址', '线索2 经卷', '线索2 上下文', '线索2 网址', '线索3 经卷', '线索3 上下文', '线索3 网址', '核定日期（填）', '出处（填）', '说明（填）'],
  sdRows
);
const sdTodo = sdRows.filter((r) => String(r[8]).trim() && r[1] !== KEPT).length;
const sdKept = sdRows.filter((r) => r[1] === KEPT).length;
const sdNoSrc = sdItems.filter((s) => !s.sources?.length).map((s) => s.name.replace(/圣诞$/, '')).join('、');
const sdRow = `| [${SD_FILE}](${SD_FILE}) | ${n16}（圣诞 ${sdItems.length}、规则 1，均已核定；说明与录文不合 ${sdKept + sdTodo} 条，项目负责人决定说明照旧 ${sdKept}${sdTodo ? `、待核 ${sdTodo}` : ''}） | 道历页（\`/daoli\`）的神仙圣诞日期与王侯腊取哪天，2026-12-04 项目负责人逐条终核（「填」列）。网页上只链「网页所引出处」里逐条读过原文、确实载这个日子的，本站未收的书列作「另据」；「出处待核」是说明里与本站录文对不上的地方，2026-12-04 项目负责人看过后决定说明照旧（状态写「说明照项目负责人」），网页照录说明。本站经文里一处也找不到的：${sdNoSrc} | 看「出处待核」：改正说明（网页上照录说明），或写明所据的版本、卷、页，交给 Claude 核对后改 \`frontend/src/data/shengdan.json\`。重跑时已填的保留 |\n`;
/* ---------- 17. 残卷：同一部经别的卷都有正文、这一卷几乎没有 ---------- */
// 卷首不算：只剩一两个字的卷首多是删去卷首题后的残字。源文件也只有这么几个字的，是漢籍リポジトリ本身缺
const RES_FILE = '17-残卷.csv';
const hanOf = (s: string) => (s.match(/\p{Script=Han}/gu) ?? []).length;
const srcHan = (kr: string, f: string) =>
  fs
    .readFileSync(path.join(repoDir, kr, f), 'utf8')
    .split(/\r?\n/)
    .filter((l) => !l.startsWith('#') && !l.startsWith(':'))
    .reduce((a, l) => a + hanOf(l.replace(/<[^>]*>/g, '')), 0);
const resKeep = keepFilled(RES_FILE, '补入情况（填）', '编号');
const resRows: (string | number)[][] = [];
const volsByText = new Map<string, VolRow[]>();
for (const v of vols) (volsByText.get(v.text_id) ?? volsByText.set(v.text_id, []).get(v.text_id)!).push(v);
for (const [tid, vs] of volsByText) {
  const ns = vs.map((v) => hanOf(plain(v.raw)));
  const median = [...ns].sort((a, b) => a - b)[Math.floor(ns.length / 2)];
  if (vs.length < 2 || median < 500) continue;
  const t = textById.get(tid)!;
  const hs = vs.map((v) => (plain(v.raw).match(/\p{Script=Han}/gu) ?? []).join(''));
  vs.forEach((v, i) => {
    // 重复卷：开头 200 字和前面某一卷相同，字数也相差不到 3%（末尾常差一两个字，不比）
    const dup = ns[i] >= 200 ? vs.findIndex((_, j) => j < i && hs[j].slice(0, 200) === hs[i].slice(0, 200) && Math.abs(ns[j] - ns[i]) <= ns[i] * 0.03) : -1;
    if (dup >= 0) {
      const f = srcFileOf(t, v.juan_no);
      const id = `${tid}-${v.juan_no}`;
      resRows.push([
        id, '重复卷', tid, t.title_s, v.title_s, ns[i], median, url(tid, v.juan_no), krOf(t) ?? '', f, f ? srcHan(krOf(t)!, f) : '',
        `与${vs[dup].title_s}相同：【${hs[i].slice(0, 20)}】…【${hs[i].slice(-12)}】`,
        zhdzOf(t), dzOf(t), resKeep.get(id) ?? '',
      ]);
      return;
    }
    if (v.juan_no === 0 || ns[i] > 10) return;
    const next = vs.slice(i + 1).find((_, j) => ns[i + 1 + j] > 10);
    const f = srcFileOf(t, v.juan_no);
    const id = `${tid}-${v.juan_no}`;
    resRows.push([
      id, '残卷', tid, t.title_s, v.title_s, ns[i], median, url(tid, v.juan_no), krOf(t) ?? '', f, f ? srcHan(krOf(t)!, f) : '',
      `本卷只有【${plain(v.raw) || '（空）'}】${next ? `；下一有正文的卷（${next.title_s}）开头：${plain(next.raw).slice(0, 30)}…` : ''}`,
      zhdzOf(t), dzOf(t), resKeep.get(id) ?? '',
    ]);
  });
}
const n17 = csv(
  RES_FILE,
  ['编号', '类型', '本站编号', '经名', '卷', '本卷字数', '同经每卷字数（中位）', '网址', 'KR 编号', '源文件', '源文件字数', '上下文', '《中华道藏》位置', 'DZ 编号', '补入情况（填）'],
  resRows
);
const resTexts = new Set(resRows.map((r) => r[2])).size;
const resDup = resRows.filter((r) => r[1] === '重复卷').length;
const resRow = `| [${RES_FILE}](${RES_FILE}) | ${n17} 卷（${resTexts} 部；残卷 ${n17 - resDup}、重复卷 ${resDup}） | 残卷：同一部经别的卷都有正文，这一卷只剩几个字；重复卷：和前面某一卷是同一段文字（开头 200 字相同，字数相差不到 3%），原有的那一卷也就缺了。「源文件字数」也只有几个字、或源文件同样重复的，是漢籍リポジトリ本身就缺。《太上洞玄灵宝业报因缘经》（DZ0336）的源文件 KR5b0020 里双号文件都是卷一《奉戒品》、单号文件是空的，本站卷首至卷四是同一卷，原书其余各卷都不在（敦煌写本有卷三、四、六至九，见第 10 项）。《南华真经》（DZ0670）缺卷一、卷二，卷三也是从《大宗师》「真人其寝不梦」接起，《逍遥游》至《大宗师》前半都不在 | 据《中华道藏》或涵芬楼影印本《正统道藏》（同一部经的「录文所据校本」）录入补上，在「补入情况（填）」写所据版本；补好后重新导入那部经。重跑时已填的保留 |\n`;

const date = new Date().toISOString().slice(0, 10);
/* ---------- 22. 道史待核：道史页（frontend/src/data/daoshi.json）每条大事的年份、出处 ---------- */
// 学界与教内两栏照网页现文列出；「本站录文已核」是在本站经文里找到的引文（网页上链到原卷），其余出处只有书名，待项目负责人对书核页码。
interface DsEvent {
  id: string; year: string; reign?: string; title: string; lines: string[]; academic: string; tradition?: string; doubt?: string;
  texts?: string[][]; sources?: string[]; verified?: (string | number)[][]; check?: string;
}
interface DsPeriod { id: string; name: string; era: string; status: string; events?: DsEvent[] }
// 经目的粗分时代：相关经与所在时期不同的列出来（多是后代的书，也有经目记错的，如全真诸书记作「宋」）
const dsEraOf = new Map((db.prepare("SELECT id, COALESCE(dynasty, '不详') AS era FROM texts").all() as { id: string; era: string }[]).map((r) => [r.id, r.era]));
const dsPeriods = (JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend/src/data/daoshi.json'), 'utf8')) as { periods: DsPeriod[] }).periods;
const DS_FILE = '22-道史待核.csv';
const dsKeep = ['核对结果（填）', '出处页码（填）', '改正（填）'].map((c) => keepFilled(DS_FILE, c, '编号'));
const dsRows: (string | number)[][] = [];
const dsBadText: string[] = [];
for (const p of dsPeriods)
  for (const e of p.events ?? []) {
    // 相关经与已核引文的编号要在本站库里：对不上的报出来（经名以库里为准）
    for (const [tid, title] of e.texts ?? []) {
      const t = textById.get(tid);
      if (!t) dsBadText.push(`${e.id} ${tid} 本站没有`);
      else if (t.title_s !== title) dsBadText.push(`${e.id} ${tid} 经名应作「${t.title_s}」`);
    }
    const verified = (e.verified ?? []).map(([tid, juan, quote]) => {
      const v = vols.find((x) => x.text_id === tid && x.juan_no === Number(juan));
      // 只去掉标记（[注:…] 的「[注:」与「]」、页码整个去掉）、折行空白与常见标点（兼容无标点重录本）
      const normQuote = (s: string) => s.replace(/[\s，。、：；！？「」『』《》〈〉,.!?;:]/g, '');
      const ok = !!v && normQuote(v.raw.replace(/\[(?:页|頁):[^\]]*\]/g, '').replace(/\[[^\]:\s]{1,4}:/g, '').replace(/\]/g, '')).includes(normQuote(String(quote)));
      if (!ok) dsBadText.push(`${e.id} ${tid} 卷${juan} 引文在录文里找不到`);
      return `${textById.get(String(tid))?.title_s ?? tid}（${tid}）${cnJuan(Number(juan))}「${quote}」${ok ? '' : '【录文里找不到】'}`;
    });
    dsRows.push([
      e.id, p.name, p.status === 'draft' ? '初稿' : p.status, e.year, e.reign ?? '', e.title, `${SITE}/daoshi?p=${p.id}#${e.id}`,
      e.lines.join('、'), e.academic, e.tradition ?? '', e.doubt ?? '', (e.texts ?? []).map(([id, t]) => `${t}（${id}）`).join('；'),
      (e.sources ?? []).join('；'), verified.join('；'), e.check ?? '',
      (e.texts ?? []).filter(([id]) => dsEraOf.has(id) && dsEraOf.get(id) !== p.era).map(([id, t]) => `${t}（${id}）经目作「${dsEraOf.get(id)}」`).join('；'),
      ...dsKeep.map((m) => m.get(e.id) ?? ''),
    ]);
  }
const n22 = csv(
  DS_FILE,
  ['编号', '时期', '状态', '年份', '年号', '事件', '网址', '线索', '学界（网页现文）', '教内所传（网页现文）', '说法不一', '相关经', '所据', '本站录文已核', '待核之点', '相关经的经目时代与本期不同', '核对结果（填）', '出处页码（填）', '改正（填）'],
  dsRows
);
if (dsBadText.length) console.warn(`道史数据与本站库对不上：\n  ${dsBadText.join('\n  ')}`);
const dsDone = dsRows.filter((r) => String(r[16]).trim()).length;
const dsEraDiff = dsRows.filter((r) => String(r[15]).trim()).length;
const dsRow = `| [${DS_FILE}](${DS_FILE}) | ${n22}（已填核对结果 ${dsDone}） | 道史页（\`/daoshi\`）每条大事的年份、学界与教内两栏的文字、所据之书（由 \`frontend/src/data/daoshi.json\` 生成）。「本站录文已核」是在本站经文里找到的引文，网页上链到原卷；其余出处只有书名，页码未核。「待核之点」是起草时没把握的地方。「相关经的经目时代与本期不同」（${dsEraDiff} 条）多是后代的书或注本，属正常；也有经目记错的（如金元全真诸书记作「宋」），已据审核报告填进 9-时代不详.csv，重新导入那些经后这一列就不再列出 | 对书核「所据」与「待核之点」：属实的「核对结果（填）」填「属实」，并在「出处页码（填）」写书名、版本、页；有误的填「有误」，在「改正（填）」写改法。交给 Claude 改 \`daoshi.json\`。重跑时已填的保留 |\n`;
/* ---------- 23、24. 疑为误字、疑似识读错误较多的卷 ---------- */
// 2026-12-10 异体字第三批摸底（.kanripo/variant-review-3.md）时看出：有些字不是异体，而是录入、识读时的错字，
// 多在自行整理与 OCR 而来的经文里。字与「疑为」由人工看上下文定；每处出现一行（第 24 项整卷待核的经不再逐字列）。
const SUSPECT: Record<string, { guess: string; note: string; nonKrOnly?: boolean }> = {
  叺: { guess: '以', note: '「所叺安其国」「不叺此为」，形近误识' },
  冇: { guess: '有', note: '「形必冇所分」「冇子三十六人」；冇（粤语「没有」）意思正相反' },
  伹: { guess: '但', note: '「伹要思此」「不伹身无生老病」；伹（qū）本是另一字' },
  𪱸: { guess: '於', note: '「不尽孝𪱸亲」「堕飞腾𪱸丹谷」；⿰木仒，疑是「於」（⿰方仒）录错' },
  圶: { guess: '夫', note: '「以道莅天下圶道者」，疑为形近误识' },
  亅: { guess: '', note: '识读残笔，多在行首行尾（「卢生亅」「准其请亅恩」），字不可辨' },
  𫢇: { guess: '', note: '⿲亻丨丨，识读残笔，字不可辨（「𫢇耳根入者」或为「从」）' },
  衁: { guess: '', note: '「寓居汝衁」「民以衁一」，上下文不通，疑为识读错误' },
  萹: { guess: '篇', note: '「三萹偈颂」等作「篇」；萹蓄（药名）的萹不算，看上下文', nonKrOnly: true },
};
/** 个别条目的覆写（按「经|字|去标点上下文」匹配，不随序号漂移） */
const SUS_OVERRIDE = new Map<string, { guess: string; note: string }>([
  ['OT0019|伹|阿伹佛', { guess: '閦', note: '语境「烟内现出阿伹佛」，疑为「閦」（阿閦佛），非「但」；无本地书影待核底本（2026-12-25 复核）' }],
]);
const fromKanripo = (t: TextRow) => /KR5[a-z]\d{4}/i.test((JSON.parse(t.source) as { digital?: string }).digital ?? '');
const digitalOf = (t: TextRow) => ((JSON.parse(t.source) as { digital?: string }).digital ?? '').replace(/[：:]\s*https?:\/\/\S+/, '').slice(0, 40);
// 自行整理的经：本站编号 → docs/gaps/file 下的整理稿目录（按识典编号）
const bookDirOf = new Map<string, string>();
{
  const tsv = path.join(ROOT, 'backend/scripts/books/shidian-ids.tsv');
  const dirs = fs.existsSync(path.join(OUT, 'file')) ? fs.readdirSync(path.join(OUT, 'file')) : [];
  const dirByCode = new Map(dirs.map((d) => [d.split('_')[0], d]));
  if (fs.existsSync(tsv))
    for (const l of fs.readFileSync(tsv, 'utf8').split(/\r?\n/).slice(1)) {
      const [code, id] = l.split('\t');
      if (id && dirByCode.has(code)) bookDirOf.set(id, `${dirByCode.get(code)}/book.json`);
    }
}
const pageBefore = (raw: string, i: number) => [...raw.slice(0, i).matchAll(/\[(?:页|頁):([^\]]*)\]/g)].pop()?.[1] ?? '';

// 24：非漢籍リポジトリ来源的卷，笔画碎片字（丨凵乂亅⺀）明显偏多的，或「山川小下八」这类常见误识字占比很高、也有碎片字的
const FRAG = new Set([...'丨凵乂亅⺀𠙴𫢇圶叺']);
const COMMON5 = new Set([...'山川小下八']);
const OCR_FILE = '24-疑似识读错误卷.csv';
const ocrKeep = keepFilled(OCR_FILE, '处理（填）', '编号');
const ocrRows: (string | number)[][] = [];
const wholeText = new Set<string>(); // 每卷都在第 24 项里的经，第 23 项不再逐字列
const ocrPerText = new Map<string, { all: number; bad: number }>();
for (const v of vols) {
  const t = textById.get(v.text_id)!;
  if (fromKanripo(t)) continue;
  const han = [...plain(v.raw).replace(/[^\p{Script=Han}]/gu, '')];
  if (han.length < 200) continue;
  const c = ocrPerText.get(t.id) ?? { all: 0, bad: 0 };
  c.all++;
  ocrPerText.set(t.id, c);
  const frag = (1000 * han.filter((x) => FRAG.has(x)).length) / han.length;
  const common = (100 * han.filter((x) => COMMON5.has(x)).length) / han.length;
  if (frag < 2 && !(common >= 5 && frag >= 1)) continue; // 山志等「山」字本来就多，只看占比会误报
  c.bad++;
  const key = `${t.id}/${v.juan_no}`;
  ocrRows.push([
    key, t.id, t.title_s, v.title_s, url(t.id, v.juan_no), bookDirOf.get(t.id) ?? '', digitalOf(t), han.length,
    frag.toFixed(1), common.toFixed(1), plain(v.raw).replace(/\[(?:页|頁):[^\]]*\]/g, '').slice(0, 60), ocrKeep.get(key) ?? '',
  ]);
}
for (const [id, c] of ocrPerText) if (c.bad && c.bad === c.all) wholeText.add(id);
const n24 = csv(OCR_FILE, ['编号', '本站编号', '经名', '卷', '网址', '整理稿', '录文来源', '字数', '碎片字每千字', '「山川小下八」占比 %', '开头节选', '处理（填）'], ocrRows);
const ocrTexts = new Set(ocrRows.map((r) => r[1])).size;

const SUS_FILE = '23-疑为误字.csv';
// 按「经 + 字 + 上下文」认旧行，不按编号里的序号：前面的字改正后从正文消失，序号会前移，填写值就错贴到别处。
// 已改正（正文里不再有）而「改为」填过的行标「已改」，留在表末
const susCtx = (id: string, ch: string, ctx: string) => `${id}|${ch}|${ctx.replace(/[\s\p{P}\p{S}]/gu, '')}`;
const susOld = new Map<string, string[][]>();
const susUsed = new Set<string>();
const susOldFile = path.join(OUT, SUS_FILE);
const susPrev = fs.existsSync(susOldFile) ? readCsvRecords(susOldFile) : { head: [] as string[], rows: [] as string[][] };
const susCol = (name: string) => susPrev.head.indexOf(name);
for (const r of susPrev.rows) {
  susUsed.add(r[0]);
  if (r[susCol('状态')] === '已改') continue;
  const k = susCtx(r[susCol('本站编号')], r[susCol('字')], r[susCol('上下文（【】为该字）')]);
  susOld.set(k, [...(susOld.get(k) ?? []), r]);
}
const susRows: (string | number)[][] = [];
for (const v of vols) {
  const t = textById.get(v.text_id)!;
  if (wholeText.has(t.id)) continue;
  let k = 0;
  for (const m of v.raw.matchAll(new RegExp(`[${Object.keys(SUSPECT).join('')}]`, 'gu'))) {
    const s = SUSPECT[m[0]];
    if (s.nonKrOnly && fromKanripo(t)) continue;
    const ctx = around(v.raw, m.index!, m[0].length);
    const old = susOld.get(susCtx(t.id, m[0], ctx))?.shift();
    let key = old?.[0] ?? '';
    while (!key || (!old && susUsed.has(key))) key = `${t.id}/${v.juan_no}/${++k}`;
    susUsed.add(key);
    const kr = fromKanripo(t);
    const ovKey = `${t.id}|${m[0]}|${ctx.replace(/[\s\p{P}\p{S}]/gu, '').slice(ctx.indexOf('【') > 0 ? 0 : 0)}`;
    const ov = [...SUS_OVERRIDE.entries()].find(([k]) => {
      const [oid, och, sub] = k.split('|');
      return oid === t.id && och === m[0] && ctx.replace(/[\s\p{P}\p{S}]/gu, '').includes(sub);
    })?.[1];
    void ovKey;
    susRows.push([
      key, m[0], ov?.guess ?? s.guess, t.id, t.title_s, v.title_s, url(t.id, v.juan_no), kr ? krOf(t) ?? '' : '', kr ? srcFileOf(t, v.juan_no) : bookDirOf.get(t.id) ?? '',
      pageBefore(v.raw, m.index!), ctx, ov?.note ?? s.note, old?.[susCol('改为（填）')] ?? '', '',
    ]);
  }
}
const susDone = [
  ...[...susOld.values()].flat().filter((r) => r[susCol('改为（填）')]?.trim() && !r[susCol('改为（填）')].startsWith('不改')),
  ...susPrev.rows.filter((r) => r[susCol('状态')] === '已改'),
].map((r) => [...r.slice(0, 13), '已改']);
const susNoChange = susRows.filter((r) => String(r[12]).startsWith('不改')).length;
const n23 = csv(SUS_FILE, ['编号', '字', '疑为', '本站编号', '经名', '卷', '网址', 'KR 编号', '源文件或整理稿', '页（[页:N]）', '上下文（【】为该字）', '说明', '改为（填）', '状态'], [...susRows, ...susDone]);
const susBy = Object.keys(SUSPECT).map((c) => [c, susRows.filter((r) => r[1] === c && !String(r[12]).startsWith('不改')).length] as const).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
const susRow = `| [${SUS_FILE}](${SUS_FILE}) | ${n23}（待核 ${susRows.length - susNoChange}；已改 ${susDone.length}、已标不改 ${susNoChange}：${susBy.map(([c, n]) => `${c} ${n}`).join('、')}） | 不是异体、而是录入或识读时的错字（2026-12-10 异体字第三批摸底时看出，见 \`.kanripo/variant-review-3.md\`），每处一行；「疑为」是据上下文的推测，空着的是字不可辨。多在自行整理与网上来的经文里，「冇」「伹」漢籍リポジトリ的经里也有。第 24 项整部待核的经不再逐字列 | 对照原书（自行整理的经看整理稿那一页的影像，漢籍リポジトリ的经看《中华道藏》或涵芬楼本）核实，在「改为（填）」写正字（原字不误的写「不改」），交给 Claude 改整理稿或加进转换时的改字表，再导入那部经。重跑时已填的保留，改好的标「已改」留在表末 |\n`;
const ocrRow = `| [${OCR_FILE}](${OCR_FILE}) | ${n24} 卷（${ocrTexts} 部；整部都在内的 ${wholeText.size} 部：${[...wholeText].map((id) => textById.get(id)!.title_s).join('、') || '无'}） | 不是取自漢籍リポジトリ的卷里，识读错误明显偏多的：笔画碎片字（丨凵乂亅⺀等）每千字 2 个以上，或「山川小下八」这几个常被误识出的字占 5% 以上（全库中位数约 0.8%；山志等本来就多「山」字，所以同时要有碎片字）。前者多是 OCR 把一个字拆成了几笔，后者多是整段识读失败（原《长春观志》《重印玄妙观志》《老子玄玄解》已据公版影印重录） | 对照原书影像看那一卷：错得多的重新录入或重新识读，零星的照第 23 项逐字改。在「处理（填）」写「重录」「逐字改」或「不改」。重跑时已填的保留 |\n`;

/* ---------- 25. 读者勘误（线上 errata.db，由 deploy/errata-pull.ps1 取回到 backend/data/errata-server.db） ---------- */
// 清单随仓库提交，读者留的称呼与联系方式（站上承诺不公开）、IP 摘要都不写进来，要看去 Telegram 消息或 errata 库里看
const ERR_FILE = '25-读者勘误.csv';
const ERR_DB = process.env.ERRATA_PULL_PATH ?? path.join(ROOT, 'backend/data/errata-server.db');
const ERR_HEAD = ['编号', '提交时间', '本站编号', '经名', '卷', '网址', '简繁', '问题类型', '原文片段', '上下文（【】为读者所选）', '说明与建议', 'DZ 编号', '《中华道藏》位置', 'KR 编号', '源文件', '处理（填）', '备注（填）', '状态'];
const ERR_CAT: Record<string, string> = { typo: '错字 / 异文', glyph: '缺字 / 字图 / 讳字', punctuation: '标点 / 断句', structure: '卷次 / 标题 / 排版', other: '其他' };
const errFresh = fs.existsSync(ERR_DB);
let errRows: (string | number)[][];
if (errFresh) {
  const [errDo, errNote] = ['处理（填）', '备注（填）'].map((c) => keepFilled(ERR_FILE, c, '编号'));
  const edb = new Database(ERR_DB, { readonly: true });
  const items = edb.prepare('SELECT * FROM errata ORDER BY id').all() as {
    id: number; scope: string; text_id: string; juan_no: number | null; text_title: string; juan_title: string; script: string;
    category: string; quote: string; context: string; suggestion: string; page_url: string; created_at: string;
  }[];
  edb.close();
  errRows = items.map((e) => {
    const key = String(e.id);
    const t = textById.get(e.text_id);
    const done = errDo.get(key) ?? '';
    return [
      key,
      e.created_at.replace('T', ' ').replace(/:\d\dZ$/, ' UTC'),
      e.text_id,
      t?.title_s ?? e.text_title,
      e.scope === 'text' ? '整部' : e.juan_title || `卷 ${e.juan_no}`,
      e.page_url,
      e.script === 'trad' ? '繁' : '简',
      ERR_CAT[e.category] ?? e.category,
      e.quote,
      e.context,
      e.suggestion,
      t ? dzOf(t) : '',
      t ? zhdzOf(t) : '',
      t ? (krOf(t) ?? '') : '',
      t && e.scope === 'volume' && e.juan_no != null ? srcFileOf(t, e.juan_no) : '',
      done,
      errNote.get(key) ?? '',
      done ? '已处理' : '',
    ];
  });
  // 未处理的在前，已处理的留在表末
  errRows.sort((a, b) => Number(!!a[15]) - Number(!!b[15]) || Number(a[0]) - Number(b[0]));
  csv(ERR_FILE, ERR_HEAD, errRows);
} else {
  // 没取回线上库时不动已有清单，只照它计数
  const f = path.join(OUT, ERR_FILE);
  errRows = fs.existsSync(f) ? readCsvRecords(f).rows : [];
  if (!fs.existsSync(f)) csv(ERR_FILE, ERR_HEAD, []);
}
const errDone = errRows.filter((r) => String(r[15] ?? '').trim()).length;
const errRow = `| [${ERR_FILE}](${ERR_FILE}) | ${errRows.length - errDone}（已处理 ${errDone}）${errFresh ? '' : '（这次没取回线上勘误库，照旧）'} | 读者在网站上免登录提交的勘误，每条一行（线上 \`errata.db\`，先运行 \`deploy/errata-pull.ps1\` 取回，再 \`npm run gaps\`）。「上下文」是读者划词时前后各约 25 字，【】标的是所选原文；读者改过原文片段的没有上下文。称呼与联系方式不写进清单（站上承诺不公开），要致谢或列入贡献者时去 Telegram 消息里看 | 打开网址、对照底本核实：确有错漏的改正录文（自行整理的经改整理稿，漢籍リポジトリ的经加进转换时的改字表），重新导入那部经，「处理（填）」写「已改」；底本原本如此或可两存的写「不改」，在「备注（填）」写依据。重跑时已填的保留，已处理的排到表末 |\n`;

/* ---------- 26. 无叶码的经：正文里一个 [页:] 也没有，书影无法按叶自动对上 ---------- */
const PG_FILE = '26-无叶码经.csv';
const baseName = (code: string) => ({ 'CK-KZ': '重刊道藏辑要（CK-KZ）', CHANT: 'CHANT 电子文本', tls: 'TLS 电子文本' } as Record<string, string>)[code] ?? code;
const pgDo = keepFilled(PG_FILE, '处理（填）');
const volCount = new Map<string, number>();
for (const v of vols) volCount.set(v.text_id, (volCount.get(v.text_id) ?? 0) + 1);
/** 源文件的底本代号与页码标记情况（第 4 项遍历时已采集） */
const srcPages = (kr: string): { base: string; has: boolean; hasHfl: boolean; bodyTags: string[] } | null => {
  const info = krPageInfo.get(kr.toLowerCase());
  return info ? { base: info.base, has: info.has, hasHfl: info.hasHfl, bodyTags: [...info.bodyTags].sort() } : null;
};
/** 文件头标 HFL 但正文不含涵芬楼叶码（如 KR5c0091、KR5c0121 实为 WYG/CK-KZ，或 KR5g0071、KR5h0044 实为 SBCK） */
const hflMissing = (t: TextRow): boolean => {
  const kr = krOf(t);
  if (!kr || !fromKanripo(t)) return false;
  const sp = srcPages(kr);
  return !!sp && sp.base === 'HFL' && !sp.hasHfl;
};
// npm run scans:build 生成的：三家本书影对不上的卷
const SJB_FILE = '27-三家本书影待对.csv';
const sjbRecs = fs.existsSync(path.join(OUT, SJB_FILE)) ? readCsvRecords(path.join(OUT, SJB_FILE)) : null;
const sjbRow = (() => {
  if (!sjbRecs) return '';
  const col = (name: string) => sjbRecs.head.indexOf(name);
  const open = sjbRecs.rows.filter((r) => r[col('状态')] !== '已对上');
  const filled = sjbRecs.rows.filter((r) => r[col('实际起始（填）')]?.trim()).length;
  return `| [${SJB_FILE}](${SJB_FILE}) | ${open.length} 卷（${new Set(open.map((r) => r[0])).size} 部；已填起始的 ${filled}） | 书影（三家本《道藏》）每栏一叶，按漢籍リポジトリ的三家本锚点与各卷叶数排出每卷从哪一栏起，再拿影像的墨量与原文每叶字数比对核实；这里是排不出、比对也分不清，因而不出书影的卷（由 \`npm run scans:build\` 生成）。「推算起始」是最可能的位置，「为什么没对上」写推算与比对的情况 | 打开 Internet Archive 的三家本扫描（daozang05_202201，第几册即 daozangNN），找到这一卷开头那一栏，按印刷页码（每页右下角，如「一—四一七」）在「实际起始（填）」写「册-页-栏」（如 \`1-417-中\`），重跑 \`npm run scans:sjb\` 与 \`npm run scans:build\`。重跑时已填的保留，对上的标「已对上」留在表末 |\n`;
})();
const PROOF_FILE = '32-书影校字.csv';
const proofRow = (() => {
  if (!fs.existsSync(path.join(OUT, PROOF_FILE))) return '';
  const { head, rows } = readCsvRecords(path.join(OUT, PROOF_FILE));
  const col = (name: string) => head.indexOf(name);
  const open = rows.filter((r) => r[col('状态')] !== '已改');
  const kind = (k: string) => open.filter((r) => r[col('类型')] === k).length;
  const filled = open.filter((r) => r[col('改为（填）')]?.trim()).length;
  const noLine = open.filter((r) => !r[col('行')]).length;
  const unread = open.filter((r) => r[col('改为（填）')]?.trim() === '不辨').length;
  return `| [${PROOF_FILE}](${PROOF_FILE}) | ${open.length}（⬤ ${kind('⬤')}、[缺] ${kind('[缺]')}、□ ${kind('□')}；已填 ${filled}，其中「不辨」${unread}；已改 ${rows.length - open.length}） | 漢籍リポジトリ的经里、所在那一面有三家本书影的缺字，每处一行（由 \`npm run proof:build\` 生成）：⬤ 录入时未识别的字，[缺] 外字与转换不了的组字式，□ 原文缺字（实测绝大多数在三家本上实有清楚印字，属道教秘字、生僻字或异体字未录，见下表预筛）。「行」「字」是在源文件里查到的底本行款位置（源文件每行即底本一行；查不到的 ${noLine} 处只能看整面）。没有书影的缺字（如《道藏辑要》各经的 ⬤）不在此表，见第 5 项 | 开发服务器上打开 \`/proof\`（\`npm run dev\`）：左边是这一面的书影、框出大致位置，右边是这一面的录文与上下文，认出的字填进「改为」回车即存进本表；看不清选「不辨」，原是圈号等选「非缺字」，□ 在书影上也是空的选「原书亦缺」。填好后 \`npm run proof:apply\` 改进库里那几卷与 \`.kanripo/data-punct\`、\`.kanripo/data\` 的同一卷，改过的行标「已改」留在表末。填「不辨」的是三家本上也看不清的，要另查《中华道藏》（「《中华道藏》位置」列）、涵芬楼原本或其他版本，查到后把字改填进「改为」再跑 proof:apply。重跑时已填的保留 |\n`;
})();
const PROOF_INK_FILE = '32-书影校字-墨迹预筛.csv';
const proofInkRow = (() => {
  if (!fs.existsSync(path.join(OUT, PROOF_INK_FILE))) return '';
  const { head, rows } = readCsvRecords(path.join(OUT, PROOF_INK_FILE));
  const iCat = head.indexOf('墨迹分级');
  const iId = head.indexOf('本站编号');
  const n = (label: string) => rows.filter((r) => r[iCat] === label).length;
  const nDfhy = rows.filter((r) => r[iCat] === '1-高墨疑似有字' && r[iId] === 'DZ1220').length;
  return `| ↳ [${PROOF_INK_FILE}](${PROOF_INK_FILE}) | ${rows.length}（高墨 ${n('1-高墨疑似有字')}、低墨 ${n('2-低墨待核')}、疑似空白 ${n('3-疑似空白')}、无框/越界 ${n('4-无坐标') + n('5-行数超12') + n('6-行超17字越界')}） | 对上表待填 □ 的 CPU 墨量预筛排序结果（不含已填「原书亦缺」与已改行；动态阈值 \`min(190, max(90, p90×0.72))\`，\`col>17\` 单独归为越界）。核图结论：\`1-高墨疑似有字\`（\`>=0.15\`）多为清楚印出的道教生僻字/秘字/咒字；\`3-疑似空白\`（\`<0.05\`）混有真空白/缺版与符图/秘字表移位印字，**不可盲填「原书亦缺」** | 优先按「本地校字链接」处理 \`1-高墨疑似有字\`（《道法会元》${nDfhy} 条为大宗），核掉 \`3-疑似空白\` ${n('3-疑似空白')} 条须逐张看图；全表未填 ⬤/[缺] 已于 2026-12-25 清零 |\n`;
})();
const pgRows = texts
  .filter((t) => !pagedTexts.has(t.id) || hflMissing(t))
  .sort((a, b) => Number(!a.dz_no) - Number(!b.dz_no) || (a.dz_no ?? 0) - (b.dz_no ?? 0) || a.id.localeCompare(b.id))
  .map((t) => {
    const kr = krOf(t);
    const fromKr = !!kr && fromKanripo(t);
    const sp = fromKr && kr ? srcPages(kr) : null;
    const reason = fs.existsSync(path.join(ROOT, 'data', t.id))
      ? '本站据别本补齐或另录的文本（data/），录文里没有标原书页'
      : !fromKr
      ? '不是取自漢籍リポジトリ（自行整理、网上或 OCR 来的录文），录文里没有标原书页'
      : !sp
        ? '源文件不在本地'
        : sp.base === 'HFL' && !sp.hasHfl
          ? sp.bodyTags.length
            ? `文件头标 HFL，但正文无涵芬楼叶码（实际只有 ${sp.bodyTags.join('、')}），三家本书影无法按叶自动对上`
            : '源文件没有底本叶码（底本 HFL）'
          : sp.has
            ? '源文件有底本叶码，本站没取到（转换有误，交给 Claude 查）'
            : sp.base && !PG_EDITIONS.has(sp.base)
              ? `底本 ${baseName(sp.base)}，源文件只有涵芬楼、四库、四部丛刊本以外的页码或没有页码，转换时不取`
              : `源文件没有底本叶码（底本 ${sp.base || '未注明'}）`;
    return [t.id, t.title_s, dzOf(t), t.bu ?? t.collection, volCount.get(t.id) ?? 0, (JSON.parse(t.source) as { base_edition?: string }).base_edition ?? '', kr ?? '', url(t.id), zhdzOf(t), reason, pgDo.get(t.id) ?? ''];
  });
const n26 = csv(PG_FILE, ['本站编号', '经名', 'DZ 编号', '部', '卷数', '底本', 'KR 编号', '网址', '《中华道藏》位置', '原因', '处理（填）'], pgRows);
const n26Dz = pgRows.filter((r) => r[2]).length;
const pgRow = `| [${PG_FILE}](${PG_FILE}) | ${n26}（其中有 DZ 编号的 ${n26Dz}） | 正文里一处底本叶码（\`[页:…]\`，阅读页「叶码」按钮显示的小字）也没有，或文件头标 HFL 但正文只有四库 / 四部丛刊等他本叶码、没有涵芬楼叶码的经，书影无法按叶自动对上。漢籍リポジトリ的经转换时取底本页码（涵芬楼、四库、四部丛刊本）；自行整理的经按整理稿影像的页序标 \`[页:N]\`。「原因」说明为什么没有 | 有 DZ 编号的经要在涵芬楼本 / 三家本里找到起讫页，做书影时按页另对；不打算配书影的在「处理（填）」写「不配」。重跑时已填的保留 |\n`;

// 道韵：28 人工整理；29、30 由 npm run audio:check 生成，这里只登记
const AU_LIST = '28-道韵曲目待补.csv';
const AU_DEAD = '29-道韵失效.csv';
const AU_ORIGIN = '30-道韵最初出处待补.csv';
const auItems = (JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend/src/data/bili-audio.json'), 'utf8')) as { items: { uploaderTag: string }[] }).items;
const auRepost = auItems.filter((x) => /转载/.test(x.uploaderTag)).length;
const auCount = (f: string) => (fs.existsSync(path.join(OUT, f)) ? readCsvRecords(path.join(OUT, f)).rows : null);
const auDead = auCount(AU_DEAD);
const auOrigin = auCount(AU_ORIGIN);
const auRows =
  (fs.existsSync(path.join(OUT, AU_LIST))
    ? `| [${AU_LIST}](${AU_LIST}) | ${auCount(AU_LIST)!.length}（宇静道人转载整理 ${auRepost}、作者本人投稿 ${auItems.length - auRepost}） | 道韵页（\`/audio\`）的曲目清单（人工整理，不由脚本生成）：参考 \`daojing.yun/jingyun\` 按「课 / 经 / 咒 / 诰 / 地方」去重合并，补「道教古琴」，共 6 类；每条有对应的本站经文与网址、B 站 BV 号。页面数据在 \`frontend/src/data/bili-audio.json\`，与本清单同步（\`npm run audio:check\` 会对两边） | 换曲目：在「B站BV号与分P（填）」「备注与审核结果（填）」改，同时改 \`bili-audio.json\`，跑 \`npm run audio:check\` |\n`
    : '') +
  (auDead
    ? `| ↳ [${AU_DEAD}](${AU_DEAD}) | ${auDead.length} | 道韵曲目在 B 站查不到（删除、下架）、分 P 没了或时长变了的（由 \`npm run audio:check -- --online\` 生成，上次查的结果） | 找同一曲目的其他投稿，BV 号填进「替换 BV 号（填）」，交给 Claude 改 \`bili-audio.json\` 与第 28 项；暂不换的在「处理（填）」写明。重跑时已填的保留 |\n`
    : '') +
  (auOrigin
    ? `| ↳ [${AU_ORIGIN}](${AU_ORIGIN}) | ${auOrigin.length} | 道韵里转载整理的视频，还没写最初出处的（由 \`npm run audio:check\` 生成）。道韵页会在「投稿出处」旁写「最初出处」 | 打开原视频看简介、评论区或原宫观的发布，在「最初出处（填）」写来源（宫观、唱片、电视台、网站），有网址的填「出处网址（填）」，交给 Claude 写进 \`bili-audio.json\` 的 \`origin\`。查不到的写「不详」。重跑时已填的保留 |\n`
    : '');

// 名经简介草稿：人工整理（Claude 联网查证起草），只登记
const SUM_DRAFT = '31-名经简介草稿.csv';
const sumDraft = auCount(SUM_DRAFT);
const sumRow = sumDraft
  ? (() => {
      const { head } = readCsvRecords(path.join(OUT, SUM_DRAFT));
      const [iConf, iOk] = [head.indexOf('把握'), head.indexOf('核定（填）')];
      const by = (c: string) => sumDraft.filter((r) => r[iConf] === c).length;
      const done = sumDraft.filter((r) => (r[iOk] ?? '').trim()).length;
      return `| [${SUM_DRAFT}](${SUM_DRAFT}) | ${sumDraft.length}（把握高 ${by('高')}、中 ${by('中')}、低 ${by('低')}；已核定 ${done}） | 还没有简介的名经（人工整理，不由 \`npm run gaps\` 生成）：Claude 联网查证后起草的简介（成书时代、作者或托名、主旨、卷数结构）与建议补的常用异名，附查过的网址；「待核与备注」写网上没核到、或与本站经目不合之处（如撰者写错）。经目信息页（\`/info\`）有了简介才进搜索引擎索引 | 逐条核对，在「核定（填）」写「采用」（照草稿）或「改」（并在「简介（填）」「异名（填）」写改定的文字；只填其一时另一项照草稿），不要的写「不用」。然后跑 \`npm run catalog:drafts\` 写进 \`data/title-alts.json\`，再跑 \`npm run catalog:alts\` 同步到数据库 |\n`;
    })()
  : '';

// 道经云对照待补经目：人工整理，只登记
const DJY_GAPS = '33-道经云对照待补经目.csv';
const djyRows = auCount(DJY_GAPS);
const djyRow = djyRows
  ? (() => {
      const { head } = readCsvRecords(path.join(OUT, DJY_GAPS));
      const [iCat, iDone] = [head.indexOf('分类'), head.indexOf('处理（填）')];
      const by = (c: string) => djyRows.filter((r) => r[iCat] === c).length;
      const done = djyRows.filter((r) => (r[iDone] ?? '').trim()).length;
      return `| [${DJY_GAPS}](${DJY_GAPS}) | ${djyRows.length}（公版待寻底本 ${by('公版古籍待寻底本')}、出土文献待核版权 ${by('出土文献版权待核')}、明道藏/中华道藏细节补缺 ${by('明道藏/中华道藏细节补缺')}；已处理 ${done}） | 2026-12-18 对照道经云（\`daojing.yun\`）与本站全库逐条比对后筛出的待补经目（人工整理，不由 \`npm run gaps\` 生成；维基文库已有完整公版原文的 15 部已于同日以 \`OT0147\`–\`OT0161\` 入库，此表记剩余暂缓与待寻公版书影条目） | 逐条觅得公版书影或确认无现代版权争议底本后，按数据规范整理导入，并在「处理（填）」「底本与备注（填）」登记 |\n`;
    })()
  : '';

// 成段、成面的缺文：人工整理，只登记
const SPAN_GAPS = '34-缺段.csv';
const spanRows = auCount(SPAN_GAPS);
const spanRow = spanRows
  ? (() => {
      const iFill = readCsvRecords(path.join(OUT, SPAN_GAPS)).head.indexOf('补文（填）');
      const done = spanRows.filter((r) => (r[iFill] ?? '').trim()).length;
      return `| [${SPAN_GAPS}](${SPAN_GAPS}) | ${spanRows.length}（已补 ${done}） | 成段、成面的缺文（人工整理，不由 \`npm run gaps\` 生成）：影印本漏拍、纸破，或源文漏录而书影上有的，也记缺图；每条写明缺在何处、缺什么、到哪里查 | 照书影或别本录出，填「补文（填）」，再改进正文；源文与书影字句有出入的，先核是否另据别本 |\n`;
    })()
  : '';

// 《药地炮庄》漏录的眉批：人工整理，只登记
const BROW_GAPS = '35-药地炮庄眉批疑漏.csv';
const browRows = auCount(BROW_GAPS);
const browRow = browRows
  ? (() => {
      const iFill = readCsvRecords(path.join(OUT, BROW_GAPS)).head.indexOf('眉批补文（填）');
      const done = browRows.filter((r) => (r[iFill] ?? '').trim()).length;
      return `| ↳ [${BROW_GAPS}](${BROW_GAPS}) | ${browRows.length}（已补 ${done}） | 《药地炮庄》（OT0168）卷之二至卷之九里，书影上栏有眉批、录文字数却只够正文的页（按书影墨迹与录文字数筛出，不由 \`npm run gaps\` 生成）。抽看 12 页，约两成是底本上栏整栏划去、本来无字的，不算缺；没列进来的页也可能漏录一部分 | 打开网址对照书影上栏，把眉批照录进「眉批补文（填）」；上栏划去无字的在「备注（填）」写「无眉批」 |\n`;
    })()
  : '';

// 《南华真经副墨》经文疑脱：人工整理，只登记
const FUMO_GAPS = '36-南华真经副墨经文疑脱.csv';
const fumoRows = auCount(FUMO_GAPS);
const fumoRow = fumoRows
  ? (() => {
      const iFill = readCsvRecords(path.join(OUT, FUMO_GAPS)).head.indexOf('补文（填）');
      const iNote = readCsvRecords(path.join(OUT, FUMO_GAPS)).head.indexOf('备注（填）');
      const done = fumoRows.filter((r) => (r[iFill] ?? '').trim()).length;
      const orig = fumoRows.filter((r) => !(r[iFill] ?? '').trim() && (r[iNote] ?? '').includes('原书如此')).length;
      return `| ↳ [${FUMO_GAPS}](${FUMO_GAPS}) | ${fumoRows.length}（已补 ${done}；原书如此 ${orig}） | 《南华真经副墨》（OT0176）所录《庄子》经文比通行本连少两字以上的地方（逐段比对得出，不由 \`npm run gaps\` 生成；最长一处《庚桑楚》 \`p1025–p1027\` 缺经文及两段陆注）。2026-12-22 已据明万历刻本 \`exact: true\` 书影完成 GPU OCR + 逐条核图收口（60 条据原刻补入正文，含 \`OT0176/6/45\` 全文；15 条确为原书如此） | —（已全部核校；\`OT0176/7/56\` 原书无「由重生惡之也」，另顺手补齐同句漏字「者」「還」） |\n`;
    })()
  : '';

// 漢籍リポジトリ源文误拼他经 / 漏录前叶：人工核对三家本书影后登记
const MISPACK_GAPS = '37-源文误拼他经.csv';
const mispackRows = auCount(MISPACK_GAPS);
const mispackRow = mispackRows
  ? (() => {
      const iFill = readCsvRecords(path.join(OUT, MISPACK_GAPS)).head.indexOf('处理（填）');
      const done = mispackRows.filter((r) => (r[iFill] ?? '').trim()).length;
      return `| [${MISPACK_GAPS}](${MISPACK_GAPS}) | ${mispackRows.length}（已处理 ${done}） | 2026-12-20 核对 \`27-三家本书影待对.csv\` 时发现的漢籍リポジトリ源文误拼他经条目（人工整理，不由 \`npm run gaps\` 生成）：\`DZ0286\`、\`DZ0825\` 前段混入他经，\`DZ0014\`、\`DZ0582\`、\`DZ0815\` 卷十后段混入他经，\`DZ1052\` 误拼《华阳陶隐居集》两卷（均已裁切重编并同步 \`sjb-slices.json\`）；\`KR5C0094\` 复核勘误，原库已含 0-36a「釋音」18 条注音，已通过 \`sjb-slices.json\` 与 \`sjb-anchors.tsv\` 升级为 \`exact: true\` | —（已全部处理） |\n`;
    })()
  : '';

// 本轮检索《重刊道藏辑要》28 集 PDF 与浙大四库包后仍未收的书影缺口：人工整理登记
const SCAN_MISS_GAPS = '38-书影暂缺经.csv';
const scanMissRows = auCount(SCAN_MISS_GAPS);
const scanMissRow = scanMissRows
  ? (() => {
      const iFill = readCsvRecords(path.join(OUT, SCAN_MISS_GAPS)).head.indexOf('处理（填）');
      const done = scanMissRows.filter((r) => (r[iFill] ?? '').trim()).length;
      return `| [${SCAN_MISS_GAPS}](${SCAN_MISS_GAPS}) | ${scanMissRows.length}（已处理 ${done}） | 2026-12-20 批量配齐 \`重刊道藏辑要\` 与 \`WYG\` 四库书影后仍暂缺公开影像的经（人工整理，不由 \`npm run gaps\` 生成）：11 部 \`KR5I*\` 未见于 1906 重刊 28 集 PDF、18 部 \`ZW*\` 辑要底本经不在主目、7 部 \`WYG\` 四库经未见于浙大 \`060*.cn\`；截至 2026-12-26 已自 Wikimedia Commons 公版陆续补齐 14 部（含 2026-12-27 补齐 \`KR5I0083\`，尚余 **22 部**待寻） | 另寻续刻本、单行刊本或他馆文渊阁四库扫描本后接入 \`build.py\`，并在「处理（填）」登记 |\n`;
    })()
  : '';

// 已有书影但 exact: false、尚无逐页/逐面原文跟随高亮的经：人工整理登记
const SCAN_UNEXACT_GAPS = '39-书影未逐叶高亮.csv';
const scanUnexactRows = auCount(SCAN_UNEXACT_GAPS);
const scanUnexactRow = scanUnexactRows
  ? (() => {
      const iFill = readCsvRecords(path.join(OUT, SCAN_UNEXACT_GAPS)).head.indexOf('处理（填）');
      const done = scanUnexactRows.filter((r) => (r[iFill] ?? '').trim()).length;
      return `| [${SCAN_UNEXACT_GAPS}](${SCAN_UNEXACT_GAPS}) | ${scanUnexactRows.length}（已处理 ${done}） | 已有书影但 \`.scans/site\` 仍为 \`exact: false\`、暂无逐页/逐幅原文跟随高亮的经（人工整理，不由 \`npm run gaps\` 生成）：未处理余 **2 部**（均为同书异版：\`ZW0080\`、\`KR5D0037\`）。2026-12-27 新接 \`KR5C0057/124/126\`、\`KR5I0083\`、\`ZW0001/15/17/30/37/38/41/42/43/46/49–65/67/68/69/71/72/73/74\`、\`ZW0116/122/127/128/132/137/152/154/155/160/171/173/181/190/199/203/204/210/211/213/228/238/239/241/244/247/266/270\` 及 \`OT0030/31/33/82/114/117/119/121/124/158/159\` 共 77 部 \`exact: true\` 书影，\`ZW0122\` 已补回 13 面旧录脱叶，全站逐叶高亮达 **1,867 / 1,869（99.89%）**。另注：\`KR5I*\` 尚余 9 部无书影（经核 \`DZJY_v001\` 总目，\`KR5I0092/93/94/104/106/107/109\` 不在 \`星/张/翼/轸\` 正目） | \`ZW0080\` 待寻《古书隐楼藏书》影印；\`KR5D0037\` 异版暂留（\`NAJ 618106\` 已下 12/26，2026-12-27 续试遇 HTTP 403 已暂停） |\n`;
    })()
  : '';

// 整理稿里疑为识读幻觉、循环输出的整段文字：人工整理登记
const GARBLE_GAPS = '40-疑似识读伪文.csv';
const garbleRows = auCount(GARBLE_GAPS);
const garbleRow = garbleRows
  ? (() => {
      const iFill = readCsvRecords(path.join(OUT, GARBLE_GAPS)).head.indexOf('处理（填）');
      const done = garbleRows.filter((r) => (r[iFill] ?? '').trim()).length;
      return `| [${GARBLE_GAPS}](${GARBLE_GAPS}) | ${garbleRows.length}（已处理 ${done}） | 自行整理的经里疑为识读幻觉或循环输出的整段文字（人工整理，不由 \`npm run gaps\` 生成）：2026-12-21 为敦煌写本补分幅锚点时在 \`OT0049\`（P.2449）卷末发现，一段与原卷无关的《钱镠传》文字后接一字一逗号的碎片，可确定不是原卷；另两处是同一句话只差形近字地重复两遍，待核。不同于第 23、24 项的零星错字，这里是成段的文字不可靠 | 对照原卷书影（「原卷位置」列）：确非原卷的整段删去，重复的定下保留哪一遍、改正字，在「处理（填）」写「删去」「保留第一遍」等，交给 Claude 改进库并重导那部经 |\n`;
    })()
  : '';

// Wikimedia Commons Category:Zhonghua_Xudaozang 公版 PDF 与无书影经文比对清单：人工整理登记
const ZHXDZ_SCANS = '41-续道藏公版书影待配.csv';
const zhxdzRows = auCount(ZHXDZ_SCANS);
const zhxdzRow = zhxdzRows
  ? (() => {
      const iKind = readCsvRecords(path.join(OUT, ZHXDZ_SCANS)).head.indexOf('匹配等级');
      const iDone = readCsvRecords(path.join(OUT, ZHXDZ_SCANS)).head.indexOf('当前状态');
      const exact = zhxdzRows.filter((r) => r[iKind] === '精确同名').length;
      const done = zhxdzRows.filter((r) => (r[iDone] ?? '').startsWith('已接入')).length;
      return `| [${ZHXDZ_SCANS}](${ZHXDZ_SCANS}) | ${zhxdzRows.length}（精确同名 ${exact}；已接入书影 ${done}） | 2026-12-22 起盘点 Wikimedia Commons \`Category:Zhonghua_Xudaozang\` 全部 180 部 \`Public domain\` PDF 与本站无书影经文的比对结果（人工整理，不由 \`npm run gaps\` 生成；另附已验版的 \`ZW0236\` CADAL DjVu）：53 部已接入 \`exact: true\`（含 2026-12-24 升级的 \`KR5C0076\`/\`KR5C0077\` 及 \`OT0091\`/\`ZW0139\`/\`OT0106\`/\`ZW0226\`/\`ZW0258\`/\`OT0098\`/\`ZW0233\`/\`ZW0227\`/\`ZW0273\`），1 部接入 \`exact: false\`（异版 \`ZW0080\`；已严格剔除 \`09-15\`/\`05-07\`/\`12-05\`/\`19-07\`/\`10-18\`/\`16-05\`/\`20-02\`/\`01-10\`/\`15-09\` 的新文丰 1999 版权/CIP 页）；9 部经核不匹配（\`KR5C0384\`/\`KR5D0037\`/\`ZW0270\`/\`ZW0262\`/\`OT0148\`/\`ZW0003\`/\`ZW0138\`/\`OT0151\`/\`ZW0264\`），**全部 63 条条目已核验清零** | 已全部收口（后续未收公版线索见 \`07-04\`/\`17-13\`/\`17-14\`）；已补书影但未对齐的 1 部异版见 \`39-书影未逐叶高亮.csv\` |\n`;
    })()
  : '';
const PROOF_SELF_FILE = '42-自配书影校字.csv';
const proofSelfRow = (() => {
  if (!fs.existsSync(path.join(OUT, PROOF_SELF_FILE))) return '';
  const { head, rows } = readCsvRecords(path.join(OUT, PROOF_SELF_FILE));
  const col = (name: string) => head.indexOf(name);
  const open = rows.filter((r) => r[col('状态')] !== '已改');
  const kind = (k: string) => open.filter((r) => r[col('类型')] === k).length;
  const filled = open.filter((r) => r[col('改为（填）')]?.trim()).length;
  const noLine = open.filter((r) => !r[col('行')]).length;
  return `| [${PROOF_SELF_FILE}](${PROOF_SELF_FILE}) | ${open.length}（⬤ ${kind('⬤')}、[缺] ${kind('[缺]')}、□ ${kind('□')}；${new Set(open.map((r) => r[col('本站编号')])).size} 部；已填 ${filled}；已改 ${rows.length - open.length}） | 漢籍リポジトリ源文里，所在面已有 \`self/\` 同版精确书影（《文渊阁四库全书》《重刊道藏辑要》等）的缺字清单，由 \`npm run proof:build -- --edition self\` 生成（未定位到行的 ${noLine} 处） | 对照原书书影在「改为（填）」填入正字或组字式（看不清填「不辨」），运行 \`npm run proof:apply -- --edition self\` 写回数据库与 \`.kanripo/data/\`，改过的行标「已改」留在表末；有生僻字时重跑 \`npm run fonts\` |\n`;
})();

// 人工整理的审核报告（不由本脚本生成），只登记
const ERA_REPORT = '9-时代存疑审核报告.md';
const eraReportRow = fs.existsSync(path.join(OUT, ERA_REPORT))
  ? `| ↳ [${ERA_REPORT}](${ERA_REPORT}) | 189 条逐条 | 项目负责人对第 9 项「存疑」各行的联网审核报告（人工整理，不由 \`npm run gaps\` 生成）：建议时代、给读者的时代说明与考证依据。2026-12-10 已照报告填进 9-时代不详.csv 的两个「填」列（说明删去了讲识典书目的话，考证留在报告里）；学界无定论的 28 部只填说明、时代仍为不详；经目时代按主体成书算（后来的增补、注本的刊行写进说明），故 DZ0110、DZ0431、DZ0466、DZ1025 未照报告改，KR5I0008 按注本定为清。已于 2026-12-10 重新导入 | 学界无定论的 28 部，日后有新考证再填 |\n`
  : '';
const ERA_DRAFT = '9-时代不详-建议草稿.csv';
const eraDraftRow = fs.existsSync(path.join(OUT, ERA_DRAFT))
  ? `| ↳ [${ERA_DRAFT}](${ERA_DRAFT}) | 92 | 时代仍为不详、识典书目查不到所以没进上次审核的 92 部，由 Claude 按撰者、所在藏（续道藏、道藏辑要）、本站同书的已填时代起的建议草稿（人工整理，不由 \`npm run gaps\` 生成）：建议时代、把握（高 / 中 / 低）、给读者的说明、依据；另附开头文字节选便于核对；「审核结果（填）」已由项目负责人填好 | 已定稿，见下行报告 |\n`
  : '';
const ERA_DRAFT_REPORT = '9-时代不详-建议草稿审核报告.md';
const eraDraftReportRow = fs.existsSync(path.join(OUT, ERA_DRAFT_REPORT))
  ? `| ↳ [${ERA_DRAFT_REPORT}](${ERA_DRAFT_REPORT}) | 92 条逐条 | 项目负责人对上行草稿的联网审核报告（人工整理）：属实 54、改时代 13、改说明 25。2026-12-10 已照报告填进 9-时代不详.csv 的两个「填」列（报告定为不详的 4 部只填说明）并重新导入 | — |\n`
  : '';
const DS_REPORT = '22-道史审核报告.md';
const dsReportRow = fs.existsSync(path.join(OUT, DS_REPORT))
  ? `| ↳ [${DS_REPORT}](${DS_REPORT}) | 119 条逐条 | 项目负责人对第 22 项的联网审核报告（人工整理，不由 \`npm run gaps\` 生成）：各条核对结果、出处与改正建议，另列经目时代记错的经。2026-12-09 已据此改正 \`daoshi.json\` 18 条、经目时代 15 部（填进 9-时代不详.csv，2026-12-10 已重新导入）；余下 4 处分歧（xq-02、qh-12、wj-12、mi-01）已于 2026-12-11 复核定稿（见报告末节） | — |\n`
  : '';

const readme = `# 道藏内容缺失清单

由 \`npm run gaps\` 生成（${date}；本站 ${texts.length} 部、${vols.length} 卷）。导入新数据后重跑即可更新。CSV 带 BOM，可直接用 Excel 打开。

| 清单 | 条数 | 是什么 | 怎么补 |
|---|--:|---|---|
| [1-未收经目.csv](1-未收经目.csv) | ${n1} | 漢籍リポジトリ（KR5）目录中有、本站没有的经 | 找到电子文本后按数据规范整理导入；敦煌文献需另寻来源 |
| [2-缺编号.csv](2-缺编号.csv) | ${n2} | 《道藏》DZ 1–1487 中本站没有对应经的编号 | 多与第 1 项重合；目录中也没有的，需核对是否本就合并于他经 |
| [3-组字式.csv](3-组字式.csv) | ${n3}（共 ${idsTotal} 处；还没有字图的 ${noGlyph.length} 个、${noGlyphOcc} 处） | Unicode 未收、以组字式（如 ⿰木咅）记录的字；有字图的阅读页显示字图，最后一列是字图文件 | 做成 SVG 字图放进 \`glyphs/\`，在 \`glyphs/index.json\` 登记 \`{"g000123": "⿰木咅"}\`（数据规范 §8）；也可先查新版 Unicode 是否已收 |
${glyphRows}${cxRow}| [4-外字.csv](4-外字.csv) | ${n4} | 源文件中的外字实体 \`&KR…;\` 与私用区字符，导入时只能记为「缺」 | 查漢籍リポジトリ的外字表或对照影印本，确定是哪个字，在源文件中替换后重新转换 |
| [5-缺字.csv](5-缺字.csv) | ${n5} 卷 | 缺字：□ ${boxes} 处（原文缺字，${kindTexts[0].size} 部）；⬤ ${dots} 处（录入时未能识别的字，${kindTexts[1].size} 部）；[缺] ${ques} 处（录不进来的字，多为外字、私用区字符与转换不了的组字式，见第 4 项与无法转换清单；${kindTexts[2].size} 部） | ⬤ 多可对照影印本认出；□ 多为底本本身漫漶，需对照其他版本（如《中华道藏》、藏外刊本）补正，并在校记中注明出处 |
${selfRow}${shRow}${lrRow}| [9-时代不详.csv](9-时代不详.csv) | ${n9 - n9Done}${n9Done ? `（另有已填、导入后已改正的 ${n9Done} 部留在表末）` : ''}${shidian.length ? `（识典书目有朝代的 ${n9Hint}，可作「建议时代」的 ${eraRows.filter((r) => r[9]).length}，其中存疑 ${n9Doubt}）` : ''} | 目录没写时代、撰者也没有朝代的经（检索的「朝代」筛选里归入「不详」）。「朝代（识典）」起各列取自识典古籍书目，见说明 | 据《道藏通考》《中华道藏》提要等查成书时代，填「时代（填）」（如「唐」「北宋」）；托名、说法不一等给读者的话填「时代说明（填）」（经目信息页显示在朝代下面）。「建议时代」「建议说明」据识典书目按规则生成，2026-12-04 已全部照抄进两个「填」列并导入，可逐条改。填好后重新导入那部经（\`npm run import -- .kanripo/data --only 编号\`；自行整理的经导入 \`data\`）即改正；已改正的行标「已改正」，不要删 |
${n10 === null ? '' : `| [10-识典书目未收.csv](10-识典书目未收.csv) | ${n10}（未收 ${n10By((r) => r.verdict === '未收')}；有相近的经、待核 ${n10By((r) => r.verdict !== '未收')}） | 识典古籍「道教部」书目（项目负责人整理，\`docs/gaps/file/道教部书目\`）中有、本站没有的书，同名的合成一行。按出处排：中华续道藏 ${n10By((r) => r.src === '中华续道藏')}、藏外道书 ${n10By((r) => r.src === '藏外道书')}、其他 ${n10By((r) => r.src === '其他')}、敦煌吐鲁番写本 ${n10By((r) => r.src === '敦煌吐鲁番写本')} | 「判断」不是「未收」的先看「本站相近的经」，确是同一部的在「处理（填）」填「已收」；要收的找底本按数据规范整理导入，填「待收」或「不收」。重跑时已填的保留 |
`}${hzMd}${hzTodoRow}${coreRow}${srcRow}${sdRow}${resRow}${planRow}${popRow}${hzCheckRow}${hz21Row}${dsRow}${dsReportRow}${eraReportRow}${eraDraftRow}${eraDraftReportRow}${susRow}${ocrRow}${errRow}${pgRow}${sjbRow}${proofRow}${proofInkRow}${auRows}${sumRow}${djyRow}${spanRow}${browRow}${fumoRow}${mispackRow}${scanMissRow}${scanUnexactRow}${garbleRow}${zhxdzRow}${proofSelfRow}
说明
${shidian.length ? `- 识典古籍书目共 ${shidian.length} 条，本站已收的 ${shidianCovered} 条（DZ 编号相同，或经名相同；《道藏》的另一份目录、《道藏辑要》经名相近的也算，本站 DZ 1–1487 俱全，对不上的只是写法不同）。
  出处是据识典编号的前缀推断的：DZ《道藏》，LSDZ 等《道藏》的另一份目录，JYH、JYJ《道藏辑要》，ZWDS 藏外道书，ZHXDZ 中华续道藏，PC 与 Or.、LM、Дх 敦煌吐鲁番写本。
  经名比对先繁转简、异体归一，再算二字组相似度；「本站相近的经」只是最像的一部，常是同书的注本或节本，不一定是同一部书。
  书目的朝代只能当线索：赵宋常记作「南朝宋」（谢守灏、苏辙），托名之作记作所托的时代（「东汉 託張良」），明刊《道藏》里的经有的记作「民国」。
  第 9 项的「建议时代」已避开这几种：只有「南朝宋」的、托名的、记作清或民国的不给建议，写在「存疑」里；本站同名经不止一部的（「道德真經註」7 部）不拿书目来补。
` : ''}- 第 1 项：${[...byReason].map(([r, n]) => `${r} ${n} 部`).join('；')}。「《中华道藏》位置」取自漢籍リポジトリ目录，可据此查纸本或影印本。
- 第 3 项按出现次数排序。最后一列「字图文件」按 \`glyphs/index.json\` 自动填写，空着的就是还没有字图的（字图由 \`npm run glyphs\` 生成，见 README「组字式转 SVG 字图」）。
- 减笔认字清单：\`㇯AB\` 表示「A 去掉部件 B」。\`npm run glyphs\` 按被减字的结构自动去掉部件、改写成普通组字式再出图；
  「需核对减笔位置」是要减的部件不在被减字的直接结构里、要往下拆才找到，可能减错了地方。
  这类字多是常用字的另一种写法，备注里有据上下文的推测，核对后把字填进「认定字（填）」。这两列重跑时保留。
- 无法转换清单：源文件组字式的「+」是换部件（\`A-B+C\`，把 A 里的 B 换成 C）或两部件相合（\`A+B\`，位置未注明），「@」是包围（\`門@夕\`）
  或圈字、框字（\`○@神\`、\`□@註\`，阅读页字外加圈、加框，按字本身检索）。\`npm run kanripo:composites\` 按字的结构求出组字式，
  写进 \`backend/scripts/kanripo/composites.tsv\`，转换时查这张表；自动求出且不需核对的不列入本清单。
- 第 11、12 项：本站先只收神仙讳字（一个讳一个字，如玉清讳「霐」），不收神名讳（「金闕帝君姓李諱弘元」的「弘元」只是名字）。
  生僻字排在前，常用字（雲、雷、霞…，多半是普通用法，或只是神名讳里的一个字）排在后。生僻字在讳文中出现最多的是 ${hzTop}。《洞玄灵宝自然九天生神章经注》（DZ0398）卷三的九天帝讳（「帝諱[⿱雨杓]𩃇[⿱雨維]」）一处就有三个讳字，可先做。
  「在讳文中」指落在脚本从「諱」后读出的讳文里（读法见 \`backend/scripts/huizi/extract.ts\`）；讳字也常不带「諱」字出现（如三天隐讳连写在咒语里），所以次数为 0 的不一定不是。
  ▲ 是原书有意隐去的讳字，影像上也没有，不算缺失。目前只认雨字头的字；别的写法的讳字（如鬼字旁的斗讳）以后再定。${
    n14
      ? `
- 第 14 项：「本站录文核对」查不到，不等于出处错，录文常把讳字录作 ▲、□ 或干脆不录，要看原书影像；查得到的也只说明这个字在那部经里，
  未必是作讳用（如「霖」多是「霖雨」）。「字形说明」列出表与码表不合的地方：表中写没有码位、其实已编码的，网页上用码表字形；
  只有结构的用 GlyphWiki 部件组字（\`npm run huizi:compose\`），项目负责人已对照原书核对。表中的分类标签（\`tags\`）没收，每条只归一类。`
      : ''
  }
- 第 4 项中的 \`&KR…;\` 是漢籍リポジトリ自己的外字编号，私用区字符（U+F…）多来自录入时的造字，都能在源文件里找到原位置。
- 第 5 项按每卷缺字数从多到少排列，每个 □、⬤ 都代表一个字（如「還⬤丸宫」当作「還泥丸宫」，「倉⬤⬤億」当作「倉盈庾億」）。
  这些都照原数据保留，阅读页显示为 □、⬤ 与「（缺）」。以下不算缺字：▲（多为原书有意隐去的神名讳字，如「三天隱名▲▲▲」）；
  ○、〇（分段或句读的圈号）。如某处 ⬤ 确系条目圈号或符号而非缺字，在校字清单中填「非缺字」即可。
`;
fs.writeFileSync(path.join(OUT, 'README.md'), readme);
console.log(readme);
