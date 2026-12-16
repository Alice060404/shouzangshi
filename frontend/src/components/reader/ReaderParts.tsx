/**
 * 阅读页（components/ScriptureReader.tsx）里不带状态的小部件：书口与鱼尾、工具栏按钮、卷次翻页、出处页脚。
 */
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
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
      className={`inline-flex min-h-9 items-center gap-1 rounded px-1.5 py-1 text-sm transition-colors disabled:opacity-40 sm:min-h-0 sm:px-2 ${
        active ? 'bg-cinnabar text-paper' : 'hover:bg-paper hover:text-cinnabar'
      }`}
    >
      {children}
    </button>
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
