import { GlyphGridSkeleton } from '../components/Skeleton';
import { PageHeader } from '../components/PageHeader';
import { FishtailTitle } from '../components/Marks';
import { BookOpenText, ChevronDown, Download, Search, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { HuiziGlyphs } from '../components/HuiziGlyph';
import { HuiziModal } from '../components/HuiziModal';
import { api } from '../lib/api';
import type { Huizi, HuiziCategory, HuiziText } from '../lib/types';
import { useDebounced } from '../lib/usePersistentState';
import { useScrollMemory } from '../lib/useScrollMemory';
import { useTitle } from '../lib/useTitle';
import { useMedia } from '../lib/useMedia';
import { tn, tp, useT } from '../i18n';

export default function HuiziPage() {
  const tr = useT();
  useTitle(tr('讳字'));
  const [cats, setCats] = useState<HuiziCategory[]>([]);
  // 分类与搜索词放在网址里（?category=雷部天罡&q=鬼）：从讳字信息页返回时还在原处，也能把某一类的链接发给别人
  const [params, setParams] = useSearchParams();
  const tag = params.get('category') || '全部';
  const [q, setQ] = useState(params.get('q') ?? '');
  const dq = useDebounced(q.trim(), 250);
  const setTag = (t: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (t === '全部') n.delete('category');
        else n.set('category', t);
        return n;
      },
      { replace: true }
    );
  // 输入停下后把搜索词写进网址；网址变了（如浏览器后退）时搜索框跟着变
  useEffect(() => {
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (dq) n.set('q', dq);
        else n.delete('q');
        return n.toString() === p.toString() ? p : n;
      },
      { replace: true }
    );
  }, [dq, setParams]);
  const urlQ = params.get('q') ?? '';
  useEffect(() => setQ((cur) => (cur.trim() === urlQ ? cur : urlQ)), [urlQ]);
  // 按出处经（?text=DZ0219）：只列这部经里有的讳——经文中所见或出处引到的
  const text = params.get('text')?.toUpperCase() || null;
  const setText = (t: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (t) n.set('text', t);
        else n.delete('text');
        return n;
      },
      { replace: true }
    );
  const [texts, setTexts] = useState<HuiziText[] | null>(null);
  const [items, setItems] = useState<Huizi[] | null>(null);
  // 打开的讳字详情也记在网址里（?open=hz-001）：点「讳字信息」再返回时，详情仍开着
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
  const [extra, setExtra] = useState<Huizi | null>(null);
  const listed = openId ? items?.find((h) => h.id === openId) : undefined;
  const active = openId ? (listed ?? (extra?.id === openId ? extra : null)) : null;
  // 打开的讳不在当前列表里（如搜索词已改）时单独取
  useEffect(() => {
    if (!openId || !items || listed) return;
    let alive = true;
    api
      .huiziOne(openId)
      .then((d) => alive && setExtra(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [openId, items, listed]);
  const root = useRef<HTMLDivElement>(null);
  useScrollMemory(items !== null, root);

  useEffect(() => {
    api
      .huiziCategories()
      .then(setCats)
      .catch(() => {});
  }, []);

  useEffect(() => {
    let alive = true;
    api
      .huizi({ category: tag === '全部' ? undefined : tag, q: dq || undefined, text: text ?? undefined })
      .then((r) => alive && setItems(r))
      .catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, [tag, dq, text]);

  // 经的列表：选过一部经、或打开选经框时才取
  const loadTexts = useCallback(() => {
    if (!texts) api.huiziTexts().then(setTexts).catch(() => setTexts([]));
  }, [texts]);
  useEffect(() => {
    if (text) loadTexts();
  }, [text, loadTexts]);
  const textMeta = text ? texts?.find((t) => t.text_id === text) : undefined;
  // 选了经时，分类按钮上的数字是这部经里各类的讳数（不随搜索词变，与不选经时一样）
  const [inText, setInText] = useState<Huizi[] | null>(null);
  useEffect(() => {
    setInText(null);
    if (!text) return;
    let alive = true;
    api
      .huizi({ text })
      .then((r) => alive && setInText(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [text]);
  const tabs = useMemo(() => {
    const list = text
      ? cats.map((c) => ({ category: c.category, count: inText ? inText.filter((h) => h.category === c.category).length : null }))
      : cats.map((c) => ({ category: c.category, count: c.count as number | null }));
    const total = list.every((c) => c.count != null) ? list.reduce((a, c) => a + (c.count ?? 0), 0) : null;
    return [{ category: '全部', count: total }, ...list];
  }, [text, cats, inText]);

  const note = cats.find((c) => c.category === tag)?.note;

  // 部件筛选（?part=鬼）：按各讳记下的结构（IDS）里出现的部件，在当前列表上再筛
  const part = params.get('part');
  const setPart = (c: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (c) n.set('part', c);
        else n.delete('part');
        return n;
      },
      { replace: true }
    );
  const shown = useMemo(() => (items && part ? items.filter((h) => partsOf(h).has(part)) : items), [items, part]);
  const common = useMemo(() => commonParts(items ?? []), [items]);
  // 换了分类后选中的部件可能不在常见部件里，仍列出来，好取消
  const parts: [string, number][] = part && !common.some(([c]) => c === part) ? [...common, [part, shown?.length ?? 0]] : common;
  // 手机上部件只先露几个（不然第一屏全是按钮，看不到讳字），其余点「更多部件」展开；选中的那个总在
  const wideParts = useMedia('(min-width: 640px)');
  const [allParts, setAllParts] = useState(false);
  const partsShown =
    wideParts || allParts || parts.length <= PARTS_FIRST
      ? parts
      : [...parts.slice(0, PARTS_FIRST), ...parts.slice(PARTS_FIRST).filter(([c]) => c === part)];
  const grouped = tag === '全部' && !dq && !part && !text && cats.length > 0;
  // 卡片逐张淡入只在初次进来时播一回；之后换分类、搜索、筛部件都是常用操作，直接出来
  const entered = useRef(false);
  const loaded = shown !== null;
  useEffect(() => {
    if (!loaded) return;
    const id = setTimeout(() => (entered.current = true), 800);
    return () => clearTimeout(id);
  }, [loaded]);
  const stagger = !entered.current;
  // 详情框里翻看的顺序 = 页面上排的顺序
  const order = useMemo(() => {
    if (!shown) return [];
    if (!grouped) return shown;
    return cats.flatMap((c) => shown.filter((h) => h.category === c.category));
  }, [shown, grouped, cats]);
  const at = active ? order.findIndex((h) => h.id === active.id) : -1;
  const nav =
    at >= 0
      ? {
          pos: `${at + 1} / ${order.length}`,
          onPrev: at > 0 ? () => setOpen(order[at - 1].id) : undefined,
          onNext: at < order.length - 1 ? () => setOpen(order[at + 1].id) : undefined,
        }
      : undefined;

  return (
    <div ref={root}>
      <PageHeader
        seal={{ text: '讳', kind: 'zhu' }}
        title={tp('讳字')}
        desc={
          <>
            {tn('讳字是道门符箓、科仪中代表神真的秘字。{link}', {
              link: (
                <Link to="/about#huizi" className="underline underline-offset-2 hover:text-cinnabar">
                  {tr('关于本站')}
                </Link>
              ),
            })}
          </>
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={tr('分类筛选')}>
          {tabs.map(({ category: t, count }) => (
            <button
              key={t}
              role="tab"
              aria-selected={tag === t}
              onClick={() => setTag(t)}
              /* 签条（index.css 的 tag）；手机上高 44，手指好点 */
              className={`tag min-h-11 font-kai text-base tracking-widest sm:min-h-0 ${count || tag === t ? '' : 'text-ink-soft'}`}
            >
              {t === '全部' ? tr('全部') : t}
              <span className={`ml-1 font-sans text-xs tracking-normal tabular-nums ${tag === t ? 'text-cinnabar' : 'text-ink-soft'}`}>{count ?? '…'}</span>
            </button>
          ))}
        </div>
        <TextPicker texts={texts} value={text} onOpen={loadTexts} onPick={setText} />
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-soft" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr('按讳名、神名、字或部件搜索')}
            className="field w-full py-1.5 pr-3 pl-9 text-sm"
            aria-label={tr('搜索讳字')}
          />
        </div>
      </div>

      {parts.length > 0 && (
        <div className="-mt-3 mb-5 flex flex-wrap items-center gap-1.5 text-sm" role="group" aria-label={tr('按部件筛选')}>
          <span className="mr-1 text-xs text-ink-soft">{tr('按部件：')}</span>
          {partsShown.map(([c, n]) => (
            <button
              key={c}
              onClick={() => setPart(part === c ? null : c)}
              aria-pressed={part === c}
              title={tr('结构里含「{c}」的讳，{n} 个', { c, n })}
              className={`chip inline-flex min-h-11 min-w-11 items-center justify-center font-kai text-base sm:min-h-0 sm:min-w-0 ${part === c ? 'border-cinnabar text-cinnabar' : 'hover:border-cinnabar hover:text-cinnabar'}`}
            >
              {c}
              <span className="ml-0.5 font-sans text-xs text-ink-soft tabular-nums">{n}</span>
            </button>
          ))}
          {!wideParts && parts.length > PARTS_FIRST && (
            <button
              onClick={() => setAllParts(!allParts)}
              aria-expanded={allParts}
              className="inline-flex min-h-11 items-center gap-0.5 px-2 text-xs text-ink-soft hover:text-cinnabar"
            >
              {allParts ? tr('收起') : tr('更多部件（{n}）', { n: parts.length - PARTS_FIRST })}
              <ChevronDown className={`size-3.5 transition-transform ${allParts ? 'rotate-180' : ''}`} />
            </button>
          )}
          {part && (
            <button onClick={() => setPart(null)} className="ml-1 min-h-11 px-1 text-xs text-ink-soft underline underline-offset-2 hover:text-cinnabar sm:min-h-0">
              {tr('清除')}
            </button>
          )}
        </div>
      )}

      {text && (
        <div className="-mt-3 mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md border border-line bg-paper px-4 py-2.5 text-sm">
          <span className="text-ink-soft">{tr('出处经')}</span>
          <Link to={`/daozang/${text.toLowerCase()}/info`} className="font-kai text-base hover:text-cinnabar">
            《{textMeta?.title ?? text}》
          </Link>
          <span className="text-xs text-ink-soft">
            {text}
            {textMeta &&
              ` · ${tr('{n} 个讳', { n: textMeta.count })}${textMeta.n ? tr('，经文中 {n} 处', { n: textMeta.n }) : ''}`}
          </span>
          <button onClick={() => setText(null)} className="ml-auto inline-flex items-center gap-0.5 text-xs text-ink-soft hover:text-cinnabar">
            <X className="size-3.5" />
            {tr('不限经')}
          </button>
        </div>
      )}

      {note && <p className="-mt-3 mb-5 max-w-2xl text-sm leading-relaxed text-ink-soft">{note}</p>}

      {shown === null ? (
        // 占位至少一屏高：数据到了列表变长时，页脚不会先露出来再被推下去
        <div className="min-h-screen">
          <GlyphGridSkeleton n={24} />
        </div>
      ) : shown.length === 0 ? (
        <p className="rounded-md border border-dashed border-line py-12 text-center text-ink-soft">{dq || part || text ? tr('暂无符合条件的讳字') : tr('这一类还没有收字')}</p>
      ) : (
        // 「全部」且没有搜索时按分类分段，每段一个鱼尾标题与分类说明；选了某一类或在搜索时平铺
        grouped ? (
          <div className="space-y-10">
            {cats
              .filter((c) => shown.some((h) => h.category === c.category))
              .map((c) => (
                <section key={c.category} aria-label={c.category}>
                  <FishtailTitle className="mb-1" sub={tr('{n} 字', { n: shown.filter((h) => h.category === c.category).length })}>
                    {c.category}
                  </FishtailTitle>
                  {c.note && <p className="mb-3 max-w-2xl text-sm leading-relaxed text-ink-soft">{c.note}</p>}
                  <GlyphGrid items={shown.filter((h) => h.category === c.category)} onOpen={setOpen} stagger={stagger} />
                </section>
              ))}
          </div>
        ) : (
          <GlyphGrid items={shown} onOpen={setOpen} textId={text} stagger={stagger} />
        )
      )}

      {/* 下载放在页尾：不占页首第一屏，用得着的人翻到底自然看到 */}
      {shown !== null && (
        <p className="mt-12 text-center">
          <a href="/api/huizi/svg.zip" download className="btn btn-sm">
            <Download className="size-3.5" />
            {tr('下载全部字形（SVG 压缩包）')}
          </a>
        </p>
      )}

      <HuiziModal item={active} onClose={close} keepOnInfo nav={nav} />
    </div>
  );
}

function GlyphGrid({ items, onOpen, textId, stagger }: { items: Huizi[]; onOpen: (id: string) => void; textId?: string | null; stagger?: boolean }) {
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
      {items.map((h, i) => (
        <li key={h.id} className={stagger ? 'animate-fade-in' : undefined} style={stagger ? { animationDelay: `${Math.min(i, 12) * 40}ms` } : undefined}>
          <button onClick={() => onOpen(h.id)} className="group block w-full card p-3 text-left card-link">
            <div className="aspect-square p-1.5 transition-transform group-hover:scale-[1.03]">
              <HuiziGlyphs item={h} grid className="h-full w-full" />
            </div>
            {/* 讳名一行、所属神真一行（长的截断）：各卡片一样高 */}
            <div className="mt-2 truncate font-kai text-lg tracking-widest group-hover:text-cinnabar" title={h.name}>
              {h.name}
            </div>
            <div className="truncate text-xs text-ink-soft" title={h.deity}>
              {h.deity || h.category}
            </div>
          </button>
          {/* 按出处经时：这部经里的卷，点了到阅读页并标出该字；出处引到、录文里找不到该字的卷注「出处」 */}
          {textId && h.in_text && <JuanLinks textId={textId} huiziId={h.id} juans={h.in_text.juans} />}
        </li>
      ))}
    </ul>
  );
}

/** 手机上部件先露几个 */
const PARTS_FIRST = 8;

const IDC = /[⿰-⿿]/u;
/** 一个讳（含各种写法）结构里出现的部件 */
function partsOf(h: Huizi): Set<string> {
  const all = [h.ids, ...(h.alt_forms ?? []).map((f) => f.ids)].join('');
  return new Set([...all].filter((c) => !IDC.test(c)));
}
/** 常见部件：至少两个讳用到、又不是几乎每个讳都有（如雨头）的，按出现次数排 */
function commonParts(items: Huizi[]): [string, number][] {
  const count = new Map<string, number>();
  for (const h of items) for (const c of partsOf(h)) count.set(c, (count.get(c) ?? 0) + 1);
  return [...count]
    .filter(([, n]) => n >= 2 && n < items.length * 0.6)
    .sort((a, b) => b[1] - a[1]);
}

const JUAN_FIRST = 6;

function JuanLinks({ textId, huiziId, juans }: { textId: string; huiziId: string; juans: { juan: number; n: number; cited: boolean }[] }) {
  const [all, setAll] = useState(false);
  const t = useT();
  const shown = all ? juans : juans.slice(0, JUAN_FIRST);
  return (
    <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 px-1 text-xs">
      {shown.map((j) => (
        <Link
          key={j.juan}
          to={`/daozang/${textId.toLowerCase()}/${j.juan}?hz=${huiziId}`}
          className="text-cinnabar hover:underline"
          title={
            j.n
              ? t('这一卷经文中 {n} 处', { n: j.n }) + (j.cited ? t('，亦为出处所引') : '')
              : t('出处引到这一卷，录文里未见此字（或无雨头、或原书隐去）')
          }
        >
          {j.juan === 0 ? t('卷首') : t('卷{n}', { n: j.juan })}
          {j.n > 1 && `（${j.n}）`}
          {!j.n && <span className="text-ink-soft">{t('（出处）')}</span>}
        </Link>
      ))}
      {juans.length > JUAN_FIRST && (
        <button onClick={() => setAll(!all)} className="text-ink-soft hover:text-cinnabar">
          {all ? t('收起') : t('等 {n} 卷', { n: juans.length })}
        </button>
      )}
    </div>
  );
}

/** 选一部经：可按经名、编号筛；列出有讳字的经，各注几个讳 */
function TextPicker({
  texts,
  value,
  onOpen,
  onPick,
}: {
  texts: HuiziText[] | null;
  value: string | null;
  onOpen: () => void;
  onPick: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState('');
  const tr = useT();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const q = f.trim().toLowerCase();
  const list = (texts ?? []).filter((t) => !q || t.title.includes(q) || t.text_id.toLowerCase().includes(q));
  const cur = value ? texts?.find((t) => t.text_id === value) : undefined;
  return (
    <div ref={box} className="relative ml-auto">
      <button
        onClick={() => {
          onOpen();
          setOpen(!open);
        }}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`btn btn-sm max-w-[16em] ${value ? 'border-cinnabar text-cinnabar' : ''}`}
      >
        <BookOpenText className="size-3.5 shrink-0" />
        <span className="truncate">{value ? `《${cur?.title ?? value}》` : tr('按出处经')}</span>
        <ChevronDown className="size-3.5 shrink-0" />
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-[min(22rem,calc(100vw-2rem))] rounded-md border border-line bg-paper p-2 shadow-lg">
          <input
            type="search"
            autoFocus
            value={f}
            onChange={(e) => setF(e.target.value)}
            placeholder={tr('按经名或编号筛，如：道法会元、DZ0219')}
            aria-label={tr('筛选出处经')}
            className="field mb-1.5 w-full py-1 px-2 text-sm"
          />
          <p className="px-1 pb-1 text-xs text-ink-soft">
            {texts
              ? tr('有讳字的经 {n} 部', { n: texts.length }) + (q ? tr('，符合的 {n} 部', { n: list.length }) : '') + tr('；按讳数排')
              : tr('载入中…')}
          </p>
          <ul role="listbox" aria-label={tr('出处经')} className="max-h-80 overflow-y-auto text-sm">
            {list.map((t) => (
              <li key={t.text_id} role="option" aria-selected={t.text_id === value}>
                <button
                  onClick={() => {
                    onPick(t.text_id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-baseline gap-2 rounded px-1.5 py-1 text-left hover:bg-cinnabar/5 hover:text-cinnabar ${
                    t.text_id === value ? 'text-cinnabar' : ''
                  }`}
                  title={t.title}
                >
                  <span className="min-w-0 truncate">{t.title}</span>
                  <span className="ml-auto shrink-0 text-xs text-ink-soft tabular-nums">
                    {t.text_id} · {tr('{n} 讳', { n: t.count })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
