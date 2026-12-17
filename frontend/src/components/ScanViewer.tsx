/**
 * 书影：阅读页旁的原书影像。
 * - 侧栏（宽屏）：随阅读位置翻页，可手动翻、点缩略图看别页，「正文跳到此页」把正文滚到这一页；放大镜悬停看局部，点图看大图；
 * - 全屏（窄屏，或侧栏里点图）：滚轮 / 双指 / 双击缩放，拖动平移；放大后从右上角起（竖排从右往左读）；
 *   放大到看得出糊时换高清大图（清单 hd）。挂在 body 上，不受阅读页各层的遮挡。
 */
import { Check, ChevronLeft, ChevronRight, GalleryHorizontal, Highlighter, Link2, Minus, Moon, Plus, ScanSearch, Search, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { usePersistentState } from '../lib/usePersistentState';
import { hasHd, pageName, scanUrl, volRange, type Face, type ScanManifest, type ScanPage } from '../lib/scans';
import { msg, useT } from '../i18n';

interface Props {
  m: ScanManifest;
  /** 本卷在 pages 里的范围 [起, 止) */
  range: [number, number];
  /** 当前显示的页（pages 下标） */
  idx: number;
  /** 当前页是不是随正文估出来的（估的写「约」） */
  approx: boolean;
  /** 当前页是否正随着阅读位置走（手动翻过就不是） */
  following: boolean;
  /** 整叶一图（m.faces）时显示的面，默认 a 面 */
  face?: Face;
  onPick: (idx: number, face?: Face) => void;
  /** 回到随正文翻页 */
  onFollow?: () => void;
  /** 正文跳到这一页；本卷没有这一页时不给 */
  onJump?: (idx: number, face?: Face) => void;
  onClose: () => void;
  /** 这一叶的分享网址（?scan=叶码）；不给就不显示「复制此叶链接」 */
  shareUrl?: (idx: number, face?: Face) => string;
}

/** 几处书影共用、改了即时同步的偏好（侧栏与全屏各自挂着，一处改另一处跟着变） */
function useSharedPref<T>(key: string, initial: T) {
  const [v, setV] = usePersistentState<T>(key, initial);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ key: string; v: T }>).detail;
      if (d.key === key) setV(d.v);
    };
    window.addEventListener('scan-pref', on);
    return () => window.removeEventListener('scan-pref', on);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = useCallback(
    (nv: T) => {
      setV(nv);
      window.dispatchEvent(new CustomEvent('scan-pref', { detail: { key, v: nv } }));
    },
    [key], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return [v, set] as const;
}

/** 网站是不是夜间模式（html.dark） */
function useDark() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const el = document.documentElement;
    const mo = new MutationObserver(() => setDark(el.classList.contains('dark')));
    mo.observe(el, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);
  return dark;
}

/** 夜间模式下书影的显示：原色、调暗、反白（白字黑底） */
type Tone = 'normal' | 'dim' | 'invert';
const TONES: Record<Tone, { name: string; filter?: string }> = {
  normal: { name: msg('原色') },
  dim: { name: msg('调暗'), filter: 'brightness(0.72) sepia(0.12)' },
  invert: { name: msg('反白'), filter: 'invert(0.88)' },
};
const NEXT_TONE: Record<Tone, Tone> = { dim: 'invert', invert: 'normal', normal: 'dim' };
function useTone() {
  const dark = useDark();
  const [tone, setTone] = useSharedPref<Tone>('dao-reader-scan-tone', 'dim');
  return { dark, tone, setTone, filter: dark ? TONES[tone].filter : undefined };
}
function ToneBtn({ tone: tn, dark: onDark = false }: { tone: ReturnType<typeof useTone>; dark?: boolean }) {
  const t = useT();
  if (!tn.dark) return null;
  return (
    <NavBtn
      dark={onDark}
      onClick={() => tn.setTone(NEXT_TONE[tn.tone])}
      label={t('夜间书影：{a}（点击换成{b}）', { a: t(TONES[tn.tone].name), b: t(TONES[NEXT_TONE[tn.tone]].name) })}
    >
      <Moon className="size-4" />
      <span className="text-xs">{t(TONES[tn.tone].name)}</span>
    </NavBtn>
  );
}

/** 复制此叶链接 */
function ShareBtn({ url, dark = false }: { url: () => string; dark?: boolean }) {
  const [done, setDone] = useState(false);
  const t = useT();
  return (
    <NavBtn
      dark={dark}
      onClick={async () => {
        const u = url();
        try {
          await navigator.clipboard.writeText(u);
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        } catch {
          window.prompt(t('复制这个链接：'), u);
        }
      }}
      label={done ? t('已复制') : t('复制此叶链接（打开即到这一叶）')}
    >
      {done ? <Check className="size-4" /> : <Link2 className="size-4" />}
    </NavBtn>
  );
}

const unitOf = (m: ScanManifest) => (m.faces ? msg('叶') : msg('页'));

/** 前后几页先下载好，翻页不闪白 */
function usePrefetch(m: ScanManifest, idx: number) {
  useEffect(() => {
    const t = window.setTimeout(() => {
      for (const d of [1, -1, 2]) {
        const p = m.pages[idx + d];
        if (p) new Image().src = scanUrl(m, p);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [m, idx]);
}

/** 「约」：按字数估出的页 */
function Approx() {
  const t = useT();
  return (
    <Link
      to="/about#scans"
      title={t('正文这里没有记页码，此页按字数比例估出，前后可能差一页。点此看说明')}
      className="mr-1 inline-block rounded-sm border border-current px-1 align-[0.1em] font-sans text-[12px] leading-[1.35] opacity-80 hover:opacity-100"
    >
      {t('约')}
    </Link>
  );
}

/** 本卷第几叶 / 共几叶，全经共几叶 */
function Count({ m, idx, range }: { m: ScanManifest; idx: number; range: [number, number] }) {
  const t = useT();
  const u = t(unitOf(m));
  const inVol = idx >= range[0] && idx < range[1];
  return (
    <span className="text-xs whitespace-nowrap opacity-60">
      {inVol && `${t('本卷 {a}/{b} {u}', { a: idx - range[0] + 1, b: range[1] - range[0], u })} · `}
      {t('全经 {n} {u}', { n: m.pages.length, u })}
    </span>
  );
}

/** 跳到本卷第 N 叶 */
function JumpBox({ m, range, onPick, dark }: { m: ScanManifest; range: [number, number]; onPick: (i: number, f?: Face) => void; dark?: boolean }) {
  const [v, setV] = useState('');
  const t = useT();
  const n = range[1] - range[0];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const k = parseInt(v, 10);
        if (k >= 1) onPick(range[0] + Math.min(n, k) - 1, m.faces ? 'a' : undefined);
        setV('');
      }}
      className="inline-flex"
    >
      <input
        value={v}
        onChange={(e) => setV(e.target.value.replace(/\D/g, ''))}
        inputMode="numeric"
        placeholder={t('第…{u}', { u: t(unitOf(m)) })}
        aria-label={t('跳到本卷第几{u}（共 {n}）', { u: t(unitOf(m)), n })}
        title={t('跳到本卷第几{u}（共 {n}），回车', { u: t(unitOf(m)), n })}
        className={`w-16 rounded border px-1.5 py-0.5 text-xs outline-none ${dark ? 'border-paper/30 bg-transparent text-paper placeholder:text-paper/50 focus:border-paper' : 'border-line bg-paper focus:border-cinnabar'}`}
      />
    </form>
  );
}

function useThumbScroll(idx: number, open: boolean) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>(`[data-i="${idx}"]`);
    const box = strip.current;
    if (!el || !box) return;
    // 只滚缩略图条，不带动整页
    const left = el.offsetLeft - box.clientWidth / 2 + el.offsetWidth / 2;
    box.scrollTo({ left, behavior: 'smooth' });
  }, [idx, open]);
  return strip;
}

function Thumbs({ m, range, idx, onPick, dark = false, filter }: Pick<Props, 'm' | 'range' | 'idx' | 'onPick'> & { dark?: boolean; filter?: string }) {
  const strip = useThumbScroll(idx, true);
  const list = m.pages.slice(range[0], range[1]);
  const t = useT();
  return (
    <div ref={strip} className="thin-scroll flex gap-1.5 overflow-x-auto pb-1" role="list" aria-label={t('本卷书影缩略图')}>
      {list.map((p, k) => {
        const i = range[0] + k;
        const cur = i === idx;
        return (
          <button
            key={p.f}
            data-i={i}
            role="listitem"
            onClick={() => onPick(i, m.faces ? 'a' : undefined)}
            title={pageName(m, p)}
            aria-current={cur ? 'page' : undefined}
            className={`shrink-0 rounded-sm border-2 transition-colors ${cur ? 'border-cinnabar' : dark ? 'border-transparent opacity-70 hover:opacity-100' : 'border-transparent hover:border-line'}`}
          >
            <img src={scanUrl(m, p, 'thumb')} alt="" loading="lazy" decoding="async" className="block h-14 w-auto" style={{ aspectRatio: `${p.w} / ${p.h}`, filter }} />
          </button>
        );
      })}
    </div>
  );
}

const NavBtn = ({
  onClick,
  disabled,
  label,
  children,
  dark = false,
  active = false,
}: {
  onClick: () => void;
  disabled?: boolean;
  label: string;
  children: ReactNode;
  dark?: boolean;
  active?: boolean;
}) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={label}
    aria-label={label}
    aria-pressed={active || undefined}
    className={`inline-flex items-center gap-1 rounded px-1.5 py-1 text-sm transition-colors disabled:opacity-30 ${
      dark ? `text-paper hover:bg-paper/15 ${active ? 'bg-paper/20' : ''}` : `hover:bg-paper hover:text-cinnabar ${active ? 'text-cinnabar' : ''}`
    }`}
  >
    {children}
  </button>
);

/** 一叶（或其中一面）：half 时只露出 a 面（右半）或 b 面（左半） */
function Leaf({ m, p, half, face, src, hdSrc, alt, filter }: { m: ScanManifest; p: ScanPage; half: boolean; face: Face; src: string; hdSrc?: string; alt: string; filter?: string }) {
  const [hdOk, setHdOk] = useState(false);
  useEffect(() => setHdOk(false), [hdSrc]);
  const img = 'pointer-events-none absolute top-0 h-full max-w-none select-none';
  const pos = half ? { width: '200%', left: face === 'a' ? '-100%' : 0 } : { width: '100%', left: 0 };
  return (
    <div className="relative h-full w-full overflow-hidden bg-white" style={{ filter }}>
      <img key={p.f} src={src} alt={alt} draggable={false} decoding="async" className={img} style={pos} />
      {hdSrc && hasHd(m, p) && (
        <img
          src={hdSrc}
          alt=""
          draggable={false}
          decoding="async"
          onLoad={() => setHdOk(true)}
          className={`${img} transition-opacity duration-200 ${hdOk ? 'opacity-100' : 'opacity-0'}`}
          style={pos}
        />
      )}
    </div>
  );
}

/** 盒子里按比例放进 cw×ch 的内容：返回盒子 ref、盒子大小与「全图」时内容的大小 */
function useFit(cw: number, ch: number) {
  const box = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setVp({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(() => setVp({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const k = vp.w && vp.h ? Math.min(vp.w / cw, vp.h / ch) : 0;
  return { box, vp, bw: cw * k, bh: ch * k };
}

type View = { s: number; x: number; y: number };

/**
 * 缩放平移：s 是相对「全图」的倍数，x、y 是内容左上角在盒子里的位置。
 * 内容比盒子小的一边居中，比盒子大的一边不许拖出空白。
 */
function useZoom(cw: number, ch: number) {
  const { box, vp, bw, bh } = useFit(cw, ch);
  const maxS = bw && bh ? Math.max(8, (vp.w / bw) * 3, (vp.h / bh) * 3) : 8;
  const clamp = useCallback(
    ({ s, x, y }: View): View => {
      s = Math.min(maxS, Math.max(1, s));
      const w = bw * s;
      const h = bh * s;
      return {
        s,
        x: w <= vp.w ? (vp.w - w) / 2 : Math.min(0, Math.max(vp.w - w, x)),
        y: h <= vp.h ? (vp.h - h) / 2 : Math.min(0, Math.max(vp.h - h, y)),
      };
    },
    [bw, bh, vp, maxS],
  );
  const [raw, setRaw] = useState<View>({ s: 1, x: 0, y: 0 });
  const v = clamp(raw);
  const cur = useRef(v);
  cur.current = v;
  /** 以盒子里的点 (px, py) 为中心缩放到 s */
  const zoomAt = useCallback(
    (s: number, px: number, py: number) => {
      const c = cur.current;
      const s2 = Math.min(maxS, Math.max(1, s));
      setRaw({ s: s2, x: px - ((px - c.x) * s2) / c.s, y: py - ((py - c.y) * s2) / c.s });
    },
    [maxS],
  );
  /** 缩放到 s，内容右上角对齐盒子右上角（竖排古书从右上读起） */
  const topRight = useCallback((s: number) => setRaw({ s, x: vp.w - bw * s, y: 0 }), [vp.w, bw]);
  const panBy = useCallback((dx: number, dy: number) => {
    const c = cur.current;
    setRaw({ s: c.s, x: c.x + dx, y: c.y + dy });
  }, []);
  return {
    box,
    vp,
    bw,
    bh,
    v,
    cur,
    zoomAt,
    topRight,
    panBy,
    reset: () => setRaw({ s: 1, x: 0, y: 0 }),
    fitW: bw ? vp.w / bw : 1,
    fitH: bh ? vp.h / bh : 1,
    set: setRaw,
  };
}

/** 全屏看大图 */
export function ScanOverlay({ m, range, idx, approx, face = 'a', onPick, onJump, onClose, shareUrl }: Omit<Props, 'following' | 'onFollow'>) {
  // 单面 / 整叶：记住上次的选择；没选过时竖屏单面、横屏整叶
  const [facePref, setFacePref] = usePersistentState<'single' | 'leaf' | ''>('dao-reader-scan-face', '');
  const singleFace = !!m.faces && (facePref ? facePref === 'single' : window.innerHeight > window.innerWidth);
  const setSingleFace = (v: boolean) => setFacePref(v ? 'single' : 'leaf');
  // 全图 / 适宽 / 适高：记住上次点的，下次打开、翻页都照它；手动缩放过就保持倍数
  const [fitPref, setFitPref] = usePersistentState<'all' | 'w' | 'h'>('dao-reader-scan-fit', 'all');
  const fitLive = useRef<'all' | 'w' | 'h' | null>(fitPref);
  const tone = useTone();
  const [thumbs, setThumbs] = usePersistentState('dao-reader-scan-thumbs-full', true);
  const p = m.pages[idx] ?? m.pages[0];
  const last = m.pages.length - 1;
  const half = !!m.faces && singleFace;
  const shown = volRange(m, idx, range);
  const cw = half ? p.w / 2 : p.w;
  const z = useZoom(cw, p.h);
  const { v, vp } = z;
  usePrefetch(m, idx);
  const t = useT();

  const next = () => (half && face === 'a' ? onPick(idx, 'b') : onPick(Math.min(last, idx + 1), m.faces ? 'a' : undefined));
  const prev = () => (half && face === 'b' ? onPick(idx, 'a') : onPick(Math.max(0, idx - 1), half ? 'b' : m.faces ? 'a' : undefined));
  const atEnd = idx >= last && (!half || face === 'b');
  const atStart = idx <= 0 && (!half || face === 'a');
  const name = pageName(m, p) + (half ? ` ${t('{face}面', { face })}` : '');

  // 翻页、切单面整叶：放大着就保持倍数、回到右上角，否则全图
  const zoomed = v.s > 1.001;
  const sRef = useRef(v.s);
  sRef.current = v.s;
  const applyFit = (mode: 'all' | 'w' | 'h') => (mode === 'all' ? z.reset() : z.topRight(mode === 'w' ? z.fitW : z.fitH));
  useLayoutEffect(() => {
    if (!z.bw) return;
    if (fitLive.current) applyFit(fitLive.current);
    else if (sRef.current > 1.001) z.topRight(sRef.current);
    else z.reset();
  }, [idx, face, half, z.bw > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 手动缩放：不再照记下的看法 */
  const manual = () => (fitLive.current = null);
  const zoomIn = () => {
    manual();
    if (zoomed) z.zoomAt(v.s * 1.5, vp.w / 2, vp.h / 2);
    else z.topRight(1.6);
  };
  const zoomOut = () => {
    manual();
    z.zoomAt(v.s / 1.5, vp.w / 2, vp.h / 2);
  };
  const fit = (mode: 'all' | 'w' | 'h') => {
    fitLive.current = mode;
    setFitPref(mode);
    applyFit(mode);
  };
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const mode = near(v.s, 1) ? 'all' : near(v.s, z.fitW) ? 'w' : near(v.s, z.fitH) ? 'h' : '';

  // 键盘：←/→ 翻页（古书从右往左翻：← 是下一页），+/− 缩放，0 全图，↑/↓ 放大时上下移，Esc 关闭；
  // 在捕获阶段拦下，免得阅读页把 ←/→ 当成换卷
  const keys = useRef<(e: KeyboardEvent) => boolean>(() => false);
  keys.current = (e) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return e.key === 'Escape' ? (onClose(), true) : false;
    switch (e.key) {
      case 'Escape':
        onClose();
        return true;
      case 'ArrowLeft':
        if (!atEnd) next();
        return true;
      case 'ArrowRight':
        if (!atStart) prev();
        return true;
      case '+':
      case '=':
        zoomIn();
        return true;
      case '-':
        zoomOut();
        return true;
      case '0':
        fit('all');
        return true;
      case 'ArrowUp':
      case 'ArrowDown':
        if (!zoomed) return false;
        z.panBy(0, (e.key === 'ArrowUp' ? 1 : -1) * vp.h * 0.3);
        return true;
    }
    return false;
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keys.current(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // 滚轮缩放（以指针为中心）；要拦默认滚动，得用非 passive 的监听
  useEffect(() => {
    const el = z.box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      // 触控板双指平移（无 ctrl、有横向量）放大时当拖动
      if (!e.ctrlKey && z.cur.current.s > 1.001 && Math.abs(e.deltaX) > 0) {
        z.panBy(-e.deltaX, -e.deltaY);
        return;
      }
      fitLive.current = null;
      z.zoomAt(z.cur.current.s * Math.exp(-d * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [z.zoomAt, z.panBy]); // eslint-disable-line react-hooks/exhaustive-deps

  // 指针：单指拖动（放大时平移，全图时左右滑翻页）、双指缩放、双击 / 双触放大或复原
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const g = useRef<{ x0: number; y0: number; v: View; moved: boolean; pinch?: { d: number; mx: number; my: number; v: View } } | null>(null);
  const lastTap = useRef({ t: 0, x: 0, y: 0 });
  const local = (e: React.PointerEvent) => {
    const r = z.box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pinchOf = () => {
    const [a, b] = [...ptrs.current.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const pt = local(e);
    ptrs.current.set(e.pointerId, pt);
    if (ptrs.current.size === 1) g.current = { x0: pt.x, y0: pt.y, v: z.cur.current, moved: false };
    else if (ptrs.current.size === 2 && g.current) g.current = { ...g.current, moved: true, pinch: { ...pinchOf(), v: z.cur.current } };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId) || !g.current) return;
    const pt = local(e);
    ptrs.current.set(e.pointerId, pt);
    const st = g.current;
    if (st.pinch && ptrs.current.size >= 2) {
      const { d, mx, my } = pinchOf();
      const s = Math.min(Math.max(1, (st.pinch.v.s * d) / st.pinch.d), 20);
      fitLive.current = null;
      const pv = st.pinch.v;
      z.set({ s, x: mx - ((st.pinch.mx - pv.x) * s) / pv.s, y: my - ((st.pinch.my - pv.y) * s) / pv.s });
      return;
    }
    const dx = pt.x - st.x0;
    const dy = pt.y - st.y0;
    if (Math.hypot(dx, dy) > 6) st.moved = true;
    if (st.v.s > 1.001) z.set({ s: st.v.s, x: st.v.x + dx, y: st.v.y + dy });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    const pt = local(e);
    ptrs.current.delete(e.pointerId);
    const st = g.current;
    if (!st) return;
    if (ptrs.current.size > 0) {
      // 双指松开一指：剩下那指接着拖
      const [rest] = [...ptrs.current.values()];
      g.current = { x0: rest.x, y0: rest.y, v: z.cur.current, moved: true };
      return;
    }
    g.current = null;
    if (st.pinch) return;
    const dx = pt.x - st.x0;
    const dy = pt.y - st.y0;
    if (!st.moved) {
      const now = Date.now();
      const lt = lastTap.current;
      if (now - lt.t < 320 && Math.hypot(pt.x - lt.x, pt.y - lt.y) < 30) {
        lastTap.current = { t: 0, x: 0, y: 0 };
        fitLive.current = null;
        if (z.cur.current.s > 1.001) z.reset();
        else z.zoomAt(2.5, pt.x, pt.y);
      } else lastTap.current = { t: now, x: pt.x, y: pt.y };
      return;
    }
    // 全图时左右滑翻页：古书 a 面在右、b 面在左，向右滑拉出左边的下一面/下一页
    if (st.v.s <= 1.001 && Math.abs(dx) >= 48 && Math.abs(dx) >= Math.abs(dy) * 1.3) {
      if (dx > 0) {
        if (!atEnd) next();
      } else if (!atStart) prev();
    }
  };

  // 显示出来的像素超过原图 1.15 倍才换高清
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const wantHd = hasHd(m, p) && z.bw * v.s * dpr > cw * 1.15;
  const unit = t(half ? msg('面') : unitOf(m));

  return createPortal(
    <div data-print-hide role="dialog" aria-modal="true" aria-label={t('书影')} className="fixed inset-0 z-[60] flex flex-col bg-[#1b1712] text-paper">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 border-b border-paper/10 px-2 py-1.5 text-sm">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 px-1.5">
          <span className="font-kai">
            {approx && <Approx />}
            {name}
          </span>
          <Count m={m} idx={idx} range={shown} />
        </span>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-0.5">
          <NavBtn dark onClick={next} disabled={atEnd} label={t('下一{u}（←）', { u: unit })}>
            <ChevronLeft className="size-5" />
          </NavBtn>
          <NavBtn dark onClick={prev} disabled={atStart} label={t('上一{u}（→）', { u: unit })}>
            <ChevronRight className="size-5" />
          </NavBtn>
          <JumpBox m={m} range={shown} onPick={onPick} dark />
          {m.faces && (
            <NavBtn dark onClick={() => setSingleFace(!singleFace)} label={singleFace ? t('显示整叶') : t('只看单面（放得更大）')}>
              <span className="px-0.5 text-xs">{singleFace ? t('整叶') : t('单面')}</span>
            </NavBtn>
          )}
          <span className="mx-0.5 inline-flex items-center rounded border border-paper/20">
            {(
              [
                ['all', msg('全图'), msg('整张放进屏幕（0）')],
                ['w', msg('适宽'), msg('宽度占满，从右上角读起')],
                ['h', msg('适高'), msg('高度占满，从右边读起')],
              ] as const
            ).map(([k, label, tip]) => (
              <button
                key={k}
                onClick={() => fit(k)}
                title={t(tip)}
                aria-pressed={mode === k}
                className={`px-1.5 py-0.5 text-xs ${mode === k ? 'bg-paper/20' : 'hover:bg-paper/10'}`}
              >
                {t(label)}
              </button>
            ))}
          </span>
          <NavBtn dark onClick={zoomOut} disabled={!zoomed} label={t('缩小（−）')}>
            <Minus className="size-4" />
          </NavBtn>
          <span className="w-10 text-center text-xs tabular-nums opacity-70" title={t('相对全图的倍数')}>
            {Math.round(v.s * 100)}%
          </span>
          <NavBtn dark onClick={zoomIn} label={t('放大（+）')}>
            <Plus className="size-4" />
          </NavBtn>
          <ToneBtn tone={tone} dark />
          {shareUrl && <ShareBtn dark url={() => shareUrl(idx, half ? face : m.faces ? 'a' : undefined)} />}
          <NavBtn dark onClick={() => setThumbs(!thumbs)} active={thumbs} label={thumbs ? t('收起缩略图') : t('显示缩略图')}>
            <GalleryHorizontal className="size-4" />
          </NavBtn>
          {onJump && (
            <NavBtn
              dark
              onClick={() => {
                onJump(idx, half ? face : undefined);
                onClose();
              }}
              label={t('正文跳到此页')}
            >
              <ScanSearch className="size-5" />
              <span className="hidden sm:inline">{t('正文跳到此页')}</span>
            </NavBtn>
          )}
          <NavBtn dark onClick={onClose} label={t('关闭（Esc）')}>
            <X className="size-5" />
          </NavBtn>
        </div>
      </div>
      <div
        ref={z.box}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className={`relative min-h-0 flex-1 touch-none overflow-hidden select-none ${zoomed ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
        title={zoomed ? t('拖动平移，双击复原') : t('双击或滚轮放大，左右滑动翻页')}
      >
        {z.bw > 0 && (
          <div className="absolute top-0 left-0" style={{ width: z.bw * v.s, height: z.bh * v.s, transform: `translate(${v.x}px, ${v.y}px)` }}>
            <Leaf m={m} p={p} half={half} face={face} src={scanUrl(m, p)} hdSrc={wantHd ? scanUrl(m, p, 'hd') : undefined} alt={t('书影 {name}', { name })} filter={tone.filter} />
          </div>
        )}
      </div>
      {thumbs && (
        <div className="border-t border-paper/10 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          <Thumbs m={m} range={shown} idx={idx} onPick={onPick} dark filter={tone.filter} />
        </div>
      )}
    </div>,
    document.body,
  );
}

/** 侧栏的图：按比例放进去；放大镜开着时悬停看局部 */
function PanelImage({ m, p, half, face, lens, name, onOpen, filter }: { m: ScanManifest; p: ScanPage; half: boolean; face: Face; lens: boolean; name: string; onOpen: () => void; filter?: string }) {
  const cw = half ? p.w / 2 : p.w;
  const { box, vp, bw, bh } = useFit(cw, p.h);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const t = useT();
  const R = 90; // 放大镜半径
  const Z = 3; // 放大倍数
  const lensSrc = hasHd(m, p) ? scanUrl(m, p, 'hd') : scanUrl(m, p);
  useEffect(() => setAt(null), [p.f, face]);
  return (
    <div ref={box} className="relative min-h-0 flex-1 overflow-hidden bg-paper">
      {bw > 0 && (
        <button
          onClick={onOpen}
          onPointerMove={(e) => {
            if (!lens || e.pointerType !== 'mouse') return;
            const r = e.currentTarget.getBoundingClientRect();
            setAt({ x: e.clientX - r.left, y: e.clientY - r.top });
          }}
          onPointerLeave={() => setAt(null)}
          title={t('看大图')}
          aria-label={t('看大图：{name}', { name })}
          className={`absolute ${lens ? 'cursor-none' : 'cursor-zoom-in'}`}
          style={{ width: bw, height: bh, left: (vp.w - bw) / 2, top: (vp.h - bh) / 2 }}
        >
          <Leaf m={m} p={p} half={half} face={face} src={scanUrl(m, p)} alt={t('书影 {name}', { name })} filter={filter} />
          {lens && at && (
            <span
              aria-hidden
              className="pointer-events-none absolute rounded-full border-2 border-ink/60 bg-white bg-no-repeat shadow-lg"
              style={{
                filter,
                width: R * 2,
                height: R * 2,
                left: at.x - R,
                top: at.y - R,
                backgroundImage: `url("${lensSrc}"), url("${scanUrl(m, p)}")`,
                backgroundSize: `${(half ? bw * 2 : bw) * Z}px ${bh * Z}px`,
                backgroundPosition: `${R - (at.x + (half && face === 'a' ? bw : 0)) * Z}px ${R - at.y * Z}px`,
              }}
            />
          )}
        </button>
      )}
    </div>
  );
}

/**
 * 阅读页旁的书影侧栏；compact：手机上图下文时放在正文上方，省掉版本名一行与叶数一行。
 * mark / onMark：正文里标出这一面对应的文字（只有每面都有叶码的版本）。
 */
export function ScanPanel({
  m,
  range,
  idx,
  approx,
  following,
  face = 'a',
  onPick,
  onFollow,
  onJump,
  onClose,
  shareUrl,
  compact = false,
  mark,
  onMark,
}: Props & { compact?: boolean; mark?: boolean; onMark?: (v: boolean) => void }) {
  const [zoom, setZoom] = useState(false);
  const tone = useTone();
  const t = useT();
  const [thumbs, setThumbs] = usePersistentState('dao-reader-scan-thumbs', false);
  const [lens, setLens] = usePersistentState('dao-reader-scan-lens', true);
  usePrefetch(m, idx);
  const p = m.pages[idx];
  const last = m.pages.length - 1;
  if (!p) return null;
  const shown = volRange(m, idx, range);
  // 整叶一图：按面翻（a → b → 下一叶 a），古书 a 面在右
  const half = !!m.faces;
  const next = () => (half && face === 'a' ? onPick(idx, 'b') : onPick(Math.min(last, idx + 1), half ? 'a' : undefined));
  const prev = () => (half && face === 'b' ? onPick(idx, 'a') : onPick(Math.max(0, idx - 1), half ? 'b' : undefined));
  const atEnd = idx >= last && (!half || face === 'b');
  const atStart = idx <= 0 && (!half || face === 'a');
  const name = pageName(m, p) + (half ? ` ${t('{face}面', { face })}` : '');
  const unit = t(half ? msg('面') : msg('页'));
  return (
    <aside data-print-hide aria-label={t('书影')} className="flex h-full flex-col overflow-hidden rounded-md border border-line bg-paper-2/60">
      <div className="flex items-center gap-1 border-b border-line px-2 py-1">
        <span className="min-w-0 truncate px-1 text-xs text-ink-soft" title={m.edition_name}>
          {compact ? <Count m={m} idx={idx} range={shown} /> : `${t('书影')} · ${m.edition_name}`}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          <JumpBox m={m} range={shown} onPick={onPick} />
          {onMark && (
            <NavBtn onClick={() => onMark(!mark)} active={mark} label={mark ? t('不在正文里标出') : t('在正文里标出这一面对应的文字')}>
              <Highlighter className="size-4" />
            </NavBtn>
          )}
          {!compact && (
            <NavBtn onClick={() => setLens(!lens)} active={lens} label={lens ? t('关闭放大镜') : t('放大镜：鼠标移到图上看局部')}>
              <Search className="size-4" />
            </NavBtn>
          )}
          <ToneBtn tone={tone} />
          {shareUrl && <ShareBtn url={() => shareUrl(idx, half ? face : undefined)} />}
          <NavBtn onClick={() => setThumbs(!thumbs)} active={thumbs} label={thumbs ? t('收起缩略图') : t('显示本卷缩略图')}>
            <GalleryHorizontal className="size-4" />
          </NavBtn>
          <NavBtn onClick={onClose} label={t('收起书影')}>
            <X className="size-4" />
          </NavBtn>
        </span>
      </div>
      <PanelImage m={m} p={p} half={half} face={face} lens={lens && !compact} name={name} onOpen={() => setZoom(true)} filter={tone.filter} />
      <div className="flex flex-col gap-0.5 border-t border-line px-1 py-1">
        <div className="flex items-center gap-0.5">
          <NavBtn onClick={next} disabled={atEnd} label={t('下一{u}', { u: unit })}>
            <ChevronLeft className="size-4" />
          </NavBtn>
          <span className="min-w-0 flex-1 truncate text-center text-sm">
            <span className="font-kai">
              {approx && <Approx />}
              {name}
            </span>
            {!following && onFollow && (
              <button
                onClick={onFollow}
                className="ml-1.5 text-xs text-ink-soft underline underline-offset-2 hover:text-cinnabar"
                title={t('书影回到正文读到的地方，并随正文翻页')}
              >
                {t('回到正文处')}
              </button>
            )}
          </span>
          <NavBtn onClick={prev} disabled={atStart} label={t('上一{u}', { u: unit })}>
            <ChevronRight className="size-4" />
          </NavBtn>
          {onJump && (
            <NavBtn onClick={() => onJump(idx, half ? face : undefined)} label={t('正文跳到此页')}>
              <ScanSearch className="size-4" />
            </NavBtn>
          )}
        </div>
        {!compact && (
          <div className="px-1 text-center text-ink-soft">
            <Count m={m} idx={idx} range={shown} />
          </div>
        )}
      </div>
      {thumbs && (
        <div className="border-t border-line px-2 pt-1.5">
          <Thumbs m={m} range={shown} idx={idx} onPick={onPick} filter={tone.filter} />
        </div>
      )}
      {zoom && (
        <ScanOverlay m={m} range={range} idx={idx} approx={approx} face={face} onPick={onPick} onJump={onJump} shareUrl={shareUrl} onClose={() => setZoom(false)} />
      )}
    </aside>
  );
}
