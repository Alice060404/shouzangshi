/**
 * 道韵的「听过」「收藏」：只存在读者浏览器的 localStorage 里，不上传服务器。
 * 「听过」= 点开过播放器（B 站播放器在别的网站里，播没播完本站看不到），按最近一次点开排序。
 */
import { useSyncExternalStore } from 'react';

const KEY = 'dao.audio';
const EVENT = 'dao-audio-change';

interface Prefs {
  heard: string[];
  fav: string[];
}
const EMPTY: Prefs = { heard: [], fav: [] };

let cache: { raw: string | null; value: Prefs } = { raw: null, value: EMPTY };
function snapshot(): Prefs {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    /* 隐私模式等 */
  }
  if (raw === cache.raw) return cache.value;
  let value = EMPTY;
  try {
    const p = raw ? (JSON.parse(raw) as Partial<Prefs>) : {};
    value = { heard: Array.isArray(p.heard) ? p.heard : [], fav: Array.isArray(p.fav) ? p.fav : [] };
  } catch {
    /* 坏数据当空 */
  }
  cache = { raw, value };
  return value;
}

function write(p: Prefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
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

export function useAudioPrefs() {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

/** 记为听过；heard 按最近一次点开排，最新的在最后（「最近听过」取末尾几首） */
export function markHeard(id: string) {
  const p = snapshot();
  if (p.heard[p.heard.length - 1] === id) return;
  write({ ...p, heard: [...p.heard.filter((x) => x !== id), id] });
}

export function toggleFav(id: string) {
  const p = snapshot();
  write({ ...p, fav: p.fav.includes(id) ? p.fav.filter((x) => x !== id) : [...p.fav, id] });
}
