import { PageHeader } from '../components/PageHeader';
import { AudioLines, BookOpen, ChevronDown, ExternalLink, History, Play, Search, SkipBack, SkipForward, SlidersHorizontal, Sparkles, Star, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { FishtailTitle } from '../components/Marks';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useBiliPlayer } from '../contexts/BiliPlayer';
import { BILI_AUDIOS, BILI_CATEGORIES, facet, textIdOf, videoUrl, type BiliAudioItem } from '../data/bili-audio';
import { toggleFav, useAudioPrefs } from '../lib/audioPrefs';
import { today } from '../lib/calendar';
import { marksOf } from '../lib/daoli';
import { formatTime } from '../lib/format';
import { useMedia } from '../lib/useMedia';
import { useTitle } from '../lib/useTitle';
import sectionsData from '../data/sections.json';
import { useItemTr, useLocalized, type ItemTr } from '../i18n/data';
import { markText } from '../i18n/calendar';
import { zhName } from '../i18n/names';
import { msg, t, tp, useT } from '../i18n';

const PLACES = facet('place');
const YUNS = facet('yun');
const CAT_ORDER = new Map(BILI_CATEGORIES.map((c, i) => [c, i]));

/** 时长筛选：念诵一段的短曲、一坛功课、整部经 */
const LENS: [value: string, label: string, test: (sec: number) => boolean][] = [
  ['short', msg('15 分钟以内'), (s) => s <= 15 * 60],
  ['mid', msg('15–45 分钟'), (s) => s > 15 * 60 && s <= 45 * 60],
  ['long', msg('45 分钟以上'), (s) => s > 45 * 60],
];

/** 筛选写进网址（可转发），也存在本浏览器里，下次直接进道韵页时照旧 */
const FILTER_KEYS = ['cat', 'place', 'yun', 'len', 'fav'] as const;
const FILTER_STORE = 'dao.audio.filters';

/** 今日一曲：今天是神仙圣诞、道韵里有这位的宝诰，就推它；否则按日子在全部曲目里轮换 */
function todayPick(sd: ItemTr): { item: BiliAudioItem; why: string } {
  const n = today();
  for (const m of marksOf(n)) {
    if (m.kind !== 'shengdan' || !m.item) continue;
    const hits = BILI_AUDIOS.filter((x) => x.shengdan?.includes(m.item!.id));
    if (hits.length) return { item: hits[((n % hits.length) + hits.length) % hits.length], why: t('今日{x}', { x: markText(m, sd) }) };
  }
  return { item: BILI_AUDIOS[((n % BILI_AUDIOS.length) + BILI_AUDIOS.length) % BILI_AUDIOS.length], why: '' };
}

/** 一行小字：宫观 · 韵腔 · 投稿者；手机上只留宫观、韵腔（没有才写投稿者），分段显示时不重复分类 */
function metaOf(x: BiliAudioItem, wide: boolean, grouped: boolean) {
  const place = x.place && zhName(x.place);
  const yun = x.yun && zhName(x.yun);
  if (!wide) return [place, yun].filter(Boolean).join(' · ') || x.uploader;
  return [grouped ? null : t(x.category), place, yun, x.uploader].filter(Boolean).join(' · ');
}

/** 展开的曲目：宽屏留一个 16:9 占位框给播放器（播放器本身在 BiliPlayer 里，换页不断），下面是出处、同组对照与原经 */
/** 占位框卸载时（收起、离开道韵页）ref 回调传 null，播放器就缩到角落 */
function Panel({ item, wide, queue }: { item: BiliAudioItem; wide: boolean; queue: BiliAudioItem[] }) {
  const { setSlot, prev, next, step, play, current } = useBiliPlayer();
  const t = useT();
  const atr = useItemTr('bili-audio');
  // 同一种功课（如早课）在别的宫观、韵腔的录音，可换着听、对照
  const peers = useMemo(
    () => (item.compare?.length ? BILI_AUDIOS.filter((x) => x.id !== item.id && x.compare?.some((g) => item.compare!.includes(g))) : []),
    [item]
  );
  const stepBtn = 'inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-xs text-ink-soft hover:border-malachite hover:text-malachite disabled:opacity-40';
  return (
    <div className="animate-fade-in space-y-4 border-t border-dashed border-line px-4 py-4 sm:px-6">
      {wide ? (
        <>
          <div ref={setSlot} className="aspect-video w-full rounded-md border border-line bg-ink/10" />
          {(prev || next) && current?.id === item.id && (
            <div className="flex items-center justify-between gap-2">
              <button onClick={() => step(-1)} disabled={!prev} className={stepBtn} title={prev?.title}>
                <SkipBack className="size-3.5" />
                {t('上一首')}
                {prev && <span className="max-w-48 truncate font-kai">{t('：')}{prev.title}</span>}
              </button>
              <button onClick={() => step(1)} disabled={!next} className={stepBtn} title={next?.title}>
                {t('下一首')}
                {next && <span className="max-w-48 truncate font-kai">{t('：')}{next.title}</span>}
                <SkipForward className="size-3.5" />
              </button>
            </div>
          )}
        </>
      ) : (
        <p className="text-xs text-ink-soft">{t('正在页面底部的小窗播放，翻到别的页面也不会停。')}</p>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded border border-line/80 bg-paper-2/60 px-3 py-2 text-xs text-ink-soft">
        <span>
          {t('投稿出处：')}
          <a href={item.uploaderUrl} target="_blank" rel="noopener noreferrer" className="text-ink underline underline-offset-2 hover:text-cinnabar">
            {item.uploader}
          </a>
          <span className="ml-1">{t('（{x}）', { x: t(item.uploaderTag) })}</span>
        </span>
        {item.origin && (
          <span>
            {t('最初出处：')}
            {item.origin.url ? (
              <a href={item.origin.url} target="_blank" rel="noopener noreferrer" className="text-ink underline underline-offset-2 hover:text-cinnabar">
                {item.origin.name}
              </a>
            ) : (
              <span className="text-ink">{item.origin.name}</span>
            )}
          </span>
        )}
        <a href={videoUrl(item)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-cinnabar">
          {t('原视频：')}
          {item.biliTitle}
          <ExternalLink className="size-3.5 shrink-0" />
        </a>
      </div>

      <p className="text-sm text-ink-soft">{atr[item.id]?.intro ?? item.intro}</p>

      {peers.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs text-ink-soft">{t('同是{x}，别的宫观、韵腔：', { x: item.compare!.map((c) => t(c)).join(t('、')) })}</p>
          <div className="flex flex-wrap gap-2">
            {peers.map((x) => (
              <button
                key={x.id}
                onClick={() => play(x, queue)}
                className="rounded border border-line px-2.5 py-1 text-left text-xs hover:border-malachite hover:text-malachite"
              >
                <span className="font-kai text-sm">{x.place ? zhName(x.place) : x.title}</span>
                <span className="ml-1.5 text-ink-soft">
                  {[x.yun && zhName(x.yun), formatTime(x.duration)].filter(Boolean).join(' · ')}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {item.sourceText && (
        <Link
          to={item.sourceText.to}
          className="inline-flex items-center gap-1.5 text-sm text-ink-soft underline underline-offset-4 hover:text-cinnabar"
          title={t('打开经文，播放器缩到角落继续播放')}
        >
          <BookOpen className="size-4" />
          {t('读原经《{title}》{juan}（边听边读）', { title: item.sourceText.title, juan: item.sourceText.juan ?? '' })}
        </Link>
      )}
    </div>
  );
}

export default function AudioPage() {
  const t = useT();
  const { sections } = useLocalized('sections', sectionsData);
  useTitle(t('道韵'));
  const player = useBiliPlayer();
  const wide = useMedia('(min-width: 640px)');
  const { heard, fav } = useAudioPrefs();
  const [params, setParams] = useSearchParams();
  const idParam = params.get('id');
  const textParam = params.get('text')?.toUpperCase() ?? null;
  const category = params.get('cat') ?? '全部';
  const place = params.get('place') ?? '';
  const yun = params.get('yun') ?? '';
  const len = params.get('len') ?? '';
  const onlyFav = params.get('fav') === '1';
  const [query, setQuery] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const active = player.current?.id ?? null;
  const sd = useItemTr('shengdan');
  const pick = useMemo(() => todayPick(sd), [t, sd]); // 换语言时「今日某某圣诞」跟着换

  const setParam = (key: string, value: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (value) n.set(key, value);
        else n.delete(key);
        return n;
      },
      { replace: true }
    );

  // 进道韵页时网址里没带筛选（也不是打开某一首、某部经的录音）：用上次的筛选
  useEffect(() => {
    if (idParam || textParam || FILTER_KEYS.some((k) => params.has(k))) return;
    let saved: Record<string, string> = {};
    try {
      saved = JSON.parse(localStorage.getItem(FILTER_STORE) ?? '{}');
    } catch {
      /* 坏数据当没有 */
    }
    const keep = FILTER_KEYS.filter((k) => typeof saved[k] === 'string' && saved[k]);
    if (keep.length)
      setParams(
        (p) => {
          const n = new URLSearchParams(p);
          for (const k of keep) n.set(k, saved[k]);
          return n;
        },
        { replace: true }
      );
    // 只在进页时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 筛选一变就存下
  const filterKey = FILTER_KEYS.map((k) => params.get(k) ?? '').join('|');
  useEffect(() => {
    try {
      localStorage.setItem(FILTER_STORE, JSON.stringify(Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? '']))));
    } catch {
      /* 存不了就算了 */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey]);

  // 网址 ?id=B04：打开这一首并滚到它（从阅读页、转发的链接进来，或小窗里换了上一首、下一首）
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!idParam) return;
    const item = BILI_AUDIOS.find((x) => x.id === idParam);
    if (!item) return;
    if (player.current?.id !== item.id) player.play(item, filtered);
    if (scrolledFor.current !== idParam) {
      scrolledFor.current = idParam;
      requestAnimationFrame(() => document.getElementById(`a-${item.id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    }
    // 只在网址变化时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idParam]);

  // 播放器里换了曲目（如从小窗点回来、上一首下一首）：网址跟着改，复制网址即可转发这一首
  useEffect(() => {
    if (active && active !== idParam) setParam('id', active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const textTitle = textParam ? BILI_AUDIOS.find((x) => textIdOf(x) === textParam)?.sourceText?.title : null;
  const lenTest = LENS.find(([v]) => v === len)?.[2];

  const base = useMemo(
    () =>
      BILI_AUDIOS.filter(
        (x) =>
          (!textParam || textIdOf(x) === textParam) &&
          (!place || x.place === place) &&
          (!yun || x.yun === yun) &&
          (!lenTest || lenTest(x.duration)) &&
          (!onlyFav || fav.includes(x.id))
      ),
    [textParam, place, yun, lenTest, onlyFav, fav]
  );
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of base) m.set(x.category, (m.get(x.category) ?? 0) + 1);
    return m;
  }, [base]);
  // 按分类的次序排（「全部」时分段显示，上一首、下一首也照这个次序）
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return base
      .filter((x) => {
        if (category !== '全部' && x.category !== category) return false;
        if (!q) return true;
        return `${x.title} ${x.biliTitle} ${x.uploader} ${x.place ?? ''} ${x.yun ?? ''} ${x.intro}`.toLowerCase().includes(q);
      })
      .sort((a, b) => (CAT_ORDER.get(a.category) ?? 99) - (CAT_ORDER.get(b.category) ?? 99));
  }, [base, category, query]);
  const grouped = category === '全部' && !query.trim();

  const recent = useMemo(
    () =>
      [...heard]
        .reverse()
        .map((id) => BILI_AUDIOS.find((x) => x.id === id))
        .filter((x): x is BiliAudioItem => !!x)
        .slice(0, 5),
    [heard]
  );

  const toggle = (item: BiliAudioItem, queue: BiliAudioItem[] = filtered) => {
    if (active === item.id) {
      player.close();
      setParam('id', null);
    } else {
      player.play(item, queue);
      setParam('id', item.id);
    }
  };

  const moreCount = [place, yun, len, onlyFav].filter(Boolean).length;
  const anyFilter = category !== '全部' || moreCount > 0 || query || textParam;
  const clearAll = () => {
    setQuery('');
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        for (const k of [...FILTER_KEYS, 'text']) n.delete(k);
        return n;
      },
      { replace: true }
    );
  };

  const chip = (on: boolean) =>
    `shrink-0 rounded-full border px-3 py-1 text-sm transition-colors ${
      on ? 'border-malachite bg-malachite/10 text-malachite' : 'border-line text-ink-soft hover:border-malachite hover:text-malachite'
    }`;
  const select = 'field py-1.5 pr-8 pl-3 text-sm';
  const showMore = wide || moreOpen;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader seal={{ text: '韵', kind: 'zhu', color: 'malachite' }} title={tp('道韵')} desc={sections.audio.desc} />

      {/* 今日一曲 · 最近听过 */}
      <div className={`mb-8 grid grid-cols-1 gap-3 ${recent.length ? 'sm:grid-cols-2' : ''}`}>
        <div className="card flex min-w-0 items-center gap-3 px-4 py-3">
          <Sparkles className="size-5 shrink-0 text-malachite" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-ink-soft">{t('今日一曲')}{pick.why && <span className="ml-1.5 text-malachite">{pick.why}</span>}</p>
            <p className="truncate font-kai text-lg">{pick.item.title}</p>
            <p className="truncate text-xs text-ink-soft">
              {[t(pick.item.category), pick.item.place && zhName(pick.item.place), formatTime(pick.item.duration)].filter(Boolean).join(' · ')}
            </p>
          </div>
          <button onClick={() => toggle(pick.item)} className="btn btn-sm shrink-0" aria-label={`${active === pick.item.id ? t('收起') : t('收听')} ${pick.item.title}`}>
            {active === pick.item.id ? <AudioLines className="size-4" /> : <Play className="size-4" />}
            {active === pick.item.id ? t('正在播放') : t('收听')}
          </button>
        </div>
        {recent.length > 0 && (
          <div className="card min-w-0 px-4 py-3">
            <p className="mb-1.5 flex items-center gap-1 text-xs text-ink-soft">
              <History className="size-3.5" aria-hidden />
              {t('最近听过')}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {recent.map((x) => (
                <button
                  key={x.id}
                  onClick={() => toggle(x, recent)}
                  className={`max-w-full truncate rounded border px-2 py-0.5 font-kai text-sm transition-colors ${
                    active === x.id ? 'border-malachite text-malachite' : 'border-line hover:border-malachite hover:text-malachite'
                  }`}
                  title={x.title}
                >
                  {x.title}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <section className="mb-12">
        <FishtailTitle color="malachite" sub={`${t('{n} 选', { n: BILI_AUDIOS.length })} · ${t('哔哩哔哩')}`} className="mb-4">
          {t('道韵选辑')}
        </FishtailTitle>

        {textParam && (
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <span>{t('只看《{title}》的录音', { title: textTitle ?? textParam })}</span>
            <button onClick={() => setParam('text', null)} className="inline-flex items-center gap-0.5 text-ink-soft underline underline-offset-2 hover:text-cinnabar">
              <X className="size-3.5" />
              {t('看全部')}
            </button>
          </p>
        )}

        {/* 分类：手机上一行横滑 */}
        <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0" role="group" aria-label={t('按类筛选')}>
          <button onClick={() => setParam('cat', null)} aria-pressed={category === '全部'} className={chip(category === '全部')}>
            {t('全部')} {base.length}
          </button>
          {BILI_CATEGORIES.map((cat) => (
            <button
              key={cat}
              onClick={() => setParam('cat', cat)}
              aria-pressed={category === cat}
              className={chip(category === cat)}
              disabled={!counts.get(cat) && category !== cat}
            >
              {t(cat)} {counts.get(cat) ?? 0}
            </button>
          ))}
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-2">
          {showMore && (
            <>
              <select value={place} onChange={(e) => setParam('place', e.target.value)} aria-label={t('按宫观筛选')} className={select}>
                <option value="">{t('宫观：不限')}</option>
                {PLACES.map(([v, n]) => (
                  <option key={v} value={v}>
                    {zhName(v)}{t('（{x}）', { x: n })}
                  </option>
                ))}
              </select>
              <select value={yun} onChange={(e) => setParam('yun', e.target.value)} aria-label={t('按韵腔筛选')} className={select}>
                <option value="">{t('韵腔：不限')}</option>
                {YUNS.map(([v, n]) => (
                  <option key={v} value={v}>
                    {zhName(v)}{t('（{x}）', { x: n })}
                  </option>
                ))}
              </select>
              <select value={len} onChange={(e) => setParam('len', e.target.value)} aria-label={t('按时长筛选')} className={select}>
                <option value="">{t('时长：不限')}</option>
                {LENS.map(([v, label]) => (
                  <option key={v} value={v}>
                    {t(label)}
                  </option>
                ))}
              </select>
              <button onClick={() => setParam('fav', onlyFav ? null : '1')} aria-pressed={onlyFav} className={`${chip(onlyFav)} inline-flex items-center gap-1`}>
                <Star className={`size-3.5 ${onlyFav ? 'fill-current' : ''}`} />
                {t('收藏')} {fav.length}
              </button>
            </>
          )}
          <label className="relative block min-w-0 flex-1 sm:ml-auto sm:w-56 sm:flex-none">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-soft" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('筛选曲目、宫观或流派…')}
              aria-label={t('筛选道韵曲目')}
              className="field w-full py-1.5 pr-3 pl-9 text-sm"
            />
          </label>
          {!wide && (
            <button onClick={() => setMoreOpen(!moreOpen)} aria-expanded={moreOpen} className={`${chip(moreCount > 0)} inline-flex items-center gap-1`}>
              <SlidersHorizontal className="size-3.5" />
              {t('筛选')}
              {moreCount > 0 && ` ${moreCount}`}
            </button>
          )}
        </div>

        <ul className="divide-y divide-line overflow-hidden card">
          {filtered.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-ink-soft">
              {onlyFav && !fav.length ? t('还没有收藏的曲目。点曲目右边的星号收藏。') : t('没有符合条件的曲目。')}
              {anyFilter && (
                <button onClick={clearAll} className="ml-2 underline underline-offset-2 hover:text-cinnabar">
                  {t('清除筛选')}
                </button>
              )}
            </li>
          )}
          {filtered.map((item, i) => {
            const isOpen = active === item.id;
            const isFav = fav.includes(item.id);
            const wasHeard = heard.includes(item.id);
            const head = grouped && item.category !== filtered[i - 1]?.category;
            return (
              <Fragment key={item.id}>
                {head && (
                  <li className="bg-paper-2/60 px-4 py-1.5 font-kai text-sm tracking-widest text-malachite" role="presentation">
                    {t(item.category)}
                    <span className="ml-2 text-xs text-ink-soft">{counts.get(item.category)}</span>
                  </li>
                )}
                <li id={`a-${item.id}`} className="scroll-mt-20">
                  <div className={`flex items-center transition-colors hover:bg-paper-2/60 ${isOpen ? 'bg-malachite/5' : ''}`}>
                    <button onClick={() => toggle(item)} aria-expanded={isOpen} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left">
                      <span
                        className={`grid size-9 shrink-0 place-items-center rounded-full border transition-colors ${
                          isOpen ? 'border-malachite bg-malachite text-paper' : 'border-line text-ink-soft'
                        }`}
                        aria-hidden
                      >
                        {isOpen ? <AudioLines className="size-4" /> : <Play className="ml-0.5 size-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block font-kai text-base leading-snug sm:truncate sm:text-lg ${isOpen ? 'text-malachite' : wasHeard ? 'text-ink-soft' : ''}`}
                        >
                          {item.title}
                        </span>
                        <span className="block truncate text-xs text-ink-soft">
                          {metaOf(item, wide, grouped)}
                          {wasHeard && !isOpen && <span className="ml-2 text-malachite">{t('听过')}</span>}
                        </span>
                      </span>
                      <span className="text-xs text-ink-soft tabular-nums">{formatTime(item.duration)}</span>
                      <ChevronDown className={`size-4 shrink-0 text-ink-soft transition-transform max-sm:hidden ${isOpen ? 'rotate-180' : ''}`} />
                    </button>
                    <button
                      onClick={() => toggleFav(item.id)}
                      aria-pressed={isFav}
                      aria-label={`${isFav ? t('取消收藏') : t('收藏')} ${item.title}`}
                      title={isFav ? t('取消收藏') : t('收藏（只存在本浏览器里）')}
                      className="mr-2 grid size-9 shrink-0 place-items-center rounded-full text-ink-soft hover:text-gold"
                    >
                      <Star className={`size-4 ${isFav ? 'fill-gold text-gold' : ''}`} />
                    </button>
                  </div>
                  {isOpen && <Panel item={item} wide={wide} queue={filtered} />}
                </li>
              </Fragment>
            );
          })}
        </ul>
        <p className="mt-2 text-xs text-ink-soft">
          {t('「听过」与收藏只存在本浏览器里。')}
          <Link to="/about#audio" className="underline underline-offset-2 hover:text-cinnabar">
            {t('选曲与出处说明')}
          </Link>
        </p>
      </section>
    </div>
  );
}
