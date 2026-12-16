/**
 * 字体裁剪：把霞鹜文楷 / 思源宋体 / 字雲裁成按 unicode-range 分片的 woff2，供 R2 托管。
 *
 *   npm run fonts
 *
 * 输入（fonts-src/，不进 git）：
 *   LXGWWenKai-Regular.ttf、NotoSerifSC-Regular.otf（OFL 1.1）
 *   Jigmo.ttf、Jigmo2.ttf、Jigmo3.ttf（字雲 Jigmo，CC0 1.0，https://kamichikoichi.github.io/jigmo/）：
 *   分别对应 Unicode 第 0、2、3 平面的汉字
 * 输出：frontend/public/mock-assets/fonts/{fonts.css, kai-00.<hash>.woff2, serif-00…, rare-00…, LICENSE.txt}
 *       上传到 R2 时保持 fonts/ 目录结构即可。
 *
 * 用途划分（见 frontend/src/index.css）：
 *   - Dao Kai / Dao Serif：界面与标题（经名、卷名、目录、讳字、音频等）。经文正文用系统字体——古籍一卷用字上千，
 *     自托管正文字体每卷要下载约 3 MB。
 *   - Dao Rare：扩展 A 区及第 2、3 平面的生僻字，正文与界面都用（排在系统字体、主字体之后，缺字形时才下载）。
 *
 * 字集与分片：
 *   1. Dao Kai / Dao Serif：统计界面与标题文字的字频，按频次降序；之后补 GB2312 全部 6763 字及其繁体形，
 *      保证将来新增的经名等常见字也有字形。第 0 片放最常用的 FIRST_MAX 字（每页都要下，构建时预加载），其余每片 CHUNK 字。
 *   2. Dao Rare：站内（含经文正文）实际用到的扩展区字，按字频每 RARE_CHUNK 字一片。不预先收录未用到的字：扩展区共十万字。
 *   每款字体的 unicode-range 只列该字体确有字形的字；浏览器只下载当前页面实际出现的字所在的分片。
 *   导入新经文后重新运行本脚本，新出现的字（包括生僻字）会自动补进来。
 */
import Database from 'better-sqlite3';
import { Blob, Face } from 'harfbuzzjs';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as OpenCC from 'opencc-js';
import subsetFont from 'subset-font';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const SRC_DIR = path.join(ROOT, 'fonts-src');
const OUT_DIR = path.join(ROOT, 'frontend/public/mock-assets/fonts');
const DB_FILE = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(ROOT, 'backend/data/dao.db');

/**
 * 第 0 片：最常用的字。每页都要先下这一片（导航、标题都用楷体），所以要小——原先放 3000 字，首片 700 多 KB；
 * 现在只放 500 字（约百来 KB），其余每片 500 字，页面用到哪片才下哪片。首片由 vite 构建时预加载（见 frontend/vite.config.ts）
 */
const FIRST_MAX = 500;
const CHUNK = 500;
const RARE_CHUNK = 200;
const FONTS = [
  { family: 'Dao Kai', prefix: 'kai', file: 'LXGWWenKai-Regular.ttf' },
  { family: 'Dao Serif', prefix: 'serif', file: 'NotoSerifSC-Regular.otf' },
];
/** 生僻字备用字体：按 Unicode 平面取对应文件 */
const RARE = {
  family: 'Dao Rare',
  prefix: 'rare',
  files: { 0: 'Jigmo.ttf', 2: 'Jigmo2.ttf', 3: 'Jigmo3.ttf' } as Record<number, string>,
};

const toTrad = OpenCC.Converter({ from: 'cn', to: 't' });
const isWanted = (cp: number) => cp >= 0x2000; // ASCII/拉丁交给系统字体，西文更清晰
/** 生僻字：扩展 A 区（部分手机系统字体缺）与第 2、3 平面（扩展 B 区以后，系统字体普遍缺） */
const isRare = (cp: number) => (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x20000 && cp <= 0x3ffff);

/* ---------- 1. 收集站内文字 ---------- */
/** chrome：界面与标题（用自托管主字体）；body：经文正文（只用于收集生僻字） */
function siteText(): { chrome: string; body: string } {
  const chrome: string[] = [];
  const body: string[] = [];
  if (fs.existsSync(DB_FILE)) {
    const db = new Database(DB_FILE, { readonly: true });
    // 经名、卷名、撰者、出处与许可等元数据（数据库里已有简繁两种，无需再转换）
    for (const r of db
      .prepare('SELECT title_s, title_t, title_alt, collection, bu, lei, authors, dynasty, summary, source FROM texts')
      .all() as Record<string, string | null>[])
      chrome.push(Object.values(r).join(''));
    for (const r of db.prepare('SELECT title_s, title_t FROM volumes').all() as Record<string, string>[])
      chrome.push(Object.values(r).join(''));
    // 正文：简繁 AST（JSON 里的键名是 ASCII，不影响统计）
    for (const r of db.prepare('SELECT doc_s, doc_t FROM volumes').iterate() as IterableIterator<Record<string, string>>)
      body.push(r.doc_s, r.doc_t);
    for (const r of db.prepare('SELECT name, deity, category, char, ids, glyph_source, sources, meaning, usage, note FROM huizi').all() as Record<string, string>[])
      chrome.push(Object.values(r).join(''));
    db.close();
  } else {
    console.warn(`[fonts] 未找到数据库 ${DB_FILE}，仅统计前端文字（先启动一次后端可自动建库）`);
  }
  // 前端界面文字（含说明数据与界面语言表 src/i18n/*.json）及其繁体形；检索归一用的字表（繁→简 4000 余字、异体表）不是界面文字，不计入
  const NOT_UI = new Set(['t2s.ts', 'variants.ts']);
  const ui: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?|html|json)$/.test(e.name) && !NOT_UI.has(e.name)) ui.push(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(path.join(ROOT, 'frontend/src'));
  ui.push(fs.readFileSync(path.join(ROOT, 'frontend/index.html'), 'utf8'));
  const uiText = ui.join('\n');
  return { chrome: chrome.join('\n') + uiText + toTrad(uiText), body: body.join('\n') };
}

/* ---------- 2. GB2312 基础字集 ---------- */
function gb2312(): string {
  const dec = new TextDecoder('gb18030');
  let s = '';
  for (let hi = 0xb0; hi <= 0xf7; hi++)
    for (let lo = 0xa1; lo <= 0xfe; lo++) {
      const ch = dec.decode(new Uint8Array([hi, lo]));
      if (ch.length === 1 && ch !== '�') s += ch;
    }
  // 常用标点与全角符号
  s += '，。、；：？！…—·「」『』“”‘’（）《》〈〉【】〔〕〇○●◎□■△▲◆◇☯';
  return s + toTrad(s);
}

/** 按字频降序 */
function byFreq(texts: string[], keep: (cp: number) => boolean): string[] {
  const freq = new Map<string, number>();
  for (const t of texts)
    for (const ch of t) {
      const cp = ch.codePointAt(0)!;
      if (keep(cp) && !/\s/.test(ch)) freq.set(ch, (freq.get(ch) ?? 0) + 1);
    }
  return [...freq].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

/* ---------- 3. 字体信息与 unicode-range ---------- */
/** 字体实际有字形的码位 */
function cmapOf(buf: Buffer): Set<number> {
  return new Set(new Face(new Blob(buf), 0).collectUnicodes());
}

function unicodeRange(chars: string[]): string {
  const cps = [...new Set(chars.map((c) => c.codePointAt(0)!))].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < cps.length; ) {
    let j = i;
    while (j + 1 < cps.length && cps[j + 1] === cps[j] + 1) j++;
    const hex = (n: number) => n.toString(16).toUpperCase();
    out.push(i === j ? `U+${hex(cps[i])}` : `U+${hex(cps[i])}-${hex(cps[j])}`);
    i = j + 1;
  }
  return out.join(',');
}

/** 裁剪一组分片，写文件并返回 @font-face 规则 */
async function writeChunks(family: string, prefix: string, buf: Buffer, chunks: string[][], startIndex = 0) {
  const css: string[] = [];
  let total = 0;
  for (const [k, chars] of chunks.entries()) {
    if (!chars.length) continue;
    const i = startIndex + css.length;
    const woff2 = await subsetFont(buf, chars.join(''), { targetFormat: 'woff2' });
    const hash = createHash('sha1').update(woff2).digest('hex').slice(0, 8);
    const name = `${prefix}-${String(i).padStart(2, '0')}.${hash}.woff2`;
    fs.writeFileSync(path.join(OUT_DIR, name), woff2);
    total += woff2.length;
    if (i === 0 && k === 0) console.log(`[fonts] ${family} 首片（最常用 ${chars.length} 字）${(woff2.length / 1024).toFixed(0)} KB`);
    css.push(
      `@font-face{font-family:'${family}';src:url('./${name}') format('woff2');font-weight:400;font-style:normal;font-display:swap;unicode-range:${unicodeRange(chars)}}`
    );
  }
  return { css, total, count: css.length };
}

const chunked = (list: string[], first: number, size: number) => {
  const out = [list.slice(0, first)];
  for (let i = first; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

async function main() {
  const { chrome, body } = siteText();
  const used = byFreq([chrome], isWanted);
  const seen = new Set(used);
  const rest = [...new Set(gb2312())].filter((c) => !seen.has(c) && isWanted(c.codePointAt(0)!));
  console.log(`[fonts] 界面与标题用字 ${used.length}，补充字 ${rest.length}`);

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const css: string[] = ['/* 由 backend/scripts/build-fonts.ts 生成，请勿手改 */'];

  /** 界面与标题中主字体缺字形的字 */
  const missing = new Set<string>();
  for (const f of FONTS) {
    const src = path.join(SRC_DIR, f.file);
    if (!fs.existsSync(src)) {
      console.warn(`[fonts] 跳过 ${f.family}：缺少 ${src}`);
      continue;
    }
    const buf = fs.readFileSync(src);
    const has = cmapOf(buf);
    const ok = (c: string) => has.has(c.codePointAt(0)!);
    for (const c of used) if (!ok(c)) missing.add(c);
    const r = await writeChunks(f.family, f.prefix, buf, chunked([...used, ...rest].filter(ok), Math.min(used.filter(ok).length, FIRST_MAX), CHUNK));
    css.push(...r.css);
    console.log(`[fonts] ${f.family} 全部 ${r.count} 片合计 ${(r.total / 1048576).toFixed(2)} MB`);
  }
  const otherMissing = [...missing].filter((c) => !isRare(c.codePointAt(0)!));
  if (otherMissing.length) console.log(`[fonts] 界面与标题中另有 ${otherMissing.length} 个字主字体缺字形且不在扩展区，回退系统字体：${otherMissing.join('')}`);

  // 生僻字：正文与界面中用到的扩展区字，按字频排序
  const rare = byFreq([chrome, body], isRare);
  const byPlane = new Map<number, string[]>();
  for (const c of rare) {
    const plane = c.codePointAt(0)! >> 16;
    byPlane.set(plane, [...(byPlane.get(plane) ?? []), c]);
  }
  let rareCount = 0;
  let rareChars = 0;
  let rareTotal = 0;
  const rareMissing: string[] = [];
  for (const [plane, chars] of [...byPlane].sort((a, b) => a[0] - b[0])) {
    const file = RARE.files[plane];
    const src = file && path.join(SRC_DIR, file);
    if (!src || !fs.existsSync(src)) {
      console.warn(`[fonts] ${RARE.family}：缺少第 ${plane} 平面的字体文件 ${file ?? ''}，${chars.length} 个生僻字无法补字形`);
      continue;
    }
    const buf = fs.readFileSync(src);
    const has = cmapOf(buf);
    const ok = chars.filter((c) => has.has(c.codePointAt(0)!));
    rareMissing.push(...chars.filter((c) => !has.has(c.codePointAt(0)!)));
    const chunks: string[][] = [];
    for (let i = 0; i < ok.length; i += RARE_CHUNK) chunks.push(ok.slice(i, i + RARE_CHUNK));
    const r = await writeChunks(RARE.family, RARE.prefix, buf, chunks, rareCount);
    css.push(...r.css);
    rareCount += r.count;
    rareChars += ok.length;
    rareTotal += r.total;
  }
  if (rare.length) console.log(`[fonts] ${RARE.family} 生僻字 ${rareChars} 个，${rareCount} 片合计 ${(rareTotal / 1024).toFixed(0)} KB`);
  if (rareMissing.length) console.warn(`[fonts] 字雲也没有字形的字 ${rareMissing.length} 个：${rareMissing.slice(0, 50).join('')}`);

  fs.writeFileSync(path.join(OUT_DIR, 'fonts.css'), css.join('\n') + '\n');
  fs.writeFileSync(
    path.join(OUT_DIR, 'LICENSE.txt'),
    'Dao Kai = LXGW WenKai (SIL Open Font License 1.1) https://github.com/lxgw/LxgwWenKai\n' +
      'Dao Serif = Noto Serif SC (SIL Open Font License 1.1) https://github.com/notofonts/noto-cjk\n' +
      'Dao Rare = 字雲 Jigmo (CC0 1.0) https://kamichikoichi.github.io/jigmo/ ；字形来自 GlyphWiki\n' +
      '均为裁剪子集；文楷、思源宋体按 OFL 1.1 再分发，字雲为公有领域。\n'
  );
  console.log(`[fonts] 输出目录 ${OUT_DIR}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
