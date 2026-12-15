import { PageHeader } from '../components/PageHeader';
import { sunAt, TermDial } from '../components/TermDial';
import { FishtailTitle } from '../components/Marks';
import { Check, ChevronLeft, ChevronRight, Link2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref, type TouchEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  cnYear,
  dayGzIndex,
  dayOf,
  daoYear,
  ganzhi,
  lunarDayName,
  lunarMonthName,
  lunarOf,
  MAX_YEAR,
  MIN_YEAR,
  termOf,
  today,
  yearGzIndex,
  ymdOf,
} from '../lib/calendar';
import { benmingOf, cnNumber, isFeast, marksOf, RULE_OF, RULES, sourcesOf, type Mark, type Source } from '../lib/daoli';
import { usePersistentState } from '../lib/usePersistentState';
import { useTitle } from '../lib/useTitle';

const WEEK = '日一二三四五六';
const MIN_DAY = dayOf(MIN_YEAR, 1, 1);
const MAX_DAY = dayOf(MAX_YEAR, 12, 31);

const fmtYmd = (n: number) => {
  const { y, m, d } = ymdOf(n);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};
function parseYmd(s: string | null): number | null {
  const r = s?.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!r) return null;
  const n = dayOf(+r[1], +r[2], +r[3]);
  return n >= MIN_DAY && n <= MAX_DAY ? n : null;
}

/** 农历日的简称：初一写月名 */
function lunarShort(n: number) {
  const l = lunarOf(n);
  return l.day === 1 ? lunarMonthName(l) : lunarDayName(l.day);
}

const srcLink = (s: Source) => `/daozang/${s.tid.toLowerCase()}/${s.juan}`;

/**
 * 道历 /daoli：月历（农历、节气、斋日、圣诞）、所选一天的详情、近期节日、本命日与规则出处。
 * 所选日期记在网址 ?d=2026-12-04，可直接分享。
 */
export default function Daoli() {
  useTitle('道历');
  const now = today();
  const [params, setParams] = useSearchParams();
  const sel = parseYmd(params.get('d')) ?? now;
  const panel = useRef<HTMLElement>(null);
  const select = (n: number, scroll = true) => {
    setParams(n === now ? {} : { d: fmtYmd(n) }, { replace: true });
    const { y, m } = ymdOf(n);
    setView({ y, m });
    // 详情在页首：从下面的月历、近期列表点过来时，看不见就滚上去
    const top = panel.current?.getBoundingClientRect().top ?? 0;
    if (scroll && top < 0) panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const [view, setView] = useState(() => {
    const { y, m } = ymdOf(sel);
    return { y, m };
  });
  const [birth, setBirth] = usePersistentState<number | null>('daoli.birthYear', null);
  const benming = birth ? benmingOf(birth) : null;

  return (
    <div className="mx-auto max-w-6xl animate-fade-in">
      <PageHeader seal={{ text: '历', color: 'azurite' }} title="道历" desc="农历、节气与干支，三元五腊、十直斋日与神仙圣诞。斋日规则都据本站所收经文，见页末「说明与出处」。" />

      <DayPanel panelRef={panel} n={sel} now={now} benming={benming} onToday={() => select(now)} />

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <MonthGrid view={view} setView={setView} sel={sel} now={now} benming={benming} onSelect={select} />
        <aside className="space-y-8">
          <Upcoming from={now} benming={benming} onSelect={select} />
          <Benming birth={birth} setBirth={setBirth} now={now} onSelect={select} />
        </aside>
      </div>

      <Rules />
    </div>
  );
}

function DayPanel({ panelRef, n, now, benming, onToday }: { panelRef: Ref<HTMLElement>; n: number; now: number; benming: number | null; onToday: () => void }) {
  const { y, m, d, week } = ymdOf(n);
  const l = lunarOf(n);
  const term = termOf(n);
  const marks = marksOf(n, benming);
  return (
    <section ref={panelRef} className="scroll-mt-20 card flex flex-col gap-5 p-5 sm:flex-row sm:items-start sm:p-6" aria-live="polite">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
          <p className="font-kai text-4xl tracking-title sm:text-5xl">
            {lunarMonthName(l)}
            {lunarDayName(l.day)}
          </p>
          <div className="text-sm text-ink-soft">
            <p>
              道历{cnYear(daoYear(l.year))}年 · {ganzhi(yearGzIndex(l.year))}年 · {ganzhi(dayGzIndex(n))}日
              {term && <span className="ml-2 text-gold">{term}</span>}
            </p>
            <p className="mt-0.5">
              公历 {y} 年 {m} 月 {d} 日 · 星期{WEEK[week]}
              {n === now ? <span className="ml-2 text-cinnabar">今日</span> : (
                <button onClick={onToday} className="ml-2 underline underline-offset-4 hover:text-cinnabar">
                  回到今日
                </button>
              )}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5" title="按农历日推算，与实际朔望可差一日">
                <MoonIcon day={l.day} />
                {phaseName(l.day)}
              </span>
              {n === now && <Shichen />}
              <CopyDayLink n={n} />
            </p>
          </div>
        </div>
        {marks.length > 0 ? (
          <ul className="mt-5 grid gap-3 sm:grid-cols-2">
            {marks.map((mk) => (
              <MarkCard key={mk.kind + mk.label} mark={mk} />
            ))}
          </ul>
        ) : (
          <p className="mt-5 text-sm text-ink-soft">这一天没有斋日或节日。</p>
        )}
      </div>
      <TermBox n={n} />
    </section>
  );
}

function MarkCard({ mark }: { mark: Mark }) {
  const s = mark.item;
  if (s) {
    return (
      <li className="rounded-md border border-line bg-paper p-4">
        <p className="font-kai text-xl text-cinnabar">
          {s.name}
          {!s.checked && (
            <span className="ml-2 align-middle font-sans text-xs text-ink-soft" title="日期取常见说法，各派不一，本站正在核对">
              待核
            </span>
          )}
        </p>
        <p className="mt-1 text-sm">{s.deity}</p>
        {(s.basis || s.note) && <p className="mt-1 text-sm leading-relaxed text-ink-soft">{s.basis || s.note}</p>}
        {sourcesOf(s).map((src) => (
          <p key={src.tid + src.juan} className="mt-1.5 text-sm leading-relaxed">
            <span className="font-text">「{src.quote}」</span>
            <Link to={srcLink(src)} className="ml-1 whitespace-nowrap text-cinnabar hover:underline">
              《{src.title}》卷{cnNumber(src.juan)}
            </Link>
          </p>
        ))}
        {s.refs && <p className="mt-1.5 text-sm text-ink-soft">另据：{s.refs}</p>}
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {s.huizi && (
            <Link to={`/huizi/${s.huizi}`} className="text-cinnabar hover:underline">
              讳字
            </Link>
          )}
          {s.texts?.filter(([tid]) => !s.sources?.some((x) => x[0] === tid)).map(([tid, title]) => (
            <Link key={tid} to={`/daozang/${tid.toLowerCase()}/info`} className="text-cinnabar hover:underline">
              《{title}》
            </Link>
          ))}
        </p>
      </li>
    );
  }
  const rule = RULE_OF[mark.kind];
  const src = rule.srcs[0];
  return (
    <li className="rounded-md border border-line bg-paper p-4">
      <p className="font-kai text-xl">
        <span className={mark.kind === 'wu' ? '' : 'text-cinnabar'}>{mark.label}</span>
        {mark.label !== rule.title && <span className="ml-2 font-sans text-xs text-ink-soft">{rule.title}</span>}
      </p>
      <p className="mt-1 text-sm leading-relaxed text-ink-soft">{rule.desc}</p>
      <p className="mt-2 text-sm">
        <Link to={srcLink(src)} className="text-cinnabar hover:underline">
          《{src.title}》卷{cnNumber(src.juan)}
        </Link>
      </p>
    </li>
  );
}

/** 格子里显示的一个名目：圣诞、三元五腊三会四始、节气、本命、庚申甲子，取最前面的 */
/** 格子里的节日名颜色；手机上的圆点把 text- 换成 bg-（bg-cinnabar bg-gold bg-ink-soft，写在这里供 Tailwind 生成） */
function cellLabel(n: number, marks: Mark[]): { text: string; cls: string } | null {
  const sd = marks.find((m) => m.kind === 'shengdan');
  if (sd) return { text: sd.item!.name.replace(/圣诞$/, ''), cls: 'text-cinnabar' };
  const feast = marks.find((m) => ['yuan', 'la', 'hui', 'shi'].includes(m.kind));
  if (feast) return { text: feast.label, cls: 'text-cinnabar' };
  const term = termOf(n);
  if (term) return { text: term, cls: 'text-gold' };
  const other = marks.find((m) => ['benming', 'gengshen', 'jiazi'].includes(m.kind));
  if (other) return { text: other.label, cls: other.kind === 'benming' ? 'text-cinnabar' : 'text-ink-soft' };
  return null;
}

function MonthGrid({
  view,
  setView,
  sel,
  now,
  benming,
  onSelect,
}: {
  view: { y: number; m: number };
  setView: (v: { y: number; m: number }) => void;
  sel: number;
  now: number;
  benming: number | null;
  onSelect: (n: number, scroll?: boolean) => void;
}) {
  const { y, m } = view;
  // 方向键在格子间移动（选中即跟着走，不滚到页首）；选中后把焦点移到新格子
  const gridRef = useRef<HTMLDivElement>(null);
  const keyMoved = useRef(false);
  useEffect(() => {
    if (!keyMoved.current) return;
    keyMoved.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-n="${sel}"]`)?.focus();
  }, [sel]);
  const onKey = (e: KeyboardEvent) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!delta) return;
    e.preventDefault();
    const n = sel + delta;
    if (n < MIN_DAY || n > MAX_DAY) return;
    keyMoved.current = true;
    onSelect(n, false);
  };
  // 手机上左右滑动翻月
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY });
  const onTouchEnd = (e: TouchEvent) => {
    const t = touch.current;
    touch.current = null;
    if (!t) return;
    const dx = e.changedTouches[0].clientX - t.x;
    const dy = e.changedTouches[0].clientY - t.y;
    if (Math.abs(dx) > 50 && Math.abs(dy) < 40) step(dx < 0 ? 1 : -1);
  };
  const first = dayOf(y, m, 1);
  const last = dayOf(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1;
  const start = first - ymdOf(first).week;
  const end = last + (6 - ymdOf(last).week);
  const days = useMemo(() => Array.from({ length: end - start + 1 }, (_, i) => start + i), [start, end]);
  const step = (k: number) => {
    const t = y * 12 + (m - 1) + k;
    const ny = Math.floor(t / 12);
    if (ny >= MIN_YEAR && ny <= MAX_YEAR) setView({ y: ny, m: (t % 12) + 1 });
  };
  const lFirst = lunarOf(first);
  const lLast = lunarOf(last);
  const selInView = days.includes(sel);
  const btn = 'rounded-full p-1.5 text-ink-soft hover:bg-paper-2 hover:text-cinnabar disabled:opacity-30';

  return (
    <section aria-label="月历">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button onClick={() => step(-1)} className={btn} aria-label="上个月" disabled={y === MIN_YEAR && m === 1}>
          <ChevronLeft className="size-5" />
        </button>
        <label className="flex items-center gap-1">
          <select
            value={y}
            onChange={(e) => setView({ y: +e.target.value, m })}
            aria-label="年"
            className="rounded border border-line bg-paper px-1 py-0.5 font-kai text-xl"
          >
            {Array.from({ length: MAX_YEAR - MIN_YEAR + 1 }, (_, i) => MIN_YEAR + i).map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <span className="font-kai text-xl">年</span>
        </label>
        <label className="flex items-center gap-1">
          <select
            value={m}
            onChange={(e) => setView({ y, m: +e.target.value })}
            aria-label="月"
            className="rounded border border-line bg-paper px-1 py-0.5 font-kai text-xl"
          >
            {Array.from({ length: 12 }, (_, i) => i + 1).map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <span className="font-kai text-xl">月</span>
        </label>
        <button onClick={() => step(1)} className={btn} aria-label="下个月" disabled={y === MAX_YEAR && m === 12}>
          <ChevronRight className="size-5" />
        </button>
        <span className="font-kai text-base text-ink-soft">
          {ganzhi(yearGzIndex(lFirst.year))}年 {lunarMonthName(lFirst)}
          {lFirst.monthDays === 30 ? '大' : '小'}
          {(lLast.month !== lFirst.month || lLast.leap !== lFirst.leap) &&
            ` · ${lLast.year !== lFirst.year ? `${ganzhi(yearGzIndex(lLast.year))}年 ` : ''}${lunarMonthName(lLast)}${lLast.monthDays === 30 ? '大' : '小'}`}
        </span>
        <button onClick={() => onSelect(now)} className="btn ml-auto">
          今日
        </button>
      </div>

      <div
        ref={gridRef}
        onKeyDown={onKey}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        className="grid touch-pan-y grid-cols-7 overflow-hidden rounded-md border border-line text-center"
        role="grid"
        aria-label="月历，可用方向键逐日移动"
      >
        {[...WEEK].map((w, i) => (
          <div key={w} role="columnheader" className={`border-b border-line bg-paper-2/60 py-1.5 text-xs ${i === 0 || i === 6 ? 'text-cinnabar' : 'text-ink-soft'}`}>
            {w}
          </div>
        ))}
        {days.map((n) => {
          const { d } = ymdOf(n);
          const inMonth = n >= first && n <= last;
          const marks = marksOf(n, benming);
          const label = cellLabel(n, marks);
          const zhi = marks.some((mk) => mk.kind === 'zhi');
          const isSel = n === sel;
          const isNow = n === now;
          const l = lunarOf(n);
          return (
            <button
              key={n}
              role="gridcell"
              data-n={n}
              tabIndex={isSel || (!selInView && n === first) ? 0 : -1}
              aria-selected={isSel}
              aria-label={`${fmtYmd(n)} 农历${lunarMonthName(l)}${lunarDayName(l.day)}${marks.length ? '，' + marks.map((mk) => mk.label).join('、') : ''}`}
              onClick={() => onSelect(n)}
              className={`relative flex min-h-16 flex-col items-center border-line px-0.5 pt-1.5 pb-1 transition-colors sm:min-h-20 [&:not(:nth-child(7n))]:border-r [&:nth-last-child(n+8)]:border-b ${
                isSel ? 'outline-2 -outline-offset-2 outline-cinnabar' : 'hover:bg-paper-2/60'
              } ${inMonth ? '' : 'text-ink-soft'} ${zhi ? 'bg-cinnabar/[0.07]' : inMonth ? '' : 'bg-paper-2/40'}`}
            >
              <span
                className={`grid size-7 place-items-center rounded-full text-base sm:text-lg ${
                  isNow ? 'bg-cinnabar text-paper' : isSel ? 'text-cinnabar' : ''
                }`}
              >
                {d}
              </span>
              {l.day === 1 ? (
                <span className="font-kai text-xs leading-tight font-bold text-cinnabar">
                  {lunarMonthName(l)}
                  {/* 月大三十日、月小二十九日，历书写法；手机格子窄，只在宽屏写 */}
                  <span className="hidden sm:inline">{l.monthDays === 30 ? '大' : '小'}</span>
                </span>
              ) : (
                <span className="text-xs leading-tight text-ink-soft">{lunarShort(n)}</span>
              )}
              {/* 节日名：宽屏写出来；手机格子太窄，只画一个圆点，点开那天看详情 */}
              {label && (
                <>
                  <span className={`mt-0.5 hidden w-full truncate text-xs leading-tight sm:block ${label.cls}`}>{label.text}</span>
                  <span className={`mt-1 size-1.5 rounded-full sm:hidden ${label.cls.replace('text-', 'bg-')}`} aria-hidden />
                </>
              )}
              {zhi && (
                <span className="absolute top-1 right-1 text-xs leading-none text-cinnabar" aria-hidden title="十直斋日">
                  斋
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-ink-soft">
        <span className="mr-0.5 inline-block size-3 translate-y-0.5 border border-line bg-cinnabar/[0.07]" aria-hidden />
        淡朱底、标<span className="text-cinnabar">斋</span>为十直斋日；朱字为神仙圣诞与三元、五腊、三会、四始，金字为节气
        <span className="sm:hidden">（手机上以圆点表示，左右滑动翻月）</span>。点一天看详情
        <span className="hidden sm:inline">，方向键可逐日移动</span>。
      </p>
    </section>
  );
}

const UPCOMING_FILTERS = [
  ['all', '全部'],
  ['shengdan', '圣诞'],
  ['zhai', '斋日'],
] as const;
type UpFilter = (typeof UPCOMING_FILTERS)[number][0];
const ZHAI_KINDS = ['yuan', 'la', 'hui', 'shi', 'jie', 'zhi'];
const pickMarks = (marks: Mark[], f: UpFilter) =>
  f === 'shengdan' ? marks.filter((m) => m.kind === 'shengdan') : f === 'zhai' ? marks.filter((m) => ZHAI_KINDS.includes(m.kind)) : marks.filter(isFeast);
const daysLeft = (k: number) => (k === 0 ? '今日' : k === 1 ? '明日' : k === 2 ? '后日' : `${k} 天后`);

/** 今日起若干天内的节日，可按圣诞、斋日筛选，一次多看 60 天 */
function Upcoming({ from, benming, onSelect }: { from: number; benming: number | null; onSelect: (n: number) => void }) {
  const [filter, setFilter] = usePersistentState<UpFilter>('daoli.upcomingFilter', 'all');
  const [range, setRange] = useState(60);
  const list = useMemo(() => {
    const r: { n: number; marks: Mark[] }[] = [];
    for (let n = from; n < from + range && n <= MAX_DAY; n++) {
      const marks = pickMarks(marksOf(n, benming), filter);
      if (marks.length) r.push({ n, marks });
    }
    return r;
  }, [from, benming, filter, range]);
  return (
    <section>
      <FishtailTitle className="mb-3" sub={`${range} 天内`}>
        近期
      </FishtailTitle>
      <div className="mb-2 flex gap-1" role="group" aria-label="筛选">
        {UPCOMING_FILTERS.map(([k, label]) => (
          <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k} className={`btn btn-sm ${filter === k ? 'btn-accent' : ''}`}>
            {label}
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <p className="text-sm text-ink-soft">{range} 天内没有{filter === 'shengdan' ? '圣诞' : filter === 'zhai' ? '斋日' : '节日'}。</p>
      ) : (
        <ul className="thin-scroll max-h-[28rem] divide-y divide-line overflow-y-auto card">
          {list.map(({ n, marks }) => {
            const { m, d } = ymdOf(n);
            const l = lunarOf(n);
            return (
              <li key={n}>
                <button onClick={() => onSelect(n)} className="group flex w-full items-baseline gap-3 px-3 py-2 text-left hover:bg-paper-2/60">
                  <span className="w-20 shrink-0 text-xs text-ink-soft">
                    {m}月{d}日
                    <br />
                    {lunarMonthName(l)}
                    {lunarDayName(l.day)}
                  </span>
                  <span className="min-w-0 flex-1 text-sm group-hover:text-cinnabar">{marks.map((mk) => mk.label).join('、')}</span>
                  <span className={`shrink-0 text-xs tabular-nums ${n - from < 3 ? 'text-cinnabar' : 'text-ink-soft'}`}>{daysLeft(n - from)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {from + range <= MAX_DAY && (
        <button onClick={() => setRange((r) => r + 60)} className="btn btn-sm mt-2 w-full">
          再看 60 天
        </button>
      )}
    </section>
  );
}

function Benming({
  birth,
  setBirth,
  now,
  onSelect,
}: {
  birth: number | null;
  setBirth: (v: number | null) => void;
  now: number;
  onSelect: (n: number) => void;
}) {
  const [draft, setDraft] = useState(birth ? String(birth) : '');
  const commit = (v: string) => {
    setDraft(v);
    const y = parseInt(v, 10);
    setBirth(y >= 1900 && y <= 2100 ? y : null);
  };
  return (
    <section>
      <FishtailTitle className="mb-3">本命日</FishtailTitle>
      <div className="card p-4 text-sm">
        <label className="flex items-center gap-2">
          出生年份
          <input
            type="number"
            inputMode="numeric"
            min={1900}
            max={2100}
            value={draft}
            onChange={(e) => commit(e.target.value)}
            placeholder="如 1990"
            className="field w-24 px-2 py-1"
          />
          {birth && (
            <button onClick={() => commit('')} className="rounded p-1 text-ink-soft hover:text-cinnabar" aria-label="清除出生年份" title="清除">
              <X className="size-4" />
            </button>
          )}
        </label>
        {birth ? (
          <p className="mt-2">
            生年 <span className="text-cinnabar">{ganzhi(benmingOf(birth))}</span>，每逢{ganzhi(benmingOf(birth))}日为本命日，月历中标出。
          </p>
        ) : null}
        {birth ? <NextBenming gz={benmingOf(birth)} now={now} onSelect={onSelect} /> : null}
        <p className="mt-2 text-xs leading-relaxed text-ink-soft">按农历年算：春节前出生的，填上一年。只保存在本浏览器中。</p>
      </div>
    </section>
  );
}

function Rules() {
  // 打印时出处要印出来：先全部展开，印完恢复
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    let closed: HTMLDetailsElement[] = [];
    const before = () => {
      closed = [...(box.current?.querySelectorAll('details') ?? [])].filter((d) => !d.open);
      closed.forEach((d) => (d.open = true));
    };
    const after = () => closed.forEach((d) => (d.open = false));
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return (
    <section ref={box} className="mt-12" aria-labelledby="rules">
      <FishtailTitle className="mb-4" sub="点「经文出处」展开原文">
        <span id="rules">说明与出处</span>
      </FishtailTitle>
      <dl className="grid gap-4 md:grid-cols-2">
        {RULES.map((r) => (
          <div key={r.kind} className="card p-4">
            <dt className="font-kai text-lg">{r.title}</dt>
            <dd className="mt-1 text-sm leading-relaxed text-ink-soft">{r.desc}</dd>
            <dd className="mt-2">
              <details className="group text-sm">
                <summary className="cursor-pointer list-none text-cinnabar select-none hover:underline [&::-webkit-details-marker]:hidden">
                  <ChevronRight className="mr-0.5 inline size-3.5 -translate-y-px transition-transform group-open:rotate-90" />
                  经文出处 {r.srcs.length > 1 && <span className="text-xs text-ink-soft">{r.srcs.length} 条</span>}
                </summary>
                {r.srcs.map((s) => (
                  <p key={s.tid + s.quote} className="mt-2 leading-relaxed">
                    <span className="font-text">「{s.quote}」</span>
                    <Link to={srcLink(s)} className="ml-1 whitespace-nowrap text-cinnabar hover:underline">
                      《{s.title}》卷{cnNumber(s.juan)}
                    </Link>
                  </p>
                ))}
              </details>
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-6 space-y-2 text-sm leading-relaxed text-ink-soft">
        <p>
          <span className="text-ink">神仙圣诞</span>
          的核定、出处与闰月的算法见{' '}
          <Link to="/about#daoli" className="underline underline-offset-2 hover:text-cinnabar">
            关于本站
          </Link>
          。
        </p>
        <p>
          <span className="text-ink">历法</span>
          可查 {MIN_YEAR}–{MAX_YEAR} 年。农历与节气的依据、道历纪年的算法见{' '}
          <Link to="/about#daoli" className="underline underline-offset-2 hover:text-cinnabar">
            关于本站
          </Link>
          。
        </p>
      </div>
    </section>
  );
}

/** 节气盘与当前节气：随所选日期转 */
function TermBox({ n }: { n: number }) {
  const { cur, next, left, isTermDay } = sunAt(n);
  return (
    <figure className="flex shrink-0 items-center gap-4 self-center sm:flex-col sm:gap-2">
      <TermDial n={n} className="w-40 sm:w-56" />
      <figcaption className="text-sm text-ink-soft sm:text-center">
        <span className="font-kai text-lg text-azurite">{isTermDay ? `${cur}交节` : `时在${cur}`}</span>
        <span className="block text-xs">
          距{next} {left} 日
        </span>
      </figcaption>
    </figure>
  );
}

// ---------- 月相、时辰、复制链接 ----------

/** 月相名：按农历日推算（实际的朔望时刻可差一日） */
function phaseName(d: number) {
  if (d === 1) return '朔';
  if (d <= 6) return '蛾眉月';
  if (d <= 8) return '上弦';
  if (d <= 13) return '盈凸月';
  if (d <= 16) return '望';
  if (d <= 21) return '亏凸月';
  if (d <= 23) return '下弦';
  return '残月';
}

/** 月相小图：亮面随农历日由右往左盈亏 */
function MoonIcon({ day }: { day: number }) {
  const th = (2 * Math.PI * (day - 1)) / 29.53;
  const r = 9;
  const rx = Math.abs(Math.cos(th)) * r;
  const waxing = th < Math.PI;
  const crescent = Math.cos(th) > 0; // 亮面不到一半
  // 先画亮的半圆边，再沿明暗界线（半椭圆）回到起点
  const d = waxing
    ? `M12 3A${r} ${r} 0 0 1 12 21A${rx} ${r} 0 0 ${crescent ? 0 : 1} 12 3Z`
    : `M12 3A${r} ${r} 0 0 0 12 21A${rx} ${r} 0 0 ${crescent ? 1 : 0} 12 3Z`;
  return (
    <svg viewBox="0 0 24 24" className="size-5 shrink-0" aria-hidden>
      <circle cx="12" cy="12" r={r} fill="var(--c-ink)" opacity="0.12" stroke="var(--c-line)" />
      {day > 1 && <path d={d} fill="var(--c-gold)" opacity="0.85" />}
    </svg>
  );
}

const SHICHEN = '子丑寅卯辰巳午未申酉戌亥';
/** 此刻的时辰：子时为前一日 23 时至 1 时，每两小时一辰 */
function Shichen() {
  const [h, setH] = useState(() => new Date().getHours());
  useEffect(() => {
    const id = setInterval(() => setH(new Date().getHours()), 60_000);
    return () => clearInterval(id);
  }, []);
  const k = Math.floor(((h + 1) % 24) / 2);
  const from = (k * 2 + 23) % 24;
  return (
    <span title={`${from}–${(from + 2) % 24} 时`}>
      此刻 <span className="font-kai text-base text-ink">{SHICHEN[k]}时</span>
    </span>
  );
}

function CopyDayLink({ n }: { n: number }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}/daoli?d=${fmtYmd(n)}`);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch {
      /* 浏览器不许写剪贴板时不做事 */
    }
  };
  return (
    <button onClick={copy} className="inline-flex items-center gap-1 hover:text-cinnabar" title="复制这一天的网址">
      {done ? <Check className="size-3.5 text-cinnabar" /> : <Link2 className="size-3.5" />}
      {done ? '已复制' : '复制链接'}
    </button>
  );
}

/** 接下来三个本命日：日干支六十日一轮 */
function NextBenming({ gz, now, onSelect }: { gz: number; now: number; onSelect: (n: number) => void }) {
  const first = now + ((gz - dayGzIndex(now) + 60) % 60);
  const days = [first, first + 60, first + 120].filter((n) => n <= MAX_DAY);
  return (
    <ul className="mt-2 divide-y divide-line border-y border-line">
      {days.map((n) => {
        const { y, m, d } = ymdOf(n);
        const l = lunarOf(n);
        return (
          <li key={n}>
            <button onClick={() => onSelect(n)} className="flex w-full items-baseline gap-3 py-1.5 text-left hover:text-cinnabar">
              <span className="tabular-nums">
                {y}年{m}月{d}日
              </span>
              <span className="text-xs text-ink-soft">
                {lunarMonthName(l)}
                {lunarDayName(l.day)}
              </span>
              <span className="ml-auto text-xs text-ink-soft">{daysLeft(n - now)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
