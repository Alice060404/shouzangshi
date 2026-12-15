import type { Huizi, HuiziForm } from '../lib/types';

/** 一个讳的全部写法：主字形在前，再接 alt_forms */
export function huiziForms(item: Huizi): HuiziForm[] {
  const { form, char, codepoint, ids, svg, glyph_source } = item;
  return [{ label: form, char, codepoint, ids, svg, glyph_source }, ...(item.alt_forms ?? [])];
}

/**
 * 讳字字形：内联 SVG（fill=currentColor，随深浅主题变色）。
 * SVG 来自本站 data/huizi，导入时已检查过不含脚本，不是用户输入。
 * 给了 form 就画那一种写法；不给时画主字形。
 */
export function HuiziGlyph({ item, form, className = '', grid = false }: { item: Huizi; form?: HuiziForm; className?: string; grid?: boolean }) {
  const f = form ?? huiziForms(item)[0];
  if (grid)
    return (
      <div className={`relative ${className}`}>
        <MiziGrid />
        <HuiziGlyph item={item} form={f} className="absolute inset-[8%]" />
      </div>
    );
  return (
    <div
      className={`text-ink [&>svg]:h-full [&>svg]:w-full ${className}`}
      role="img"
      aria-label={`${item.name}${f.label ? `·${f.label}` : ''}${f.char ? `（${f.char}）` : ''}`}
      dangerouslySetInnerHTML={{ __html: f.svg }}
    />
  );
}

/** 全部写法并排；只有一种写法时同 HuiziGlyph。label：在字下注写法名 */
export function HuiziGlyphs({ item, className = '', label = false, grid = false }: { item: Huizi; className?: string; label?: boolean; grid?: boolean }) {
  const forms = huiziForms(item);
  if (forms.length === 1) return <HuiziGlyph item={item} className={className} grid={grid} />;
  return (
    <div className={`flex items-center justify-center gap-[6%] ${className}`}>
      {forms.map((f) => (
        <div key={f.label} className="flex h-full min-w-0 flex-1 flex-col items-center">
          <HuiziGlyph item={item} form={f} grid={grid} className="aspect-square min-h-0 w-full flex-1" />
          {label && <span className="mt-1 text-xs tracking-widest text-ink-soft">{f.label}</span>}
        </div>
      ))}
    </div>
  );
}

/** 米字格：字帖的朱色格线，衬在字后面 */
export function MiziGrid({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={`pointer-events-none absolute inset-0 h-full w-full ${className}`} aria-hidden>
      <rect x="0.5" y="0.5" width="99" height="99" fill="none" stroke="var(--c-cinnabar)" strokeOpacity="0.35" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <path
        d="M50 0V100M0 50H100M0 0L100 100M100 0L0 100"
        stroke="var(--c-cinnabar)"
        strokeOpacity="0.2"
        strokeWidth="1"
        strokeDasharray="4 3"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
