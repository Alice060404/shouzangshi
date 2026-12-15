/**
 * 组字式 → SVG 字图批量生成流水线（BabelStone IDS 反查 + GlyphWiki / Kage Engine）
 *
 * 用法：
 *   npm run glyphs -- [--fetch] [--csv docs/gaps/3-组字式.csv] [--out glyphs]
 *                     [--cache .glyph-cache] [--report docs/gaps/3-组字式-unicode反查.csv]
 *                     [--skip-unicode] [--recognize docs/gaps/3-组字式-减笔认字.csv]
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildCharIdsMap,
  composeIdsToKage,
  createMinchoKage,
  hasSubtractOp,
  loadBabelStoneIds,
  loadGlyphWikiDump,
  lookupUnicodeCandidates,
  parseIds,
  renderKageToSvg,
  rewriteSubtract,
  type Box,
  type UnicodeCandidate,
} from './lib.js';
import { GLYPH_ASSETS, GLYPH_SRC, publishGlyphs } from './publish.js';
import { csvCell, parseCsvLine } from './csv.js';
import {
  loadRecognized,
  loadUnicodeAdopted,
  readCsvRecords,
  RECOGNIZE_CHAR_COL,
  RECOGNIZE_NOTE_COL,
  UNICODE_ADOPT_COL,
  UNICODE_NOTE_COL,
} from './recognized.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

const BABELSTONE_URL = 'https://www.babelstone.co.uk/CJK/IDS.TXT';
const GLYPHWIKI_DUMP_URL = 'https://glyphwiki.org/dump.tar.gz';

interface CsvRow {
  ids: string;
  count: number;
  texts: number;
  firstSeen: string;
  firstUrl: string;
  context: string;
  glyphCol: string;
}

type ItemStatus = 'override' | 'composed' | 'subtract-rewritten' | 'manual-subtract' | 'skipped-unicode' | 'error';

interface ProcessedItem {
  row: CsvRow;
  glyphId: string | null;
  status: ItemStatus;
  kageData: string | null;
  svg: string | null;
  candidates: UnicodeCandidate[];
  note: string;
  /** 含 ㇯ 的条目：改写后的组字式（无法改写为 null） */
  rewritten?: string | null;
  /** 改写是否在被减字的直接结构里找到要减的部件（否则需核对） */
  rewriteCertain?: boolean;
  /** 改写后的组字式命中的 Unicode 字 */
  rewrittenCandidates?: UnicodeCandidate[];
}

// ── CLI Args ──────────────────────────────────────────────────────────────────

function parseArgs(argv: string[]) {
  const opts = {
    csv: path.join(REPO_ROOT, 'docs', 'gaps', '3-组字式.csv'),
    out: path.join(REPO_ROOT, 'glyphs'),
    cache: path.join(REPO_ROOT, '.glyph-cache'),
    report: path.join(REPO_ROOT, 'docs', 'gaps', '3-组字式-unicode反查.csv'),
    recognize: path.join(REPO_ROOT, 'docs', 'gaps', '3-组字式-减笔认字.csv'),
    fetch: false,
    skipUnicode: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--fetch') opts.fetch = true;
    else if (a === '--skip-unicode') opts.skipUnicode = true;
    else if (a === '--csv' && argv[i + 1]) opts.csv = path.resolve(argv[++i]);
    else if (a === '--out' && argv[i + 1]) opts.out = path.resolve(argv[++i]);
    else if (a === '--cache' && argv[i + 1]) opts.cache = path.resolve(argv[++i]);
    else if (a === '--report' && argv[i + 1]) opts.report = path.resolve(argv[++i]);
    else if (a === '--recognize' && argv[i + 1]) opts.recognize = path.resolve(argv[++i]);
  }
  return opts;
}

function readIdsCsv(csvPath: string): CsvRow[] {
  const raw = fs.readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const rows: CsvRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (!cols[0]) continue;
    rows.push({
      ids: cols[0].trim(),
      count: Number(cols[1] ?? 0),
      texts: Number(cols[2] ?? 0),
      firstSeen: cols[3] ?? '',
      firstUrl: cols[4] ?? '',
      context: cols[5] ?? '',
      glyphCol: cols[6] ?? '',
    });
  }
  return rows;
}

// ── Dataset Cache / Fetch ─────────────────────────────────────────────────────

function ensureDatasets(cacheDir: string, allowFetch: boolean): { idsTxt: string; gwDump: string } {
  fs.mkdirSync(cacheDir, { recursive: true });
  const idsTxt = path.join(cacheDir, 'IDS.TXT');
  const gwDump = path.join(cacheDir, 'dump_newest_only.txt');
  const gwTar = path.join(cacheDir, 'dump.tar.gz');

  const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';

  if (!fs.existsSync(idsTxt)) {
    if (!allowFetch) {
      throw new Error(`找不到 ${idsTxt}，请加上 --fetch 参数自动下载 BabelStone IDS.TXT`);
    }
    console.log(`正在下载 BabelStone IDS.TXT → ${idsTxt}`);
    execFileSync(curlBin, ['-fL', BABELSTONE_URL, '-o', idsTxt], { stdio: 'inherit' });
  }

  if (!fs.existsSync(gwDump)) {
    if (!allowFetch) {
      throw new Error(`找不到 ${gwDump}，请加上 --fetch 参数自动下载 GlyphWiki dump`);
    }
    console.log(`正在下载 GlyphWiki dump.tar.gz → ${gwTar}`);
    execFileSync(curlBin, ['-fL', GLYPHWIKI_DUMP_URL, '-o', gwTar], { stdio: 'inherit' });
    console.log('正在解压 dump_newest_only.txt ...');
    execFileSync('tar', ['-xzf', gwTar, '-C', cacheDir, 'dump_newest_only.txt'], { stdio: 'inherit' });
  }

  return { idsTxt, gwDump };
}

// ── Index & Overrides ─────────────────────────────────────────────────────────

function loadGlyphIndex(indexPath: string): Record<string, string> {
  if (!fs.existsSync(indexPath)) return {};
  return JSON.parse(fs.readFileSync(indexPath, 'utf8')) as Record<string, string>;
}

function loadOverrides(overridesPath: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!fs.existsSync(overridesPath)) return map;
  const lines = fs.readFileSync(overridesPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const tab = trimmed.indexOf('\t');
    if (tab < 0) continue;
    const ids = trimmed.slice(0, tab).trim();
    const kageData = trimmed.slice(tab + 1).trim();
    if (ids && kageData) map.set(ids, kageData);
  }
  return map;
}

function ensureOverridesTemplate(overridesPath: string, subtractRows: CsvRow[]): void {
  if (fs.existsSync(overridesPath)) return;
  const header = [
    '# 自定义 KAGE 字形覆盖表（TSV 格式：组字式<TAB>KAGE数据）',
    '#',
    '# 用途：',
    '#   1. 补齐含减笔符 ㇯、无法自动改写的字，或改正自动减错的字（见 docs/gaps/3-组字式-减笔认字.csv）',
    '#   2. 微调自动拼合后比例不够理想的字',
    '#',
    '# 编辑工具推荐：Kage Editor（https://kurgm.github.io/kage-editor/）',
    '# 在 Kage Editor 中调好字形后，复制 KAGE 文本粘贴到对应行末尾，去掉行首 # 即可生效。',
    '# 修改后重新运行 npm run glyphs 即可按同一明朝体风格重新导出 SVG。',
    '#',
    '# ── 以下为清单中含减笔符 ㇯ 的条目（按频次降序） ──',
    ...subtractRows.map((r) => `# ${r.ids}\t# ${r.count}次 · ${r.firstSeen} · ${r.firstUrl}`),
    '',
  ].join('\n');
  fs.writeFileSync(overridesPath, header, 'utf8');
}

// ── 减笔认字清单 ──────────────────────────────────────────────────────────────

const RECOGNIZE_HEADER = [
  '组字式',
  '出现次数',
  '涉及经数',
  '处理',
  '自动改写',
  '改写后对应 Unicode',
  '字图文件',
  '首见',
  '首见网址',
  '上下文',
  '认定字（填）',
  '备注（填）',
];

function writeRecognizeCsv(csvPath: string, items: ProcessedItem[]): void {
  // 重跑时保留人工填写的两列。已填认定字、换回正文后不再出现在组字式清单里的行，原样留在表末：
  // 转换程序靠它替换，删掉的话下次转换又会变回组字式。
  const kept = new Map<string, [string, string]>();
  const keptRows = new Map<string, string[]>();
  const old = readCsvRecords(csvPath);
  const iChar = old.head.indexOf(RECOGNIZE_CHAR_COL);
  const iNote = old.head.indexOf(RECOGNIZE_NOTE_COL);
  for (const cols of old.rows) {
    const v: [string, string] = [cols[iChar] ?? '', cols[iNote] ?? ''];
    if (cols[0] && (v[0] || v[1])) {
      kept.set(cols[0], v);
      keptRows.set(cols[0], cols);
    }
  }
  const current = new Set(items.map((it) => it.row.ids));
  const recognized = loadRecognized(csvPath);

  const statusText = (it: ProcessedItem): string => {
    if (it.status === 'override') return '人工覆盖';
    if (it.status === 'subtract-rewritten') return it.rewriteCertain ? '已改写出图' : '已改写出图·需核对减笔位置';
    return it.rewritten ? '改写后缺部件·待手修' : '无法改写·待手修';
  };

  const rows = [...items].sort((a, b) => b.row.count - a.row.count || a.row.ids.localeCompare(b.row.ids));
  const out = ['\uFEFF' + RECOGNIZE_HEADER.join(',')];
  for (const it of rows) {
    const [ch, note] = kept.get(it.row.ids) ?? ['', ''];
    out.push(
      [
        it.row.ids,
        it.row.count,
        it.row.texts,
        recognized.has(it.row.ids) ? '已认定·待重新转换导入' : statusText(it),
        it.rewritten ?? '',
        (it.rewrittenCandidates ?? []).map((c) => `${c.char} ${c.codepoint}`).join(' / '),
        it.glyphId && it.svg ? `glyphs/${it.glyphId}.svg` : '',
        it.row.firstSeen,
        it.row.firstUrl,
        it.row.context,
        ch,
        note,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  for (const [ids, cols] of keptRows) {
    if (current.has(ids) || !recognized.has(ids)) continue;
    const row = RECOGNIZE_HEADER.map((_, i) => cols[i] ?? '');
    row[3] = '已换回正文'; // 处理
    row[1] = '0'; // 出现次数：正文里已没有这个组字式
    out.push(row.map(csvCell).join(','));
  }
  fs.mkdirSync(path.dirname(csvPath), { recursive: true });
  fs.writeFileSync(csvPath, out.join('\r\n') + '\r\n', 'utf8');
}

const UNICODE_HEADER = [
  '组字式',
  '匹配类型',
  '候选字',
  '码位',
  '来源区域',
  '标准IDS',
  '出现次数',
  '涉及经数',
  '首见',
  '首见网址',
  '上下文',
  '处理',
  UNICODE_ADOPT_COL,
  UNICODE_NOTE_COL,
];

/**
 * Unicode 反查清单：重跑时保留「采纳」「备注」两列。已采纳、换回正文后不再出现在组字式清单里的行，原样留在表末：
 * 转换程序靠它替换，删掉的话下次转换又会变回组字式。
 */
function writeUnicodeCsv(csvPath: string, rows: string[][]): number {
  const old = readCsvRecords(csvPath);
  const iAdopt = old.head.indexOf(UNICODE_ADOPT_COL);
  const iNote = old.head.indexOf(UNICODE_NOTE_COL);
  const kept = new Map<string, [string, string, string[]]>();
  for (const cols of old.rows) {
    const v: [string, string] = [iAdopt >= 0 ? (cols[iAdopt] ?? '') : '', iNote >= 0 ? (cols[iNote] ?? '') : ''];
    if (cols[0] && (v[0] || v[1])) kept.set(cols[0], [...v, cols]);
  }
  const adopted = loadUnicodeAdopted(csvPath);
  const current = new Set(rows.map((r) => r[0]));
  const out = ['\uFEFF' + UNICODE_HEADER.join(',')];
  for (const r of rows) {
    const [adopt, note] = kept.get(r[0]) ?? ['', ''];
    const status = adopted.has(r[0]) ? '已采纳·待重新转换导入' : '待核对';
    out.push([...r, status, adopt, note].map(csvCell).join(','));
  }
  for (const [ids, [, , cols]] of kept) {
    if (current.has(ids) || !adopted.has(ids)) continue;
    const row = UNICODE_HEADER.map((_, i) => cols[i] ?? '');
    row[6] = '0'; // 出现次数：正文里已没有这个组字式
    row[11] = '已换回正文'; // 处理
    out.push(row.map(csvCell).join(','));
  }
  fs.mkdirSync(path.dirname(csvPath), { recursive: true });
  fs.writeFileSync(csvPath, out.join('\r\n') + '\r\n', 'utf8');
  return out.length - 1;
}

// ── HTML Preview Generator ────────────────────────────────────────────────────

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildPreviewHtml(items: ProcessedItem[]): string {
  const total = items.length;
  const totalOcc = items.reduce((s, x) => s + x.row.count, 0);
  const generated = items.filter((x) => x.svg !== null);
  const generatedOcc = generated.reduce((s, x) => s + x.row.count, 0);
  const withUnicode = items.filter((x) => x.candidates.length > 0);
  const manualSub = items.filter((x) => x.status === 'manual-subtract');
  const rewritten = items.filter((x) => x.status === 'subtract-rewritten');
  const overrides = items.filter((x) => x.status === 'override');
  const errors = items.filter((x) => x.status === 'error');

  const cards = items
    .map((it) => {
      const hasUni = it.candidates.length > 0;
      const tags: string[] = [it.status];
      if (hasUni) tags.push('has-unicode');

      const badgeLabel: Record<ItemStatus, string> = {
        override: '人工覆盖',
        composed: '自动拼合',
        'subtract-rewritten': '㇯已改写',
        'manual-subtract': '含㇯待手修',
        'skipped-unicode': '已跳过(Unicode)',
        error: '缺少部件',
      };

      const uniHtml = hasUni
        ? `<div class="uni">Unicode候选：${it.candidates
            .slice(0, 3)
            .map(
              (c) =>
                `<span class="uni-char" title="${escHtml(c.codepoint)} (${escHtml(c.sources)}) ${escHtml(c.ids)}">${escHtml(c.char)}</span><small>${escHtml(c.codepoint)}</small>`,
            )
            .join(' ')}</div>`
        : '';

      const rwCands = it.rewrittenCandidates ?? [];
      const rewriteHtml =
        it.rewritten !== undefined
          ? `<div class="rw">${
              it.rewritten
                ? `改写为 <b>${escHtml(it.rewritten)}</b>${it.rewriteCertain ? '' : ' <em>需核对减笔位置</em>'}${
                    rwCands.length ? ` · 即 ${rwCands.map((c) => `<span class="uni-char">${escHtml(c.char)}</span>`).join(' ')}` : ''
                  }`
                : '无法自动改写'
            }</div>`
          : '';

      const glyphBox = it.svg
        ? `<div class="glyph-row">
            <div class="svg-big">${it.svg}</div>
            <div class="inline-sample">道藏<span class="svg-inline">${it.svg}</span>真經</div>
          </div>`
        : `<div class="glyph-row empty"><span>${escHtml(it.note || '暂无字图')}</span></div>`;

      const kageBtn = it.kageData
        ? `<button class="copy-btn" data-copy="${escHtml(it.kageData)}">复制 KAGE</button>`
        : '';

      return `<article class="card status-${it.status}" data-tags="${tags.join(' ')}" data-search="${escHtml(`${it.row.ids} ${it.glyphId ?? ''} ${it.row.firstSeen} ${it.candidates.map((c) => c.char + c.codepoint).join(' ')}`)}">
        <div class="card-head">
          <span class="ids">${escHtml(it.row.ids)}</span>
          <span class="gid">${escHtml(it.glyphId ?? '—')}</span>
          <span class="badge badge-${it.status}">${badgeLabel[it.status]}</span>
        </div>
        ${glyphBox}
        ${rewriteHtml}
        ${uniHtml}
        <div class="meta">
          <span>${it.row.count} 次 / ${it.row.texts} 经</span>
          <a href="${escHtml(it.row.firstUrl)}" target="_blank" rel="noreferrer">${escHtml(it.row.firstSeen)}</a>
        </div>
        <div class="ctx" title="${escHtml(it.row.context)}">${escHtml(it.row.context)}</div>
        <div class="actions">
          <button class="copy-btn" data-copy="${escHtml(it.row.ids)}">复制组字式</button>
          ${kageBtn}
        </div>
      </article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>道藏组字式 SVG 审校表（${total} 条）</title>
<style>
  :root { --bg:#faf8f4; --card:#fff; --ink:#221e1a; --muted:#6e655c; --border:#e6dfd5; --accent:#8c3b2b; }
  * { box-sizing:border-box; }
  body { margin:0; padding:24px; background:var(--bg); color:var(--ink); font:14px/1.5 "Noto Serif SC","Source Han Serif SC","Songti SC",serif; }
  header { max-width:1400px; margin:0 auto 20px; }
  h1 { margin:0 0 8px; font-size:22px; }
  .stats { display:flex; flex-wrap:wrap; gap:12px; color:var(--muted); margin-bottom:14px; font-family:system-ui,sans-serif; font-size:13px; }
  .stats b { color:var(--ink); }
  .toolbar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; font-family:system-ui,sans-serif; }
  .toolbar button { border:1px solid var(--border); background:#fff; padding:6px 12px; border-radius:6px; cursor:pointer; font-size:13px; }
  .toolbar button.active { background:var(--accent); color:#fff; border-color:var(--accent); }
  .toolbar input { margin-left:auto; padding:6px 10px; border:1px solid var(--border); border-radius:6px; min-width:220px; font-size:13px; }
  main { max-width:1400px; margin:0 auto; display:grid; grid-template-columns:repeat(auto-fill,minmax(270px,1fr)); gap:12px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:8px; padding:12px; display:flex; flex-direction:column; gap:8px; }
  .card.hidden { display:none; }
  .card-head { display:flex; align-items:center; gap:6px; }
  .ids { font-size:16px; font-weight:600; word-break:break-all; }
  .gid { margin-left:auto; font:12px/1 monospace; color:var(--muted); }
  .badge { font:11px/1 system-ui,sans-serif; padding:3px 6px; border-radius:4px; white-space:nowrap; }
  .badge-composed { background:#e8f3ea; color:#1f6132; }
  .badge-override { background:#e6eef9; color:#1d4e89; }
  .badge-subtract-rewritten { background:#fdf6d8; color:#715a00; }
  .rw { font-size:13px; background:#fffaf0; border:1px solid #f0e2c4; border-radius:5px; padding:4px 8px; }
  .rw em { font-style:normal; color:#9a5200; font-size:12px; }
  .badge-manual-subtract { background:#fff1df; color:#9a5200; }
  .badge-skipped-unicode { background:#f0ebf8; color:#5b3599; }
  .badge-error { background:#fde8e8; color:#9b1c1c; }
  .glyph-row { display:flex; align-items:center; gap:14px; padding:8px; background:#fcfbf8; border:1px dashed var(--border); border-radius:6px; }
  .glyph-row.empty { justify-content:center; color:var(--muted); min-height:76px; font-family:system-ui,sans-serif; font-size:12px; }
  .svg-big { width:60px; height:60px; flex:none; color:var(--ink); }
  .svg-big svg { width:100%; height:100%; display:block; }
  .inline-sample { font-size:24px; letter-spacing:2px; display:flex; align-items:center; }
  .svg-inline { display:inline-block; width:1em; height:1em; vertical-align:-0.12em; }
  .svg-inline svg { width:100%; height:100%; display:block; }
  .uni { font-size:13px; background:#f7f2ff; border:1px solid #e4d9f9; border-radius:5px; padding:4px 8px; }
  .uni-char { font-size:20px; margin:0 3px; color:#3d1a78; }
  .uni small { font-family:monospace; color:var(--muted); margin-right:4px; }
  .meta { display:flex; justify-content:space-between; gap:8px; font:12px/1.3 system-ui,sans-serif; color:var(--muted); }
  .meta a { color:var(--accent); text-decoration:none; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .ctx { font-size:12px; color:var(--muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .actions { display:flex; gap:6px; margin-top:auto; }
  .copy-btn { font:11px/1 system-ui,sans-serif; padding:4px 8px; border:1px solid var(--border); background:#fff; border-radius:4px; cursor:pointer; }
  .copy-btn:hover { background:#f3efe8; }
</style>
</head>
<body>
<header>
  <h1>道藏组字式 SVG 审校表</h1>
  <div class="stats">
    <span>总条目：<b>${total}</b>（${totalOcc} 处）</span>
    <span>已生成 SVG：<b>${generated.length}</b>（覆盖 ${generatedOcc}/${totalOcc} 处，${((generatedOcc / Math.max(1, totalOcc)) * 100).toFixed(1)}%）</span>
    <span>Unicode 候选：<b>${withUnicode.length}</b></span>
    <span>含 ㇯ 已改写：<b>${rewritten.length}</b></span>
    <span>含 ㇯ 待手修：<b>${manualSub.length}</b></span>
    <span>人工覆盖：<b>${overrides.length}</b></span>
    ${errors.length > 0 ? `<span>缺部件异常：<b>${errors.length}</b></span>` : ''}
  </div>
  <div class="toolbar">
    <button class="active" data-filter="all">全部 (${total})</button>
    <button data-filter="composed">自动拼合 (${items.filter((x) => x.status === 'composed').length})</button>
    <button data-filter="has-unicode">Unicode 候选 (${withUnicode.length})</button>
    <button data-filter="subtract-rewritten">含 ㇯ 已改写 (${rewritten.length})</button>
    <button data-filter="manual-subtract">含 ㇯ 待手修 (${manualSub.length})</button>
    <button data-filter="override">人工覆盖 (${overrides.length})</button>
    ${errors.length > 0 ? `<button data-filter="error">异常 (${errors.length})</button>` : ''}
    <input id="q" type="search" placeholder="搜索组字式 / 编号 / 经名 / 码位…">
  </div>
</header>
<main id="grid">
${cards}
</main>
<script>
  let curFilter = 'all';
  const cards = [...document.querySelectorAll('.card')];
  const q = document.getElementById('q');
  function apply() {
    const term = q.value.trim().toLowerCase();
    for (const c of cards) {
      const tags = c.dataset.tags.split(' ');
      const okFilter = curFilter === 'all' || tags.includes(curFilter);
      const okSearch = !term || c.dataset.search.toLowerCase().includes(term);
      c.classList.toggle('hidden', !(okFilter && okSearch));
    }
  }
  document.querySelectorAll('.toolbar button').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.toolbar button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      curFilter = btn.dataset.filter;
      apply();
    });
  });
  q.addEventListener('input', apply);
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('.copy-btn');
    if (!btn) return;
    await navigator.clipboard.writeText(btn.dataset.copy);
    const old = btn.textContent;
    btn.textContent = '已复制';
    setTimeout(() => { btn.textContent = old; }, 900);
  });
</script>
</body>
</html>
`;
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`用法：npm run glyphs -- [选项]
  --fetch             若缓存缺失则自动下载 BabelStone IDS.TXT 与 GlyphWiki dump
  --csv <path>        组字式清单 CSV（默认 docs/gaps/3-组字式.csv）
  --out <dir>         SVG 与 index.json 输出目录（默认 glyphs）
  --cache <dir>       数据源缓存目录（默认 .glyph-cache）
  --report <path>     Unicode 反查报告输出路径（默认 docs/gaps/3-组字式-unicode反查.csv）
  --skip-unicode      对精确命中 Unicode 的条目不生成 SVG
  --recognize <path>  含减笔符 ㇯ 的认字清单（默认 docs/gaps/3-组字式-减笔认字.csv；已填的认定字、备注重跑时保留）
`);
    return;
  }

  const { idsTxt, gwDump } = ensureDatasets(opts.cache, opts.fetch);

  console.log(`读取组字式清单：${path.relative(REPO_ROOT, opts.csv)}`);
  const rows = readIdsCsv(opts.csv);
  console.log(`共 ${rows.length} 条组字式`);

  console.log('加载 BabelStone IDS 数据库...');
  const idsDb = await loadBabelStoneIds(idsTxt);
  const charIds = buildCharIdsMap(idsDb);

  console.log('加载 GlyphWiki 部件库（dump_newest_only.txt）...');
  const dumpMap = await loadGlyphWikiDump(gwDump);
  console.log(`已加载 ${dumpMap.size.toLocaleString()} 个 GlyphWiki 部件`);

  fs.mkdirSync(opts.out, { recursive: true });
  const indexPath = path.join(opts.out, 'index.json');
  const overridesPath = path.join(opts.out, 'overrides.txt');

  const existingIndex = loadGlyphIndex(indexPath);
  const idsToGlyphId = new Map<string, string>();
  let maxIdNum = 0;
  for (const [gid, ids] of Object.entries(existingIndex)) {
    idsToGlyphId.set(ids, gid);
    const m = gid.match(/^g(\d+)$/);
    if (m) maxIdNum = Math.max(maxIdNum, Number(m[1]));
  }

  const subtractRows = rows.filter((r) => hasSubtractOp(r.ids));
  ensureOverridesTemplate(overridesPath, subtractRows);
  const overrides = loadOverrides(overridesPath);

  const allocateId = (ids: string): string => {
    const existing = idsToGlyphId.get(ids);
    if (existing) return existing;
    maxIdNum++;
    const gid = `g${String(maxIdNum).padStart(6, '0')}`;
    idsToGlyphId.set(ids, gid);
    existingIndex[gid] = ids;
    return gid;
  };

  const kage = createMinchoKage();
  const registered = new Set<string>();
  const boundsCache = new Map<string, Box>();

  const processed: ProcessedItem[] = [];
  const unicodeReportRows: string[][] = [];

  for (const row of rows) {
    const candidates = lookupUnicodeCandidates(row.ids, idsDb);
    if (candidates.length > 0) {
      const top = candidates[0];
      const allChars = candidates.map((c) => c.char).join(' / ');
      const allCps = candidates.map((c) => c.codepoint).join(' / ');
      const allSrc = candidates.map((c) => c.sources || '-').join(' / ');
      unicodeReportRows.push(
        [
          row.ids,
          top.matchType === 'exact' ? '精确' : '偏旁归一',
          allChars,
          allCps,
          allSrc,
          top.ids,
          row.count,
          row.texts,
          row.firstSeen,
          row.firstUrl,
          row.context,
        ].map(String),
      );
    }

    const overrideKage = overrides.get(row.ids);
    if (overrideKage) {
      const gid = allocateId(row.ids);
      const svg = renderKageToSvg(kage, overrideKage, dumpMap, registered, `${gid} ${row.ids} (override)`);
      fs.writeFileSync(path.join(opts.out, `${gid}.svg`), svg, 'utf8');
      processed.push({
        row,
        glyphId: gid,
        status: 'override',
        kageData: overrideKage,
        svg,
        candidates,
        note: '',
      });
      continue;
    }

    if (opts.skipUnicode && candidates.some((c) => c.matchType === 'exact')) {
      processed.push({
        row,
        glyphId: idsToGlyphId.get(row.ids) ?? null,
        status: 'skipped-unicode',
        kageData: null,
        svg: null,
        candidates,
        note: '精确命中 Unicode（--skip-unicode）',
      });
      continue;
    }

    if (hasSubtractOp(row.ids)) {
      // 先按被减字的结构去掉部件、改写成普通组字式；改写不了或缺部件的才留给 overrides.txt 手修
      const rw = rewriteSubtract(row.ids, charIds);
      const rewrittenCandidates = rw.ids ? lookupUnicodeCandidates(rw.ids, idsDb) : [];
      const rwInfo = { rewritten: rw.ids, rewriteCertain: rw.certain, rewrittenCandidates };
      const rwAst = rw.ids ? parseIds(rw.ids) : null;
      const composed = rwAst ? composeIdsToKage(rwAst, dumpMap, boundsCache) : null;
      if (!composed || composed.missing.length > 0 || !composed.kageData) {
        processed.push({
          row,
          glyphId: idsToGlyphId.get(row.ids) ?? null,
          status: 'manual-subtract',
          kageData: null,
          svg: null,
          candidates,
          note: composed
            ? `改写为 ${rw.ids}，但 GlyphWiki 缺少部件：${composed.missing.join('、')}；请在 glyphs/overrides.txt 中提供 KAGE 数据`
            : '含减笔符 ㇯ 且无法自动改写，请在 glyphs/overrides.txt 中提供 KAGE 数据',
          ...rwInfo,
        });
        continue;
      }
      const gid = allocateId(row.ids);
      const svg = renderKageToSvg(kage, composed.kageData, dumpMap, registered, `${gid} ${row.ids} → ${rw.ids}`);
      fs.writeFileSync(path.join(opts.out, `${gid}.svg`), svg, 'utf8');
      processed.push({
        row,
        glyphId: gid,
        status: 'subtract-rewritten',
        kageData: composed.kageData,
        svg,
        candidates,
        note: '',
        ...rwInfo,
      });
      continue;
    }

    const ast = parseIds(row.ids);
    if (!ast) {
      processed.push({
        row,
        glyphId: null,
        status: 'error',
        kageData: null,
        svg: null,
        candidates,
        note: 'IDS 语法无法解析',
      });
      continue;
    }

    const { kageData, missing } = composeIdsToKage(ast, dumpMap, boundsCache);
    if (missing.length > 0 || !kageData) {
      processed.push({
        row,
        glyphId: null,
        status: 'error',
        kageData: kageData || null,
        svg: null,
        candidates,
        note: `GlyphWiki 缺少部件：${missing.join('、')}`,
      });
      continue;
    }

    const gid = allocateId(row.ids);
    const svg = renderKageToSvg(kage, kageData, dumpMap, registered, `${gid} ${row.ids}`);
    fs.writeFileSync(path.join(opts.out, `${gid}.svg`), svg, 'utf8');
    processed.push({
      row,
      glyphId: gid,
      status: 'composed',
      kageData,
      svg,
      candidates,
      note: '',
    });
  }

  // Write sorted glyphs/index.json
  const sortedIndex: Record<string, string> = {};
  for (const k of Object.keys(existingIndex).sort()) {
    sortedIndex[k] = existingIndex[k];
  }
  fs.writeFileSync(indexPath, JSON.stringify(sortedIndex, null, 2) + '\n', 'utf8');

  // Write Unicode reverse-lookup report CSV（保留已填的采纳、备注）
  const uniCount = writeUnicodeCsv(opts.report, unicodeReportRows);

  // Write 减笔认字清单（保留已填的认定字、备注）
  writeRecognizeCsv(opts.recognize, processed.filter((x) => hasSubtractOp(x.row.ids)));

  // Write preview.html
  const previewPath = path.join(opts.out, 'preview.html');
  fs.writeFileSync(previewPath, buildPreviewHtml(processed), 'utf8');

  // Summary
  const countBy = (st: ItemStatus) => processed.filter((x) => x.status === st).length;
  const occGenerated = processed.filter((x) => x.svg !== null).reduce((s, x) => s + x.row.count, 0);
  const occTotal = processed.reduce((s, x) => s + x.row.count, 0);

  console.log('\n── 完成汇总 ──');
  console.log(`Unicode 反查命中：${uniCount} 条 → ${path.relative(REPO_ROOT, opts.report)}`);
  console.log(`自动拼合生成 SVG：${countBy('composed')} 条`);
  console.log(`人工覆盖生成 SVG：${countBy('override')} 条`);
  console.log(`含 ㇯ 自动改写：  ${countBy('subtract-rewritten')} 条（需核对 ${processed.filter((x) => x.status === 'subtract-rewritten' && !x.rewriteCertain).length} 条）`);
  console.log(`含 ㇯ 待手修：    ${countBy('manual-subtract')} 条（已写入模板 ${path.relative(REPO_ROOT, overridesPath)}）`);
  console.log(`减笔认字清单：    ${path.relative(REPO_ROOT, opts.recognize)}`);
  if (countBy('skipped-unicode') > 0) console.log(`跳过 Unicode：    ${countBy('skipped-unicode')} 条`);
  if (countBy('error') > 0) console.log(`异常/缺部件：     ${countBy('error')} 条`);
  console.log(`出现处覆盖率：    ${occGenerated} / ${occTotal}（${((occGenerated / Math.max(1, occTotal)) * 100).toFixed(1)}%）`);
  console.log(`字图索引：        ${path.relative(REPO_ROOT, indexPath)}（共 ${Object.keys(sortedIndex).length} 项）`);
  console.log(`HTML 审校页：     ${path.relative(REPO_ROOT, previewPath)}`);

  // 同步到静态资源目录，阅读页才能显示（自定义 --out 时不同步）
  if (path.resolve(opts.out) === GLYPH_SRC) {
    const { copied, removed } = publishGlyphs();
    console.log(`静态资源：        ${path.relative(REPO_ROOT, GLYPH_ASSETS)}（更新 ${copied} 个，删除 ${removed} 个）`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
