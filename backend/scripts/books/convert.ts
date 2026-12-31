/**
 * 自行整理的经文 → 数据规范目录格式。
 *
 *   npm run books:convert -- [--src docs/gaps/file] [--out data] [--catalog .kanripo/src] [--only ZWDS0009,PC2337] [--no-shidian] [--plan-only]
 *
 * <src> 下每部书一个目录（<编号>_<经名>/book.json），两路：
 * 1. DZ 编号的 8 部：分卷等见 ./lib.ts 的 BOOKS；编号、部类、十二类、时代取自漢籍リポジトリ目录（npm run kanripo:fetch 下载的 KR-Catalog）。
 * 2. 识典编号的（ZWDS、ZHXDZ、PC、识典数字编号等）：与 docs/gaps/10-识典书目未收.csv「未收」对得上的才转换。
 *    本站编号记在 ./shidian-ids.tsv（ZW 藏外道书 / OT 其他，只追加不改）；分卷按 ./shidian.ts 自动分，
 *    结果列入 docs/gaps/18-识典经分卷.csv，「改为（填）」填了的照填的分；朝代取自识典书目（docs/gaps/file/道教部书目）。
 *    --only 只转换这几部（识典编号或本站编号），清单里别的书的行保留；--plan-only 只写分卷清单与编号表。
 * 原书影像不转换（暂不上站）。
 * 同时生成 docs/gaps/6-自录经待核.csv（整理稿里代替未录字的「1」、空格等，转为 [缺]）与 8-自录经小标题.csv。
 * 转换后先 npm run import -- <out> --dry-run 检查，再 npm run import -- <out> 导入。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { coarseEra, mapEntry, parseCatalog, type CatalogEntry } from '../kanripo/lib.js';
import { csvCell } from '../glyphs/csv.js';
import { readCsvRecords } from '../glyphs/recognized.js';
import { eraAdvice, eraOf, sourceOf, type ShidianBook } from '../catalog/shidian.js';
import { BOOKS, applyPageAnchors, convertBook, formatCredits, fixAuthorText, parseAuthors, type Book, type BookConfig, type Credit, type PageAnchor } from './lib.js';
import { assignIds, describeVolumes, detectPunctuation, formatIdTable, parseIdTable, parseVolumeOverride, planVolumes } from './shidian.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const args = process.argv.slice(2);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name: string) => args.includes(name);
const cwd = process.env.INIT_CWD ?? process.cwd();
const srcDir = path.resolve(cwd, value('--src') ?? path.join(REPO_ROOT, 'docs', 'gaps', 'file'));
const outDir = path.resolve(cwd, value('--out') ?? path.join(REPO_ROOT, 'data'));
const catRoot = path.resolve(cwd, value('--catalog') ?? path.join(REPO_ROOT, '.kanripo', 'src'));
const only = value('--only')?.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
const planOnly = flag('--plan-only');
const GAPS = path.join(REPO_ROOT, 'docs', 'gaps');
const GAP_CSV = path.join(GAPS, '6-自录经待核.csv');
const HEAD_CSV = path.join(GAPS, '8-自录经小标题.csv');
const LIST10 = path.join(GAPS, '10-识典书目未收.csv');
const PLAN_CSV = path.join(GAPS, '18-识典经分卷.csv');
const CATALOG = path.join(srcDir, '道教部书目', '道教部书目.json');
const OVERVIEW = path.join(srcDir, '书目总览.html');
const ID_TSV = path.join(path.dirname(fileURLToPath(import.meta.url)), 'shidian-ids.tsv');
const ANCHORS_JSON = path.join(path.dirname(fileURLToPath(import.meta.url)), 'page-anchors.json');
const PAGE_ANCHORS: Record<string, Record<string, PageAnchor[]>> = fs.existsSync(ANCHORS_JSON)
  ? JSON.parse(fs.readFileSync(ANCHORS_JSON, 'utf8'))
  : {};
// 这几部已据 Wikimedia Commons 公开扫描本重录/校改或注入逐页锚点并直接维护在 data/（含元数据、经文修订与页注），全量转换时不覆盖（显式 --only 点名才重转）：
// 全书重录：OT0089、OT0090、OT0091、OT0093、OT0094、OT0095、OT0099、OT0100、OT0106、OT0108、ZW0008、ZW0133、ZW0139、ZW0226、ZW0233、ZW0236、ZW0256、ZW0258、ZW0273；局部校卷/串珠重排/元数据更正：OT0084、OT0098、ZW0134、ZW0227、ZW0241、ZW0274；
// 逐页锚点注入（含原阙/牌记/校记注）：OT0027、OT0085、OT0086、OT0087、OT0092、OT0096、OT0097、OT0101、OT0103、OT0104、OT0105、OT0107、OT0109、OT0110、OT0112、OT0113、OT0125、ZW0009、ZW0135、ZW0224、ZW0231、ZW0232、ZW0234
const REOCR_PROTECTED = new Set([
  // OT0010 系 ZW0022、OT0020 系 OT0004、ZW0003 系 OT0148、ZW0230 系 OT0087、OT0151 系 KR5I0046（卷二《阐幽问答》）重复录文，2026-12-28 已分别并入，禁重转重建
  'OT0004', 'OT0010', 'OT0020', 'OT0151', 'ZW0003', 'ZW0230',
  'OT0007', 'OT0016', 'OT0017', 'OT0027', 'OT0030', 'OT0031', 'OT0032', 'OT0033', 'OT0082', 'OT0084', 'OT0085', 'OT0086', 'OT0087', 'OT0088', 'OT0089', 'OT0090', 'OT0091', 'OT0092', 'OT0093', 'OT0094', 'OT0095', 'OT0096',
  'OT0097', 'OT0098', 'OT0099', 'OT0100', 'OT0101', 'OT0102', 'OT0103', 'OT0104', 'OT0105', 'OT0106', 'OT0107', 'OT0108', 'OT0109', 'OT0110',
  'OT0111', 'OT0112', 'OT0113', 'OT0114', 'OT0117', 'OT0119', 'OT0121', 'OT0124', 'OT0125', 'OT0156', 'OT0157', 'OT0158', 'OT0159', 'OT0162', 'OT0163', 'OT0165', 'OT0166', 'OT0167', 'OT0177', 'OT0178', 'OT0179', 'OT0180', 'OT0181', 'OT0182', 'OT0183', 'OT0185', 'OT0188', 'OT0189', 'OT0190', 'OT0191', 'OT0192', 'ZW0001', 'ZW0002', 'ZW0005', 'ZW0008', 'ZW0009', 'ZW0015', 'ZW0016', 'ZW0017', 'ZW0022', 'ZW0023', 'ZW0026', 'ZW0028', 'ZW0030', 'ZW0032', 'ZW0033', 'ZW0035', 'ZW0036', 'ZW0037', 'ZW0038', 'ZW0039', 'ZW0040', 'ZW0041', 'ZW0042', 'ZW0043', 'ZW0044', 'ZW0045', 'ZW0046', 'ZW0048', 'ZW0049', 'ZW0050', 'ZW0051', 'ZW0052', 'ZW0053', 'ZW0054', 'ZW0055', 'ZW0056', 'ZW0057', 'ZW0058', 'ZW0059', 'ZW0060', 'ZW0061', 'ZW0062', 'ZW0063', 'ZW0064', 'ZW0065', 'ZW0067', 'ZW0068', 'ZW0069', 'ZW0071', 'ZW0072', 'ZW0073', 'ZW0074', 'ZW0076', 'ZW0098', 'ZW0116', 'ZW0117', 'ZW0122', 'ZW0123', 'ZW0127', 'ZW0128', 'ZW0129', 'ZW0131', 'ZW0132', 'ZW0133', 'ZW0134', 'ZW0135', 'ZW0137', 'ZW0139', 'ZW0142', 'ZW0146', 'ZW0152', 'ZW0154', 'ZW0155', 'ZW0156', 'ZW0160', 'ZW0162', 'ZW0166', 'ZW0167', 'ZW0168', 'ZW0169', 'ZW0171', 'ZW0173', 'ZW0175', 'ZW0179', 'ZW0180', 'ZW0181', 'ZW0190', 'ZW0191', 'ZW0194', 'ZW0198', 'ZW0199', 'ZW0203', 'ZW0204', 'ZW0205', 'ZW0207', 'ZW0208', 'ZW0209', 'ZW0210', 'ZW0211', 'ZW0212', 'ZW0213', 'ZW0215', 'ZW0224', 'ZW0225', 'ZW0226', 'ZW0227', 'ZW0228', 'ZW0229', 'ZW0231',
  'ZW0232', 'ZW0233', 'ZW0234', 'ZW0236', 'ZW0237', 'ZW0238', 'ZW0239', 'ZW0240', 'ZW0241', 'ZW0244', 'ZW0247', 'ZW0250', 'ZW0252', 'ZW0253', 'ZW0256', 'ZW0258', 'ZW0262', 'ZW0264', 'ZW0266', 'ZW0270', 'ZW0273', 'ZW0274',
]);

const { Converter } = await import('opencc-js/t2cn');
const toS = Converter({ from: 't', to: 'cn' });

const gapRows: string[][] = [];
const headRows: string[][] = [];
const done = new Set<string>();
let n = 0;

interface Meta {
  id: string;
  dz_no?: number;
  title: string;
  title_alt?: string[];
  collection: string;
  bu: string | null;
  lei: string | null;
  dynasty: string;
  punctuation: string;
  notes: string[];
}

/** 写一部经；6、8 两份清单的行一并记下 */
function writeBook(dirName: string, book: Book, cfg: BookConfig, meta: Omit<Meta, 'notes' | 'punctuation'> & { punctuation?: string; notes: (others: string[], credits: Credit[]) => string[] }) {
  const { volumes, gaps, headings, dropped, credits } = convertBook(book, cfg);
  const authorFix = fixAuthorText(book.authorText);
  const { authors, others } = parseAuthors(authorFix.text, toS);
  const edition = toS(book.edition ?? '').trim() || '不详';
  const textJson = {
    id: meta.id,
    ...(meta.dz_no !== undefined ? { dz_no: meta.dz_no } : {}),
    title: meta.title,
    ...(meta.title_alt?.length ? { title_alt: meta.title_alt } : {}),
    collection: meta.collection,
    bu: meta.bu,
    lei: meta.lei,
    authors,
    dynasty: meta.dynasty,
    script: 'simp',
    punctuation: meta.punctuation ?? 'modern',
    volumes: volumes.filter((v) => v.title).map((v) => ({ juan_no: v.juan, title: v.title })),
    source: {
      base_edition: edition + (book.editionDynasty && !edition.includes(book.editionDynasty) && book.editionDynasty !== '不详' ? `（${toS(book.editionDynasty)}）` : ''),
      digital: '项目负责人自行录入校对（据原书影像）',
      // 项目负责人定（2026-12-05）：本站录入的经文与取自漢籍リポジトリ的一样，以 CC BY-SA 4.0 提供；是否本站录入看 digital
      license: 'CC-BY-SA-4.0',
      notes: [...meta.notes(others, credits), ...(authorFix.note ? [authorFix.note] : [])].join('；'),
    },
  };
  const dir = path.join(outDir, meta.id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'text.json'), JSON.stringify(textJson, null, 2) + '\n');
  for (const v of volumes) {
    const anchors = PAGE_ANCHORS[meta.id]?.[String(v.juan)];
    const markup = anchors ? applyPageAnchors(v.markup, anchors, `${meta.id}/${v.juan}`) : v.markup;
    fs.writeFileSync(path.join(dir, `${String(v.juan).padStart(3, '0')}.txt`), markup);
  }
  const url = (j: number) => `https://dao.litcheng.com/daozang/${meta.id.toLowerCase()}/${j}`;
  for (const g of gaps) gapRows.push([meta.id, meta.title, g.juan === 0 ? '卷首' : String(g.juan), url(g.juan), `${dirName}/book.json`, g.page, g.kind, g.context, '']);
  for (const h of headings) headRows.push([meta.id, meta.title, h.juan === 0 ? '卷首' : String(h.juan), url(h.juan), h.text, h.next, h.taken ? '作小标题' : '不作', h.why]);
  done.add(meta.id);
  n++;
  console.log(`[books] ${meta.id} ${meta.title}：${volumes.length} 卷${gaps.length ? `，待核 ${gaps.length} 处` : ''}${dropped.length ? `，删去非经文行 ${dropped.length} 行` : ''}`);
}

/* ---------- 1. DZ 编号的 8 部（BOOKS） ---------- */
if (!only && !planOnly) {
  const catDir = fs.existsSync(path.join(catRoot, 'KR-Catalog', 'KR')) ? path.join(catRoot, 'KR-Catalog', 'KR') : catRoot;
  const entries: CatalogEntry[] = [];
  for (const sub of 'abcdefghij') {
    const f = path.join(catDir, `KR5${sub}.txt`);
    if (fs.existsSync(f)) entries.push(...parseCatalog(fs.readFileSync(f, 'utf8'), sub));
  }
  if (!entries.length) {
    console.error(`在 ${catDir} 中找不到 KR5a.txt 等目录文件；请先运行 npm run kanripo:fetch，或用 --catalog 指定`);
    process.exit(2);
  }
  // 编号与漢籍リポジトリ转换相同：按目录顺序分配
  const usedIds = new Set<string>();
  const metaByKr = new Map(entries.map((e) => [e.kr, mapEntry(e, usedIds)]));
  for (const [dirName, cfg] of Object.entries(BOOKS)) {
    const bookPath = path.join(srcDir, dirName, 'book.json');
    if (!fs.existsSync(bookPath)) {
      console.warn(`[books] 跳过：找不到 ${path.relative(cwd, bookPath)}`);
      continue;
    }
    const book = JSON.parse(fs.readFileSync(bookPath, 'utf8')) as Book;
    const meta = metaByKr.get(cfg.kr!);
    if (!meta) throw new Error(`${dirName}：目录中没有 ${cfg.kr}`);
    const catTitle = toS(meta.title);
    const title = book.title.trim();
    const { authors } = parseAuthors(book.authorText ?? '', toS);
    writeBook(dirName, book, cfg, {
      id: meta.id,
      dz_no: meta.dz_no,
      title,
      ...(catTitle !== title ? { title_alt: [catTitle] } : {}),
      collection: meta.collection,
      bu: meta.bu,
      lei: meta.lei,
      // 目录没写时代的，按整理稿第一位撰者的朝代粗分
      dynasty: meta.dynasty !== '不详' ? meta.dynasty : coarseEra(authors[0]?.dynasty ?? book.authorText?.match(/\[([^\]]+)\]/)?.[1] ?? ''),
      notes: (others) => [
        `本站编号据漢籍リポジトリ目录 ${cfg.kr}（${meta.title}）`,
        ...meta.notes.filter((x) => x.startsWith('中华道藏')),
        ...(others.length ? [`另有 ${others.join('、')}`] : []),
        '项目负责人据原书影像录入、加新式标点并校对；[页:N] 为整理时原书影像的页序',
        '本站修改：删去各卷卷首题（卷名见卷目）；整理稿中代替未录字的符号改为 [缺]（见 docs/gaps/6-自录经待核.csv）；删去录入残留的「/」',
        ...(cfg.fixes?.length ? [`据原书影像改正录入误字 ${cfg.fixes.length} 处：${cfg.fixes.map((f) => `${f.from}→${f.to}`).join('、')}`] : []),
      ],
    });
  }
}

/* ---------- 2. 识典编号的书 ---------- */
const planRows: string[][] = [];
if (!flag('--no-shidian') && fs.existsSync(LIST10)) {
  const catalog = new Map<string, ShidianBook>(
    fs.existsSync(CATALOG) ? (JSON.parse(fs.readFileSync(CATALOG, 'utf8')).books as ShidianBook[]).map((b) => [b.bookId, b]) : [],
  );
  // 10 号清单的行：识典编号 → 那一行的所有编号与出处；默认只收「未收」，--only 显式点名时可收已人工核实的「相近」或同名异本
  const l10 = readCsvRecords(LIST10);
  const col = (name: string) => l10.head.indexOf(name);
  const rowOf = new Map<string, { codes: string[]; src: string; name: string }>();
  const anyRowOf = new Map<string, { codes: string[]; src: string; name: string }>();
  for (const r of l10.rows) {
    const codes = r[col('识典编号')].split(/[、,，]/).map((s) => s.trim()).filter(Boolean);
    const info = { codes, src: r[col('出处（据编号推断）')], name: r[col('经名（识典）')] };
    for (const c of codes) {
      anyRowOf.set(c, info);
      if (r[col('判断')] === '未收') rowOf.set(c, info);
    }
  }
  // 原有的分卷清单：「改为（填）」
  const oldPlan = readCsvRecords(PLAN_CSV);
  const fills = new Map<string, string>();
  for (const r of oldPlan.rows) {
    const v = r[oldPlan.head.indexOf('改为（填）')]?.trim();
    if (v) for (const c of (r[oldPlan.head.indexOf('识典编号')] ?? '').split('、')) if (c) fills.set(c, v);
  }

  // 书目总览.html 里每部书的校对等级（精校、粗校、AI 整理；没有标的是未知）
  const level = new Map<string, string>();
  if (fs.existsSync(OVERVIEW))
    for (const card of fs.readFileSync(OVERVIEW, 'utf8').split('<a class="card"').slice(1)) {
      const dir = decodeURIComponent(card.match(/href="([^"]+)\/index\.html"/)?.[1] ?? '');
      const tag = card.match(/<span class="tag"[^>]*>([^<]+)</)?.[1].trim();
      if (dir) level.set(dir, tag ?? '未知');
    }

  // 已有本站编号的照编号表转换（导入后它在 10 号清单里的行就没了）；新书要在 10 号清单里是「未收」，或由 --only 显式指定
  const known = fs.existsSync(ID_TSV) ? parseIdTable(fs.readFileSync(ID_TSV, 'utf8')) : [];
  const knownCodes = new Set(known.map((e) => e.code));
  const onlySet = new Set(only ?? []);
  const dirs = fs
    .readdirSync(srcDir)
    .filter((d) => !(d in BOOKS) && fs.existsSync(path.join(srcDir, d, 'book.json')))
    .map((d) => ({ dir: d, code: d.split('_')[0] }))
    .filter((d) => knownCodes.has(d.code) || rowOf.has(d.code) || onlySet.has(d.code));
  const reservedIds = fs.existsSync(outDir) ? fs.readdirSync(outDir).filter((d) => /^(ZW|OT)\d{4}$/.test(d)) : [];
  const ids = assignIds(
    known,
    dirs.map((d) => {
      const row = rowOf.get(d.code) ?? anyRowOf.get(d.code);
      const cat = catalog.get(d.code);
      const fallbackTitle = d.dir.split('_').slice(1).join('_');
      return {
        code: d.code,
        codes: row?.codes ?? [d.code],
        name: row?.name || cat?.displayName || cat?.bookName || fallbackTitle,
        title: fallbackTitle,
      };
    }),
    reservedIds,
  );
  fs.writeFileSync(ID_TSV, formatIdTable(ids));
  const idOf = new Map(ids.map((e) => [e.code, e.id]));

  for (const { dir, code } of dirs.sort((a, b) => idOf.get(a.code)!.localeCompare(idOf.get(b.code)!))) {
    const id = idOf.get(code)!;
    const book = JSON.parse(fs.readFileSync(path.join(srcDir, dir, 'book.json'), 'utf8')) as Book;
    const entry = ids.find((e) => e.code === code)!;
    const row = { codes: entry.codes, name: entry.name };
    const auto = planVolumes(book, toS);
    const fill = fills.get(code);
    const volumes = fill ? parseVolumeOverride(fill, book, toS) : auto.volumes;
    const chars = book.chapters.reduce((s, c) => s + c.blocks.reduce((t, b) => t + b.text.length, 0), 0);
    const title = toS(book.title.trim());
    planRows.push([id, title, row.codes.join('、'), dir, level.get(dir) ?? '', `https://dao.litcheng.com/daozang/${id.toLowerCase()}/${volumes[0].juan}`, String(book.chapters.length), String(chars),
      auto.basis, String(auto.volumes.length), describeVolumes(auto.volumes), auto.flags.join('；'), fill ?? '']);
    if (planOnly || (only && !only.includes(code) && !only.includes(id)) || (!only && REOCR_PROTECTED.has(id))) continue;

    const cat = catalog.get(code) ?? row.codes.map((c) => catalog.get(c)).find(Boolean);
    const collection = id.startsWith('ZW') ? '藏外道书' : '其他';
    const advice = cat ? eraAdvice([cat], collection) : undefined;
    const authorFix = fixAuthorText(book.authorText);
    const { authors } = parseAuthors(authorFix.text, toS);
    const dynasty = (!authorFix.note && advice?.hint) || eraOf(authors[0]?.dynasty ?? '') || coarseEra(book.authorText?.match(/\[([^\]]+)\]/)?.[1] ?? '') || '不详';
    const alt = [...new Set([cat?.displayName, cat && toS(cat.bookName), toS(row.name)].filter((x): x is string => !!x && x !== title))];
    const sources = [...new Set(row.codes.map((c) => sourceOf({ bookId: c, bookName: row.name })))];
    writeBook(dir, book, { volumes, mode: 'shidian', toS }, {
      id,
      title,
      ...(alt.length ? { title_alt: alt } : {}),
      collection,
      bu: null,
      lei: null,
      dynasty,
      punctuation: detectPunctuation(book),
      notes: (others, credits) => [
        `识典编号 ${row.codes.join('、')}（出处据编号推断：${sources.join('、')}）`,
        ...(advice?.note && !authorFix.note ? [`时代：${advice.note}`] : []),
        ...(others.length ? [`另有 ${others.join('、')}`] : []),
        '项目负责人据原书影像录入、加标点并校对；[页:N] 为整理时原书影像的页序',
        ...(credits.length ? [`校录责任人（整理稿各节末所署，转换时移出正文）：${formatCredits(credits)}`] : []),
        '本站修改：自动分卷（见 docs/gaps/18-识典经分卷.csv），删去各卷卷首题；整理稿中代替未录字的「1」、句中空格与乱码改为 [缺]（见 docs/gaps/6-自录经待核.csv），名号列表间的空格改为全角空格；删去整理稿中混入的「校订质量问题反馈」行',
      ],
    });
  }

  const head = ['本站编号', '经名', '识典编号', '整理稿目录', '校对等级', '网址', '章数', '字数', '自动分卷依据', '自动分卷卷数', '自动分卷（卷序:卷名=章节序号）', '要看', '改为（填）'];
  fs.writeFileSync(PLAN_CSV, '﻿' + [head, ...planRows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n', 'utf8');
  console.log(`[books] 识典编号的书 ${planRows.length} 部，要看分卷的 ${planRows.filter((r) => r[11]).length} 部 → ${path.relative(cwd, PLAN_CSV)}；编号表 → ${path.relative(cwd, ID_TSV)}`);
}

if (planOnly) process.exit(0);

/** 只转换了部分书时，清单里其余书的行保留 */
function merge(file: string, head: string[], rows: string[][]) {
  const old = only ? readCsvRecords(file).rows.filter((r) => !done.has(r[0])) : [];
  const all = [...old, ...rows].sort((a, b) => (a[0] === b[0] ? 0 : a[0] < b[0] ? -1 : 1));
  fs.writeFileSync(file, '﻿' + [head, ...all].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n', 'utf8');
  return all;
}
const gapAll = merge(GAP_CSV, ['本站编号', '经名', '卷', '网址', '整理稿', '影像页序', '问题', '上下文', '改为（填）'], gapRows);
const headAll = merge(HEAD_CSV, ['本站编号', '经名', '卷', '网址', '短句', '下文开头', '处理', '不作的原因'], headRows);
console.log(`[books] 小标题候选 ${headAll.length} 个（作小标题 ${headAll.filter((r) => r[6] === '作小标题').length}）→ ${path.relative(cwd, HEAD_CSV)}`);
console.log(`[books] 完成：${n} 部 → ${path.relative(cwd, outDir)}；待核共 ${gapAll.length} 处 → ${path.relative(cwd, GAP_CSV)}`);
console.log(`[books] 下一步：npm run import -- ${path.relative(cwd, outDir) || '.'} --dry-run`);
