import { Loader2, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { api } from '../lib/api';
import type { TitleItem } from '../lib/types';
import { TextTail } from './CategoryTree';
import { useT } from '../i18n';

const LIMIT = 80;

/** 按经名查找：经名（简、繁）、异名、DZ 编号；经名开头相符的排前面 */
function find(all: TitleItem[], raw: string): { items: TitleItem[]; total: number } {
  const q = raw.trim().toLowerCase();
  if (!q) return { items: [], total: 0 };
  const dz = /^(?:dz)?\s*0*(\d{1,4})$/.exec(q);
  const scored: [number, TitleItem][] = [];
  for (const t of all) {
    let s = -1;
    if (dz && t.dz_no === Number(dz[1])) s = 0;
    else if (t.title.startsWith(q) || t.title_t.startsWith(q)) s = 1;
    else if (t.title.includes(q) || t.title_t.includes(q)) s = 2;
    else if (t.alt.some((a) => a.includes(q))) s = 3;
    else if (t.id.toLowerCase() === q) s = 0;
    if (s >= 0) scored.push([s, t]);
  }
  scored.sort((a, b) => a[0] - b[0]); // 稳定排序：同一档内保持经目次序
  return { items: scored.slice(0, LIMIT).map(([, t]) => t), total: scored.length };
}

/** 经名中命中的部分标朱 */
function Hl({ text, q }: { text: string; q: string }) {
  const i = q ? text.indexOf(q) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <span className="text-cinnabar">{text.slice(i, i + q.length)}</span>
      {text.slice(i + q.length)}
    </>
  );
}

/** 目录栏顶上的查找框；有输入时由 FinderResults 取代目录树 */
export function FinderInput({ value, onChange, onKeyDown }: { value: string; onChange: (v: string) => void; onKeyDown?: (e: KeyboardEvent) => void }) {
  const t = useT();
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-soft" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => void api.titles().catch(() => {})}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            onChange('');
          }
          onKeyDown?.(e);
        }}
        placeholder={t('按经名查找，如：度人、黄庭')}
        aria-label={t('按经名查找')}
        className="field w-full py-1.5 pr-7 pl-8 text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          onClick={() => onChange('')}
          className="absolute top-1/2 right-1.5 -translate-y-1/2 p-0.5 text-ink-soft hover:text-cinnabar"
          aria-label={t('清除查找')}
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/** 查找结果：键盘上下选、回车打开 */
export function useFinder(query: string, onOpen: (t: TitleItem) => void, activeId?: string) {
  const [all, setAll] = useState<TitleItem[] | null>(null);
  const [error, setError] = useState('');
  const [sel, setSel] = useState(0);
  const t = useT();
  const active = !!query.trim();
  useEffect(() => {
    if (!active || all) return;
    api
      .titles()
      .then(setAll)
      .catch((e: Error) => setError(e.message));
  }, [active, all]);
  const res = useMemo(() => (all ? find(all, query) : { items: [], total: 0 }), [all, query]);
  useEffect(() => setSel(0), [query]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!res.items.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((i) => Math.min(i + 1, res.items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onOpen(res.items[sel]);
    }
  };

  const results = !active ? null : (
    <div className="text-sm">
      {error ? (
        <p className="px-2 py-2 text-xs text-cinnabar">{error}</p>
      ) : !all ? (
        <Loader2 className="m-2 size-4 animate-spin text-ink-soft" />
      ) : res.total === 0 ? (
        <p className="px-2 py-3 text-ink-soft">{t('没有经名含「{q}」的经。要查正文，请用上方的全文检索。', { q: query.trim() })}</p>
      ) : (
        <>
          <p className="px-2 pt-1 pb-1.5 text-xs text-ink-soft">
            {res.total > LIMIT ? t('共 {n} 部，显示前 {m} 部', { n: res.total, m: LIMIT }) : t('共 {n} 部', { n: res.total })}
          </p>
          <ul role="listbox" aria-label={t('经名查找结果')}>
            {res.items.map((it, i) => {
              const q = query.trim().toLowerCase();
              const altHit = !it.title.includes(q) && !it.title_t.includes(q) ? it.alt.find((a) => a.includes(q)) : undefined;
              return (
                <li key={it.id} role="option" aria-selected={i === sel}>
                  <button
                    onClick={() => onOpen(it)}
                    onMouseEnter={() => setSel(i)}
                    aria-current={it.id === activeId ? 'page' : undefined}
                    className={`block w-full rounded px-2 py-1 text-left ${
                      it.id === activeId ? 'bg-cinnabar/5 text-cinnabar' : i === sel ? 'bg-paper text-cinnabar' : ''
                    }`}
                    title={it.title}
                  >
                    <span className="flex items-baseline">
                      <span className="min-w-0 truncate">
                        <Hl text={it.title.includes(q) ? it.title : it.title_t.includes(q) ? it.title_t : it.title} q={q} />
                      </span>
                      <TextTail dz={it.dz_no} vols={it.volume_count} />
                    </span>
                    <span className="block truncate text-xs text-ink-soft">
                      {it.group}
                      {altHit && (
                        <>
                          {` · ${t('又名')} `}
                          <Hl text={altHit} q={q} />
                        </>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
  return { results, onKeyDown };
}
