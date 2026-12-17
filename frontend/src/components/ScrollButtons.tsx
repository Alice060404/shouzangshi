import { ArrowDown, ArrowUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';

/** 先加速、后减速 */
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * 每页右下角「回到顶部」「到底部」：缓动滚动，不瞬间跳转。
 * 「回到顶部」往下翻过大半屏才出现；「到底部」只在页面长过两屏、且还没到底时出现，短页面不摆两个没用的按钮。
 * 距离越远用时越长（0.45–1.2 秒）；滚动中用户自己滚轮、触摸或按键就停下。
 * 往底部滚时每帧重算终点，页面在滚动中变长也能到底。
 * 手机上屏幕窄，按钮会压在正文上：往下翻过一屏才出现，且只留「回到顶部」（换卷在工具栏，用不着直达底部）。
 */
/** lift：底部被道韵小窗占去的高度（像素），按钮挪到它上面 */
export function ScrollButtons({ lift = 0 }: { lift?: number }) {
  const frame = useRef(0);
  const t = useT();
  const [pos, setPos] = useState({ bottom: false, shown: false, long: false });

  useEffect(() => {
    const update = () => {
      const el = document.documentElement;
      const max = el.scrollHeight - window.innerHeight;
      setPos({ bottom: window.scrollY >= max - 2, shown: window.scrollY > window.innerHeight * 0.8, long: el.scrollHeight > window.innerHeight * 2 });
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    const ro = new ResizeObserver(update);
    ro.observe(document.body);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    const stop = () => cancelAnimationFrame(frame.current);
    const opts = { passive: true } as const;
    window.addEventListener('wheel', stop, opts);
    window.addEventListener('touchstart', stop, opts);
    window.addEventListener('keydown', stop);
    return () => {
      stop();
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('keydown', stop);
    };
  }, []);

  const go = (toBottom: boolean) => {
    cancelAnimationFrame(frame.current);
    const from = window.scrollY;
    const target = () => (toBottom ? document.documentElement.scrollHeight - window.innerHeight : 0);
    const dist = Math.abs(target() - from);
    if (dist < 1) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = reduce ? 0 : Math.min(1200, 450 + Math.sqrt(dist) * 6);
    const start = performance.now();
    const step = (now: number) => {
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      window.scrollTo({ top: from + (target() - from) * ease(t), behavior: 'instant' });
      if (t < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  };

  const btn =
    'flex size-10 items-center justify-center rounded-full border border-line bg-paper/90 text-ink-soft shadow-md backdrop-blur card-link transition-opacity duration-200 hover:text-cinnabar';
  // 藏起时不占焦点、不挡点击
  const hide = 'pointer-events-none opacity-0';
  const showDown = pos.long && !pos.bottom;
  return (
    <div className="fixed right-4 z-40 flex flex-col gap-2 print:hidden" style={{ bottom: 20 + lift }}>
      <button
        onClick={() => go(false)}
        tabIndex={pos.shown ? undefined : -1}
        aria-hidden={!pos.shown}
        className={`${btn} ${pos.shown ? '' : hide}`}
        aria-label={t('回到顶部')}
        title={t('回到顶部')}
      >
        <ArrowUp className="size-5" />
      </button>
      <button
        onClick={() => go(true)}
        tabIndex={showDown ? undefined : -1}
        aria-hidden={!showDown}
        className={`${btn} max-sm:hidden ${showDown ? '' : hide}`}
        aria-label={t('到底部')}
        title={t('到底部')}
      >
        <ArrowDown className="size-5" />
      </button>
    </div>
  );
}
