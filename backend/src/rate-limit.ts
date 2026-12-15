/**
 * 极简内存限流（固定时间窗），无外部依赖。单进程部署够用；多实例时需换成共享存储。
 *
 * - 按 IP 计数。TRUST_PROXY 决定采信哪个请求头里的真实 IP：
 *     cloudflare  只认 CF-Connecting-IP（经 Cloudflare 代理时用；源站防火墙须只放行 Cloudflare IP 段）
 *     x-real-ip   只认 X-Real-IP（直连 + Nginx 反代时用；Nginx 须 `proxy_set_header X-Real-IP $remote_addr`，
 *                 它会覆盖客户端自带的同名头，因此无法伪造）
 *     1           依次认 CF-Connecting-IP / X-Real-IP / X-Forwarded-For（仅在代理会清洗这些头时使用）
 *     未设置       忽略所有代理头，按 TCP 来源地址（直连时用，防止伪造请求头绕过限流）
 * - 另有全站总量上限，防止大量 IP 分散请求把单核 CPU 打满。
 * - 记录表有容量上限，避免被海量伪造来源撑爆内存。
 */
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context, MiddlewareHandler } from 'hono';

const TRUST_PROXY = process.env.TRUST_PROXY ?? '';
const MAX_KEYS = 10_000;

export function clientIp(c: Context): string {
  const fwd =
    TRUST_PROXY === 'cloudflare'
      ? c.req.header('cf-connecting-ip')
      : TRUST_PROXY === 'x-real-ip'
        ? c.req.header('x-real-ip')
        : TRUST_PROXY === '1'
        ? (c.req.header('cf-connecting-ip') ?? c.req.header('x-real-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0])
        : undefined;
  if (fwd?.trim()) return fwd.trim();
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export function rateLimit({
  windowMs,
  perIp,
  global,
  message = '请求过于频繁，请稍后再试',
}: {
  windowMs: number;
  perIp: number;
  global: number;
  message?: string;
}): MiddlewareHandler {
  const hits = new Map<string, number>();
  let globalCount = 0;
  let windowEnd = Date.now() + windowMs;

  return async (c, next) => {
    const now = Date.now();
    if (now >= windowEnd) {
      hits.clear();
      globalCount = 0;
      windowEnd = now + windowMs;
    }
    const ip = clientIp(c);
    const n = (hits.get(ip) ?? 0) + 1;
    if (hits.size < MAX_KEYS || hits.has(ip)) hits.set(ip, n);
    globalCount++;

    const retryAfter = Math.ceil((windowEnd - now) / 1000);
    c.header('X-RateLimit-Limit', String(perIp));
    c.header('X-RateLimit-Remaining', String(Math.max(0, perIp - n)));
    if (n > perIp || globalCount > global) {
      c.header('Retry-After', String(retryAfter));
      return c.json({ error: message, retryAfter }, 429);
    }
    await next();
  };
}
