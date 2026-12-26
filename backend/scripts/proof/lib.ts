/**
 * 书影校字（npm run proof:build / proof:apply）共用：清单的列、漢籍リポジトリ源文件按底本「面」切开、上下文片段。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const PROOF_CSV = path.join(ROOT, 'docs/gaps/32-书影校字.csv');
export const PROOF_SELF_CSV = path.join(ROOT, 'docs/gaps/42-自配书影校字.csv');
export const proofCsvOf = (edition: string) => (edition === 'self' ? PROOF_SELF_CSV : PROOF_CSV);
export const PROOF_HEAD = [
  '编号', '类型', '本站编号', '经名', '卷', '叶面', '行', '字', '上下文（【】为该字）', '本面录文（／分行）', '本面行数',
  '网址', '书影', 'KR 编号', '源文件', '《中华道藏》位置', 'DZ 编号', '改为（填）', '备注（填）', '状态',
];
/** 涵芬楼本每半叶十行（行数多于十的面按实际行数） */
export const FACE_LINES = 10;
/** 「改为」里这几种不是字，不改正文：看不清；原是圈号等、不是缺字；□ 在书影上也是空的 */
export const NOT_A_FIX = new Set(['不辨', '非缺字', '原书亦缺']);

export interface Face {
  file: string;
  /** 这一面的各行（底本一行就是源文件一行），小注留在（）里 */
  lines: string[];
  /** 这一面逐字（标点、空格不算）：字、第几行（1 起）、第几字（1 起，小注两字算一格） */
  cells: Cell[];
}
export interface Cell {
  u: string;
  line: number;
  col: number;
}

/** 页码标记 id → 标签：KR5a0001_HFL_001-016b → 1-16b；CK-KZ_KR5i0061_02p001a → 2-1a（同 kanripo/lib.ts） */
const pageLabel = (id: string) => {
  const m = id.match(/_([0-9]+)[p-]([0-9]+)([a-z]?)$/);
  return m ? `${Number(m[1])}-${Number(m[2])}${m[3]}` : id.replace(/^.*_/, '');
};
const PAGE_EDITIONS = new Set(['HFL', 'WYG', 'SBCK', 'CK-KZ']);

/**
 * 一部经的源文件 → 各面（标签同正文的 [页:…]）。取哪种页码标记与转换程序一致：卷中有 <md:> 只取 <md:>，否则取与 BASEEDITION 同版本的 <pb:>。
 */
export function readFaces(repoDir: string): Map<string, Face> {
  const out = new Map<string, Face>();
  for (const file of fs.readdirSync(repoDir).filter((f) => f.endsWith('.txt')).sort()) {
    const text = fs.readFileSync(path.join(repoDir, file), 'utf8');
    const base = text.match(/^#\+PROPERTY: BASEEDITION\s+(\S+)/m)?.[1];
    const hasMd = text.includes('<md:');
    const pageId = (tag: string) => {
      const m = tag.match(/^<(md|pb):([^>]+)>$/);
      if (!m) return null;
      if (m[1] === 'md') return m[2];
      if (hasMd || !base || !PAGE_EDITIONS.has(base)) return null;
      const ed = m[2].match(/^(?:KR5\w+?_([A-Z][A-Z-]*)|([A-Z][A-Z-]*)_KR5\w+?)_/);
      return (ed?.[1] ?? ed?.[2]) === base ? m[2] : null;
    };
    let face: Face | null = null;
    let line = '';
    let pos = 0; // 本行已过的格数
    let inNote = false;
    let cells: { u: string; col: number }[] = [];
    const endLine = (hadMarkOnly: boolean) => {
      if (face && !(hadMarkOnly && !line)) {
        face.lines.push(line);
        for (const c of cells) face.cells.push({ u: c.u, line: face.lines.length, col: c.col });
      }
      line = '';
      pos = 0;
      cells = [];
    };
    const put = (u: string, shown = u) => {
      if (u !== '　') cells.push({ u, col: Math.floor(pos) + 1 });
      line += shown;
      pos += inNote ? 0.5 : 1;
    };
    for (const raw of text.split(/\r?\n/)) {
      if (/^[#:]/.test(raw)) continue; // 文件头、org 属性、:JUAN: 后的卷首题
      let sawMark = false;
      for (let i = 0; i < raw.length; ) {
        const rest = raw.slice(i);
        const tag = rest.match(/^<[^>]*>/);
        if (tag) {
          const id = pageId(tag[0]);
          if (id) {
            if (line) endLine(false); // 页码在行中间：前半行归上一面
            face = { file, lines: [], cells: [] };
            out.set(pageLabel(id), face);
            sawMark = true;
          }
          i += tag[0].length;
          continue;
        }
        const ent = rest.match(/^&KR\d+;/) ?? rest.match(/^\[[^[\]\r\n]{1,30}\]/);
        if (ent) {
          // 外字实体记作 〓；源文件组字式原样（本站正文是 IDS 或 [缺]，只当一个字占位）
          put(ent[0].startsWith('&') ? '〓' : ent[0]);
          i += ent[0].length;
          continue;
        }
        const variant = rest.match(/^\{([^:{}]+):[^{}]*\}/);
        if (variant) {
          for (const c of variant[1]) put(c);
          i += variant[0].length;
          continue;
        }
        const mark = rest.match(/^:[a-z]:/);
        if (mark) {
          i += mark[0].length;
          continue;
        }
        const ch = String.fromCodePoint(raw.codePointAt(i)!);
        i += ch.length;
        if (ch === '¶' || ch === '/' || ch === ' ' || ch === '\t') continue;
        if (ch === '(') {
          inNote = true;
          line += '（';
          continue;
        }
        if (ch === ')') {
          inNote = false;
          line += '）';
          continue;
        }
        if (PUNCT.test(ch)) {
          line += ch;
          continue;
        }
        put(/[-]/.test(ch) ? '〓' : ch, ch);
      }
      endLine(sawMark);
    }
  }
  return out;
}

/** 标点：本站正文（.kanripo/data-punct）补进的，源文件里不占格 */
export const PUNCT = /[，。：、；？！《》〔〕「」『』·…（）—“”‘’]/;

/** 要在书影上认的三种缺字（正文里的写法） */
export const KINDS = ['⬤', '[缺]', '□'] as const;
export type Kind = (typeof KINDS)[number];

/**
 * 正文一段（一面）→ 逐字：标记只去掉方括号与关键字，组字式与 [缺] 各算一字，标点、空白不算；at 是字在 raw 里的位置
 */
export function dbUnits(raw: string, from: number, to: number): { u: string; at: number }[] {
  const out: { u: string; at: number }[] = [];
  for (let i = from; i < to; ) {
    const rest = raw.slice(i, i + 40);
    const kw = rest.match(/^\[(?:注|疏|校|偈|图|圖|字|题2?|題2?):/);
    if (kw) {
      i += kw[0].length;
      continue;
    }
    const unit = rest.match(/^\[[^[\]:\n]{1,30}\]/); // [缺]、组字式
    if (unit) {
      out.push({ u: unit[0], at: i });
      i += unit[0].length;
      continue;
    }
    const ch = String.fromCodePoint(raw.codePointAt(i)!);
    if (ch !== '[' && ch !== ']' && !PUNCT.test(ch) && !/\s/.test(ch)) out.push({ u: ch, at: i });
    i += ch.length;
  }
  return out;
}

/** 源文件里能对上这种缺字的字 */
const fits = (kind: Kind, u: string) => (kind === '[缺]' ? u === '〓' || u.startsWith('[') || u === '⬤' : u === kind);
/** 比较前后文时不算的字（各种缺字、组字式两边写法不同） */
const vague = (u: string | undefined) => !u || u === '⬤' || u === '□' || u === '〓' || u.startsWith('[');

/**
 * 正文第 t 个字（缺字）在源文件这一面的哪一格：拿前后各 8 字比，对上最多的那一处（至少对上 3 字、且没有并列）
 */
export function locate(units: { u: string }[], t: number, kind: Kind, cells: Cell[]): Cell | null {
  let best: Cell | null = null;
  let bestScore = 2;
  let tie = false;
  cells.forEach((c, s) => {
    if (!fits(kind, c.u)) return;
    let score = 0;
    for (let d = -8; d <= 8; d++) {
      if (!d) continue;
      const a = units[t + d]?.u;
      const b = cells[s + d]?.u;
      if (!vague(a) && !vague(b) && a === b) score++;
    }
    if (score > bestScore) {
      best = c;
      bestScore = score;
      tie = false;
    } else if (score === bestScore && best) tie = true;
  });
  return tie ? null : best;
}

/**
 * 标记文本 → 便于阅读的片段（同 gaps.ts）：注、疏、校、题等标记只去掉方括号与关键字，页码整个去掉；组字式与 [缺] 原样保留
 */
export function plain(s: string) {
  s = s.replace(/\[(?:页|頁):[^\]]*\]/g, '');
  let out = '';
  const stack: boolean[] = [];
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
const safeSlice = (s: string, start: number, end: number) => {
  let a = Math.max(0, start);
  let b = Math.min(s.length, end);
  // 避免把 UTF-16 代理对（扩展区生僻字）从中间切断成 U+FFFD，否则 CSV 回读后上下文对不上
  if (a > 0 && a < s.length && s.charCodeAt(a) >= 0xdc00 && s.charCodeAt(a) <= 0xdfff) a++;
  if (b > a && b < s.length && s.charCodeAt(b - 1) >= 0xd800 && s.charCodeAt(b - 1) <= 0xdbff) b--;
  return s.slice(a, b);
};
export const around = (raw: string, i: number, len: number) =>
  plain(safeSlice(raw, i - 24, i)) + '【' + raw.slice(i, i + len) + '】' + plain(safeSlice(raw, i + len, i + len + 24));
