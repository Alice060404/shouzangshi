/**
 * 安全响应头（只在生产模式）：
 * - Strict-Transport-Security：所有响应都带，只管 dao.litcheng.com 本身（不加 includeSubDomains、preload）；
 * - Content-Security-Policy：只加在页面（HTML）上，按构建出的 index.html 算：
 *   内联脚本（首屏主题、载入字体样式表）按 sha256 放行，不开 'unsafe-inline'；静态资源域名（字体、字图、书影，
 *   即 VITE_ASSET_BASE_URL）从 index.html 里的外链取，换域名不用改这里。
 *   另放行：Cloudflare Turnstile（勘误验证）、Cloudflare Web Analytics（Cloudflare 自动注入的统计脚本）、哔哩哔哩播放器（道韵）。
 * - 现在默认只报告不拦（Content-Security-Policy-Report-Only，违规只在浏览器控制台里列出）：Cloudflare 会往页面里
 *   注入自己的脚本（如 Bot Fight Mode 的 JavaScript 检测），本地测不到。上线后在线上页面的控制台看几天，没有违规再把
 *   下面 cspMode 的默认改成 enforce（2026-12-14 起，见 ROADMAP）。环境变量 CSP=enforce 拦截，CSP=report-only 只报告，CSP=off 不发。
 * 原有的 X-Content-Type-Options、X-Frame-Options、Referrer-Policy 由 nginx 加（deploy/nginx-dao.conf），这里不重复。
 */
import crypto from 'node:crypto';

export const HSTS = 'max-age=31536000';

/** 内联脚本（没有 src、类型是 JavaScript 的）的 sha256，形如 'sha256-…' */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1];
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
    if (type && type !== 'module' && type !== 'text/javascript' && type !== 'application/javascript') continue; // JSON-LD 等数据块不执行
    // 浏览器解析 HTML 时先把 CRLF、单独的 CR 换成 LF，再对脚本内容算哈希；index.html 在 Windows 上构建时是 CRLF
    const code = m[2].replace(/\r\n?/g, '\n');
    out.push(`'sha256-${crypto.createHash('sha256').update(code, 'utf8').digest('base64')}'`);
  }
  return [...new Set(out)];
}

/** index.html 里 href / src 引到的外站域名（静态资源域，如 https://static.litcheng.com） */
export function assetOrigins(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/\b(?:href|src)\s*=\s*["'](https?:\/\/[^/"']+)/gi)) out.add(m[1]);
  return [...out];
}

const TURNSTILE = 'https://challenges.cloudflare.com';
const CF_ANALYTICS_SCRIPT = 'https://static.cloudflareinsights.com';
const CF_ANALYTICS_BEACON = 'https://cloudflareinsights.com';
const BILIBILI_PLAYER = 'https://player.bilibili.com';

/** 按构建出的 index.html 拼出 CSP */
export function buildCsp(html: string): string {
  const assets = assetOrigins(html).join(' ');
  const hashes = inlineScriptHashes(html).join(' ');
  const src = (...xs: string[]) => xs.filter(Boolean).join(' ');
  return [
    `default-src 'self'`,
    `script-src ${src("'self'", hashes, TURNSTILE, CF_ANALYTICS_SCRIPT)}`,
    // React 的 style 属性与服务器直出正文里的少量内联样式
    `style-src ${src("'self'", "'unsafe-inline'", assets)}`,
    `font-src ${src("'self'", 'data:', assets)}`,
    `img-src ${src("'self'", 'data:', 'blob:', assets)}`,
    `media-src ${src("'self'", assets)}`,
    `connect-src ${src("'self'", assets, CF_ANALYTICS_BEACON)}`,
    `frame-src ${src(BILIBILI_PLAYER, TURNSTILE)}`,
    `worker-src 'self'`,
    `manifest-src 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'self'`,
  ].join('; ');
}

export type CspMode = 'enforce' | 'report-only' | 'off';
export const cspMode = (v = process.env.CSP): CspMode => (v === 'off' ? 'off' : v === 'enforce' ? 'enforce' : 'report-only');

/** 页面响应要加的 CSP 头（off 时为空） */
export function cspHeader(html: string, mode: CspMode = cspMode()): Record<string, string> {
  if (mode === 'off') return {};
  return { [mode === 'report-only' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy']: buildCsp(html) };
}
