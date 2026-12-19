/**
 * 离线阅读用 Service Worker（不用第三方库）。构建时由 vite.config.ts 的 daoServiceWorker 插件
 * 注入版本号与前端资源清单，输出为 dist/sw.js；开发模式不注册。
 *
 * 缓存（名称与 src/lib/offline.ts 一致）：
 *   dao-shell-<版本>  页面外壳：index.html、主包与首页、道藏、经目信息页的脚本与样式、图标、manifest，安装时一次取齐
 *                     （清单见 vite.config.ts 的 PRECACHE_PAGES），离线时这几页都能打开；其余各页的脚本第一次打开时存进来。
 *                     新版本激活后删除旧版。
 *   dao-data-v1       读过的接口响应：单卷正文、经目、目录等，都先联网，断网（正文还包括网络太慢）时用缓存。
 *                     最多 DATA_MAX 条，超出删最早的。
 *   dao-saved-v1      「离线保存整部经」主动存下的卷与经目，不自动清理。
 *   dao-fonts-v1      字体分片（带哈希，先用缓存）与 fonts.css（先用缓存、后台更新）。
 *   dao-glyphs-v1     字图 glyphs/gXXXXXX.svg 与 glyphs/index.json（先用缓存、后台更新）：读过的卷里的字图离线也能显示。
 * 检索、音频不缓存：检索离线时返回说明；音频文件大且按 Range 分段请求。
 */
const VERSION = '__DAO_VERSION__';
const PRECACHE = self.__DAO_PRECACHE__;
const SHELL = `dao-shell-${VERSION}`;
const DATA = 'dao-data-v1';
const SAVED = 'dao-saved-v1';
const FONTS = 'dao-fonts-v1';
const GLYPHS = 'dao-glyphs-v1';
const DATA_MAX = 400;
/** 读过的卷：联网取新的最多等这么久（毫秒），再慢就先用缓存 */
const VOLUME_WAIT = 2500;
/** 主动保存时页面带上这个请求头：直接联网，不重复写入 dao-data */
const SAVE_HEADER = 'x-dao-save';

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(['/', ...PRECACHE]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('dao-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const json = (body, status) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

/** 从「主动保存」和「读过」两处找缓存；saved 表示来自前者 */
async function cached(req) {
  const s = await caches.match(req, { cacheName: SAVED });
  if (s) return { res: s, saved: true };
  const d = await caches.match(req, { cacheName: DATA });
  return d ? { res: d, saved: false } : null;
}

let trimming = false;
async function remember(req, res) {
  const c = await caches.open(DATA);
  await c.delete(req); // 先删后存：keys() 按存入先后排序，最近读的排在最后
  await c.put(req, res);
  if (trimming) return;
  trimming = true;
  try {
    const keys = await c.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - DATA_MAX))) await c.delete(k);
  } finally {
    trimming = false;
  }
}

const OFFLINE_VOLUME = '当前离线：这一卷还没有缓存。联网时打开过的卷，或在经目信息页「离线保存」过的经，才能离线阅读。';

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 字体：分片带哈希，先用缓存；fonts.css 先用缓存、后台更新（可能在另一个域名，即静态资源域名）
  if (/\/fonts\/[^/]+\.(woff2|css)$/.test(url.pathname)) {
    e.respondWith(
      (async () => {
        const c = await caches.open(FONTS);
        const hit = await c.match(req);
        const update = () =>
          fetch(req).then((res) => {
            if (res.ok) e.waitUntil(c.put(req, res.clone()));
            return res;
          });
        if (!hit) return update();
        if (url.pathname.endsWith('.css')) e.waitUntil(update().catch(() => undefined));
        return hit;
      })()
    );
    return;
  }
  // 字图：先用缓存、后台更新（重跑 npm run glyphs 后同一编号的字形可能改过）；也可能在静态资源域名
  if (/\/glyphs\/(g\d{6}\.svg|index\.json)$/.test(url.pathname)) {
    e.respondWith(
      (async () => {
        const c = await caches.open(GLYPHS);
        const hit = await c.match(req);
        const update = () =>
          fetch(req).then((res) => {
            if (res.ok) e.waitUntil(c.put(req, res.clone()));
            return res;
          });
        if (!hit) return update();
        e.waitUntil(update().catch(() => undefined));
        return hit;
      })()
    );
    return;
  }
  if (url.origin !== self.location.origin) return;

  // 页面：先联网（取最新的 index.html），断网用缓存的外壳
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          // 服务器会把每页的正文写进 HTML（seo.ts），所以只拿首页当离线外壳，免得外壳里带着某一卷的全文
          if (res.ok && url.pathname === '/') e.waitUntil(caches.open(SHELL).then((c) => c.put('/', res.clone())));
          return res;
        })
        .catch(async () => (await caches.match('/', { cacheName: SHELL })) ?? Response.error())
    );
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/health') return;
    if (url.pathname === '/api/search') {
      e.respondWith(fetch(req).catch(() => json({ error: '当前离线，检索暂不可用；已缓存的经卷仍可阅读。' }, 503)));
      return;
    }
    if (req.headers.has(SAVE_HEADER)) return; // 主动保存：页面自己存入 dao-saved
    const isVolume = /^\/api\/texts\/[^/]+\/\d+$/.test(url.pathname);
    e.respondWith(
      (async () => {
        const hit = await cached(req);
        // 更新写回原处：主动保存的留在 dao-saved，其余进 dao-data
        const update = () =>
          // 正文跳过浏览器自己的 HTTP 缓存：经文与书影清单要同时是新的，否则叶码对不上
          fetch(req, isVolume ? { cache: 'no-cache' } : undefined).then((res) => {
            if (res.ok)
              e.waitUntil(hit?.saved ? caches.open(SAVED).then((c) => c.put(req, res.clone())) : remember(req, res.clone()));
            return res;
          });
        // 单卷正文：先联网取新的；有缓存的最多等 VOLUME_WAIT，太慢、断网或出错就先用缓存，取到后仍写回
        if (isVolume && hit) {
          const fresh = update().catch(() => null);
          e.waitUntil(fresh);
          const late = new Promise((r) => setTimeout(r, VOLUME_WAIT, null));
          const res = await Promise.race([fresh, late]);
          return res?.ok ? res : hit.res;
        }
        try {
          return await update();
        } catch {
          return hit?.res ?? json({ error: isVolume ? OFFLINE_VOLUME : '当前离线，这部分内容还没有缓存。' }, 503);
        }
      })()
    );
    return;
  }

  // 其余同源静态文件（/assets/*、图标等）：先用缓存
  e.respondWith(
    (async () => {
      const hit = await caches.match(req, { cacheName: SHELL });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && url.pathname.startsWith('/assets/')) e.waitUntil(caches.open(SHELL).then((c) => c.put(req, res.clone())));
      return res;
    })()
  );
});
