/**
 * 书影（原书影像）：清单由 npm run scans:build 生成，放在静态资源域名（本地 /mock-assets/scans，生产 R2 static.litcheng.com/scans）。
 *
 *   scans/index.json                 总索引：{ editions: { self: '本站录入所据原书影像' }, texts: { DZ0080: ['self'] }, pages: 影像总数 }
 *   scans/{版本}/{经编号}/index.json  一部经的清单（ScanManifest）
 *
 * 图文对照的锚点是正文里的页码 [页:…]（AST 的 { k: '页' }）。自录经多只在每章开头记了页，
 * 两个锚点之间按字数比例估页（显示「约第 N 页」）；每页都有锚点的（将来的涵芬楼本）就是准的。
 */
import { ASSET_BASE_URL } from './assets';
import type { Block, Inline } from './types';

export interface ScanPage {
  /** 页码，与正文 [页:…] 一致 */
  n: string;
  /** 图片文件名 */
  f: string;
  w: number;
  h: number;
  /** 这一叶有高清大图（hd/{文件}） */
  hd?: boolean;
}

export interface ScanManifest {
  edition: string;
  edition_name: string;
  /** 一张图是整叶：右半是 a 面、左半是 b 面（三家本每栏一叶）。侧栏只显示正读到的那一面，看大图时整叶 */
  faces?: boolean;
  /** 页码的读法：{n} 换成页码，如「第{n}页」；「卷-叶」式页码（如 1-16）可用 {juan}（卷N，卷 0 作卷首）与 {l}（叶号），如「{juan}第{l}叶」；「册-页」式（如 1-29）用 {v}（册号）与 {l} */
  label: string;
  /** 正文每页都有锚点 */
  exact: boolean;
  /** 正文里的 [页:…] 与本套书影不是同一底本（如无涵芬楼叶码却配了三家本），忽略正文锚点、纯按卷范围比例估页 */
  unanchored?: boolean;
  /** 有叶带高清大图（各叶的 hd）：全屏放大到看得出糊时换上。hdScale 是旧清单整部一个倍数的写法 */
  hd?: boolean;
  hdScale?: number;
  text: string;
  pages: ScanPage[];
  /** 各卷在 pages 里的范围 [起, 止) */
  vols: Record<string, [number, number]>;
}

interface ScanIndex {
  editions: Record<string, string>;
  texts: Record<string, string[]>;
  /** 全部书影的影像总数（关于页统计用；旧版总索引没有） */
  pages?: number;
}

const EMPTY: ScanIndex = { editions: {}, texts: {} };
let indexP: Promise<ScanIndex> | null = null;

/** 总索引（整个会话只取一次；取不到时当作没有书影，下次再试） */
export function scanIndex(): Promise<ScanIndex> {
  indexP ??= fetch(`${ASSET_BASE_URL}/scans/index.json`)
    .then((r) => (r.ok ? (r.json() as Promise<ScanIndex>) : EMPTY))
    .catch(() => {
      indexP = null;
      return EMPTY;
    });
  return indexP;
}

const manifests = new Map<string, Promise<ScanManifest | null>>();
export function scanManifest(edition: string, tid: string): Promise<ScanManifest | null> {
  const key = `${edition}/${tid}`;
  let p = manifests.get(key);
  if (!p) {
    p = fetch(`${ASSET_BASE_URL}/scans/${key}/index.json`)
      .then((r) => (r.ok ? (r.json() as Promise<ScanManifest>) : null))
      .catch(() => {
        manifests.delete(key);
        return null;
      });
    manifests.set(key, p);
  }
  return p;
}

export const scanUrl = (m: ScanManifest, p: ScanPage, size: 'thumb' | 'hd' | '' = '') =>
  `${ASSET_BASE_URL}/scans/${m.edition}/${m.text}/${size ? `${size}/` : ''}${p.f}`;

/** 这一叶有没有高清大图 */
export const hasHd = (m: ScanManifest, p: ScanPage) => !!m.hd && (p.hd ?? (m.hdScale ?? 0) > 1.2);

/** 网址里的叶码：页码，整叶一图的加 a/b 面（如 1-16a） */
export const scanLabel = (m: ScanManifest, idx: number, face?: Face) => {
  const p = m.pages[idx];
  return p ? p.n + (m.faces ? (face ?? 'a') : '') : '';
};

/** 网址 ?scan=1-16a → 页序与面 */
export function parseScanLabel(m: ScanManifest, label: string): { idx: number; face?: Face } | null {
  const f = m.faces ? /([ab])$/.exec(label)?.[1] : undefined;
  const n = f ? label.slice(0, -1) : label;
  const idx = m.pages.findIndex((p) => p.n === n);
  return idx < 0 ? null : { idx, face: m.faces ? ((f as Face) ?? 'a') : undefined };
}

/** 第 idx 页所在卷的范围：优先取 prefer（当前卷）；翻出当前卷时取它所在的那一卷 */
export function volRange(m: ScanManifest, idx: number, prefer: [number, number]): [number, number] {
  if (idx >= prefer[0] && idx < prefer[1]) return prefer;
  for (const r of Object.values(m.vols)) if (idx >= r[0] && idx < r[1]) return r;
  return prefer;
}

export function pageName(m: ScanManifest, p: ScanPage): string {
  const [j, l] = p.n.split('-');
  return m.label
    .replace('{n}', p.n)
    .replace('{v}', j)
    .replace('{juan}', j === '0' ? '卷首' : `卷${j}`)
    .replace('{l}', l ?? '');
}

/** 一卷正文按字数量出的位置：每段起点与字数、各页码锚点所在的字数位置 */
export interface DocMeasure {
  starts: number[];
  lens: number[];
  total: number;
  anchors: { label: string; off: number }[];
}

export function measureDoc(doc: Block[]): DocMeasure {
  let off = 0;
  const starts: number[] = [];
  const lens: number[] = [];
  const anchors: DocMeasure['anchors'] = [];
  const walk = (list: Inline[]) => {
    for (const n of list) {
      if (typeof n === 'string') off += [...n].length;
      else if ('c' in n) walk(n.c);
      else if (n.k === '页') anchors.push({ label: n.v, off });
      else off += 1; // 缺字、组字式、字图各算一字
    }
  };
  for (const b of doc) {
    starts.push(off);
    walk(b.k === '图' ? b.cap : b.c);
    lens.push(off - starts[starts.length - 1]);
  }
  return { starts, lens, total: off, anchors };
}

/** 段落号 + 段内比例 → 字数位置 */
export const offsetOf = (d: DocMeasure, block: number, frac: number) => (d.starts[block] ?? d.total) + frac * (d.lens[block] ?? 0);

/** 字数位置 → 段落号 + 段内比例 */
export function posOf(d: DocMeasure, off: number): { block: number; frac: number } {
  let i = 0;
  while (i + 1 < d.starts.length && d.starts[i + 1] <= off) i++;
  return {
    block: i,
    frac: d.lens[i] ? Math.min(1, Math.max(0, (off - d.starts[i]) / d.lens[i])) : 0,
  };
}

export type Face = 'a' | 'b';
/** 卷内的锚点序列：卷首（字数 0）、各锚点、卷末（字数 total，页序取本卷范围的「止」） */
type Point = { off: number; idx: number; face?: Face };

function points(m: ScanManifest, juan: number, d: DocMeasure): Point[] | null {
  const at = new Map(m.pages.map((p, i) => [p.n, i]));
  // 一张图是整叶（a、b 两面）的版本：正文的「1-16a」「1-16b」都对到「1-16」
  const find = (label: string) => at.get(label) ?? at.get(label.replace(/[ab]$/, ''));
  const pts: Point[] = m.unanchored
    ? []
    : d.anchors.flatMap((a): Point[] => {
        const i = find(a.label);
        if (i === undefined) return [];
        const f = m.faces ? /([ab])$/.exec(a.label)?.[1] : undefined;
        return [{ off: a.off, idx: i, face: f as Face | undefined }];
      });
  const range = m.vols[String(juan)];
  const start = range?.[0] ?? pts[0]?.idx;
  if (start === undefined) return null;
  const end = range?.[1] ?? (pts.length ? pts[pts.length - 1].idx + 1 : start + 1);
  return [{ off: 0, idx: start }, ...pts, { off: d.total, idx: end }];
}

/** 读到字数位置 off 时对应的页（pages 里的下标）；exact 为 false 表示是两个锚点之间估出来的；face：整叶一图时读到的是哪一面 */
export function pageAt(m: ScanManifest, juan: number, d: DocMeasure, off: number): { idx: number; exact: boolean; face?: Face } | null {
  const seq = points(m, juan, d);
  if (!seq) return null;
  let k = 0;
  while (k + 2 < seq.length && seq[k + 1].off <= off) k++;
  const a = seq[k];
  const b = seq[k + 1];
  const span = b.idx - a.idx;
  const last = m.pages.length - 1;
  // 影印本装订颠倒、正文已理正叶序的：紧接着的那页锚点在本卷别处，不是没有标页，不必估
  const moved = span > 1 && seq.slice(1, -1).some((p) => p.idx === a.idx + 1);
  if (span <= 1 || moved || b.off <= a.off) return { idx: Math.min(last, a.idx), exact: span <= 1 || moved, face: a.face };
  const frac = (off - a.off) / (b.off - a.off);
  if (m.faces) {
    const half = Math.min(span * 2 - 1, Math.floor(frac * span * 2));
    return {
      idx: Math.min(last, a.idx + Math.floor(half / 2)),
      exact: false,
      face: half % 2 === 0 ? 'a' : 'b',
    };
  }
  return {
    idx: Math.min(last, a.idx + Math.min(span - 1, Math.floor(frac * span))),
    exact: false,
  };
}

/** 第 idx 页在本卷正文里大约从哪个字数位置开始（不在本卷范围内的返回 null） */
export function offsetOfPage(m: ScanManifest, juan: number, d: DocMeasure, idx: number, face?: Face): number | null {
  const seq = points(m, juan, d);
  if (!seq) return null;
  // 这一页本身是锚点的（每页都有锚点的版本；整叶一图时 a、b 两面同一页）：取第一次出现处
  const inner = seq.slice(1, -1);
  const hit = (face && inner.find((p) => p.idx === idx && p.face === face)) || inner.find((p) => p.idx === idx);
  if (hit) return hit.off;
  for (let k = 0; k + 1 < seq.length; k++) {
    const a = seq[k];
    const b = seq[k + 1];
    if (idx >= a.idx && idx < b.idx) return a.off + ((idx - a.idx) / (b.idx - a.idx)) * (b.off - a.off);
  }
  return null;
}

/**
 * 每面都有锚点的版本（exact）：第 idx 页（整叶一图时是它的 face 面）在本卷正文里的字数范围 [起, 止)。
 * 起是这一面的锚点，止是下一个不同的锚点（或卷末）；本卷正文里没有这一面的返回 null。
 */
export function faceSpan(m: ScanManifest, juan: number, d: DocMeasure, idx: number, face?: Face): [number, number] | null {
  if (!m.exact) return null;
  const seq = points(m, juan, d);
  if (!seq) return null;
  const inner = seq.slice(1, -1);
  const k = inner.findIndex((p) => p.idx === idx && (!m.faces || !p.face || p.face === (face ?? 'a')));
  if (k < 0) return null;
  const a = inner[k];
  const b = inner.slice(k + 1).find((p) => p.off > a.off && (p.idx !== a.idx || p.face !== a.face));
  return [a.off, b ? b.off : d.total];
}
