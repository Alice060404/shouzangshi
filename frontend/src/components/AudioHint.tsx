/**
 * 阅读页卷端的「道韵」提示：这部经在道韵页有录音时显示，点开列出各首，
 * 点一首就在角落小窗播放，不离开经文（边听边读）。
 */
import { Headphones, Play } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useBiliPlayer } from '../contexts/BiliPlayer';
import { audiosForText } from '../data/bili-audio';
import { formatTime } from '../lib/format';
import { useT } from '../i18n';
import { zhName } from '../i18n/names';

export function AudioHint({ tid, juan }: { tid: string; juan: number }) {
  const { current, play } = useBiliPlayer();
  const t = useT();
  const ref = useRef<HTMLDetailsElement>(null);
  // 本卷的排前面
  const items = useMemo(() => {
    const all = audiosForText(tid);
    const here = (to: string) => to.endsWith(`/${juan}`);
    return [...all.filter((x) => here(x.sourceText!.to)), ...all.filter((x) => !here(x.sourceText!.to))];
  }, [tid, juan]);
  if (!items.length) return null;
  return (
    <details ref={ref} data-print-hide className="relative text-xs">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 underline underline-offset-2 hover:text-cinnabar [&::-webkit-details-marker]:hidden" title={t('道韵页有这部经的录音，可边听边读')}>
        <Headphones className="size-3.5" />
        {t('道韵 {n} 首', { n: items.length })}
      </summary>
      {/* 手机上卷端提示不一定在正中，列表改为左右各留 16px 撑满，免得出屏 */}
      <div className="fixed inset-x-4 top-28 z-30 max-h-[60vh] overflow-y-auto rounded-md border border-line bg-paper p-1 text-left shadow-lg sm:absolute sm:inset-x-auto sm:top-full sm:left-1/2 sm:mt-1 sm:max-h-none sm:w-72 sm:-translate-x-1/2">
        <ul>
          {items.map((x) => {
            const on = current?.id === x.id;
            return (
              <li key={x.id}>
                <button
                  onClick={() => {
                    play(x, items);
                    if (ref.current) ref.current.open = false;
                  }}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-paper-2 ${on ? 'text-malachite' : ''}`}
                >
                  <Play className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-kai text-sm">{x.title}</span>
                    <span className="block truncate text-ink-soft">
                      {[x.sourceText?.juan, x.place && zhName(x.place), x.yun && zhName(x.yun)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="text-ink-soft tabular-nums">{formatTime(x.duration)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <Link to={`/audio?text=${tid}`} className="block border-t border-line px-2 pt-1.5 pb-1 text-ink-soft underline underline-offset-2 hover:text-cinnabar">
          {t('在道韵页查看')}
        </Link>
      </div>
    </details>
  );
}
