/**
 * 阅读页（components/ScriptureReader.tsx）里不带状态的小部件：书口与鱼尾、工具栏按钮、卷次翻页、出处页脚。
 */
import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import type { TextMeta, VolumeDoc, VolumeRef } from '../../lib/types';
import { Colophon } from '../Marks';
import { SourceLines } from '../SourceInfo';
import { useT } from '../../i18n';

/** 黑鱼尾：书口中标示经名位置的版刻符号；flip 为下鱼尾 */
function Yuwei({ flip = false }: { flip?: boolean }) {
  return (
    <svg viewBox="0 0 20 12" className={`w-[1.4em] text-ink/80 ${flip ? 'rotate-180' : ''}`} aria-hidden>
      <path d="M0 0 H20 V12 L10 6 L0 12 Z" fill="currentColor" />
    </svg>
  );
}

/** 书口（版心）：上鱼尾 · 经名 · 下鱼尾 · 卷次 · 版名 */
export function Banxin({ title, volume }: { title: string; volume: string }) {
  return (
    <aside className="guji-banxin flex w-[2.6em] shrink-0 items-center gap-[0.6em] overflow-hidden py-3 font-kai text-[15px] leading-none tracking-title text-ink/80 select-none">
      <Yuwei />
      <span className="truncate">{title}</span>
      <Yuwei flip />
      <span className="text-[13px] text-ink-soft">{volume}</span>
      <span className="mt-auto text-[12px] text-cinnabar">道藏數字典藏</span>
    </aside>
  );
}

export function ToolBtn({
  onClick,
  active,
  label,
  children,
  disabled,
}: {
  onClick: () => void;
  active?: boolean;
  label: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active}
      // 手机上点击区至少高 44、宽 36（手指好点，七个按钮仍排得下一行）；宽屏恢复紧凑
      className={`inline-flex min-h-11 min-w-9 items-center justify-center gap-1 rounded px-1.5 py-1 text-sm transition-[color,background-color,transform] duration-150 ease-out active:scale-[0.97] disabled:opacity-40 disabled:active:scale-100 sm:min-h-0 sm:min-w-0 sm:px-2 ${
        active ? 'bg-cinnabar text-paper' : 'hover:bg-paper hover:text-cinnabar'
      }`}
    >
      {children}
    </button>
  );
}

/**
 * 二选一的分段按钮（经文 简｜繁、排版 横排｜竖排）：两种都看得见，当前那种标朱，
 * 不会和页眉的界面语言按钮弄混，读屏也读得出是哪一组、选的哪一个。
 */
export function Segmented<V extends string | boolean>({
  label,
  value,
  options,
  onChange,
  busy,
}: {
  /** 这一组是什么（读屏与悬停提示） */
  label: string;
  value: V;
  options: { value: V; text: string; title?: string }[];
  onChange: (v: V) => void;
  /** 正在切换（如繁体正文载入中）：在选中的那一格显示转圈 */
  busy?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} title={label} className="inline-flex shrink-0 overflow-hidden rounded border border-line text-sm">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            role="radio"
            aria-checked={on}
            title={o.title}
            onClick={() => !on && onChange(o.value)}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1 px-2 transition-[color,background-color,transform] duration-150 ease-out active:scale-[0.97] sm:min-h-8 sm:min-w-0 sm:px-1.5 ${
              on ? 'bg-cinnabar text-paper' : 'bg-paper hover:text-cinnabar'
            }`}
          >
            {on && busy && <Loader2 className="size-3.5 animate-spin" />}
            {o.text}
          </button>
        );
      })}
    </div>
  );
}

/**
 * 手机上从屏幕底部升起的面板（阅读设置）：点遮罩或按 Esc 收起，收起后焦点回到打开它的按钮。
 * 挂到 body 上：工具栏有 backdrop-filter，fixed 子元素会被它困住。
 */
export function BottomSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      back?.focus?.();
    };
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-50 sm:hidden" data-print-hide>
      <div className="sheet-backdrop absolute inset-0 bg-black/30" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="sheet-panel absolute inset-x-0 bottom-0 max-h-[80vh] overflow-y-auto rounded-t-xl border-t border-line bg-paper px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl outline-none"
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line" aria-hidden />
        <div className="mb-2 flex items-center">
          <span className="font-kai text-lg tracking-title">{title}</span>
          <button onClick={onClose} className="-mr-2 ml-auto inline-flex size-11 items-center justify-center rounded text-ink-soft hover:text-cinnabar" aria-label={t('关闭')}>
            <X className="size-5" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}

/** 面板里的一行：左边小字说明，右边控件 */
export function SheetRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-3 border-t border-line/70 py-1.5">
      <span className="w-12 shrink-0 text-sm text-ink-soft">{label}</span>
      <div className="flex flex-1 flex-wrap items-center gap-1">{children}</div>
    </div>
  );
}

/** 卷次翻页：上一卷 / 下一卷；首卷往前、末卷往后接上一部 / 下一部经（DZ 顺序，见 /api/texts/:id/:juan 的 prev、next） */
export function VolumeNav({
  vol,
  volIdx,
  prevVol,
  nextVol,
  onNavigate,
}: {
  vol: VolumeDoc;
  volIdx: number;
  prevVol?: VolumeRef;
  nextVol?: VolumeRef;
  onNavigate: (juan: number) => void;
}) {
  const t = useT();
  if (vol.volumes.length <= 1 && !vol.prev && !vol.next) return null;
  return (
    <footer data-print-hide className="flex items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm">
      {prevVol ? (
        <button onClick={() => onNavigate(prevVol.juan_no)} className="btn btn-sm max-w-[45%] min-w-0">
          <ChevronLeft className="size-4" />
          <span className="truncate">{prevVol.title}</span>
        </button>
      ) : vol.prev ? (
        <Link
          to={`/daozang/${vol.prev.id.toLowerCase()}/${vol.prev.first_juan}`}
          className="btn btn-sm max-w-[45%] min-w-0"
          title={t('上一部：《{title}》', { title: vol.prev.title })}
        >
          <ChevronLeft className="size-4" />
          <span className="truncate">{t('上一部：《{title}》', { title: vol.prev.title })}</span>
        </Link>
      ) : (
        <button disabled className="btn btn-sm max-w-[45%] min-w-0">
          <ChevronLeft className="size-4" />
          <span className="truncate">{t('已是首卷')}</span>
        </button>
      )}
      {vol.volumes.length > 1 && (
        <span className="shrink-0 text-xs text-ink-soft">
          {volIdx + 1} / {vol.volumes.length}
        </span>
      )}
      {nextVol ? (
        <button onClick={() => onNavigate(nextVol.juan_no)} className="btn btn-sm max-w-[45%] min-w-0">
          <span className="truncate">{nextVol.title}</span>
          <ChevronRight className="size-4" />
        </button>
      ) : vol.next ? (
        <Link
          to={`/daozang/${vol.next.id.toLowerCase()}/${vol.next.first_juan}`}
          className="btn btn-sm max-w-[45%] min-w-0"
          title={t('下一部：《{title}》', { title: vol.next.title })}
        >
          <span className="truncate">{t('下一部：《{title}》', { title: vol.next.title })}</span>
          <ChevronRight className="size-4" />
        </Link>
      ) : (
        <button disabled className="btn btn-sm max-w-[45%] min-w-0">
          <span className="truncate">{t('已是末卷')}</span>
          <ChevronRight className="size-4" />
        </button>
      )}
    </footer>
  );
}

export function SourceFooter({ source }: { source: TextMeta['source'] }) {
  return (
    <footer className="border-t border-line px-4 py-6">
      <Colophon>
        <SourceLines source={source} />
      </Colophon>
    </footer>
  );
}
