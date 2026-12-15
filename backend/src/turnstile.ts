/**
 * Cloudflare Turnstile 服务端校验（siteverify）。
 *
 * - 生产环境要求配置 TURNSTILE_SECRET_KEY，并严格校验 success、action 与 hostname。
 * - 允许的主机名通过 TURNSTILE_HOSTNAMES（逗号分隔）指定；未设置时从 SITE_URL 提取 hostname。
 * - 非生产环境若使用 Cloudflare 官方测试密钥（1x0000...），Turnstile 返回的 hostname 为 example.com 且 action 可能为空，
 *   此时仅在非生产且检测到测试密钥时放宽 hostname/action 检查，生产环境始终 fail-closed。
 */

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TEST_SECRET_PREFIX = '1x00000000000000000000';

export const ERRATA_TURNSTILE_ACTION = 'errata';

export interface TurnstileVerifyResult {
  ok: boolean;
  reason?: string;
  skipped?: boolean;
}

interface SiteverifyPayload {
  success?: boolean;
  hostname?: string;
  action?: string;
  'error-codes'?: string[];
}

function parseExpectedHostnames(): Set<string> {
  const raw = process.env.TURNSTILE_HOSTNAMES?.trim();
  if (raw) {
    return new Set(
      raw
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean)
    );
  }
  const siteUrl = process.env.SITE_URL?.trim();
  if (siteUrl) {
    try {
      const host = new URL(siteUrl).hostname.toLowerCase();
      if (host) return new Set([host]);
    } catch {
      // ignore invalid SITE_URL
    }
  }
  return new Set();
}

export async function verifyTurnstile({
  token,
  remoteIp,
  expectedAction = ERRATA_TURNSTILE_ACTION,
  fetchImpl = fetch,
}: {
  token: string;
  remoteIp?: string;
  expectedAction?: string;
  fetchImpl?: typeof fetch;
}): Promise<TurnstileVerifyResult> {
  const isProd = process.env.NODE_ENV === 'production';
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim() ?? '';

  if (!secret) {
    if (isProd) {
      return { ok: false, reason: 'missing-secret' };
    }
    return { ok: true, skipped: true };
  }

  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    return { ok: false, reason: 'invalid-token' };
  }

  const isTestSecret = !isProd && secret.startsWith(TEST_SECRET_PREFIX);
  const expectedHostnames = parseExpectedHostnames();
  if (isProd && expectedHostnames.size === 0) {
    return { ok: false, reason: 'missing-hostnames' };
  }

  const params = new URLSearchParams({ secret, response: token });
  if (remoteIp && remoteIp !== 'unknown') {
    params.set('remoteip', remoteIp);
  }

  let data: SiteverifyPayload;
  try {
    const res = await fetchImpl(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: params,
    });
    if (!res.ok) {
      return { ok: false, reason: `http-${res.status}` };
    }
    data = (await res.json()) as SiteverifyPayload;
  } catch {
    return { ok: false, reason: 'network-error' };
  }

  if (data.success !== true) {
    return { ok: false, reason: (data['error-codes'] ?? ['verify-failed']).join(',') };
  }

  if (!isTestSecret) {
    if (data.action !== expectedAction) {
      return { ok: false, reason: 'action-mismatch' };
    }
    const hostname = (data.hostname ?? '').toLowerCase();
    if (expectedHostnames.size > 0 && !expectedHostnames.has(hostname)) {
      return { ok: false, reason: 'hostname-mismatch' };
    }
  }

  return { ok: true };
}
