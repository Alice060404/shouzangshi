/**
 * 云篆对照：在释文字旁显示原书那一处的云篆。
 *
 * 数据由 backend/scripts/yunzhuan/build.py 生成，放在 public/yunzhuan/{经编号}/（随前端发布）：
 * 字图取自「云篆度人经」字体（执笔之龙整理，SIL OFL 1.1），拼成几张只有 alpha 的拼图，前端当遮罩用（随正文颜色）。
 * index.json 的 chars 是生成时本站正文的汉字序列，g 是每字对应的云篆格号（0 为没有）。
 * 阅读页逐字核对：正文与 chars 对不上（正文改过而没重新生成）的这一卷整卷不显示，免得错位。
 */
import type { Block, Inline } from './types';

/** 有云篆对照的经 */
export const YUNZHUAN_TEXTS = new Set(['DZ0080']);

export interface YunzhuanManifest {
  text: string;
  source: { name: string; author: string; url: string; commit: string; license: string };
  cell: number;
  cols: number;
  /** g 里的格号 = 拼图序号 * slot + 格序 + 1 */
  slot: number;
  sheets: { f: string; rows: number }[];
  chars: string;
  g: number[];
}

const cache = new Map<string, Promise<YunzhuanManifest | null>>();
export function yunzhuanManifest(tid: string): Promise<YunzhuanManifest | null> {
  if (!YUNZHUAN_TEXTS.has(tid)) return Promise.resolve(null);
  let p = cache.get(tid);
  if (!p) {
    p = fetch(`/yunzhuan/${tid}/index.json`)
      .then((r) => (r.ok ? (r.json() as Promise<YunzhuanManifest>) : null))
      .catch(() => {
        cache.delete(tid);
        return null;
      });
    cache.set(tid, p);
  }
  return p;
}

/** 与 build.py 的 CJK 同一范围：基本区、扩展 A、第 2–3 平面 */
export const CJK_RE = /[㐀-鿿\u{20000}-\u{3ffff}]/u;

/** 正文里按阅读顺序走到的汉字（与 DocView 逐字渲染的顺序一致：段落、标题、注文里的文字，校勘记除外） */
function collect(list: Inline[], out: string[]) {
  for (const n of list) {
    if (typeof n === 'string') {
      for (const ch of n) if (CJK_RE.test(ch)) out.push(ch);
    } else if ('c' in n && n.k !== '校') collect(n.c, out);
  }
}
export function docChars(doc: Block[]): string {
  const out: string[] = [];
  for (const b of doc) collect(b.k === '图' ? b.cap : b.c, out);
  return out.join('');
}

/** 这一卷的正文与清单逐字相同才用 */
export function yunzhuanFor(m: YunzhuanManifest | null, doc: Block[] | undefined): YunzhuanManifest | null {
  if (!m || !doc) return null;
  return docChars(doc) === m.chars ? m : null;
}

/** 一个云篆在拼图里的遮罩样式（CSS 变量，见 index.css 的 .dz-yz-g） */
export function glyphStyle(m: YunzhuanManifest, code: number): Record<string, string> {
  const sheet = Math.floor((code - 1) / m.slot);
  const k = (code - 1) % m.slot;
  const { f, rows } = m.sheets[sheet];
  const col = k % m.cols;
  const row = Math.floor(k / m.cols);
  const pct = (i: number, n: number) => (n > 1 ? `${((i / (n - 1)) * 100).toFixed(4)}%` : '0%');
  return {
    '--yz-img': `url("/yunzhuan/${m.text}/${f}?v=${m.source.commit}")`,
    '--yz-size': `${m.cols * 100}% ${rows * 100}%`,
    '--yz-pos': `${pct(col, m.cols)} ${pct(row, rows)}`,
  };
}
