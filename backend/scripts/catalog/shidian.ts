/**
 * 项目负责人自行整理的识典古籍「道教部」书目（docs/gaps/file/道教部书目/道教部书目.json，不进 git），
 * 与本站经目比对：哪些本站没有收；本站「时代不详」的经，书目里有没有朝代可作线索。
 *
 * 书目的编号前缀标明出处：DZ 即《道藏》（与本站 DZ 编号一致），LSDZ 等是《道藏》的另一份目录
 * （经名、编号与 DZ 略有出入，朝代一律记作刊刻的明代），JYH、JYJ 是《道藏辑要》的两个版本，ZWDS 藏外道书，
 * ZHXDZ 中华续道藏，PC 与 Or.、LM 等是敦煌、吐鲁番写本；以上是据编号与内容推断的，不是识典古籍的说明。
 * 书目的朝代有明显的错：赵宋常记作「南朝宋」（谢守灏、苏辙），托名之作记作所托的时代（「东汉 託張良」），只能当线索。
 */
import { foldVariants } from '../../src/variants.js';

export interface ShidianBook {
  bookId: string;
  bookName: string;
  displayName: string;
  dynasty: string;
  authors: { name: string; dynasty: string; role: string }[];
  authorText: string;
  categoryPath: string;
  url: string;
}

/** 出处（据编号推断） */
export function sourceOf(b: Pick<ShidianBook, 'bookId' | 'bookName'>): string {
  const id = b.bookId;
  if (/^DZ\d/i.test(id)) return '道藏';
  if (/^(LSDZB?|DHYSB|GNDZ)\d/.test(id)) return '道藏（另一份目录）';
  if (/^JY[HJ]\d/.test(id)) return '道藏辑要';
  if (/^ZWDS\d/.test(id)) return '藏外道书';
  if (/^ZHXDZ\d/.test(id)) return '中华续道藏';
  if (/^PC\d/.test(id) || /^(P\.?Ch|Or\.|S\.|BD|Д[xх]|LM\d|Ot\.|Ch\.)/i.test(b.bookName)) return '敦煌吐鲁番写本';
  return '其他';
}

/** 写本、残卷前面的馆藏号：P.Ch.2728+2848、Or.8210/S.63、LM20-1456-17-13+LM20-1462-14-05 */
const SHELFMARK = /^(?:P\.?Ch\.?|Or\.|S\.|BD|Д[xх]|LM|Ot\.|Ch\.)[\w.\-\/]*(?:[+＋][\w.\-\/]+)*/i;
export const shelfmark = (name: string) => name.match(SHELFMARK)?.[0] ?? '';
export const withoutShelfmark = (name: string) => name.replace(SHELFMARK, '');

/** 比对用的经名：繁转简、异体归一、去标点与馆藏号；keepJuan=false 时连「卷第几」及其后一并去掉 */
export function titleKey(name: string, toS: (s: string) => string, keepJuan = false): string {
  let s = foldVariants(toS(name.replace(SHELFMARK, '')));
  s = s.replace(/[\s　·・,，、；;:：()（）《》〈〉「」[\]【】.\-—]/g, '');
  if (!keepJuan) s = s.replace(/卷(?:第)?[一二三四五六七八九十百上中下\d]+.*$/, '');
  // 繁简转换后仍分写的几对
  return s.replace(/[説]/g, '说').replace(/註/g, '注').replace(/祕/g, '秘').replace(/[錄録]/g, '录');
}

const bigrams = (s: string) => {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
  return m;
};
/** 经名相似度：二字组 Dice；一方包含另一方时按长度比加分 */
export function similarity(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const A = bigrams(a), B = bigrams(b);
  let n = 0;
  for (const [k, v] of A) n += Math.min(v, B.get(k) ?? 0);
  let s = (2 * n) / (a.length + b.length - 2);
  if (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))) s = Math.max(s, Math.min(a.length, b.length) / Math.max(a.length, b.length) + 0.2);
  return Math.min(s, 1);
}

/** 字数相同、只差一两个字（三涂／三途、玄錄／玄籙）：可能是同一部经的异写；经名短的差一字就可能是另一部书，不算 */
export function looksLikeVariant(a: string, b: string): boolean {
  if (a.length !== b.length || a.length < 8) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d <= (a.length >= 14 ? 2 : 1);
}

/** 书目的朝代 → 本站的粗分时代（与检索「朝代」筛选一致）；不详、其他返回空 */
export function eraOf(dynasty: string): string {
  const d = dynasty.trim();
  if (!d || /不详|其他/.test(d)) return '';
  const table: [RegExp, string][] = [
    [/^民国/, '民国'],
    [/^清/, '清'],
    [/^明/, '明'],
    [/^(金|元)/, '金元'],
    [/^(南朝|北朝|北魏|北齐|北周|东晋|西晋|晋|三国|魏|吴|蜀|南北朝)/, '魏晋南北朝'],
    [/^(北宋|南宋|宋)/, '宋'],
    [/^(隋|唐|五代)/, '隋唐五代'],
    [/^(东汉|西汉|汉|秦)/, '秦汉'],
    [/^(先秦|周|春秋|战国)/, '先秦'],
  ];
  for (const [re, era] of table) if (re.test(d)) return era;
  return '';
}

const SONG_DOUBT = '识典常把赵宋误作「南朝宋」，看撰者';
export const TUOMING = '托名，书目记的是所托的时代';
export const JIUTI = '旧题某人撰，未必可信';
const TUO_RE = /^(?:託名|託|托名|托)/;
const TI_RE = /^(?:舊題|旧题|題|题)|（傳）|\(傳\)/;

/** 书目朝代可疑之处 */
export function eraDoubt(b: ShidianBook): string[] {
  const out: string[] = [];
  if (/南朝宋/.test(b.dynasty)) out.push(SONG_DOUBT);
  if (b.authors.some((a) => TUO_RE.test(a.name))) out.push(TUOMING);
  else if (b.authors.some((a) => TI_RE.test(a.name) || /題|题/.test(a.role))) out.push(JIUTI);
  const ad = [...new Set(b.authors.map((a) => a.dynasty).filter((d) => d && !/不详|其他/.test(d)))];
  // 「战国」的书、「秦」的撰者（莊周、列禦寇）不算不一
  const same = (d: string) => eraOf(d) === eraOf(b.dynasty) || (d === '秦' && eraOf(b.dynasty) === '先秦');
  if (ad.some((d) => eraOf(d) && !same(d))) out.push(`撰者朝代（${ad.join('、')}）与书不一`);
  return out;
}

/** 收在明代所刊《道藏》《续道藏》里的经，书目记作清、民国的是错的（书目把一些经记作「民国」） */
export function tooLate(era: string, collection: string): boolean {
  return /正统道藏|万历续道藏/.test(collection) && (era === '清' || era === '民国');
}

const cleanName = (n: string) => n.replace(TUO_RE, '').replace(TI_RE, '').trim();
/** 书目的角色有「題陳摶」「纪述（原题）」这样的，只留动词 */
const cleanRole = (r: string, name: string) => (/[著撰]$/.test(name) ? '' : /^(?:題|题)/.test(r) ? '撰' : r.replace(/（原题）|\(原题\)/, ''));
const showDyn = (d?: string) => !!d && !/不详|其他|南朝宋/.test(d); // 「南朝宋」多为赵宋之误，不写给读者
/** 撰注者列表，同名只列一次：「郭象（西晋）注、成玄英（唐）疏」 */
function authorList(authors: ShidianBook['authors'], withDyn: 'paren' | 'prefix' = 'paren') {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of authors) {
    const name = cleanName(a.name);
    if (!name || /佚名|不著/.test(name) || seen.has(name)) continue;
    seen.add(name);
    const dyn = showDyn(a.dynasty) ? a.dynasty : '';
    out.push(withDyn === 'paren' ? `${name}${dyn ? `（${dyn}）` : ''}${cleanRole(a.role, name)}` : `${dyn}${name}${cleanRole(a.role, name)}`);
  }
  return out.join('、');
}

/**
 * 据书目条目给本站一部「时代不详」的经出主意：
 *   hint   建议时代（本站粗分）；托名、只有「南朝宋」、只有明刊《道藏》里不可能的清与民国、各条说法不一时为空
 *   doubts 给项目负责人看的存疑原因
 *   note   给读者看的时代说明（经目信息页显示）：托名、旧题、说法不一、待考的缘由；有建议但撰注者时代不一的列出撰注者
 */
export function eraAdvice(hits: ShidianBook[], collection: string): { hint: string; doubts: string[]; note: string } {
  if (!hits.length) return { hint: '', doubts: [], note: '' };
  // 「南朝宋」多半是赵宋之误：别的条目另有朝代时不算它；收在明刊《道藏》里却记作清、民国的，当误，也不算
  const late = hits.filter((b) => tooLate(eraOf(b.dynasty), collection));
  const sure = hits.filter((b) => !/南朝宋/.test(b.dynasty) && !late.includes(b));
  const eras = [...new Set(sure.map((b) => eraOf(b.dynasty)).filter(Boolean))];
  const doubts = [...new Set(sure.flatMap(eraDoubt))];
  const songOnly = hits.some((b) => /南朝宋/.test(b.dynasty)) && !sure.length;
  if (songOnly) doubts.push(SONG_DOUBT);
  if (late.length) doubts.push(`书目记作${[...new Set(late.map((b) => b.dynasty))].join('、')}，此经收在明刊《道藏》，当误`);
  if (eras.length > 1) doubts.unshift(`书目各条说法不一（${eras.join('、')}）`);
  // 托名（「託張良」）：书目记的是所托的时代，不给建议；旧题（「題劉向」）照给，另加说明
  const tuoming = doubts.includes(TUOMING);
  const hint = eras.length === 1 && !tuoming ? eras[0] : '';
  const sureAuthors = sure.flatMap((b) => b.authors);

  let note = '';
  if (eras.length > 1) {
    note = `成书时代说法不一，有${[...new Set(sure.map((b) => b.dynasty).filter((d) => eraOf(d)))].join('、')}诸说。`;
  } else if (tuoming) {
    note = `旧题${authorList(sureAuthors.filter((a) => TUO_RE.test(a.name)), 'prefix')}，系托名，成书时代待考。`;
  } else if (hint && doubts.includes(JIUTI)) {
    const ti = sureAuthors.filter((a) => TI_RE.test(a.name) || /題|题/.test(a.role));
    note = `旧题${authorList(ti, 'prefix')}，或系依托。`;
  } else if (songOnly) {
    const who = authorList(hits.flatMap((b) => b.authors));
    note = `成书时代待考（识典古籍书目作南朝宋，疑为赵宋之误${who ? `；撰注者${who}` : ''}）。`;
  } else if (!hint && late.length) {
    note = '成书时代待考。';
  } else if (hint && doubts.some((d) => d.startsWith('撰者朝代'))) {
    const who = authorList(sureAuthors);
    if (who.includes('、')) note = `撰注者时代不一：${who}。`;
  }
  return { hint, doubts, note };
}
