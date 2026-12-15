/**
 * Telegram Bot 推送模块（Node 20+ 原生 fetch，零第三方依赖）。
 *
 * 采用 parse_mode = 'HTML'（仅需转义 & < >），并内置 4096 字符截断保护与 5 秒超时。
 */
import type { ErrataCategory, ErrataScope, ErrataScript } from './errata-db.js';

const CATEGORY_LABEL: Record<ErrataCategory, string> = {
  typo: '错字 / 异文',
  glyph: '缺字 / 字图 / 讳字',
  punctuation: '标点 / 断句',
  structure: '卷次 / 标题 / 排版',
  other: '其他问题',
};

const MAX_MESSAGE_CHARS = 4000;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface TelegramErratumPayload {
  id: number;
  scope: ErrataScope;
  textId: string;
  juanNo: number | null;
  textTitle: string;
  juanTitle: string;
  script: ErrataScript;
  category: ErrataCategory;
  quote: string;
  context: string;
  suggestion: string;
  contact: string;
  pageUrl: string;
  ipHash: string;
  createdAt: string;
}

export function formatErratumHtml(p: TelegramErratumPayload): string {
  const cat = CATEGORY_LABEL[p.category] ?? p.category;
  const viewLabel = p.script === 'trad' ? '繁体视图' : '简体视图';
  const scopeLine =
    p.scope === 'volume'
      ? `范围：${escapeHtml(p.juanTitle || `卷 ${p.juanNo ?? ''}`)}（${viewLabel}）`
      : `范围：整部经目（${viewLabel}）`;
  const linkLabel = p.scope === 'volume' ? '打开该卷' : '打开经目页';

  const lines: string[] = [
    `<b>【勘误 #${p.id}】${escapeHtml(cat)}</b>`,
    `经目：<code>${escapeHtml(p.textId)}</code>《${escapeHtml(p.textTitle)}》`,
    scopeLine,
    `链接：<a href="${escapeHtml(p.pageUrl)}">${linkLabel}</a>`,
  ];

  if (p.quote) {
    lines.push('', '<b>原文片段</b>', `<blockquote>${escapeHtml(p.quote)}</blockquote>`);
  }
  if (p.context && p.context !== p.quote) {
    lines.push('<b>上下文</b>', escapeHtml(p.context));
  }

  lines.push('', '<b>说明与建议</b>', escapeHtml(p.suggestion));

  const submitter = p.contact ? escapeHtml(p.contact) : '匿名';
  const timeStr = p.createdAt.replace('T', ' ').replace('Z', ' UTC');
  lines.push('', `<b>提交者</b>：${submitter}`, `<b>时间</b>：${escapeHtml(timeStr)} ｜ <code>ip:${escapeHtml(p.ipHash.slice(0, 8))}</code>`);

  const full = lines.join('\n');
  if (full.length <= MAX_MESSAGE_CHARS) return full;

  // 超长时安全截断（不会切断 HTML 标签，因为 footer 较短且主内容已在纯文本段）
  const suffix = `\n…（消息过长已截断，完整内容见 errata.db #${p.id}）`;
  const plainLines = [
    `<b>【勘误 #${p.id}】${escapeHtml(cat)}</b>`,
    `经目：<code>${escapeHtml(p.textId)}</code>《${escapeHtml(p.textTitle)}》`,
    scopeLine,
    `链接：<a href="${escapeHtml(p.pageUrl)}">${linkLabel}</a>`,
    '',
    '<b>说明与建议</b>',
    escapeHtml(p.suggestion.slice(0, 1200)),
    '',
    `<b>提交者</b>：${submitter}`,
    `<b>时间</b>：${escapeHtml(timeStr)} ｜ <code>ip:${escapeHtml(p.ipHash.slice(0, 8))}</code>`,
  ].join('\n');
  return plainLines.length <= MAX_MESSAGE_CHARS ? plainLines : plainLines.slice(0, MAX_MESSAGE_CHARS - suffix.length) + suffix;
}

export interface TelegramSendResult {
  status: 'sent' | 'failed' | 'skipped';
  messageId: number | null;
  error?: string;
}

export async function sendErratumToTelegram(
  payload: TelegramErratumPayload,
  fetchImpl: typeof fetch = fetch
): Promise<TelegramSendResult> {
  const token = process.env.TG_BOT_TOKEN?.trim() ?? '';
  const chatId = process.env.TG_CHAT_ID?.trim() ?? '';
  const threadIdRaw = process.env.TG_THREAD_ID?.trim() ?? '';
  const html = formatErratumHtml(payload);

  if (!token || !chatId) {
    if (process.env.NODE_ENV !== 'production' && process.env.DAO_LOG !== '0') {
      console.log(`[errata] 未配置 Telegram，已跳过推送（#${payload.id}）：\n${html}`);
    }
    return { status: 'skipped', messageId: null, error: 'telegram-not-configured' };
  }

  const body: Record<string, unknown> = {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (threadIdRaw && /^\d+$/.test(threadIdRaw)) {
    body.message_thread_id = Number(threadIdRaw);
  }

  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5_000),
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; result?: { message_id?: number }; description?: string } | null;
    if (!res.ok || !data?.ok) {
      return {
        status: 'failed',
        messageId: null,
        error: data?.description ?? `HTTP ${res.status}`,
      };
    }
    return {
      status: 'sent',
      messageId: typeof data.result?.message_id === 'number' ? data.result.message_id : null,
    };
  } catch (err) {
    return {
      status: 'failed',
      messageId: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
