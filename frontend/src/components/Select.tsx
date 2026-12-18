import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

export type SelectOption<V extends string | number> = { value: V; label: ReactNode; disabled?: boolean };

/**
 * 本站的下拉选择：代替原生 <select>（展开后是系统样式，蓝底高亮，与纸色不搭）。
 * 展开的面板与页眉语言菜单同一套：纸色底、细边、阴影；选中项用强调色并打勾，悬停淡纸色。
 *
 * - 触发按钮的外观由 className 决定（各处原来 select 的样式照搬），右侧自带小箭头；
 * - 强调色默认朱，accent 可换（道韵用石绿 var(--c-malachite)）；
 * - 键盘：↑↓ 移动、Home/End、Enter/空格 选定、Esc 收起、Tab 收起并离开；展开时滚到选中项。
 */
export function Select<V extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
  className = '',
  menuClassName = '',
  align = 'left',
  accent,
}: {
  value: V;
  options: SelectOption<V>[];
  onChange: (v: V) => void;
  ariaLabel: string;
  /** 触发按钮的样式 */
  className?: string;
  /** 面板的额外样式（如字体、最小宽度） */
  menuClassName?: string;
  /** 面板与按钮左对齐或右对齐（靠右放的按钮用 right，免得面板出屏） */
  align?: 'left' | 'right';
  /** 选中项的强调色（CSS 颜色），默认朱 */
  accent?: string;
}) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const cur = options.findIndex((o) => o.value === value);
  /** 下方放不下时往上展开；按左对齐会出屏右边时改为右对齐 */
  const [up, setUp] = useState(false);
  const [flipRight, setFlipRight] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  // 展开时：高亮当前项、定上下方向，并把它滚到面板中间（年份这类长列表）
  useLayoutEffect(() => {
    if (!open) return;
    setHi(cur >= 0 ? cur : 0);
    const r = btn.current?.getBoundingClientRect();
    const h = list.current?.offsetHeight ?? 0;
    setUp(!!r && innerHeight - r.bottom < h + 8 && r.top > innerHeight - r.bottom);
    const w = list.current?.offsetWidth ?? 0;
    setFlipRight(align === 'left' && !!r && r.left + w > document.documentElement.clientWidth - 8);
    const el = list.current?.children[cur] as HTMLElement | undefined;
    if (el && list.current) list.current.scrollTop = el.offsetTop - (list.current.clientHeight - el.offsetHeight) / 2;
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || hi < 0) return;
    (list.current?.children[hi] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
  }, [hi, open]);

  const pick = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    setOpen(false);
    btn.current?.focus();
    if (o.value !== value) onChange(o.value);
  };
  const move = (from: number, step: number) => {
    for (let i = from + step; i >= 0 && i < options.length; i += step) if (!options[i].disabled) return i;
    return from;
  };
  const onKey = (e: KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    const keys: Record<string, () => void> = {
      ArrowDown: () => setHi((h) => move(h, 1)),
      ArrowUp: () => setHi((h) => move(h, -1)),
      Home: () => setHi(move(-1, 1)),
      End: () => setHi(move(options.length, -1)),
      Enter: () => pick(hi),
      ' ': () => pick(hi),
      Escape: () => {
        setOpen(false);
        btn.current?.focus();
      },
    };
    if (e.key === 'Tab') setOpen(false);
    else if (keys[e.key]) {
      e.preventDefault();
      keys[e.key]();
    }
  };

  return (
    <div ref={box} className="relative inline-flex max-w-full min-w-0" style={accent ? ({ '--sel': accent } as CSSProperties) : undefined}>
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKey}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open && hi >= 0 ? `${id}-${hi}` : undefined}
        className={`inline-flex max-w-full min-w-0 items-center gap-1 text-left ${className}`}
      >
        <span className="min-w-0 truncate">{options[cur]?.label}</span>
        <ChevronDown className={`size-3.5 shrink-0 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <ul
          ref={list}
          id={id}
          role="listbox"
          aria-label={ariaLabel}
          className={`thin-scroll absolute z-50 max-h-72 min-w-full overflow-y-auto rounded border border-line bg-paper py-1 text-sm text-ink shadow-lg ${
            align === 'right' || flipRight ? 'right-0' : 'left-0'
          } ${up ? 'bottom-full mb-1' : 'top-full mt-1'} ${menuClassName}`}
        >
          {options.map((o, i) => {
            const on = i === cur;
            return (
              <li
                key={String(o.value)}
                id={`${id}-${i}`}
                role="option"
                aria-selected={on}
                aria-disabled={o.disabled || undefined}
                onPointerEnter={() => !o.disabled && setHi(i)}
                onClick={() => pick(i)}
                className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5 whitespace-nowrap ${
                  o.disabled ? 'cursor-default opacity-40' : ''
                } ${i === hi && !o.disabled ? 'bg-paper-2' : ''} ${on || (i === hi && !o.disabled) ? 'text-[var(--sel,var(--c-cinnabar))]' : ''}`}
              >
                {o.label}
                {on ? <Check className="size-4 shrink-0" aria-hidden /> : <span className="size-4 shrink-0" aria-hidden />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
