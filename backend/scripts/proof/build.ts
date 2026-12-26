/**
 * 书影校字清单：npm run proof:build → docs/gaps/32-书影校字.csv
 *
 * 漢籍リポジトリ的经里，这一面有三家本书影的缺字，每处一行：⬤（录入时没认出的字）、[缺]（外字与转换不了的组字式）、
 * □（原文缺字：三家本与漢籍リポジトリ所据是同一底本，多半也是空的，但也有印得出来的）。
 * 每处在源文件里找到它是底本那一面的第几行第几字（源文件每行就是底本一行），校字页（开发服务器 /proof）据此在书影上框出大致位置。
 *
 * - 「编号」取源文件里的位置（经/卷/叶面/行:字），正文改了别处也不变；在源文件里找不到的用「#类型第几个」。
 * - 「改为（填）」：认出的字（或组字式 [⿰木咅]）；看不清的写「不辨」，原是圈号等、不是缺字的写「非缺字」，
 *   □ 在书影上也是空的写「原书亦缺」。重跑时保留。
 * - 填好后 npm run proof:apply 改 .kanripo/data-punct（导入用的有标点本）、重新导入那几部经，再重跑本脚本；
 *   改过的行「状态」为「已改」，留在表末。
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCsvRecords } from '../glyphs/recognized.js';
import { around, dbUnits, FACE_LINES, KINDS, locate, PROOF_HEAD, proofCsvOf, readFaces, type Kind } from './lib.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const DB = process.env.DB_PATH ?? path.join(ROOT, 'backend/data/dao.db');
const REPOS = path.join(ROOT, '.kanripo/src/repos');
const SCANS = path.join(ROOT, '.scans/site');
const SITE = 'https://dao.litcheng.com';
const edArg = process.argv.indexOf('--edition');
const EDITION = edArg >= 0 ? (process.argv[edArg + 1] ?? 'sjb') : 'sjb';
if (EDITION !== 'sjb' && EDITION !== 'self') throw new Error(`不支持的 --edition：${EDITION}（仅 sjb / self）`);
const CSV = proofCsvOf(EDITION);

interface TextRow { id: string; dz_no: number | null; title_s: string; source: string }
interface VolRow { juan_no: number; title_s: string; raw: string }

const db = new Database(DB, { readonly: true });
const texts = db.prepare('SELECT id, dz_no, title_s, source FROM texts ORDER BY id').all() as TextRow[];
const volsOf = db.prepare('SELECT juan_no, title_s, raw FROM volumes WHERE text_id = ? ORDER BY juan_no');
const scanIndex = JSON.parse(fs.readFileSync(path.join(SCANS, 'index.json'), 'utf8')) as { texts: Record<string, string[]> };

// 上次的清单：保留填过的列与「已改」的行
const prev = readCsvRecords(CSV);
const pcol = (name: string) => prev.head.indexOf(name);
const KEEP = ['改为（填）', '备注（填）', '状态'];
const prevByKey = new Map(prev.rows.map((r) => [r[0], r]));
const kept = (key: string) => {
  const old = prevByKey.get(key);
  return KEEP.map((c) => (old && pcol(c) >= 0 ? (old[pcol(c)] ?? '') : '')).map((s, j) => (j === 2 && s === '已改' ? '' : s));
};

const krOf = (t: TextRow) => (JSON.parse(t.source) as { digital?: string }).digital?.match(/KR5[a-z]\d{4}/i)?.[0].replace(/^kr/i, 'KR');
const zhdzOf = (t: TextRow) => {
  const zh = (JSON.parse(t.source) as { notes?: string }).notes?.match(/ZHDZ(\d+)p(\d+)/);
  return zh && Number(zh[1]) ? `第 ${Number(zh[1])} 册第 ${Number(zh[2])} 页` : '';
};

const PAGE = /\[(?:页|頁):([^\]]*)\]/g;

const rows: string[][] = [];
const stats = { noFace: 0, noLine: 0, texts: new Set<string>() };

const used = new Set<string>();
for (const t of texts) {
  if (!scanIndex.texts[t.id]?.includes(EDITION)) continue;
  const kr = krOf(t);
  if (!kr || !fs.existsSync(path.join(REPOS, kr))) continue;
  const vols = volsOf.all(t.id) as VolRow[];
  if (!vols.some((v) => /⬤|□|\[缺\]/.test(v.raw))) continue;

  const manifest = JSON.parse(fs.readFileSync(path.join(SCANS, EDITION, t.id, 'index.json'), 'utf8')) as {
    exact?: boolean;
    faces?: boolean;
    pages: { n: string; f: string }[];
  };
  if (manifest.exact === false) continue; // 无底本叶码、按卷范围估页的经，不可拿他本叶码去对
  const pageFile = new Map(manifest.pages.map((p) => [p.n, p.f]));
  const faces = readFaces(path.join(REPOS, kr));

  for (const v of vols) {
    const marks = [...v.raw.matchAll(PAGE)];
    marks.forEach((m, k) => {
      const label = m[1];
      const from = m.index! + m[0].length;
      const to = marks[k + 1]?.index ?? v.raw.length;
      const seg = v.raw.slice(from, to);
      if (!/⬤|□|\[缺\]/.test(seg)) return;
      const units = dbUnits(v.raw, from, to);
      const face = faces.get(label);
      const img = pageFile.get(label) ?? (manifest.faces ? pageFile.get(label.replace(/[ab]$/, '')) : undefined);
      const seen: Record<string, number> = {};
      units.forEach((un, ti) => {
        const kind = (KINDS as readonly string[]).includes(un.u) ? (un.u as Kind) : null;
        if (!kind) return;
        seen[kind] = (seen[kind] ?? 0) + 1;
        if (!img) {
          stats.noFace++;
          return;
        }
        stats.texts.add(t.id);
        const cell = face ? locate(units, ti, kind, face.cells) : null;
        if (!cell) stats.noLine++;
        const rawKey = `${t.id}/${v.juan_no}/${label}/${cell ? `${cell.line}:${cell.col}` : `#${kind}${seen[kind]}`}`;
        // 同一格出现两次（源文件对位出错）的，后一处改用「#dup」编号，先去重再取上次填写，免得共用第一行的填写
        const key = used.has(rawKey) ? `${rawKey}#dup` : rawKey;
        used.add(key);
        rows.push([
          key, kind, t.id, t.title_s, v.title_s, label,
          cell ? String(cell.line) : '', cell ? String(cell.col) : '',
          around(v.raw, un.at, kind.length),
          face ? face.lines.join('／') : '',
          String(EDITION === 'sjb' ? Math.max(FACE_LINES, face?.lines.length ?? 0) : (face?.lines.length ?? 0)),
          `${SITE}/daozang/${t.id.toLowerCase()}/${v.juan_no}?scan=${encodeURIComponent(label)}`,
          `${EDITION}/${t.id}/${img}`,
          kr, face?.file ?? '', zhdzOf(t), t.dz_no ? `DZ${String(t.dz_no).padStart(4, '0')}` : '',
          ...kept(key),
        ]);
      });
    });
  }
}

// ⬤ 在前、[缺] 次之、□ 最后；同类按经序
const order = (k: string) => KINDS.indexOf(k as Kind);
rows.sort((a, b) => order(a[1]) - order(b[1]));

// 改过的行：库里已经没有这个缺字，原样留在表末
const fresh = new Set(rows.map((r) => r[0]));
const done = prev.rows.filter((r) => r[pcol('状态')] === '已改' && !fresh.has(r[0]));

const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
fs.writeFileSync(CSV, '﻿' + [PROOF_HEAD, ...rows, ...done].map((r) => r.map(q).join(',')).join('\r\n') + '\r\n');

const by = (k: string) => rows.filter((r) => r[1] === k).length;
const filled = rows.filter((r) => r[PROOF_HEAD.indexOf('改为（填）')].trim()).length;
console.log(
  `书影校字（${EDITION}）：待认 ${rows.length} 处（⬤ ${by('⬤')}、[缺] ${by('[缺]')}、□ ${by('□')}；${stats.texts.size} 部；` +
    `在源文件里没找到行、只能看整面的 ${stats.noLine}；已填 ${filled}），已改 ${done.length}；` +
    `另有 ${stats.noFace} 处所在的面没有书影 → ${path.relative(ROOT, CSV)}`
);
