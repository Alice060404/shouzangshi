/**
 * Hono 应用（不监听端口），供 index.ts 启动服务，也供测试直接调用 app.request()。
 */
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { logger } from 'hono/logger';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CACHE } from './cache.js';
import { errata } from './routes/errata.js';
import { huizi } from './routes/huizi.js';
import { catalog, search, texts } from './routes/texts.js';
import { db } from './db.js';
import { HSTS } from './security.js';
import { createPages, NOINDEX, robotsTxt, securityTxt } from './seo.js';
import { serveSpa } from './static.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const isProd = process.env.NODE_ENV === 'production';
const NO_API_CACHE = !isProd && process.env.DAO_API_NO_CACHE === '1';
const STATIC_DIR = process.env.STATIC_DIR
  ? path.resolve(process.env.STATIC_DIR)
  : path.resolve(__dirname, '../../frontend/dist');

export const app = new Hono();
// 服务器直出的页面、sitemap，以及经目信息页的「相关」（圣诞、道史、道韵），读 dist/data 或开发时的 frontend/src/data
const pages = createPages(db, [path.join(STATIC_DIR, 'data'), path.resolve(__dirname, '../../frontend/src/data')]);

if (!isProd && process.env.DAO_LOG !== '0') app.use('*', logger());
app.use('*', compress());
// HTTPS 严格传输：只在生产模式（本地 http 开发不发，浏览器对 http 响应里的这个头也不理）
if (isProd)
  app.use('*', async (c, next) => {
    // 先设好：之后 c.body / c.json 造的响应都会带上（node-server 下响应造好再改头不生效，见下面 api 的说明）
    c.header('Strict-Transport-Security', HSTS);
    await next();
  });

const api = new Hono()
  .use('*', async (c, next) => {
    // 允许搜索引擎渲染页面时抓取接口，但不把接口 JSON 本身编入搜索结果（对应 robots.txt 放行数据接口）
    c.header('X-Robots-Tag', 'noindex');
    await next();
    // 路由自己设了策略就保留；成功的 GET / HEAD 默认按目录类缓存；其余（错误、限流）一律不缓存
    // 本地开发（npm run dev）不让浏览器缓存接口：重新导入数据后刷新页面就能看到，不用等 max-age 过期
    const want =
      (c.req.method !== 'GET' && c.req.method !== 'HEAD') || c.res.status !== 200 || NO_API_CACHE
        ? CACHE.none
        : (c.res.headers.get('Cache-Control') ?? CACHE.catalog);
    const needCache = c.res.headers.get('Cache-Control') !== want;
    const needNoindex = c.res.headers.get('X-Robots-Tag') !== 'noindex';
    if (needCache || needNoindex) {
      // @hono/node-server 会沿用最初构造响应时的头，直接改 c.res.headers 不生效，需重建响应；
      // 而 Hono 给 c.res 赋值时会把旧响应的头拷到新响应上，所以要在赋值之后再设置
      c.res = new Response(c.res.body, c.res);
      if (needCache) c.res.headers.set('Cache-Control', want);
      if (needNoindex) c.res.headers.set('X-Robots-Tag', 'noindex');
    }
  })
  .get('/health', (c) => {
    c.header('Cache-Control', CACHE.none);
    const m = process.memoryUsage();
    const mb = (n: number) => Math.round((n / 1024 / 1024) * 10) / 10;
    return c.json({ ok: true, env: isProd ? 'production' : 'development', rssMB: mb(m.rss), heapUsedMB: mb(m.heapUsed) });
  })
  .route('/catalog', catalog)
  .route('/texts', texts)
  .route('/search', search)
  // 引到这部经的神仙圣诞、道史大事、道韵曲目（经目信息页用）
  .get('/related/:id', (c) => c.json(pages.related(c.req.param('id'))))
  .route('/huizi', huizi)
  .route('/errata', errata);

app.route('/api', api);

// 搜索引擎：robots.txt、sitemap.xml（经目与卷导入后不常变，进程内只生成一次；换库会重启进程）
let sitemapXml: string | null = null;
app.get('/robots.txt', (c) => c.text(robotsTxt(), 200, { 'Cache-Control': CACHE.catalog }));
// 报告安全问题的联系方式（RFC 9116），邮箱读 contact.json
const security = securityTxt(pages.contactEmail());
app.get('/.well-known/security.txt', (c) =>
  security ? c.text(security, 200, { 'Cache-Control': CACHE.catalog }) : c.notFound()
);
// 讳字字形图（讳字页直出与图片 sitemap 引用）：/huizi/{id}.svg 为主字形，/huizi/{id}.2.svg 起为另几种写法
app.get('/huizi/:file{[a-z0-9-]+(?:\\.[0-9]+)?\\.svg}', (c) => {
  const m = /^([a-z0-9-]+)(?:\.([0-9]+))?\.svg$/.exec(c.req.param('file'))!;
  const svg = pages.huiziSvg(m[1], m[2] ? Number(m[2]) : 1);
  if (!svg) return c.notFound();
  return c.body(svg, 200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': CACHE.catalog, 'X-Content-Type-Options': 'nosniff' });
});
app.get('/sitemap.xml', (c) => {
  if (NOINDEX) return c.notFound();
  sitemapXml ??= pages.sitemap();
  return c.body(sitemapXml, 200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': CACHE.catalog });
});
app.all('/api/*', (c) => c.json({ error: 'Not Found' }, 404, { 'Cache-Control': CACHE.none, 'X-Robots-Tag': 'noindex' }));

if (isProd) {
  if (fs.existsSync(path.join(STATIC_DIR, 'index.html'))) {
    app.use('*', serveSpa(STATIC_DIR, pages.page));
  } else {
    console.warn(`[static] 未找到 ${STATIC_DIR}/index.html，请先执行 npm run build`);
  }
}

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: '服务器内部错误' }, 500, { 'Cache-Control': CACHE.none });
});
