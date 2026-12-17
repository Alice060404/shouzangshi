/**
 * 书架：三洞四辅各部一本书脊，宽窄按收经多少。点一本抽出，交给 onPick（道藏里是在目录中展开这一部）
 */
import type { CatalogGroup } from '../lib/types';
import { useT } from '../i18n';
import { zhName, zhOnly } from '../i18n/names';

const TONES = ['azurite', 'malachite', 'ochre', 'ink', 'azurite', 'malachite', 'ochre', 'ink', 'cinnabar', 'ochre'];

export function Bookshelf({
  groups,
  onPick,
  active,
}: {
  groups: (CatalogGroup & { note: string })[];
  onPick: (key: string) => void;
  /** 已抽出的一本，书脊保持上提 */
  active?: string | null;
}) {
  const t = useT();
  const max = Math.max(1, ...groups.map((g) => g.count));
  return (
    <div className="thin-scroll overflow-x-auto pt-1">
      <ul className="flex items-end gap-1 border-b-[6px] border-ochre/45 px-1 pt-5" aria-label={t('三洞四辅')}>
        {groups.map((g, i) => {
          const tone = `var(--c-${TONES[i % TONES.length]})`;
          // 宽窄按收经多少（开方，免得小部太窄）；有空余时按比例撑开，铺满一排
          const grow = 1 + Math.sqrt(g.count / max);
          const h = 176 + (i % 3) * 10;
          return (
            <li key={g.key} style={{ flex: `${grow} 1 0`, minWidth: 30, maxWidth: 72 }}>
              <button
                onClick={() => onPick(g.key)}
                disabled={!g.count}
                title={`${zhName(g.key)} · ${g.count ? t('{n} 部', { n: g.count }) : t('待收录')}${g.note ? ` · ${t(g.note)}` : ''}`}
                aria-label={`${zhName(g.key)}${t('，')}${g.count ? t('{n} 部', { n: g.count }) : t('待收录')}`}
                aria-pressed={active === g.key}
                className={`relative flex w-full flex-col items-center rounded-t-xs transition-transform duration-[180ms] ease-[cubic-bezier(0.23,1,0.32,1)] ${active === g.key ? '-translate-y-5' : ''} hover:-translate-y-3 focus-visible:-translate-y-3 disabled:pointer-events-none disabled:opacity-50`}
                style={{ height: h, background: `color-mix(in srgb, ${tone} var(--shade-pct), var(--c-shade))` }}
              >
                <span className="absolute inset-x-0 top-3 h-px bg-white/40" />
                <span className="absolute inset-x-0 top-4 h-px bg-white/25" />
                <span className="absolute inset-x-0 bottom-4 h-px bg-white/25" />
                <span className="absolute inset-x-0 bottom-3 h-px bg-white/40" />
                <span
                  className="mt-7 border border-black/20 px-0.5 py-1.5 font-kai text-[15px] leading-none tracking-[0.15em]"
                  style={{ writingMode: 'vertical-rl', background: 'var(--c-slip)', color: 'var(--c-slip-ink)' }}
                >
                  {zhOnly(g.key)}
                </span>
                <span className="mt-auto mb-6 text-[12px] text-white/90 tabular-nums">{g.count || '—'}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
