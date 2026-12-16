/**
 * 冒烟测试的各项检查（由 scripts/smoke.mjs 调用）。页面取演示经文：DZ0001（有卷内目录）、DZ0620、DZ0664 各一卷。
 */

/** 要检查的页面：[名称, 路径, 阅读页是否竖排] */
const PAGES = [
  ['首页', '/', false],
  ['阅读（横排）', '/daozang/dz0001/1', false],
  ['阅读（竖排）', '/daozang/dz0001/1', true],
  ['经目信息', '/daozang/dz0001/info', false],
  ['检索结果', `/daozang?q=${encodeURIComponent('道')}&qi=1`, false],
  ['道历', '/daoli?d=2026-12-22', false],
  ['关于', '/about', false],
];

/** 对比度：逐个有文字的元素，按实际（叠加后的）背景算；装饰性（aria-hidden）与停用的控件不算 */
const CONTRAST = `(() => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data; return { r, g, b, a: a / 255 }; };
  const lum = ({ r, g, b }) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const blend = (t, u) => ({ r: t.r * t.a + u.r * (1 - t.a), g: t.g * t.a + u.g * (1 - t.a), b: t.b * t.a + u.b * (1 - t.a), a: 1 });
  const bgOf = (el) => { const layers = [];
    for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c.a > 0) layers.push(c); if (c.a >= 1) break; }
    let bg = rgba(getComputedStyle(document.documentElement).backgroundColor);
    if (bg.a < 1) bg = rgba(getComputedStyle(document.body).backgroundColor);
    if (bg.a < 1) bg = { r: 255, g: 255, b: 255, a: 1 };
    for (const l of layers.reverse()) bg = blend(l, bg); return bg; };
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!/\\S/.test([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''))) continue;
    if (el.closest('[aria-hidden="true"], :disabled')) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const rc = el.getBoundingClientRect(); if (!rc.width || !rc.height) continue;
    let op = 1; for (let e = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
    const bg = bgOf(el); const c = rgba(cs.color); const fg = blend({ ...c, a: c.a * op }, bg);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); const ratio = (a + 0.05) / (b + 0.05);
    const size = parseFloat(cs.fontSize); const need = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700) ? 3 : 4.5;
    if (ratio < need) out.push(ratio.toFixed(2) + ' < ' + need + ' 「' + el.textContent.trim().slice(0, 12) + '」（' + el.tagName.toLowerCase() + '.' + String(el.className).split(' ').slice(0, 3).join('.') + '）');
  }
  return [...new Set(out)].slice(0, 6);
})()`;

/**
 * 伸出屏幕的元素（可横向滚动的容器里面的不算，如竖排正文）。
 * 屏宽取 screen.width，不用 innerWidth：手机模式下内容一旦超宽，浏览器会把版面视口撑宽（innerWidth 跟着变大），比较就失效了
 */
const OVERFLOW = `(() => {
  const W = screen.width; const out = [];
  if (document.documentElement.scrollWidth > W + 1) out.push('页面宽 ' + document.documentElement.scrollWidth + ' px，屏宽 ' + W + ' px');
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || (r.right <= W + 1 && r.left >= -1)) continue;
    if (el.closest('.overflow-x-auto, .overflow-auto, .overflow-hidden, [aria-hidden="true"]') && el.closest('.overflow-x-auto, .overflow-auto, .overflow-hidden') !== el) continue;
    if (getComputedStyle(el).position === 'fixed') continue;
    out.push(el.tagName.toLowerCase() + '.' + String(el.className).split(' ').slice(0, 3).join('.') + ' 左 ' + Math.round(r.left) + ' 右 ' + Math.round(r.right));
  }
  return [...new Set(out)].slice(0, 5);
})()`;

export async function CHECKS({ page, pass, fail, stopServer }) {
  const { send, evaluate, go } = page;
  // 收集页面错误：脚本异常、console.error、资源加载失败（自托管字体可能未生成，/mock-assets/ 下的 404 不算）
  let errors = [];
  page.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !String(m.params.entry.url).includes('/mock-assets/'))
      errors.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`);
  });
  /** 界面语言默认固定简体：无头浏览器的语言多是英文，不固定会按它切成英文界面 */
  const setPrefs = async ({ theme, vertical, lang = 'zh-Hans' }) => {
    await evaluate(`localStorage.setItem('dao-theme', '${theme}'); localStorage.setItem('dao-reader-vertical', '${vertical}'); localStorage.setItem('dao-lang', '${lang}'); true`);
  };
  const desktop = () => send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const phone = () => send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });

  await desktop();
  await go('/');

  /* 1. 页面能打开、无报错（浅色、桌面宽度） */
  console.log('\n页面与报错');
  for (const [name, p, vertical] of PAGES) {
    await setPrefs({ theme: 'light', vertical });
    errors = [];
    await go(p);
    const text = await evaluate(`(document.querySelector('main')?.innerText ?? '').replace(/\\s+/g, '').length`);
    if (errors.length) fail(`${name}：无报错`, errors.slice(0, 3).join('\n      '));
    else if (text < 20) fail(`${name}：有内容`, `正文只有 ${text} 字`);
    else pass(`${name}：打开正常、无报错`);
  }

  /* 2. 对比度：浅色、深色 */
  for (const theme of ['light', 'dark']) {
    console.log(`\n对比度（${theme === 'light' ? '浅色' : '深色'}主题）`);
    for (const [name, p, vertical] of PAGES) {
      await setPrefs({ theme, vertical });
      await go(p);
      const bad = await evaluate(CONTRAST);
      if (bad.length) fail(`${name}`, bad.join('\n      '));
      else pass(name);
    }
  }

  /* 3. 手机宽度：不出屏；书签菜单不出屏 */
  console.log('\n手机宽度（375 px）');
  await phone();
  for (const [name, p, vertical] of PAGES) {
    await setPrefs({ theme: 'light', vertical });
    await go(p);
    const bad = await evaluate(OVERFLOW);
    if (bad.length) fail(`${name}：不出屏`, bad.join('\n      '));
    else pass(`${name}：不出屏`);
  }
  // 英文、繁体界面的字多、词长，另查一遍
  for (const lang of ['en', 'zh-Hant']) {
    for (const [name, p, vertical] of PAGES) {
      await setPrefs({ theme: 'light', vertical, lang });
      await go(p);
      const bad = await evaluate(OVERFLOW);
      if (bad.length) fail(`${name}（${lang}）：不出屏`, bad.join('\n      '));
      else pass(`${name}（${lang}）：不出屏`);
    }
  }
  await setPrefs({ theme: 'light', vertical: false });
  await go('/daozang/dz0001/1');
  const menu = await evaluate(`(async () => {
    document.querySelector('button[aria-label="书签"]').click();
    await new Promise((r) => setTimeout(r, 300));
    const m = [...document.querySelectorAll('div.absolute')].find((d) => d.innerText.includes('加书签'));
    if (!m) return '菜单没有打开';
    const r = m.getBoundingClientRect();
    return r.left >= 0 && r.right <= screen.width ? '' : '菜单左 ' + Math.round(r.left) + ' 右 ' + Math.round(r.right) + '，屏宽 ' + screen.width;
  })()`);
  if (menu) fail('阅读页书签菜单：不出屏', menu);
  else pass('阅读页书签菜单：不出屏');

  /* 4. 离线阅读：最后做，要停掉服务器 */
  console.log('\n离线阅读');
  await desktop();
  await setPrefs({ theme: 'light', vertical: false });
  await go('/daozang/dz0620/1');
  const sw = await evaluate(`Promise.race([navigator.serviceWorker.ready.then((r) => r.active?.state ?? ''), new Promise((r) => setTimeout(() => r('超时'), 10000))])`);
  if (sw !== 'activated') {
    fail('Service Worker 已启用', `状态：${sw}`);
    return;
  }
  await go('/daozang/dz0620/1'); // 受控后再读一次，这一卷才进缓存
  const controlled = await evaluate('!!navigator.serviceWorker.controller');
  const cachedVol = await evaluate(`caches.open('dao-data-v1').then((c) => c.match('/api/texts/dz0620/1')).then((r) => !!r)`);
  if (controlled && cachedVol) pass('Service Worker 接管页面，读过的卷已缓存');
  else fail('Service Worker 接管页面，读过的卷已缓存', `controller ${controlled}，缓存 ${cachedVol}`);
  // 字图：页面与阅读页一样用 fetch 取 index.json 和一个字图（smoke.mjs 已放进临时构建目录），停服后再取一次
  // cache: 'no-store' 绕过浏览器的 HTTP 缓存，停服后只有 Service Worker 的缓存能给出字图
  const glyphFetch = `(async () => {
    const opt = { cache: 'no-store' };
    const idx = await fetch('/mock-assets/glyphs/index.json', opt).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const gid = idx && Object.keys(idx)[0];
    const svg = gid ? await fetch('/mock-assets/glyphs/' + gid + '.svg', opt).then((r) => (r.ok ? r.text() : '')).catch(() => '') : '';
    return { n: idx ? Object.keys(idx).length : 0, gid, paths: (svg.match(/<path /g) ?? []).length };
  })()`;
  const glyphOnline = await evaluate(glyphFetch);
  if (glyphOnline.n && glyphOnline.paths) pass(`字图可取（index.json ${glyphOnline.n} 项，${glyphOnline.gid}）`);
  else fail('字图可取', JSON.stringify(glyphOnline));
  await stopServer();
  const glyphOffline = await evaluate(glyphFetch);
  if (glyphOffline.n && glyphOffline.paths) pass('停掉服务器后，取过的字图仍能从离线缓存取到');
  else fail('停掉服务器后，取过的字图仍能从离线缓存取到', JSON.stringify(glyphOffline));
  await go('/daozang/dz0620/1');
  const offlineText = await evaluate(`(document.querySelector('.dz-doc')?.innerText ?? '').replace(/\\s+/g, '').length`);
  if (offlineText > 20) pass(`停掉服务器后，读过的卷仍能打开（${offlineText} 字）`);
  else fail('停掉服务器后，读过的卷仍能打开', `正文只有 ${offlineText} 字`);
  await go('/daozang/dz0664/1');
  const msg = await evaluate(`document.querySelector('main')?.innerText.includes('还没有缓存') ?? false`);
  if (msg) pass('没读过的卷给出离线说明');
  else fail('没读过的卷给出离线说明', (await evaluate(`document.querySelector('main')?.innerText.slice(0, 80) ?? ''`)).replace(/\s+/g, ' '));
}
