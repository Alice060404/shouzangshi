import { Bar, ResultsSkeleton } from '../components/Skeleton';
import { Select } from '../components/Select';
import { ArrowLeft, ChevronsDownUp, ListTree, Loader2, LocateFixed, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CategoryTree, TextTail, orderGroups, preloadGroup } from '../components/CategoryTree';
import { FinderInput, Hl, findTitles, useFinder, useTitles } from '../components/TitleFinder';
import { Bookshelf } from '../components/Bookshelf';
import { BookCover, FishtailTitle, FishtailRule, Seal, TitleSlip, toneOf } from '../components/Marks';
import { Marked } from '../components/Marked';
import { ScriptureReader } from '../components/ScriptureReader';
import { api } from '../lib/api';
import { BU_ORDER, GROUP_INFO, groupOf } from '../lib/format';
import { HuiziGlyph } from '../components/HuiziGlyph';
import type { Catalog, Huizi, SearchResponse, SearchSort } from '../lib/types';
import { usePersistentState } from '../lib/usePersistentState';
import { readingLink, useProgress, whereIn } from '../lib/reading';
import { foldVariants, loadT2S, qiVariants } from '../lib/variants';
import { useTitle } from '../lib/useTitle';
import { msg, tn, tp, useT } from '../i18n';
import { useItemTr } from '../i18n/data';
import { zhName } from '../i18n/names';

/** 与后端 MAX_OFFSET(500) + 每页 20 对应：最多翻到第 520 卷 */
const MAX_RESULTS = 520;
/** 首屏 20 卷（后端默认），往后每次接 50 卷（后端上限），翻到底部自动接着加载 */
const MORE_SIZE = 50;
/** 检索结果上面列出的相关讳字个数，多的点「全部」到讳字 */
const HUIZI_FIRST = 8;
/** 检索结果上方列出的经名相符的经，最多几部 */
const TITLE_FIRST = 4;

export default function Daozang() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const tr = useT();
  const q = params.get('q') ?? '';
  /** 网址 ?scope=body：只搜正文（不含已标记的注文） */
  const bodyOnly = !!q && params.get('scope') === 'body';
  /** 网址 ?qi=1：「炁、气同搜」（炁 默认不与 气 归一） */
  const qi = !!q && params.get('qi') === '1';
  /** 网址 ?group=洞神部&era=宋：按部类、朝代筛选检索结果 */
  const group = (q && params.get('group')) || null;
  const era = (q && params.get('era')) || null;
  /** 网址 ?text=dz0001：只在这一部经里检索；?sort=canon|vols|chars：排法（默认按相关度） */
  const textFilter = (q && params.get('text')?.toUpperCase()) || null;
  const sortQ = params.get('sort');
  const sort: SearchSort = q && (SORT_KEYS as string[]).includes(sortQ ?? '') ? (sortQ as SearchSort) : 'rel';
  // 网址：/daozang/{编号}/{卷序}，如 /daozang/dz0001/3（编号不区分大小写）
  const route = useParams<{ tid?: string; juan?: string }>();
  const tid = route.tid?.toUpperCase();
  const juanParam = route.juan === undefined ? undefined : Number(route.juan);

  const [catalog, setCatalog] = useState<Catalog | null>(null);
  /** 当前经所在的目录分组与第一卷（取自该经的元数据；目录树按组懒加载，前端没有完整经目） */
  const [meta, setMeta] = useState<{ tid: string; group?: string; first: number } | null>(null);
  const [input, setInput] = useState(q);
  const [search, setSearch] = useState<SearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [treePref, setTreePref] = usePersistentState('dao-tree-open', true);
  // 宽屏开着书影侧栏时暂时收起目录（不改记下的偏好）；这时手动展开就照展开
  const [scanPanel, setScanPanel] = useState(false);
  const [treeForced, setTreeForced] = useState(false);
  useEffect(() => {
    if (!scanPanel) setTreeForced(false);
  }, [scanPanel]);
  const treeOpen = treePref && (!scanPanel || treeForced);
  const setTreeOpen = (open: boolean) => {
    setTreePref(open);
    setTreeForced(open);
  };
  const [mobileTree, setMobileTree] = useState(false);
  /** 「全部收起」：每按一次加一，目录收起所有分组 */
  const [collapseAll, setCollapseAll] = useState(0);
  /** 「定位到当前经」：每按一次加一，目录展开当前经所在的组并滚过去 */
  const [locate, setLocate] = useState(0);
  /** 首页部类卡片：展开目录里的那一组 */
  const [reveal, setReveal] = useState<{ key: string; n: number }>();
  /** 目录栏的「按经名查找」 */
  const [finderQ, setFinderQ] = useState('');
  /** 专注阅读：收起页眉、目录与检索栏，只留正文与工具条（Esc 退出） */
  const [focus, setFocus] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.catalog().then(setCatalog).catch(() => setCatalog({ groups: [], first: null, totals: { texts: 0, volumes: 0, chars: 0 } }));
  }, []);

  useEffect(() => setInput(q), [q]);

  // 讳字里与检索词相关的讳（讳名、神名、字、部件、释义），列在经文结果上面
  const [huizi, setHuizi] = useState<Huizi[]>([]);
  useEffect(() => {
    setHuizi([]);
    if (!q) return;
    let alive = true;
    api
      .huizi({ q: q.trim().slice(0, 32) })
      .then((r) => alive && setHuizi(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [q]);

  useEffect(() => {
    setSearchError('');
    if (!q) {
      setSearch(null);
      return;
    }
    let alive = true;
    setSearching(true);
    api
      .search(q, { bodyOnly, qi, group, era, text: textFilter, sort })
      .then((r) => alive && setSearch(r))
      .catch((e: Error) => {
        if (!alive) return;
        setSearch(null);
        setSearchError(e.message);
      })
      .finally(() => alive && setSearching(false));
    return () => {
      alive = false;
    };
  }, [q, bodyOnly, qi, group, era, textFilter, sort]);

  const canLoadMore =
    !!search && search.results.length < search.total && search.results.length < MAX_RESULTS && !searching;

  const loadMore = () => {
    if (!search || loadingMore) return;
    setLoadingMore(true);
    setSearchError('');
    api
      .search(q, { offset: search.results.length, limit: MORE_SIZE, bodyOnly, qi, group, era, text: textFilter, sort })
      .then((r) =>
        // 只追加到同一次检索的结果上（期间关键词、范围或筛选可能已改变）
        setSearch((s) =>
          s &&
          s.q === r.q &&
          s.scope === r.scope &&
          s.qi === r.qi &&
          s.group === r.group &&
          s.era === r.era &&
          s.text === r.text &&
          s.sort === r.sort
            ? { ...r, results: [...s.results, ...r.results] }
            : s
        )
      )
      .catch((e: Error) => setSearchError(e.message))
      .finally(() => setLoadingMore(false));
  };

  // 「加载更多」进入视野前 400px 就自动接着加载；出错时不自动重试，等读者点按钮
  const moreRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;
  const autoMore = canLoadMore && !loadingMore && !searchError;
  useEffect(() => {
    const el = moreRef.current;
    if (!el || !autoMore) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && loadMoreRef.current(), { rootMargin: '400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [autoMore]);

  // 未选经文时不打开任何经；网址没给卷序时打开该经的第一卷（有卷首时为卷首）
  const activeTid = tid;
  useEffect(() => {
    if (!activeTid) return;
    let alive = true;
    api
      .text(activeTid)
      .then((d) => alive && setMeta({ tid: activeTid, group: groupOf(d), first: d.volumes[0]?.juan_no ?? 1 }))
      .catch(() => alive && setMeta({ tid: activeTid, first: 1 })); // 不存在的经：交给阅读区显示错误
    return () => {
      alive = false;
    };
  }, [activeTid]);
  const metaFor = meta?.tid === activeTid ? meta : undefined;
  // 当前经所在组的经目取到之前，目录栏先放占位：免得目录先收着画出来、随后展开把下面各组往下推
  const [readyGroup, setReadyGroup] = useState<string>();
  const metaGroup = metaFor?.group;
  useEffect(() => {
    if (!metaGroup) return;
    let alive = true;
    preloadGroup(metaGroup)
      .catch(() => {})
      .finally(() => alive && setReadyGroup(metaGroup));
    return () => {
      alive = false;
    };
  }, [metaGroup]);
  // 只在目录第一次画出来之前放占位；之后换读别的经，目录照旧留着（不卸载、不回到顶上），取到新经的组再展开
  const treeShown = useRef(false);
  const treePending = !treeShown.current && (!catalog || (!!tid && (!metaFor || (!!metaGroup && readyGroup !== metaGroup))));
  if (!treePending) treeShown.current = true;
  // 网址没给卷序时：读过的经打开上次读到的那一卷，否则打开第一卷
  const progress = useProgress();
  const savedJuan = progress[tid ?? '']?.juan;
  const activeJuan = tid ? (Number.isInteger(juanParam) ? (juanParam as number) : (savedJuan ?? metaFor?.first)) : undefined;
  const active = activeTid && activeJuan !== undefined ? { tid: activeTid, juan: activeJuan } : undefined;
  // 打开了某卷时标题由阅读器设（经名、卷名）
  useTitle(active ? null : q ? `${tr('检索「{q}」', { q })} · ${tr('道藏')}` : tr('道藏'));
  // 繁→简单字表只在有检索词时加载；加载完再高亮，繁体检索词才能对上简体底稿
  const [t2sReady, setT2sReady] = useState(false);
  useEffect(() => {
    if (q && !t2sReady) loadT2S().then(() => setT2sReady(true));
  }, [q, t2sReady]);
  // 经名或通称与检索词相符的经，列在全文结果上面（搜「道德经」先给出《道德真经》）
  const titles = useTitles(!!q && !tid);
  const titleHits = useMemo(() => {
    if (!titles || !q || textFilter) return null;
    // 异名只存简体：繁体检索词另转一份简体一起比（「道德經」也先给出《道德真经》）
    return findTitles(titles, t2sReady ? [q, foldVariants(q.trim())] : q, TITLE_FIRST);
  }, [titles, q, textFilter, t2sReady]);

  // 高亮用的词：「炁、气同搜」时把每种写法都列上，阅读页里原文的 炁 也会标出
  const terms = useMemo(() => {
    if (!q || !t2sReady) return [];
    const ts = q.split(/\s+/).filter(Boolean);
    return qi ? [...new Set(ts.flatMap(qiVariants))] : ts;
  }, [q, qi, t2sReady]);

  /** body、qi、group、era、text、sort 省略时沿用当前的检索设置；清除检索词时一并去掉 */
  const update = (next: {
    q?: string;
    tid?: string;
    juan?: number;
    body?: boolean;
    qi?: boolean;
    group?: string | null;
    era?: string | null;
    text?: string | null;
    sort?: SearchSort;
  }) => {
    const path = next.tid ? `/daozang/${next.tid.toLowerCase()}/${next.juan ?? 1}` : '/daozang';
    const sp = new URLSearchParams();
    if (next.q) {
      sp.set('q', next.q);
      if (next.body ?? bodyOnly) sp.set('scope', 'body');
      if (next.qi ?? qi) sp.set('qi', '1');
      const g = next.group === undefined ? group : next.group;
      const e = next.era === undefined ? era : next.era;
      if (g) sp.set('group', g);
      if (e) sp.set('era', e);
      const t = next.text === undefined ? textFilter : next.text;
      if (t) sp.set('text', t.toLowerCase());
      const so = next.sort ?? sort;
      if (so !== 'rel') sp.set('sort', so);
    }
    const qs = sp.toString();
    navigate(qs ? `${path}?${qs}` : path);
    setMobileTree(false);
    window.scrollTo({ top: 0 });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    update({ q: input.trim() });
  };

  /** 从目录或查找结果打开一部经：读过的打开上次读到的卷，否则第一卷 */
  const open = (t: string, first: number) => update({ tid: t, juan: progress[t]?.juan ?? first, q });
  const finder = useFinder(finderQ, (t) => open(t.id, t.first_juan), active?.tid);

  useEffect(() => {
    document.documentElement.classList.toggle('focus-mode', focus);
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFocus(false);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.documentElement.classList.remove('focus-mode');
    };
  }, [focus]);
  // 专注阅读只在读经时有效：回到目录或检索结果就退出
  useEffect(() => {
    if (!active) setFocus(false);
  }, [!!active]); // eslint-disable-line react-hooks/exhaustive-deps

  // 「/」跳到全文检索框（输入框里、带修饰键时不管）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      e.preventDefault();
      setFocus(false);
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 目录栏顶上的图标按钮：手机抽屉里 40px 见方，宽屏 32px
  const iconBtn =
    'inline-flex size-10 shrink-0 items-center justify-center rounded text-ink-soft hover:bg-paper hover:text-cinnabar disabled:opacity-40 disabled:hover:bg-transparent md:size-8';
  /** 目录栏（桌面侧栏与手机抽屉共用）：顶上是标题、按钮与经名查找，下面是目录树或查找结果 */
  const sidebar = (close: ReactNode) => (
    <>
      <div className="space-y-2 border-b border-line p-2">
        <div className="flex items-center gap-1 px-1">
          <span className="mr-auto font-kai tracking-widest">{tr('经目')}</span>
          <button
            onClick={() => {
              setFinderQ('');
              setLocate((n) => n + 1);
            }}
            disabled={!active}
            className={iconBtn}
            aria-label={tr('定位到当前经')}
            title={tr('定位到当前经')}
          >
            <LocateFixed className="size-4" />
          </button>
          <button onClick={() => setCollapseAll((n) => n + 1)} className={iconBtn} aria-label={tr('收起全部分类')} title={tr('收起全部分类')}>
            <ChevronsDownUp className="size-4" />
          </button>
          {close}
        </div>
        <FinderInput value={finderQ} onChange={setFinderQ} onKeyDown={finder.onKeyDown} />
      </div>
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {finder.results ??
          (treePending ? (
            <div className="space-y-3 px-1.5 py-3" aria-hidden>
              {Array.from({ length: 12 }, (_, i) => (
                <Bar key={i} className="h-4" style={{ width: `${55 + ((i * 37) % 40)}%` }} />
              ))}
            </div>
          ) : (
          <CategoryTree
            groups={catalog?.groups ?? []}
            activeGroup={metaFor?.group}
            active={active}
            onSelect={open}
            collapseAll={collapseAll}
            locate={locate}
            reveal={reveal}
          />
          ))}
        {/* 目录末尾留白：最后几部经（如「其他」组末）也能滚到目录栏中间 */}
        {!finder.results && !treePending && <div aria-hidden className="h-[40vh]" />}
      </div>
    </>
  );

  return (
    <div className="flex gap-6">
      {/* 左侧：经目（三洞四辅、续道藏、藏外、其他；桌面可折叠；收起后留一条窄栏，点开再展开） */}
      {treeOpen ? (
        <aside
          data-focus-hide
          className="sticky top-20 hidden h-[calc(100vh-7rem)] w-72 shrink-0 flex-col overflow-hidden rounded-md border border-line bg-paper-2 md:flex"
        >
          {sidebar(
            <button onClick={() => setTreeOpen(false)} className={iconBtn} aria-label={tr('收起目录')} title={tr('收起目录')}>
              <PanelLeftClose className="size-4" />
            </button>
          )}
        </aside>
      ) : (
        <button
          data-focus-hide
          onClick={() => setTreeOpen(true)}
          className="sticky top-20 hidden w-9 shrink-0 flex-col items-center gap-2 self-start rounded-md border border-line bg-paper-2 py-3 text-ink-soft hover:border-cinnabar hover:text-cinnabar md:flex"
          aria-label={tr('展开目录')}
          title={tr('展开目录')}
        >
          <PanelLeftOpen className="size-4" />
          <span className="font-kai tracking-widest [writing-mode:vertical-rl]">{tr('经目')}</span>
        </button>
      )}

      {/* 移动端目录抽屉 */}
      {mobileTree && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileTree(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-[min(20rem,88vw)] flex-col bg-paper-2 shadow-xl">
            {sidebar(
              <button onClick={() => setMobileTree(false)} className={iconBtn} aria-label={tr('关闭目录')}>
                <X className="size-5" />
              </button>
            )}
          </aside>
        </div>
      )}

      <section className="min-w-0 flex-1">
        {/* 检索栏 */}
        <div data-focus-hide className="mb-5 flex items-center gap-2">
          <button onClick={() => setMobileTree(true)} className="btn shrink-0 px-2.5 py-1.5 md:hidden" aria-label={tr('打开目录')}>
            <ListTree className="size-4" />
            {tr('目录')}
          </button>
          <form onSubmit={submit} className="relative flex-1" role="search">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-soft" />
            <input
              ref={searchRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={tr('全文检索道藏经文（多个关键词以空格分隔，按 / 跳到这里）')}
              className="field w-full py-2 pr-20 pl-9"
              aria-label={tr('道藏全文检索')}
            />
            {q && (
              <button
                type="button"
                onClick={() => update({ tid, juan: active?.juan })}
                className="absolute top-1/2 right-16 -translate-y-1/2 text-ink-soft hover:text-cinnabar"
                aria-label={tr('清除检索')}
              >
                <X className="size-4" />
              </button>
            )}
            <button
              type="submit"
              className="absolute top-1 right-1 bottom-1 rounded bg-cinnabar px-3 text-sm tracking-widest text-paper hover:opacity-90"
            >
              {tr('检索')}
            </button>
          </form>
        </div>

        {/* 检索结果 */}
        {q && !tid && (
          <div>
            <div className="mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-ink-soft">
              {searching ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                search && (
                  <span>
                    {search.text && (
                      <span className="mr-1 inline-flex items-center gap-1 rounded border border-cinnabar px-1.5 text-cinnabar">
                        {tr('只在《{title}》里', { title: search.textTitle ?? search.text })}
                        <button onClick={() => update({ q, text: null })} aria-label={tr('不限经，检索全部')} title={tr('不限经，检索全部')} className="hover:opacity-70">
                          <X className="size-3.5" />
                        </button>
                      </span>
                    )}
                    {tn('「{q}」共 {n} 卷命中', { q: <span className="text-cinnabar">{q}</span>, n: search.total })}
                    {search.total > search.results.length && tr('，已显示 {n} 卷', { n: search.results.length })}
                    {(group || era) && !search.text && search.all > search.total && (
                      <>
                        {tr('（全部 {n} 卷，', { n: search.all })}
                        <button onClick={() => update({ q, group: null, era: null })} className="underline underline-offset-2 hover:text-cinnabar">
                          {tr('清除筛选')}
                        </button>
                        {tr('）')}
                      </>
                    )}
                  </span>
                )
              )}
              {/* 筛选与「只搜正文」放在一组：窄屏另起一行、靠左，宽屏在右侧 */}
              <span className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
                {search && search.total > 1 && (
                  <Select
                    value={sort}
                    onChange={(v) => update({ q, sort: v })}
                    ariaLabel={tr('结果排法')}
                    className={`rounded border bg-paper-2/50 px-1.5 py-0.5 text-sm hover:border-cinnabar ${
                      sort !== 'rel' ? 'border-cinnabar text-cinnabar' : 'border-line text-ink-soft'
                    }`}
                    options={SORT_KEYS.map((k) => ({ value: k, label: tr(SORT_NAME[k]) }))}
                  />
                )}
                {search && !search.text && (
                  <>
                    <FilterSelect
                      label={msg('部类')}
                      value={group}
                      options={orderGroupKeys(search.facets.groups)}
                      onChange={(v) => update({ q, group: v })}
                    />
                    <FilterSelect label={msg('朝代')} value={era} options={search.facets.eras} onChange={(v) => update({ q, era: v })} />
                  </>
                )}
                <label
                  className="inline-flex cursor-pointer items-center gap-1.5 select-none hover:text-cinnabar"
                  title={tr('不搜注文（小字夹注与整段注）')}
                >
                  <input
                    type="checkbox"
                    checked={bodyOnly}
                    onChange={(e) => update({ q, body: e.target.checked })}
                    className="accent-cinnabar"
                  />
                  {tr('只搜正文')}
                </label>
                <label
                  className="inline-flex cursor-pointer items-center gap-1.5 select-none hover:text-cinnabar"
                  title={tr('「炁」是道教专用字，默认与「气」分开检索；勾选后两种写法一起搜，如搜「元气」也能找到「元炁」')}
                >
                  <input
                    type="checkbox"
                    checked={qi}
                    onChange={(e) => update({ q, qi: e.target.checked })}
                    className="accent-cinnabar"
                  />
                  {tr('炁、气同搜')}
                </label>
              </span>
            </div>
            {titleHits && titleHits.total > 0 && (
              <div className="mb-4 card px-4 py-3">
                <p className="mb-1.5 text-sm text-ink-soft">
                  {tr('经名相符的经 {n} 部', { n: titleHits.total })}
                  {titleHits.total > titleHits.items.length && (
                    <button
                      onClick={() => {
                        setFinderQ(q);
                        setTreeOpen(true);
                        setMobileTree(true);
                      }}
                      className="ml-2 text-cinnabar hover:underline"
                    >
                      {tr('在目录里看全部')}
                    </button>
                  )}
                </p>
                <ul className="divide-y divide-line/60">
                  {titleHits.items.map((it) => {
                    const k = q.trim().toLowerCase();
                    const inTitle = it.title.includes(k) || it.title_t.includes(k);
                    const altHit = inTitle ? undefined : it.alt.find((a) => a.includes(k));
                    return (
                      <li key={it.id}>
                        <button
                          onClick={() => open(it.id, it.first_juan)}
                          className="group block w-full py-2 text-left"
                        >
                          <span className="flex items-baseline gap-2">
                            <span className="min-w-0 truncate font-kai text-lg tracking-title group-hover:text-cinnabar">
                              <Hl text={it.title_t.includes(k) && !it.title.includes(k) ? it.title_t : it.title} q={k} />
                            </span>
                            <TextTail dz={it.dz_no} vols={it.volume_count} />
                          </span>
                          <span className="block truncate text-xs text-ink-soft">
                            {it.group}
                            {altHit && (
                              <>
                                {` · ${tr('又名')} `}
                                <Hl text={altHit} q={k} />
                              </>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {huizi.length > 0 && (
              <div className="mb-4 card px-4 py-3">
                <p className="mb-2 text-sm text-ink-soft">
                  {tr('「讳字」中相关的讳 {n} 个', { n: huizi.length })}
                  {huizi.length > HUIZI_FIRST && (
                    <Link to={`/huizi?q=${encodeURIComponent(q)}`} className="ml-2 text-cinnabar hover:underline">
                      {tr('全部')}
                    </Link>
                  )}
                </p>
                <ul className="flex flex-wrap gap-2">
                  {huizi.slice(0, HUIZI_FIRST).map((h) => (
                    <li key={h.id}>
                      <Link
                        to={`/huizi/${h.id}`}
                        className="flex items-center gap-1.5 rounded border border-line bg-paper px-2 py-1 text-sm hover:border-cinnabar hover:text-cinnabar"
                      >
                        <HuiziGlyph item={h} className="size-6" />
                        {h.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {searchError && (
              <p className="mb-3 rounded-md border border-cinnabar/40 bg-cinnabar/5 px-4 py-3 text-sm text-cinnabar" role="alert">
                {tr(searchError)}
              </p>
            )}
            {searching && !search?.results.length && <ResultsSkeleton />}
            {!searching && search?.results.length === 0 && (
              <p className="rounded-md border border-dashed border-line py-12 text-center text-ink-soft">
                {tr('未检索到相关经文，换个关键词试试，如「清静」「众妙之门」「元始」。')}
              </p>
            )}
            <ul className="hit-list space-y-3">
              {search?.results.map((r) => (
                <li key={`${r.text_id}/${r.juan_no}`} className="relative">
                  {/* 经目信息链接放在卡片按钮之外（按钮内不能嵌套链接），定位到右上角 */}
                  <span className="absolute top-3.5 right-4 z-[1] flex gap-3 text-xs">
                    {!textFilter && (
                      <button
                        onClick={() => update({ q, text: r.text_id })}
                        className="text-ink-soft underline underline-offset-2 hover:text-cinnabar"
                        title={tr('只在这部经里检索')}
                      >
                        {tr('只看此经')}
                      </button>
                    )}
                    <Link
                      to={`/daozang/${r.text_id.toLowerCase()}/info`}
                      className="text-ink-soft underline underline-offset-2 hover:text-cinnabar"
                      title={tr('经目信息：卷目、字数、出处与引用格式')}
                    >
                      {tr('经目信息')}
                    </Link>
                  </span>
                  <button
                    onClick={() => update({ q, tid: r.text_id, juan: r.juan_no })}
                    className="card card-link block w-full px-4 py-3.5 text-left sm:px-5"
                  >
                    <div className={`flex flex-wrap items-baseline gap-x-2 ${textFilter ? 'pr-16' : 'pr-32'}`}>
                      <span className="font-kai text-lg leading-snug">
                        <Marked text={r.titleHl} />
                      </span>
                      <span className="text-sm text-ink-soft">{r.volume_title}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <span className="chip">{[r.bu ?? r.collection, r.lei].filter((x): x is string => !!x).map(zhName).join(' · ')}</span>
                      {r.dz_no != null && <span className="chip tabular-nums">DZ {r.dz_no}</span>}
                      {r.in_notes && (
                        <span className="chip border-cinnabar/50 text-cinnabar" title={tr('命中在小字夹注或整段注里')}>
                          {tr('注文')}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 font-text text-[0.95rem] leading-[1.9] text-ink">
                      <Marked text={r.snippet} />
                    </p>
                  </button>
                </li>
              ))}
            </ul>
            {canLoadMore && (
              <div ref={moreRef} className="mt-4 text-center">
                <button
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="btn px-5 tracking-widest"
                >
                  {loadingMore && <Loader2 className="size-4 animate-spin" />}
                  {tr('加载更多')}
                </button>
              </div>
            )}
            {search && search.total > MAX_RESULTS && search.results.length >= MAX_RESULTS && (
              <p className="mt-4 text-center text-xs text-ink-soft">{tr('最多显示前 {n} 卷，请增加关键词缩小范围', { n: MAX_RESULTS })}</p>
            )}
          </div>
        )}

        {/* 未打开经文、也没有检索时：继续阅读、各部类入口与常读经目 */}
        {!q && !tid && (
          <Landing
            catalog={catalog}
            onReveal={(key) => {
              setFinderQ('');
              setReveal((r) => ({ key, n: (r?.n ?? 0) + 1 }));
              if (window.matchMedia('(min-width: 768px)').matches) setTreeOpen(true);
              else setMobileTree(true);
            }}
          />
        )}

        {/* 阅读区 */}
        {active && (q ? !!tid : true) && (
          <>
            {q && (
              <button
                onClick={() => update({ q })}
                className="mb-3 inline-flex items-center gap-1 text-sm text-ink-soft hover:text-cinnabar"
              >
                <ArrowLeft className="size-4" />
                {tr('返回「{q}」的检索结果', { q })}
              </button>
            )}
            <ScriptureReader
              tid={active.tid}
              juan={active.juan}
              terms={terms}
              onNavigate={(j) => update({ q, tid: active.tid, juan: j })}
              focus={focus}
              onFocusChange={setFocus}
              onScanPanel={setScanPanel}
            />
          </>
        )}
      </section>
    </div>
  );
}

/** 检索结果的排法（网址 ?sort=）；卷数指那部经共几卷，字数指命中那一卷的字数 */
const SORT_KEYS: SearchSort[] = ['rel', 'canon', 'vols', 'chars'];
const SORT_NAME: Record<SearchSort, string> = { rel: msg('按相关度'), canon: msg('按经序'), vols: msg('卷数少的在前'), chars: msg('字数少的在前') };

/** 筛选项的部类次序：三洞四辅、续道藏、藏外、其他，其余在后 */
const GROUP_ORDER: string[] = [...BU_ORDER, '续道藏', '藏外道书', '其他'];
function orderGroupKeys(groups: { key: string; count: number }[]) {
  const rank = (k: string) => (GROUP_ORDER.includes(k) ? GROUP_ORDER.indexOf(k) : GROUP_ORDER.length);
  return [...groups].sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key));
}

/** 检索结果筛选下拉：「全部」+ 各项（括号内为命中卷数；已选项即使为 0 也保留） */
function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | null;
  options: { key: string; count: number }[];
  onChange: (v: string | null) => void;
}) {
  const t = useT();
  const shown = value && !options.some((o) => o.key === value) ? [...options, { key: value, count: 0 }] : options;
  return (
    <Select
      value={value ?? ''}
      onChange={(v) => onChange(v || null)}
      ariaLabel={t('按{label}筛选', { label: t(label) })}
      className={`rounded border bg-paper-2/50 px-1.5 py-0.5 text-sm hover:border-cinnabar ${
        value ? 'border-cinnabar text-cinnabar' : 'border-line text-ink-soft'
      }`}
      options={[
        { value: '', label: t('全部{label}', { label: t(label) }) },
        ...shown.map((o) => ({ value: o.key, label: `${zhName(o.key)}${t('（{x}）', { x: o.count })}` })),
      ]}
    />
  );
}

/** 常读经目：道藏首页列出的几部常见经典（按编号定，经名取本站经目） */
const POPULAR: [string, string][] = [
  ['DZ0664', '道德真经'],
  ['DZ0620', '太上老君说常清静妙经'],
  ['DZ0001', '灵宝无量度人上品妙经'],
  ['DZ0401', '黄庭内景玉经注'],
  ['DZ0670', '南华真经'],
  ['DZ0668', '冲虚至德真经'],
  ['DZ0031', '黄帝阴符经'],
  ['DZ0999', '周易参同契'],
  ['DZ1167', '太上感应篇'],
  ['DZ0010', '高上玉皇本行集经'],
  ['DZ0027', '元始天尊说北方真武妙经'],
  ['DZ0622', '太上玄灵北斗本命延生真经'],
];

/** 道藏首页（未选经、未检索）：继续阅读、三洞四辅各部入口、常读经目 */
function Landing({ catalog, onReveal }: { catalog: Catalog | null; onReveal: (group: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const t = useT();
  const gtr = useItemTr('groups');
  const progress = useProgress();
  const recent = useMemo(() => Object.values(progress).sort((a, b) => b.at - a.at).slice(0, 4), [progress]);
  const groups = catalog ? orderGroups(catalog.groups) : [];
  return (
    <div className="space-y-10">
      <header>
        <div className="flex items-center gap-3">
          <Seal text="藏" size={40} />
          <h1 className="font-kai text-3xl tracking-display">{tp('道藏')}</h1>
        </div>
        <p className="mt-2 text-sm text-ink-soft">
          {catalog && catalog.totals.texts > 0 && (
            <>
              {t('共收经 {a} 部、{b} 卷。', { a: catalog.totals.texts.toLocaleString(), b: catalog.totals.volumes.toLocaleString() })}{' '}
            </>
          )}
          {t('从左侧经目选经，或在上方检索全文；按经名找经，用目录栏顶上的查找框。')}
        </p>
        <FishtailRule className="mt-5" mark={{ text: '藏' }} />
      </header>

      {recent.length > 0 && (
        <section>
          <FishtailTitle className="mb-4">{t('继续阅读')}</FishtailTitle>
          <ul className="thin-scroll flex gap-3 overflow-x-auto pb-2">
            {recent.map((p) => {
              const l = readingLink(p);
              return (
                <li key={p.tid} className="shrink-0">
                  <Link to={l.to} state={l.state} title={`${p.title} ${p.volTitle}`} className="block transition-transform hover:-translate-y-1">
                    <BookCover title={p.title} vol={p.volTitle} tone={toneOf(p.tid)}>
                      {whereIn(p)}
                    </BookCover>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {groups.length > 0 && (
        <section>
          <FishtailTitle className="mb-2">
            {t('三洞四辅')}
          </FishtailTitle>
          <Bookshelf
            groups={groups}
            active={picked}
            onPick={(k) => {
              setPicked(k);
              onReveal(k);
            }}
          />
          {picked && GROUP_INFO[picked] && (
            <div className="card mt-3 px-4 py-3 animate-fade-in" aria-live="polite">
              <p className="flex items-baseline gap-2">
                <span className="font-kai text-lg tracking-title text-cinnabar">{zhName(picked)}</span>
                <span className="text-xs text-ink-soft">{t('{n} 部', { n: groups.find((g) => g.key === picked)?.count ?? 0 })} · {t('已在左侧目录展开')}</span>
              </p>
              <p className="mt-1 text-sm text-ink/90">
                {gtr[picked]?.short ?? GROUP_INFO[picked].short}
                <Link to="/about#groups" className="ml-1 text-xs whitespace-nowrap text-cinnabar hover:underline">
                  {t('详见关于本站')}
                </Link>
              </p>
              <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm">
                <span className="text-ink-soft">{t('代表：')}</span>
                {GROUP_INFO[picked].picks.map(([id, title]) => (
                  <Link key={id} to={`/daozang/${id.toLowerCase()}`} className="font-kai hover:text-cinnabar">
                    《{title}》
                  </Link>
                ))}
              </p>
            </div>
          )}
        </section>
      )}

      <section>
        <FishtailTitle className="mb-4">{t('常读经目')}</FishtailTitle>
        {/* 题签窄：间距挪进链接两侧，点击区宽一些，看上去间距不变 */}
        <ul className="flex flex-wrap items-start gap-y-2.5">
          {POPULAR.map(([id, title]) => (
            <li key={id}>
              <Link to={`/daozang/${id.toLowerCase()}`} title={title} className="block px-[5px] transition-transform hover:-translate-y-1 [&>span]:hover:border-cinnabar">
                <TitleSlip title={title} className="max-h-52" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
