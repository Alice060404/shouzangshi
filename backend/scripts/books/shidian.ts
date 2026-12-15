/**
 * 按识典编号整理的书（docs/gaps/file/<识典编号>_<经名>/book.json，与 docs/gaps/10-识典书目未收.csv「未收」对得上的）：
 * 自动分卷、本站编号分配、标点判断。转换见 ./convert.ts。
 */
import { foldVariants } from '../../src/variants.js';
import { similarity } from '../catalog/shidian.js';
import type { Book, VolumeConfig } from './lib.js';

/* ---------- 分卷 ---------- */

const NUM = '一二三四五六七八九十百〇零廿卅\\d';
/** 章名是卷名：「卷一」「卷之二」「卷第三」「初集卷一」「上清灵宝济度大成金书卷第一」「上卷」「卷上」「卷」 */
const JUAN_RE = new RegExp(`(?:^|^.{0,16}?)[卷巻](?:之|第)?[${NUM}]+(?![${NUM}首篇幅])|^[上中下][卷巻]$|^[卷巻][上中下首末]|^[卷巻]$`);
/** 「卷三终」是卷末题，「题郭天锡画卷三首」是诗题，都不是卷名 */
export const isJuanTitle = (t: string) => JUAN_RE.test(t.trim()) && !/[终終完]$/.test(t.trim());
/** 只有一个「卷」字、或「第 4 章」这样的，不是卷名 */
const junkTitle = (t: string) => /^[卷巻]$|^第\s*\d+\s*章$/.test(t.trim());
/** 「卷第二（二）」→「卷第二」：接续上一章的 */
const baseOf = (t: string) => t.trim().replace(/[（(][一二三四五六七八九十\d]+[)）]$/, '');
/** 比较接续用：去掉卷字之前的经名、异体归一（「上清靈寳…卷第二（二）」与「上清灵宝…卷第二」） */
const juanKey = (t: string) => foldVariants(baseOf(t)).replace(/^[^卷巻]*(?=[卷巻])/, '');
/** 第二章是「卷二」「卷之二」「卷第二」 */
const isJuan2 = (t: string) => /[卷巻](?:之|第)?[二2](?![十〇\d])/.test(t);
/** 序、目录之类，不会是卷一 */
const FRONT = /序|目[录錄録]|凡例|题辞|題辭|跋|提要/;

/** 卷名里的卷数：「卷第十二」→ 12，「卷一百零六」→ 106；上中下、没有数字的为 null */
export function juanNumber(t: string): number | null {
  const m = t.match(/[卷巻](?:之|第)?([一二三四五六七八九十百〇零廿卅\d]+)/);
  if (!m) return null;
  const s = m[1];
  if (/^\d+$/.test(s)) return Number(s);
  const D: Record<string, number> = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  // 「卷九九」「卷一〇八」：逐位读
  if (!/[十百廿卅]/.test(s)) return Number([...s].map((c) => D[c]).join(''));
  let n = 0, cur = 0;
  for (const c of s) {
    if (c in D) cur = D[c];
    else if (c === '十') (n += (cur || 1) * 10), (cur = 0);
    else if (c === '廿') (n += 20), (cur = 0);
    else if (c === '卅') (n += 30), (cur = 0);
    else if (c === '百') (n += (cur || 1) * 100), (cur = 0);
  }
  return n + cur;
}

/** 单卷字数超过这个数的，在分卷清单里标出来要看（库中现有最大的一卷约 7.7 万字） */
export const MAX_VOLUME_CHARS = 80000;

export interface VolumePlan {
  volumes: VolumeConfig[];
  /** 分卷依据（写进清单） */
  basis: string;
  /** 要项目负责人看的地方 */
  flags: string[];
}

const chapterChars = (c: Book['chapters'][number]) => c.blocks.reduce((n, b) => n + b.text.length, 0);

/** 卷名去掉开头的经名：「上清灵宝济度大成金书卷第一」→「卷第一」 */
function volumeTitle(t: string, bookTitle: string): string | undefined {
  const s = t.trim();
  if (junkTitle(s)) return undefined;
  // 卷字前面是经名（异体、一两字之差也算）的去掉
  const i = s.search(/[卷巻]/);
  const prefix = i > 0 ? s.slice(0, i) : '';
  if (prefix.length >= 2 && (foldVariants(bookTitle).includes(foldVariants(prefix)) || similarity(foldVariants(prefix), foldVariants(bookTitle)) >= 0.6)) return s.slice(i);
  return s;
}

/**
 * 自动分卷：
 * - 只有一章：一卷；章名是「卷一」之类或就是经名的删去，其余（如「威天」）留作标题；
 * - 有两章以上章名是卷名：卷名章各起一卷，后面不是卷名的章并入前一卷作 [题:]；第一个卷名章之前的章作卷首（000），
 *   但第一章是经名、第二章是「卷二」的，第一章就是卷一；「卷第二（二）」接续前一卷；
 * - 其余：整部书一卷，各章章名作 [题:]（第一章章名就是经名的删去）。
 */
export function planVolumes(book: Book, toS: (s: string) => string): VolumePlan {
  const chs = [...book.chapters].sort((a, b) => a.order - b.order);
  const bookTitle = toS(book.title.trim());
  const titles = chs.map((c) => toS(c.title.trim()));
  const fb = foldVariants(bookTitle);
  const isBookTitle = (t: string) => {
    const ft = foldVariants(t);
    return ft === fb || fb.startsWith(ft) || (ft.startsWith(fb) && !isJuanTitle(ft.slice(fb.length))) || (!isJuanTitle(t) && similarity(ft, fb) >= 0.6);
  };
  const flags: string[] = [];
  const total = chs.reduce((n, c) => n + chapterChars(c), 0);

  if (chs.length === 1) {
    const t = titles[0];
    const keepTitle = !(isJuanTitle(t) || isBookTitle(t));
    if (total > MAX_VOLUME_CHARS) flags.push(`只有一章，${total} 字`);
    return { volumes: [{ juan: 1, chapters: [chs[0].order], ...(keepTitle ? { keepTitle } : {}) }], basis: '只有一章', flags };
  }

  const juanIdx = titles.map((t, i) => (isJuanTitle(t) ? i : -1)).filter((i) => i >= 0);
  // 第一章不是序、目录，第二章是卷二：第一章即卷一（「历代神仙史 / 卷二 / 卷三」「合皂山志 / 卷二」）
  const firstIsJuan1 = juanIdx[0] === 1 && isJuan2(titles[1]) && !FRONT.test(titles[0]);
  if (juanIdx.length >= 2 || firstIsJuan1) {
    const volumes: VolumeConfig[] = [];
    let first = firstIsJuan1 ? 0 : juanIdx[0];
    if (first > 0) volumes.push({ juan: 0, title: first === 1 ? titles[0] : '卷首', chapters: chs.slice(0, first).map((c) => c.order) });
    let juan = 0;
    for (let i = first; i < chs.length; i++) {
      const t = titles[i];
      const cur = volumes[volumes.length - 1];
      if (i === first || isJuanTitle(t)) {
        // 接续：「卷第二（二）」紧跟「卷第二」
        if (cur && cur.juan > 0 && i !== first && baseOf(t) !== t && juanKey(t) === juanKey(titles[chs.findIndex((c) => c.order === cur.chapters[0])])) {
          cur.chapters.push(chs[i].order);
          (cur.dropTitle ??= []).push(chs[i].order);
          if (cur.title) cur.title = baseOf(cur.title);
          continue;
        }
        juan++;
        let vt = i === 0 && first === 0 && !isJuanTitle(t) ? titles[1].replace(/([卷巻](?:之|第)?)[二2]/, '$1一').replace(/^.*?([卷巻])/, '$1') : volumeTitle(t, bookTitle);
        if (vt === undefined) flags.push(`第 ${juan} 卷的章名是「${t}」，没有卷名`);
        volumes.push({ juan, ...(vt ? { title: vt } : {}), chapters: [chs[i].order] });
      } else cur.chapters.push(chs[i].order);
    }
    for (const v of volumes) {
      const n = v.chapters.reduce((s, o) => s + chapterChars(chs.find((c) => c.order === o)!), 0);
      if (n > MAX_VOLUME_CHARS) flags.push(`${v.juan === 0 ? '卷首' : `第 ${v.juan} 卷`} ${n} 字`);
    }
    // 卷名里的卷数跳号（「卷二」之后是「卷七」）：多半有些卷的章名没写成卷名，分卷靠不住
    const nums = volumes.filter((v) => v.juan > 0).map((v) => juanNumber(v.title ?? ''));
    const jumps = nums.flatMap((x, i) => (i > 0 && x !== null && nums[i - 1] !== null && x - nums[i - 1]! > 1 ? [`${volumes.find((v) => v.juan === i)!.title}→${volumes.find((v) => v.juan === i + 1)!.title}`] : []));
    if (jumps.length) flags.push(`卷数跳号（${jumps.slice(0, 3).join('、')}${jumps.length > 3 ? ` 等 ${jumps.length} 处` : ''}），可能有些卷的章名不是卷名`);
    const nonJuan = titles.length - juanIdx.length - (first === 0 && !isJuanTitle(titles[0]) ? 1 : 0) - first;
    return {
      volumes,
      basis: `章名是卷名的 ${juanIdx.length} 章各起一卷${first > 0 ? `，前 ${first} 章作卷首` : ''}${nonJuan > 0 ? `，另 ${nonJuan} 章并入前一卷作标题` : ''}`,
      flags,
    };
  }

  const keepTitle = !isBookTitle(titles[0]);
  if (total > MAX_VOLUME_CHARS) flags.push(`整部一卷 ${total} 字，${chs.length} 章，要不要分卷`);
  if (juanIdx.length === 1) flags.push(`只有一章章名像卷名（「${titles[juanIdx[0]]}」）`);
  return {
    volumes: [{ juan: 1, chapters: chs.map((c) => c.order), ...(keepTitle ? { keepTitle } : {}) }],
    basis: `章名不是卷名，整部一卷，${chs.length} 章作标题`,
    flags,
  };
}

/**
 * 分卷清单「改为（填）」的写法：
 *   一卷                              整部书一卷，各章作标题
 *   每章一卷                          一章一卷，卷名用章名
 *   0:序=1-2；1:卷上=3-5；2:卷下=6,7   逐卷写「卷序[:卷名]=章节序号」，章节序号可写范围；0 为卷首
 */
export function parseVolumeOverride(s: string, book: Book, toS: (s: string) => string): VolumeConfig[] {
  const chs = [...book.chapters].sort((a, b) => a.order - b.order);
  const t = s.trim();
  if (t === '一卷') return [{ juan: 1, chapters: chs.map((c) => c.order), keepTitle: true }];
  if (t === '每章一卷') return chs.map((c, i) => ({ juan: i + 1, ...(junkTitle(c.title) ? {} : { title: toS(c.title.trim()) }), chapters: [c.order] }));
  return t.split(/[；;]/).filter((x) => x.trim()).map((part) => {
    const m = part.trim().match(/^(\d+)(?:[:：]([^=＝]+))?[=＝]([\d,，\-–、 ]+)$/);
    if (!m) throw new Error(`${book.bookId}：看不懂分卷「${part}」`);
    const chapters = m[3].split(/[,，、 ]+/).filter(Boolean).flatMap((r) => {
      const [a, b] = r.split(/[-–]/).map(Number);
      return b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a];
    });
    return { juan: Number(m[1]), ...(m[2] ? { title: m[2].trim() } : {}), chapters };
  });
}

/** 分卷写成清单里的一格：「0 卷首（1-2）；1 卷一（3）」 */
export function describeVolumes(vs: VolumeConfig[]): string {
  const ranges = (xs: number[]) => {
    const out: string[] = [];
    for (let i = 0; i < xs.length; ) {
      let j = i;
      while (j + 1 < xs.length && xs[j + 1] === xs[j] + 1) j++;
      out.push(j > i ? `${xs[i]}-${xs[j]}` : String(xs[i]));
      i = j + 1;
    }
    return out.join(',');
  };
  return vs.map((v) => `${v.juan}${v.title ? ':' + v.title : ''}=${ranges(v.chapters)}`).join('；');
}

/* ---------- 编号 ---------- */

/** ZWDS0112c → [112, 'c']，按数字再按后缀排 */
const codeKey = (c: string) => {
  const m = c.match(/^([A-Z]+)(\d+)([a-z]*)/i);
  return m ? [m[1], Number(m[2]), m[3]] as const : [c, 0, ''] as const;
};
export const compareCodes = (a: string, b: string) => {
  const [pa, na, sa] = codeKey(a), [pb, nb, sb] = codeKey(b);
  return pa.localeCompare(pb) || na - nb || sa.length - sb.length || sa.localeCompare(sb) || a.localeCompare(b);
};

export interface IdEntry {
  /** 识典编号（整理稿目录名的前缀） */
  code: string;
  id: string;
  title: string;
  /** 10 号清单里同一行的所有识典编号（同名合成一行的，如 ZHXDZ008、ZWDS0429）；导入后那一行会从清单里消失，所以记在这里 */
  codes: string[];
  /** 10 号清单的「经名（识典）」 */
  name: string;
}

/**
 * 给还没有本站编号的书分配编号：识典编号里有 ZWDS 的 → ZW（藏外道书），其余 → OT（其他）。
 * 已分配的一律不动；新的接在已用的最大号后面，同一批内按识典编号排序（ZWDS 按其编号，其余按编号）。
 */
export function assignIds(existing: IdEntry[], books: Omit<IdEntry, 'id'>[], reservedIds: Iterable<string> = []): IdEntry[] {
  const byCode = new Map(existing.map((e) => [e.code, e]));
  const next = { ZW: 0, OT: 0 };
  for (const id of [...existing.map((e) => e.id), ...reservedIds]) {
    const m = id.match(/^(ZW|OT)(\d{4})$/);
    if (m) next[m[1] as 'ZW' | 'OT'] = Math.max(next[m[1] as 'ZW' | 'OT'], Number(m[2]));
  }
  const zwCode = (b: { codes: string[] }) => b.codes.find((c) => /^ZWDS/i.test(c));
  const fresh = books.filter((b) => !byCode.has(b.code));
  const zw = fresh.filter(zwCode).sort((a, b) => compareCodes(zwCode(a)!, zwCode(b)!));
  const ot = fresh.filter((b) => !zwCode(b)).sort((a, b) => compareCodes(a.code, b.code));
  const out = [...existing];
  for (const b of zw) out.push({ ...b, id: `ZW${String(++next.ZW).padStart(4, '0')}` });
  for (const b of ot) out.push({ ...b, id: `OT${String(++next.OT).padStart(4, '0')}` });
  return out;
}

const ID_HEAD = ['识典编号', '本站编号', '经名', '同行识典编号', '经名（识典）'].join('\t');
export const parseIdTable = (tsv: string): IdEntry[] =>
  tsv
    .split(/\r?\n/)
    .slice(1)
    .filter((l) => l.trim())
    .map((l) => {
      const [code, id, title, codes, name] = l.split('\t');
      return { code, id, title, codes: codes ? codes.split('、') : [code], name: name ?? title };
    });
export const formatIdTable = (es: IdEntry[]) =>
  [ID_HEAD, ...[...es].sort((a, b) => a.id.localeCompare(b.id)).map((e) => [e.code, e.id, e.title, e.codes.join('、'), e.name].join('\t'))].join('\n') + '\n';

/* ---------- 标点 ---------- */

/** 没有标点的算无标点；只有「。」「、」的算句读；其余算新式标点 */
export function detectPunctuation(book: Book): 'modern' | 'judou' | 'none' {
  // 导入程序（src/markup.ts checkPunct）从严：none 不许有任何标点，judou 只许「。」「、」；所以只要出现别的标点就算 modern
  let any = false, other = false;
  for (const c of book.chapters)
    for (const b of c.blocks) {
      if (/[，。、；：？！「」『』（）《》〈〉…—·“”‘’]/.test(b.text)) any = true;
      if (/[，；：？！「」『』（）《》〈〉…—·“”‘’]/.test(b.text)) other = true;
    }
  return !any ? 'none' : other ? 'modern' : 'judou';
}
