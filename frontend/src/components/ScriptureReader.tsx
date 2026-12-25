import { AudioHint } from './AudioHint';
import { LoadError } from './LoadError';
import { ReaderSkeleton } from './Skeleton';
import {
  AArrowDown,
  AArrowUp,
  Bookmark,
  BookImage,
  BookmarkPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleDot,
  FileDigit,
  Flag,
  Maximize2,
  Minimize2,
  ListTree,
  Check,
  Cloud,
  Link2,
  X,
} from 'lucide-react';
import { lazy, startTransition, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import {
  addBookmark,
  currentPos,
  excerptAt,
  getProgress,
  readingLink,
  removeBookmark,
  saveProgress,
  scrollToPos,
  useBookmarks,
  useProgress,
  whereIn,
  type ReadingPos,
} from '../lib/reading';
import { marksFor, useHuiziMarks } from '../lib/huizi-marks';
import type { Huizi, TextMeta, VolumeDoc } from '../lib/types';
import { usePersistentState } from '../lib/usePersistentState';
import { Fishtail } from './Marks';
import { headingsOf, mountPieces, pieceOfHit, renderDoc, type HuiziMarking, type Punct, type VerticalMetrics } from './DocView';
import type { ErrataTarget } from './ErrataModal';
import { captureSelectionIn } from '../lib/selection';
import { useTitle } from '../lib/useTitle';
import { faceSpan, measureDoc, offsetOf, offsetOfPage, pageAt, parseScanLabel, posOf, scanIndex, scanLabel, scanManifest, type Face, type ScanManifest } from '../lib/scans';
import { yunzhuanFor, yunzhuanManifest, type YunzhuanManifest } from '../lib/yunzhuan';
import { useMedia } from '../lib/useMedia';
import { pointIn, quoteForLink, textLen } from '../lib/textpos';
import { Banxin, BottomSheet, Segmented, SheetRow, SourceFooter, ToolBtn, VolumeNav } from './reader/ReaderParts';
import { READER_TRAD_EVENT, READER_TRAD_KEY, getLang, msg, useT } from '../i18n';
import { zhName } from '../i18n/names';

// 勘误表单（连人机验证）、讳字卡片、书影只在点开时用到：按需载入，不压在阅读页的包里
const ErrataModal = lazy(() => import('./ErrataModal').then((m) => ({ default: m.ErrataModal })));
const HuiziModal = lazy(() => import('./HuiziModal').then((m) => ({ default: m.HuiziModal })));
const ScanPanel = lazy(() => import('./ScanViewer').then((m) => ({ default: m.ScanPanel })));

const FONT_MIN = 14;
const FONT_MAX = 34;
/** 分片挂载：先挂载约这么多字，滚动接近末尾时每批再挂载这么多字（见 DocView 分片渲染） */
const MOUNT_FIRST = 3000;
const MOUNT_STEP = 4000;

const PUNCT_LABEL: Record<Punct, string> = { modern: msg('标点'), judou: msg('句读'), plain: msg('白文') };
/** 原文的标点类型决定可选的显示方式：无标点的原文无法显示标点或句读 */
const PUNCT_ALLOWED: Record<TextMeta['punctuation'], Punct[]> = {
  modern: ['modern', 'judou', 'plain'],
  judou: ['judou', 'plain'],
  none: ['plain'],
};

/** 书影侧栏宽度：默认屏宽四成五，280 至屏宽六成五之间 */
const defaultScanW = () => Math.round(Math.min(720, window.innerWidth * 0.45));
const clampScanW = (w: number) => Math.round(Math.max(280, Math.min(window.innerWidth * 0.65, w)));

const ROLE_ORDER = ['撰', '注', '疏', '述', '集', '编', '校', '传'];

export function ScriptureReader({
  tid,
  juan,
  terms,
  onNavigate,
  focus = false,
  onFocusChange,
  onScanPanel,
}: {
  tid: string;
  juan: number;
  terms: string[];
  onNavigate: (juan: number) => void;
  /** 专注阅读（由道藏页管：要一并收起目录与检索栏） */
  focus?: boolean;
  onFocusChange?: (focus: boolean) => void;
  /** 宽屏书影侧栏开、关（道藏页据此暂时收起左侧目录，给书影腾地方） */
  onScanPanel?: (open: boolean) => void;
}) {
  const [vol, setVol] = useState<VolumeDoc | null>(null);
  const [error, setError] = useState('');
  // 没选过时随界面：繁体界面默认繁体；界面换成简体 / 繁体时跟着换（见 i18n setLang）
  const [trad, setTrad] = usePersistentState(READER_TRAD_KEY, getLang() === 'zh-Hant', READER_TRAD_EVENT);
  const [vertical, setVertical] = usePersistentState('dao-reader-vertical', false);
  const [fontSize, setFontSize] = usePersistentState('dao-reader-font', 20);
  const [punctPref, setPunctPref] = usePersistentState<Punct>('dao-reader-punct', 'modern');
  // 底本叶码（如涵芬楼本「1-16b」= 卷一第 16 叶 b 面）：默认不显示，免得满页小字
  const [showPages, setShowPages] = usePersistentState('dao-reader-pages', false);
  // 云篆对照（lib/yunzhuan.ts）：有数据的经默认显示
  const [yzPref, setYzPref] = usePersistentState('dao-reader-yunzhuan', true);
  const [yzData, setYzData] = useState<YunzhuanManifest | null>(null);
  useEffect(() => {
    let live = true;
    setYzData(null);
    yunzhuanManifest(tid).then((m) => live && setYzData(m));
    return () => {
      live = false;
    };
  }, [tid]);
  // 繁体显示时按附带的简体 AST 核对
  const yz = useMemo(() => yunzhuanFor(yzData, vol ? (vol.doc_s ?? vol.doc) : undefined), [yzData, vol]);
  const yzOn = !!yz && yzPref;
  /** 竖排一列的宽度（px）：注出云篆时字旁要多留地方 */
  const colPx = fontSize * (yzOn ? 3.4 : 2);
  // 书影侧栏（宽屏）：打开过就一直开着；窄屏点按钮在正文上方显示书影（上图下文），不记
  const [scanPref, setScanPref] = usePersistentState('dao-reader-scans', false);
  const [scanSplit, setScanSplit] = useState(false);
  // 正文里标出书影这一面对应的文字（每面都有叶码的版本）
  const [scanMark, setScanMark] = usePersistentState('dao-reader-scan-mark', true);
  const splitRef = useRef<HTMLDivElement>(null);
  // 书影侧栏宽度（像素，可拖）
  const [scanWPref, setScanW] = usePersistentState('dao-reader-scan-w', 0);
  const scanW = clampScanW(scanWPref || defaultScanW());
  const scanDrag = useRef<{ x: number; w: number } | null>(null);
  const [showToc, setShowToc] = useState(false);
  const [showVols, setShowVols] = useState(false);
  const [juanInput, setJuanInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [hit, setHit] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const tr = useT();
  useTitle(
    vol && vol.text.id === tid && vol.juan_no === juan
      ? `${vol.text.title_disambig ? `《${vol.text.title}》（${vol.text.title_disambig}）` : `《${vol.text.title}》`}${vol.title} · ${tr('道藏')}`
      : null
  );

  // 繁体由服务端在导入时预转好，切换时直接请求 ?t=1，浏览器无需下载繁简词典
  useEffect(() => {
    let alive = true;
    setError('');
    setLoading(true);
    api
      .volume(tid, juan, trad)
      .then((d) => alive && setVol(d))
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [tid, juan, trad]);

  const allowed = vol ? PUNCT_ALLOWED[vol.text.punctuation] : PUNCT_ALLOWED.modern;
  const punct = allowed.includes(punctPref) ? punctPref : allowed[0];
  const nextPunct = allowed[(allowed.indexOf(punct) + 1) % allowed.length];

  // 竖排：量出一列能排几个正文字（随窗口高度、字号变化），用于排双行小注（DocView「竖排双行小注」）。
  // 字距要实测：不少楷体没有竖排字宽数据，浏览器按字体的行高排，每字约占 1.28 个字号而不是 1 个
  const [metrics, setMetrics] = useState<VerticalMetrics | undefined>(undefined);
  const [advance, setAdvance] = useState(1);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!vertical || !el) {
      setMetrics(undefined);
      return;
    }
    /** 一串同类字在竖排中每字的长度（字号的倍数） */
    const advOf = (ch: string) => {
      const probe = document.createElement('span');
      probe.textContent = ch.repeat(20);
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;';
      el.appendChild(probe);
      const a = probe.getBoundingClientRect().height / (20 * fontSize);
      probe.remove();
      return Math.round(a * 1000) / 1000 || 1;
    };
    const measure = () => {
      const cs = getComputedStyle(el);
      const adv = advOf('永');
      const h = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const m: VerticalMetrics = {
        col: Math.floor((h / (fontSize * adv)) * 100) / 100,
        rareA: advOf('㐀') / adv, // 扩展 A 区
        rareB: advOf('𠀀') / adv, // 第 2 平面
      };
      setAdvance(adv);
      setMetrics((old) =>
        old && Math.abs(old.col - m.col) < 0.01 && old.rareA === m.rareA && old.rareB === m.rareB ? old : m
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [vertical, fontSize, !!vol]); // eslint-disable-line react-hooks/exhaustive-deps
  // 竖排：鼠标在正文上时，竖向滚轮改为左右翻看（向下滚＝往后读＝向左）。
  // 触控板的横向滑动、Shift＋滚轮、Ctrl＋滚轮（缩放）照旧交给浏览器；已到卷首或卷尾时放行，页面照常上下滚动
  useEffect(() => {
    const el = bodyRef.current;
    if (!vertical || !el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const unit = e.deltaMode === 1 ? colPx : e.deltaMode === 2 ? el.clientWidth : 1;
      const dx = e.deltaY * unit;
      // vertical-rl 的 scrollLeft 从 0（最右，卷首）往负数走
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 1) return;
      const atStart = el.scrollLeft >= -1;
      const atEnd = el.scrollLeft <= -max + 1;
      if ((dx < 0 && atStart) || (dx > 0 && atEnd)) return;
      e.preventDefault();
      el.scrollLeft -= dx;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [vertical, colPx, !!vol]); // eslint-disable-line react-hooks/exhaustive-deps
  // 讳字收了的字在正文里标出，点开看释义；网址 ?hz={讳字编号}（讳字信息页「本站经文中所见」的链接）跳到它第一次出现处
  const hzMarks = useHuiziMarks();
  const hzFocus = new URLSearchParams(location.search).get('hz') || undefined;
  const [hzOpen, setHzOpen] = useState<Huizi | null>(null);
  const closeHz = useCallback(() => setHzOpen(null), []);
  const [errataTarget, setErrataTarget] = useState<ErrataTarget | null>(null);
  /** 讳字卡片、勘误表单点开过没有（点开过才载入，见末尾） */
  const hzEver = useRef(false);
  const errataEver = useRef(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const closeErrata = useCallback(() => setErrataTarget(null), []);
  // 划词浮层：选中正文后在选区附近展示「勘误此句」等按钮（超过 1000 字截取前段）
  const [selPopup, setSelPopup] = useState<{ quote: string; context: string; x: number; y: number; below: boolean } | null>(null);
  useEffect(() => {
    setSelPopup(null);
  }, [tid, juan, vertical, trad]);
  useEffect(() => {
    const root = bodyRef.current;
    if (!root || !vol) return;
    let timer = 0;
    const syncSelection = () => {
      timer = 0;
      const captured = captureSelectionIn(root);
      if (!captured) {
        setSelPopup(null);
        return;
      }
      const { rect, quote, context } = captured;
      const x = Math.min(Math.max(rect.left + rect.width / 2, 104), window.innerWidth - 104);
      // 触屏上选区上方是系统的复制菜单，按钮放到选区下方、让开选区拖柄；鼠标操作仍放上方
      const touch = window.matchMedia('(pointer: coarse)').matches;
      const below = touch || rect.top <= 56;
      const y = below ? Math.min(rect.bottom + (touch ? 28 : 12), window.innerHeight - 44) : rect.top - 8;
      setSelPopup({ quote, context, x, y, below });
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(syncSelection, 120);
    };
    const hide = () => setSelPopup(null);
    document.addEventListener('selectionchange', schedule);
    window.addEventListener('scroll', hide, { passive: true });
    root.addEventListener('scroll', hide, { passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', schedule);
      window.removeEventListener('scroll', hide);
      root.removeEventListener('scroll', hide);
    };
  }, [vol, vertical]);
  const hzMarking = useMemo<HuiziMarking | undefined>(
    // 这一卷里同字不作讳用的（occ_skip）不标
    () => (hzMarks?.byMark.size ? { marks: marksFor(hzMarks, tid, juan), focus: hzFocus, open: setHzOpen } : undefined),
    [hzMarks, hzFocus, tid, juan]
  );
  const hasPages = useMemo(() => !!vol && JSON.stringify(vol.doc).includes('"k":"页"'), [vol]); // 叶码也可能在注文里
  const rendered = useMemo(
    () => (vol ? renderDoc(vol.doc, vol.doc_s, terms, punct, vertical ? metrics : undefined, hzMarking, showPages, yzPref ? yz : null) : null),
    // tr：换界面语言时，正文里的提示（校勘、叶码等）跟着换
    [vol, terms, punct, vertical, metrics, hzMarking, showPages, yzPref, yz, tr]
  );
  const hitCount = rendered?.hitCount ?? 0;
  const headings = useMemo(() => (vol ? headingsOf(vol.doc) : []), [vol]);

  // ---- 分片挂载 ----
  /** 各片结束处的累计字数 */
  const ends = useMemo(() => {
    let n = 0;
    return rendered?.pieces.map((p) => (n += p.chars)) ?? [];
  }, [rendered]);
  /** 覆盖前 chars 字所需的片数 */
  const countFor = (chars: number) => {
    const i = ends.findIndex((e) => e >= chars);
    return i < 0 ? ends.length : i + 1;
  };
  // 已挂载的片数；换卷时归零，切换繁简、标点时保留（片的划分基本不变），以免丢失阅读位置
  const [mounted, setMounted] = useState(0);
  useEffect(() => setMounted(0), [tid, juan]);
  const hitPiece = rendered && hitCount ? pieceOfHit(rendered, hit) + 1 : 0;
  const hzPiece = hzFocus && rendered && rendered.hzPiece >= 0 ? rendered.hzPiece + 1 : 0;
  const shown = Math.min(ends.length, Math.max(mounted, countFor(MOUNT_FIRST), hitPiece, hzPiece));
  const allShown = shown >= ends.length;
  const nodes = useMemo(() => (rendered ? mountPieces(rendered, shown) : null), [rendered, shown]);
  // 记住为跳到命中处而挂载的部分：再跳回前面的命中时，后面已读的内容不卸载
  useEffect(() => setMounted((m) => Math.max(m, hitPiece, hzPiece)), [hitPiece, hzPiece]);

  // 打印前挂载整卷：否则只印出已挂载的前一部分
  useEffect(() => {
    const all = () => flushSync(() => setMounted(ends.length));
    window.addEventListener('beforeprint', all);
    return () => window.removeEventListener('beforeprint', all);
  }, [ends.length]);

  // 滚动接近已挂载内容的末尾时，挂载下一批（竖排在滚动容器内横向滚动，横排随页面纵向滚动）
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = moreRef.current;
    if (!el || allShown) return;
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return;
        const next = countFor((ends[shown - 1] ?? 0) + MOUNT_STEP);
        startTransition(() => setMounted((m) => Math.max(m, next)));
      },
      { root: vertical ? bodyRef.current : null, rootMargin: '1500px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown, allShown, vertical, ends]);

  // 竖排键盘翻页：← → 一列，PageDown/空格 一屏（Shift＋空格、PageUp 往回），Home 回卷首；
  // 已到卷末（全卷已挂载）时再往后翻，进入下一卷。正文框大半在视口内时才接管，输入框中、带 Ctrl/Alt/Meta 时不管
  useEffect(() => {
    const el = bodyRef.current;
    if (!vertical || !el || !vol) return;
    const i = vol.volumes.findIndex((v) => v.juan_no === vol.juan_no);
    const nextVol = vol.volumes[i + 1];
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
      const tgt = e.target as HTMLElement | null;
      if (tgt?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      // 焦点在按钮、链接上时，空格留给它们
      if (e.key === ' ' && tgt?.closest('button, a, [role="button"]')) return;
      const r = el.getBoundingClientRect();
      if (Math.min(r.bottom, innerHeight) - Math.max(r.top, 0) < r.height / 2) return;
      const col = colPx;
      const screen = Math.max(col, el.clientWidth - col);
      let dx: number; // 正数＝往后读（向左）
      if (e.key === 'ArrowLeft' && !e.shiftKey) dx = col;
      else if (e.key === 'ArrowRight' && !e.shiftKey) dx = -col;
      else if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) dx = screen;
      else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) dx = -screen;
      else if (e.key === 'Home' && !e.shiftKey) dx = -Infinity;
      else return;
      e.preventDefault();
      const max = el.scrollWidth - el.clientWidth;
      if (dx > 0 && el.scrollLeft <= -max + 1) {
        if (allShown && nextVol && !e.repeat) onNavigate(nextVol.juan_no);
        return;
      }
      if (dx === -Infinity) el.scrollTo({ left: 0, behavior: 'smooth' });
      else el.scrollBy({ left: -dx, behavior: 'smooth' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [vertical, vol, allShown, colPx, onNavigate]);

  // 横排键盘翻卷：← 上一卷、→ 下一卷（竖排时 ← → 用来翻列，见上）。输入框中、带修饰键时不管
  useEffect(() => {
    if (vertical || !vol) return;
    const i = vol.volumes.findIndex((v) => v.juan_no === vol.juan_no);
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.repeat) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      const to = vol.volumes[e.key === 'ArrowLeft' ? i - 1 : i + 1];
      if (!to) return;
      e.preventDefault();
      onNavigate(to.juan_no);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [vertical, vol, onNavigate]);

  // 换卷时收起选卷菜单
  useEffect(() => {
    setShowVols(false);
    setShowMore(false);
    setJuanInput('');
  }, [tid, juan]);

  useEffect(() => setHit(0), [tid, juan, terms]);

  // 标出当前命中；只在命中变化（或换了一卷、换了检索词）时滚动过去，挂载更多内容时不打断阅读
  const scrolledTo = useRef<{ r: unknown; hit: number } | null>(null);
  useLayoutEffect(() => {
    const root = bodyRef.current;
    if (!root || !hitCount) return;
    root.querySelectorAll('mark.is-current').forEach((m) => m.classList.remove('is-current'));
    const el = root.querySelector<HTMLElement>(`mark[data-hit="${hit}"]`);
    if (!el) return;
    el.classList.add('is-current');
    if (scrolledTo.current?.r === rendered && scrolledTo.current.hit === hit) return;
    scrolledTo.current = { r: rendered, hit };
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  }, [hit, hitCount, rendered, nodes, vertical]);

  // ---- 阅读进度与书签（lib/reading.ts）----
  /** 当前显示的卷已经是 tid / juan 这一卷（换卷时 vol 还会短暂停留在上一卷） */
  const current = !!vol && vol.text.id === tid && vol.juan_no === juan;
  /** 阅读线：横排为工具栏吸顶后的下沿（恢复位置时页面还在顶部，工具栏尚未吸顶，不能取它当时的位置） */
  const tbLine = () => {
    const tb = toolbarRef.current;
    return tb ? (parseFloat(getComputedStyle(tb).top) || 0) + tb.offsetHeight : 0;
  };
  /** 手机上图下文时，书影吸在工具栏下面，阅读线在书影下沿 */
  const lineY = () => tbLine() + (splitRef.current?.offsetHeight ?? 0);
  const [restore, setRestore] = useState<ReadingPos | null>(null);
  const restoredFor = useRef('');
  /**
   * 先挂载到 pos 所在段落之后再一批（后面没有内容时页面不够长，滚不到目标处），挂载后由下面的 layout effect 滚动过去
   */
  const goTo = (pos: ReadingPos) => {
    if (!rendered) return;
    let last = -1;
    rendered.pieces.forEach((p, i) => {
      if (p.block <= pos.block) last = i;
    });
    const need = countFor((ends[last] ?? 0) + MOUNT_STEP);
    setMounted((m) => Math.max(m, need));
    setRestore({ block: pos.block, frac: pos.frac });
  };
  // 打开一卷时：带书签位置（路由 state）的跳到书签处；否则在没有检索词时回到上次读到的地方
  useEffect(() => {
    if (!current || !rendered) return;
    const key = `${tid}/${juan}/${location.key}`;
    if (restoredFor.current === key) return;
    restoredFor.current = key;
    const st = (location.state as { pos?: { tid: string; juan: number } & ReadingPos } | null)?.pos;
    const saved = getProgress()[tid];
    const target =
      st && st.tid === tid && st.juan === juan
        ? st
        : !terms.length && !hzFocus && saved?.juan === juan && (saved.block > 0 || saved.frac > 0.02)
          ? saved
          : null;
    if (target) goTo(target);
    // 竖排的滚动容器在换卷时不会重建，会停在上一卷的位置：回到卷首（横排换卷时页面已滚回顶部）
    else if (vertical && bodyRef.current) bodyRef.current.scrollLeft = 0;
  }, [current, rendered, tid, juan, location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // ?hz=：滚到那个讳字第一次出现处，标上外框（每卷、每个讳字只滚一次）
  const hzScrolled = useRef('');
  useLayoutEffect(() => {
    if (!hzFocus || !current || !rendered || rendered.hzPiece < 0) return;
    const key = `${tid}/${juan}/${hzFocus}`;
    if (hzScrolled.current === key) return;
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-hz="${CSS.escape(hzFocus)}"]`);
    if (!el) return;
    hzScrolled.current = key;
    el.classList.add('is-current');
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  }, [hzFocus, current, rendered, nodes, tid, juan]);
  useLayoutEffect(() => {
    const root = bodyRef.current;
    if (!restore || !root) return;
    const art = root.closest('article');
    const shiftY = art ? new DOMMatrixReadOnly(getComputedStyle(art).transform).m42 : 0;
    if (scrollToPos(root, vertical, lineY(), restore, shiftY)) setRestore(null);
  }, [restore, nodes, vertical]);

  /** 卷内大约读到的比例（按字数） */
  const percentOf = (pos: ReadingPos) => {
    if (!rendered) return 0;
    let before = 0;
    let inBlock = 0;
    let total = 0;
    for (const p of rendered.pieces) {
      total += p.chars;
      if (p.block < pos.block) before += p.chars;
      else if (p.block === pos.block) inBlock += p.chars;
    }
    return total ? Math.round(((before + pos.frac * inBlock) / total) * 100) : 0;
  };
  // 滚动停下约 0.6 秒后记录位置；只记用户滚动到的位置，单是打开一卷不覆盖原有进度
  const restoring = useRef(false);
  restoring.current = !!restore;
  useEffect(() => {
    const root = bodyRef.current;
    if (!root || !current || !vol) return;
    const target: HTMLElement | Window = vertical ? root : window;
    let timer = 0;
    const save = () => {
      timer = 0;
      if (restoring.current || !root.isConnected) return;
      const pos = currentPos(root, vertical, lineY());
      if (!pos) return;
      const saved = getProgress()[tid];
      // 停在卷首（如刚从目录点开另一卷）时不覆盖别的卷的进度
      if (pos.block === 0 && pos.frac < 0.02 && saved && saved.juan !== juan) return;
      saveProgress({ tid, juan, title: vol.text.title, volTitle: vol.title, percent: percentOf(pos), ...pos });
    };
    const onScroll = () => {
      if (!timer) timer = window.setTimeout(save, 600);
    };
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      target.removeEventListener('scroll', onScroll);
      clearTimeout(timer);
    };
  }, [current, vol, vertical, tid, juan, rendered]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- 书影（lib/scans.ts）----
  const [scan, setScan] = useState<ScanManifest | null>(null);
  useEffect(() => {
    let live = true;
    setScan(null);
    scanIndex()
      .then((ix) => {
        const ed = ix.texts[tid]?.[0];
        return ed ? scanManifest(ed, tid) : null;
      })
      .then((m) => live && setScan(m));
    return () => {
      live = false;
    };
  }, [tid]);
  /** 宽屏（≥1024px）：书影放在正文旁的侧栏；窄屏点按钮全屏看 */
  const wide = useMedia('(min-width: 1024px)');
  const scanOpen = !!scan && current && (wide ? scanPref : scanSplit);
  const scanPanelOpen = !!scanOpen && wide;
  useEffect(() => {
    onScanPanel?.(scanPanelOpen);
  }, [scanPanelOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onScanPanel?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  const measure = useMemo(() => (vol ? measureDoc(vol.doc) : null), [vol]);
  const scanRange = useMemo<[number, number] | null>(() => (scan ? (scan.vols[String(juan)] ?? [0, scan.pages.length]) : null), [scan, juan]);
  /** 书影当前页；following：随阅读位置翻页（手动翻过就停下，点「回到正文处」再跟） */
  const [scanAt, setScanAt] = useState<{ idx: number; exact: boolean; following: boolean; face?: Face }>({ idx: 0, exact: false, following: true });
  /** 可见正文区的中线：书影按这里读到的位置取页，对应的经文就落在屏幕中间一带 */
  const midPos = () => {
    const root = bodyRef.current;
    if (!root) return null;
    if (vertical) {
      const r = root.getBoundingClientRect();
      return currentPos(root, true, 0, (r.left + r.right) / 2);
    }
    return currentPos(root, false, (lineY() + window.innerHeight) / 2);
  };
  const scanFollow = useCallback(() => {
    const root = bodyRef.current;
    if (!scan || !measure || !root) return null;
    const pos = midPos();
    const at = pageAt(scan, juan, measure, pos ? offsetOf(measure, pos.block, pos.frac) : 0);
    if (at) setScanAt({ ...at, following: true });
    return at;
  }, [scan, measure, vertical, juan]); // eslint-disable-line react-hooks/exhaustive-deps
  const following = useRef(true);
  following.current = scanAt.following;
  /** 「正文跳到此页」后短时间内不随正文重算（滚动落点与估页差一点就会翻回上一页） */
  const followLock = useRef(0);
  /** 读者点了「书影」按钮打开：打开后把经文挪到中间一次 */
  const centerOnOpen = useRef(false);
  /** 要挪到屏幕中间的字数范围（这一面对应的经文；不是每面都有叶码的，取这一页开始处） */
  const [centerReq, setCenterReq] = useState<{ span: [number, number]; n: number } | null>(null);
  const requestCenter = (idx: number, face?: Face) => {
    if (!scan || !measure) return;
    const span = faceSpan(scan, juan, measure, idx, scan.faces ? (face ?? 'a') : undefined);
    const off = span ? span[0] : offsetOfPage(scan, juan, measure, idx, face);
    if (off === null) return;
    followLock.current = Date.now() + 1200;
    setCenterReq({ span: span ?? [off, off + 1], n: Date.now() });
  };
  useEffect(() => setScanAt((a) => ({ ...a, following: true })), [tid, juan]);
  useEffect(() => {
    const root = bodyRef.current;
    if (!scanOpen || !root) return;
    const follow = () => (following.current && Date.now() > followLock.current ? scanFollow() : null);
    const at = follow();
    // 读者刚点开书影：把这一面对应的经文挪到屏幕中间（只挪这一次；换卷、读着读着都不去动它）
    if (at && centerOnOpen.current) {
      centerOnOpen.current = false;
      requestCenter(at.idx, at.face);
    }
    const target: HTMLElement | Window = vertical ? root : window;
    let timer = 0;
    const onScroll = () => {
      if (!timer)
        timer = window.setTimeout(() => {
          timer = 0;
          follow();
        }, 150);
    };
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      target.removeEventListener('scroll', onScroll);
      clearTimeout(timer);
    };
  }, [scanOpen, scanFollow, vertical, nodes]);
  // 侧栏吸在工具栏下方：量工具栏的高度（宽屏时也可能折成两行）
  const [tbBottom, setTbBottom] = useState(104);
  useEffect(() => {
    const tb = toolbarRef.current;
    if (!scanOpen || !tb) return;
    const ro = new ResizeObserver(() => setTbBottom(tbLine()));
    ro.observe(tb);
    return () => ro.disconnect();
  }, [scanOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  // 侧栏高度：没滚到吸顶之前，侧栏上面还有经题，按它此刻离窗口顶的距离算，免得底下的翻页按钮落到屏幕外
  const scanBoxRef = useRef<HTMLDivElement>(null);
  const [scanTop, setScanTop] = useState<number | null>(null);
  useEffect(() => {
    if (!scanOpen || !wide) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const el = scanBoxRef.current;
      if (el) setScanTop(Math.round(Math.max(tbBottom, el.getBoundingClientRect().top)));
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => {
      window.removeEventListener('scroll', on);
      window.removeEventListener('resize', on);
      cancelAnimationFrame(raf);
    };
  }, [scanOpen, wide, tbBottom]);
  const scanPick = useCallback((idx: number, face?: Face) => setScanAt({ idx, exact: true, following: false, face }), []);
  const scanJumpable = !!scan && !!measure && offsetOfPage(scan, juan, measure, scanAt.idx) !== null;
  const scanJump = (idx: number, face?: Face) => {
    if (!scan || !measure) return;
    const off = offsetOfPage(scan, juan, measure, idx, face);
    if (off === null) return;
    // 跳过去以后照常随正文翻页
    following.current = true;
    followLock.current = Date.now() + 1200;
    setScanAt({ idx, exact: true, following: true, face });
    goTo(posOf(measure, off + 0.5));
    requestCenter(idx, face);
  };
  // 把 centerReq 那段经文挪到可见正文区中间：放得下的居中，放不下的顶端对齐（留一点边）；
  // 还没挂载到那里的等 goTo 挂载、滚过去以后（restore 清空）再挪
  useLayoutEffect(() => {
    const root = bodyRef.current;
    if (!centerReq || restore || !root || !measure) return;
    const a = pointIn(root, posOf(measure, centerReq.span[0]));
    const b = pointIn(root, posOf(measure, Math.max(centerReq.span[0], centerReq.span[1] - 0.01)), true);
    if (!a || !b) return;
    const r = document.createRange();
    try {
      r.setStart(a.node, a.offset);
      r.setEnd(b.node, b.offset);
    } catch {
      setCenterReq(null);
      return;
    }
    const box = r.getBoundingClientRect();
    if (!box.width && !box.height) return;
    const m = 16;
    if (vertical) {
      const vr = root.getBoundingClientRect();
      const w = vr.width - 2 * m;
      // 竖排自右向左：放不下时让开头（右边）贴着右缘
      const dx = box.width <= w ? (box.left + box.right) / 2 - (vr.left + vr.right) / 2 : box.right - (vr.right - m);
      root.scrollBy({ left: dx });
    } else {
      const top = lineY();
      const h = window.innerHeight - top - 2 * m;
      const dy = box.height <= h ? (box.top + box.bottom) / 2 - (top + window.innerHeight) / 2 : box.top - (top + m);
      window.scrollBy({ top: dy });
    }
    followLock.current = Date.now() + 600;
    setCenterReq(null);
  }, [centerReq, restore, nodes, mounted, vertical]); // eslint-disable-line react-hooks/exhaustive-deps
  /** 打开书影：宽屏侧栏，窄屏上图下文 */
  const openScans = () => (wide ? setScanPref(true) : setScanSplit(true));
  const scanShareUrl = (idx: number, face?: Face) =>
    scan ? `${window.location.origin}/daozang/${tid.toLowerCase()}/${juan}?scan=${encodeURIComponent(scanLabel(scan, idx, face))}` : '';
  // 网址 ?scan=1-16a：打开书影停在这一叶，正文滚到这一叶开始处（每卷、每个叶码只做一次）
  const scanParam = new URLSearchParams(location.search).get('scan');
  const scanParamDone = useRef('');
  useEffect(() => {
    if (!scanParam || !scan || !measure || !rendered || !current) return;
    const key = `${tid}/${juan}/${scanParam}`;
    if (scanParamDone.current === key) return;
    scanParamDone.current = key;
    const at = parseScanLabel(scan, scanParam);
    if (!at) return;
    openScans();
    if (offsetOfPage(scan, juan, measure, at.idx, at.face) !== null) scanJump(at.idx, at.face);
    else setScanAt({ idx: at.idx, exact: true, following: false, face: at.face });
  }, [scanParam, scan, measure, rendered, current, tid, juan]); // eslint-disable-line react-hooks/exhaustive-deps
  // 正文里标出书影这一面对应的文字（CSS Custom Highlight，不改 DOM；不支持的浏览器就不标）
  useEffect(() => {
    const root = bodyRef.current;
    const hl = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const HL = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!hl || !HL) return;
    hl.delete('scan-face');
    if (!scanOpen || !scanMark || !scan?.exact || !measure || !root) return;
    const span = faceSpan(scan, juan, measure, scanAt.idx, scan.faces ? (scanAt.face ?? 'a') : undefined);
    if (!span) return;
    const a = pointIn(root, posOf(measure, span[0]));
    const b = pointIn(root, posOf(measure, Math.max(span[0], span[1] - 0.01)), true);
    if (!a || !b) return;
    const r = document.createRange();
    try {
      r.setStart(a.node, a.offset);
      r.setEnd(b.node, b.offset);
    } catch {
      return;
    }
    hl.set('scan-face', new HL(r));
    return () => {
      hl.delete('scan-face');
    };
  }, [scanOpen, scanMark, scan, measure, juan, scanAt.idx, scanAt.face, nodes, mounted]); // eslint-disable-line react-hooks/exhaustive-deps
  /** 选中正文的那句在书影的哪一面：翻过去并打开书影 */
  const scanAtSelection = () => {
    const root = bodyRef.current;
    const sel = window.getSelection();
    if (!scan || !measure || !root || !sel?.rangeCount) return;
    const range = sel.getRangeAt(0);
    const start = range.startContainer.nodeType === Node.ELEMENT_NODE ? (range.startContainer as Element) : range.startContainer.parentElement;
    const block = start?.closest<HTMLElement>('[data-b]');
    if (!block || !root.contains(block)) return;
    const before = document.createRange();
    before.selectNodeContents(block);
    before.setEnd(range.startContainer, range.startOffset);
    const total = textLen(block);
    const frac = total ? Math.min(1, textLen(before.cloneContents()) / total) : 0;
    const at = pageAt(scan, juan, measure, offsetOf(measure, Number(block.dataset.b), frac) + 0.5);
    if (!at) return;
    setScanAt({ ...at, exact: true, following: false });
    openScans();
    requestCenter(at.idx, at.face);
  };

  const progress = useProgress()[tid];
  const allBookmarks = useBookmarks();
  const bookmarks = useMemo(
    () => allBookmarks.filter((b) => b.tid === tid).sort((a, b) => a.juan - b.juan || a.block - b.block || a.frac - b.frac),
    [allBookmarks, tid]
  );
  const [showMarks, setShowMarks] = useState(false);
  // 手机上工具栏只留一行：字号、简繁、排版、专注、标点、叶码、云篆、勘误收进「Aa」阅读设置面板
  const [showMore, setShowMore] = useState(false);
  const closeMore = useCallback(() => setShowMore(false), []);
  const [marked, setMarked] = useState(false);
  const markHere = () => {
    const root = bodyRef.current;
    if (!root || !vol) return;
    const pos = currentPos(root, vertical, lineY());
    if (!pos) return;
    addBookmark({ tid, juan, title: vol.text.title, volTitle: vol.title, excerpt: excerptAt(root, pos), ...pos });
    setMarked(true);
    setTimeout(() => setMarked(false), 1500);
  };
  const openMark = (b: { tid: string; juan: number } & ReadingPos) => {
    setShowMarks(false);
    if (b.juan === juan) goTo(b);
    else {
      const l = readingLink(b);
      navigate(l.to, { state: l.state });
    }
  };

  // 卷内目录跳转：目标标题可能尚未挂载，先挂载到该处，挂载后再滚动。
  // 横排须让开吸顶工具栏（及窄屏时吸顶在工具栏下方的书影面板），免得标题滚到面板后面
  const [jumpIdx, setJumpIdx] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (jumpIdx === null) return;
    const el = document.getElementById(`h-${jumpIdx}`);
    if (!el) return;
    if (vertical) el.scrollIntoView({ block: 'start', inline: 'end', behavior: 'smooth' });
    else {
      const top = el.getBoundingClientRect().top + window.scrollY - lineY() - 16;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
    setJumpIdx(null);
  }, [jumpIdx, nodes, vertical]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <LoadError message={error} />;
  if (!vol) return <ReaderSkeleton />;

  const t = vol.text;
  const volIdx = vol.volumes.findIndex((v) => v.juan_no === vol.juan_no);
  const prevVol = vol.volumes[volIdx - 1];
  const nextVol = vol.volumes[volIdx + 1];
  const category = [t.bu ?? t.collection, t.lei].filter((x): x is string => !!x).map(zhName).join('·');
  const authors = [...t.authors].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));

  const jumpTo = (idx: number) => {
    const piece = rendered ? rendered.pieces.findIndex((p) => p.block >= idx) : -1;
    if (piece >= 0) setMounted((m) => Math.max(m, piece + 1));
    setJumpIdx(idx);
    setShowToc(false);
  };
  /** 经文字形（只改经文，不改界面语言） */
  const scriptCtrl = (
    <Segmented
      label={tr('经文字形')}
      value={trad}
      onChange={setTrad}
      busy={loading}
      options={[
        { value: false, text: tr('简'), title: tr('经文用简体') },
        { value: true, text: tr('繁'), title: tr('经文用繁体') },
      ]}
    />
  );
  /** 排版；short 时只写「横」「竖」（宽屏工具栏一行要排得下） */
  const layoutCtrl = (short: boolean) => (
    <Segmented
      label={tr('排版')}
      value={vertical}
      onChange={setVertical}
      options={[
        { value: false, text: short ? tr('横') : tr('横排'), title: tr('横排') },
        { value: true, text: short ? tr('竖') : tr('竖排'), title: tr('古籍竖排：从右往左读') },
      ]}
    />
  );
  const fontCtrl = (
    <>
      <ToolBtn onClick={() => setFontSize(Math.max(FONT_MIN, fontSize - 2))} label={tr('缩小字号')} disabled={fontSize <= FONT_MIN}>
        <AArrowDown className="size-4" />
      </ToolBtn>
      <span className="w-8 text-center text-xs text-ink-soft tabular-nums">{fontSize}</span>
      <ToolBtn onClick={() => setFontSize(Math.min(FONT_MAX, fontSize + 2))} label={tr('放大字号')} disabled={fontSize >= FONT_MAX}>
        <AArrowUp className="size-4" />
      </ToolBtn>
    </>
  );
  const viewCtrls = (
    <>
      {allowed.length > 1 ? (
        <ToolBtn
          onClick={() => setPunctPref(nextPunct)}
          active={punct !== 'modern'}
          label={tr('标点样式：{a}（点击切换为{b}）', { a: tr(PUNCT_LABEL[punct]), b: tr(PUNCT_LABEL[nextPunct]) })}
        >
          <CircleDot className="size-4" />
          {tr(PUNCT_LABEL[punct])}
        </ToolBtn>
      ) : (
        <span className="px-1.5 text-xs text-ink-soft sm:px-2" title={tr('原文无标点')}>
          {tr('白文')}
        </span>
      )}
      {hasPages && (
        <ToolBtn onClick={() => setShowPages(!showPages)} active={showPages} label={showPages ? tr('隐藏底本叶码') : tr('显示底本叶码（如 1-16b：卷一第 16 叶 b 面）')}>
          <FileDigit className="size-4" />
          {tr('叶码')}
        </ToolBtn>
      )}
      {yz && (
        <ToolBtn onClick={() => setYzPref(!yzPref)} active={yzPref} label={yzPref ? tr('隐藏云篆') : tr('云篆对照：在每个字旁显示原书的云篆')}>
          <Cloud className="size-4" />
          {tr('云篆')}
        </ToolBtn>
      )}
    </>
  );
  const tailCtrls = (
    <>
      {onFocusChange && (
        <ToolBtn
          onClick={() => {
            setShowMore(false);
            onFocusChange(!focus);
          }}
          active={focus} label={focus ? tr('退出专注阅读（Esc）') : tr('专注阅读：收起页眉与目录')}>
          {focus ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          <span>{focus ? tr('退出专注') : tr('专注')}</span>
        </ToolBtn>
      )}
      <ToolBtn
        onClick={() => {
          const captured = bodyRef.current ? captureSelectionIn(bodyRef.current) : null;
          setSelPopup(null);
          setShowMore(false);
          setErrataTarget({
            scope: 'volume',
            textId: t.id,
            textTitle: t.title,
            juan: vol.juan_no,
            juanTitle: vol.title,
            script: trad ? 'trad' : 'simp',
            quote: captured?.quote,
            context: captured?.context,
          });
        }}
        label={tr('勘误本卷（选中正文文字可自动带入）')}
      >
        <Flag className="size-4" />
        <span>{tr('勘误')}</span>
      </ToolBtn>
    </>
  );
  const more = allShown ? null : (
    <div ref={moreRef} className="dz-more" aria-hidden>
      ……
    </div>
  );

  return (
    <article className="overflow-clip rounded-md border border-line bg-paper shadow-sm">
      {/* 标题：部类与编号 / 经名 / 卷名·作者·经目信息 */}
      <header className="border-b border-line bg-paper-2/50 px-5 pt-5 pb-3 text-center">
        <div className="mb-1 text-xs tracking-widest text-gold">
          {[category, t.dynasty && zhName(t.dynasty), t.dz_no != null ? `DZ ${t.dz_no}` : t.id].filter(Boolean).join(' · ')}
        </div>
        {/* 卷端题：一对鱼尾夹住经名，像书口 */}
        <div className="flex items-center justify-center gap-3">
          <Fishtail size={14} dir="right" color="cinnabar" className="hidden sm:block" />
          <h1 className="font-kai text-2xl tracking-title sm:text-3xl">{t.title}</h1>
          <Fishtail size={14} dir="left" color="cinnabar" className="hidden sm:block" />
        </div>
        <div className="mt-1 flex flex-wrap items-baseline justify-center gap-x-3 gap-y-0.5 text-sm text-ink-soft">
          <span className="text-ink">{vol.title}</span>
          {authors.length > 0 && (
            <span className="text-xs">{authors.map((a) => `${a.dynasty ? `${a.dynasty}·` : ''}${a.name} ${a.role}`).join('　')}</span>
          )}
          <Link data-print-hide to={`/daozang/${t.id.toLowerCase()}/info`} className="text-xs underline underline-offset-2 hover:text-cinnabar" title={tr('卷目、字数、出处与引用格式')}>
            {tr('经目信息')}
          </Link>
          <AudioHint tid={t.id} juan={vol.juan_no} />
        </div>
        {progress && progress.juan !== vol.juan_no && !terms.length && (
          <button data-print-hide onClick={() => openMark(progress)} className="btn btn-sm mt-2">
            <Bookmark className="size-3" />
            {tr('上次读到{vol}（{where}），继续阅读', { vol: progress.volTitle, where: whereIn(progress) })}
          </button>
        )}
      </header>

      {/* 工具栏 */}
      <div
        ref={toolbarRef}
        data-reader-toolbar
        className="sticky top-14 z-10 flex flex-wrap items-center gap-0.5 border-b border-line bg-paper-2/95 px-2 py-1.5 backdrop-blur sm:gap-1 sm:px-3"
      >
        {vol.volumes.length > 1 && (
          <div className="flex items-center sm:relative">
            <ToolBtn onClick={() => prevVol && onNavigate(prevVol.juan_no)} label={prevVol ? tr('上一卷：{title}（←）', { title: prevVol.title }) : tr('已是首卷')} disabled={!prevVol}>
              <ChevronLeft className="size-4" />
            </ToolBtn>
            <ToolBtn
              onClick={() => {
                setShowVols(!showVols);
                setShowToc(false);
                setShowMarks(false);
                setShowMore(false);
              }}
              active={showVols}
              label={tr('选卷')}
            >
              <span className="max-w-[6em] truncate font-kai">{vol.title}</span>
              <span className="text-xs tabular-nums opacity-75">
                {volIdx + 1}/{vol.volumes.length}
              </span>
              <ChevronDown className="hidden size-3.5 sm:block" />
            </ToolBtn>
            <ToolBtn onClick={() => nextVol && onNavigate(nextVol.juan_no)} label={nextVol ? tr('下一卷：{title}（→）', { title: nextVol.title }) : tr('已是末卷')} disabled={!nextVol}>
              <ChevronRight className="size-4" />
            </ToolBtn>
            {showVols && (
              <div className="absolute top-full right-2 left-2 z-20 mt-1 rounded-md border border-line bg-paper p-2 shadow-lg sm:right-auto sm:left-0 sm:w-80">
                <form
                  className="mb-2 flex items-center gap-2 text-sm"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const n = Number(juanInput);
                    const to = vol.volumes[n - 1];
                    if (to) onNavigate(to.juan_no);
                  }}
                >
                  <label htmlFor="juan-jump" className="text-ink-soft">
                    {tr('跳到第')}
                  </label>
                  <input
                    id="juan-jump"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={vol.volumes.length}
                    value={juanInput}
                    onChange={(e) => setJuanInput(e.target.value)}
                    className="field w-16 px-2 py-0.5 text-center tabular-nums"
                    autoFocus
                  />
                  <span className="text-ink-soft">{tr('卷（共 {n} 卷）', { n: vol.volumes.length })}</span>
                </form>
                <ul className="thin-scroll grid max-h-72 grid-cols-[repeat(auto-fill,minmax(4.25rem,1fr))] gap-1 overflow-y-auto">
                  {vol.volumes.map((v) => {
                    const cur = v.juan_no === vol.juan_no;
                    return (
                      <li key={v.juan_no}>
                        <button
                          onClick={() => onNavigate(v.juan_no)}
                          title={v.title}
                          aria-current={cur ? 'page' : undefined}
                          className={`block w-full truncate rounded border px-1 py-1 text-center text-xs transition-colors ${
                            cur ? 'border-cinnabar bg-cinnabar text-paper' : 'border-line hover:border-cinnabar hover:text-cinnabar'
                          }`}
                        >
                          {v.title}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <span className="mx-1 hidden h-5 w-px bg-line sm:block" />
          </div>
        )}
        <div className="hidden sm:contents">
          {scriptCtrl}
          {layoutCtrl(true)}
          {viewCtrls}
        </div>
        {headings.length > 1 && (
          // 窄屏时菜单相对整条工具栏定位、与之同宽，不会伸出屏幕右边
          <div className="sm:relative">
            <ToolBtn onClick={() => { setShowToc(!showToc); setShowVols(false); setShowMarks(false); setShowMore(false); }} active={showToc} label={tr('卷内目录')}>
              <ListTree className="size-4" />
              <span className="hidden sm:inline">{tr('目录')}</span>
            </ToolBtn>
            {showToc && (
              <ul className="thin-scroll absolute top-full right-2 left-2 z-20 mt-1 max-h-72 overflow-y-auto rounded-md border border-line bg-paper p-1 shadow-lg sm:right-auto sm:left-0 sm:w-56">
                {headings.map((h) => (
                  <li key={h.idx}>
                    <button
                      onClick={() => jumpTo(h.idx)}
                      className={`block w-full rounded px-2 py-1 text-left text-sm hover:bg-paper-2 hover:text-cinnabar ${h.level === 2 ? 'pl-6 text-ink-soft' : ''}`}
                    >
                      {h.text}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="sm:relative">
          <ToolBtn onClick={() => { setShowMarks(!showMarks); setShowVols(false); setShowToc(false); setShowMore(false); }} active={showMarks} label={tr('书签')}>
            <Bookmark className="size-4" />
            <span className="hidden sm:inline">{tr('书签')}</span>{bookmarks.length > 0 && <span className="text-xs tabular-nums">{bookmarks.length}</span>}
          </ToolBtn>
          {showMarks && (
            <div className="absolute top-full right-2 left-2 z-20 mt-1 rounded-md border border-line bg-paper p-1 shadow-lg sm:right-0 sm:left-auto sm:w-72">
              <button
                onClick={markHere}
                className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-sm text-cinnabar hover:bg-paper-2"
              >
                <BookmarkPlus className="size-4" />
                {marked ? tr('已加书签') : tr('在当前位置加书签')}
              </button>
              {bookmarks.length > 0 ? (
                <ul className="thin-scroll max-h-64 overflow-y-auto border-t border-line pt-1">
                  {bookmarks.map((b) => (
                    <li key={b.id} className="flex items-start gap-1">
                      <button
                        onClick={() => openMark(b)}
                        className="min-w-0 flex-1 rounded px-2 py-1 text-left hover:bg-paper-2 hover:text-cinnabar"
                      >
                        <span className="block text-xs text-ink-soft">{b.volTitle}</span>
                        <span className="block truncate font-text text-sm">{b.excerpt || tr('（卷首）')}</span>
                      </button>
                      <button
                        onClick={() => removeBookmark(b.id)}
                        className="mt-1 rounded p-1 text-ink-soft opacity-60 hover:text-cinnabar hover:opacity-100"
                        aria-label={tr('删除书签')}
                        title={tr('删除书签')}
                      >
                        <X className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border-t border-line px-2 py-2 text-xs text-ink-soft">{tr('本经还没有书签。')}</p>
              )}
            </div>
          )}
        </div>
        {scan && (
          <ToolBtn
            onClick={() => {
              centerOnOpen.current = !scanOpen;
              if (wide) setScanPref(!scanPref);
              else setScanSplit(!scanSplit);
            }}
            active={!!scanOpen}
            label={scanOpen ? tr('收起书影') : tr('书影：对照{ed}', { ed: scan.edition_name })}
          >
            <BookImage className="size-4" />
            <span className="hidden sm:inline">{tr('书影')}</span>
          </ToolBtn>
        )}
        <div className="hidden sm:contents">
          {tailCtrls}
          {/* 字号三件放在一组，不会只剩一个按钮掉到下一行 */}
          <div className="flex items-center">
            <span className="mx-1 h-5 w-px bg-line" />
            {fontCtrl}
          </div>
        </div>
        {/* 手机：字号、简繁、排版等收进「Aa」阅读设置，从底部升起；工具栏只占一行 */}
        <div className="ml-auto sm:hidden">
          <ToolBtn
            onClick={() => {
              setShowMore(!showMore);
              setShowVols(false);
              setShowToc(false);
              setShowMarks(false);
            }}
            active={showMore}
            label={tr('阅读设置：字号、简繁、排版、专注等')}
          >
            <span className="font-kai text-base leading-none">Aa</span>
          </ToolBtn>
          {showMore && (
            <BottomSheet title={tr('阅读设置')} onClose={closeMore}>
              <SheetRow label={tr('字号')}>{fontCtrl}</SheetRow>
              <SheetRow label={tr('经文')}>{scriptCtrl}</SheetRow>
              <SheetRow label={tr('排版')}>{layoutCtrl(false)}</SheetRow>
              <SheetRow label={tr('其他')}>
                {viewCtrls}
                {tailCtrls}
              </SheetRow>
            </BottomSheet>
          )}
        </div>

        {hitCount > 0 && (
          <div className="ml-auto flex items-center gap-1 text-xs text-ink-soft">
            <span className="tabular-nums">
              {tr('命中 {a} / {b}', { a: hit + 1, b: hitCount })}
            </span>
            <ToolBtn onClick={() => setHit((hit - 1 + hitCount) % hitCount)} label={tr('上一处')}>
              <ChevronUp className="size-4" />
            </ToolBtn>
            <ToolBtn onClick={() => setHit((hit + 1) % hitCount)} label={tr('下一处')}>
              <ChevronDown className="size-4" />
            </ToolBtn>
          </div>
        )}
      </div>

      {vertical && (
        <p className="hidden px-5 pt-4 text-sm print:block">{tr('竖排版面按屏幕宽度横向滚动，打印只能印出一屏。整卷打印请先在工具条切换为横排。')}</p>
      )}
      {/* 手机：上图下文，书影吸在工具栏下面，随正文翻页 */}
      {scanOpen && !wide && scan && scanRange && (
        <div ref={splitRef} data-print-hide className="sticky z-[5] bg-paper px-2 pt-2 pb-1" style={{ top: tbBottom, height: '42vh', minHeight: 240 }}>
          <Suspense fallback={<div className="size-full animate-pulse bg-paper-2" />}>
            <ScanPanel
              compact
              m={scan}
              range={scanRange}
              idx={scanAt.idx}
              approx={scanAt.following && !scanAt.exact}
              following={scanAt.following}
              face={scanAt.face}
              onPick={scanPick}
              onFollow={() => {
                following.current = true;
                scanFollow();
              }}
              onJump={scanJumpable ? scanJump : undefined}
              onClose={() => setScanSplit(false)}
              shareUrl={scanShareUrl}
              mark={scanMark}
              onMark={scan.exact ? setScanMark : undefined}
            />
          </Suspense>
        </div>
      )}
      {/* 正文；宽屏开着书影时右边是书影侧栏 */}
      <div className={scanOpen && wide ? 'flex items-start' : undefined}>
        <div className={scanOpen && wide ? 'min-w-[22rem] flex-1' : undefined}>
          {vertical ? (
            <div className="p-4 sm:p-6">
              {/* 四周双边版框：左为书口（版心），右为朱丝栏正文 */}
              <div className="guji">
                <div className="guji-inner flex h-[68vh]">
                  <Banxin title={t.title} volume={vol.title} />
                  <div
                    ref={bodyRef}
                    lang={trad ? 'zh-Hant' : 'zh-Hans'}
                    className="dz-doc guji-text vertical-text thin-scroll min-w-0 flex-1 overflow-x-auto px-1 py-[0.6em]"
                    style={{ fontSize, '--col': `${colPx}px`, '--adv': advance } as CSSProperties}
                  >
                    {nodes}
                    {more}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div
              ref={bodyRef}
              lang={trad ? 'zh-Hant' : 'zh-Hans'}
              className={`dz-doc dz-horizontal mx-auto max-w-3xl px-5 py-8 sm:px-10 ${yzOn ? 'leading-[3.6]' : 'leading-[2]'}`}
              style={{ fontSize }}
            >
              {nodes}
              {more}
              {/* 卷尾题：整卷都显示出来以后才有 */}
              {allShown && (
                <p className="mt-10 text-center font-kai text-base tracking-display text-ink-soft">
                  {t.title}
                  {vol.volumes.length > 1 && `　${vol.title}`}　{trad ? '終' : '终'}
                </p>
              )}
            </div>
          )}
        </div>
        {scanOpen && wide && scan && scanRange && (
          <div
            ref={scanBoxRef}
            className="sticky min-w-[260px] shrink py-4 pr-4 pl-3"
            style={{ top: tbBottom, width: scanW, height: `calc(100vh - ${scanTop ?? tbBottom}px)`, minHeight: 320, maxHeight: vertical ? 'calc(68vh + 3rem)' : undefined }}
          >
            {/* 左沿拖动改宽度，双击复原 */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={tr('拖动调整书影宽度')}
              title={tr('拖动调整书影宽度，双击复原')}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                scanDrag.current = { x: e.clientX, w: scanW };
              }}
              onPointerMove={(e) => {
                const d = scanDrag.current;
                if (d) setScanW(clampScanW(d.w - (e.clientX - d.x)));
              }}
              onPointerUp={() => (scanDrag.current = null)}
              onPointerCancel={() => (scanDrag.current = null)}
              onDoubleClick={() => setScanW(defaultScanW())}
              className="group absolute top-4 bottom-4 left-0 z-10 flex w-3 cursor-col-resize touch-none items-center justify-center"
            >
              <span className="h-12 w-1 rounded-full bg-line transition-colors group-hover:bg-cinnabar" />
            </div>
            <Suspense fallback={<div className="size-full animate-pulse bg-paper-2" />}>
              <ScanPanel
                m={scan}
                range={scanRange}
                idx={scanAt.idx}
                approx={scanAt.following && !scanAt.exact}
                following={scanAt.following}
                face={scanAt.face}
                onPick={scanPick}
                onFollow={() => {
                  following.current = true;
                  scanFollow();
                }}
                onJump={scanJumpable ? scanJump : undefined}
                onClose={() => setScanPref(false)}
                shareUrl={scanShareUrl}
                mark={scanMark}
                onMark={scan.exact ? setScanMark : undefined}
              />
            </Suspense>
          </div>
        )}
      </div>

      {/* 卷次翻页；首卷往前、末卷往后接上一部 / 下一部经（DZ 顺序） */}
      <VolumeNav vol={vol} volIdx={volIdx} prevVol={prevVol} nextVol={nextVol} onNavigate={onNavigate} />

      {selPopup && !errataTarget && (
        <div
          data-print-hide
          style={{ left: selPopup.x, top: selPopup.y }}
          className={`fixed z-40 flex -translate-x-1/2 gap-1.5 ${selPopup.below ? '' : '-translate-y-full'}`}
        >
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const { quote, context } = selPopup;
              setSelPopup(null);
              window.getSelection()?.removeAllRanges();
              setErrataTarget({
                scope: 'volume',
                textId: t.id,
                textTitle: t.title,
                juan: vol.juan_no,
                juanTitle: vol.title,
                script: trad ? 'trad' : 'simp',
                quote,
                context,
              });
            }}
            className="inline-flex items-center gap-1 rounded-full border border-cinnabar/60 bg-paper px-3 py-1 text-xs font-medium text-cinnabar shadow-md transition-colors hover:bg-cinnabar hover:text-paper"
          >
            <Flag className="size-3.5" />
            {tr('勘误此句')}
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={async () => {
              // 链接带上这句作检索词：打开后跳到这句并高亮（与检索结果的链接同一种）
              const q = quoteForLink(selPopup.quote);
              const url = `${window.location.origin}/daozang/${t.id.toLowerCase()}/${vol.juan_no}${q ? `?q=${encodeURIComponent(q)}` : ''}`;
              try {
                await navigator.clipboard.writeText(url);
                setLinkCopied(true);
                setTimeout(() => {
                  setLinkCopied(false);
                  setSelPopup(null);
                }, 1200);
              } catch {
                window.prompt(tr('复制这个链接：'), url);
              }
            }}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-paper px-3 py-1 text-xs font-medium text-ink-soft shadow-md transition-colors hover:border-cinnabar hover:bg-cinnabar hover:text-paper"
          >
            {linkCopied ? <Check className="size-3.5" /> : <Link2 className="size-3.5" />}
            {linkCopied ? tr('已复制') : tr('复制链接')}
          </button>
          {scan && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                scanAtSelection();
                setSelPopup(null);
                window.getSelection()?.removeAllRanges();
              }}
              title={tr('书影翻到这句所在的那一面')}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-paper px-3 py-1 text-xs font-medium text-ink-soft shadow-md transition-colors hover:border-cinnabar hover:bg-cinnabar hover:text-paper"
            >
              <BookImage className="size-3.5" />
              {tr('看书影')}
            </button>
          )}
        </div>
      )}

      {/* 第一次点开才载入；载入后一直挂着（关上时组件自己不显示），勘误表单里写了一半的内容不丢 */}
      <Suspense fallback={null}>
        {(hzEver.current ||= !!hzOpen) && <HuiziModal item={hzOpen} onClose={closeHz} context />}
        {(errataEver.current ||= !!errataTarget) && <ErrataModal target={errataTarget} onClose={closeErrata} />}
      </Suspense>

      {/* 出处与许可（署名类许可要求注明来源、许可与所做修改） */}
      <SourceFooter source={t.source} />
    </article>
  );
}
