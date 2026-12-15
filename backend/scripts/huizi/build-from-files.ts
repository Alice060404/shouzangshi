/**
 * 批量将 docs/gaps/huizi-files/组字式清单.json 中的全部讳字转为 SVG：
 * 1. 优先查 Unicode 16.0（BabelStone IDS.TXT）+ Unicode 17.0 Ext-J（CHISE IDS-UCS-Ext-J.txt），
 *    命中且 Jigmo 字体有字形者，直接用 fontTools 导出标准矢量 SVG（并记录可打出的字符与码位）。
 * 2. 未收录者，先自底向上把已知子结构归约为单字（且确认 GlyphWiki 存在该部件），
 *    再使用增强版 Kage 排版引擎（优化三列 ⿲、三层/四层雨头 ⿳、左下包围 ⿺）生成明朝体 SVG。
 * 3. 输出到 docs/gaps/huizi-files/svg/、result.json 与可视化对照审校页 preview.html。
 *
 * 运行：
 *   npx --prefix backend tsx backend/scripts/huizi/build-from-files.ts
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  charToGwName,
  createMinchoKage,
  getBuhinData,
  idsToString,
  loadBabelStoneIds,
  loadGlyphWikiDump,
  normalizeChar,
  parseIds,
  renderKageToSvg,
  type Box,
  type IdsNode,
} from '../glyphs/lib.js';
import type { HuiziEntry } from '../../src/huizi.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const CACHE = path.join(ROOT, '.glyph-cache');
const FILES_DIR = path.join(ROOT, 'docs/gaps/huizi-files');
const SVG_DIR = path.join(FILES_DIR, 'svg');

/** 已核对原图并确认的非标准 IDS 记法映射 */
const SPECIAL_IDS: Record<string, string> = {
  '03-1': '⿱雨維',
  '08-1': '⿱雨⿲口𡭴虎',
  '11-1': '⿱𡷈昌',
  '11-2': '⿱𡷈示',
  '11-3': '⿱𡷈奚',
  '11-4': '⿱𡷈土',
  '11-5': '⿱𡷈喜',
  '14-5': '⿺鬼畢',
  '23-1': '⿳雨⿲口口口巫',
  '36-1': '⿱雨⿺鬼轟',
};

/** 已知精确等价的 Unicode 码位（因 IDS 写法略有差异而补充） */
const KNOWN_UNICODE_ALIASES: Record<string, { char: string; cp: string; source: string }> = {
  '⿱雨⿲口𡭴虎': { char: '\u{3328D}', cp: 'U+3328D', source: 'Unicode-17-ExtJ (leizu)' },
  '⿱雨轟': { char: '\u{291AC}', cp: 'U+291AC', source: 'Unicode-ExtB (𩆬)' },
  '⿳雨⿰言月玉': { char: '\u{33281}', cp: 'U+33281', source: 'Unicode-17-ExtJ (𳊁)' },
};

/** 查找时偏旁等价归一化 */
const LOOKUP_NORM: Record<string, string> = {
  '金': '釒',
  '言': '訁',
  '食': '飠',
  '糸': '糹',
  '⻗': '雨',
  '⺡': '氵',
  '⺘': '扌',
  '⺖': '忄',
  '⺅': '亻',
  '⺉': '刂',
  '⺭': '礻',
  '⻂': '衤',
  '⺨': '犭',
  '⻌': '辶',
  '⻍': '辶',
  '⻎': '辶',
  '⺾': '艹',
  '⺿': '艹',
  '⺼': '月',
  '⺣': '灬',
  '⺩': '王',
  '⻏': '阝',
  '⻖': '阝',
  '⻤': '鬼',
};

const NARROW_LEFT = new Set([
  '氵', '⺡', '亻', '⺅', '彳', '忄', '⺖', '扌', '⺘', '口', '木', '禾', '火',
  '王', '糸', '言', '貝', '金', '車', '月', '山', '弓', '田', '酉', '豸', '礻',
  '⺭', '衤', '⻂', '阝', '⻖', '⻏', '女', '子', '土', '石', '目', '耳', '足',
  '⻊', '馬', '魚', '鳥', '虫', '犬', '犭', '⺨', '牛', '羊', '米', '舟', '身',
  '巾', '广', '食', '飠', '骨', '鬼', '日', '白', '片', '牙', '示', '立', '方',
]);

const SHALLOW_TOP = new Set([
  '雨', '⻗', '艹', '⺾', '竹', '⺮', '穴', '宀', '亠', '戶', '户', '爫', '⺤',
  '罒', '⺲', '山', '刀', '人', '八', '入', '大', '小', '𠂉', '𡷈',
]);

const SHALLOW_BOTTOM = new Set([
  '心', '灬', '⺣', '皿', '力', '口', '又', '火', '土', '木', '水', '日', '月', '貝', '女', '子', '寸',
  '耳', '王', '玉', '令', '召', '手', '金', '谷', '音', '鬼', '曳', '巫',
]);

function normForLookup(s: string): string {
  return [...s].map((ch) => LOOKUP_NORM[ch] ?? normalizeChar(ch)).join('');
}

interface UniHit {
  char: string;
  cp: string;
  source: string;
}

class EnhancedIdsIndex {
  exact = new Map<string, UniHit[]>();
  norm = new Map<string, UniHit[]>();

  add(ids: string, char: string, cp: string, source: string) {
    if (!ids || ids === char) return;
    const item: UniHit = { char, cp, source };
    const e = this.exact.get(ids) ?? [];
    if (!e.some((x) => x.cp === cp)) e.push(item);
    this.exact.set(ids, e);

    const nKey = normForLookup(ids);
    const n = this.norm.get(nKey) ?? [];
    if (!n.some((x) => x.cp === cp)) n.push(item);
    this.norm.set(nKey, n);
  }

  lookupAll(s: string): UniHit[] {
    if (KNOWN_UNICODE_ALIASES[s]) return [KNOWN_UNICODE_ALIASES[s]];
    const out: UniHit[] = [];
    const seen = new Set<string>();
    const push = (arr?: UniHit[]) => {
      for (const h of arr ?? []) {
        if (!seen.has(h.cp)) {
          seen.add(h.cp);
          out.push(h);
        }
      }
    };
    push(this.exact.get(s));
    push(this.norm.get(normForLookup(s)));
    return out;
  }

  /**
   * 递归查找节点对应的 Unicode 单字候选（最多返回 6 个，优先精确匹配）
   */
  resolveCandidates(node: IdsNode): UniHit[] {
    if (node.type === 'char') {
      const cp = `U+${node.ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
      return [{ char: node.ch, cp, source: 'leaf' }];
    }
    const rawStr = idsToString(node);
    const results: UniHit[] = [];
    const seen = new Set<string>();
    const addHits = (hits: UniHit[]) => {
      for (const h of hits) {
        if (!seen.has(h.cp)) {
          seen.add(h.cp);
          results.push(h);
        }
      }
    };

    // 1. 直接查原始结构
    addHits(this.lookupAll(rawStr));

    // 2. 递归查子节点的候选组合（笛卡尔积限流）
    const childOpts: string[][] = node.children.map((c) => {
      const cands = this.resolveCandidates(c);
      const strs = cands.slice(0, 4).map((x) => x.char);
      const raw = idsToString(c);
      if (!strs.includes(raw)) strs.push(raw);
      return strs;
    });

    const combos: string[] = [];
    function gen(idx: number, acc: string) {
      if (combos.length >= 24) return;
      if (idx === childOpts.length) {
        combos.push(acc);
        return;
      }
      for (const opt of childOpts[idx]) gen(idx + 1, acc + opt);
    }
    gen(0, node.op);
    for (const seq of combos) addHits(this.lookupAll(seq));

    // 3. 针对 ⿳ A B C，额外尝试二层分组：⿱(⿱AB)C 与 ⿱A(⿱BC)
    if (node.op === '⿳' && node.children.length === 3) {
      const [a, b, c] = node.children;
      const abNode: IdsNode = { type: 'op', op: '⿱', children: [a, b] };
      const bcNode: IdsNode = { type: 'op', op: '⿱', children: [b, c] };
      const abHits = this.resolveCandidates(abNode);
      for (const ab of abHits.slice(0, 3)) {
        for (const cOpt of childOpts[2].slice(0, 3)) {
          addHits(this.lookupAll(`⿱${ab.char}${cOpt}`));
        }
      }
      const bcHits = this.resolveCandidates(bcNode);
      for (const aOpt of childOpts[0].slice(0, 3)) {
        for (const bc of bcHits.slice(0, 3)) {
          addHits(this.lookupAll(`⿱${aOpt}${bc.char}`));
        }
      }
    }

    // 4. 针对 ⿲ A B C，额外尝试二层分组：⿰(⿰AB)C 与 ⿰A(⿰BC)（如 ⿲氵車斤 → ⿰氵斬 → 漸）
    if (node.op === '⿲' && node.children.length === 3) {
      const [a, b, c] = node.children;
      const abHits = this.resolveCandidates({ type: 'op', op: '⿰', children: [a, b] });
      for (const ab of abHits.slice(0, 3)) {
        for (const cOpt of childOpts[2].slice(0, 3)) {
          addHits(this.lookupAll(`⿰${ab.char}${cOpt}`));
        }
      }
      const bcHits = this.resolveCandidates({ type: 'op', op: '⿰', children: [b, c] });
      for (const aOpt of childOpts[0].slice(0, 3)) {
        for (const bc of bcHits.slice(0, 3)) {
          addHits(this.lookupAll(`⿰${aOpt}${bc.char}`));
        }
      }
    }

    return results.slice(0, 6);
  }

  /**
   * 仅当归约后的单字在 GlyphWiki 中存在时才合并子结构（用于 Kage 组字，避免出现缺部件）
   */
  collapseForKage(node: IdsNode, dump: Map<string, string>): IdsNode {
    if (node.type === 'char') return node;
    const kids = node.children.map((c) => this.collapseForKage(c, dump));
    const rebuilt: IdsNode = { type: 'op', op: node.op, children: kids };
    const hits = this.lookupAll(idsToString(rebuilt));
    for (const h of hits) {
      if (hasGwGlyph(h.char, dump)) {
        return { type: 'char', ch: h.char };
      }
    }
    return rebuilt;
  }
}

function hasGwGlyph(ch: string, dump: Map<string, string>): boolean {
  for (const c of [ch, normalizeChar(ch)]) {
    const base = charToGwName(c);
    if (!base) continue;
    for (const suffix of ['', '-t', '-g', '-j', '-h']) {
      if (dump.has(`${base}${suffix}`)) return true;
    }
  }
  return false;
}

// ── Enhanced Kage Composition ─────────────────────────────────────────────────

function getBuhinBounds(name: string, dumpMap: Map<string, string>, cache: Map<string, Box>, depth = 0): Box {
  const cached = cache.get(name);
  if (cached) return cached;
  if (depth > 8) return { x1: 10, y1: 10, x2: 190, y2: 190 };
  const data = getBuhinData(name, dumpMap);
  if (!data) return { x1: 10, y1: 10, x2: 190, y2: 190 };
  let minX = 200, minY = 200, maxX = 0, maxY = 0, found = false;
  for (const stroke of data.split('$')) {
    const cols = stroke.split(':');
    const type = Number(cols[0]);
    if (type === 99) {
      const rx1 = Number(cols[3]), ry1 = Number(cols[4]), rx2 = Number(cols[5]), ry2 = Number(cols[6]);
      const ref = cols[7];
      if (!ref) continue;
      const sub = getBuhinBounds(ref, dumpMap, cache, depth + 1);
      minX = Math.min(minX, rx1 + (sub.x1 / 200) * (rx2 - rx1));
      minY = Math.min(minY, ry1 + (sub.y1 / 200) * (ry2 - ry1));
      maxX = Math.max(maxX, rx1 + (sub.x2 / 200) * (rx2 - rx1));
      maxY = Math.max(maxY, ry1 + (sub.y2 / 200) * (ry2 - ry1));
      found = true;
    } else if (type >= 1 && type <= 7) {
      for (let i = 3; i + 1 < cols.length; i += 2) {
        const x = Number(cols[i]), y = Number(cols[i + 1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        minX = Math.min(minX, x); minY = Math.min(minY, y);
        maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        found = true;
      }
    }
  }
  const box: Box = found
    ? { x1: Math.max(0, Math.round(minX)), y1: Math.max(0, Math.round(minY)), x2: Math.min(200, Math.round(maxX)), y2: Math.min(200, Math.round(maxY)) }
    : { x1: 10, y1: 10, x2: 190, y2: 190 };
  cache.set(name, box);
  return box;
}

type PosHint = 'full' | 'l' | 'r' | 't' | 'b';
const POS_SUFFIX: Record<Exclude<PosHint, 'full'>, string> = { l: '-01', r: '-02', t: '-03', b: '-04' };

function resolveCharBuhin(ch: string, posHint: PosHint, dumpMap: Map<string, string>): { name: string; isPositional: boolean } | null {
  const candidates = [ch, normalizeChar(ch)];
  const tried = new Set<string>();
  for (const c of candidates) {
    const base = charToGwName(c);
    if (!base || tried.has(base)) continue;
    tried.add(base);
    if (posHint !== 'full') {
      const posName = `${base}${POS_SUFFIX[posHint]}`;
      if (dumpMap.has(posName)) return { name: posName, isPositional: true };
    }
  }
  for (const c of candidates) {
    const base = charToGwName(c);
    if (!base) continue;
    for (const suffix of ['', '-t', '-g', '-j', '-h']) {
      const name = `${base}${suffix}`;
      if (dumpMap.has(name)) return { name, isPositional: false };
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

function composeEnhancedKage(
  node: IdsNode,
  dumpMap: Map<string, string>,
  boundsCache: Map<string, Box>,
  box: Box = { x1: 0, y1: 0, x2: 200, y2: 200 },
): { kageData: string; missing: string[] } {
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
      emitRef(cur, res.name);
      return;
    }

    const { op, children } = n;

    if (op === '⿰') {
      const [left, right] = children;
      const leftPos = left.type === 'char' ? resolveCharBuhin(left.ch, 'l', dumpMap) : null;
      if (leftPos && leftPos.isPositional) {
        emitRef(cur, leftPos.name);
        const lb = getBuhinBounds(leftPos.name, dumpMap, boundsCache);
        const splitX = clamp(lb.x2 - 8, 54, 92);
        walk(right, mapBox(cur, { x1: splitX, y1: 0, x2: 200, y2: 200 }), 'full');
      } else {
        const leftIsNarrow = left.type === 'char' && (NARROW_LEFT.has(left.ch) || NARROW_LEFT.has(normalizeChar(left.ch)));
        const splitX = leftIsNarrow ? 78 : 100;
        walk(left, mapBox(cur, { x1: 0, y1: 0, x2: splitX + 4, y2: 200 }), 'full');
        walk(right, mapBox(cur, { x1: splitX - 4, y1: 0, x2: 200, y2: 200 }), 'full');
      }
      return;
    }

    if (op === '⿲') {
      const [c1, c2, c3] = children;
      const leftNarrow = c1.type === 'char' && (NARROW_LEFT.has(c1.ch) || NARROW_LEFT.has(normalizeChar(c1.ch)));
      const rightNarrow = c3.type === 'char' && ['彡', '刂', '卩', '阝', '乚', '力', '斤', '寸'].includes(c3.ch);
      if (leftNarrow && rightNarrow) {
        walk(c1, mapBox(cur, { x1: 0, y1: 0, x2: 56, y2: 200 }), 'full');
        walk(c2, mapBox(cur, { x1: 52, y1: 0, x2: 146, y2: 200 }), 'full');
        walk(c3, mapBox(cur, { x1: 142, y1: 0, x2: 200, y2: 200 }), 'full');
      } else if (leftNarrow) {
        walk(c1, mapBox(cur, { x1: 0, y1: 0, x2: 56, y2: 200 }), 'full');
        walk(c2, mapBox(cur, { x1: 52, y1: 0, x2: 128, y2: 200 }), 'full');
        walk(c3, mapBox(cur, { x1: 124, y1: 0, x2: 200, y2: 200 }), 'full');
      } else {
        walk(c1, mapBox(cur, { x1: 0, y1: 0, x2: 70, y2: 200 }), 'full');
        walk(c2, mapBox(cur, { x1: 65, y1: 0, x2: 135, y2: 200 }), 'full');
        walk(c3, mapBox(cur, { x1: 130, y1: 0, x2: 200, y2: 200 }), 'full');
      }
      return;
    }

    if (op === '⿱') {
      const [top, bottom] = children;
      // 4-layer: ⿱雨(⿳ X Y Z)
      if (bottom.type === 'op' && bottom.op === '⿳') {
        const headPos = top.type === 'char' ? resolveCharBuhin(top.ch, 't', dumpMap) : null;
        if (headPos?.isPositional) {
          const SQUASH = 0.68;
          emitRef(mapBox(cur, { x1: 0, y1: 0, x2: 200, y2: 200 * SQUASH }), headPos.name);
          const hb = getBuhinBounds(headPos.name, dumpMap, boundsCache);
          const startY = clamp(Math.round(hb.y2 * SQUASH + 2), 44, 66);
          const rest = mapBox(cur, { x1: 0, y1: startY, x2: 200, y2: 200 });
          const [b1, b2, b3] = bottom.children;
          walk(b1, mapBox(rest, { x1: 0, y1: 0, x2: 200, y2: 72 }), 'full');
          walk(b2, mapBox(rest, { x1: 0, y1: 68, x2: 200, y2: 136 }), 'full');
          walk(b3, mapBox(rest, { x1: 0, y1: 132, x2: 200, y2: 200 }), 'full');
          return;
        }
      }
      // 3-layer: ⿱A(⿱BC)
      if (bottom.type === 'op' && bottom.op === '⿱') {
        walk({ type: 'op', op: '⿳', children: [top, ...bottom.children] }, cur, posHint);
        return;
      }
      if (top.type === 'op' && top.op === '⿱') {
        walk({ type: 'op', op: '⿳', children: [...top.children, bottom] }, cur, posHint);
        return;
      }
      const topPos = top.type === 'char' ? resolveCharBuhin(top.ch, 't', dumpMap) : null;
      if (topPos && topPos.isPositional) {
        emitRef(cur, topPos.name);
        const tb = getBuhinBounds(topPos.name, dumpMap, boundsCache);
        const splitY = clamp(tb.y2 - 6, 56, 94);
        walk(bottom, mapBox(cur, { x1: 0, y1: splitY, x2: 200, y2: 200 }), 'full');
      } else {
        const topIsShallow = top.type === 'char' && (SHALLOW_TOP.has(top.ch) || SHALLOW_TOP.has(normalizeChar(top.ch)));
        const botIsShallow = bottom.type === 'char' && (SHALLOW_BOTTOM.has(bottom.ch) || SHALLOW_BOTTOM.has(normalizeChar(bottom.ch)));
        const splitY = topIsShallow ? 74 : botIsShallow ? 124 : 100;
        walk(top, mapBox(cur, { x1: 0, y1: 0, x2: 200, y2: splitY + 4 }), 'full');
        walk(bottom, mapBox(cur, { x1: 0, y1: splitY - 4, x2: 200, y2: 200 }), 'full');
      }
      return;
    }

    if (op === '⿳') {
      const [c1, c2, c3] = children;
      const headPos = c1.type === 'char' ? resolveCharBuhin(c1.ch, 't', dumpMap) : null;
      if (headPos?.isPositional) {
        // 用顶部专用部件（如雨头 u96e8-03）并适当压扁，给中下两层充足空间
        const SQUASH = 0.74;
        emitRef(mapBox(cur, { x1: 0, y1: 0, x2: 200, y2: 200 * SQUASH }), headPos.name);
        const hb = getBuhinBounds(headPos.name, dumpMap, boundsCache);
        const startY = clamp(Math.round(hb.y2 * SQUASH + 2), 48, 72);
        const rest = mapBox(cur, { x1: 0, y1: startY, x2: 200, y2: 200 });
        const botShallow = c3.type === 'char' && (SHALLOW_BOTTOM.has(c3.ch) || SHALLOW_BOTTOM.has(normalizeChar(c3.ch)));
        const midEnd = botShallow ? 112 : 104;
        walk(c2, mapBox(rest, { x1: 0, y1: 0, x2: 200, y2: midEnd }), 'full');
        walk(c3, mapBox(rest, { x1: 0, y1: midEnd - 4, x2: 200, y2: 200 }), 'full');
        return;
      }
      const topIsShallow = c1.type === 'char' && (SHALLOW_TOP.has(c1.ch) || SHALLOW_TOP.has(normalizeChar(c1.ch)));
      const y1 = topIsShallow ? 58 : 70;
      const y2 = topIsShallow ? 128 : 134;
      walk(c1, mapBox(cur, { x1: 0, y1: 0, x2: 200, y2: y1 + 2 }), 'full');
      walk(c2, mapBox(cur, { x1: 0, y1: y1 - 2, x2: 200, y2: y2 + 2 }), 'full');
      walk(c3, mapBox(cur, { x1: 0, y1: y2 - 2, x2: 200, y2: 200 }), 'full');
      return;
    }

    if (op === '⿺') {
      const [outer, inner] = children;
      const outerName = outer.type === 'char' ? charToGwName(outer.ch) : '';
      const surround = outerName && dumpMap.has(`${outerName}-05`) ? `${outerName}-05` : '';
      if (surround) {
        emitRef(cur, surround);
        const innerPos = inner.type === 'char' ? resolveCharBuhin(inner.ch, 'r', dumpMap) : null;
        if (innerPos?.isPositional) {
          emitRef(mapBox(cur, { x1: 0, y1: 4, x2: 200, y2: 168 }), innerPos.name);
        } else {
          // 鬼-05 / 元-05 右上区稍微留出底钩空间
          const xStart = outer.type === 'char' && outer.ch === '元' ? 84 : 92;
          walk(inner, mapBox(cur, { x1: xStart, y1: 4, x2: 196, y2: 152 }), 'full');
        }
        return;
      }
      // Fallback: left-bottom L-shape
      walk(outer, mapBox(cur, { x1: 0, y1: 0, x2: 96, y2: 200 }), 'full');
      walk(inner, mapBox(cur, { x1: 90, y1: 4, x2: 200, y2: 170 }), 'full');
      return;
    }

    if (op === '⿸') {
      const [outer, inner] = children;
      const outerName = outer.type === 'char' ? charToGwName(outer.ch) : '';
      const surround = outerName && dumpMap.has(`${outerName}-05`) ? `${outerName}-05` : '';
      if (surround) {
        emitRef(cur, surround);
        walk(inner, mapBox(cur, { x1: 56, y1: 48, x2: 196, y2: 196 }), 'full');
        return;
      }
      walk(outer, cur, 'full');
      walk(inner, mapBox(cur, { x1: 58, y1: 56, x2: 194, y2: 196 }), 'full');
      return;
    }

    for (const child of children) walk(child, cur, 'full');
  }

  walk(node, box, 'full');
  return { kageData: parts.join('$'), missing };
}

// ── Main ──────────────────────────────────────────────────────────────────────

interface RawItem {
  编号: string;
  图片序号: number;
  图片文件: string;
  图片名称: string;
  组字式: string;
  备注: string;
  状态: string;
}

interface ResultItem {
  id: string;
  imgIndex: number;
  imgFile: string;
  imgName: string;
  note: string;
  status: string;
  rawIds: string;
  stdIds: string;
  kageIds: string;
  method: 'unicode' | 'kage';
  char: string;
  codepoint: string;
  unicodeSource: string;
  fontOrEngine: string;
  svgFile: string;
  duplicateOf: string;
  siteMatches: { id: string; name: string; char: string; ids: string; matchKind: string }[];
  missingParts: string[];
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function main() {
  console.log('1) Loading IDS.TXT + IDS-UCS-Ext-J.txt + GlyphWiki dump...');
  const idsDb = await loadBabelStoneIds(path.join(CACHE, 'IDS.TXT'));
  const idx = new EnhancedIdsIndex();
  for (const [ids, list] of idsDb.exact) {
    for (const c of list) idx.add(ids, c.char, c.codepoint, 'Unicode-16');
  }

  const extjFile = path.join(CACHE, 'IDS-UCS-Ext-J.txt');
  if (fs.existsSync(extjFile)) {
    for (const line of fs.readFileSync(extjFile, 'utf8').split(/\r?\n/)) {
      if (!line || line.startsWith(';')) continue;
      const parts = line.split('\t');
      if (parts.length < 3) continue;
      const cp = parts[0].trim();
      const ch = parts[1].trim();
      for (let i = 2; i < parts.length; i++) {
        const seq = parts[i].trim().replace(/&[^;]+;/g, '');
        if (seq && seq !== ch) idx.add(seq, ch, cp, 'Unicode-17-ExtJ');
      }
    }
  }

  const dump = await loadGlyphWikiDump(path.join(CACHE, 'dump_newest_only.txt'));

  // Load existing site huizi.json for comparison
  const siteJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/huizi/huizi.json'), 'utf8')) as { entries: HuiziEntry[] };
  const siteForms: { id: string; name: string; deity: string; char: string; ids: string }[] = [];
  for (const e of siteJson.entries) {
    siteForms.push({ id: e.id, name: e.name, deity: e.deity, char: e.char ?? '', ids: e.ids ?? '' });
    for (const a of e.alt_forms ?? []) {
      siteForms.push({ id: `${e.id}·${a.label}`, name: `${e.name}（${a.label}）`, deity: e.deity, char: a.char ?? '', ids: a.ids ?? '' });
    }
  }

  const items = JSON.parse(fs.readFileSync(path.join(FILES_DIR, '组字式清单.json'), 'utf8')) as RawItem[];
  fs.mkdirSync(SVG_DIR, { recursive: true });

  console.log(`2) Resolving ${items.length} huizi entries...`);
  const results: ResultItem[] = [];
  const uniTasks: { id: string; char: string; out: string }[] = [];
  const seenKey = new Map<string, string>();

  for (const it of items) {
    const id = it['编号'];
    const rawIds = it['组字式'];
    const stdIds = SPECIAL_IDS[id] ?? rawIds.replace(/[()]/g, '');
    const ast = parseIds(stdIds);
    if (!ast) throw new Error(`无法解析组字式 ${id}: ${rawIds} -> ${stdIds}`);

    const cands = idx.resolveCandidates(ast);
    const best = cands[0] ?? null;
    const svgRel = `svg/${id}.svg`;
    const svgAbs = path.join(SVG_DIR, `${id}.svg`);

    const dedupKey = best ? `U:${best.cp}` : `I:${stdIds}`;
    const duplicateOf = seenKey.get(dedupKey) ?? '';
    if (!duplicateOf) seenKey.set(dedupKey, id);

    // Match against existing site huizi.json
    const siteMatches: ResultItem['siteMatches'] = [];
    for (const sf of siteForms) {
      if (best && sf.char && sf.char === best.char) {
        siteMatches.push({ id: sf.id, name: sf.name, char: sf.char, ids: sf.ids, matchKind: '同码位' });
      } else if (sf.ids && (sf.ids === stdIds || normForLookup(sf.ids) === normForLookup(stdIds))) {
        siteMatches.push({ id: sf.id, name: sf.name, char: sf.char, ids: sf.ids, matchKind: '同组字式' });
      }
    }

    if (best) {
      uniTasks.push({ id, char: best.char, out: svgAbs });
      results.push({
        id,
        imgIndex: it['图片序号'],
        imgFile: it['图片文件'].replace(/\\/g, '/'),
        imgName: it['图片名称'],
        note: it['备注'],
        status: it['状态'],
        rawIds,
        stdIds,
        kageIds: '',
        method: 'unicode',
        char: best.char,
        codepoint: best.cp,
        unicodeSource: best.source,
        fontOrEngine: '',
        svgFile: svgRel,
        duplicateOf,
        siteMatches,
        missingParts: [],
      });
    } else {
      const collapsedAst = idx.collapseForKage(ast, dump);
      results.push({
        id,
        imgIndex: it['图片序号'],
        imgFile: it['图片文件'].replace(/\\/g, '/'),
        imgName: it['图片名称'],
        note: it['备注'],
        status: it['状态'],
        rawIds,
        stdIds,
        kageIds: idsToString(collapsedAst),
        method: 'kage',
        char: '',
        codepoint: '',
        unicodeSource: '',
        fontOrEngine: 'Kage Mincho (GlyphWiki)',
        svgFile: svgRel,
        duplicateOf,
        siteMatches,
        missingParts: [],
      });
    }
  }

  console.log(`3) Extracting ${uniTasks.length} Unicode glyphs via Jigmo fonts...`);
  const py = spawnSync('python', ['-I', path.join(__dirname, 'chars2svg.py')], {
    input: JSON.stringify(uniTasks),
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  if (py.status !== 0) {
    throw new Error(`chars2svg.py failed: ${py.stderr}`);
  }
  const pyRes = JSON.parse(py.stdout) as { ok: { id: string; font: string }[]; missing: string[] };
  const fontById = new Map(pyRes.ok.map((x) => [x.id, x.font]));
  const missingFontIds = new Set(pyRes.missing);
  if (missingFontIds.size > 0) {
    console.log('   Unicode chars missing in Jigmo, falling back to Kage:', [...missingFontIds].join(', '));
  }

  console.log('4) Composing remaining glyphs with enhanced Kage engine...');
  const kage = createMinchoKage();
  const registered = new Set<string>();
  const bounds = new Map<string, Box>();

  let kageCount = 0;
  let missingCount = 0;

  for (const r of results) {
    if (r.method === 'unicode' && !missingFontIds.has(r.id)) {
      r.fontOrEngine = `${fontById.get(r.id)} (CC0)`;
      continue;
    }
    if (missingFontIds.has(r.id)) {
      r.method = 'kage';
      r.fontOrEngine = 'Kage Mincho (Jigmo缺字回退)';
      const ast = parseIds(r.stdIds)!;
      r.kageIds = idsToString(idx.collapseForKage(ast, dump));
    }
    const ast = parseIds(r.kageIds || r.stdIds)!;
    const { kageData, missing } = composeEnhancedKage(ast, dump, bounds);
    r.missingParts = missing;
    if (missing.length > 0) {
      missingCount++;
      console.log(`   [MISSING] ${r.id} ${r.imgName} (${r.kageIds}): missing ${missing.join(', ')}`);
    }
    const svg = renderKageToSvg(kage, kageData, dump, registered, `${r.id} ${r.imgName} ${r.stdIds}`);
    fs.writeFileSync(path.join(FILES_DIR, r.svgFile), svg, 'utf8');
    kageCount++;
  }

  const uniCount = results.filter((r) => r.method === 'unicode').length;
  console.log(`Done! Total: ${results.length} | Unicode (Jigmo): ${uniCount} | Kage: ${kageCount} | Missing parts: ${missingCount}`);

  // Write result.json
  fs.writeFileSync(path.join(FILES_DIR, 'result.json'), `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    summary: {
      total: results.length,
      unique: results.filter((r) => !r.duplicateOf).length,
      unicode: uniCount,
      kage: kageCount,
      missingParts: missingCount,
      siteMatched: results.filter((r) => r.siteMatches.length > 0).length,
    },
    entries: results,
  }, null, 2)}\n`, 'utf8');

  // Write preview.html
  const rowsHtml = results.map((r) => {
    const svgContent = fs.readFileSync(path.join(FILES_DIR, r.svgFile), 'utf8');
    const siteTag = r.siteMatches.length > 0
      ? r.siteMatches.map((m) => `<span class="badge site">${escapeHtml(m.id)} ${escapeHtml(m.name)} (${escapeHtml(m.matchKind)})</span>`).join(' ')
      : `<span class="badge new">本站未收 / 结构不同</span>`;
    const methodBadge = r.method === 'unicode'
      ? `<span class="badge uni">Unicode ${escapeHtml(r.codepoint)}</span> <span class="uni-char">${escapeHtml(r.char)}</span>`
      : `<span class="badge kage">Kage 组字</span>`;
    const dupBadge = r.duplicateOf ? `<span class="badge dup">同 ${escapeHtml(r.duplicateOf)}</span>` : '';
    const missBadge = r.missingParts.length ? `<span class="badge err">缺部件: ${escapeHtml(r.missingParts.join('、'))}</span>` : '';
    const idsLine = r.rawIds === r.stdIds
      ? `<code>${escapeHtml(r.rawIds)}</code>`
      : `<code>${escapeHtml(r.rawIds)}</code> → <code>${escapeHtml(r.stdIds)}</code>`;
    const kageLine = r.kageIds && r.kageIds !== r.stdIds ? `<div class="sub">归约：<code>${escapeHtml(r.kageIds)}</code></div>` : '';

    return `<tr data-method="${r.method}" data-site="${r.siteMatches.length ? 'yes' : 'no'}" data-dup="${r.duplicateOf ? 'yes' : 'no'}">
      <td class="col-id"><strong>${escapeHtml(r.id)}</strong><div class="sub">${escapeHtml(r.imgName)}${r.note ? `<br>${escapeHtml(r.note)}` : ''}</div>${dupBadge}</td>
      <td class="col-img"><img src="${encodeURI(r.imgFile)}" alt="${escapeHtml(r.imgName)}" loading="lazy" onclick="window.open(this.src)"></td>
      <td class="col-svg"><div class="svg-box">${svgContent}</div></td>
      <td class="col-info">
        <div>${methodBadge} ${missBadge}</div>
        <div class="sub">${escapeHtml(r.fontOrEngine)}${r.unicodeSource ? ` · ${escapeHtml(r.unicodeSource)}` : ''}</div>
        <div class="ids-line">${idsLine}</div>
        ${kageLine}
        <div class="site-line">${siteTag}</div>
      </td>
    </tr>`;
  }).join('\n');

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>常用讳字 SVG 生成对照审校表（111 条）</title>
<style>
  :root { --bg: #faf8f4; --card: #fff; --fg: #1f1b16; --muted: #6e655a; --border: #e5ded2; --accent: #9b2c2c; }
  body.dark { --bg: #171513; --card: #221f1c; --fg: #ede6da; --muted: #a69c8e; --border: #36312b; --accent: #e06c6c; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 20px; background: var(--bg); color: var(--fg); font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; }
  header { position: sticky; top: 0; z-index: 10; background: var(--bg); padding: 12px 0 14px; border-bottom: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
  h1 { margin: 0; font-size: 20px; }
  .stats { font-size: 13px; color: var(--muted); }
  .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  button { padding: 6px 12px; border-radius: 6px; border: 1px solid var(--border); background: var(--card); color: var(--fg); cursor: pointer; font-size: 13px; }
  button.active { background: var(--accent); color: #fff; border-color: var(--accent); }
  table { width: 100%; border-collapse: collapse; margin-top: 16px; background: var(--card); border-radius: 8px; overflow: hidden; }
  th, td { border-bottom: 1px solid var(--border); padding: 10px 12px; text-align: left; vertical-align: middle; }
  th { font-size: 13px; color: var(--muted); background: rgba(0,0,0,0.02); }
  .col-id { width: 140px; }
  .col-img { width: 180px; }
  .col-img img { max-width: 160px; max-height: 110px; border-radius: 4px; cursor: zoom-in; background: #000; display: block; }
  .col-svg { width: 110px; }
  .svg-box { width: 88px; height: 88px; border: 1px dashed var(--border); border-radius: 6px; display: flex; align-items: center; justify-content: center; padding: 4px; }
  .svg-box svg { width: 100%; height: 100%; display: block; }
  .sub { font-size: 12px; color: var(--muted); margin-top: 4px; }
  .ids-line { margin-top: 6px; font-size: 13px; }
  .site-line { margin-top: 6px; }
  code { background: rgba(128,128,128,0.12); padding: 1px 5px; border-radius: 4px; font-family: "Segoe UI Symbol", "Noto Sans CJK SC", monospace; }
  .badge { display: inline-block; font-size: 11px; padding: 2px 6px; border-radius: 4px; font-weight: 600; }
  .badge.uni { background: #e6f4ea; color: #137333; }
  .badge.kage { background: #e8f0fe; color: #1967d2; }
  .badge.site { background: #fef7e0; color: #b06000; }
  .badge.new { background: rgba(128,128,128,0.12); color: var(--muted); font-weight: 400; }
  .badge.dup { background: #f3e8fd; color: #7627bb; margin-top: 4px; }
  .badge.err { background: #fce8e6; color: #c5221f; }
  .uni-char { font-size: 20px; margin-left: 6px; vertical-align: middle; }
  tr.hidden { display: none; }
</style>
</head>
<body>
<header>
  <div>
    <h1>常用讳字 SVG 对照审校表</h1>
    <div class="stats">共 ${results.length} 条（去重 ${results.filter((r) => !r.duplicateOf).length} 个独立字形）· Unicode 整字 ${uniCount} 条 · Kage 组字 ${kageCount} 条 · 缺部件 ${missingCount} 条 · 本站已有同码/同式 ${results.filter((r) => r.siteMatches.length > 0).length} 条</div>
  </div>
  <div class="controls">
    <button class="active" onclick="filterRows('all', this)">全部 (${results.length})</button>
    <button onclick="filterRows('unicode', this)">Unicode 整字 (${uniCount})</button>
    <button onclick="filterRows('kage', this)">Kage 组字 (${kageCount})</button>
    <button onclick="filterRows('site', this)">本站已有 (${results.filter((r) => r.siteMatches.length > 0).length})</button>
    <button onclick="filterRows('new', this)">本站未收/差异 (${results.filter((r) => r.siteMatches.length === 0).length})</button>
    <button onclick="document.body.classList.toggle('dark')">切换深浅色</button>
  </div>
</header>
<table>
  <thead>
    <tr><th>编号 / 名称</th><th>原图（点击放大）</th><th>生成的 SVG</th><th>来源 / 码位 / 组字式 / 本站对比</th></tr>
  </thead>
  <tbody>
    ${rowsHtml}
  </tbody>
</table>
<script>
function filterRows(mode, btn) {
  document.querySelectorAll('.controls button').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  document.querySelectorAll('tbody tr').forEach(tr => {
    let show = true;
    if (mode === 'unicode') show = tr.dataset.method === 'unicode';
    else if (mode === 'kage') show = tr.dataset.method === 'kage';
    else if (mode === 'site') show = tr.dataset.site === 'yes';
    else if (mode === 'new') show = tr.dataset.site === 'no';
    tr.classList.toggle('hidden', !show);
  });
}
</script>
</body>
</html>`;

  fs.writeFileSync(path.join(FILES_DIR, 'preview.html'), html, 'utf8');
  console.log(`Outputs written to:\n  ${SVG_DIR}\n  ${path.join(FILES_DIR, 'result.json')}\n  ${path.join(FILES_DIR, 'preview.html')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
