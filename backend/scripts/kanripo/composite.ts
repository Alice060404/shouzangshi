/**
 * 漢籍リポジトリ组字式中 kanripoIds 表达不了的写法（「+」「@」）的求解。
 *
 * 写法（与 CBETA 组字式相同）：
 *   A*B 左右、A/B 上下、A-B 去掉部件、A-B+C 把部件 B 换成 C、A+B 两部件相合（位置未注明）、A@B A 包住 B；
 *   ○@X / X@○ 是圈起来的字（圈字），□@X 是框起来的字；括号分组；不加运算符连写的几个字是一串文字。
 *   优先级：「-」最高，其次「+」「@」，再次「*」，「/」最低。
 *
 * 结果写成本站标记（数据规范 §5、§8）：组字式 [⿰口⿱宀血]、现成的字、圈字 [圈:神]、框字 [框:註]。
 * 换部件、包围要查字的结构（BabelStone IDS），所以不在转换时现算：由 npm run kanripo:composites
 * 算好写进 composites.tsv，转换程序只查表，结果不随本机缓存变化。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { idsToString, lookupUnicodeCandidates, parseIds, replaceComponent, type IdsDatabase, type IdsNode } from '../glyphs/lib.js';

/* ---------- 解析 ---------- */

export type CNode =
  | { t: 'ch'; c: string }
  | { t: 'seq'; items: CNode[] } // 连写的几个字
  | { t: 'bin'; op: '-' | '+' | '@'; a: CNode; b: CNode | null }
  | { t: 'join'; op: '*' | '/'; parts: CNode[] };

const OPS = new Set(['*', '/', '-', '+', '@', '(', ')']);

export function parseComposite(expr: string): CNode | null {
  const cs = [...expr];
  let i = 0;
  let bad = false;
  const atom = (): CNode | null => {
    const c = cs[i];
    if (c === undefined) return null;
    if (c === '(') {
      i++;
      const v = vert();
      if (cs[i] !== ')') return (bad = true), null;
      i++;
      return v;
    }
    if (OPS.has(c) || c === '~' || c === '_' || /\s/.test(c)) return null;
    i++;
    return { t: 'ch', c };
  };
  const seq = (): CNode | null => {
    const items: CNode[] = [];
    for (let a = atom(); a; a = atom()) items.push(a);
    if (!items.length) return null;
    return items.length === 1 ? items[0] : { t: 'seq', items };
  };
  const minus = (): CNode | null => {
    let a = seq();
    while (a && cs[i] === '-') {
      i++;
      const b = seq();
      if (!b) return (bad = true), null;
      a = { t: 'bin', op: '-', a, b };
    }
    return a;
  };
  const plus = (): CNode | null => {
    let a = minus();
    while (a && (cs[i] === '+' || cs[i] === '@')) {
      const op = cs[i++] as '+' | '@';
      const b = minus(); // 「○@」后面可以为空
      if (!b && op === '+') return (bad = true), null;
      a = { t: 'bin', op, a, b };
    }
    return a;
  };
  const join = (op: '*' | '/', next: () => CNode | null) => (): CNode | null => {
    const parts = [next()];
    while (parts.at(-1) && cs[i] === op) {
      i++;
      parts.push(next());
    }
    if (parts.some((p) => !p)) return (bad = true), null;
    return parts.length === 1 ? parts[0] : { t: 'join', op, parts: parts as CNode[] };
  };
  const horiz = join('*', plus);
  const vert: () => CNode | null = join('/', horiz);
  const out = vert();
  return !bad && out && i === cs.length ? out : null;
}

/* ---------- 求解 ---------- */

export type Resolved =
  | { kind: 'ids'; ids: string } // 组字式（可能是单字）
  | { kind: 'text'; text: string } // 现成的一串字
  | { kind: 'quan'; text: string } // 圈字
  | { kind: 'kuang'; text: string }; // 框字

export interface CompositeResult {
  /** 写进正文的标记；null 表示求不出 */
  markup: string | null;
  /** 需要人看一眼：换部件要往下拆才找到、两部件相合按 Unicode 猜出的字 */
  review: boolean;
  /** 说明（求不出的原因或怎么求出的） */
  note: string;
}

export interface ResolveCtx {
  charIds: Map<string, string[]>;
  db: IdsDatabase;
}

const CIRCLES = new Set(['○', '◯', '〇']);
const SQUARES = new Set(['□', '◻']);
/** 圈里的符号就是现成的带圈符号 */
const CIRCLED_SYMBOL: Record<string, string> = { '・': '⊙', '丶': '⊙', '·': '⊙', '－': '⊖', '+': '⊕' };
/** 常见外框 → 包围组字符 */
const ENCLOSE_OP: Record<string, string> = {
  門: '⿵', 门: '⿵', 冂: '⿵', 鬥: '⿵', 凵: '⿶', 匚: '⿷', 匸: '⿷', 囗: '⿴', 口: '⿴',
  气: '⿹', 勹: '⿹', 戈: '⿹', 弋: '⿹', 厂: '⿸', 广: '⿸', 疒: '⿸', 尸: '⿸', 户: '⿸', 戶: '⿸',
  虍: '⿸', 辶: '⿺', 廴: '⿺', 走: '⿺', 是: '⿺', 鬼: '⿺', 麥: '⿺', 毛: '⿺',
};
const ENCLOSING = ['⿴', '⿵', '⿶', '⿷', '⿸', '⿹', '⿺'];

class Fail extends Error {}
function fail(why: string): never {
  throw new Fail(why);
}

/** 一串纯文字（连写的字或单字）；不是则返回 null */
function textOf(n: CNode | null): string | null {
  if (!n) return '';
  if (n.t === 'ch') return n.c;
  if (n.t === 'seq') {
    const parts = n.items.map(textOf);
    return parts.every((p) => p !== null) ? parts.join('') : null;
  }
  return null;
}

/** 最常见的包围组字符：先查外框表，再看 IDS 库里以这个部件包外框的字 */
function encloseOp(outer: string, ctx: ResolveCtx): string | null {
  if (ENCLOSE_OP[outer]) return ENCLOSE_OP[outer];
  const tally = new Map<string, number>();
  for (const key of ctx.db.exact.keys()) {
    const op = key[0];
    if (ENCLOSING.includes(op) && [...key][1] === outer) tally.set(op, (tally.get(op) ?? 0) + 1);
  }
  const best = [...tally].sort((x, y) => y[1] - x[1])[0];
  return best ? best[0] : null;
}

export function resolveComposite(expr: string, ctx: ResolveCtx): CompositeResult {
  const ast = parseComposite(expr);
  if (!ast) return { markup: null, review: false, note: '写法残缺或有不认识的符号（如 ~ _），无法解析' };
  let review = false;
  const notes: string[] = [];

  const ids = (n: CNode): IdsNode => {
    const r = res(n);
    if (r.kind === 'ids') return parseIds(r.ids) ?? fail(`内部错误：${r.ids}`);
    if (r.kind === 'text' && [...r.text].length === 1) return { type: 'char', ch: r.text };
    return fail('部件里有圈字、框字或一串字，不能再组字');
  };
  const charOf = (n: CNode): string => (n.t === 'ch' ? n.c : fail('要换掉或去掉的部件须是单字'));

  const res = (n: CNode): Resolved => {
    switch (n.t) {
      case 'ch':
        // ⬤ 是录入时没认出的字：拿它当部件的组字式没有意义，交人工看
        if (n.c === '⬤') fail('部件里有录入时没认出的字（⬤），要看影印本');
        return { kind: 'ids', ids: n.c };
      case 'seq': {
        const t = textOf(n);
        return t !== null ? { kind: 'text', text: t } : fail('连写的部分里有组字，无法确定位置');
      }
      case 'join': {
        const parts = n.parts.map(ids);
        const two = n.op === '*' ? '⿰' : '⿱';
        const three = n.op === '*' ? '⿲' : '⿳';
        let node: IdsNode;
        if (parts.length === 3) node = { type: 'op', op: three, children: parts };
        else node = parts.slice(0, -1).reduceRight<IdsNode>((acc, p) => ({ type: 'op', op: two, children: [p, acc] }), parts.at(-1)!);
        return { kind: 'ids', ids: idsToString(node) };
      }
      case 'bin': {
        if (n.op === '-') return { kind: 'ids', ids: `㇯${idsToString(ids(n.a))}${charOf(n.b!)}` };
        if (n.op === '@') {
          const a = textOf(n.a);
          const b = textOf(n.b);
          if (a !== null && CIRCLES.has(a)) {
            if (!b) return { kind: 'text', text: '○' };
            if (CIRCLED_SYMBOL[b]) return { kind: 'text', text: CIRCLED_SYMBOL[b] };
            return { kind: 'quan', text: b };
          }
          if (b !== null && CIRCLES.has(b) && a) return { kind: 'quan', text: a };
          if (a !== null && SQUARES.has(a) && b) return { kind: 'kuang', text: b };
          if (!n.b) fail('「@」后面缺内容');
          if (n.a.t !== 'ch') fail('外框不是单字，无法确定包围方式');
          const op = encloseOp(n.a.c, ctx) ?? fail(`不知道「${n.a.c}」怎么包住别的部件`);
          return { kind: 'ids', ids: idsToString({ type: 'op', op, children: [ids(n.a), ids(n.b!)] }) };
        }
        // 「+」：前面是「A-B」就是把 B 换成 C；否则是两部件相合，位置未注明
        if (n.a.t === 'bin' && n.a.op === '-') {
          const a = ids(n.a.a);
          const b = charOf(n.a.b!);
          const c = ids(n.b!);
          const r = replaceComponent(a, b, c, ctx.charIds) ?? fail(`在「${idsToString(a)}」的结构里找不到「${b}」`);
          if (!r.certain) {
            review = true;
            notes.push(`「${b}」要拆开下级部件才找到，可能换错位置`);
          }
          return { kind: 'ids', ids: idsToString(r.node) };
        }
        const a = idsToString(ids(n.a));
        const c = idsToString(ids(n.b!));
        const hits = new Map<string, string>();
        const shapes = new Set<string>();
        for (const op of ['⿰', '⿱', ...ENCLOSING])
          for (const s of [`${op}${a}${c}`, `${op}${c}${a}`])
            for (const h of lookupUnicodeCandidates(s, ctx.db)) {
              hits.set(h.char, `${h.char}（${s}）`);
              shapes.add(s);
            }
        // 几个字结构相同（如「一+一」是 二 与它的几个变体）：位置是确定的，按这个结构组字
        if (hits.size > 1 && shapes.size === 1) {
          review = true;
          notes.push(`两部件相合，按 Unicode 定为 ${[...shapes][0]}`);
          return { kind: 'ids', ids: [...shapes][0] };
        }
        if (hits.size !== 1) fail(hits.size ? `两部件相合可能是 ${[...hits.values()].join('、')}，无法确定` : '两部件相合，位置未注明，Unicode 里也找不到这样的字');
        review = true;
        notes.push(`两部件相合，按 Unicode 找到 ${[...hits.values()][0]}`);
        return { kind: 'text', text: [...hits.keys()][0] };
      }
    }
  };

  try {
    const r = res(ast);
    let markup: string;
    if (r.kind === 'quan') markup = `[圈:${r.text}]`;
    else if (r.kind === 'kuang') markup = `[框:${r.text}]`;
    else if (r.kind === 'text') markup = r.text;
    else {
      // 求出的组字式若 Unicode 已收，直接用那个字
      const hits = [...r.ids].length > 1 ? lookupUnicodeCandidates(r.ids, ctx.db).filter((h) => h.matchType === 'exact') : [];
      if (hits.length === 1) {
        notes.push(`即 ${hits[0].char}（${hits[0].codepoint}）`);
        markup = hits[0].char;
      } else markup = [...r.ids].length > 1 ? `[${r.ids}]` : r.ids;
    }
    return { markup, review, note: notes.join('；') };
  } catch (e) {
    if (e instanceof Fail) return { markup: null, review: false, note: e.message };
    throw e;
  }
}

/* ---------- 对照表 ---------- */

export const COMPOSITES_TSV = path.join(path.dirname(fileURLToPath(import.meta.url)), 'composites.tsv');

/** 读对照表：源文件写法 → 正文标记 */
export function loadComposites(file = COMPOSITES_TSV): Map<string, string> {
  const map = new Map<string, string>();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/).slice(1)) {
    const [expr, markup] = line.split('\t');
    if (expr && markup) map.set(expr, markup);
  }
  return map;
}
