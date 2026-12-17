/**
 * 道韵播放器：全站只有一个哔哩哔哩 iframe，挂在路由外层，换页时不卸载，声音不断（边听边读）。
 * - 道韵页宽屏：曲目展开处放一个占位框（setSlot），iframe 用绝对定位盖在占位框上，看起来就在列表里；
 * - 离开道韵页、或在手机上：iframe 原地不动，外框改成右下角的小窗（手机为吸底条）。小窗默认收成一条（小缩略图 + 曲名），
 *   不挡正文；要看画面再点「放大」。
 * iframe 节点始终不换位置，只改外框样式，所以不会重新载入。
 * - 播放队列：点开曲目时带上所在的列表（道韵页当前筛出的曲目、阅读页这部经的录音），小窗里可上一首、下一首；
 *   哔哩哔哩播放器不告诉本站一首何时放完，所以不会自动接下一首。
 */
import { ChevronDown, ChevronUp, SkipBack, SkipForward, Star, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { playerUrl, type BiliAudioItem } from '../data/bili-types';
import { markHeard, toggleFav, useAudioPrefs } from '../lib/audioPrefs';
import { useMedia } from '../lib/useMedia';
import { useT } from '../i18n';

interface BiliPlayerState {
  current: BiliAudioItem | null;
  /** queue：这首所在的列表（上一首、下一首在其中切换）；不传时沿用原队列（含这首的话），否则只有这一首 */
  play: (item: BiliAudioItem, queue?: BiliAudioItem[]) => void;
  /** 队列里的上一首、下一首（没有则为 null） */
  prev: BiliAudioItem | null;
  next: BiliAudioItem | null;
  /** 切到上一首或下一首，并自动开播 */
  step: (dir: -1 | 1) => void;
  close: () => void;
  /** 道韵页上当前曲目的占位框；没有（离开道韵页、收起）时传 null */
  setSlot: (el: HTMLElement | null) => void;
  /** 小窗占去的底部高度（像素），页面与「回到顶部」按钮据此让开 */
  dockHeight: number;
}

const Ctx = createContext<BiliPlayerState | null>(null);

export function BiliPlayerProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<BiliAudioItem | null>(null);
  const [queue, setQueue] = useState<BiliAudioItem[]>([]);
  const [auto, setAuto] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [dockHeight, setDockHeight] = useState(0);
  const play = useCallback((item: BiliAudioItem, q?: BiliAudioItem[]) => {
    setCurrent(item);
    setAuto(false);
    setQueue((old) => (q?.some((x) => x.id === item.id) ? q : old.some((x) => x.id === item.id) ? old : [item]));
    markHeard(item.id);
  }, []);
  const at = current ? queue.findIndex((x) => x.id === current.id) : -1;
  const prev = at > 0 ? queue[at - 1] : null;
  const next = at >= 0 && at < queue.length - 1 ? queue[at + 1] : null;
  const step = useCallback(
    (dir: -1 | 1) => {
      const to = dir < 0 ? prev : next;
      if (!to) return;
      setCurrent(to);
      setAuto(true);
      markHeard(to.id);
    },
    [prev, next]
  );
  const close = useCallback(() => setCurrent(null), []);
  const value = useMemo(() => ({ current, play, prev, next, step, close, setSlot, dockHeight }), [current, play, prev, next, step, close, dockHeight]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {current && (
        <BiliHost item={current} auto={auto} prev={prev} next={next} onStep={step} slot={slot} onClose={close} onDockHeight={setDockHeight} />
      )}
    </Ctx.Provider>
  );
}

export function useBiliPlayer() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useBiliPlayer 必须在 BiliPlayerProvider 内使用');
  return v;
}

function BiliHost({
  item,
  auto,
  prev,
  next,
  onStep,
  slot,
  onClose,
  onDockHeight,
}: {
  item: BiliAudioItem;
  auto: boolean;
  prev: BiliAudioItem | null;
  next: BiliAudioItem | null;
  onStep: (dir: -1 | 1) => void;
  slot: HTMLElement | null;
  onClose: () => void;
  onDockHeight: (h: number) => void;
}) {
  const wide = useMedia('(min-width: 640px)');
  const inline = !!slot && wide;
  const [big, setBig] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const { fav } = useAudioPrefs();
  const isFav = fav.includes(item.id);

  // 盖在占位框上：每帧对一次位置（列表展开、筛选、动画都会挪动占位框）
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!inline || !slot || !el) return;
    let raf = 0;
    let last = '';
    const tick = () => {
      const r = slot.getBoundingClientRect();
      const key = `${r.top + window.scrollY},${r.left + window.scrollX},${r.width},${r.height}`;
      if (key !== last) {
        last = key;
        Object.assign(el.style, {
          top: `${r.top + window.scrollY}px`,
          left: `${r.left + window.scrollX}px`,
          width: `${r.width}px`,
          height: `${r.height}px`,
        });
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      Object.assign(el.style, { top: '', left: '', width: '', height: '' });
    };
  }, [inline, slot]);

  // 小窗高度：页面底部让出这么多
  useEffect(() => {
    const el = boxRef.current;
    if (inline || !el) {
      onDockHeight(0);
      return;
    }
    // 宽屏小窗离底 16px
    const ro = new ResizeObserver(() => onDockHeight(el.offsetHeight + (wide ? 16 : 0)));
    ro.observe(el);
    return () => {
      ro.disconnect();
      onDockHeight(0);
    };
  }, [inline, wide, onDockHeight]);

  const box = inline
    ? 'absolute z-[5] overflow-hidden rounded-md'
    : wide
      ? `fixed right-4 bottom-4 z-40 flex w-96 overflow-hidden rounded-md border border-line bg-paper shadow-xl ${big ? 'flex-col' : 'items-center'}`
      : `fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-paper shadow-[0_-4px_16px_rgb(0_0_0/0.12)] ${big ? 'flex-col' : 'items-center'}`;
  // 收起时 iframe 缩成曲名旁的小缩略图（仍在原处、照常出声），放大时铺满小窗宽
  const frame = inline
    ? 'size-full'
    : big
      ? `${wide ? '' : 'order-first'} aspect-video w-full`
      : `order-first aspect-video ${wide ? 'w-28' : 'w-36'} shrink-0`;

  const t = useT();
  const iconBtn = 'grid size-8 shrink-0 place-items-center rounded-full text-ink-soft hover:bg-paper-2 hover:text-cinnabar';
  return (
    <div ref={boxRef} data-print-hide className={box} role={inline ? undefined : 'region'} aria-label={inline ? undefined : t('道韵播放小窗')}>
      {!inline && (
        <div className="flex min-w-0 flex-1 items-center gap-1 px-3 py-1.5">
          <Link to={`/audio?id=${item.id}`} className="min-w-0 flex-1" title={t('回到道韵页')}>
            <span className="block truncate font-kai text-base hover:text-cinnabar">{item.title}</span>
            <span className="block truncate text-xs text-ink-soft">
              {item.uploader} · {t('哔哩哔哩')}
            </span>
          </Link>
          {(prev || next) && (
            <>
              <button onClick={() => onStep(-1)} disabled={!prev} className={`${iconBtn} disabled:opacity-30`} aria-label={t('上一首')} title={prev ? t('上一首：{title}', { title: prev.title }) : t('已是第一首')}>
                <SkipBack className="size-4" />
              </button>
              <button onClick={() => onStep(1)} disabled={!next} className={`${iconBtn} disabled:opacity-30`} aria-label={t('下一首')} title={next ? t('下一首：{title}', { title: next.title }) : t('已是最后一首')}>
                <SkipForward className="size-4" />
              </button>
            </>
          )}
          {/* 手机吸底条收起时位置窄，收藏按钮先不放（列表里有），展开后再显示 */}
          {(wide || big || !(prev || next)) && (
            <button onClick={() => toggleFav(item.id)} className={iconBtn} aria-pressed={isFav} aria-label={isFav ? t('取消收藏') : t('收藏')} title={isFav ? t('取消收藏') : t('收藏')}>
              <Star className={`size-4 ${isFav ? 'fill-gold text-gold' : ''}`} />
            </button>
          )}
          <button onClick={() => setBig(!big)} className={iconBtn} aria-label={big ? t('缩小') : t('放大')} title={big ? t('缩小') : t('放大')}>
            {big ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
          </button>
          <button onClick={onClose} className={iconBtn} aria-label={t('关闭播放器')} title={t('关闭（停止播放）')}>
            <X className="size-4" />
          </button>
        </div>
      )}
      <div className={frame}>
        <iframe
          key={`${item.bvid}-${item.page}`}
          src={playerUrl(item, auto)}
          title={item.biliTitle}
          allowFullScreen
          allow="autoplay; fullscreen; picture-in-picture"
          referrerPolicy="no-referrer-when-downgrade"
          className="size-full border-0 bg-ink/10"
        />
      </div>
    </div>
  );
}
