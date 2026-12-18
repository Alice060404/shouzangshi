import { ChevronRight, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { Link } from 'react-router-dom';
import { BU_NOTE, BU_ORDER, GROUP_INFO } from '../lib/format';
import type { CatalogGroup, TextListItem } from '../lib/types';
import { msg, useT } from '../i18n';
import { useItemTr } from '../i18n/data';
import { enGloss, zhOnly } from '../i18n/names';

/** 三洞有十二类；四辅、续道藏、藏外直接列经 */
const SANDONG = new Set(['洞真部', '洞玄部', '洞神部']);
/** 三洞四辅之外的分组：有经时才显示 */
const EXTRA_NOTE: Record<string, string> = { 续道藏: msg('万历续道藏'), 藏外道书: msg('藏外文献'), 其他: msg('其他文献') };

/** 分组次序：三洞四辅（无经也显示「待收录」），再续道藏、藏外、其他，最后是其余分组 */
export function orderGroups(groups: CatalogGroup[]): (CatalogGroup & { note: string })[] {
  const count = new Map(groups.map((g) => [g.key, g.count]));
  const known = [...BU_ORDER, ...Object.keys(EXTRA_NOTE)];
  return [
    ...BU_ORDER.map((key) => ({ key, count: count.get(key) ?? 0, note: BU_NOTE[key] })),
    ...Object.keys(EXTRA_NOTE)
      .filter((key) => count.get(key))
      .map((key) => ({ key, count: count.get(key)!, note: EXTRA_NOTE[key] })),
    ...groups.filter((g) => !known.includes(g.key)).map((g) => ({ ...g, note: '' })),
  ];
}

/** 部名吸顶的高度（类名吸在它下面） */
const GROUP_H = 'top-0 h-9';
const LEI_TOP = 'top-9';

/** 把目录里的一项滚到它所在滚动框（目录栏、手机抽屉）的中间；只滚目录，不动整页。
 *  instant：目录刚画出来时直接定在中间，不从顶上一路滚下来 */
function centerInScroller(el: HTMLElement, instant = false) {
  let box = el.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!box || box === document.body || box === document.documentElement) return;
  const r = el.getBoundingClientRect();
  if (!r.height) return; // 隐藏着的那一份目录（桌面 / 手机只显示一份）
  const b = box.getBoundingClientRect();
  box.scrollTo({ top: box.scrollTop + r.top - b.top - (box.clientHeight - r.height) / 2, behavior: instant ? 'auto' : 'smooth' });
}

/** 已取到的各组经目：再展开时直接画出，不先闪一下转圈 */
const loadedGroups = new Map<string, TextListItem[]>();

/** 预取一组经目（阅读页先取好当前经所在的组，目录一出来就是展开好的，不再往下推） */
export function preloadGroup(group: string): Promise<TextListItem[]> {
  return api.textsIn(group).then((r) => {
    loadedGroups.set(group, r);
    return r;
  });
}

/** 目录里经名右侧的小字：DZ 编号（道藏）与卷数 */
export function TextTail({ dz, vols, active }: { dz: number | null; vols: number; active?: boolean }) {
  const t = useT();
  return (
    <span className={`ml-auto flex shrink-0 items-baseline gap-1.5 pl-1 text-xs tabular-nums ${active ? 'text-cinnabar' : 'text-ink-soft'}`}>
      {vols > 1 && <span>{t('{n}卷', { n: vols })}</span>}
      {dz != null && <span>DZ{dz}</span>}
    </span>
  );
}

/** 一部经：一行经名，点开即读（多卷经打开上次读到的卷，见 Daozang 的 onSelect）；卷目在阅读区的「选卷」里 */
function TextNode({
  t,
  active,
  locate,
  onSelect,
}: {
  t: TextListItem;
  active?: { tid: string; juan: number };
  locate?: number;
  onSelect: (tid: string, juan: number) => void;
}) {
  const isActive = active?.tid === t.id;
  const ref = useRef<HTMLLIElement>(null);
  // 正在读的经：在目录里滚到中间（换了一部经、从别处跳来、或按了「定位到当前经」）。
  // 这一行刚画出来就是当前经（打开页面、展开组）时直接定位；在目录里点开、按「定位」时平滑滚过去
  const mounted = useRef(false);
  useEffect(() => {
    if (isActive && ref.current) centerInScroller(ref.current, !mounted.current);
    mounted.current = true;
  }, [isActive, locate]);

  return (
    <li ref={ref}>
      <button
        onClick={() => onSelect(t.id, t.first_juan)}
        className={`flex w-full items-baseline rounded px-2 py-1 text-left transition-colors ${
          isActive ? 'bg-cinnabar/5 text-cinnabar' : 'hover:bg-paper hover:text-cinnabar'
        }`}
        aria-current={isActive ? 'page' : undefined}
        title={t.title}
      >
        <span className="min-w-0 truncate">{t.title}</span>
        <TextTail dz={t.dz_no} vols={t.volume_count} active={isActive} />
      </button>
    </li>
  );
}

/** 一组的经目：展开时才请求（api 层缓存，收起再展开不重复请求） */
function GroupItems({
  group,
  active,
  locate,
  onSelect,
}: {
  group: string;
  active?: { tid: string; juan: number };
  locate?: number;
  onSelect: (tid: string, juan: number) => void;
}) {
  const [items, setItems] = useState<TextListItem[] | null>(() => loadedGroups.get(group) ?? null);
  const [error, setError] = useState('');
  const tr = useT();
  useEffect(() => {
    if (loadedGroups.has(group)) return setItems(loadedGroups.get(group)!);
    let alive = true;
    preloadGroup(group)
      .then((r) => alive && setItems(r))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [group]);

  if (error) return <li className="px-2 py-1 text-xs text-cinnabar">{error}</li>;
  if (!items)
    return (
      <li className="px-2 py-1">
        <Loader2 className="size-3.5 animate-spin text-ink-soft" />
      </li>
    );
  const byLei = new Map<string, TextListItem[]>();
  for (const t of items) {
    const lei = SANDONG.has(group) ? (t.lei ?? '未分类') : '';
    if (!byLei.has(lei)) byLei.set(lei, []);
    byLei.get(lei)!.push(t);
  }
  return (
    <>
      {[...byLei].map(([lei, ts]) => (
        <li key={lei || '_'}>
          {lei && (
            <div className={`sticky ${LEI_TOP} z-[5] flex items-baseline gap-2 border-b border-line bg-paper-2 px-2 pt-2 pb-1`}>
              <span className="min-w-0 truncate font-kai text-[0.95rem] tracking-widest" title={enGloss(lei) || undefined}>
                {lei === '未分类' ? tr('未分类') : zhOnly(lei)}
                {enGloss(lei) && <span className="ml-1.5 font-sans text-xs tracking-normal text-ink-soft">{enGloss(lei)}</span>}
              </span>
              <span className="text-xs text-ink-soft tabular-nums">{ts.length}</span>
            </div>
          )}
          <ul className="py-0.5">
            {ts.map((t) => (
              <TextNode key={t.id} t={t} active={active} locate={locate} onSelect={onSelect} />
            ))}
          </ul>
        </li>
      ))}
    </>
  );
}

/** 三洞四辅树状目录：部 → 类 → 经。先只取各组部数，展开某组时才取该组经目 */
export function CategoryTree({
  groups,
  activeGroup,
  active,
  onSelect,
  collapseAll,
  locate,
  reveal,
}: {
  groups: CatalogGroup[];
  /** 当前经所在的组：自动展开 */
  activeGroup?: string;
  active?: { tid: string; juan: number };
  onSelect: (tid: string, juan: number) => void;
  /** 每变一次就收起全部分组（「全部收起」按钮） */
  collapseAll?: number;
  /** 每变一次就展开当前经所在的组并滚到当前经（「定位到当前经」按钮） */
  locate?: number;
  /** 每变一次（n 加一）就展开 key 这一组并把它滚到目录顶上（道藏首页的部类卡片） */
  reveal?: { key: string; n: number };
}) {
  const ordered = orderGroups(groups);
  // 默认全部收起，只展开正在读的经所在的组
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const t = useT();
  const gtr = useItemTr('groups');
  const isOpen = (g: CatalogGroup) => open[g.key] ?? (g.count > 0 && g.key === activeGroup);
  const flip = (g: CatalogGroup) => setOpen((o) => ({ ...o, [g.key]: !isOpen(g) }));
  // 换读另一部经、或按了「定位」时，即使它的组先前被收起，也重新展开
  const activeTid = active?.tid;
  useEffect(() => {
    if (activeGroup) setOpen((o) => (o[activeGroup] === false ? { ...o, [activeGroup]: true } : o));
  }, [activeGroup, activeTid, locate]);
  const groupRefs = useRef(new Map<string, HTMLLIElement>());
  useEffect(() => {
    if (!reveal) return;
    setOpen((o) => ({ ...o, [reveal.key]: true }));
    const id = requestAnimationFrame(() => {
      const el = groupRefs.current.get(reveal.key);
      let box = el?.parentElement ?? null;
      while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
      if (!el || !box || box === document.documentElement) return;
      box.scrollTo({ top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top, behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(id);
  }, [reveal?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = useRef(collapseAll);
  useEffect(() => {
    if (collapseAll === first.current) return;
    setOpen(Object.fromEntries(groups.map((g) => [g.key, false])));
  }, [collapseAll]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <nav aria-label={t('经目')} className="text-sm">
      <ul>
        {ordered.map((g) => {
          const gOpen = isOpen(g);
          return (
            <li
              key={g.key}
              ref={(el) => {
                if (el) groupRefs.current.set(g.key, el);
                else groupRefs.current.delete(g.key);
              }}
            >
              <button
                onClick={() => flip(g)}
                className={`flex w-full items-center gap-1.5 px-1.5 text-left hover:text-cinnabar ${
                  gOpen ? `sticky ${GROUP_H} z-10 border-b border-line bg-paper-2` : 'h-9'
                }`}
                aria-expanded={gOpen}
              >
                <ChevronRight className={`size-3.5 shrink-0 text-ink-soft transition-transform ${gOpen ? 'rotate-90' : ''}`} />
                {/* 目录栏窄：英文释名写不下时截断，悬停看全 */}
                <span
                  className={`min-w-0 truncate font-kai text-base tracking-widest ${g.count ? '' : 'text-ink-soft'} ${g.key === activeGroup ? 'text-cinnabar' : ''}`}
                  title={enGloss(g.key) || undefined}
                >
                  {zhOnly(g.key)}
                  {enGloss(g.key) && <span className="ml-1.5 font-sans text-xs tracking-normal text-ink-soft">{enGloss(g.key)}</span>}
                </span>
                <span className="ml-auto shrink-0 whitespace-nowrap text-xs text-ink-soft">{g.count ? t('{n} 部', { n: g.count }) : t(g.note)}</span>
              </button>

              {gOpen && GROUP_INFO[g.key] && (
                <p className="border-b border-line/60 px-2.5 py-2 text-xs leading-relaxed text-ink-soft">
                  {gtr[g.key]?.short ?? GROUP_INFO[g.key].short}
                  <Link to="/about#groups" className="ml-1 whitespace-nowrap text-cinnabar hover:underline">
                    {t('详')}
                  </Link>
                </p>
              )}
              {gOpen && (
                <ul className="pb-2">
                  {g.count === 0 ? (
                    <li className="px-2 py-1 text-xs text-ink-soft">{t('待收录')}</li>
                  ) : (
                    <GroupItems group={g.key} active={active} locate={locate} onSelect={onSelect} />
                  )}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
