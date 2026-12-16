import { ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Colophon, Fishtail, FishtailTitle, Seal } from '../components/Marks';
import { PageHeader } from '../components/PageHeader';
import data from '../data/daoshi.json';
import { api } from '../lib/api';
import { cnNumber } from '../lib/daoli';
import type { TextListItem } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import { getLang, msg, tn, tp, useT } from '../i18n';
import { gzTextOf } from '../i18n/calendar';
import { useItemTr, type ItemTr } from '../i18n/data';

/** 一条大事；字段说明见 data/daoshi.json 的「说明」 */
interface DaoshiEvent {
  id: string;
  year: string;
  reign?: string;
  short: string;
  title: string;
  lines: string[];
  academic: string;
  tradition?: string;
  doubt?: string;
  texts?: string[][];
  sources?: string[];
  verified?: (string | number)[][];
  about?: string;
}
interface Period {
  id: string;
  name: string;
  era: string;
  from: number;
  to: number;
  span: string;
  status: 'draft' | 'todo';
  lead?: string;
  events?: DaoshiEvent[];
}

const PERIODS = data.periods as Period[];
/** 大事表的各栏：[全名, 表头简称] */
const LINES = data.lines as [string, string][];
/** 「关于本站」各节的名字（条目里 about 链到的） */
const ABOUT_TITLE: Record<string, string> = { groups: msg('三洞四辅与各部') };

const DIGITS = '〇一二三四五六七八九';
/** 年份写成汉字数码：364—370 → 三六四—三七〇 */
const cnYear = (s: string) => s.replace(/\s+/g, '').replace(/\d/g, (d) => DIGITS[Number(d)]);
/** 单一年份（公元后）的干支；年份是一段或约数的不写 */
function ganzhi(year: string): string | null {
  if (!/^\d+$/.test(year)) return null;
  const n = Number(year) - 4;
  return '甲乙丙丁戊己庚辛壬癸'[n % 10] + '子丑寅卯辰巳午未申酉戌亥'[n % 12];
}

/** 道史译本里某条的某字段，没有就用原文（简体界面译本为空） */
const loc = (tr: ItemTr, id: string, field: string, base: string) => tr[id]?.[field] ?? base;
/** 一期的名字：英文界面「先秦 Pre-Qin」，繁体为繁体，简体原样 */
function periodName(tr: ItemTr, p: Period) {
  const n = tr[`p:${p.id}`]?.name;
  if (!n) return p.name;
  return getLang() === 'en' ? `${p.name} ${n}` : n;
}

export default function DaoshiPage() {
  const t = useT();
  const ds = useItemTr('daoshi');
  useTitle(t('道史'));
  // 时期与打开的大事记在网址里（?p=weijin&open=wj-04），可以把某一期、某一条的链接发给别人
  const [params, setParams] = useSearchParams();
  const firstReady = PERIODS.find((p) => p.status !== 'todo')!;
  const period = PERIODS.find((p) => p.id === params.get('p') && p.status !== 'todo') ?? firstReady;
  const choose = (id: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.set('p', id);
        n.delete('open');
        return n;
      },
      { replace: true }
    );
  const events = period.events ?? [];
  const openId = params.get('open');
  const setOpen = useCallback(
    (id: string | null) =>
      setParams(
        (p) => {
          const n = new URLSearchParams(p);
          if (id) n.set('open', id);
          else n.delete('open');
          return n;
        },
        { replace: true }
      ),
    [setParams]
  );
  const close = useCallback(() => setOpen(null), [setOpen]);
  const at = openId ? events.findIndex((e) => e.id === openId) : -1;

  return (
    <div>
      <PageHeader
        seal={{ text: '史', color: 'ochre', kind: 'bai' }}
        title={tp('道史')}
        desc={
          <>
            {tn('道教发展的大事年表。点表中事目，展开一页：版心记年，一侧为「史」（学界看法），一侧为「传」（教内所传）。选材与写法见 {link}。', {
              link: (
                <Link to="/about#daoshi" className="underline underline-offset-2 hover:text-cinnabar">
                  {t('关于本站')}
                </Link>
              ),
            })}
          </>
        }
      />

      <TimeRuler current={period.id} onChoose={choose} />

      <section aria-label={periodName(ds, period)} className="mt-10">
        <FishtailTitle sub={loc(ds, `p:${period.id}`, 'span', period.span)}>{periodName(ds, period)}</FishtailTitle>
        {period.lead && <p className="mt-4 max-w-3xl leading-[1.9] text-ink/90">{loc(ds, `p:${period.id}`, 'lead', period.lead)}</p>}

        <EventTable name={periodName(ds, period)} events={events} active={openId} onOpen={setOpen} />

        <EraTexts era={period.era} name={periodName(ds, period)} />

        {period.status === 'draft' && (
          <Colophon className="mt-12">
            <p>{t('本期为初稿：年份与所据之书正在逐条核对，引文附原文的已与本站录文对过。')}</p>
            <p>
              {tn('勘误、补充请见 {link}。', {
                link: (
                  <Link to="/about#contact" className="underline underline-offset-2 hover:text-cinnabar">
                    {t('关于本站')}
                  </Link>
                ),
              })}
            </p>
          </Colophon>
        )}
      </section>

      <EventModal
        event={at >= 0 ? events[at] : null}
        onClose={close}
        prev={at > 0 ? events[at - 1] : undefined}
        next={at >= 0 && at < events.length - 1 ? events[at + 1] : undefined}
        onGo={setOpen}
        pos={`${at + 1} / ${events.length}`}
      />
    </div>
  );
}

/** 时间尺：各期按年数比例画宽，当前一期朱色；没写的淡写、不能点 */
function TimeRuler({ current, onChoose }: { current: string; onChoose: (id: string) => void }) {
  const t = useT();
  const ds = useItemTr('daoshi');
  const en = getLang() === 'en';
  return (
    <nav aria-label={t('时期')} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ol className="flex min-w-[36rem] border-y border-ink/40">
        {PERIODS.map((p) => {
          const on = p.id === current;
          const todo = p.status === 'todo';
          // 英文名长，时间尺上只写英文、写不下截断（悬停看全）；中文名短，照字数留宽
          const label = loc(ds, `p:${p.id}`, 'name', p.name);
          const span = loc(ds, `p:${p.id}`, 'span', p.span);
          return (
            <li key={p.id} className="min-w-0 border-l border-line first:border-l-0" style={{ flexGrow: p.to - p.from, flexBasis: 0, minWidth: en ? '4.5em' : `${[...p.name].length + 1.5}em` }}>
              <button
                disabled={todo}
                onClick={() => onChoose(p.id)}
                aria-current={on ? 'true' : undefined}
                title={todo ? t('{name}：还没有写', { name: periodName(ds, p) }) : `${periodName(ds, p)}${t('（{x}）', { x: span })}`}
                className={`block w-full px-1 py-2 text-center transition-colors ${
                  on ? 'bg-cinnabar/[0.08] text-cinnabar' : todo ? 'cursor-default text-ink-soft' : 'hover:text-cinnabar'
                }`}
              >
                <span className={`block truncate text-sm ${en ? '' : 'font-kai tracking-widest'}`}>{label}</span>
                <span className="block truncate text-[10px] tabular-nums opacity-70">{span}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** 大事表：仿《史记》年表，一行一事，各栏是派别与题目；点事目弹出那一页 */
function EventTable({
  name,
  events,
  active,
  onOpen,
}: {
  name: string;
  events: DaoshiEvent[];
  active: string | null;
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const ds = useItemTr('daoshi');
  const cols = useMemo(() => LINES.filter(([l]) => events.some((e) => e.lines.includes(l))), [events]);
  // 窄屏表格要左右滑：右边还有没露出来的栏时，表头注一句、右缘加一道渐隐
  const scroller = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ right: false, scrolled: false });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => setMore({ right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2, scrolled: el.scrollLeft > 2 });
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, [cols]);
  if (!events.length) return null;
  return (
    <div className="mt-8 border-[3px] border-double border-ink/55 p-1">
      <div className="border border-ink/30">
        <p className="border-b border-ink/30 py-2 text-center font-kai text-lg tracking-display">
          {t('{name}大事表', { name })}
          {more.right && !more.scrolled && <span className="ml-2 font-sans text-xs tracking-normal text-ink-soft">{t('左右滑动看全表 →')}</span>}
        </p>
        <div className="relative">
          {more.right && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 right-0 z-[1] w-8"
              style={{ background: 'linear-gradient(to left, var(--c-paper), transparent)' }}
            />
          )}
          <div ref={scroller} className="overflow-x-auto">
          <table className="w-full min-w-[34rem] border-collapse text-sm">
            <thead>
              <tr className="border-b border-ink/30">
                <th scope="col" className="sticky left-0 w-24 bg-paper px-2 py-1.5 font-kai font-normal text-ink-soft">
                  {t('年')}
                </th>
                {cols.map(([l, s]) => (
                  <th
                    key={l}
                    scope="col"
                    title={loc(ds, `line:${l}`, 'full', l)}
                    className={`border-l border-line px-1 py-1.5 font-normal ${getLang() === 'en' ? 'text-xs whitespace-nowrap' : 'font-kai text-base tracking-widest'}`}
                  >
                    {loc(ds, `line:${l}`, 'short', s)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {events.map((e) => {
                const gz = ganzhi(e.year);
                return (
                  <tr key={e.id} className="border-b border-line last:border-b-0 hover:bg-cinnabar/[0.04]">
                    <th scope="row" className="sticky left-0 bg-paper px-2 py-1.5 text-left font-normal whitespace-nowrap">
                      <span className="tabular-nums">{loc(ds, e.id, 'year', e.year)}</span>
                      {gz && <span className="ml-1 font-kai text-xs text-ink-soft">{gz}</span>}
                    </th>
                    {cols.map(([l]) => {
                      const at = e.lines.indexOf(l);
                      return (
                        <td key={l} className="border-l border-line px-1.5 py-1.5 text-center whitespace-nowrap">
                          {at >= 0 && (
                            <button
                              onClick={() => onOpen(e.id)}
                              title={loc(ds, e.id, 'title', e.title)}
                              aria-haspopup="dialog"
                              className={`rounded-sm px-1 font-kai underline decoration-line decoration-dotted underline-offset-4 hover:text-cinnabar hover:decoration-cinnabar ${
                                active === e.id ? 'bg-cinnabar/[0.08] text-cinnabar' : at === 0 ? 'text-ink' : 'text-ink-soft'
                              }`}
                            >
                              {loc(ds, e.id, 'short', e.short)}
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 一事一页：四周双边，中为版心（年、干支、年号），一侧「史」、一侧「传」，所据在页脚 */
function EventLeaf({ e }: { e: DaoshiEvent }) {
  const gz = ganzhi(e.year);
  const nQuote = e.verified?.length ?? 0;
  const nText = e.texts?.length ?? 0;
  const t = useT();
  const ds = useItemTr('daoshi');
  const f = (field: keyof DaoshiEvent) => loc(ds, e.id, field, (e[field] as string | undefined) ?? '');
  // 英文的年号、年份竖写读不顺：版心横在页首，「史」「传」左右两栏
  const vert = getLang() !== 'en';
  return (
    <div className="border-[3px] border-double border-ink/55 p-1">
      <div className={`grid border border-ink/30 ${vert ? 'sm:grid-cols-[1fr_auto_1fr]' : 'sm:grid-cols-2'}`}>
        {/* 版心：宽屏竖写居中；手机上（与英文界面）横在页首 */}
        {vert ? (
          <div className="flex items-center justify-center gap-2 border-b border-ink/30 bg-paper-2/60 px-3 py-1.5 sm:order-2 sm:w-14 sm:flex-col sm:justify-start sm:gap-2 sm:border-x sm:border-b-0 sm:px-0 sm:py-3">
            <Fishtail size={12} dir="right" color="cinnabar" className="sm:hidden" />
            <Fishtail size={14} dir="down" color="cinnabar" className="hidden sm:block" />
            <span className="font-kai text-base text-cinnabar sm:[writing-mode:vertical-rl]">{cnYear(f('year'))}</span>
            {gz && <span className="font-kai text-sm sm:[writing-mode:vertical-rl]">{gz}</span>}
            {e.reign && <span className="text-xs text-ink-soft sm:[writing-mode:vertical-rl]">{f('reign')}</span>}
            <Fishtail size={12} dir="left" color="cinnabar" className="sm:hidden" />
            <Fishtail size={14} dir="up" color="cinnabar" className="mt-auto hidden sm:block" />
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 border-b border-ink/30 bg-paper-2/60 px-3 py-1.5 text-center sm:col-span-2">
            <Fishtail size={12} dir="right" color="cinnabar" />
            <span className="text-base text-cinnabar tabular-nums">{f('year')}</span>
            {gz && <span className="text-sm">{gzTextOf(gz)}</span>}
            {e.reign && <span className="text-xs text-ink-soft">{f('reign')}</span>}
            <Fishtail size={12} dir="left" color="cinnabar" />
          </div>
        )}

        <div className={`p-4 sm:p-5 ${vert ? 'sm:order-1' : ''}`}>
          <div className="flex items-start gap-2.5">
            <Seal text="史" color="cinnabar" kind="zhu" size={22} />
            <h2 id="daoshi-title" className={`text-xl leading-tight ${vert ? 'font-kai tracking-title' : ''}`}>
              {f('title')}
            </h2>
          </div>
          <p className="mt-3 text-sm leading-[1.9]">{f('academic')}</p>
          {e.doubt && <p className="mt-2 text-sm leading-relaxed text-ink-soft">{t('一说：')}{f('doubt')}</p>}
        </div>

        <div className={`border-t border-ink/30 p-4 sm:border-t-0 sm:p-5 ${vert ? 'sm:order-3' : 'sm:border-l'}`}>
          <Seal text={getLang() === 'zh-Hant' ? '傳' : '传'} color="ochre" kind="bai" size={22} />
          {e.tradition ? (
            <p className={`mt-3 leading-[1.9] ${vert ? 'font-kai text-[15px]' : 'text-sm'}`}>{f('tradition')}</p>
          ) : (
            <p className="mt-3 text-sm text-ink-soft" title={t('这一条只有学界的说法')}>
              ——
            </p>
          )}
        </div>
      </div>

      {(nQuote || nText || e.sources?.length || e.about) && (
        <details open className="group px-3 pt-1.5 pb-0.5 text-xs text-ink-soft">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 hover:text-cinnabar [&::-webkit-details-marker]:hidden">
            <span className="font-kai text-sm text-ink">{t('据')}</span>
            {[nQuote ? t('原文 {n}', { n: nQuote }) : '', nText ? t('本站经 {n}', { n: nText }) : '', e.sources?.length ? t('书 {n}', { n: e.sources.length }) : '']
              .filter(Boolean)
              .join(' · ')}
            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
          </summary>
          <div className="space-y-1.5 pt-2 pb-1.5 leading-relaxed">
            {e.verified?.map(([tid, juan, quote]) => {
              const title = e.texts?.find(([id]) => id === tid)?.[1] ?? String(tid);
              return (
                <p key={`${tid}-${juan}-${quote}`} className="text-sm text-ink">
                  <span className="font-text">「{quote}」</span>
                  <Link to={`/daozang/${String(tid).toLowerCase()}/${juan}`} className="ml-1 whitespace-nowrap text-cinnabar hover:underline">
                    《{title}》卷{cnNumber(Number(juan))}
                  </Link>
                </p>
              );
            })}
            {(nText > 0 || e.about) && (
              <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
                {e.texts?.map(([tid, title]) => (
                  <Link key={tid} to={`/daozang/${tid.toLowerCase()}/info`} className="text-cinnabar hover:underline">
                    《{title}》
                  </Link>
                ))}
                {e.about && (
                  <Link to={`/about#${e.about}`} className="text-cinnabar hover:underline">
                    {t('关于本站：')}
                    {t(ABOUT_TITLE[e.about] ?? e.about)}
                  </Link>
                )}
              </p>
            )}
            {e.sources?.length ? (
              <p>
                {t('所据：')}
                {e.sources.join('；')}
              </p>
            ) : null}
          </div>
        </details>
      )}
    </div>
  );
}

/**
 * 大事弹窗：照讳字详情的做法，桌面为居中模态框，手机为底部抽屉；← → 或左右滑动翻上一条、下一条，Esc 关闭
 */
function EventModal({
  event,
  onClose,
  prev,
  next,
  onGo,
  pos,
}: {
  event: DaoshiEvent | null;
  onClose: () => void;
  prev?: DaoshiEvent;
  next?: DaoshiEvent;
  onGo: (id: string) => void;
  pos: string;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const t = useT();
  const ds = useItemTr('daoshi');
  const short = (x: DaoshiEvent) => loc(ds, x.id, 'short', x.short);
  const bodyRef = useRef<HTMLDivElement>(null);
  // 翻页的目标放进 ref：键盘处理只绑一次，翻页时焦点不跳回关闭钮
  const navRef = useRef({ prev, next });
  navRef.current = { prev, next };
  const open = !!event;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && navRef.current.prev) onGo(navRef.current.prev.id);
      else if (e.key === 'ArrowRight' && navRef.current.next) onGo(navRef.current.next.id);
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose, onGo]);
  // 翻到另一条时回到顶上
  useEffect(() => {
    bodyRef.current?.scrollTo(0, 0);
  }, [event?.id]);

  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY });
  const onTouchEnd = (e: TouchEvent) => {
    const t = touch.current;
    touch.current = null;
    if (!t) return;
    const dx = e.changedTouches[0].clientX - t.x;
    const dy = e.changedTouches[0].clientY - t.y;
    if (Math.abs(dx) > 50 && Math.abs(dy) < 40) {
      const to = dx < 0 ? next : prev;
      if (to) onGo(to.id);
    }
  };

  if (!event) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby="daoshi-title">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        className="animate-fade-in relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-xl border border-line bg-paper shadow-2xl sm:max-w-3xl sm:rounded-lg"
      >
        <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-xs text-ink-soft">
          <Fishtail size={10} dir="right" color="cinnabar" />
          <span className="font-kai text-sm text-ink">{short(event)}</span>
          <span className="tabular-nums">{pos}</span>
          <span className="flex-1" />
          <button ref={closeRef} onClick={onClose} className="rounded-full p-1.5 hover:bg-paper-2 hover:text-cinnabar" aria-label={t('关闭')}>
            <X className="size-5" />
          </button>
        </div>
        <div ref={bodyRef} className="overflow-y-auto p-3 sm:p-5">
          <EventLeaf key={event.id} e={event} />
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2 text-sm">
          <button onClick={() => prev && onGo(prev.id)} disabled={!prev} className="btn btn-sm max-w-[40%]" title={t('上一条（←）')}>
            <ChevronLeft className="size-4 shrink-0" />
            <span className="truncate font-kai">{prev ? short(prev) : t('上一条')}</span>
          </button>
          <span className="hidden text-xs text-ink-soft sm:inline">{t('← → 翻看')}</span>
          <span className="text-xs text-ink-soft sm:hidden">{t('左右滑动翻看')}</span>
          <button onClick={() => next && onGo(next.id)} disabled={!next} className="btn btn-sm max-w-[40%]" title={t('下一条（→）')}>
            <span className="truncate font-kai">{next ? short(next) : t('下一条')}</span>
            <ChevronRight className="size-4 shrink-0" />
          </button>
        </div>
      </div>
    </div>
  );
}

/** 本期成书的经：数据库里朝代归入这一时代的，展开时才列出 */
function EraTexts({ era, name }: { era: string; name: string }) {
  const [items, setItems] = useState<TextListItem[] | null>(null);
  const [open, setOpen] = useState(false);
  const tr = useT();
  useEffect(() => {
    let alive = true;
    setItems(null);
    api
      .textsOfEra(era)
      .then((r) => alive && setItems(r))
      .catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, [era]);
  if (!items?.length) return null;
  return (
    <div className="mt-10 text-center">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="btn">
        {tr('本站所收{name}成书的经 {n} 部', { name, n: items.length })}
        <ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul className="mt-4 grid gap-x-6 gap-y-1 text-left text-sm sm:grid-cols-2 lg:grid-cols-3">
          {items.map((t) => (
            <li key={t.id} className="truncate">
              <Link
                to={`/daozang/${t.id.toLowerCase()}/${t.volume_count > 1 ? 'info' : t.first_juan}`}
                className="hover:text-cinnabar"
                title={t.title}
              >
                {t.title}
              </Link>
              <span className="ml-1.5 text-xs text-ink-soft">{t.id}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
