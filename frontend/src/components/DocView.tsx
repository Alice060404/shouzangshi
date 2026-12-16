/**
 * 正文 AST 渲染（数据规范 §5 的全部标记）。
 *
 * - 检索词高亮：繁体显示时，在结构一一对应的简体 AST 上匹配（检索词是简体），再按相同位置标到繁体文字上；
 *   两边文字长度不一致时退回直接在显示文字上匹配。跨越标记边界的命中不高亮。
 * - 标点显示：新式标点 / 句读（朱圈朱点）/ 白文，作用于所有文字节点。
 * - 云篆对照（lib/yunzhuan.ts）：有对照数据的经，逐字在旁边（ruby）注出原书那一处的云篆。
 */
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type Key, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { assetUrl } from '../lib/assets';
import { findRanges } from '../lib/variants';
import { Glyph, IdsChar } from './Glyph';
import type { HuiziMarks } from '../lib/huizi-marks';
import type { Block, Huizi, Inline } from '../lib/types';
import { CJK_RE, glyphStyle, type YunzhuanManifest } from '../lib/yunzhuan';
import { t } from '../i18n';

export type Punct = 'modern' | 'judou' | 'plain';

const DROP_RE = /[「」『』“”‘’（）《》〈〉…—·]/g;
const ALL_PUNCT_RE = /[，、；：。？！「」『』“”‘’（）《》〈〉…—·]/g;
const JU = '。？！'; // 句：句末，朱圈
const DOU = '，、；：'; // 读：句中停顿，朱点

export function renderPunct(s: string, mode: Punct): ReactNode {
  if (mode === 'modern') return s;
  if (mode === 'plain') return s.replace(ALL_PUNCT_RE, '');
  const out: ReactNode[] = [];
  let buf = '';
  for (const ch of s.replace(DROP_RE, '')) {
    const ju = JU.includes(ch);
    if (ju || DOU.includes(ch)) {
      if (buf) out.push(buf);
      buf = '';
      out.push(<span key={out.length} className={`judou ${ju ? 'ju' : 'dou'}`} aria-hidden />);
    } else buf += ch;
  }
  if (buf) out.push(buf);
  return <>{out}</>;
}


/** 纯文字（用于校勘记的悬停提示等） */
function flatText(list: Inline[]): string {
  return list
    .map((n) => (typeof n === 'string' ? n : n.k === 'ids' ? n.v : 'c' in n ? flatText(n.c) : n.k === '缺' ? '（缺）' : ''))
    .join('');
}

/**
 * 校勘记：正文中显示一个小「校」字。桌面悬停可见提示；点按（触屏）或键盘回车打开小浮窗，点别处、滚动或按 Esc 关闭。
 * 浮窗挂到 body 上、按「校」字的位置固定定位：竖排正文在横向滚动的容器里，放在容器内会被裁掉。
 * 横排时在「校」字下方居中，竖排时在其左侧；靠近屏幕边缘时挪回屏幕内。
 */
function Jiao({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const supRef = useRef<HTMLElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const sup = supRef.current;
    const pop = popRef.current;
    if (!open || !sup || !pop) return;
    const s = sup.getBoundingClientRect();
    const p = pop.getBoundingClientRect();
    const vertical = !!sup.closest('.vertical-text');
    let left = vertical ? s.left - 6 - p.width : s.left + s.width / 2 - p.width / 2;
    let top = vertical ? s.top - 4 : s.bottom + 4;
    if (vertical && left < 8) left = s.right + 6; // 左侧放不下就放右侧
    left = Math.min(Math.max(8, left), innerWidth - 8 - p.width);
    top = Math.min(Math.max(8, top), innerHeight - 8 - p.height);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    pop.style.visibility = 'visible';
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      const t = e.target as Node;
      if (!supRef.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScroll = () => setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    document.addEventListener('scroll', onScroll, true); // 页面或竖排容器滚动后位置已变，关闭
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);
  return (
    <>
      <sup
        ref={supRef}
        className="dz-jiao"
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-label={t('校勘：{text}', { text })}
        title={open ? undefined : t('校勘：{text}', { text })}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(!open);
          }
        }}
      >
        {t('校')}
      </sup>
      {open &&
        createPortal(
          <span ref={popRef} className="dz-jiao-pop" role="tooltip">
            <span className="dz-jiao-pop-label">{t('校勘')}</span>
            {text}
          </span>,
          document.body
        )}
    </>
  );
}

function Figure({ src, block, children }: { src: string; block: number; children: ReactNode }) {
  const [failed, setFailed] = useState(false);
  return (
    <figure className="dz-figure" data-b={block}>
      {failed ? (
        <div className="dz-figure-missing">{t('图片暂缺：{src}', { src })}</div>
      ) : (
        <img src={assetUrl(src)} alt="" loading="lazy" onError={() => setFailed(true)} />
      )}
      {children && <figcaption>{children}</figcaption>}
    </figure>
  );
}

interface Ctx {
  /** 检索词；按异体归一比较（𤣥 也能被「玄」命中，见 lib/variants.ts） */
  terms: string[];
  punct: Punct;
  counter: { n: number };
  /** 竖排排双行小注时的排版状态；横排、或尚未量出列高时为空 */
  lay?: Layout;
  /** 标讳字；不给就不标 */
  hz?: HzState;
  /** 显示底本叶码（默认不显示） */
  pages?: boolean;
  /** 云篆对照：清单、清单里的汉字（逐字）、已走过的汉字数 */
  yz?: { m: YunzhuanManifest; chars: string[]; n: number };
}

/** 阅读页标讳字：讳字收了的字（常用字除外）在经文里标出，点开看释义 */
export interface HuiziMarking {
  marks: HuiziMarks;
  /** 网址 ?hz= 指定的讳字：阅读页跳到它第一次出现的地方 */
  focus?: string;
  open: (h: Huizi) => void;
}
interface HzState extends HuiziMarking {
  /** 已渲染的 focus 讳字个数 */
  focusN: number;
  /** focus 讳字第一次出现在第几片；没有为 -1 */
  piece: number;
}

function hzMark(h: Huizi, ctx: Ctx, key: Key, child: ReactNode): ReactNode {
  const hz = ctx.hz!;
  if (h.id === hz.focus) hz.focusN++;
  return (
    <span
      key={key}
      role="button"
      tabIndex={0}
      className="dz-hz"
      data-hz={h.id}
      title={t('与「讳字」所收「{name}」同字，点看释义', { name: h.name })}
      onClick={() => hz.open(h)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          hz.open(h);
        }
      }}
    >
      {child}
    </span>
  );
}

/** 文字加标点样式，其中讳字收了的字标出来 */
function punctHz(s: string, ctx: Ctx): ReactNode {
  const re = ctx.hz?.marks.charRe;
  if (!re || !re.test(s)) return renderPunct(s, ctx.punct);
  return (
    <>
      {s.split(re).map((part, i) => {
        const h = i % 2 ? ctx.hz!.marks.byMark.get(part) : undefined;
        return h ? hzMark(h, ctx, i, part) : <Fragment key={i}>{renderPunct(part, ctx.punct)}</Fragment>;
      })}
    </>
  );
}

/**
 * 一段文字：有云篆对照时，逐字核对清单（按简体比），对得上的字注出云篆，其余照常（标点样式、讳字）。
 * 汉字按渲染顺序数，与 lib/yunzhuan.ts 的 docChars 一致。
 */
function textRun(display: string, simp: string | undefined, ctx: Ctx): ReactNode {
  const yz = ctx.yz;
  if (!yz) return punctHz(display, ctx);
  const ds = [...display];
  const ss = simp !== undefined ? [...simp] : undefined;
  // 简繁逐字对得上就逐字核对；对不上（如简体「𢙓」占两个编码单元、繁体「懀」占一个，上层没传简体）只按次序数，
  // 整卷已按简体核对过（lib/yunzhuan.ts 的 yunzhuanFor）
  const aligned = !!ss && ss.length === ds.length;
  const base = aligned ? ss : ds;
  const out: ReactNode[] = [];
  let buf = '';
  const flush = (key: number) => {
    if (buf) out.push(<Fragment key={`t${key}`}>{punctHz(buf, ctx)}</Fragment>);
    buf = '';
  };
  ds.forEach((ch, i) => {
    if (!CJK_RE.test(base[i])) {
      buf += ch;
      return;
    }
    const idx = yz.n++;
    const code = !aligned || yz.chars[idx] === base[i] ? (yz.m.g[idx] ?? 0) : 0;
    if (!code) {
      buf += ch;
      return;
    }
    flush(i);
    out.push(
      <ruby key={i} className="dz-yz">
        {punctHz(ch, ctx)}
        <rt aria-hidden>
          <span className="dz-yz-g" style={glyphStyle(yz.m, code) as CSSProperties} />
        </rt>
      </ruby>
    );
  });
  flush(ds.length);
  return <>{out}</>;
}

/* ---------- 竖排双行小注（割注） ----------
 * 夹注、疏在竖排中排成两行小字，占正文一个字的宽度：先读右行，再读左行。CSS 不能把一个元素拆到两列里，所以按列高推算：
 * 逐字累计当前列已占的长度，到小注处算出本列还剩多少，把小注切成若干段，每段是一个两行的小方块——
 * 第一段正好填满本列剩余部分，其后每段占满一整列。各段内部自右行到左行排，与刻本一致。
 * 长度单位为正文的 em（一个正文字高）。推算与浏览器实际断行偶有一两字出入时，该段整体移到下一列，留下少许空白，不会错序。
 */
interface Layout {
  /** 一列可容纳的长度（正文 em） */
  col: number;
  /** 当前段落每列可用长度（扣除低格） */
  cap: number;
  /** 当前段落的字号倍数（一个字占的长度） */
  s: number;
  /** 当前列已占长度 */
  pos: number;
  /** 上一个字的长度（避头尾：句读号不能出现在列首，浏览器会把前一字一起挪到下一列） */
  prev: number;
  /** 扩展 A 区、第 2–3 平面的生僻字由备用字体显示，每字长度与正文字体不同（相对正文一字的倍数，阅读页实测） */
  rareA: number;
  rareB: number;
}

/** 竖排排版参数（阅读页实测）：一列可排的正文字数；生僻字每字相对正文一字的长度 */
export interface VerticalMetrics {
  col: number;
  rareA: number;
  rareB: number;
}

const PUNCT_CHARS = new Set('，、；：。？！「」『』“”‘’（）《》〈〉…—·');
/** 不能出现在列首的标点 */
const NO_START = new Set('，、；：。？！」』”’）》〉…');

/** 一个字在当前标点样式下占几个字位：新式标点占一格；句读圈点与白文不占 */
const charCells = (ch: string, punct: Punct) => (PUNCT_CHARS.has(ch) ? (punct === 'modern' ? 1 : 0) : 1);

/** 段落开始：新起一列；s 为字号倍数，indent 为低格（段落字号的 em） */
function startBlock(lay: Layout, s: number, indent: number) {
  lay.s = s;
  lay.cap = lay.col - indent * s;
  lay.pos = 0;
  lay.prev = 0;
}

/** 正文文字推进排版位置（逐字，含避头尾） */
function advanceText(lay: Layout, text: string, punct: Punct) {
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const w = charCells(ch, punct) * lay.s * (cp >= 0x20000 ? lay.rareB : cp >= 0x3400 && cp <= 0x4dbf ? lay.rareA : 1);
    if (!w) continue;
    if (lay.pos + w > lay.cap + 1e-6) lay.pos = NO_START.has(ch) && lay.prev ? lay.prev + w : w;
    else lay.pos += w;
    lay.prev = w;
  }
}

/** 一个不可拆的行内元素推进排版位置 */
function advanceBox(lay: Layout, w: number) {
  if (lay.pos + w > lay.cap + 1e-6) lay.pos = w;
  else lay.pos += w;
  lay.prev = w;
}

/** 小注里「占字位」的字数：文字按 charCells，缺字等元素按其显示宽度 */
function noteUnits(n: Inline, punct: Punct): number {
  if (typeof n === 'string') return [...n].reduce((a, ch) => a + charCells(ch, punct), 0);
  if (n.k === '页' || n.k === '校') return 0; // 小字页码、校勘标记很小，不计
  if ('c' in n) return n.c.reduce((a, x) => a + noteUnits(x, punct), 0);
  return n.k === '缺' ? 3 : 1;
}

/**
 * 截取小注内容中第 [from, to) 个字位（与 noteUnits 计数一致）；不占字位的标点跟随前一字。
 * 简体对照（slist）按同样的位置截取，长度不一致时不提供（高亮退回在显示文字上匹配）。
 */
function sliceUnits(list: Inline[], slist: Inline[] | undefined, from: number, to: number, punct: Punct): [Inline[], Inline[] | undefined] {
  const out: Inline[] = [];
  const sout: Inline[] = [];
  let simpOk = !!slist;
  let idx = 0;
  list.forEach((n, i) => {
    const s = slist?.[i];
    if (typeof n === 'string') {
      let a = -1;
      let b = n.length;
      let off = 0;
      for (const ch of n) {
        const w = charCells(ch, punct);
        // 占位的字按自身序号归属；不占位的标点归属前一字（序号 idx - 1）
        const own = w ? idx : idx - 1;
        if (own >= from && own < to) {
          if (a < 0) a = off;
        } else if (a >= 0) {
          b = off;
          break;
        }
        idx += w;
        off += ch.length;
      }
      if (a >= 0) {
        out.push(n.slice(a, b));
        if (typeof s === 'string' && s.length === n.length) sout.push(s.slice(a, b));
        else simpOk = false;
      }
    } else {
      const w = noteUnits(n, punct);
      if (idx >= from && idx < to) {
        out.push(n);
        if (s !== undefined) sout.push(s);
        else simpOk = false;
      }
      idx += w;
    }
  });
  return [out, simpOk ? sout : undefined];
}

/** 竖排双行小注：切段后各自渲染；返回 null 表示不切（无排版信息） */
function renderWarichu(n: { k: '注' | '疏' | '校'; c: Inline[] }, sc: Inline[] | undefined, ctx: Ctx, key: string): ReactNode {
  const lay = ctx.lay!;
  const total = n.c.reduce((a, x) => a + noteUnits(x, ctx.punct), 0);
  const inner: Ctx = { ...ctx, lay: undefined };
  const cls = n.k === '注' ? 'dz-note dz-wari' : 'dz-shu dz-wari';
  const half = 0.5 * lay.s; // 小注一字的长度
  const segs: ReactNode[] = [];
  let done = 0;
  let guard = 0;
  while (done < total && guard++ < 10000) {
    const per = Math.floor((lay.cap - lay.pos) / half + 1e-6); // 本列每行还能排几个小字
    if (per < 1) {
      lay.pos = 0;
      continue;
    }
    const take = Math.min(total - done, per * 2);
    const [seg, sseg] = sliceUnits(n.c, sc, done, done + take, ctx.punct);
    const lines = Math.ceil(take / 2);
    segs.push(
      // data-cont：本段之后还有下一段（小注延续到下一列）
      <span key={segs.length} className={cls} data-cont={done + take < total ? '' : undefined} style={{ '--n': lines } as CSSProperties}>
        {renderInline(seg, sseg, inner)}
      </span>
    );
    done += take;
    lay.pos += lines * half;
    lay.prev = half;
    if (done < total) lay.pos = 0; // 本列已满，余下的从下一列起
  }
  if (!total) segs.push(<span key={0} className={cls} style={{ '--n': 0 } as CSSProperties} />);
  return <Fragment key={key}>{segs}</Fragment>;
}

function renderText(display: string, simp: string | undefined, ctx: Ctx, key: string): ReactNode {
  if (!ctx.terms.length) return <Fragment key={key}>{textRun(display, simp, ctx)}</Fragment>;
  const sameLen = simp !== undefined && simp.length === display.length;
  const ranges = findRanges(sameLen ? simp : display, ctx.terms);
  if (!ranges.length) return <Fragment key={key}>{textRun(display, simp, ctx)}</Fragment>;
  const sim = (a: number, b?: number) => (sameLen ? simp.slice(a, b) : undefined);
  const parts: ReactNode[] = [];
  let pos = 0;
  for (const [s, e] of ranges) {
    if (s > pos) parts.push(<Fragment key={`t${pos}`}>{textRun(display.slice(pos, s), sim(pos, s), ctx)}</Fragment>);
    parts.push(
      <mark key={`m${s}`} data-hit={ctx.counter.n++}>
        {textRun(display.slice(s, e), sim(s, e), ctx)}
      </mark>
    );
    pos = e;
  }
  if (pos < display.length) parts.push(<Fragment key={`t${pos}`}>{textRun(display.slice(pos), sim(pos), ctx)}</Fragment>);
  return <Fragment key={key}>{parts}</Fragment>;
}

function renderInline(list: Inline[], slist: Inline[] | undefined, ctx: Ctx): ReactNode[] {
  return list.map((n, i) => {
    const s = slist?.[i];
    const key = String(i);
    if (typeof n === 'string') return renderText(n, typeof s === 'string' ? s : undefined, ctx, key);
    const sc = s && typeof s !== 'string' && 'c' in s ? s.c : undefined;
    const lay = ctx.lay;
    if (lay && (n.k === '注' || n.k === '疏')) return renderWarichu(n, sc, ctx, key);
    if (n.k === '页' && !ctx.pages) return null;
    if (lay)
      advanceBox(
        lay,
        (n.k === '缺' ? 3 : n.k === '页' ? 0.5 * n.v.length : n.k === '校' ? 0.5 : n.k === '圈' || n.k === '框' ? noteUnits(n, ctx.punct) : 1) * lay.s
      );
    switch (n.k) {
      case '注':
        return (
          <span key={key} className="dz-note">
            {renderInline(n.c, sc, ctx)}
          </span>
        );
      case '疏':
        return (
          <span key={key} className="dz-shu">
            {renderInline(n.c, sc, ctx)}
          </span>
        );
      case '校':
        return <Jiao key={key} text={flatText(n.c)} />;
      case '圈':
      case '框':
        // 底本里圈起来、框起来的字（丹法图说、批点常见）
        return (
          <span key={key} className={n.k === '圈' ? 'dz-quan' : 'dz-kuang'} title={n.k === '圈' ? t('底本此处字外有圈') : t('底本此处字外有框')}>
            {renderInline(n.c, sc, { ...ctx, lay: undefined })}
          </span>
        );
      case '页':
        return (
          <span key={key} className="dz-page" title={t('底本叶码')}>
            {n.v}
          </span>
        );
      case '缺':
        return (
          <span key={key} className="dz-que" title={t('缺字数目不详')}>
            （缺）
          </span>
        );
      case 'ids': {
        const h = ctx.hz?.marks.byMark.get(`[${n.v}]`);
        return h ? hzMark(h, ctx, key, <IdsChar ids={n.v} />) : <IdsChar key={key} ids={n.v} />;
      }
      case '字':
        return <Glyph key={key} id={n.v} />;
    }
  });
}

/** 卷内目录（两个以上标题时显示） */
export function headingsOf(doc: Block[]): { idx: number; level: 1 | 2; text: string }[] {
  const out: { idx: number; level: 1 | 2; text: string }[] = [];
  doc.forEach((b, idx) => {
    if (b.k === '题') out.push({ idx, level: b.l, text: flatText(b.c) });
  });
  return out;
}

/**
 * 分片渲染：长卷（如《莊子注》一卷两万余字）若一次放进页面，排版、尤其竖排要一秒以上，手机更慢。
 * 因此把一卷切成若干「片」，阅读页先挂载开头几片，滚动接近末尾时再逐批挂载（见 ScriptureReader）。
 *
 * - 片不跨段落；超长段落按字数切成多片，同属一个段落元素，挂载一部分时版面与完整段落的开头一致（竖排不会另起一列）。
 * - 每个段落元素带 data-b（段落序号），用于记录与恢复阅读位置（lib/reading.ts）。
 * - 切点避开检索命中与代理对；命中编号（data-hit）在全卷统一，未挂载部分的命中也计入总数。
 */
export interface DocPiece {
  /** 所属段落在 doc 中的序号 */
  block: number;
  node: ReactNode;
  /** 字数，用于按字数分批挂载 */
  chars: number;
  /** 本片第一个命中的编号（= 本片之前的命中数） */
  hitStart: number;
}

export interface RenderedDoc {
  pieces: DocPiece[];
  /** 把某段落已挂载的片包进该段落的元素 */
  wrap: (block: number, children: ReactNode[]) => ReactNode;
  hitCount: number;
  /** 网址 ?hz= 指定的讳字第一次出现在第几片；没有为 -1 */
  hzPiece: number;
}

/** 超长文字每片的大约字数 */
const PIECE_CHARS = 400;

function inlineChars(n: Inline): number {
  if (typeof n === 'string') return n.length;
  return 'c' in n ? n.c.reduce((a, x) => a + inlineChars(x), 0) : 1;
}

/** 长文字的切点：约每 PIECE_CHARS 字一切，避开命中范围与代理对 */
function cutPoints(display: string, simp: string | undefined, ctx: Ctx): number[] {
  if (display.length <= PIECE_CHARS * 1.5) return [0, display.length];
  const base = simp !== undefined && simp.length === display.length ? simp : display;
  const ranges = ctx.terms.length ? findRanges(base, ctx.terms) : [];
  const cuts = [0];
  let pos = PIECE_CHARS;
  while (pos < display.length - PIECE_CHARS / 2) {
    let c = pos;
    for (const [s, e] of ranges) if (s < c && c < e) c = e;
    const prev = display.charCodeAt(c - 1);
    if (prev >= 0xd800 && prev <= 0xdbff) c++;
    if (c >= display.length) break;
    cuts.push(c);
    pos = c + PIECE_CHARS;
  }
  cuts.push(display.length);
  return cuts;
}

/** 一个段落的行内内容切片：短的行内元素合并为一片，长文字按 cutPoints 切开 */
function pieceBlock(list: Inline[], slist: Inline[] | undefined, ctx: Ctx, block: number, out: DocPiece[]) {
  let buf: ReactNode[] = [];
  let chars = 0;
  let hitStart = ctx.counter.n;
  let focusStart = ctx.hz?.focusN ?? 0;
  const flush = () => {
    if (buf.length) {
      if (ctx.hz && ctx.hz.piece < 0 && ctx.hz.focusN > focusStart) ctx.hz.piece = out.length;
      out.push({ block, node: <Fragment key={out.length}>{buf}</Fragment>, chars, hitStart });
    }
    buf = [];
    chars = 0;
    hitStart = ctx.counter.n;
    focusStart = ctx.hz?.focusN ?? 0;
  };
  const start = out.length;
  list.forEach((n, i) => {
    const s = slist?.[i];
    if (typeof n === 'string') {
      if (ctx.lay) advanceText(ctx.lay, n, ctx.punct);
      const simp = typeof s === 'string' && s.length === n.length ? s : undefined;
      const cuts = cutPoints(n, simp, ctx);
      for (let k = 0; k + 1 < cuts.length; k++) {
        if (chars >= PIECE_CHARS) flush();
        const [a, b] = [cuts[k], cuts[k + 1]];
        buf.push(renderText(n.slice(a, b), simp?.slice(a, b), ctx, `${i}-${a}`));
        chars += b - a;
      }
    } else {
      if (chars >= PIECE_CHARS) flush();
      buf.push(<Fragment key={`n${i}`}>{renderInline([n], s !== undefined ? [s] : undefined, ctx)}</Fragment>);
      chars += inlineChars(n);
    }
  });
  flush();
  // 空段落也占一片，保证段落元素会被挂载
  if (out.length === start) out.push({ block, node: null, chars: 0, hitStart: ctx.counter.n });
}

/** 渲染整卷为片 */
/**
 * 渲染整卷为片。vm：竖排排版参数（一列可容纳的正文字数等），给出时夹注、疏排成双行小注；横排不给。
 */
export function renderDoc(
  doc: Block[],
  docS: Block[] | undefined,
  terms: string[],
  punct: Punct,
  vm?: VerticalMetrics,
  hz?: HuiziMarking,
  pages = false,
  yz?: YunzhuanManifest | null
): RenderedDoc {
  const keys = [...new Set(terms)].filter(Boolean);
  const lay: Layout | undefined = vm && vm.col >= 4 ? { ...vm, cap: vm.col, s: 1, pos: 0, prev: 0 } : undefined;
  const ctx: Ctx = { terms: keys, punct, counter: { n: 0 }, lay, hz: hz && { ...hz, focusN: 0, piece: -1 }, pages, yz: yz ? { m: yz, chars: [...yz.chars], n: 0 } : undefined };
  // 各类段落的字号倍数与低格（与 index.css 中竖排的样式一致）
  const BLOCK_LAYOUT: Partial<Record<Block['k'], [number, number]>> = {
    p: [1, 0],
    注段: [0.85, 2],
    偈: [1, 2],
    阵: [1, 0],
  };
  const pieces: DocPiece[] = [];
  const shells: ((c: ReactNode[]) => ReactNode)[] = [];

  doc.forEach((b, i) => {
    if (lay) {
      const [s, indent] = b.k === '题' ? (b.l === 1 ? [1.2 * 1.15, 0] : [1.05 * 1.1, 1]) : (BLOCK_LAYOUT[b.k] ?? [1, 0]);
      startBlock(lay, s, indent);
    }
    const sb = docS?.[i];
    const sc = sb && sb.k === b.k ? (b.k === '图' ? (sb as typeof b).cap : (sb as Exclude<Block, { k: '图' }>).c) : undefined;
    switch (b.k) {
      case 'p':
        shells[i] = (c) => (
          <p key={i} data-b={i} className="dz-p">
            {c}
          </p>
        );
        break;
      case '题':
        shells[i] = (c) =>
          b.l === 1 ? (
            <h2 key={i} id={`h-${i}`} data-b={i} className="dz-h1">
              {c}
            </h2>
          ) : (
            <h3 key={i} id={`h-${i}`} data-b={i} className="dz-h2">
              {c}
            </h3>
          );
        break;
      case '注段':
        shells[i] = (c) => (
          <p key={i} data-b={i} className="dz-note-block">
            {c}
          </p>
        );
        break;
      case '偈':
        shells[i] = (c) => (
          <p key={i} data-b={i} className="dz-verse">
            {c}
          </p>
        );
        break;
      case '阵': {
        // 字阵：底本按图形排的字，一行一行照原样排出（竖排时一行即一列），字距固定、不与上下行拉开。
        // 竖排时一列放不下一行就缩小字号，免得一行折成两列、打乱行列
        const len = b.c.reduce((a, x) => a + noteUnits(x, punct), 0);
        const fit = vm && len > vm.col ? { fontSize: `${Math.max(0.6, vm.col / len).toFixed(3)}em` } : undefined;
        shells[i] = (c) => (
          <p key={i} data-b={i} className="dz-zhen" style={fit} title={t('字阵：照底本行列排出')}>
            {c}
          </p>
        );
        break;
      }
      case '图':
        shells[i] = (c) => (
          <Figure key={i} src={b.src} block={i}>
            {b.cap.length ? c : null}
          </Figure>
        );
        break;
    }
    if (b.k === '图') {
      const hitStart = ctx.counter.n;
      pieces.push({ block: i, node: <Fragment key={0}>{renderInline(b.cap, sc, ctx)}</Fragment>, chars: 50, hitStart });
    } else pieceBlock(b.c, sc, ctx, i, pieces);
  });

  return { pieces, wrap: (block, c) => shells[block](c), hitCount: ctx.counter.n, hzPiece: ctx.hz?.piece ?? -1 };
}

/** 挂载前 count 片：同一段落的片合并进一个段落元素 */
export function mountPieces(r: RenderedDoc, count: number): ReactNode[] {
  const out: ReactNode[] = [];
  const n = Math.min(count, r.pieces.length);
  for (let i = 0; i < n; ) {
    const block = r.pieces[i].block;
    const kids: ReactNode[] = [];
    for (; i < n && r.pieces[i].block === block; i++) kids.push(r.pieces[i].node);
    out.push(r.wrap(block, kids));
  }
  return out;
}

/** 第 hit 个命中所在的片 */
export function pieceOfHit(r: RenderedDoc, hit: number): number {
  for (let i = 0; i < r.pieces.length; i++) if ((r.pieces[i + 1]?.hitStart ?? Infinity) > hit) return i;
  return r.pieces.length - 1;
}
