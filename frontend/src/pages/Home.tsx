import { X } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { GlobalSearch } from '../components/Header';
import { ReadingBackup } from '../components/ReadingBackup';
import { BookCover, FishtailTitle, Seal, toneOf, type Pigment } from '../components/Marks';
import daily from '../data/daily.json';
import sectionsData from '../data/sections.json';
import { useLocalized } from '../i18n/data';
import { cnYear, dayGzIndex, daoYear, lunarOf, today } from '../lib/calendar';
import { isFeast, marksOf } from '../lib/daoli';
import { readingLink, removeBookmark, removeProgress, useBookmarks, useProgress, whereIn } from '../lib/reading';
import { useTitle } from '../lib/useTitle';
import { getLang, useLang, useT } from '../i18n';
import { gzText, lunarText, markText, zhName } from '../i18n/calendar';
import { useItemTr } from '../i18n/data';

/** 每日一段：由 npm run daily 据 data/daily/passages.txt 生成，每条都在本站经文里核过，按日序轮流 */
const DAILY = daily.items;

/** 各栏入口：标题与简介读 data/sections.json（与服务器写给搜索引擎的描述共用；其他语言读译本） */
const ENTRIES = (
  [
    ['daozang', '藏', 'cinnabar', 'bai'],
    ['huizi', '讳', 'cinnabar', 'zhu'],
    ['daoshi', '史', 'ochre', 'bai'],
    ['daoli', '历', 'azurite', 'bai'],
    ['audio', '韵', 'malachite', 'zhu'],
  ] as const
).map(([key, seal, color, kind]) => ({ key, to: `/${key}`, seal, color: color as Pigment, kind }));

export default function Home() {
  const t = useT();
  const { sections } = useLocalized('sections', sectionsData);
  useTitle();
  // 英文副题不竖排（横文竖写要侧着读），挪到检索框上方
  const vertical = useLang().lang !== 'en';
  const d = useMemo(() => DAILY[((today() % DAILY.length) + DAILY.length) % DAILY.length], []);
  return (
    <div className="animate-fade-in">
      {/* 扉页：站名竖写靠右，压一方印；左为每日一段的竖签 */}
      <section className="relative overflow-hidden border border-line bg-paper px-5 py-7 sm:px-10 sm:py-10">
        <Luoshu />
        {/* 手机：竖签与站名并排，检索在下；宽屏：竖签、检索、站名三栏，检索居中填满中间 */}
        <div className="relative grid grid-cols-[1fr_auto] items-start gap-x-5 gap-y-7 [grid-template-areas:'slip_title''mid_mid'] sm:gap-x-9 lg:grid-cols-[auto_1fr_auto] lg:items-center lg:[grid-template-areas:'slip_mid_title']">
          <div className="flex flex-row-reverse items-start gap-5 [grid-area:title] sm:gap-9">
            <div className="flex flex-col items-center gap-4">
              <h1 className="font-kai text-5xl leading-none tracking-[0.3em] sm:text-6xl" style={{ writingMode: 'vertical-rl' }}>
                守藏室
              </h1>
              <Seal text="藏" size={44} />
            </div>
            {vertical && (
              <>
                <div className="hidden self-stretch border-l border-line sm:block" />
                <p className="hidden pt-1 font-kai text-base tracking-[0.2em] text-ink-soft sm:block" style={{ writingMode: 'vertical-rl' }}>
                  {t('道藏与道教文化数字典藏')}
                </p>
              </>
            )}
          </div>
          <figure className="flex items-start gap-3 [grid-area:slip]">
            <blockquote
              className="max-h-[17em] border border-line bg-paper-2/70 px-3 py-4 font-kai text-lg leading-[2] tracking-[0.12em] text-ink/90"
              style={{ writingMode: 'vertical-rl' }}
            >
              {d.text}
            </blockquote>
            <figcaption className="pt-1 text-xs text-ink-soft" style={{ writingMode: 'vertical-rl' }}>
              <Link
                to={`/daozang/${d.tid.toLowerCase()}/${d.juan}?q=${encodeURIComponent(d.q)}`}
                title={t('到经中读这一段')}
                className="hover:text-cinnabar"
              >
                {d.title}
                {d.vol && ` · ${d.vol}`}
              </Link>
            </figcaption>
          </figure>
          <div className="flex flex-col items-center gap-4 [grid-area:mid]">
            {!vertical && <p className="text-center font-kai text-lg text-ink-soft">{t('道藏与道教文化数字典藏')}</p>}
            <GlobalSearch large className="w-full max-w-xl" />
            <TodayLine />
          </div>
        </div>
      </section>

      <ReadingShelf />

      <section className="mt-10 grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-5" aria-label={t('栏目')}>
        {ENTRIES.map(({ key, to, seal, color, kind }) => {
          const { title, desc } = sections[key];
          return (
            <Link
              key={to}
              to={to}
              className="group card card-link flex gap-4 p-4 sm:block sm:p-6"
            >
              <Seal text={seal} color={color} kind={kind} size={44} />
              <div>
                <h2 className="font-kai text-xl tracking-title group-hover:text-cinnabar sm:mt-4 sm:text-2xl">{t(title)}</h2>
                <p className="mt-1 text-sm text-ink-soft sm:mt-2">{desc}</p>
              </div>
            </Link>
          );
        })}
      </section>
    </div>
  );
}

/** 今日道历：农历、日干支与当天的斋日、节日，链到道历页 */
function TodayLine() {
  const t = useT();
  const sd = useItemTr('shengdan');
  const n = today();
  const l = lunarOf(n);
  const marks = marksOf(n);
  const feasts = marks.filter(isFeast).map((m) => markText(m, sd));
  const zhi = marks.some((m) => m.kind === 'zhi');
  return (
    <Link
      to="/daoli"
      className="inline-flex flex-wrap items-baseline justify-center gap-x-2 rounded border border-line bg-paper/60 px-4 py-1.5 text-sm text-ink-soft hover:border-cinnabar hover:text-cinnabar"
    >
      <span>
        {t('道历{y}年 {date} · {gd}日', {
          y: getLang() === 'en' ? daoYear(l.year) : cnYear(daoYear(l.year)),
          date: lunarText(l),
          gd: gzText(dayGzIndex(n)),
        })}
      </span>
      {(feasts.length > 0 || zhi) && <span className="text-cinnabar">{[...feasts, ...(zhi ? [zhName('十直斋日')] : [])].join(t('、'))}</span>}
    </Link>
  );
}

/** 继续阅读与书签（只存在本浏览器中，见 lib/reading.ts） */
function ReadingShelf() {
  const t = useT();
  const progress = useProgress();
  const bookmarks = useBookmarks();
  const recent = useMemo(() => Object.values(progress).sort((a, b) => b.at - a.at).slice(0, 6), [progress]);
  if (!recent.length && !bookmarks.length) return null;
  // 只有一栏时铺满整行，条目排成几列，免得半边空着
  const both = recent.length > 0 && bookmarks.length > 0;
  const list = both ? 'space-y-2' : 'grid gap-2 sm:grid-cols-2 lg:grid-cols-3';
  const item = 'group flex items-center gap-2 card px-3 py-2 hover:border-cinnabar';
  const del = 'shrink-0 rounded p-1 text-ink-soft opacity-60 hover:text-cinnabar hover:!opacity-100 focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-70';
  return (
    <section className={`mt-10 grid gap-6 md:gap-8 ${both ? 'md:grid-cols-2' : ''}`}>
      {recent.length > 0 && (
        <div>
          <FishtailTitle className="mb-4">{t('继续阅读')}</FishtailTitle>
          <ul className="thin-scroll flex gap-3 overflow-x-auto pt-2 pr-2 pb-2">
            {recent.map((p) => {
              const l = readingLink(p);
              return (
                <li key={p.tid} className="group relative shrink-0">
                  <Link to={l.to} state={l.state} title={`${p.title} ${p.volTitle}`} className="block transition-transform hover:-translate-y-1">
                    <BookCover title={p.title} vol={p.volTitle} tone={toneOf(p.tid)}>
                      {whereIn(p)}
                    </BookCover>
                  </Link>
                  <button
                    onClick={() => removeProgress(p.tid)}
                    className="absolute -top-1.5 -right-1.5 rounded-full border border-line bg-paper p-0.5 text-ink-soft opacity-80 hover:text-cinnabar sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
                    aria-label={t('从继续阅读中移除《{title}》', { title: p.title })}
                    title={t('移除')}
                  >
                    <X className="size-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {bookmarks.length > 0 && (
        <div>
          <FishtailTitle className="mb-4" sub={t('{n} 条', { n: bookmarks.length })}>
            {t('书签')}
          </FishtailTitle>
          <ul className={`thin-scroll max-h-96 overflow-y-auto ${list}`}>
            {bookmarks.map((b) => {
              const l = readingLink(b);
              return (
                <li key={b.id} className={item}>
                  <Link to={l.to} state={l.state} className="min-w-0 flex-1">
                    <span className="block truncate text-sm">
                      <span className="font-kai text-base group-hover:text-cinnabar">{b.title}</span>
                      <span className="ml-2 text-xs text-ink-soft">{b.volTitle}</span>
                    </span>
                    <span className="block truncate font-text text-sm text-ink/80">{b.excerpt || t('（卷首）')}</span>
                  </Link>
                  <button onClick={() => removeBookmark(b.id)} className={del} aria-label={t('删除书签')} title={t('删除书签')}>
                    <X className="size-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <ReadingBackup className={`-mt-3 ${both ? 'md:col-span-2' : ''}`} />
    </section>
  );
}

/** 洛书点阵：戴九履一，左三右七，二四为肩，六八为足。奇数白圈、偶数黑点，作扉页底纹 */
function Luoshu() {
  const grid = [
    [4, 9, 2],
    [3, 5, 7],
    [8, 1, 6],
  ];
  return (
    <svg viewBox="0 0 300 300" className="pointer-events-none absolute -bottom-12 -left-12 size-80 text-ink opacity-[0.07]" aria-hidden>
      {grid.flatMap((row, r) =>
        row.flatMap((n, c) =>
          Array.from({ length: n }, (_, i) => {
            const a = (i / n) * Math.PI * 2 - Math.PI / 2;
            const rr = n === 1 ? 0 : 10 + n * 1.6;
            const x = 60 + c * 90 + rr * Math.cos(a);
            const y = 60 + r * 90 + rr * Math.sin(a);
            return n % 2 ? (
              <circle key={`${r}${c}${i}`} cx={x} cy={y} r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
            ) : (
              <circle key={`${r}${c}${i}`} cx={x} cy={y} r="4.5" fill="currentColor" />
            );
          }),
        ),
      )}
    </svg>
  );
}
