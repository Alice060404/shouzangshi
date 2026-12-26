/**
 * 把书影校字清单里认出的字改进正文：npm run proof:apply [-- --dry-run]
 *
 * 读 docs/gaps/32-书影校字.csv 里「改为（填）」填了字、「状态」还不是「已改」的行：
 *   1. 库里：按「上下文」在那一卷里找到这个缺字（必须正好一处），换成所填的字，只重写这一卷（繁简、检索同导入，见 importer.ts updateVolumeRaw），
 *      再重算讳字出现处；
 *   2. 数据目录：.kanripo/data-punct 与 .kanripo/data 里同一卷的文件，前后文对得上的也改（以后整部重新导入时不丢）；
 *   3. 改成的行「状态」写「已改」，然后重跑 npm run proof:build。
 * 填的不是字（「不辨」「非缺字」「原书亦缺」）的不改正文。所填的字是生僻字时，改完要跑 npm run fonts。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../../src/database.js';
import { rebuildHuiziOcc } from '../../src/huizi-occ.js';
import { updateVolumeRaw } from '../../src/importer.js';
import { normalizePunct, parseVolume, stringify } from '../../src/markup.js';
import { readCsvRecords } from '../glyphs/recognized.js';
import { around, NOT_A_FIX, proofCsvOf, PUNCT } from './lib.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const DATA_DIRS = ['.kanripo/data-punct', '.kanripo/data'].map((d) => path.join(ROOT, d));
const dry = process.argv.includes('--dry-run');
const edArg = process.argv.indexOf('--edition');
const EDITION = edArg >= 0 ? (process.argv[edArg + 1] ?? 'sjb') : 'sjb';
if (EDITION !== 'sjb' && EDITION !== 'self') throw new Error(`不支持的 --edition：${EDITION}（仅 sjb / self）`);
const CSV = proofCsvOf(EDITION);

const { head, rows } = readCsvRecords(CSV);
const c = (name: string) => head.indexOf(name);
const [cKey, cKind, cText, cJuanName, cCtx, cFix, cState] = ['编号', '类型', '本站编号', '卷', '上下文（【】为该字）', '改为（填）', '状态'].map(c);
if ([cKey, cKind, cText, cJuanName, cCtx, cFix, cState].some((i) => i < 0)) {
  throw new Error(`清单缺少必要列：${CSV}（读到列名：${head.map((x) => JSON.stringify(x)).join(', ')}）`);
}
const juanOf = (r: string[]) => Number(r[cKey].split('/')[1]);

/** 所填的字：一个字，或一个组字式 [⿰木咅] */
const okFix = (s: string) => /^\[[⿰-⿻][^[\]]{1,20}\]$/u.test(s) || /^[\p{Script=Han}〇]$/u.test(s);
const todo = rows.filter((r) => r[cFix]?.trim() && !NOT_A_FIX.has(r[cFix].trim()) && r[cState] !== '已改');
const bad = todo.filter((r) => !okFix(r[cFix].trim()));
for (const r of bad) console.warn(`✗ ${r[cKey]}：「改为」写的是「${r[cFix]}」，不是一个字或组字式，跳过`);

const db = openDatabase();
const glyphFile = path.join(ROOT, 'glyphs/index.json');
const glyphIndex = fs.existsSync(glyphFile) ? (JSON.parse(fs.readFileSync(glyphFile, 'utf8')) as Record<string, string>) : {};
const getRaw = db.prepare('SELECT raw FROM volumes WHERE text_id = ? AND juan_no = ?');

/** 这一卷里某种缺字的每一处，按上下文找；多处重复（如咒文重复多次）且给了叶面时再按 [页:叶面] 段缩定；返回唯一的位置（没有或不止一处时为 -1） */
function find(raw: string, kind: string, ctx: string, loose = false, pageLabel?: string) {
  const hits: number[] = [];
  for (let i = raw.indexOf(kind); i >= 0; i = raw.indexOf(kind, i + 1)) {
    const got = around(raw, i, kind.length);
    if (loose ? sameAround(got, ctx) : got === ctx) hits.push(i);
  }
  if (hits.length === 1) return hits[0];
  if (hits.length > 1 && pageLabel) {
    const tag = `[页:${pageLabel}]`;
    const from = raw.indexOf(tag);
    if (from >= 0) {
      const next = raw.indexOf('[页:', from + tag.length);
      const to = next >= 0 ? next : raw.length;
      const inSeg = hits.filter((i) => i >= from + tag.length && i < to);
      if (inSeg.length === 1) return inSeg[0];
    }
  }
  return -1;
}
/**
 * 数据目录的文件与库里标点多少不同（.kanripo/data 没有标点），片段长短也就不同：去掉标点后，
 * 【】左边一个是另一个的结尾、右边一个是另一个的开头，且两边各至少对上 6 字（卷首卷尾处可短）
 */
function sameAround(a: string, b: string) {
  const split = (s: string) => {
    const m = s.match(/^(.*)【(.*)】(.*)$/s);
    const bare = (x: string) => [...x].filter((ch) => !PUNCT.test(ch)).join('');
    return m ? [bare(m[1]), m[2], bare(m[3])] : null;
  };
  const x = split(a);
  const y = split(b);
  if (!x || !y || x[1] !== y[1]) return false;
  const [l1, l2] = x[0].length <= y[0].length ? [x[0], y[0]] : [y[0], x[0]];
  const [r1, r2] = x[2].length <= y[2].length ? [x[2], y[2]] : [y[2], x[2]];
  return l2.endsWith(l1) && r2.startsWith(r1) && l1.length + r1.length >= 8;
}

/** 去掉标点、页码与结构标记后的纯字符流，及每个字符在原字符串中的位置（用于 db 与无标点 data 文件精确映射） */
function bareIndex(raw: string): { text: string; offsets: number[] } {
  let text = '';
  const offsets: number[] = [];
  const stack: boolean[] = [];
  for (let i = 0; i < raw.length; ) {
    const ch = String.fromCodePoint(raw.codePointAt(i)!);
    if (ch === '[') {
      const pg = raw.slice(i).match(/^\[(?:页|頁):[^\]]*\]/);
      if (pg) {
        i += pg[0].length;
        continue;
      }
      const kw = raw.slice(i + 1).match(/^(?:注|疏|校|偈|图|圖|字|题2?|題2?):/);
      if (kw) {
        stack.push(false);
        i += 1 + kw[0].length;
        continue;
      }
      stack.push(true);
      text += ch;
      offsets.push(i);
    } else if (ch === ']') {
      if (stack.pop()) {
        text += ch;
        offsets.push(i);
      }
    } else if (!/\s/.test(ch) && !PUNCT.test(ch)) {
      text += ch;
      offsets.push(i);
    }
    i += ch.length;
  }
  return { text, offsets };
}
/** 按位置从后往前替换 */
const patch = (raw: string, edits: { at: number; len: number; to: string }[]) =>
  [...edits].sort((a, b) => b.at - a.at).reduce((s, e) => s.slice(0, e.at) + e.to + s.slice(e.at + e.len), raw);
/** 写回前先确认解析再输出与原文一致：不一致说明这卷原本就有要规整的地方，不在这里顺手改 */
const roundTrips = (raw: string) => stringify(normalizePunct(parseVolume(raw).doc).doc) === raw;

const groups = new Map<string, string[][]>();
for (const r of todo.filter((r) => !bad.includes(r))) {
  const k = `${r[cText]}\t${juanOf(r)}`;
  groups.set(k, [...(groups.get(k) ?? []), r]);
}

const applied = new Set<string>();
let files = 0;
let planned = 0;
for (const [k, list] of groups) {
  const [tid, juanS] = k.split('\t');
  const juan = Number(juanS);
  const row = getRaw.get(tid, juan) as { raw: string } | undefined;
  if (!row) {
    console.warn(`✗ 库里没有 ${tid} 卷 ${juan}，跳过 ${list.length} 处`);
    continue;
  }
  const edits: { at: number; len: number; to: string; r: string[] }[] = [];
  for (const r of list) {
    const label = r[cKey].split('/')[2];
    const at = find(row.raw, r[cKind], r[cCtx], false, label);
    if (at < 0) console.warn(`✗ ${r[cKey]}（${r[cJuanName]}）：按上下文在库里找不到或不止一处，跳过（重跑 proof:build 刷新上下文后再试）`);
    else edits.push({ at, len: r[cKind].length, to: r[cFix].trim(), r });
  }
  if (!edits.length) continue;
  if (!roundTrips(row.raw)) {
    console.warn(`✗ ${tid} 卷 ${juan}：库里这一卷重新解析后与原文不同，为免顺带改动别处，跳过（${edits.length} 处）`);
    continue;
  }
  const next = patch(row.raw, edits);
  planned += edits.length;
  console.log(`${dry ? '○' : '✓'} ${tid} 卷 ${juan}：${edits.map((e) => `${e.r[cKind]}→${e.to}`).join('、')}`);
  if (!dry) {
    await updateVolumeRaw(db, tid, juan, next, glyphIndex);
    for (const e of edits) applied.add(e.r[cKey]);
  }
  // 数据目录里的同一卷：上下文对得上的也改（data 没有标点，比时去掉标点；若整卷纯字符流完全一致，按位置精确映射）
  const dbBare = bareIndex(row.raw);
  for (const dir of DATA_DIRS) {
    const f = path.join(dir, tid, `${String(juan).padStart(3, '0')}.txt`);
    if (!fs.existsSync(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    const fileBare = bareIndex(text);
    const sameStream = fileBare.text === dbBare.text;
    const offsetMap = sameStream ? new Map(dbBare.offsets.map((off, idx) => [off, fileBare.offsets[idx]])) : null;
    const fe = edits.flatMap((e) => {
      const label = e.r[cKey].split('/')[2];
      const at = offsetMap?.get(e.at) ?? find(text, e.r[cKind], e.r[cCtx], true, label);
      if (at < 0 || text.slice(at, at + e.len) !== e.r[cKind]) return [];
      return [{ ...e, at }];
    });
    if (fe.length && !dry) {
      fs.writeFileSync(f, patch(text, fe));
      files++;
    }
    if (fe.length < edits.length) console.warn(`  ${path.relative(ROOT, f)}：${edits.length - fe.length} 处前后文对不上，没改`);
  }
}

if (!dry && applied.size) {
  rebuildHuiziOcc(db);
  db.pragma('wal_checkpoint(TRUNCATE)');
  for (const r of rows) if (applied.has(r[cKey])) r[cState] = '已改';
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  fs.writeFileSync(CSV, '﻿' + [head, ...rows].map((r) => r.map((x) => q(x ?? '')).join(',')).join('\r\n') + '\r\n');
}
db.close();

console.log(
  `\n书影校字（${EDITION}）：要改 ${todo.length} 处，${dry ? `试运行，能改 ${planned} 处` : `改了 ${applied.size} 处（数据目录文件 ${files} 个）`}，跳过 ${todo.length - (dry ? planned : applied.size)} 处`
);
if (!dry && applied.size) {
  console.log('重跑 proof:build……');
  spawnSync(`npm run proof:build -- --edition ${EDITION}`, { cwd: path.join(ROOT, 'backend'), stdio: 'inherit', shell: true });
  console.log('所填的字若有生僻字，再跑 npm run fonts；发版后线上生效。');
}
