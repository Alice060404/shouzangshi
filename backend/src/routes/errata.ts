/**
 * 免登录勘误上报接口：POST /api/errata
 *
 * 防护顺序：
 *   1. 功能开关（ERRATA_ENABLED=0 时返回 503）
 *   2. 内存限流（复用 rate-limit.ts）
 *   3. 请求体解析与蜜罐检测（website 非空则静默返回 200）
 *   4. 字段格式与长度校验
 *   5. dao.db 核验经目（与卷号）真实存在，并补全权威经名/卷名
 *   6. Cloudflare Turnstile siteverify 校验
 *   7. 短时内容去重（防连点或重复刷屏）
 *   8. 写入独立 errata.db（方案 B 留底）后即回复读者；Telegram 在后台推送并回写结果，
 *      推送失败的由 startErrataRetry 定时补推
 */
import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { db as defaultDaoDb } from '../db.js';
import {
  getErrataStore,
  type ErrataCategory,
  type ErrataScope,
  type ErrataScript,
  type ErrataStore,
  type ErratumRow,
} from '../errata-db.js';
import { ID_RE } from '../ids.js';
import { clientIp, rateLimit } from '../rate-limit.js';
import { sendErratumToTelegram, type TelegramErratumPayload, type TelegramSendResult } from '../telegram.js';
import { verifyTurnstile, type TurnstileVerifyResult } from '../turnstile.js';

const VALID_SCOPES = new Set<ErrataScope>(['text', 'volume']);
const VALID_SCRIPTS = new Set<ErrataScript>(['simp', 'trad']);
const VALID_CATEGORIES = new Set<ErrataCategory>(['typo', 'glyph', 'punctuation', 'structure', 'other']);

const MAX_QUOTE = 1000;
const MAX_CONTEXT = 1200;
const MIN_SUGGESTION = 2;
const MAX_SUGGESTION = 1000;
const MAX_CONTACT = 100;
const DEDUP_WINDOW_MS = 10 * 60_000;
const MAX_DEDUP_KEYS = 2000;
/** 请求体上限：各字段上限合计约 3300 字，按 JSON 转义最坏 6 字节一字约 20 KB、加人机验证令牌，32 KB 足够；超过的不读完就拒 */
const MAX_BODY = 32 * 1024;

/** 单 IP / 全站每 10 分钟的提交上限（Turnstile 才是主防线，这里只防滥刷，给校读一卷的读者留足余地） */
const DEFAULT_RATE_PER_IP = 10;
const DEFAULT_RATE_GLOBAL = 60;

/** 补推：每条最多推 5 次，只补 24 小时内、且已提交 1 分钟以上的（避开正在推送的） */
const RETRY_MAX_ATTEMPTS = 5;
const RETRY_MAX_AGE_MS = 24 * 3600_000;
const RETRY_MIN_AGE_MS = 60_000;
const RETRY_BATCH = 10;
const RETRY_INTERVAL_MS = 10 * 60_000;

function trimStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

const DEV_IP_SALT = 'dao-errata-dev-salt';

/** 生产环境必须配置 IP 哈希盐：用公开的默认盐，IP 摘要可被穷举还原 */
function ipSaltMissing(): boolean {
  return process.env.NODE_ENV === 'production' && !process.env.ERRATA_IP_SALT?.trim();
}

/** 启动时检查勘误配置，缺项时打出警告（不阻止启动，缺项时勘误接口会拒收） */
export function warnErrataConfig(): void {
  if (process.env.ERRATA_ENABLED === '0' || process.env.NODE_ENV !== 'production') return;
  const missing = [
    ['ERRATA_IP_SALT', process.env.ERRATA_IP_SALT],
    ['TURNSTILE_SECRET_KEY', process.env.TURNSTILE_SECRET_KEY],
    ['TG_BOT_TOKEN', process.env.TG_BOT_TOKEN],
    ['TG_CHAT_ID', process.env.TG_CHAT_ID],
  ]
    .filter(([, v]) => !v?.trim())
    .map(([k]) => k);
  if (missing.length) {
    console.error(`[errata] 勘误配置缺 ${missing.join('、')}（见 deploy/errata.env.example）`);
  }
}

function hashIp(ip: string): string {
  const salt = process.env.ERRATA_IP_SALT?.trim() || DEV_IP_SALT;
  return crypto.createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}

function normalizeForDedup(s: string): string {
  return s.replace(/\s+/g, '').toLowerCase();
}

function buildPageUrl(textId: string, scope: ErrataScope, juanNo: number | null, script: ErrataScript): string {
  const base = (process.env.SITE_URL?.trim() || 'https://dao.litcheng.com').replace(/\/+$/, '');
  const slug = textId.toLowerCase();
  const path = scope === 'volume' && juanNo !== null ? `/daozang/${slug}/${juanNo}` : `/daozang/${slug}/info`;
  return script === 'trad' ? `${base}${path}?t=1` : `${base}${path}`;
}

type SendTelegramFn = (payload: TelegramErratumPayload) => Promise<TelegramSendResult>;

/** 进行中的后台推送（测试与停机时可等它们推完） */
const inflight = new Set<Promise<void>>();

export function settleErrataPushes(): Promise<void> {
  return Promise.all([...inflight]).then(() => undefined);
}

async function pushAndRecord(store: ErrataStore, send: SendTelegramFn, payload: TelegramErratumPayload): Promise<void> {
  let result: TelegramSendResult;
  try {
    result = await send(payload);
  } catch (err) {
    result = { status: 'failed', messageId: null, error: err instanceof Error ? err.message : String(err) };
  }
  try {
    store.updateTelegram(payload.id, result.status, result.messageId, result.error ?? '');
  } catch (err) {
    console.error(`[errata] #${payload.id} 回写推送状态失败：`, err);
  }
  if (result.status === 'failed') {
    console.error(`[errata] #${payload.id} Telegram 推送失败：${result.error ?? 'unknown'}`);
  }
}

function pushInBackground(store: ErrataStore, send: SendTelegramFn, payload: TelegramErratumPayload): void {
  const p = pushAndRecord(store, send, payload).finally(() => inflight.delete(p));
  inflight.add(p);
}

function rowToPayload(r: ErratumRow): TelegramErratumPayload {
  return {
    id: r.id,
    scope: r.scope,
    textId: r.text_id,
    juanNo: r.juan_no,
    textTitle: r.text_title,
    juanTitle: r.juan_title,
    script: r.script,
    category: r.category,
    quote: r.quote,
    context: r.context,
    suggestion: r.suggestion,
    contact: r.contact,
    pageUrl: r.page_url,
    ipHash: r.ip_hash,
    createdAt: r.created_at,
  };
}

const isoSec = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** 补推一批推送失败或中断的勘误，返回本次尝试的条数 */
export async function retryUnsentErrata({
  store = getErrataStore(),
  send = (payload: TelegramErratumPayload) => sendErratumToTelegram(payload),
  now = Date.now(),
}: { store?: ErrataStore; send?: SendTelegramFn; now?: number } = {}): Promise<number> {
  const rows = store.listUnsent({
    maxAttempts: RETRY_MAX_ATTEMPTS,
    since: isoSec(now - RETRY_MAX_AGE_MS),
    until: isoSec(now - RETRY_MIN_AGE_MS),
    limit: RETRY_BATCH,
  });
  for (const r of rows) {
    await pushAndRecord(store, send, rowToPayload(r));
  }
  return rows.length;
}

/** 启动定时补推（仅在勘误开启且配置了 Telegram 时）；定时器不阻止进程退出 */
export function startErrataRetry(): void {
  if (process.env.ERRATA_ENABLED === '0') return;
  if (!process.env.TG_BOT_TOKEN?.trim() || !process.env.TG_CHAT_ID?.trim()) return;
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    retryUnsentErrata()
      .then((n) => {
        if (n > 0) console.log(`[errata] 已补推 ${n} 条勘误`);
      })
      .catch((err) => console.error('[errata] 补推失败：', err))
      .finally(() => {
        running = false;
      });
  };
  setTimeout(tick, 30_000).unref();
  setInterval(tick, RETRY_INTERVAL_MS).unref();
}

export interface ErrataRouteDeps {
  daoDb?: Database.Database;
  getStore?: () => ErrataStore;
  verifyTurnstileFn?: (args: { token: string; remoteIp?: string }) => Promise<TurnstileVerifyResult>;
  sendTelegramFn?: SendTelegramFn;
  ratePerIp?: number;
  rateGlobal?: number;
  rateWindowMs?: number;
}

export function createErrataRouter(deps: ErrataRouteDeps = {}): Hono {
  const daoDb = deps.daoDb ?? defaultDaoDb;
  const getStore = deps.getStore ?? getErrataStore;
  const verifyTurnstileFn = deps.verifyTurnstileFn ?? ((args) => verifyTurnstile(args));
  const sendTelegramFn = deps.sendTelegramFn ?? ((payload) => sendErratumToTelegram(payload));

  const perIp = deps.ratePerIp ?? (Number(process.env.ERRATA_RATE_PER_IP) || DEFAULT_RATE_PER_IP);
  const globalMax = deps.rateGlobal ?? (Number(process.env.ERRATA_RATE_GLOBAL) || DEFAULT_RATE_GLOBAL);
  const windowMs = deps.rateWindowMs ?? 10 * 60_000;

  const recent = new Map<string, number>();

  const router = new Hono();

  router.post(
    '/',
    async (c, next) => {
      if (process.env.ERRATA_ENABLED === '0') {
        return c.json({ error: '勘误功能暂未开启' }, 503);
      }
      if (ipSaltMissing()) {
        return c.json({ error: '勘误服务尚未完成配置' }, 503);
      }
      await next();
    },
    rateLimit({
      windowMs,
      perIp,
      global: globalMax,
      message: '提交过于频繁，请 10 分钟后再试',
    }),
    bodyLimit({ maxSize: MAX_BODY, onError: (c) => c.json({ error: '提交内容过长' }, 413) }),
    async (c) => {
      let raw: Record<string, unknown>;
      try {
        const parsed = await c.req.json();
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return c.json({ error: '请求格式不正确' }, 400);
        }
        raw = parsed as Record<string, unknown>;
      } catch {
        return c.json({ error: '请求体必须为 JSON' }, 400);
      }

      // 蜜罐字段：正常用户不可见不会填写，命中则静默丢弃
      if (trimStr(raw.website)) {
        return c.json({ ok: true });
      }

      const scope = trimStr(raw.scope) as ErrataScope;
      if (!VALID_SCOPES.has(scope)) {
        return c.json({ error: '勘误范围无效' }, 400);
      }

      const textId = trimStr(raw.textId).toUpperCase();
      if (!ID_RE.test(textId)) {
        return c.json({ error: '经目编号格式无效' }, 400);
      }

      let juanNo: number | null = null;
      if (scope === 'volume') {
        const j = typeof raw.juan === 'number' ? raw.juan : Number(raw.juan);
        if (!Number.isInteger(j) || j < 0 || j > 10000) {
          return c.json({ error: '卷号无效' }, 400);
        }
        juanNo = j;
      }

      const scriptRaw = trimStr(raw.script) || 'simp';
      if (!VALID_SCRIPTS.has(scriptRaw as ErrataScript)) {
        return c.json({ error: '字形视图参数无效' }, 400);
      }
      const script = scriptRaw as ErrataScript;

      const category = trimStr(raw.category) as ErrataCategory;
      if (!VALID_CATEGORIES.has(category)) {
        return c.json({ error: '请选择有效的勘误类型' }, 400);
      }

      const quote = trimStr(raw.quote);
      const context = trimStr(raw.context);
      const suggestion = trimStr(raw.suggestion);
      const contact = trimStr(raw.contact);

      if (quote.length > MAX_QUOTE) {
        return c.json({ error: `原文片段不能超过 ${MAX_QUOTE} 字` }, 400);
      }
      if (context.length > MAX_CONTEXT) {
        return c.json({ error: `上下文不能超过 ${MAX_CONTEXT} 字` }, 400);
      }
      if (suggestion.length < MIN_SUGGESTION || suggestion.length > MAX_SUGGESTION) {
        return c.json({ error: `勘误说明需在 ${MIN_SUGGESTION} 至 ${MAX_SUGGESTION} 字之间` }, 400);
      }
      if (contact.length > MAX_CONTACT) {
        return c.json({ error: `联系方式不能超过 ${MAX_CONTACT} 字` }, 400);
      }

      // 核验经目（与卷）真实存在，并取权威标题
      const textRow = daoDb
        .prepare('SELECT id, title_s, title_t FROM texts WHERE id = ?')
        .get(textId) as { id: string; title_s: string; title_t: string } | undefined;
      if (!textRow) {
        return c.json({ error: '未找到对应的经目' }, 400);
      }

      let juanTitle = '';
      if (scope === 'volume' && juanNo !== null) {
        const volRow = daoDb
          .prepare('SELECT title_s, title_t FROM volumes WHERE text_id = ? AND juan_no = ?')
          .get(textId, juanNo) as { title_s: string; title_t: string } | undefined;
        if (!volRow) {
          return c.json({ error: '未找到对应的经卷' }, 400);
        }
        juanTitle = script === 'trad' ? volRow.title_t : volRow.title_s;
      }
      const textTitle = script === 'trad' ? textRow.title_t : textRow.title_s;

      // 人机验证
      const ip = clientIp(c);
      const turnstileToken = trimStr(raw.turnstileToken);
      const verify = await verifyTurnstileFn({ token: turnstileToken, remoteIp: ip });
      if (!verify.ok) {
        if (verify.reason === 'missing-secret' || verify.reason === 'missing-hostnames') {
          return c.json({ error: '勘误服务尚未完成人机验证配置' }, 503);
        }
        return c.json({ error: '人机验证未通过，请刷新验证后重试' }, 400);
      }

      // 短时内存去重
      const ipHash = hashIp(ip);
      const now = Date.now();
      for (const [k, exp] of recent) {
        if (exp <= now) recent.delete(k);
      }
      const dedupKey = crypto
        .createHash('sha256')
        .update(`${ipHash}|${scope}|${textId}|${juanNo ?? ''}|${normalizeForDedup(suggestion)}`)
        .digest('hex');
      if (recent.has(dedupKey)) {
        return c.json({ error: '这条勘误刚刚已经提交过了，无需重复提交' }, 429);
      }
      if (recent.size >= MAX_DEDUP_KEYS) {
        const firstKey = recent.keys().next().value;
        if (firstKey) recent.delete(firstKey);
      }
      recent.set(dedupKey, now + DEDUP_WINDOW_MS);

      const pageUrl = buildPageUrl(textId, scope, juanNo, script);
      const userAgent = (c.req.header('user-agent') ?? '').slice(0, 250);

      // 1. 先落盘独立 errata.db
      const store = getStore();
      const { id, createdAt } = store.insert({
        scope,
        textId,
        juanNo,
        textTitle,
        juanTitle,
        script,
        category,
        quote,
        context,
        suggestion,
        contact,
        pageUrl,
        ipHash,
        userAgent,
      });

      // 2. 先回复读者，Telegram 在后台推送并回写状态（推送失败不影响留底，由定时补推）
      pushInBackground(store, sendTelegramFn, {
        id,
        scope,
        textId,
        juanNo,
        textTitle,
        juanTitle,
        script,
        category,
        quote,
        context,
        suggestion,
        contact,
        pageUrl,
        ipHash,
        createdAt,
      });

      return c.json({ ok: true, id });
    }
  );

  return router;
}

export const errata = createErrataRouter();
