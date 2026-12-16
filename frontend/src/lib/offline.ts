/**
 * 离线阅读（页面一侧）。Service Worker 见 frontend/sw/sw.js，缓存名称两边一致。
 * - 读过的卷由 Service Worker 自动缓存（dao-data-v1，最多 400 条）；
 * - 经目信息页可「离线保存」整部经：逐卷取下存入 dao-saved-v1，不自动清理。
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { msg, t } from '../i18n';

const DATA = 'dao-data-v1';
const SAVED = 'dao-saved-v1';
const SAVE_HEADER = 'x-dao-save';

/** 只在构建后的站点注册（开发模式下 Vite 的模块不适合缓存） */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('[sw] 注册失败', e));
  });
}

const subscribe = (cb: () => void) => {
  addEventListener('online', cb);
  addEventListener('offline', cb);
  return () => {
    removeEventListener('online', cb);
    removeEventListener('offline', cb);
  };
};
/** 浏览器是否认为在线 */
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine, () => true);

/** 与 lib/api.ts 的请求网址一致，缓存才能命中 */
const textUrl = (tid: string, trad: boolean) => `/api/texts/${tid.toLowerCase()}${trad ? '?t=1' : ''}`;
const volumeUrl = (tid: string, juan: number, trad: boolean) =>
  `/api/texts/${tid.toLowerCase()}/${juan}${trad ? '?t=1' : ''}`;

export const offlineSupported = () => typeof caches !== 'undefined' && 'serviceWorker' in navigator;

/** 各卷是否已能离线阅读（读过或保存过） */
export async function cachedJuans(tid: string, juans: number[], trad: boolean): Promise<Set<number>> {
  if (typeof caches === 'undefined') return new Set();
  const [data, saved] = await Promise.all([caches.open(DATA), caches.open(SAVED)]);
  const hits = await Promise.all(
    juans.map(async (j) => {
      const u = volumeUrl(tid, j, trad);
      return (await saved.match(u)) || (await data.match(u)) ? j : null;
    })
  );
  return new Set(hits.filter((j): j is number => j !== null));
}

/** 这部经是否「离线保存」过（经目已存入 dao-saved） */
export async function isSaved(tid: string, trad: boolean) {
  if (typeof caches === 'undefined') return false;
  return !!(await (await caches.open(SAVED)).match(textUrl(tid, trad)));
}

/** 保存整部经：经目与各卷，两卷并行；onProgress(已完成卷数) */
export async function saveText(tid: string, juans: number[], trad: boolean, onProgress: (done: number) => void) {
  const c = await caches.open(SAVED);
  const put = async (url: string) => {
    const res = await fetch(url, { headers: { [SAVE_HEADER]: '1' } });
    if (!res.ok) throw new Error(t('保存失败（{s}）', { s: res.status }));
    await c.put(url, res);
  };
  let done = 0;
  const queue = [...juans];
  const worker = async () => {
    for (let j = queue.shift(); j !== undefined; j = queue.shift()) {
      await put(volumeUrl(tid, j, trad));
      onProgress(++done);
    }
  };
  await Promise.all([worker(), worker()]);
  await put(textUrl(tid, trad)); // 最后存经目：它在就表示整部存齐了
}

/** 移除「离线保存」的这部经（读过而自动缓存的卷不受影响） */
export async function removeSaved(tid: string, juans: number[], trad: boolean) {
  const c = await caches.open(SAVED);
  await Promise.all([c.delete(textUrl(tid, trad)), ...juans.map((j) => c.delete(volumeUrl(tid, j, trad)))]);
}

/** 已用存储空间（约数，字节）；浏览器不支持时为 null */
export function useStorageEstimate(deps: unknown[]) {
  const [used, setUsed] = useState<number | null>(null);
  useEffect(() => {
    navigator.storage
      ?.estimate?.()
      .then((e) => setUsed(e.usage ?? null))
      .catch(() => undefined);
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return used;
}

/**
 * sw.js 断网时在接口响应里返回的说明（页面上经 t() 显示）。sw.js 不在 src 里，列在这里以便收进词表翻译；
 * 改了 sw.js 里的这几句，这里要一起改（测试会核对）。
 */
export const SW_MESSAGES = [
  msg('当前离线，检索暂不可用；已缓存的经卷仍可阅读。'),
  msg('当前离线：这一卷还没有缓存。联网时打开过的卷，或在经目信息页「离线保存」过的经，才能离线阅读。'),
  msg('当前离线，这部分内容还没有缓存。'),
];
