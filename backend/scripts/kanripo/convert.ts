/**
 * 漢籍リポジトリ道部（KR5）→ 数据规范目录格式。
 *
 *   npm run kanripo:convert -- --src <下载目录> --out <数据目录> [--only KR5a0001,KR5c0001] [--sub a,b] [--license <SPDX>]
 *
 * <下载目录> 即 npm run kanripo:fetch 的 --dest：其中 KR-Catalog/ 为目录仓库，repos/KR5a0001/ 等为各经仓库。
 * 许可：漢籍リポジトリ主页声明以 CC BY-SA 4.0 发布（2026-12-01 核实），因此 source.license 默认为 CC-BY-SA-4.0。
 * 该许可要求：署名（阅读页显示来源、许可与修改说明）；相同方式共享（本站转换后的经文同样以 CC BY-SA 4.0 提供）。
 * 若项目方日后更改许可，用 --license 覆盖。
 * 转换后请先用 npm run import -- <数据目录> --dry-run 检查，再正式导入。
 * 同时生成 <数据目录>/kanripo-convert-report.md，列出每部经的段落、注、标题、被丢弃的卷首题等统计与需复核项。
 */
import fs from 'node:fs';
import path from 'node:path';
import { baseEditionName, convertVolume, KANRIPO_GRID_VOLUMES, detectPunctuation, mapEntry, parseCatalog, tidyPunct, type CatalogEntry, type VolumeStats } from './lib.js';
import { loadRecognized, loadUnicodeAdopted, RECOGNIZE_CSV, UNICODE_CSV } from '../glyphs/recognized.js';
import { loadComposites } from './composite.js';
import { loadLineDecisions } from './line-decisions.js';

const args = process.argv.slice(2);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const cwd = process.env.INIT_CWD ?? process.cwd();
const src = value('--src');
const out = value('--out');
/** 漢籍リポジトリ主页声明的许可（2026-12-01 核实） */
const DEFAULT_LICENSE = 'CC-BY-SA-4.0';
const license = value('--license')?.trim() || DEFAULT_LICENSE;
if (!src || !out) {
  console.error('用法：npm run kanripo:convert -- --src <下载目录> --out <数据目录> [--only KR5a0001] [--sub a,b] [--license <SPDX>]');
  process.exit(2);
}
const srcDir = path.resolve(cwd, src);
const outDir = path.resolve(cwd, out);
const only = new Set((value('--only') ?? '').split(',').map((s) => s.trim()).filter(Boolean));
const subs = new Set((value('--sub') ?? 'abcdefghij').replace(/,/g, '').split(''));
// --dump-split <文件>：把低格写满接行、却拆回逐行的段落（乙类）逐条写成 JSON Lines，供整理待确认清单
const dumpSplit = value('--dump-split') ? path.resolve(cwd, value('--dump-split')!) : null;
if (dumpSplit) fs.writeFileSync(dumpSplit, '');

// --- 目录 ---
const catDir = fs.existsSync(path.join(srcDir, 'KR-Catalog', 'KR')) ? path.join(srcDir, 'KR-Catalog', 'KR') : srcDir;
const entries: CatalogEntry[] = [];
for (const sub of 'abcdefghij') {
  const f = path.join(catDir, `KR5${sub}.txt`);
  if (fs.existsSync(f)) entries.push(...parseCatalog(fs.readFileSync(f, 'utf8'), sub));
}
if (!entries.length) {
  console.error(`在 ${catDir} 中找不到 KR5a.txt 等目录文件；请先运行 npm run kanripo:fetch`);
  process.exit(2);
}

const { Converter } = await import('opencc-js/t2cn');
// 认字清单里已认定为现成字、Unicode 反查清单里核对后采纳的组字式，转换时直接换成该字
const idsToChar = new Map([...loadUnicodeAdopted(UNICODE_CSV), ...loadRecognized(RECOGNIZE_CSV)]);
if (idsToChar.size) console.log(`[kanripo] 认定字 ${idsToChar.size} 个（减笔认字、Unicode 反查采纳），转换时替换组字式`);
// 含「+」「@」等的组字式：查对照表（npm run kanripo:composites 生成）
const composites = loadComposites();
console.log(`[kanripo] 组字式对照表 ${composites.size} 条`);
const toS = Converter({ from: 't', to: 'cn' });
// 按经确认的行类型（docs/gaps/7-行类型待确认.csv 的「处理（填）」）
const lineDecisions = loadLineDecisions();
console.log(`[kanripo] 按经确认的行类型 ${lineDecisions.size} 部`);

// 编号按目录顺序分配：先给所有条目算编号，保证与「是否下载了某部经」无关、结果稳定
const usedIds = new Set<string>();
const mapped = entries.map((e) => ({ e, meta: mapEntry(e, usedIds) }));

// 目录里记错的撰者（按本站编号）：DZ1044 目录作「覃峭」；KR5C0142 王士元朝代目录作「民國」，实为唐（2026-12-10 时代审核）
const AUTHOR_FIX: Record<string, { name: string; role: string; dynasty?: string }[]> = {
  DZ1044: [{ name: '譚峭', role: '撰', dynasty: '五代' }],
  DZ1257: [{ name: '董漢醇', role: '撰', dynasty: '元後期 or 明初期' }], // KR-Catalog 误作「董漌醇」，KR5g0066_000.txt 及原刻书影实作「董漢醇」
  KR5C0142: [{ name: '王士元', role: '撰', dynasty: '唐' }],
  // 以下据经中题署改正（目录误字，或把作序、编集、托名者记成了撰者）
  DZ1081: [{ name: '張伯端', role: '撰', dynasty: '宋' }],
  DZ0335: [{ name: '杜光庭', role: '编' }],
  DZ1178: [{ name: '魏魯', role: '注' }],
  DZ0006: [],
  DZ0005: [],
};
// 规范里没有的角色（作序、托名）写进 source.notes（数据规范：撰者取自作者行，本规范没有的角色写进 source.notes）
// 上游漢籍リポジトリ误拆的残文件（按 KR 编号列出三位文件号）：转换时跳过，免得正文多出一堆单字残卷
const SKIP_FILES: Record<string, string[]> = {
  // 《要修科仪戒律钞》卷四的题署行被上游拆成了 12 个单字/残行文件（004–015），完整卷四在 016
  KR5b0147: ['004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014', '015'],
};

const AUTHOR_NOTE: Record<string, string> = {
  DZ0006: '撰人不详；卷首《上清大洞真经序》题「茅山上清二十三代宗师观妙先生朱自英述」，目录误记为撰者',
  DZ0005: '旧题文昌帝君撰，系托名：据称为文昌帝君于南宋乾道四年（1168）降坛所传',
};
for (const { meta } of mapped) {
  if (AUTHOR_FIX[meta.id]) meta.authors = AUTHOR_FIX[meta.id];
  if (AUTHOR_NOTE[meta.id]) meta.notes.unshift(AUTHOR_NOTE[meta.id]);
}

interface Row {
  kr: string;
  id: string;
  title: string;
  status: string;
  volumes: number;
  chars: number;
  stats: VolumeStats;
  warnings: string[];
}
const rows: Row[] = [];
const sum = (a: VolumeStats, b: VolumeStats) => {
  for (const k of Object.keys(a) as (keyof VolumeStats)[]) {
    if (k === 'lineWidth') continue;
    if (k === 'splitBack') a.splitBack = [...(a.splitBack ?? []), ...(b.splitBack ?? [])];
    else a[k] += b[k];
  }
  return a;
};
const zero = (): VolumeStats => ({
  paragraphs: 0, notesBlock: 0, notesInline: 0, headings: 0, verses: 0, pages: 0,
  droppedTitle: 0, droppedFront: 0, droppedAuthor: 0, sectionTitles: 0, unbalanced: 0, lineWidth: 0,
});

fs.mkdirSync(outDir, { recursive: true });
let done = 0;
for (const { e, meta } of mapped) {
  if (!subs.has(e.sub) || (only.size && !only.has(e.kr))) continue;
  const repo = path.join(srcDir, 'repos', e.kr);
  const row: Row = { kr: e.kr, id: meta.id, title: meta.title, status: '', volumes: 0, chars: 0, stats: zero(), warnings: [...meta.notes] };
  rows.push(row);
  if (!fs.existsSync(repo)) {
    row.status = '未下载';
    continue;
  }
  const skip = new Set(SKIP_FILES[e.kr] ?? []);
  const files = fs
    .readdirSync(repo)
    .filter((f) => new RegExp(`^${e.kr}_\\d{3}\\.txt$`).test(f) && !skip.has(f.slice(-7, -4)))
    .sort();
  const vols: { kr: number; markup: string; stats: VolumeStats }[] = [];
  let base: string | undefined;
  let witness: string | undefined;
  for (const f of files) {
    const r = convertVolume(fs.readFileSync(path.join(repo, f), 'utf8'), [meta.title], toS, idsToChar, composites, !!KANRIPO_GRID_VOLUMES[e.kr]?.includes(f.slice(-7, -4)), lineDecisions.get(meta.id));
    base ??= r.base;
    witness ??= r.witness;
    if (r.markup) vols.push({ kr: Number(f.slice(-7, -4)), markup: r.markup, stats: r.stats });
  }
  if (!vols.length) {
    row.status = '空（无正文）';
    continue;
  }

  // 卷序：只有一卷 → 001；有多卷且第一个是 _000 → 000（卷首）+ 其余从 001 起；否则全部从 001 起
  const hasFront = vols.length > 1 && vols[0].kr === 0;
  const numbered = vols.map((v, i) => ({ ...v, juan: hasFront ? i : i + 1 }));

  const dir = path.join(outDir, meta.id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const punctuation = detectPunctuation(numbered.map((v) => v.markup));
  if (punctuation !== 'modern') for (const v of numbered) v.markup = tidyPunct(v.markup, punctuation);
  for (const v of numbered) fs.writeFileSync(path.join(dir, `${String(v.juan).padStart(3, '0')}.txt`), v.markup);
  if (dumpSplit)
    for (const v of numbered)
      for (const s of v.stats.splitBack ?? [])
        fs.appendFileSync(dumpSplit, JSON.stringify({ kr: e.kr, id: meta.id, title: meta.title, juan: v.juan, ...s }) + '\n');

  const notes = [
    ...meta.notes,
    witness && witness !== base ? `录文所据校本：${baseEditionName(witness)}` : '',
    // CC BY-SA 要求注明所做的修改
    '本站修改：由漢籍リポジトリ数据自动转换为本站格式，删去卷首卷末题、撰者题署与帙号目次，段落据底本行款推断，低格的注文作整段注',
  ].filter(Boolean);
  const textJson = {
    id: meta.id,
    ...(meta.dz_no !== undefined ? { dz_no: meta.dz_no } : {}),
    title: meta.title,
    collection: meta.collection,
    bu: meta.bu,
    lei: meta.lei,
    authors: meta.authors,
    dynasty: meta.dynasty,
    script: 'trad',
    punctuation,
    ...(hasFront ? { volumes: [{ juan_no: 0, title: '卷首' }] } : {}),
    source: {
      base_edition: baseEditionName(base),
      digital: `漢籍リポジトリ（Kanseki Repository）${e.kr}：https://github.com/kanripo/${e.kr}`,
      license,
      notes: notes.join('；'),
    },
  };
  fs.writeFileSync(path.join(dir, 'text.json'), JSON.stringify(textJson, null, 2) + '\n');

  row.status = '已转换';
  row.volumes = numbered.length;
  row.chars = numbered.reduce((n, v) => n + [...v.markup.replace(/\[[^\]:]*:|\]|\s/g, '')].length, 0);
  for (const v of numbered) sum(row.stats, v.stats);
  row.stats.lineWidth = numbered[0].stats.lineWidth;
  if (row.stats.unbalanced) row.warnings.push(`有 ${row.stats.unbalanced} 处小字括号不配对`);
  if (row.stats.droppedFront) row.warnings.push(`丢弃了卷首题之前的 ${row.stats.droppedFront} 段（帙号、目次等），请抽查`);
  if (row.stats.lineWidth && row.stats.lineWidth !== 17) row.warnings.push(`底本每行 ${row.stats.lineWidth} 字（非常见的 17 字），段落推断可能不准`);
  if (!row.stats.droppedTitle && !row.stats.sectionTitles) row.warnings.push('未识别到卷首题（经名行）；若经名混入正文首段请手工删除');
  if (++done % 50 === 0) console.log(`[kanripo] 已转换 ${done} 部…`);
}

// --- 报告 ---
const converted = rows.filter((r) => r.status === '已转换');
const total = converted.reduce((a, r) => sum(a, r.stats), zero());
const md = [
  '# 漢籍リポジトリ转换报告',
  '',
  `- 来源：\`${srcDir}\` → 输出：\`${outDir}\``,
  `- 时间：${new Date().toISOString()}`,
  `- 目录条目 ${rows.length}｜已转换 ${converted.length}｜未下载 ${rows.filter((r) => r.status === '未下载').length}｜无正文 ${rows.filter((r) => r.status.startsWith('空')).length}`,
  `- 合计：${converted.reduce((n, r) => n + r.volumes, 0)} 卷，约 ${converted.reduce((n, r) => n + r.chars, 0)} 字；段落 ${total.paragraphs}、整段注 ${total.notesBlock}、夹注 ${total.notesInline}、标题 ${total.headings}、偈 ${total.verses}、页码 ${total.pages}`,
  `- 丢弃：卷首 / 卷末题 ${total.droppedTitle}、撰者题署 ${total.droppedAuthor}、卷首前内容 ${total.droppedFront}`,
  '',
  '| KR 编号 | 本站编号 | 经名 | 结果 | 卷 | 字数 | 段/注/题/偈 | 需复核 |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map(
    (r) =>
      `| ${r.kr} | ${r.id} | ${r.title} | ${r.status} | ${r.volumes || ''} | ${r.chars || ''} | ${
        r.status === '已转换' ? `${r.stats.paragraphs}/${r.stats.notesBlock + r.stats.notesInline}/${r.stats.headings}/${r.stats.verses}` : ''
      } | ${r.warnings.join('；')} |`
  ),
].join('\n');
fs.writeFileSync(path.join(outDir, 'kanripo-convert-report.md'), md + '\n');
console.log(`[kanripo] 完成：已转换 ${converted.length} 部（${converted.reduce((n, r) => n + r.volumes, 0)} 卷）→ ${outDir}`);
console.log(`[kanripo] 报告：${path.join(outDir, 'kanripo-convert-report.md')}`);
console.log('[kanripo] 下一步：npm run import -- <数据目录> --dry-run');
