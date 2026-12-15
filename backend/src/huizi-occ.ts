/**
 * 讳字在本站经文中的出现处：阅读页标出讳字、讳字信息页列「本站经文中所见」都用这里。
 *
 * - 有 char 的讳按字找，只有结构的按组字式「[⿱雨…]」找（经文 raw 里组字式就是这样写的）。
 * - 常用字（如木星岁星讳「霖」）在经文里多是普通用法（「霖雨」），不标也不统计。
 * - 结果存进 huizi_occ 表：导入讳字（importHuizi）或导入经文（importData）后重算，全库约三千万字，一遍扫完。
 */
import type Database from 'better-sqlite3';
import { commonChars } from './common-chars.js';

export const HUIZI_OCC_SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS huizi_occ (
  huizi_id TEXT NOT NULL,                 -- huizi.id
  text_id  TEXT NOT NULL,
  juan_no  INTEGER NOT NULL,
  n        INTEGER NOT NULL,              -- 这一卷里出现几次
  snippet  TEXT NOT NULL,                 -- 第一处的上下文，讳字用【】标出；组字式保留方括号
  PRIMARY KEY (huizi_id, text_id, juan_no)
);
`;

/** 在经文里要找的写法：讳字本身，或组字式；常用字与什么都没写的返回空 */
export function huiziPattern(h: { char: string; ids: string }): string {
  if (h.char) return commonChars().has(h.char) ? '' : h.char;
  return h.ids ? `[${h.ids}]` : '';
}

/**
 * 一个讳的全部写法（主字形与 alt_forms），去掉空的。
 * 有 char 的另按组字式找：录文多成于 Unicode 收字之前，如南斗讳 𳌶 在录文里写作 [⿺鬼旨]
 */
export function huiziPatterns(h: { char: string; ids: string; alt_forms?: string }): string[] {
  const alts = h.alt_forms ? (JSON.parse(h.alt_forms) as { char: string; ids: string }[]) : [];
  return [
    ...new Set(
      [h, ...alts].flatMap((f) => [huiziPattern(f), f.char && f.ids && huiziPattern(f) ? `[${f.ids}]` : '']).filter(Boolean)
    ),
  ];
}

const IDS_RE = /^\[[⿰-⿿][^[\]]*\]/;
/** 整段去掉的：页码、校勘记、插图 */
const DROP_RE = /^\[(?:页|頁|校|图):[^\]]*\]/;
const GLYPH_RE = /^\[字:[^\]]*\]/;
const QUE_RE = /^\[缺\]/;
/** 只去掉开头的：[注: [偈: [题2: 等，收尾的 ] 另去 */
const TAG_RE = /^\[[^[\]:⿰-⿿]{1,4}:/;

/** raw 中 [from, to) 去掉标记后的文字：组字式保留，字图作 □，缺字作（缺） */
function plain(raw: string, from: number, to: number): string {
  let out = '';
  for (let i = from; i < to; ) {
    if (raw[i] === '[') {
      const rest = raw.slice(i, Math.min(raw.length, i + 200));
      let m: RegExpMatchArray | null;
      if ((m = rest.match(IDS_RE))) out += m[0];
      else if ((m = rest.match(GLYPH_RE))) out += '□';
      else if ((m = rest.match(QUE_RE))) out += '（缺）';
      else m = rest.match(DROP_RE) ?? rest.match(TAG_RE);
      if (m) {
        i += m[0].length;
        continue;
      }
    }
    const ch = raw[i];
    if (ch !== ']' && ch !== '[' && ch !== '\n') out += ch;
    i++;
  }
  return out;
}

/** 截取上下文：前后各约 CONTEXT 字，讳字用【】标出 */
const CONTEXT = 18;
export function huiziSnippet(raw: string, index: number, len: number): string {
  // 在讳字所在的那一行（一段正文或一条注）里取，免得从标记中间截起；行太长时只取附近
  const lineStart = raw.lastIndexOf('\n', index) + 1;
  const lineEnd = raw.indexOf('\n', index) < 0 ? raw.length : raw.indexOf('\n', index);
  const before = plain(raw, Math.max(lineStart, index - 400), index);
  const after = plain(raw, index + len, Math.min(lineEnd, index + len + 400));
  // 组字式算一个字，不能截在中间
  const tokens = (s: string) => s.match(/\[[⿰-⿿][^[\]]*\]|[\s\S]/gu) ?? [];
  return `${tokens(before).slice(-CONTEXT).join('')}【${raw.slice(index, index + len)}】${tokens(after).slice(0, CONTEXT).join('')}`;
}

/** 重算全部讳字的出现处 */
export function rebuildHuiziOcc(db: Database.Database) {
  db.exec(HUIZI_OCC_SCHEMA);
  // 旧库的 huizi 表可能还没有 alt_forms、occ_skip 列（迁移前），那时只按主字形找、不跳过
  const cols = new Set((db.prepare('PRAGMA table_info(huizi)').all() as { name: string }[]).map((c) => c.name));
  const extra = ['alt_forms', 'occ_skip'].filter((c) => cols.has(c));
  const hz = (db.prepare(`SELECT id, char, ids${extra.map((c) => `, ${c}`).join('')} FROM huizi`).all() as { id: string; char: string; ids: string; alt_forms?: string; occ_skip?: string }[])
    .flatMap((h) => {
      // 同字不作讳用的经、卷不算
      const skip = h.occ_skip ? (JSON.parse(h.occ_skip) as { text_id: string; juan?: number }[]) : [];
      return huiziPatterns(h).map((pat) => ({ id: h.id, pat, skip }));
    });
  const ins = db.prepare('INSERT INTO huizi_occ (huizi_id, text_id, juan_no, n, snippet) VALUES (?, ?, ?, ?, ?)');
  const vols = db.prepare('SELECT text_id, juan_no, raw FROM volumes ORDER BY text_id, juan_no');
  const rows: [string, string, number, number, string][] = [];
  for (const v of vols.iterate() as Iterable<{ text_id: string; juan_no: number; raw: string }>) {
    // 一个讳有几种写法的，同一卷里合计次数，上下文取最早的那处
    const perVol = new Map<string, { n: number; first: number; len: number }>();
    for (const h of hz) {
      if (h.skip.some((k) => k.text_id === v.text_id && (k.juan == null || k.juan === v.juan_no))) continue;
      let i = v.raw.indexOf(h.pat);
      if (i < 0) continue;
      const cur = perVol.get(h.id) ?? { n: 0, first: i, len: h.pat.length };
      if (i < cur.first) Object.assign(cur, { first: i, len: h.pat.length });
      while (i >= 0) {
        cur.n++;
        i = v.raw.indexOf(h.pat, i + h.pat.length);
      }
      perVol.set(h.id, cur);
    }
    for (const [id, c] of perVol) rows.push([id, v.text_id, v.juan_no, c.n, huiziSnippet(v.raw, c.first, c.len)]);
  }
  db.transaction(() => {
    db.exec('DELETE FROM huizi_occ');
    for (const r of rows) ins.run(...r);
  })();
  return rows.length;
}
