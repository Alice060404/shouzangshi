/**
 * 免登录勘误上报弹窗：支持整部（经目）与单卷两种范围，支持划词自动带入原文与上下文。
 * Cloudflare Turnstile 脚本仅在弹窗打开且配置了 VITE_TURNSTILE_SITE_KEY 时按需懒加载。
 */
import { CheckCircle2, Flag, Loader2, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { msg, tn, useT } from '../i18n';

export type ErrataCategory = 'typo' | 'glyph' | 'punctuation' | 'structure' | 'other';

const CATEGORIES: { value: ErrataCategory; label: string }[] = [
  { value: 'typo', label: msg('错字 / 异文') },
  { value: 'glyph', label: msg('缺字 / 字图 / 讳字') },
  { value: 'punctuation', label: msg('标点 / 断句') },
  { value: 'structure', label: msg('卷次 / 标题 / 排版') },
  { value: 'other', label: msg('其他') },
];

const SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim() ?? '';
const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action?: string;
      theme?: 'auto' | 'light' | 'dark';
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    }
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let turnstileLoadPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstileLoadPromise) return turnstileLoadPromise;

  turnstileLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile 未就绪'))));
      existing.addEventListener('error', () => reject(new Error(msg('人机验证脚本加载失败'))));
      return;
    }
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile) resolve(window.turnstile);
      else reject(new Error('Turnstile 未就绪'));
    };
    script.onerror = () => {
      turnstileLoadPromise = null;
      reject(new Error(msg('人机验证脚本加载失败，请检查网络')));
    };
    document.head.appendChild(script);
  });

  return turnstileLoadPromise;
}

export interface ErrataTarget {
  scope: 'text' | 'volume';
  textId: string;
  textTitle: string;
  juan?: number;
  juanTitle?: string;
  script: 'simp' | 'trad';
  quote?: string;
  context?: string;
}

export function ErrataModal({ target, onClose }: { target: ErrataTarget | null; onClose: () => void }) {
  const t = useT();
  const [scope, setScope] = useState<'text' | 'volume'>('text');
  const [category, setCategory] = useState<ErrataCategory>('typo');
  const [quote, setQuote] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [contact, setContact] = useState('');
  const [website, setWebsite] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileError, setTurnstileError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedId, setSubmittedId] = useState<number | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  const widgetHostRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const suggestionRef = useRef<HTMLTextAreaElement>(null);

  // 已写了内容但还没提交时，关闭前先确认，免得误点遮罩或按 Esc 丢了草稿
  // 划词带入的上下文只在原文片段没改过时有效；改了片段，上下文里【】标的就不是这句了，不再附上
  const quoteUntouched = !!target && quote.trim() === (target.quote ?? '').trim();
  const context = target?.context && quoteUntouched ? target.context : '';

  const dirty =
    !!target &&
    submittedId === null &&
    (suggestion.trim() !== '' || contact.trim() !== '' || !quoteUntouched);
  const requestClose = () => {
    if (dirty && !confirmClose) setConfirmClose(true);
    else onClose();
  };
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  // 打开新目标时初始化表单
  useEffect(() => {
    if (!target) return;
    setScope(target.scope);
    setCategory('typo');
    setQuote(target.quote ?? '');
    setSuggestion('');
    setContact('');
    setWebsite('');
    setTurnstileToken('');
    setTurnstileError('');
    setSubmitError('');
    setSubmittedId(null);
    setSubmitting(false);
    setConfirmClose(false);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => suggestionRef.current?.focus(), 60);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [target, onClose]);

  // 弹窗打开时按需挂载 Cloudflare Turnstile
  useEffect(() => {
    if (!target || submittedId !== null || !SITE_KEY) return;
    let alive = true;
    setTurnstileToken('');
    setTurnstileError('');

    loadTurnstile()
      .then((ts) => {
        if (!alive || !widgetHostRef.current) return;
        widgetHostRef.current.innerHTML = '';
        widgetIdRef.current = ts.render(widgetHostRef.current, {
          sitekey: SITE_KEY,
          action: 'errata',
          // 跟随站内明暗（站内可手动切换，不一定与系统一致）
          theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          callback: (token) => {
            if (!alive) return;
            setTurnstileToken(token);
            setTurnstileError('');
          },
          'expired-callback': () => {
            if (!alive) return;
            setTurnstileToken('');
            setTurnstileError(t('人机验证已过期，请重新验证'));
          },
          'error-callback': () => {
            if (!alive) return;
            setTurnstileToken('');
            setTurnstileError(t('人机验证加载异常，请稍后重试'));
          },
        });
      })
      .catch((err: Error) => {
        if (!alive) return;
        setTurnstileError(err.message);
      });

    return () => {
      alive = false;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore cleanup errors
        }
        widgetIdRef.current = null;
      }
    };
  }, [target, submittedId]);

  if (!target) return null;

  const canSwitchScope = target.juan !== undefined;
  const resetTurnstile = () => {
    setTurnstileToken('');
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // ignore
      }
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const trimmedSuggestion = suggestion.trim();
    if (trimmedSuggestion.length < 2) {
      setSubmitError(t('请简要填写勘误说明或建议修改（至少 2 个字）'));
      return;
    }
    if (SITE_KEY && !turnstileToken) {
      setSubmitError(t('请等待人机验证完成后再提交'));
      return;
    }

    setSubmitting(true);
    setSubmitError('');
    try {
      const res = await api.submitErrata({
        scope,
        textId: target.textId,
        juan: scope === 'volume' ? target.juan : undefined,
        script: target.script,
        category,
        quote: quote.trim() || undefined,
        context: context || undefined,
        suggestion: trimmedSuggestion,
        contact: contact.trim() || undefined,
        turnstileToken: turnstileToken || undefined,
        website,
      });
      setSubmittedId(res.id ?? 0);
    } catch (err) {
      setSubmitError(err instanceof Error ? t(err.message) : t('提交失败，请稍后重试'));
      resetTurnstile();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="errata-title"
    >
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={requestClose} />
      <div className="animate-fade-in relative max-h-[92vh] w-full overflow-y-auto rounded-t-xl border border-line bg-paper p-5 shadow-2xl sm:max-w-lg sm:rounded-lg sm:p-6">
        <button
          type="button"
          onClick={requestClose}
          className="absolute top-3 right-3 rounded-full p-1.5 text-ink-soft hover:bg-paper-2 hover:text-cinnabar"
          aria-label={t('关闭')}
        >
          <X className="size-5" />
        </button>

        <div className="flex items-center gap-2">
          <Flag className="size-4 text-cinnabar" />
          <h2 id="errata-title" className="font-kai text-xl tracking-title">
            {t('经文勘误')}
          </h2>
        </div>

        {/* 定位信息 */}
        <div className="mt-3 rounded border border-line bg-paper-2/60 px-3 py-2 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-kai text-base">《{target.textTitle}》</span>
            <span className="text-xs text-ink-soft">{target.textId}</span>
            <span className="text-xs text-ink-soft">· {target.script === 'trad' ? t('繁体视图') : t('简体视图')}</span>
          </div>
          {canSwitchScope ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-ink-soft">
              <label className="inline-flex cursor-pointer items-center gap-1">
                <input
                  type="radio"
                  name="errata-scope"
                  checked={scope === 'volume'}
                  onChange={() => setScope('volume')}
                  className="accent-cinnabar"
                />
                <span>{t('本卷（{title}）', { title: target.juanTitle || t('第 {n} 卷', { n: target.juan ?? '' }) })}</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1">
                <input
                  type="radio"
                  name="errata-scope"
                  checked={scope === 'text'}
                  onChange={() => setScope('text')}
                  className="accent-cinnabar"
                />
                <span>{t('整部经目')}</span>
              </label>
            </div>
          ) : (
            <div className="mt-0.5 text-xs text-ink-soft">{t('范围：整部经目')}</div>
          )}
        </div>

        {submittedId !== null ? (
          <div className="py-6 text-center">
            <CheckCircle2 className="mx-auto size-10 text-cinnabar" />
            <p className="mt-3 font-kai text-xl tracking-title">{t('已收到勘误，谨致谢忱')}</p>
            <p className="mt-1.5 text-sm text-ink-soft">
              {submittedId > 0 ? t('记录编号 #{id}，', { id: submittedId }) : ''}
              {t('我们将在核对底本后修订。')}
            </p>
            <button type="button" onClick={onClose} className="btn btn-primary mt-5 px-6">
              {t('返回阅读')}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            {/* 蜜罐字段：正常用户不可见 */}
            <div className="hidden" aria-hidden="true">
              <label htmlFor="errata-website">Website</label>
              <input
                id="errata-website"
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
              />
            </div>

            <div>
              <div className="mb-1.5 text-xs tracking-widest text-ink-soft">{t('问题类型')}</div>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => setCategory(c.value)}
                    aria-pressed={category === c.value}
                    className={`rounded border px-2.5 py-1 text-xs transition-colors ${
                      category === c.value
                        ? 'border-cinnabar bg-cinnabar text-paper'
                        : 'border-line bg-paper hover:border-cinnabar hover:text-cinnabar'
                    }`}
                  >
                    {t(c.label)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="errata-quote" className="mb-1 flex items-center justify-between text-xs text-ink-soft">
                <span>{t('原文片段（选填）')}</span>
                <span className="tabular-nums">{quote.length} / 200</span>
              </label>
              <textarea
                id="errata-quote"
                rows={2}
                maxLength={200}
                value={quote}
                onChange={(e) => setQuote(e.target.value)}
                placeholder={t('可粘贴或划词带入有误的句子')}
                className="field w-full resize-y px-2.5 py-1.5 font-text text-sm"
              />
              {context && (
                <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                  <span className="mr-1">{t('上下文（随勘误一并提交）：')}</span>
                  <span className="font-text">{context}</span>
                </p>
              )}
            </div>

            <div>
              <label htmlFor="errata-suggestion" className="mb-1 flex items-center justify-between text-xs text-ink-soft">
                <span>
                  {t('勘误说明与建议修改')} <span className="text-cinnabar">*</span>
                </span>
                <span className="tabular-nums">{suggestion.length} / 1000</span>
              </label>
              <textarea
                ref={suggestionRef}
                id="errata-suggestion"
                rows={3}
                maxLength={1000}
                required
                value={suggestion}
                onChange={(e) => setSuggestion(e.target.value)}
                placeholder={t('请写明错处、建议改为何字，以及所据底本（如有）')}
                className="field w-full resize-y px-2.5 py-1.5 text-sm"
              />
            </div>

            <div>
              <label htmlFor="errata-contact" className="mb-1 block text-xs text-ink-soft">
                {t('称呼或联系方式（选填，留空即匿名）')}
              </label>
              <input
                id="errata-contact"
                type="text"
                maxLength={100}
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder={t('昵称、邮箱等，不会公开')}
                className="field w-full px-2.5 py-1.5 text-sm"
              />
            </div>

            {SITE_KEY && (
              <div>
                <div ref={widgetHostRef} className="min-h-[65px]" />
                {turnstileError && <p className="mt-1 text-xs text-cinnabar">{turnstileError}</p>}
              </div>
            )}

            {submitError && <p className="text-sm text-cinnabar">{submitError}</p>}

            {confirmClose ? (
              // 两种底栏用不同 key，免得 React 复用同一个按钮节点：点「继续填写」后它变成提交按钮，会被当成提交
              <div key="confirm" className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3" role="alert">
                <p className="text-sm text-cinnabar">{t('已填写的内容还没提交，关闭后不会保留。')}</p>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={onClose} className="btn btn-sm">
                    {t('放弃并关闭')}
                  </button>
                  <button
                    type="button"
                    autoFocus
                    onClick={() => {
                      setConfirmClose(false);
                      suggestionRef.current?.focus();
                    }}
                    className="btn btn-primary px-4"
                  >
                    {t('继续填写')}
                  </button>
                </div>
              </div>
            ) : (
              <div key="actions" className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                <p className="text-xs text-ink-soft">
                  {tn('免登录上报，规则见 {link}', {
                    link: (
                      <a
                        href="/about#contact"
                        target="_blank"
                        rel="noopener"
                        className="underline underline-offset-2 hover:text-cinnabar"
                      >
                        {t('关于本站')}
                      </a>
                    ),
                  })}
                </p>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={requestClose} className="btn btn-sm">
                    {t('取消')}
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || (!!SITE_KEY && !turnstileToken)}
                    className="btn btn-primary px-4"
                  >
                    {submitting && <Loader2 className="size-4 animate-spin" />}
                    {submitting ? t('提交中…') : t('提交勘误')}
                  </button>
                </div>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
