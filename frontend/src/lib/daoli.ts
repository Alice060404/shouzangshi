/**
 * 道历：每天是什么斋日、节日、哪位神仙的圣诞。历法计算见 calendar.ts。
 * 斋日规则都据本站所收经文（data/daoli-rules.json 的 srcs，阅读页可查原文）；神仙圣诞经项目负责人核定（data/shengdan.json），
 * 网页只链逐条读过原文、确实载这个日子的出处（sources）。
 */
import rules from '../data/daoli-rules.json';
import data from '../data/shengdan.json';
import { dayGzIndex, ganzhi, lunarOf, termOf, type Term } from './calendar';

export interface Shengdan {
  id: string;
  month?: number;
  day?: number;
  term?: string;
  name: string;
  deity: string;
  /** 讳字的条目 id */
  huizi?: string;
  /** 相关经卷：[本站编号, 经名] */
  texts?: string[][];
  keys: string[];
  note?: string;
  /** 项目负责人核定过 */
  checked: boolean;
  /** 核定说明（项目负责人写） */
  basis?: string;
  /** 载这个日子的出处：[本站编号, 卷, 经名, 引文] */
  sources?: (string | number)[][];
  /** 本站没有的书，只列书名，如「明清《增补玉匣记》」 */
  refs?: string;
  /** 核定时所说与本站录文对不上的地方：[出处, 原因]（只在清单里列） */
  unverified?: string[][];
}

export const SHENGDAN = data.items as Shengdan[];

/** 圣诞的出处，转成与斋日规则一样的形式 */
export const sourcesOf = (s: Shengdan): Source[] =>
  (s.sources ?? []).map(([tid, juan, title, quote]) => ({ tid: String(tid), juan: Number(juan), title: String(title), quote: String(quote) }));

export type MarkKind = 'shengdan' | 'yuan' | 'la' | 'hui' | 'shi' | 'jie' | 'zhi' | 'jiazi' | 'gengshen' | 'benming' | 'wu';

export interface Mark {
  kind: MarkKind;
  /** 这一天的名目，如「天腊」「上元」「玉皇上帝圣诞」 */
  label: string;
  item?: Shengdan;
}

export interface Source {
  tid: string;
  juan: number;
  title: string;
  quote: string;
}

export interface Rule {
  kind: MarkKind;
  title: string;
  desc: string;
  srcs: Source[];
}

/** 各类斋日、节日的规则与出处（道历页「说明」按此顺序列出；服务器写给搜索引擎的 /daoli 正文也读这份） */
export const RULES: Rule[] = rules.rules.map((r) => ({
  kind: r.kind as MarkKind,
  title: r.title,
  desc: r.desc,
  srcs: r.srcs.map(([tid, juan, title, quote]) => ({ tid: String(tid), juan: Number(juan), title: String(title), quote: String(quote) })),
}));

export const RULE_OF = Object.fromEntries(RULES.map((r) => [r.kind, r])) as Record<MarkKind, Rule>;

const YUAN: Record<number, string> = { 1: '上元', 7: '中元', 10: '下元' };
const LA: Record<string, string> = { '1-1': '天腊', '5-5': '地腊', '7-7': '道德腊', '10-1': '民岁腊', '12-8': '王侯腊' };
const HUI: Record<string, string> = { '1-7': '上会', '7-7': '中会', '10-5': '下会' };
const BAJIE: Term[] = ['立春', '春分', '立夏', '夏至', '立秋', '秋分', '立冬', '冬至'];

/** 生年 → 本命干支序号（按农历年，春节前出生的算上一年） */
export const benmingOf = (birthYear: number) => (((birthYear - 4) % 60) + 60) % 60;

/** 某天的斋日、节日、圣诞，按重要程度排 */
export function marksOf(n: number, benming?: number | null): Mark[] {
  const l = lunarOf(n);
  const term = termOf(n);
  const gz = dayGzIndex(n);
  const md = `${l.month}-${l.day}`;
  const marks: Mark[] = [];
  for (const s of SHENGDAN) {
    if (s.term ? s.term === term : !l.leap && s.month === l.month && s.day === l.day) marks.push({ kind: 'shengdan', label: s.name, item: s });
  }
  if (!l.leap) {
    if (l.day === 15 && YUAN[l.month]) marks.push({ kind: 'yuan', label: YUAN[l.month] });
    if (LA[md]) marks.push({ kind: 'la', label: LA[md] });
    if (HUI[md]) marks.push({ kind: 'hui', label: HUI[md] });
    if (l.day === 1 && [1, 4, 7, 10].includes(l.month)) marks.push({ kind: 'shi', label: '四始' });
  }
  if (term && BAJIE.includes(term)) marks.push({ kind: 'jie', label: term });
  if (benming != null && gz === benming) marks.push({ kind: 'benming', label: '本命日' });
  if (gz === 0) marks.push({ kind: 'jiazi', label: '甲子' });
  if (gz === 56) marks.push({ kind: 'gengshen', label: '庚申' });
  const last = l.monthDays === 30 ? [28, 29, 30] : [27, 28, 29];
  if ([1, 8, 14, 15, 18, 23, 24, ...last].includes(l.day)) marks.push({ kind: 'zhi', label: '十直斋' });
  if (gz % 10 === 4) marks.push({ kind: 'wu', label: ganzhi(gz) });
  return marks;
}

/** 1–999 的汉字读法：319 → 三百一十九，用于「卷三百一十九」 */
export function cnNumber(n: number): string {
  const D = '〇一二三四五六七八九';
  if (n < 10) return D[n];
  if (n < 20) return '十' + (n % 10 ? D[n % 10] : '');
  if (n < 100) return D[Math.floor(n / 10)] + '十' + (n % 10 ? D[n % 10] : '');
  const rest = n % 100;
  return D[Math.floor(n / 100)] + '百' + (rest === 0 ? '' : rest < 10 ? '〇' + D[rest] : rest < 20 ? '一' + cnNumber(rest) : cnNumber(rest));
}

/** 算作「节日」的（近期列表、首页只列这些；十直、六戊天天有，不列） */
export const isFeast = (m: Mark) => !['zhi', 'wu', 'jiazi'].includes(m.kind);
