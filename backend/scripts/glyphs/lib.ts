import fs from 'node:fs';
import readline from 'node:readline';
import { Kage, Polygons } from '@kurgm/kage-engine';

// ── Types ─────────────────────────────────────────────────────────────────────

export type IdsNode =
  | { type: 'char'; ch: string }
  | { type: 'op'; op: string; children: IdsNode[] };

export interface UnicodeCandidate {
  codepoint: string;
  char: string;
  sources: string;
  ids: string;
  matchType: 'exact' | 'normalized';
}

export interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ComposeResult {
  kageData: string;
  missing: string[];
}

// ── IDS Operators & Radical Normalization ─────────────────────────────────────

const IDS_ARITY: Record<string, number> = {
  '⿰': 2,
  '⿱': 2,
  '⿲': 3,
  '⿳': 3,
  '⿴': 2,
  '⿵': 2,
  '⿶': 2,
  '⿷': 2,
  '⿸': 2,
  '⿹': 2,
  '⿺': 2,
  '⿻': 2,
  '⿼': 2,
  '⿽': 2,
  '⿾': 1,
  '⿿': 1,
  '㇯': 2,
};

/**
 * CJK Radicals Supplement / Kangxi Radicals → canonical CJK Unified Ideograph
 * used in BabelStone IDS and GlyphWiki.
 */
const RADICAL_NORMALIZE: Record<string, string> = {
  '⺅': '亻',
  '⺉': '刂',
  '⺖': '忄',
  '⺘': '扌',
  '⺡': '氵',
  '⺢': '氺',
  '⺣': '灬',
  '⺨': '犭',
  '⺩': '王',
  '⺭': '礻',
  '⺮': '竹',
  '⺳': '罓',
  '⺶': '羊',
  '⺹': '耂',
  '⺼': '月',
  '⺾': '艹',
  '⺿': '艹',
  '⻀': '艹',
  '⻂': '衤',
  '⻃': '西',
  '⻉': '贝',
  '⻊': '𧾷',
  '⻌': '辶',
  '⻍': '辶',
  '⻎': '辶',
  '⻏': '阝',
  '⻖': '阝',
  '⻗': '雨',
  '⻝': '食',
  '⻞': '飠',
  '⻟': '飠',
  '⻠': '飠',
  '⻢': '马',
  '⻣': '骨',
  '⻤': '鬼',
  '⻥': '魚',
  '⻦': '鳥',
  '⻨': '麥',
  '⻩': '黃',
  '⻬': '齊',
  '⻭': '齒',
  '⻰': '龍',
  '⻳': '龜',
  '⺆': '冂',
  '⺇': '几',
  '⺈': '⺈',
  '⺍': 'ツ',
  '⺋': '㔾',
  '⺐': '尤',
  '⺓': '幺',
  '⺔': '彑',
  '⺕': '彐',
  '⺜': '日',
  '⺝': '月',
  '⺟': '母',
  '⺠': '民',
  '⺤': '爫',
  '⺥': '爪',
  '⺦': '丬',
  '⺪': '疋',
  '⺬': '示',
  '⺰': '糸',
  '⺱': '糹',
  '⺲': '罒',
  '⺴': '网',
  '⺵': '𦉪',
  '⺷': '羊',
  '⺸': '羋',
  '⺺': '肀',
  '⺻': '聿',
  '⻁': '虎',
  '⻄': '西',
  '⻅': '见',
  '⻆': '角',
  '⻇': '角',
  '⻈': '讠',
  '⻋': '车',
  '⻐': '钅',
  '⻑': '長',
  '⻒': '镸',
  '⻓': '长',
  '⻔': '门',
  '⻕': '阝',
  '⻙': '韦',
  '⻚': '页',
  '⻛': '风',
  '⻜': '飞',
};

/** Left-side narrow radicals that look best at ~36–40% width when no -01 buhin is used. */
const NARROW_LEFT = new Set([
  '氵', '⺡', '亻', '⺅', '彳', '忄', '⺖', '扌', '⺘', '口', '木', '禾', '火',
  '王', '糸', '言', '貝', '金', '車', '月', '山', '弓', '田', '酉', '豸', '礻',
  '⺭', '衤', '⻂', '阝', '⻖', '⻏', '女', '子', '土', '石', '目', '耳', '足',
  '⻊', '馬', '魚', '鳥', '虫', '犬', '犭', '⺨', '牛', '羊', '米', '舟', '身',
  '巾', '广', '食', '飠', '骨', '鬼', '日', '白', '片', '牙', '示', '立', '方',
]);

/** Shallow top radicals that look best at ~34–38% height when no -03 buhin is used. */
const SHALLOW_TOP = new Set([
  '雨', '⻗', '艹', '⺾', '竹', '⺮', '穴', '宀', '亠', '戶', '户', '爫', '⺤',
  '罒', '⺲', '山', '刀', '人', '八', '入', '大', '小', '𠂉', '亠',
]);

/** Shallow bottom radicals that look best at ~35% height when no -04 buhin is used. */
const SHALLOW_BOTTOM = new Set([
  '心', '灬', '⺣', '皿', '力', '口', '又', '火', '土', '木', '水', '日', '月', '貝', '女', '子', '寸',
]);

export function normalizeChar(ch: string): string {
  return RADICAL_NORMALIZE[ch] ?? ch;
}

export function normalizeIds(ids: string): string {
  return [...ids].map(normalizeChar).join('');
}

export function hasSubtractOp(ids: string): boolean {
  return ids.includes('㇯');
}

export function parseIds(ids: string): IdsNode | null {
  const chars = [...ids];
  let pos = 0;

  function parseNode(): IdsNode | null {
    if (pos >= chars.length) return null;
    const ch = chars[pos++];
    const arity = IDS_ARITY[ch];
    if (arity !== undefined) {
      const children: IdsNode[] = [];
      for (let i = 0; i < arity; i++) {
        const child = parseNode();
        if (!child) return null;
        children.push(child);
      }
      return { type: 'op', op: ch, children };
    }
    return { type: 'char', ch };
  }

  const root = parseNode();
  if (!root || pos !== chars.length) return null;
  return root;
}

export function idsToString(node: IdsNode): string {
  return node.type === 'char' ? node.ch : node.op + node.children.map(idsToString).join('');
}

// ── Subtraction (㇯) Rewrite ──────────────────────────────────────────────────
//
// ㇯AB = A 去掉部件 B。若 BabelStone 里 A 的结构式直接含 B，就把 B 拿掉、余下部分接回原位
// （三部件的 ⿲/⿳ 降为 ⿰/⿱），改写成不含 ㇯ 的普通组字式，交给拼合流程出图。
// B 要展开 A 的下级部件才找得到时（如「嵗」去「丿」），可能减错位置，标为需核对。

/** 减笔时视为同一部件的写法（单字与偏旁） */
const SUBTRACT_EQUIV: string[][] = [
  ['人', '亻', '⺅'],
  ['水', '氵', '⺡', '氺'],
  ['手', '扌', '⺘'],
  ['心', '忄', '⺖'],
  ['刀', '刂', '⺉'],
  ['阜', '邑', '阝', '⻏', '⻖'],
  ['示', '礻', '⺭'],
  ['衣', '衤', '⻂'],
  ['犬', '犭', '⺨'],
  ['糸', '糹', '纟'],
  ['言', '訁', '讠'],
  ['食', '飠', '饣'],
  ['金', '釒', '钅'],
  // 漢籍リポジトリ组字式里拿注音、片假名当笔画
  ['㐅', 'ㄨ', '乂', '乄'],
  ['丶', 'ヽ', '、'],
  ['丿', 'ノ'],
];

function sameComponent(a: string, b: string): boolean {
  if (a === b || normalizeChar(a) === normalizeChar(b)) return true;
  return SUBTRACT_EQUIV.some((g) => g.includes(a) && g.includes(b));
}

/** 由 IDS 库建「字 → 结构式」表，供减笔改写展开部件 */
export function buildCharIdsMap(db: IdsDatabase): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const [ids, list] of db.exact) {
    for (const c of list) {
      const arr = map.get(c.char) ?? [];
      if (!arr.includes(ids)) arr.push(ids);
      map.set(c.char, arr);
    }
  }
  return map;
}

export interface SubtractRewrite {
  /** 改写后的组字式；无法改写时为 null */
  ids: string | null;
  /** 每个 ㇯ 都在被减字的直接结构里找到了要减的部件 */
  certain: boolean;
}

const REDUCE_OP: Record<string, string> = { '⿲': '⿰', '⿳': '⿱' };

/**
 * 在 a 的结构里找到部件 b，换成 repl（repl 为 null 时去掉 b，三部件的 ⿲/⿳ 降为 ⿰/⿱）。
 * a 是单字时先查它自己的结构式（直接部件），找不到再往下展开两层；要展开下级部件才找到的，certain 为 false。
 */
export function replaceComponent(
  a: IdsNode,
  b: string,
  repl: IdsNode | null,
  charIds: Map<string, string[]>,
): { node: IdsNode; certain: boolean } | null {
  let certain = true;
  function go(n: IdsNode, expand: number, top: boolean): IdsNode | null {
    if (n.type === 'char') {
      if (expand <= 0) return null;
      for (const s of charIds.get(n.ch) ?? []) {
        const t = parseIds(s);
        if (!t) continue;
        const r = go(t, expand - 1, false);
        if (r) {
          if (!top) certain = false;
          return r;
        }
      }
      return null;
    }
    if (n.op !== '⿻') {
      const idx = n.children.findIndex((c) => c.type === 'char' && sameComponent(c.ch, b));
      if (idx >= 0) {
        if (repl) {
          const children = [...n.children];
          children[idx] = repl;
          return { type: 'op', op: n.op, children };
        }
        const rest = n.children.filter((_, i) => i !== idx);
        return rest.length === 1 ? rest[0] : { type: 'op', op: REDUCE_OP[n.op] ?? n.op, children: rest };
      }
    }
    for (let i = 0; i < n.children.length; i++) {
      const r = go(n.children[i], expand, false);
      if (r) {
        const children = [...n.children];
        children[i] = r;
        return { type: 'op', op: n.op, children };
      }
    }
    return null;
  }
  const node = go(a, 3, true);
  return node ? { node, certain } : null;
}

export function rewriteSubtract(ids: string, charIds: Map<string, string[]>): SubtractRewrite {
  let certain = true;
  function walk(n: IdsNode): IdsNode | null {
    if (n.type === 'char') return n;
    const kids = n.children.map(walk);
    if (kids.some((k) => !k)) return null;
    const children = kids as IdsNode[];
    if (n.op !== '㇯') return { type: 'op', op: n.op, children };
    const [a, b] = children;
    if (b.type !== 'char') return null;
    const r = replaceComponent(a, b.ch, null, charIds);
    if (!r) return null;
    if (!r.certain) certain = false;
    return r.node;
  }

  const ast = parseIds(ids);
  const out = ast ? walk(ast) : null;
  return out ? { ids: idsToString(out), certain } : { ids: null, certain: false };
}

export function collectLeafChars(node: IdsNode, out: Set<string>): void {
  if (node.type === 'char') {
    out.add(node.ch);
    out.add(normalizeChar(node.ch));
    return;
  }
  for (const child of node.children) collectLeafChars(child, out);
}

// ── BabelStone IDS Reverse Lookup ─────────────────────────────────────────────

export interface IdsDatabase {
  exact: Map<string, UnicodeCandidate[]>;
  normalized: Map<string, UnicodeCandidate[]>;
}

export async function loadBabelStoneIds(filePath: string): Promise<IdsDatabase> {
  const exact = new Map<string, UnicodeCandidate[]>();
  const normalized = new Map<string, UnicodeCandidate[]>();

  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, 'utf8'),
    crlfDelay: Infinity,
  });

  for await (const rawLine of rl) {
    const line = rawLine.replace(/^\uFEFF/, '');
    if (!line || line.startsWith('#')) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const codepoint = parts[0].trim();
    const char = parts[1].trim();

    for (let i = 2; i < parts.length; i++) {
      const m = parts[i].match(/^\^(.+?)\$(?:\(([^)]*)\))?/);
      if (!m) continue;
      const ids = m[1];
      const sources = m[2] ?? '';
      // Skip self-referential single-char entries
      if (ids === char) continue;

      const entry: UnicodeCandidate = {
        codepoint,
        char,
        sources,
        ids,
        matchType: 'exact',
      };
      let list = exact.get(ids);
      if (!list) {
        list = [];
        exact.set(ids, list);
      }
      if (!list.some((x) => x.codepoint === codepoint)) {
        list.push(entry);
      }

      const norm = normalizeIds(ids);
      if (norm !== ids) {
        let nlist = normalized.get(norm);
        if (!nlist) {
          nlist = [];
          normalized.set(norm, nlist);
        }
        if (!nlist.some((x) => x.codepoint === codepoint)) {
          nlist.push({ ...entry, matchType: 'normalized' });
        }
      }
    }
  }

  return { exact, normalized };
}

export function lookupUnicodeCandidates(ids: string, db: IdsDatabase): UnicodeCandidate[] {
  const exactHits = db.exact.get(ids);
  if (exactHits && exactHits.length > 0) return exactHits;

  const norm = normalizeIds(ids);
  const normFromExact = db.exact.get(norm);
  if (normFromExact && normFromExact.length > 0) {
    return normFromExact.map((c) => ({ ...c, matchType: 'normalized' }));
  }

  const normHits = db.normalized.get(norm);
  if (normHits && normHits.length > 0) return normHits;

  return [];
}

// ── GlyphWiki Dump Loader ─────────────────────────────────────────────────────

export function charToGwName(ch: string): string {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return '';
  return `u${cp.toString(16)}`;
}

/**
 * Streams `dump_newest_only.txt` and builds a `Map<name, kageData>`.
 * Only loads entries with non-empty Kage data.
 */
export async function loadGlyphWikiDump(dumpPath: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const rl = readline.createInterface({
    input: fs.createReadStream(dumpPath, 'utf8'),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const p1 = line.indexOf('|');
    if (p1 < 0) continue;
    const p2 = line.indexOf('|', p1 + 1);
    if (p2 < 0) continue;
    const name = line.slice(0, p1).trim();
    if (!name || name === 'name' || name.startsWith('-')) continue;
    const data = line.slice(p2 + 1).trim();
    if (!data || data === 'data') continue;
    map.set(name, data);
  }
  return map;
}

/**
 * Registers a GlyphWiki buhin and all its transitive `99:` dependencies into a Kage instance.
 */
/**
 * 取部件的 KAGE 数据。GlyphWiki 的字常引用部件的旧版本（如 `u6210-02@3`），而 dump_newest_only.txt
 * 只有各部件的最新版、名字不带 @N：查不到时退回最新版，否则这一块整个画不出来。
 */
export function getBuhinData(name: string, dumpMap: Map<string, string>): string | undefined {
  return dumpMap.get(name) ?? (name.includes('@') ? dumpMap.get(name.replace(/@\d+$/, '')) : undefined);
}

export function registerBuhinRecursive(
  kage: Kage,
  name: string,
  dumpMap: Map<string, string>,
  visited: Set<string>,
): boolean {
  if (visited.has(name)) return getBuhinData(name, dumpMap) !== undefined;
  visited.add(name);
  const data = getBuhinData(name, dumpMap);
  if (!data) return false;
  kage.kBuhin.push(name, data);

  for (const part of data.split('$')) {
    if (!part.startsWith('99:')) continue;
    const cols = part.split(':');
    const ref = cols[7];
    if (ref && !visited.has(ref)) {
      registerBuhinRecursive(kage, ref, dumpMap, visited);
    }
  }
  return true;
}

// ── Kage Composition Engine ───────────────────────────────────────────────────

/**
 * Computes the approximate stroke bounding box [x1, y1, x2, y2] of a Kage buhin
 * in its native 0..200 canvas.
 */
function getBuhinBounds(
  name: string,
  dumpMap: Map<string, string>,
  cache: Map<string, Box>,
  depth = 0,
): Box {
  const cached = cache.get(name);
  if (cached) return cached;
  if (depth > 8) return { x1: 10, y1: 10, x2: 190, y2: 190 };

  const data = getBuhinData(name, dumpMap);
  if (!data) return { x1: 10, y1: 10, x2: 190, y2: 190 };

  let minX = 200;
  let minY = 200;
  let maxX = 0;
  let maxY = 0;
  let found = false;

  for (const stroke of data.split('$')) {
    const cols = stroke.split(':');
    const type = Number(cols[0]);
    if (type === 99) {
      const rx1 = Number(cols[3]);
      const ry1 = Number(cols[4]);
      const rx2 = Number(cols[5]);
      const ry2 = Number(cols[6]);
      const ref = cols[7];
      if (!ref) continue;
      const sub = getBuhinBounds(ref, dumpMap, cache, depth + 1);
      const sx1 = rx1 + (sub.x1 / 200) * (rx2 - rx1);
      const sy1 = ry1 + (sub.y1 / 200) * (ry2 - ry1);
      const sx2 = rx1 + (sub.x2 / 200) * (rx2 - rx1);
      const sy2 = ry1 + (sub.y2 / 200) * (ry2 - ry1);
      minX = Math.min(minX, sx1);
      minY = Math.min(minY, sy1);
      maxX = Math.max(maxX, sx2);
      maxY = Math.max(maxY, sy2);
      found = true;
    } else if (type >= 1 && type <= 7) {
      // Stroke coordinates are pairs starting at index 3: (x, y)
      for (let i = 3; i + 1 < cols.length; i += 2) {
        const x = Number(cols[i]);
        const y = Number(cols[i + 1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        found = true;
      }
    }
  }

  const box: Box = found
    ? {
        x1: Math.max(0, Math.round(minX)),
        y1: Math.max(0, Math.round(minY)),
        x2: Math.min(200, Math.round(maxX)),
        y2: Math.min(200, Math.round(maxY)),
      }
    : { x1: 10, y1: 10, x2: 190, y2: 190 };

  cache.set(name, box);
  return box;
}

type PosHint = 'full' | 'l' | 'r' | 't' | 'b';

const POS_SUFFIX: Record<Exclude<PosHint, 'full'>, string> = {
  l: '-01',
  r: '-02',
  t: '-03',
  b: '-04',
};

/**
 * Resolves a character to a GlyphWiki buhin name.
 * If `posHint` is provided and GlyphWiki has a positional variant (`-01`/`-02`/`-03`/`-04`),
 * returns `{ name, isPositional: true }`.
 */
function resolveCharBuhin(
  ch: string,
  posHint: PosHint,
  dumpMap: Map<string, string>,
): { name: string; isPositional: boolean } | null {
  const candidates = [ch, normalizeChar(ch)];
  const tried = new Set<string>();

  for (const c of candidates) {
    const base = charToGwName(c);
    if (!base || tried.has(base)) continue;
    tried.add(base);

    if (posHint !== 'full') {
      const posName = `${base}${POS_SUFFIX[posHint]}`;
      if (dumpMap.has(posName)) {
        return { name: posName, isPositional: true };
      }
    }
  }

  // Fallback to full glyph (prefer bare, then -t, -g, -j, -h)
  for (const c of candidates) {
    const base = charToGwName(c);
    if (!base) continue;
    for (const suffix of ['', '-t', '-g', '-j', '-h']) {
      const name = `${base}${suffix}`;
      if (dumpMap.has(name)) {
        return { name, isPositional: false };
      }
    }
  }

  return null;
}

function mapBox(parent: Box, sub: Box): Box {
  const w = parent.x2 - parent.x1;
  const h = parent.y2 - parent.y1;
  return {
    x1: Math.round(parent.x1 + (sub.x1 / 200) * w),
    y1: Math.round(parent.y1 + (sub.y1 / 200) * h),
    x2: Math.round(parent.x1 + (sub.x2 / 200) * w),
    y2: Math.round(parent.y1 + (sub.y2 / 200) * h),
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Recursively composes an IDS AST into Kage reference data (`99:0:0:x1:y1:x2:y2:buhin:0:0:0`).
 */
export function composeIdsToKage(
  node: IdsNode,
  dumpMap: Map<string, string>,
  boundsCache: Map<string, Box>,
  box: Box = { x1: 0, y1: 0, x2: 200, y2: 200 },
): ComposeResult {
  const parts: string[] = [];
  const missing: string[] = [];

  function emitRef(target: Box, name: string) {
    parts.push(`99:0:0:${target.x1}:${target.y1}:${target.x2}:${target.y2}:${name}:0:0:0`);
  }

  function walk(n: IdsNode, cur: Box, posHint: PosHint = 'full') {
    if (n.type === 'char') {
      const res = resolveCharBuhin(n.ch, posHint, dumpMap);
      if (!res) {
        missing.push(n.ch);
        return;
      }
      // Note: positional buhins are only emitted when caller passes `posHint !== 'full'`
      // and explicitly gives them the full parent canvas so they aren't double-squeezed.
      emitRef(cur, res.name);
      return;
    }

    const { op, children } = n;

    if (op === '⿰') {
      const [left, right] = children;
      // Check if left is a leaf with a native `-01` positional buhin
      const leftPos =
        left.type === 'char' ? resolveCharBuhin(left.ch, 'l', dumpMap) : null;

      if (leftPos && leftPos.isPositional) {
        emitRef(cur, leftPos.name);
        const lb = getBuhinBounds(leftPos.name, dumpMap, boundsCache);
        const splitX = clamp(lb.x2 - 8, 56, 94);
        const rightBox = mapBox(cur, { x1: splitX, y1: 0, x2: 200, y2: 200 });
        walk(right, rightBox, 'full');
      } else {
        const leftIsNarrow =
          left.type === 'char' &&
          (NARROW_LEFT.has(left.ch) || NARROW_LEFT.has(normalizeChar(left.ch)));
        const splitX = leftIsNarrow ? 82 : 100;
        const leftBox = mapBox(cur, { x1: 0, y1: 0, x2: splitX + 4, y2: 200 });
        const rightBox = mapBox(cur, { x1: splitX - 4, y1: 0, x2: 200, y2: 200 });
        walk(left, leftBox, 'full');
        walk(right, rightBox, 'full');
      }
      return;
    }

    if (op === '⿱') {
      const [top, bottom] = children;
      // 上下再上下（⿱雨⿱品山、⿱⿱艹日木）即三层，按 ⿳ 排：否则下半格里的上部件会用
      // 顶部专用字形撑满整个下半格，和最下面的部件叠在一起
      if (bottom.type === 'op' && bottom.op === '⿱') {
        // 最上面的字有顶部专用字形（如雨头 -03）就用它，下面两层在余下的格里上下平分
        const headPos = top.type === 'char' ? resolveCharBuhin(top.ch, 't', dumpMap) : null;
        if (headPos?.isPositional) {
          // 三层字里顶部字形压扁到上四分之三高，给下面两层多留些地方
          const SQUASH = 0.75;
          emitRef(mapBox(cur, { x1: 0, y1: 0, x2: 200, y2: 200 * SQUASH }), headPos.name);
          const hb = getBuhinBounds(headPos.name, dumpMap, boundsCache);
          const rest = mapBox(cur, { x1: 0, y1: clamp(hb.y2 * SQUASH + 4, 50, 90), x2: 200, y2: 200 });
          const [mid, low] = bottom.children;
          // 两层之间留一点空，免得上层的底与下层的顶碰在一起
          walk(mid, mapBox(rest, { x1: 0, y1: 0, x2: 200, y2: 106 }), 'full');
          walk(low, mapBox(rest, { x1: 0, y1: 114, x2: 200, y2: 200 }), 'full');
          return;
        }
        walk({ type: 'op', op: '⿳', children: [top, ...bottom.children] }, cur, posHint);
        return;
      }
      if (top.type === 'op' && top.op === '⿱') {
        walk({ type: 'op', op: '⿳', children: [...top.children, bottom] }, cur, posHint);
        return;
      }
      const topPos =
        top.type === 'char' ? resolveCharBuhin(top.ch, 't', dumpMap) : null;

      if (topPos && topPos.isPositional) {
        emitRef(cur, topPos.name);
        const tb = getBuhinBounds(topPos.name, dumpMap, boundsCache);
        const splitY = clamp(tb.y2 - 6, 56, 96);
        const bottomBox = mapBox(cur, { x1: 0, y1: splitY, x2: 200, y2: 200 });
        walk(bottom, bottomBox, 'full');
      } else {
        const topIsShallow =
          top.type === 'char' &&
          (SHALLOW_TOP.has(top.ch) || SHALLOW_TOP.has(normalizeChar(top.ch)));
        const botIsShallow =
          bottom.type === 'char' &&
          (SHALLOW_BOTTOM.has(bottom.ch) || SHALLOW_BOTTOM.has(normalizeChar(bottom.ch)));
        const splitY = topIsShallow ? 76 : botIsShallow ? 126 : 100;
        const topBox = mapBox(cur, { x1: 0, y1: 0, x2: 200, y2: splitY + 4 });
        const bottomBox = mapBox(cur, { x1: 0, y1: splitY - 4, x2: 200, y2: 200 });
        walk(top, topBox, 'full');
        walk(bottom, bottomBox, 'full');
      }
      return;
    }

    if (op === '⿲') {
      const [c1, c2, c3] = children;
      walk(c1, mapBox(cur, { x1: 0, y1: 0, x2: 70, y2: 200 }), 'full');
      walk(c2, mapBox(cur, { x1: 65, y1: 0, x2: 135, y2: 200 }), 'full');
      walk(c3, mapBox(cur, { x1: 130, y1: 0, x2: 200, y2: 200 }), 'full');
      return;
    }

    if (op === '⿳') {
      const [c1, c2, c3] = children;
      const topIsShallow =
        c1.type === 'char' &&
        (SHALLOW_TOP.has(c1.ch) || SHALLOW_TOP.has(normalizeChar(c1.ch)));
      const y1 = topIsShallow ? 58 : 70;
      const y2 = topIsShallow ? 128 : 134;
      walk(c1, mapBox(cur, { x1: 0, y1: 0, x2: 200, y2: y1 + 2 }), 'full');
      walk(c2, mapBox(cur, { x1: 0, y1: y1 - 2, x2: 200, y2: y2 + 2 }), 'full');
      walk(c3, mapBox(cur, { x1: 0, y1: y2 - 2, x2: 200, y2: 200 }), 'full');
      return;
    }

    if (op === '⿺') {
      // 左下包围（如 魁 = ⿺鬼斗）：照 GlyphWiki 的组法，外框用 -05（⿺ 外框专用的字形），
      // 里面的字用 -02（右侧专用字形）放在整格；没有 -02 的，整字缩进右上角
      const [outer, inner] = children;
      const outerName = outer.type === 'char' ? charToGwName(outer.ch) : '';
      const surround = outerName && dumpMap.has(`${outerName}-05`) ? `${outerName}-05` : '';
      if (surround) {
        emitRef(cur, surround);
        const innerPos = inner.type === 'char' ? resolveCharBuhin(inner.ch, 'r', dumpMap) : null;
        if (innerPos?.isPositional) emitRef(mapBox(cur, { x1: 0, y1: 5, x2: 200, y2: 172 }), innerPos.name);
        else walk(inner, mapBox(cur, { x1: 92, y1: 4, x2: 196, y2: 148 }), 'full');
        return;
      }
    }

    // Fallback for any other operator (enclosure / overlap): simple overlay
    for (const child of children) {
      walk(child, cur, 'full');
    }
  }

  walk(node, box, 'full');
  return { kageData: parts.join('$'), missing };
}

// ── Kage → Clean SVG Renderer ─────────────────────────────────────────────────

export function createMinchoKage(): Kage {
  const kage = new Kage();
  kage.kShotai = kage.kMincho;
  kage.kUseCurve = true;
  return kage;
}

/**
 * Renders Kage data to a clean, compact, theme-friendly SVG (`fill="currentColor"`).
 */
export function renderKageToSvg(
  kage: Kage,
  kageData: string,
  dumpMap: Map<string, string>,
  registered: Set<string>,
  comment?: string,
): string {
  // Ensure all referenced buhins in kageData are loaded into kage.kBuhin
  for (const part of kageData.split('$')) {
    if (!part.startsWith('99:')) continue;
    const ref = part.split(':')[7];
    if (ref) registerBuhinRecursive(kage, ref, dumpMap, registered);
  }

  const polygons = new Polygons();
  kage.makeGlyph2(polygons, kageData);
  polygons.normalizeWinding('cw');
  const rawSvg = polygons.generateSVG(true);

  // Extract all <path d="..." /> strings
  const paths: string[] = [];
  const pathRe = /<path\s+d="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = pathRe.exec(rawSvg)) !== null) {
    // Round floats to 1 decimal place to shrink SVG size
    const d = m[1].replace(/\d+\.\d+/g, (num) => {
      const rounded = Math.round(Number(num) * 10) / 10;
      return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    });
    paths.push(d);
  }

  const combinedPath = paths.join(' ');
  const commentLine = comment ? `  <!-- ${comment.replace(/--/g, '—')} -->\n` : '';
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" fill="currentColor">`,
    `${commentLine}  <path d="${combinedPath}"/>`,
    `</svg>`,
    '',
  ].join('\n');
}
