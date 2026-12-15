/**
 * 生产模式下托管 frontend/dist 的极简静态文件处理器（无额外依赖）。
 * - /assets/* 为 Vite 带哈希文件名，强缓存一年；/sw.js 与 manifest 不缓存
 * - 其他未命中路径回退 index.html（SPA 前端路由）；传了 render 的，按网址把这一页的标题与正文写进去（见 seo.ts），
 *   前端没有的网址回 404
 * - 页面带 Content-Security-Policy（按 index.html 算，见 security.ts）
 * - 静态文件读过一次留在内存（按修改时间与大小判断是否换了），按网址写出的页面留最近用过的一批（见 PAGE_CACHE_*）；
 *   都带 ETag，浏览器带 If-None-Match 来确认时内容没变就回 304，不再整份重发
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MiddlewareHandler } from 'hono';
import { cspHeader } from './security.js';
import { renderIndex, type Page } from './seo.js';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
};

/** 每次都向服务器确认：Service Worker 脚本（换版本靠它）与 manifest */
const NO_CACHE = new Set(['/sw.js', '/manifest.webmanifest']);

/** 超过这个大小的静态文件不留内存，每次照读 */
const FILE_CACHE_MAX = 2 * 1024 * 1024;
/** 按网址写出的页面：最多留多少页、合计多少字节（阅读页是整卷正文，几十 KB 一页） */
const PAGE_CACHE_MAX = 200;
const PAGE_CACHE_BYTES = 16 * 1024 * 1024;

/** 弱 ETag（经 compress 压缩后字节会变，内容不变，所以用 W/） */
const etagOf = (body: string | Uint8Array) => `W/"${crypto.createHash('sha1').update(body).digest('base64url').slice(0, 22)}"`;

/** If-None-Match 里有这个 ETag（可能是逗号分隔的多个，或 *） */
function fresh(header: string | undefined, etag: string) {
  if (!header) return false;
  if (header.trim() === '*') return true;
  const bare = (t: string) => t.trim().replace(/^W\//, '');
  return header.split(',').some((t) => bare(t) === bare(etag));
}

interface CachedFile {
  mtimeMs: number;
  size: number;
  body: Uint8Array<ArrayBuffer>;
  etag: string;
}

interface CachedPage {
  status: 200 | 404;
  html: string;
  etag: string;
  bytes: number;
}

export function serveSpa(distDir: string, render?: (pathname: string, search: URLSearchParams) => Page | null): MiddlewareHandler {
  const root = path.resolve(distDir);
  const indexFile = path.join(root, 'index.html');
  let indexHtml: Uint8Array<ArrayBuffer> | null = null;
  let template: string | null = null;
  let csp: Record<string, string> | null = null;
  let indexEtag: string | null = null;
  const files = new Map<string, CachedFile>();
  /** Map 按插入顺序排，命中时删了重插，最旧的在最前，超了从前面删 */
  const pages = new Map<string, CachedPage>();
  let pageBytes = 0;

  function cachePage(key: string, pg: CachedPage) {
    pages.set(key, pg);
    pageBytes += pg.bytes;
    for (const [k, v] of pages) {
      if (pages.size <= PAGE_CACHE_MAX && pageBytes <= PAGE_CACHE_BYTES) break;
      pages.delete(k);
      pageBytes -= v.bytes;
    }
  }

  return async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
    let urlPath: string;
    try {
      urlPath = decodeURIComponent(new URL(c.req.url).pathname);
    } catch {
      // 坏的百分号编码（如 /%E0%A4）：当作不存在的页，回 404 页而不是 500
      urlPath = '/__bad-url__';
    }
    if (urlPath.startsWith('/api/')) return next();

    const file = path.resolve(root, '.' + urlPath);
    // 防目录穿越
    if (file.startsWith(root + path.sep)) {
      try {
        const stat = await fs.promises.stat(file);
        if (stat.isFile()) {
          let hit = files.get(file);
          if (!hit || hit.mtimeMs !== stat.mtimeMs || hit.size !== stat.size) {
            const body = new Uint8Array(await fs.promises.readFile(file));
            hit = { mtimeMs: stat.mtimeMs, size: stat.size, body, etag: etagOf(body) };
            if (stat.size <= FILE_CACHE_MAX) files.set(file, hit);
            else files.delete(file);
          }
          const ext = path.extname(file).toLowerCase();
          const headers = {
            'Content-Type': MIME[ext] ?? 'application/octet-stream',
            'Cache-Control': urlPath.startsWith('/assets/')
              ? 'public, max-age=31536000, immutable'
              : NO_CACHE.has(urlPath)
                ? 'no-cache'
                : 'public, max-age=3600',
            ETag: hit.etag,
          };
          if (fresh(c.req.header('If-None-Match'), hit.etag)) return c.body(null, 304, headers);
          return c.body(hit.body, 200, headers);
        }
      } catch {
        /* 不存在则继续回退 */
      }
    }

    // 带扩展名的资源未命中 → 404，而不是返回 index.html
    if (path.extname(urlPath)) return c.notFound();

    const url = new URL(c.req.url);
    template ??= await fs.promises.readFile(indexFile, 'utf8');
    csp ??= cspHeader(template);
    const inm = c.req.header('If-None-Match');
    if (render) {
      // 页面只随网址与数据变；数据随构建发布、换库会重启进程，所以进程内可以照网址留着
      const key = urlPath + url.search;
      let hit = pages.get(key);
      if (hit) {
        pages.delete(key);
        pages.set(key, hit);
      } else {
        const pg = render(urlPath, url.searchParams);
        if (pg) {
          const html = renderIndex(template, pg);
          hit = { status: pg.status, html, etag: etagOf(html), bytes: Buffer.byteLength(html) };
          cachePage(key, hit);
        }
      }
      if (hit) {
        const headers = { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache', ETag: hit.etag, ...csp };
        if (hit.status === 200 && fresh(inm, hit.etag)) return c.body(null, 304, headers);
        return c.body(hit.html, hit.status, headers);
      }
    }
    indexHtml ??= new Uint8Array(await fs.promises.readFile(indexFile));
    indexEtag ??= etagOf(indexHtml);
    const headers = { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache', ETag: indexEtag, ...csp };
    if (fresh(inm, indexEtag)) return c.body(null, 304, headers);
    return c.body(indexHtml, 200, headers);
  };
}
