/**
 * 从中文维基文库（zh.wikisource.org）拉取精选清末民国流行经文并转换为 DATA_SPEC 目录格式。
 *
 *   npm run wikisource:fetch                          # 全部转换输出到 data/
 *   npm run wikisource:fetch -- --only ZW0250,OT0114  # 只转换指定编号
 *   npm run wikisource:fetch -- --delay 200           # 请求间隔（毫秒，默认 250）
 *
 * 转换后运行：
 *   npm run import -- data --only ZW0250,... --dry-run
 *   npm run import -- data --only ZW0250,...
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WS_BOOKS, type WsBookSpec } from './books.js';
import { applyFixes, mergeWrappedLines } from './fixes.js';
import { detectPunct, detectScript, fetchWsPage, htmlToSpecLines, sleep } from './lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const args = process.argv.slice(2);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const cwd = process.env.INIT_CWD ?? process.cwd();
const outRoot = path.resolve(cwd, value('--out') ?? path.join(REPO_ROOT, 'data'));
const only = value('--only')?.split(/[,，]/).map((s) => s.trim().toUpperCase()).filter(Boolean);
const delayMs = Number(value('--delay') ?? 250);

const TSV_PATH = path.join(__dirname, 'wikisource-ids.tsv');
const [{ Converter: CN2T }, { Converter: T2CN }] = await Promise.all([
  import('opencc-js/cn2t'),
  import('opencc-js/t2cn'),
]);
const toTRaw = CN2T({ from: 'cn', to: 't' });
const toS = T2CN({ from: 't', to: 'cn' });
/** 简体 → 繁体（卷名里的「卷」保持为「卷」） */
const toT = (s: string) => {
  const out = toTRaw(s);
  const src = [...s];
  const dst = [...out];
  return src.length === dst.length ? dst.map((ch, i) => (src[i] === '卷' ? '卷' : ch)).join('') : out;
};
/** 仅转换正文内容，保持标记关键词（[题:/[题2:/[注:/[偈:/[缺]）不变 */
const convertMarkup = (markup: string, fn: (s: string) => string) =>
  markup.replace(/(\[(?:题2?|注|偈|页):|\[缺\]|\])|([^[\]]+)/g, (_m, tag, text) => (tag ? tag : fn(text)));

/** 若某单页被拆成多卷（如修真辨难上下卷），按一级标题切片 */
function sliceLines(lines: string[], slice?: { startHeading?: string; stopBeforeHeading?: string }): string[] {
  if (!slice) return lines;
  let start = 0;
  let end = lines.length;
  if (slice.startHeading) {
    const i = lines.findIndex((l) => l === `[题:${slice.startHeading}]`);
    if (i < 0) throw new Error(`找不到切片起始标题：[题:${slice.startHeading}]`);
    start = i + 1; // 去掉已作为卷名的顶层标题
  }
  if (slice.stopBeforeHeading) {
    const j = lines.findIndex((l, idx) => idx >= start && l === `[题:${slice.stopBeforeHeading}]`);
    if (j >= 0) end = j;
  }
  // 切完后若全卷内部只剩 [题2:]，统一提升一级为 [题:]
  const sliced = lines.slice(start, end);
  const hasH1 = sliced.some((l) => l.startsWith('[题:'));
  return hasH1 ? sliced : sliced.map((l) => (l.startsWith('[题2:') ? `[题:${l.slice(4)}` : l));
}

async function processBook(book: WsBookSpec) {
  // 同一本书内复用已抓取的页面（如修真辨难上下卷共用同一页）
  const pageCache = new Map<string, { title: string; revid: number; html: string }>();
  const getPage = async (p: string) => {
    const hit = pageCache.get(p);
    if (hit) return hit;
    const res = await fetchWsPage(p);
    pageCache.set(p, res);
    if (delayMs > 0) await sleep(delayMs);
    return res;
  };

  const volOutputs: { juan: number; title: string; text: string; chars: number }[] = [];
  let revSummary = '';

  for (const vol of book.volumes) {
    const allLines: string[] = [];
    for (const p of vol.pages) {
      const res = await getPage(p.page);
      if (!revSummary) revSummary = `rev.${res.revid}`;
      const lines = htmlToSpecLines(res.html, {
        dropTitles: [book.title, toT(book.title), vol.title, toT(vol.title), p.page.split('/').pop() ?? ''],
        ...book.convertOpts,
      });
      const sliced0 = sliceLines(lines, vol.slice);
      const sliced = vol.transformLines ? vol.transformLines(sliced0) : sliced0;
      if (!sliced.length) {
        console.warn(`  ! 警告：${book.id} 卷${vol.juan} 页面「${p.page}」解析后为空`);
        continue;
      }
      if (p.subTitle) {
        const firstH = sliced[0];
        if (firstH !== `[题:${p.subTitle}]`) allLines.push(`[题:${p.subTitle}]`);
      } else if (vol.pages.length > 1) {
        // 多回合并为一卷时，若页面首行不是标题，尝试从页面子名补标题
        if (!/^\[题2?:/.test(sliced[0])) {
          const seg = p.page.split('/').pop() ?? '';
          if (/^\d+$/.test(seg)) allLines.push(`[题:第${Number(seg)}回]`);
        }
      }
      allLines.push(...sliced);
    }
    let text = allLines.join('\n') + '\n';
    if (book.normalizeScript === 'trad') text = convertMarkup(text, toT);
    else if (book.normalizeScript === 'simp') text = convertMarkup(text, toS);
    const chars = text.replace(/\[(?:题2?|注|偈):|\[缺\]|\]|\s/g, '').length;
    if (chars === 0) throw new Error(`${book.id} 卷 ${vol.juan}（${vol.title}）正文为空`);
    volOutputs.push({ juan: vol.juan, title: vol.title, text, chars });
  }

  const script = book.normalizeScript ?? detectScript(volOutputs.map((v) => v.text).join('\n'));
  // 校改一简对多繁的误转与错字（fixes.ts），并按需合并底本硬折行
  const missCount = new Map<string, number>();
  let fixed = false;
  for (const v of volOutputs) {
    const merged = book.mergeWrapped ? mergeWrappedLines(v.text, book.mergeWrapped) : v.text;
    const r = applyFixes(book.id, merged, script);
    r.missed.forEach((m) => missCount.set(m, (missCount.get(m) ?? 0) + 1));
    if (r.text !== v.text) fixed = true;
    v.text = r.text;
    v.chars = r.text.replace(/\[(?:题2?|注|偈):|\[缺\]|\]|\s/g, '').length;
  }
  // 逐部规则只要在某一卷命中即可
  for (const [m, n] of missCount) if (n === volOutputs.length) console.warn(`  ! 警告：${book.id} 校改规则没有命中：${m}`);
  const combined = volOutputs.map((v) => v.text).join('\n');
  const punctuation = detectPunct(combined);
  const wsUrl = `https://zh.wikisource.org/wiki/${encodeURIComponent(book.wsMainPage)}`;
  const today = new Date().toISOString().slice(0, 10);

  const notesParts = [
    ...(book.notes ? [book.notes] : []),
    `维基文库版本参考 ${revSummary}（${today} 拉取）；本站修改：据 MediaWiki 渲染结构转为本站正文标记，保留原小字夹注与章节标题，删去维基页眉、版权框与编辑链接` +
      (fixed ? `；改正繁简误转（如引语前的「雲」作「云」、自称的「餘」作「余」）与个别错字${book.mergeWrapped ? '，合并底本硬折行' : ''}` : ''),
  ];

  const titleForMeta = script === 'trad' ? toT(book.title) : book.title;
  const textJson = {
    $schema: '../../docs/text.schema.json',
    id: book.id,
    title: titleForMeta,
    ...(book.title_alt?.length ? { title_alt: book.title_alt } : {}),
    collection: book.collection,
    bu: null,
    lei: null,
    authors: book.authors,
    dynasty: book.dynasty,
    script,
    punctuation,
    ...(book.summary ? { summary: book.summary } : {}),
    volumes: volOutputs.map((v) => ({ juan_no: v.juan, title: script === 'trad' ? toT(v.title) : v.title })),
    source: {
      base_edition: book.base_edition,
      digital: `中文维基文库（Wikisource）：${wsUrl}`,
      license: 'CC-BY-SA-4.0',
      notes: notesParts.join('；'),
    },
  };

  const dir = path.join(outRoot, book.id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'text.json'), JSON.stringify(textJson, null, 2) + '\n', 'utf8');
  for (const v of volOutputs) {
    fs.writeFileSync(path.join(dir, `${String(v.juan).padStart(3, '0')}.txt`), v.text, 'utf8');
  }
  const totalChars = volOutputs.reduce((a, v) => a + v.chars, 0);
  console.log(
    `[wikisource] ✔ ${book.id} 《${book.title}》：${volOutputs.length} 卷，${totalChars.toLocaleString()} 字（${script} / ${punctuation}）`
  );
}

// 写固定编号登记表（只追加对照，进 git）
const tsvLines = [
  ['本站编号', '丛书', '经名', '维基文库主页'].join('\t'),
  ...WS_BOOKS.map((b) => [b.id, b.collection, b.title, b.wsMainPage].join('\t')),
];
fs.writeFileSync(TSV_PATH, tsvLines.join('\n') + '\n', 'utf8');

const targets = only?.length ? WS_BOOKS.filter((b) => only.includes(b.id)) : WS_BOOKS;
if (!targets.length) {
  console.error('未匹配到任何书目编号');
  process.exit(2);
}

console.log(`[wikisource] 开始拉取转换 ${targets.length} 部经典 → ${outRoot}`);
for (const b of targets) {
  await processBook(b);
}
console.log(`[wikisource] 全部完成！下一步请运行：npm run import -- data --only ${targets.map((b) => b.id).join(',')} --dry-run`);
