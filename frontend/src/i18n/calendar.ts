/**
 * 道历用语的三种写法。约定：农历日期、干支、节气、节日与神仙圣诞名在英文界面里仍写中文，旁附英文；
 * 繁体界面转成繁体字形；简体照旧。
 *
 *   zhName('立春')      简「立春」 繁「立春」 英「立春 Start of Spring」（names.ts）
 *   lunarText(l)        简「闰四月初七」 繁「閏四月初七」 英「闰四月初七 (leap 4th month, day 7)」
 *   gzText(i)           简「甲子」 英「甲子 jiazi」
 *
 * 名目的英文写在 en.json（键为中文名，下面用 msg() 登记，npm run i18n 能收到）。
 */
import { BRANCHES, lunarDayName, lunarMonthName, ganzhi, STEMS, type LunarDate } from '../lib/calendar';
import type { Mark } from '../lib/daoli';
import type { ItemTr } from './data';
import { zhName, zhOnly } from './names';
import { getLang, msg } from '.';
export { zhName, zhOnly, enGloss } from './names';

/** 节气、节日、月相等名目：登记在此，en.json 里给英文，zh-Hant.json 自动转繁体 */
export const CAL_NAMES = [
  // 二十四节气（从小寒起）
  msg('小寒'), msg('大寒'), msg('立春'), msg('雨水'), msg('惊蛰'), msg('春分'), msg('清明'), msg('谷雨'),
  msg('立夏'), msg('小满'), msg('芒种'), msg('夏至'), msg('小暑'), msg('大暑'), msg('立秋'), msg('处暑'),
  msg('白露'), msg('秋分'), msg('寒露'), msg('霜降'), msg('立冬'), msg('小雪'), msg('大雪'), msg('冬至'),
  // 三元、五腊、三会、四始与其他名目（lib/daoli.ts marksOf 的 label）
  msg('上元'), msg('中元'), msg('下元'),
  msg('天腊'), msg('地腊'), msg('道德腊'), msg('民岁腊'), msg('王侯腊'),
  msg('上会'), msg('中会'), msg('下会'), msg('四始'), msg('本命日'), msg('甲子'), msg('庚申'), msg('十直斋'),
  // 月相
  msg('朔'), msg('蛾眉月'), msg('上弦'), msg('盈凸月'), msg('望'), msg('亏凸月'), msg('下弦'), msg('残月'),
];

/** 繁体界面里日期用字：只有这几个字简繁不同 */
const HANT: Record<string, string> = { 闰: '閏', 腊: '臘' };
const hant = (s: string) => s.replace(/[闰腊]/g, (c) => HANT[c]);

const ORD = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
/** 农历月的英文：「12th month」「leap 4th month」 */
export const monthEn = (l: Pick<LunarDate, 'month' | 'leap'>) => `${l.leap ? 'leap ' : ''}${ORD(l.month)} month`;

/** 农历月名（正月、闰四月）：繁体转字形；英文界面附英文 */
export function monthText(l: Pick<LunarDate, 'month' | 'leap'>, opts: { gloss?: boolean } = {}): string {
  const zh = lunarMonthName(l);
  const lang = getLang();
  if (lang === 'zh-Hant') return hant(zh);
  if (lang === 'en' && opts.gloss !== false) return `${zh} (${monthEn(l)})`;
  return zh;
}

/** 农历月日（十一月初七）：英文界面附「(11th month, day 7)」 */
export function lunarText(l: Pick<LunarDate, 'month' | 'leap' | 'day'>, opts: { gloss?: boolean; sep?: string } = {}): string {
  const zh = lunarMonthName(l) + (opts.sep ?? '') + lunarDayName(l.day);
  const lang = getLang();
  if (lang === 'zh-Hant') return hant(zh);
  if (lang === 'en' && opts.gloss !== false) return `${zh} (${monthEn(l)}, day ${l.day})`;
  return zh;
}
/** 只要英文说明（另起一行写在中文下面时用）；非英文界面为空串 */
export const lunarGloss = (l: Pick<LunarDate, 'month' | 'leap' | 'day'>) => (getLang() === 'en' ? `${monthEn(l)}, day ${l.day}` : '');

const STEM_PY = ['jia', 'yi', 'bing', 'ding', 'wu', 'ji', 'geng', 'xin', 'ren', 'gui'];
const BRANCH_PY = ['zi', 'chou', 'yin', 'mao', 'chen', 'si', 'wu', 'wei', 'shen', 'you', 'xu', 'hai'];
/** 干支的拼音：甲子 → jiazi */
export const gzPinyin = (i: number) => STEM_PY[((i % 10) + 10) % 10] + BRANCH_PY[((i % 12) + 12) % 12];
/** 干支：英文界面「甲子 jiazi」，中文界面原样（干支简繁同形） */
export const gzText = (i: number) => (getLang() === 'en' ? `${ganzhi(i)} ${gzPinyin(i)}` : ganzhi(i));

/** 时辰：子时 → 英文界面「子时 zi hour」 */
export const shichenText = (k: number) => {
  const zh = '子丑寅卯辰巳午未申酉戌亥'[k] + '时';
  const lang = getLang();
  if (lang === 'en') return `${zh} ${BRANCH_PY[k]} hour`;
  return lang === 'zh-Hant' ? zh.replace('时', '時') : zh;
};

/** 干支文字（如「戊子」）：英文界面附拼音 */
export function gzTextOf(zh: string): string {
  if (getLang() !== 'en') return zh;
  const s = STEMS.indexOf(zh[0]);
  const b = BRANCHES.indexOf(zh[1]);
  return s < 0 || b < 0 ? zh : `${zh} ${STEM_PY[s]}${BRANCH_PY[b]}`;
}

/**
 * 某天的名目（lib/daoli.ts 的 Mark）：圣诞名取 shengdan 译本（繁体为繁体名，英文为「中文名 英文释名」），
 * 六戊日附干支拼音，其余按 zhName。short：英文只写中文（窄处用）。
 */
export function markText(m: Mark, sd: ItemTr, opts: { short?: boolean } = {}): string {
  const lang = getLang();
  if (m.item) {
    const tr = sd[m.item.id]?.name;
    if (lang === 'zh-Hant') return tr ?? m.item.name;
    if (lang === 'en' && tr && !opts.short) return `${m.item.name} ${tr}`;
    return m.item.name;
  }
  if (m.kind === 'wu') return gzTextOf(m.label);
  return opts.short ? zhOnly(m.label) : zhName(m.label);
}

/** 斋日规则名：繁体取译本，英文「中文 英文」 */
export function ruleTitle(r: { kind: string; title: string }, rt: ItemTr): string {
  const tr = rt[r.kind]?.title;
  const lang = getLang();
  if (lang === 'zh-Hant') return tr ?? r.title;
  if (lang === 'en' && tr) return `${r.title} ${tr}`;
  return r.title;
}
