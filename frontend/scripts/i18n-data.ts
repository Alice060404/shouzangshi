/**
 * 说明数据的多语言版本（「关于本站」、栏目简介等长篇文字）：
 * 简体原件在 src/data/<name>.json；繁体 src/i18n/data/<name>.zh-Hant.json 由 npm run i18n 生成，英文 <name>.en.json 手写。
 * 译本与原件结构相同：同样的键、同样长的数组；不含汉字的字符串（id、链接目标、日期等）照抄原件；
 * 含汉字的字符串译出，其中 [文字](网址) 的网址与 {email} 等占位须与原件一致。原件的「说明」键是给维护者看的，译本不要。
 * npm run i18n（backend/scripts/i18n.ts）与 test/i18n.test.ts 共用这里的函数。
 */

/** 整份对译的说明数据：src/data/<name>.json（按条翻译的见文末 ITEM_DATA） */
export const DATA_NAMES = ['about', 'sections'] as const;
export type DataName = (typeof DATA_NAMES)[number];

const CJK = /[㐀-鿿\u{20000}-\u{3ffff}]/u;
const LINK_TARGET = /\]\(([^)]*)\)/g;

/** 只给维护者看的键，译本里去掉 */
export const DOC_KEY = '说明';

/** 逐个字符串套 conv（繁体转换），跳过链接网址；去掉「说明」 */
export function mapText(v: unknown, conv: (s: string) => string): unknown {
  if (typeof v === 'string') {
    if (!CJK.test(v)) return v;
    // 网址里的汉字（如 /daozang?q=清静）不转
    let out = '';
    let last = 0;
    for (const m of v.matchAll(LINK_TARGET)) {
      out += conv(v.slice(last, m.index)) + m[0];
      last = m.index! + m[0].length;
    }
    return out + conv(v.slice(last));
  }
  if (Array.isArray(v)) return v.map((x) => mapText(x, conv));
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).filter(([k]) => k !== DOC_KEY).map(([k, x]) => [k, mapText(x, conv)]));
  return v;
}

const linksOf = (s: string) => [...s.matchAll(LINK_TARGET)].map((m) => m[1]);
const holesOf = (s: string) => (s.match(/\{[a-z]+\}/g) ?? []).sort();

/** 译本与原件对不上的地方，逐条说明；空数组表示一致 */
export function compareShape(base: unknown, tr: unknown, where = ''): string[] {
  if (typeof base === 'string') {
    if (typeof tr !== 'string') return [`${where}：应为字符串`];
    if (!CJK.test(base)) return tr === base ? [] : [`${where}：不含汉字的值应照抄原件「${base}」`];
    const out: string[] = [];
    if (!tr.trim()) out.push(`${where}：空`);
    if (linksOf(base).join('\n') !== linksOf(tr).join('\n')) out.push(`${where}：链接网址与原件不同`);
    if (holesOf(base).join() !== holesOf(tr).join()) out.push(`${where}：占位与原件不同`);
    return out;
  }
  if (Array.isArray(base)) {
    if (!Array.isArray(tr)) return [`${where}：应为数组`];
    if (tr.length !== base.length) return [`${where}：原件 ${base.length} 项，译本 ${tr.length} 项`];
    return base.flatMap((x, i) => compareShape(x, tr[i], `${where}[${i}]`));
  }
  if (base && typeof base === 'object') {
    if (!tr || typeof tr !== 'object' || Array.isArray(tr)) return [`${where}：应为对象`];
    const b = Object.keys(base).filter((k) => k !== DOC_KEY);
    const t = Object.keys(tr);
    const out = [
      ...b.filter((k) => !t.includes(k)).map((k) => `${where}.${k}：缺`),
      ...t.filter((k) => !b.includes(k)).map((k) => `${where}.${k}：原件没有`),
    ];
    for (const k of b) if (t.includes(k)) out.push(...compareShape((base as never)[k], (tr as never)[k], `${where}.${k}`));
    return out;
  }
  return tr === base ? [] : [`${where}：应与原件相同`];
}

/**
 * 按条翻译的说明数据：原件里只有个别字段要译（经文引文、经名、编号等照原样），
 * 译本写成 { 条目 id: { 字段: 译文 } }，放在 src/i18n/data/<name>.<lang>.json，网页上逐条套在原件上。
 * fields：要译的字段；enSkip：英文界面照写中文的字段（不必译，如神名）。
 */
export interface ItemSpec {
  items: (d: never) => [id: string, item: Record<string, unknown>][];
  fields: string[];
  enSkip?: string[];
  /** 原文不在 src/data/<name>.json，而在数据库的 texts 表（{ texts: 行[] }）：由 npm run i18n 读库，测试里跳过与原文的对照 */
  fromDb?: boolean;
}
type Obj = Record<string, unknown>;
export const ITEM_DATA: Record<string, ItemSpec> = {
  // 三洞四辅各分组的短注
  groups: { items: ((d: { groups: Record<string, Obj> }) => Object.entries(d.groups)) as never, fields: ['short'] },
  // 道历斋日、节日规则
  'daoli-rules': { items: ((d: { rules: Obj[] }) => d.rules.map((r) => [String(r.kind), r])) as never, fields: ['title', 'desc'] },
  // 神仙圣诞：英文的 name 是英文释名，页面上中文名照写、旁附英文
  shengdan: { items: ((d: { items: Obj[] }) => d.items.map((r) => [String(r.id), r])) as never, fields: ['name', 'deity', 'basis', 'refs', 'note'], enSkip: ['deity'] },
  // 道韵曲目简介
  'bili-audio': { items: ((d: { items: Obj[] }) => d.items.map((r) => [String(r.id), r])) as never, fields: ['intro'] },
  // 道史：各栏名（line:全名 → full、short）、各期（p:id → name、span、lead）与各条大事；所据之书、本站经名、引文照原样
  daoshi: {
    items: ((d: { lines: string[][]; periods: (Obj & { events?: Obj[] })[] }) => [
      ...d.lines.map(([full, short]) => [`line:${full}`, { full, short }]),
      ...d.periods.map((p) => [`p:${p.id}`, p]),
      ...d.periods.flatMap((p) => (p.events ?? []).map((e) => [String(e.id), e])),
    ]) as never,
    fields: ['full', 'short', 'name', 'span', 'lead', 'year', 'reign', 'title', 'academic', 'tradition', 'doubt'],
  },
  // 经目页的提要与时代说明（数据库 texts 表，按本站编号）
  texts: { items: ((d: { texts: Obj[] }) => d.texts.map((r) => [String(r.id), r])) as never, fields: ['summary', 'dynasty_note'], fromDb: true },
};
export type ItemTr = Record<string, Record<string, string>>;

/** 原件里要译的文字：{ id: { 字段: 原文 } }（空字段不列） */
export function itemTexts(spec: ItemSpec, base: unknown): ItemTr {
  const out: ItemTr = {};
  for (const [id, item] of spec.items(base as never)) {
    const f: Record<string, string> = {};
    for (const k of spec.fields) if (typeof item[k] === 'string' && CJK.test(item[k] as string)) f[k] = item[k] as string;
    if (Object.keys(f).length) out[id] = f;
  }
  return out;
}

/** 按条翻译的译本与原件对不上的地方 */
export function compareItems(spec: ItemSpec, base: unknown, tr: ItemTr, lang: string): string[] {
  const want = itemTexts(spec, base);
  const skip = lang === 'en' ? (spec.enSkip ?? []) : [];
  const out: string[] = [];
  for (const [id, f] of Object.entries(want))
    for (const [k, s] of Object.entries(f)) {
      if (skip.includes(k)) continue;
      const v = tr[id]?.[k];
      if (!v?.trim()) out.push(`${id}.${k}：缺`);
      else {
        if (linksOf(s).join('\n') !== linksOf(v).join('\n')) out.push(`${id}.${k}：链接网址与原件不同`);
        if (holesOf(s).join() !== holesOf(v).join()) out.push(`${id}.${k}：占位与原件不同`);
      }
    }
  for (const [id, f] of Object.entries(tr))
    for (const k of Object.keys(f)) if (!want[id]?.[k]) out.push(`${id}.${k}：原件没有`);
  return out;
}
