import { ChevronLeft, ChevronRight, Copy, Download, Info, X } from 'lucide-react';
import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { Link } from 'react-router-dom';
import { meaningSourceShown } from '../lib/huizi-source';
import type { Huizi, HuiziForm } from '../lib/types';
import { HuiziGlyphs, huiziForms } from './HuiziGlyph';
import { useT } from '../i18n';

/** 下载字形 SVG（黑色，不随页面主题）；有几种写法的，文件名带写法名 */
export function downloadHuiziSvg(item: Huizi, form: HuiziForm = huiziForms(item)[0]) {
  const blob = new Blob([form.svg.replace('fill="currentColor"', 'fill="#000"')], { type: 'image/svg+xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${item.name}${item.alt_forms?.length ? `-${form.label}` : ''}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** 释义与用途，下注从哪里来（讳字详情与讳字信息页共用） */
export function HuiziMeaning({ item, className = '' }: { item: Huizi; className?: string }) {
  const t = useT();
  if (!item.meaning && !item.usage) return <p className={`text-ink-soft ${className}`}>{t('释义待补。')}</p>;
  return (
    <div className={`space-y-3 ${className}`}>
      {item.meaning && (
        <div>
          <h3 className="mb-0.5 text-xs tracking-widest text-gold">{t('释义')}</h3>
          <p className="leading-loose">{item.meaning}</p>
        </div>
      )}
      {item.usage && (
        <div>
          <h3 className="mb-0.5 text-xs tracking-widest text-gold">{t('用途')}</h3>
          <p className="leading-loose">{item.usage}</p>
        </div>
      )}
      {meaningSourceShown(item.meaning_source) && <p className="text-xs text-ink-soft">{t('据{src}。', { src: item.meaning_source })}</p>}
    </div>
  );
}

/**
 * 讳字详情：只放字、释义与用途；码位、结构、字形来源、出处、说明在讳字信息页 /huizi/{id}。
 * 桌面端为居中模态框，移动端为底部抽屉。
 */
/**
 * context：从阅读页正文里点开的，加一句「同字不一定作讳用」。
 * keepOnInfo：点「讳字信息」时不关掉（讳字页：详情开着记在网址里，返回时仍开着）。
 */
export function HuiziModal({
  item,
  onClose,
  context = false,
  keepOnInfo = false,
  nav,
}: {
  item: Huizi | null;
  onClose: () => void;
  context?: boolean;
  keepOnInfo?: boolean;
  /** 在列表里翻上一个、下一个（讳字页）；pos 如「3 / 46」 */
  nav?: { onPrev?: () => void; onNext?: () => void; pos: string };
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const t = useT();
  const [copied, setCopied] = useState<string | boolean>(false);
  // 键盘处理放在 effect 里，取最新的 nav 用 ref，免得每翻一个就重新绑定、焦点跳回关闭钮
  const navRef = useRef(nav);
  navRef.current = nav;
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY });
  const onTouchEnd = (e: TouchEvent) => {
    const t = touch.current;
    touch.current = null;
    if (!t || !nav) return;
    const dx = e.changedTouches[0].clientX - t.x;
    const dy = e.changedTouches[0].clientY - t.y;
    if (Math.abs(dx) > 50 && Math.abs(dy) < 40) (dx < 0 ? nav.onNext : nav.onPrev)?.();
  };

  useEffect(() => {
    if (!item) return;
    setCopied(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') navRef.current?.onPrev?.();
      else if (e.key === 'ArrowRight') navRef.current?.onNext?.();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (!wasOpen.current) closeRef.current?.focus();
    wasOpen.current = true;
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [item, onClose]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!item) wasOpen.current = false;
  }, [item]);

  if (!item) return null;

  const forms = huiziForms(item);
  const many = forms.length > 1;
  const copyChar = (f: HuiziForm) => {
    void navigator.clipboard?.writeText(f.char).then(() => setCopied(f.label || true));
  };
  const btn = 'inline-flex items-center gap-1 rounded border border-line px-2 py-1 hover:border-cinnabar hover:text-cinnabar';

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby="huizi-title">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        className="animate-fade-in relative max-h-[90vh] w-full overflow-y-auto rounded-t-xl border border-line bg-paper shadow-2xl sm:max-w-2xl sm:rounded-lg"
      >
        <button
          ref={closeRef}
          onClick={onClose}
          className="absolute top-3 right-3 z-10 rounded-full p-1.5 text-ink-soft hover:bg-paper-2 hover:text-cinnabar"
          aria-label={t('关闭')}
        >
          <X className="size-5" />
        </button>

        <div className="grid gap-6 p-6 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:items-center">
          <div className="mx-auto aspect-square w-48 rounded-md border border-line bg-paper-2 p-5 sm:w-full">
            <HuiziGlyphs item={item} label grid className="h-full w-full" />
          </div>

          <div className="flex flex-col">
            <span className="mb-1 w-fit rounded-sm border border-cinnabar px-1.5 text-xs text-cinnabar">{item.category}</span>
            <h2 id="huizi-title" className="font-kai text-3xl tracking-title">
              {item.name}
            </h2>
            <p className="mt-1 text-ink-soft">{item.deity}</p>
            {context && <p className="mt-3 text-xs text-ink-soft">{t('经文中这个字与「讳字」所收此讳同字；在这里是否作讳用，要看上下文。')}</p>}

            <HuiziMeaning item={item} className="mt-4" />

            <div className="mt-6 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
              <Link
                to={`/huizi/${item.id}`}
                state={keepOnInfo ? { back: 1 } : undefined}
                onClick={keepOnInfo ? undefined : onClose}
                className={btn}
              >
                <Info className="size-3.5" />
                {t('讳字信息')}
              </Link>
              <span className="flex-1" />
              {forms.map((f) => (
                <span key={f.label} className="contents">
                  {f.char && (
                    <button onClick={() => copyChar(f)} className={btn}>
                      <Copy className="size-3.5" />
                      {copied === (f.label || true) ? t('已复制') : many ? t('复制{label}', { label: t(f.label) }) : t('复制字')}
                    </button>
                  )}
                  <button onClick={() => downloadHuiziSvg(item, f)} className={btn}>
                    <Download className="size-3.5" />
                    {many ? `${t(f.label)} SVG` : t('下载 SVG')}
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>
        {nav && (
          <div className="flex items-center justify-between border-t border-line px-4 py-2 text-sm">
            <button onClick={nav.onPrev} disabled={!nav.onPrev} className="btn btn-sm" aria-label={t('上一个讳（←）')} title={t('上一个（←）')}>
              <ChevronLeft className="size-4" />
              {t('上一个')}
            </button>
            <span className="text-xs text-ink-soft tabular-nums">
              {nav.pos}
              <span className="ml-2 hidden sm:inline">{t('← → 翻看')}</span>
              <span className="ml-2 sm:hidden">{t('左右滑动翻看')}</span>
            </span>
            <button onClick={nav.onNext} disabled={!nav.onNext} className="btn btn-sm" aria-label={t('下一个讳（→）')} title={t('下一个（→）')}>
              {t('下一个')}
              <ChevronRight className="size-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
