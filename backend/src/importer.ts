/**
 * 经文导入（数据规范 §1–§10）：读取「一部经一个目录」的数据，校验、转换、写库，并生成报告。
 *
 *   - 校验：text.json（JSON Schema + 额外规则）、卷文件、编码、私用区字符、标记语法、标点、引用文件
 *   - 有错误的经整部跳过，不写库；警告照常导入，列入报告
 *   - 按「编号 + 卷序」更新：未变化的卷跳过；目录里删掉的卷从库中删除；
 *     库里有、目录里没有的经默认保留，传 prune 才删除
 *   - 繁简：script 指定的字形为权威文本，另一种由 opencc 转出
 */
import { Ajv, type ValidateFunction } from 'ajv';
import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type Block,
  checkPunct,
  type Doc,
  type Inline,
  type Issue,
  mapText,
  normalizePunct,
  parseVolume,
  references,
  stringify,
  toPlain,
} from './markup.js';
import { rebuildHuiziOcc } from './huizi-occ.js';
import { ID_RE } from './ids.js';
import { indexTitle, indexVolume, removeFromIndex } from './search-index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** 仓库根目录下的 docs/text.schema.json（src 与 dist 都在 backend/ 下一层） */
const SCHEMA_FILE = path.resolve(__dirname, '../../docs/text.schema.json');

const VOL_RE = /^(\d{3})\.txt$/;
const PUA_RE = /[-\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/u;
const MAX_PARA = 5000;
const MAX_VOLUME = 200_000;
const CN_NUM = '〇一二三四五六七八九';

export interface TextMeta {
  id: string;
  dz_no?: number;
  title: string;
  title_alt?: string[];
  collection: string;
  bu?: string | null;
  lei?: string | null;
  authors?: { name: string; role: string; dynasty?: string }[];
  dynasty?: string;
  script: 'simp' | 'trad';
  punctuation: 'modern' | 'judou' | 'none';
  summary?: string;
  volumes?: { juan_no: number; title: string }[];
  source: { base_edition: string; digital: string; license: string; notes?: string };
}

export interface FileIssue extends Issue {
  file?: string;
}

export interface TextReport {
  id: string;
  dir: string;
  title?: string;
  status: 'added' | 'updated' | 'unchanged' | 'skipped';
  volumes: { added: number; updated: number; unchanged: number; removed: number; total: number };
  issues: FileIssue[];
}

export interface ImportReport {
  root: string;
  dryRun: boolean;
  startedAt: string;
  ms: number;
  texts: TextReport[];
  pruned: string[];
  notes: string[];
}

export interface ImportOptions {
  dryRun?: boolean;
  /** 删除库中有、本次目录中没有的经 */
  prune?: boolean;
  /** 只处理这些编号（大写） */
  only?: Set<string>;
  /** 编号 → 时代与时代说明：项目负责人查证填写的（docs/gaps/9-时代不详.csv）；时代优先于 text.json 的 dynasty */
  dynastyFill?: Map<string, { era?: string; note?: string }>;
  /** 编号 → 补充异名（俗称/简称，与 text.json 的 title_alt 合并去重） */
  titleAltFill?: Map<string, string[]>;
  /** 编号 → 补充提要（当 text.json 未写 summary 或为空时填入） */
  summaryFill?: Map<string, string>;
  log?: (msg: string) => void;
}

/** 卷序 → 默认卷名：0 → 卷首，1 → 卷一，12 → 卷十二，105 → 卷一百零五 */
export function defaultVolumeTitle(n: number): string {
  if (n === 0) return '卷首';
  const conv = (x: number): string => {
    if (x < 10) return CN_NUM[x];
    if (x < 20) return '十' + (x % 10 ? CN_NUM[x % 10] : '');
    if (x < 100) return CN_NUM[Math.floor(x / 10)] + '十' + (x % 10 ? CN_NUM[x % 10] : '');
    const h = CN_NUM[Math.floor(x / 100)] + '百';
    const r = x % 100;
    if (!r) return h;
    return h + (r < 10 ? '零' + CN_NUM[r] : r < 20 ? '一' + conv(r) : conv(r));
  };
  return '卷' + conv(n);
}

/**
 * 卷名的简繁转换：卷名里的「卷」一律指卷次，但 opencc 会把孤立的「卷上」转成「捲上」，
 * 这里按原文位置把「卷」保留下来（简繁两边都是「卷」）。
 */
function volTitlePair(pair: (s: string) => { s: string; t: string }, title: string) {
  const r = pair(title);
  const keep = (out: string) => {
    const src = [...title];
    const dst = [...out];
    if (src.length !== dst.length) return out;
    return dst.map((ch, i) => (src[i] === '卷' ? '卷' : ch)).join('');
  };
  return { s: restoreQianInText(title, keep(r.s), false, false), t: keep(r.t) };
}

/**
 * 繁体转简体时保留卦名 / 专名中的「乾」：
 * opencc-js t2cn 默认把孤立「乾」及未收录的易学短语转作「干」（如《易林》卦名「乾　金柱铁关」→「干　金柱铁关」），
 * 仅在有明确语境、零误伤医书药名（「乾薑」「唇乾」「煎而乾之」「乾[页]地黄」）的位置还原为「乾」。
 */
const HEXAGRAMS =
  '(?:坤|屯|蒙|需|訟|師|比|小畜|履|泰|否|同人|大有|謙|豫|隨|蠱|臨|觀|噬嗑|賁|剝|復|無妄|大畜|頤|大過|坎|離|咸|恆|遯|大壯|晉|明夷|家人|睽|蹇|解|損|益|夬|姤|萃|升|困|井|革|鼎|震|艮|漸|歸妹|豐|旅|巽|兌|渙|節|中孚|小過|既濟|未濟)';
const QIAN_AFTER_RE = new RegExp(`^(?:之(?:${HEXAGRAMS}|第[一二三四五六七八九十])|溪|侯|位|龍|行|一畫)`);
const QIAN_BEFORE_RE = new RegExp(`(?:(?:${HEXAGRAMS}|秦)之|三三為)$`);

function restoreQianInText(src: string, dst: string, allowBlockStart: boolean, isStandalone: boolean): string {
  if (!src.includes('乾') || !dst.includes('干')) return dst;
  const s = [...src];
  const d = [...dst];
  if (s.length !== d.length) return dst;
  let changed = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '乾' || d[i] !== '干') continue;
    const pre = s.slice(Math.max(0, i - 4), i).join('');
    const post = s.slice(i + 1, i + 5).join('');
    const blockStartHit =
      allowBlockStart && i === 0 && ((s.length === 1 && isStandalone) || s[1] === '\u3000' || s[1] === ' ');
    const parenQianHit =
      (pre.endsWith('（') && post.startsWith('）')) || (pre.endsWith('(') && post.startsWith(')'));
    if (blockStartHit || parenQianHit || QIAN_AFTER_RE.test(post) || QIAN_BEFORE_RE.test(pre)) {
      d[i] = '乾';
      changed = true;
    }
  }
  return changed ? d.join('') : dst;
}

export function fixQianInDoc(srcDoc: Doc, dstDoc: Doc): Doc {
  const walkInline = (sl: Inline[], dl: Inline[], blockStart: boolean): Inline[] => {
    let seenNonPage = false;
    return sl.map((sn, i) => {
      const dn = dl[i];
      if (typeof sn === 'string' && typeof dn === 'string') {
        const allowStart = blockStart && !seenNonPage;
        const hasTrailingText = sl.slice(i + 1).some((x) => typeof x === 'string' && x.length > 0);
        seenNonPage = true;
        return restoreQianInText(sn, dn, allowStart, !hasTrailingText);
      }
      if (typeof sn !== 'string' && typeof dn !== 'string') {
        if (sn.k === '页') return dn;
        seenNonPage = true;
        if (sn.k === '注' || sn.k === '疏' || sn.k === '校' || sn.k === '圈' || sn.k === '框') {
          return { k: dn.k, c: walkInline(sn.c, (dn as typeof sn).c, false) } as Inline;
        }
      }
      return dn;
    });
  };
  return srcDoc.map((sb, i) => {
    const db = dstDoc[i];
    if (sb.k === '图' && db.k === '图') return { ...db, cap: walkInline(sb.cap, db.cap, false) } as Block;
    if (sb.k !== '图' && db.k !== '图') {
      const blockStart = sb.k === 'p' || sb.k === '题' || sb.k === '偈';
      return { ...db, c: walkInline(sb.c, db.c, blockStart) } as Block;
    }
    return db;
  });
}

/** 找出待导入的经目录：root 本身含 text.json 时只导入它，否则取其下一层子目录 */
function discover(root: string): { dirs: string[]; notes: string[] } {
  const notes: string[] = [];
  if (fs.existsSync(path.join(root, 'text.json'))) return { dirs: [root], notes };
  const dirs: string[] = [];
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    // huizi：讳字的数据（npm run huizi:import），不是经
    if (e.name === 'figures' || e.name === 'glyphs' || e.name === 'huizi' || e.name.startsWith('.')) continue;
    if (!fs.existsSync(path.join(root, e.name, 'text.json'))) {
      notes.push(`目录 ${e.name} 中没有 text.json，已忽略`);
      continue;
    }
    dirs.push(path.join(root, e.name));
  }
  dirs.sort();
  return { dirs, notes };
}

type Converter = (s: string) => string;
let converters: Promise<{ toT: Converter; toS: Converter }> | null = null;
/** 繁简词典按需加载（约 49 MB），只在确有需要转换的卷时才加载 */
function loadConverters() {
  converters ??= Promise.all([import('opencc-js/cn2t'), import('opencc-js/t2cn')]).then(([a, b]) => ({
    toT: a.Converter({ from: 'cn', to: 't' }),
    toS: b.Converter({ from: 't', to: 'cn' }),
  }));
  return converters;
}

interface PreparedVolume {
  juan_no: number;
  title: string; // 权威字形
  raw: string;
  hash: string;
  doc: Doc;
  chars: number;
}

interface PreparedText {
  meta: TextMeta;
  volumes: PreparedVolume[];
}

/** 读取并校验一部经；有错误时 prepared 为 null */
function prepareText(
  dir: string,
  dataRoot: string,
  validateSchema: ValidateFunction,
  glyphIndex: Record<string, string>
): { prepared: PreparedText | null; issues: FileIssue[]; id: string } {
  const issues: FileIssue[] = [];
  const err = (msg: string, file?: string, line?: number) => issues.push({ level: 'error', msg, file, line });
  const warn = (msg: string, file?: string, line?: number) => issues.push({ level: 'warn', msg, file, line });
  const dirName = path.basename(dir);

  // --- text.json ---
  let meta: TextMeta;
  try {
    meta = JSON.parse(fs.readFileSync(path.join(dir, 'text.json'), 'utf8').replace(/^﻿/, ''));
  } catch (e) {
    err(`text.json 不是合法 JSON：${(e as Error).message}`, 'text.json');
    return { prepared: null, issues, id: dirName };
  }
  if (!validateSchema(meta)) {
    for (const e of validateSchema.errors ?? []) {
      if (e.keyword === 'if') continue; // 「须满足 then」的汇总项，具体原因已单独列出
      err(`字段 ${e.instancePath || '（根）'} ${e.message}`, 'text.json');
    }
  }
  const id = typeof meta.id === 'string' ? meta.id : dirName;
  if (meta.id !== dirName) err(`id「${meta.id}」须与目录名「${dirName}」一致`, 'text.json');
  if (typeof meta.id === 'string' && ID_RE.test(meta.id) && meta.id.startsWith('DZ') && meta.dz_no !== undefined) {
    if (Number(meta.id.slice(2, 6)) !== meta.dz_no) err(`dz_no ${meta.dz_no} 与 id ${meta.id} 中的编号不一致`, 'text.json');
  }
  if (meta.id?.startsWith?.('DZ') === false && meta.dz_no !== undefined)
    warn('非 DZ 编号的经填写了 dz_no，将忽略', 'text.json');

  // --- 卷文件 ---
  const files = fs.readdirSync(dir).filter((f) => f !== 'text.json');
  const volFiles = files.filter((f) => VOL_RE.test(f)).sort();
  for (const f of files) if (!VOL_RE.test(f)) warn(`忽略无关文件 ${f}（卷文件须命名为 000.txt、001.txt、002.txt…）`);
  // 000.txt 为可选的卷首（序、目录等）；正文卷须从 001 起连续编号
  const numbered = volFiles.filter((f) => f !== '000.txt');
  if (!numbered.length) err('没有卷文件（至少要有 001.txt）');
  numbered.forEach((f, i) => {
    if (Number(f.slice(0, 3)) !== i + 1) err(`卷文件须从 001 起连续编号，缺少 ${String(i + 1).padStart(3, '0')}.txt`);
  });
  const volTitles = new Map<number, string>();
  for (const v of meta.volumes ?? []) {
    if (v.juan_no > numbered.length || (v.juan_no === 0 && !volFiles.includes('000.txt')))
      err(`volumes 中的卷序 ${v.juan_no} 没有对应的卷文件`, 'text.json');
    if (volTitles.has(v.juan_no)) err(`volumes 中卷序 ${v.juan_no} 重复`, 'text.json');
    volTitles.set(v.juan_no, v.title);
  }

  const volumes: PreparedVolume[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const f of volFiles) {
    const juan = Number(f.slice(0, 3));
    let text: string;
    try {
      text = decoder.decode(fs.readFileSync(path.join(dir, f)));
    } catch {
      err('不是 UTF-8 编码', f);
      continue;
    }
    if (text.startsWith('﻿')) {
      text = text.slice(1);
      warn('含 BOM，已去掉', f);
    }
    text = text.replace(/\r\n?/g, '\n').normalize('NFC');
    text.split('\n').forEach((line, i) => {
      const m = line.match(PUA_RE);
      if (m) err(`含私用区字符 U+${m[0].codePointAt(0)!.toString(16).toUpperCase()}，须转换为标准字、组字式或字图`, f, i + 1);
    });

    const parsed = parseVolume(text);
    for (const is of parsed.issues) issues.push({ ...is, file: f });
    const norm = normalizePunct(parsed.doc);
    if (norm.quotes) warn(`${norm.quotes} 处弯引号已改为直角引号「」『』`, f);
    if (norm.ascii) warn(`${norm.ascii} 处半角标点已改为全角`, f);
    const doc = norm.doc;

    const bad = checkPunct(doc, meta.punctuation);
    if (bad.length)
      err(
        meta.punctuation === 'none'
          ? `声明为无标点（none），但出现了标点：${bad.join(' ')}`
          : `声明为句读（judou，只允许 。、），但出现了：${bad.join(' ')}`,
        f
      );

    const plain = toPlain(doc, glyphIndex);
    const chars = [...(plain.body + plain.notes).replace(/\s/g, '')].length;
    if (!doc.length) warn('空卷', f);
    if (chars > MAX_VOLUME) warn(`超长卷：${chars} 字（> ${MAX_VOLUME}），阅读页会较慢`, f);
    doc.forEach((b, i) => {
      // 叶码不计入段落字数
      if (b.k === 'p' && [...stringify([b]).replace(/\[页:[^\]]*\]/g, '')].length > MAX_PARA) warn(`第 ${i + 1} 段超过 ${MAX_PARA} 字`, f);
    });

    const refs = references(doc);
    for (const fig of refs.figures)
      if (!fs.existsSync(path.join(dataRoot, fig))) warn(`图片 ${fig} 在本地 ${path.join(dataRoot, 'figures')} 中找不到`, f);
    for (const g of refs.glyphs)
      if (!fs.existsSync(path.join(dataRoot, 'glyphs', `${g}.svg`))) warn(`字图 glyphs/${g}.svg 在本地找不到`, f);

    const raw = stringify(doc);
    volumes.push({
      juan_no: juan,
      title: volTitles.get(juan) ?? defaultVolumeTitle(juan),
      raw,
      hash: createHash('sha1').update(raw).digest('hex'),
      doc,
      chars,
    });
  }

  const hasError = issues.some((i) => i.level === 'error');
  return { prepared: hasError ? null : { meta, volumes }, issues, id };
}

/** 导入一个数据目录（或单部经目录） */
export async function importData(db: Database.Database, root: string, opts: ImportOptions = {}): Promise<ImportReport> {
  const t0 = Date.now();
  const log = opts.log ?? (() => {});
  const absRoot = path.resolve(root);
  const single = fs.existsSync(path.join(absRoot, 'text.json'));
  const dataRoot = single ? path.dirname(absRoot) : absRoot; // figures/、glyphs/ 所在目录
  const report: ImportReport = {
    root: absRoot,
    dryRun: !!opts.dryRun,
    startedAt: new Date().toISOString(),
    ms: 0,
    texts: [],
    pruned: [],
    notes: [],
  };

  const ajv = new Ajv({ allErrors: true, strict: false });
  const validateSchema = ajv.compile(JSON.parse(fs.readFileSync(SCHEMA_FILE, 'utf8')));
  let glyphIndex: Record<string, string> = {};
  const glyphIndexFile = path.join(dataRoot, 'glyphs', 'index.json');
  if (fs.existsSync(glyphIndexFile)) {
    try {
      glyphIndex = JSON.parse(fs.readFileSync(glyphIndexFile, 'utf8'));
    } catch {
      report.notes.push('glyphs/index.json 不是合法 JSON，已忽略');
    }
  }

  const found = discover(absRoot);
  report.notes.push(...found.notes);
  const dirs = found.dirs.filter((d) => !opts.only || opts.only.has(path.basename(d).toUpperCase()));

  const existing = new Map(
    (db.prepare('SELECT id, dz_no FROM texts').all() as { id: string; dz_no: number | null }[]).map((r) => [r.id, r.dz_no])
  );

  const getVols = db.prepare('SELECT id, juan_no, raw_hash, title_s, title_t FROM volumes WHERE text_id = ?');
  const getTitle = db.prepare('SELECT title_s, title_alt FROM texts WHERE id = ?');
  const upsertText = db.prepare(`
    INSERT INTO texts (id, dz_no, title_s, title_t, title_alt, collection, bu, lei, authors, dynasty, dynasty_note, script, punctuation, summary, source, imported_at)
    VALUES (@id, @dz_no, @title_s, @title_t, @title_alt, @collection, @bu, @lei, @authors, @dynasty, @dynasty_note, @script, @punctuation, @summary, @source, @imported_at)
    ON CONFLICT(id) DO UPDATE SET dz_no=excluded.dz_no, title_s=excluded.title_s, title_t=excluded.title_t, title_alt=excluded.title_alt,
      collection=excluded.collection, bu=excluded.bu, lei=excluded.lei, authors=excluded.authors, dynasty=excluded.dynasty, dynasty_note=excluded.dynasty_note,
      script=excluded.script, punctuation=excluded.punctuation, summary=excluded.summary, source=excluded.source, imported_at=excluded.imported_at`);
  const insertVol = db.prepare(`
    INSERT INTO volumes (text_id, juan_no, title_s, title_t, raw, raw_hash, doc_s, doc_t, body, notes, chars)
    VALUES (@text_id, @juan_no, @title_s, @title_t, @raw, @raw_hash, @doc_s, @doc_t, @body, @notes, @chars)`);
  const updateVol = db.prepare(`
    UPDATE volumes SET title_s=@title_s, title_t=@title_t, raw=@raw, raw_hash=@raw_hash, doc_s=@doc_s, doc_t=@doc_t,
      body=@body, notes=@notes, chars=@chars WHERE id=@id`);
  const updateVolTitle = db.prepare('UPDATE volumes SET title_s=?, title_t=? WHERE id=?');
  const deleteVol = db.prepare('DELETE FROM volumes WHERE id = ?');

  for (const dir of dirs) {
    const { prepared, issues, id } = prepareText(dir, dataRoot, validateSchema, glyphIndex);
    const tr: TextReport = {
      id,
      dir: path.relative(absRoot, dir) || '.',
      title: prepared?.meta.title,
      status: 'skipped',
      volumes: { added: 0, updated: 0, unchanged: 0, removed: 0, total: prepared?.volumes.length ?? 0 },
      issues,
    };
    report.texts.push(tr);
    if (!prepared) {
      log(`✗ ${id} 有错误，跳过`);
      continue;
    }
    const { meta } = prepared;
    // 同一 DZ 编号可对应多部（带字母后缀的分册），不再要求 dz_no 唯一；编号本身由 id 保证唯一
    const dz = meta.id.startsWith('DZ') ? (meta.dz_no ?? null) : null;

    // 计算需要写入的卷
    const old = new Map(
      (getVols.all(meta.id) as { id: number; juan_no: number; raw_hash: string; title_s: string; title_t: string }[]).map((v) => [
        v.juan_no,
        v,
      ])
    );
    const changed = prepared.volumes.filter((v) => old.get(v.juan_no)?.raw_hash !== v.hash);
    const keep = new Set(prepared.volumes.map((v) => v.juan_no));
    const removed = [...old.values()].filter((v) => !keep.has(v.juan_no));
    const isNew = !existing.has(meta.id);

    tr.volumes.unchanged = prepared.volumes.length - changed.length;
    tr.volumes.added = changed.filter((v) => !old.has(v.juan_no)).length;
    tr.volumes.updated = changed.length - tr.volumes.added;
    tr.volumes.removed = removed.length;

    // 繁简转换（只有确实要写入时才加载词典）
    const needConvert = !opts.dryRun;
    const conv = needConvert ? await loadConverters() : null;
    const toOther = conv ? (meta.script === 'simp' ? conv.toT : conv.toS) : (s: string) => s;
    const pair = (s: string) => (meta.script === 'simp' ? { s, t: toOther(s) } : { s: toOther(s), t: s });
    const title = pair(meta.title);
    const mergedAlt = [...new Set([...(meta.title_alt ?? []), ...(opts.titleAltFill?.get(meta.id.toUpperCase()) ?? [])].map((s) => s.trim()).filter((s) => s && s !== title.s && s !== meta.title))];
    const altForIndex = mergedAlt.map((s) => pair(s).s);
    const mergedSummary = meta.summary?.trim() || opts.summaryFill?.get(meta.id.toUpperCase()) || '';

    const prevMeta = !isNew ? (getTitle.get(meta.id) as { title_s: string; title_alt: string } | undefined) : undefined;
    const titleChanged = !isNew && (prevMeta?.title_s !== title.s || prevMeta?.title_alt !== JSON.stringify(mergedAlt));
    tr.status = isNew ? 'added' : changed.length || removed.length || titleChanged ? 'updated' : 'unchanged';
    if (opts.dryRun) {
      log(`○ ${id} ${meta.title}`);
      continue;
    }
    // 元数据（撰者、提要、来源等）每次都写入，成本很低；未变化的卷不会重写

    const write = db.transaction(() => {
      upsertText.run({
        id: meta.id,
        dz_no: dz,
        title_s: title.s,
        title_t: title.t,
        title_alt: JSON.stringify(mergedAlt),
        collection: meta.collection,
        bu: meta.bu ?? null,
        lei: meta.lei ?? null,
        authors: JSON.stringify(meta.authors ?? []),
        dynasty: opts.dynastyFill?.get(meta.id.toUpperCase())?.era ?? meta.dynasty ?? null,
        dynasty_note: opts.dynastyFill?.get(meta.id.toUpperCase())?.note ?? '',
        script: meta.script,
        punctuation: meta.punctuation,
        summary: mergedSummary,
        source: JSON.stringify(meta.source),
        imported_at: new Date().toISOString(),
      });
      for (const v of removed) {
        removeFromIndex(db, v.id);
        deleteVol.run(v.id);
      }
      for (const v of prepared.volumes) {
        const vt = volTitlePair(pair, v.title);
        const prev = old.get(v.juan_no);
        if (prev && prev.raw_hash === v.hash) {
          // 正文未变：卷名、经名或异名变了时仍要更新标题与索引标题
          if (prev.title_s !== vt.s || prev.title_t !== vt.t) updateVolTitle.run(vt.s, vt.t, prev.id);
          if (prev.title_s !== vt.s || titleChanged) {
            const row = db.prepare('SELECT body, notes FROM volumes WHERE id = ?').get(prev.id) as { body: string; notes: string };
            indexVolume(db, { id: prev.id, title: indexTitle(title.s, vt.s, altForIndex), ...row });
          }
          continue;
        }
        const convDoc = mapText(v.doc, toOther);
        const docOther = meta.script === 'trad' ? fixQianInDoc(v.doc, convDoc) : convDoc;
        const docS = meta.script === 'simp' ? v.doc : docOther;
        const docT = meta.script === 'simp' ? docOther : v.doc;
        const plain = toPlain(docS, glyphIndex);
        const row = {
          text_id: meta.id,
          juan_no: v.juan_no,
          title_s: vt.s,
          title_t: vt.t,
          raw: v.raw,
          raw_hash: v.hash,
          doc_s: JSON.stringify(docS),
          doc_t: JSON.stringify(docT),
          body: plain.body,
          notes: plain.notes,
          chars: v.chars,
        };
        let volId: number;
        if (prev) {
          updateVol.run({ ...row, id: prev.id });
          volId = prev.id;
        } else {
          volId = Number(insertVol.run(row).lastInsertRowid);
        }
        indexVolume(db, { id: volId, title: indexTitle(title.s, vt.s, altForIndex), body: plain.body, notes: plain.notes });
      }
    });
    write();
    existing.set(meta.id, dz);
    log(`${tr.status === 'added' ? '+' : tr.status === 'updated' ? '~' : '='} ${id} ${meta.title}`);
  }

  // 删除目录中已没有的经（仅在 prune 且未限定 only 时）
  if (opts.prune && !opts.only) {
    const seen = new Set(report.texts.map((t) => t.id));
    const gone = [...existing.keys()].filter((id) => !seen.has(id));
    if (gone.length && !opts.dryRun) {
      db.transaction(() => {
        for (const id of gone) {
          for (const v of db.prepare('SELECT id FROM volumes WHERE text_id = ?').all(id) as { id: number }[]) removeFromIndex(db, v.id);
          db.prepare('DELETE FROM texts WHERE id = ?').run(id); // 卷随外键级联删除
        }
      })();
    }
    report.pruned = gone;
  }

  if (!opts.dryRun) {
    db.exec("INSERT INTO volumes_idx(volumes_idx) VALUES('optimize')");
    // 经文变了，讳字在经文中的出现处跟着重算（阅读页标讳字、讳字信息页「本站经文中所见」）
    rebuildHuiziOcc(db);
  }
  report.ms = Date.now() - t0;
  return report;
}

/**
 * 只改一卷的正文（书影校字 npm run proof:apply 用）：与导入同样解析、转繁简、重建检索，经的元数据与别的卷都不动。
 * 正文有标记错误时抛错，不写库。之后要调用 rebuildHuiziOcc。
 */
export async function updateVolumeRaw(
  db: Database.Database,
  textId: string,
  juan: number,
  text: string,
  glyphIndex: Record<string, string> = {}
): Promise<void> {
  const t = db.prepare('SELECT title_s, title_alt, script FROM texts WHERE id = ?').get(textId) as
    | { title_s: string; title_alt: string; script: string }
    | undefined;
  const v = db.prepare('SELECT id, title_s FROM volumes WHERE text_id = ? AND juan_no = ?').get(textId, juan) as
    | { id: number; title_s: string }
    | undefined;
  if (!t || !v) throw new Error(`库里没有 ${textId} 卷 ${juan}`);
  const parsed = parseVolume(text.replace(/\r\n?/g, '\n').normalize('NFC'));
  const errors = parsed.issues.filter((i) => i.level === 'error');
  if (errors.length) throw new Error(`${textId} 卷 ${juan} 标记有误：${errors.map((e) => e.msg).join('；')}`);
  const doc = normalizePunct(parsed.doc).doc;
  const raw = stringify(doc);
  const conv = await loadConverters();
  const toOther = t.script === 'simp' ? conv.toT : conv.toS;
  const convDoc = mapText(doc, toOther);
  const docOther = t.script === 'trad' ? fixQianInDoc(doc, convDoc) : convDoc;
  const docS = t.script === 'simp' ? doc : docOther;
  const docT = t.script === 'simp' ? docOther : doc;
  const plain = toPlain(docS, glyphIndex);
  const alts = (JSON.parse(t.title_alt || '[]') as string[]).map((s) => (t.script === 'simp' ? s : conv.toS(s)));
  db.transaction(() => {
    db.prepare('UPDATE volumes SET raw=?, raw_hash=?, doc_s=?, doc_t=?, body=?, notes=?, chars=? WHERE id=?').run(
      raw,
      createHash('sha1').update(raw).digest('hex'),
      JSON.stringify(docS),
      JSON.stringify(docT),
      plain.body,
      plain.notes,
      (({ body, notes }) => [...(body + notes).replace(/\s/g, '')].length)(toPlain(doc, glyphIndex)),
      v.id
    );
    indexVolume(db, { id: v.id, title: indexTitle(t.title_s, v.title_s, alts), body: plain.body, notes: plain.notes });
  })();
}

/** 报告 → Markdown */
export function reportToMarkdown(r: ImportReport): string {
  const count = (s: TextReport['status']) => r.texts.filter((t) => t.status === s).length;
  const errs = r.texts.reduce((n, t) => n + t.issues.filter((i) => i.level === 'error').length, 0);
  const warns = r.texts.reduce((n, t) => n + t.issues.filter((i) => i.level === 'warn').length, 0);
  const lines = [
    `# 导入报告${r.dryRun ? '（试运行，未写库）' : ''}`,
    '',
    `- 数据目录：\`${r.root}\``,
    `- 时间：${r.startedAt}，用时 ${(r.ms / 1000).toFixed(1)} 秒`,
    `- 经：共 ${r.texts.length} 部｜新增 ${count('added')}｜更新 ${count('updated')}｜未变 ${count('unchanged')}｜**跳过 ${count('skipped')}**`,
    `- 问题：**错误 ${errs}**｜警告 ${warns}`,
  ];
  if (r.pruned.length) lines.push(`- ${r.dryRun ? '将删除' : '已删除'}目录中已没有的经：${r.pruned.join('、')}`);
  for (const n of r.notes) lines.push(`- ${n}`);
  lines.push('', '| 编号 | 经名 | 结果 | 卷（新增/更新/未变/删除） | 错误 | 警告 |', '| --- | --- | --- | --- | --- | --- |');
  const label = { added: '新增', updated: '更新', unchanged: '未变', skipped: '**跳过**' };
  for (const t of r.texts) {
    const v = t.volumes;
    lines.push(
      `| ${t.id} | ${t.title ?? ''} | ${label[t.status]} | ${t.status === 'skipped' ? '—' : `${v.added}/${v.updated}/${v.unchanged}/${v.removed}`} | ${
        t.issues.filter((i) => i.level === 'error').length
      } | ${t.issues.filter((i) => i.level === 'warn').length} |`
    );
  }
  for (const t of r.texts.filter((x) => x.issues.length)) {
    lines.push('', `## ${t.id} ${t.title ?? ''}`, '');
    for (const i of t.issues)
      lines.push(`- ${i.level === 'error' ? '**错误**' : '警告'}　${[i.file, i.line ? `第 ${i.line} 行` : ''].filter(Boolean).join(' ')}　${i.msg}`);
  }
  return lines.join('\n') + '\n';
}
