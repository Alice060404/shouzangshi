/**
 * 阅读进度与书签：只存在读者浏览器的 localStorage 里，不上传服务器。
 *
 * 位置 = 段落序号（doc 中第几个块，即 DocView 段落元素的 data-b）+ 在该段落内的比例（0–1）。
 * 段落序号不随简繁、标点样式、检索高亮、字号、横竖排变化，分片挂载时也能先挂载到该段落再滚动过去。
 */
import { useSyncExternalStore } from 'react';
import { msg, t } from '../i18n';

export interface ReadingPos {
  block: number;
  /** 段落内的比例：横排为自上而下，竖排为自右而左 */
  frac: number;
}

export interface Progress extends ReadingPos {
  tid: string;
  juan: number;
  title: string;
  volTitle: string;
  /** 卷内大约读到的比例，用于显示 */
  percent: number;
  at: number;
}

export interface Bookmark extends ReadingPos {
  id: string;
  tid: string;
  juan: number;
  title: string;
  volTitle: string;
  /** 书签处开头的几个字 */
  excerpt: string;
  at: number;
}

const PROGRESS_KEY = 'dao-progress';
const BOOKMARKS_KEY = 'dao-bookmarks';
/** 只保留最近读过的这么多部经的进度 */
const MAX_PROGRESS = 50;
const MAX_BOOKMARKS = 500;
const EVENT = 'dao-reading-change';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

// 缓存解析结果：useSyncExternalStore 要求同一状态返回同一对象
const cache = new Map<string, { raw: string | null; value: unknown }>();
function snapshot<T>(key: string, fallback: T): T {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    /* 隐私模式等 */
  }
  const c = cache.get(key);
  if (c && c.raw === raw) return c.value as T;
  const value = raw ? read(key, fallback) : fallback;
  cache.set(key, { raw, value });
  return value;
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 存满或不可用：放弃 */
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener('storage', cb); // 其他标签页
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener('storage', cb);
  };
}

const NO_PROGRESS: Record<string, Progress> = {};
const NO_BOOKMARKS: Bookmark[] = [];

export const getProgress = () => snapshot(PROGRESS_KEY, NO_PROGRESS);
export const getBookmarks = () => snapshot(BOOKMARKS_KEY, NO_BOOKMARKS);

export function saveProgress(p: Omit<Progress, 'at'>) {
  const all = { ...getProgress(), [p.tid]: { ...p, at: Date.now() } };
  const keep = Object.values(all)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_PROGRESS);
  write(PROGRESS_KEY, Object.fromEntries(keep.map((x) => [x.tid, x])));
}

export function removeProgress(tid: string) {
  const { [tid]: _, ...rest } = getProgress();
  write(PROGRESS_KEY, rest);
}

export function addBookmark(b: Omit<Bookmark, 'id' | 'at'>) {
  const at = Date.now();
  write(BOOKMARKS_KEY, [{ ...b, id: `${at.toString(36)}${Math.random().toString(36).slice(2, 6)}`, at }, ...getBookmarks()].slice(0, MAX_BOOKMARKS));
}

export function removeBookmark(id: string) {
  write(
    BOOKMARKS_KEY,
    getBookmarks().filter((b) => b.id !== id)
  );
}

/* ---------- 导出与导入（换设备、清浏览器数据前备份） ---------- */

const BACKUP_KIND = 'dao-reading';

/** 导出为 JSON 文本：进度与书签原样，加类型与版本标记 */
export function exportReading(): string {
  return JSON.stringify(
    { kind: BACKUP_KIND, version: 1, exportedAt: new Date().toISOString(), progress: Object.values(getProgress()), bookmarks: getBookmarks() },
    null,
    1
  );
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isPos = (o: Record<string, unknown>) =>
  isStr(o.tid) && /^[A-Za-z0-9]{1,24}$/.test(o.tid) && Number.isInteger(o.juan) && Number.isInteger(o.block) && isNum(o.frac) && isNum(o.at);

function cleanProgress(o: unknown): Progress | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  if (!isPos(r) || !isStr(r.title) || !isStr(r.volTitle)) return null;
  return {
    tid: (r.tid as string).toUpperCase(),
    juan: r.juan as number,
    block: r.block as number,
    frac: Math.min(1, Math.max(0, r.frac as number)),
    title: (r.title as string).slice(0, 200),
    volTitle: (r.volTitle as string).slice(0, 100),
    percent: isNum(r.percent) ? Math.round(Math.min(100, Math.max(0, r.percent))) : 0,
    at: r.at as number,
  };
}

function cleanBookmark(o: unknown): Bookmark | null {
  const p = cleanProgress(o);
  if (!p) return null;
  const r = o as Record<string, unknown>;
  const { percent: _, ...pos } = p;
  return {
    ...pos,
    id: isStr(r.id) && r.id.length <= 40 ? r.id : `${p.at.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    excerpt: isStr(r.excerpt) ? r.excerpt.slice(0, 200) : '',
  };
}

/**
 * 导入备份并与本机已有的合并：同一部经的进度取较新的；书签按编号去重（同一处的也只留一条）。
 * 文件不对时抛出错误，说明原因。
 */
export function importReading(text: string): { progress: number; bookmarks: number } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(msg('不是有效的备份文件'));
  }
  const d = data as { kind?: unknown; progress?: unknown; bookmarks?: unknown };
  if (!d || d.kind !== BACKUP_KIND || !Array.isArray(d.progress) || !Array.isArray(d.bookmarks)) {
    throw new Error(msg('不是本站导出的阅读进度与书签文件'));
  }
  const progress = { ...getProgress() };
  let nP = 0;
  for (const raw of d.progress) {
    const p = cleanProgress(raw);
    if (p && (!progress[p.tid] || progress[p.tid].at < p.at)) {
      progress[p.tid] = p;
      nP++;
    }
  }
  const keep = Object.values(progress)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_PROGRESS);

  const marks = [...getBookmarks()];
  const ids = new Set(marks.map((b) => b.id));
  const spot = (b: Bookmark) => `${b.tid}|${b.juan}|${b.block}|${b.frac.toFixed(3)}`;
  const spots = new Set(marks.map(spot));
  let nB = 0;
  for (const raw of d.bookmarks) {
    const b = cleanBookmark(raw);
    if (!b || ids.has(b.id) || spots.has(spot(b))) continue;
    marks.push(b);
    ids.add(b.id);
    spots.add(spot(b));
    nB++;
  }
  marks.sort((a, b) => b.at - a.at);

  write(PROGRESS_KEY, Object.fromEntries(keep.map((x) => [x.tid, x])));
  write(BOOKMARKS_KEY, marks.slice(0, MAX_BOOKMARKS));
  return { progress: nP, bookmarks: nB };
}

export const useProgress = () => useSyncExternalStore(subscribe, getProgress);
export const useBookmarks = () => useSyncExternalStore(subscribe, getBookmarks);

/** 读到卷中何处的说法：不到 1% 说「卷首」，而不是「约 0%」 */
export const whereIn = (p: { percent: number }) => (p.percent < 1 ? t('卷首') : t('约 {n}%', { n: p.percent }));

/** 打开某卷并跳到某处的网址与路由 state（ScriptureReader 读取 state.pos） */
export const readingLink = (r: { tid: string; juan: number } & ReadingPos) => ({
  to: `/daozang/${r.tid.toLowerCase()}/${r.juan}`,
  state: { pos: { tid: r.tid, juan: r.juan, block: r.block, frac: r.frac } },
});

/* ---------- 读取与恢复页面上的位置 ---------- */

/**
 * 当前阅读位置：阅读线所在的段落及段落内比例。
 * 横排：阅读线是工具栏下沿（lineY）；竖排：阅读线是滚动容器右缘（自右向左读）。
 */
export function currentPos(root: HTMLElement, vertical: boolean, lineY: number, vline?: number): ReadingPos | null {
  const els = root.querySelectorAll<HTMLElement>('[data-b]');
  if (!els.length) return null;
  // vline：竖排时另取的阅读线（横坐标），如书影按版面中线取页
  const line = vertical ? (vline ?? root.getBoundingClientRect().right - 8) : lineY;
  // 段落按顺序排列：二分找第一个「尚未完全越过阅读线」的段落
  const passed = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return vertical ? r.left >= line : r.bottom <= line;
  };
  let lo = 0;
  let hi = els.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (passed(els[mid])) lo = mid + 1;
    else hi = mid;
  }
  const el = els[lo];
  const r = el.getBoundingClientRect();
  const frac = vertical ? (r.right - line) / (r.width || 1) : (line - r.top) / (r.height || 1);
  return { block: Number(el.dataset.b), frac: Math.min(1, Math.max(0, frac)) };
}

/**
 * 滚动到 pos；段落尚未挂载时返回 false。
 * shiftY：内容当前因动画产生的纵向位移（淡入动画开始时下移 6px），从测得的位置中扣除，否则每次恢复都会偏几像素。
 */
export function scrollToPos(root: HTMLElement, vertical: boolean, lineY: number, pos: ReadingPos, shiftY = 0): boolean {
  const el = root.querySelector<HTMLElement>(`[data-b="${pos.block}"]`);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  if (vertical) {
    const x = r.right - pos.frac * r.width;
    root.scrollBy({ left: x - (root.getBoundingClientRect().right - 8) });
  } else {
    const y = r.top - shiftY + pos.frac * r.height;
    window.scrollBy({ top: y - lineY });
  }
  return true;
}

/** pos 处开头的几个字（书签摘录） */
export function excerptAt(root: HTMLElement, pos: ReadingPos, n = 24): string {
  const text = (root.querySelector(`[data-b="${pos.block}"]`)?.textContent ?? '').replace(/\s+/g, '');
  const cps = [...text];
  const start = Math.min(Math.floor(pos.frac * cps.length), Math.max(0, cps.length - n));
  return cps.slice(start, start + n).join('');
}
