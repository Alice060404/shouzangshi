/**
 * 古籍标志：印章、鱼尾、题签、牌记。全站反复出现的几样东西，都用内联矢量图和 CSS 画，不加字体和图片。
 */
import { useId, type ReactNode } from 'react';
import { msg, useT } from '../i18n';

export type Pigment = 'cinnabar' | 'azurite' | 'malachite' | 'ochre' | 'ink';
const PIGMENT: Record<Pigment, string> = {
  cinnabar: 'var(--c-cinnabar)',
  azurite: 'var(--c-azurite)',
  malachite: 'var(--c-malachite)',
  ochre: 'var(--c-ochre)',
  ink: 'var(--c-ink)',
};

/** 书衣颜色：按经的编号固定取一种，同一部经每次都是同一色 */
const COVER_TONES: Pigment[] = ['azurite', 'malachite', 'ochre', 'ink', 'cinnabar'];
export function toneOf(id: string): Pigment {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COVER_TONES[h % COVER_TONES.length];
}

/**
 * 印章。朱文（字红、底空）或白文（底红、字留白）；worn 让边缘略带残缺，像钤在纸上。
 * 多字印按传统从右往左、从上往下排：两字左右分，四字田字格。
 */
export function Seal({
  text,
  kind = 'bai',
  color = 'cinnabar',
  size = 48,
  worn = true,
  round = false,
  className = '',
  title,
}: {
  text: string;
  kind?: 'zhu' | 'bai';
  color?: Pigment;
  size?: number;
  worn?: boolean;
  round?: boolean;
  className?: string;
  title?: string;
}) {
  const id = useId().replace(/:/g, '');
  const c = PIGMENT[color];
  const chars = [...text];
  // 字的位置：1 字居中；2 字右左；3 字右一左二；4 字田字格（右列先）
  const cells: { x: number; y: number; s: number }[] =
    chars.length === 1
      ? [{ x: 50, y: 52, s: 64 }]
      : chars.length === 2
        ? [
            { x: 70, y: 52, s: 40 },
            { x: 30, y: 52, s: 40 },
          ]
        : chars.length === 3
          ? [
              { x: 71, y: 52, s: 40 },
              { x: 29, y: 31, s: 34 },
              { x: 29, y: 72, s: 34 },
            ]
          : [
              { x: 71, y: 31, s: 36 },
              { x: 71, y: 72, s: 36 },
              { x: 29, y: 31, s: 36 },
              { x: 29, y: 72, s: 36 },
            ];
  // 两字印字形拉长，填满竖条
  const tall = chars.length === 2 ? 'scale(0.82,1.55)' : undefined;
  const paper = 'var(--c-paper)';
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={`shrink-0 ${className}`}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {worn && (
        <filter id={`w${id}`} x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={text.charCodeAt(0) % 97} />
          <feDisplacementMap in="SourceGraphic" scale="3.2" />
        </filter>
      )}
      <g filter={worn ? `url(#w${id})` : undefined}>
        {round ? (
          <circle cx="50" cy="50" r="46" fill={kind === 'bai' ? c : 'none'} stroke={c} strokeWidth={kind === 'bai' ? 0 : 6} />
        ) : (
          <rect
            x="4"
            y="4"
            width="92"
            height="92"
            rx="5"
            fill={kind === 'bai' ? c : 'none'}
            stroke={c}
            strokeWidth={kind === 'bai' ? 0 : 6}
          />
        )}
        {kind === 'zhu' && chars.length === 4 && (
          <path d="M50 12V88M12 50H88" stroke={c} strokeWidth="2.2" opacity="0.6" />
        )}
        {chars.map((ch, i) => {
          const p = cells[i] ?? cells[0];
          return (
            <text
              key={i}
              x={p.x}
              y={p.y}
              fontSize={p.s}
              textAnchor="middle"
              dominantBaseline="central"
              fill={kind === 'bai' ? paper : c}
              fontFamily="var(--font-kai)"
              fontWeight={700}
              transform={tall ? `translate(${p.x} ${p.y}) ${tall} translate(${-p.x} ${-p.y})` : undefined}
            >
              {ch}
            </text>
          );
        })}
      </g>
    </svg>
  );
}

/** 黑鱼尾：版心里的鱼尾形。dir 为尾叉所指方向 */
export function Fishtail({
  size = 14,
  dir = 'down',
  color = 'ink',
  className = '',
}: {
  size?: number;
  dir?: 'down' | 'up' | 'left' | 'right';
  color?: Pigment;
  className?: string;
}) {
  const rot = { down: 0, up: 180, left: 90, right: -90 }[dir];
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} className={`shrink-0 ${className}`} aria-hidden>
      <path d="M2 3H18V17L10 10.5L2 17Z" fill={PIGMENT[color]} transform={`rotate(${rot} 10 10)`} />
    </svg>
  );
}

/** 鱼尾分隔线：界栏 ── ◆鱼尾 ── 界栏 */
/**
 * 界栏：一道横线，中间一枚鱼尾；给了 mark 时中间改钤这一栏的小圆印（各栏页首用，一眼看得出在哪一栏）
 */
export function FishtailRule({
  className = '',
  color = 'ink',
  mark,
}: {
  className?: string;
  color?: Pigment;
  mark?: { text: string; color?: Pigment; kind?: 'zhu' | 'bai' };
}) {
  return (
    <div className={`flex items-center gap-2 text-line ${className}`} role="separator">
      <span className="h-px flex-1 bg-current" />
      {mark ? <Seal text={mark.text} color={mark.color} kind={mark.kind} size={22} round worn={false} /> : <Fishtail size={12} color={color} />}
      <span className="h-px flex-1 bg-current" />
    </div>
  );
}

/** 书口式标题：一对鱼尾夹住标题；右边可带一句小注 */
export function FishtailTitle({
  children,
  sub,
  color = 'cinnabar',
  as: Tag = 'h2',
  className = '',
}: {
  children: ReactNode;
  sub?: ReactNode;
  color?: Pigment;
  as?: 'h1' | 'h2' | 'h3';
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="flex items-center gap-3">
        <Fishtail size={16} dir="right" color={color} />
        <Tag className="font-kai text-xl tracking-title">{children}</Tag>
        <Fishtail size={16} dir="left" color={color} />
        {/* 标题右边不画横线，只留空，让小注靠右 */}
        <span className="flex-1" />
        {sub && <span className="hidden text-xs text-ink-soft sm:inline">{sub}</span>}
      </div>
    </div>
  );
}

/**
 * 线装书封面：右侧四眼订线，左上贴竖写题签。children 放在封面下方空处（如卷次、进度）
 */
export function BookCover({
  title,
  vol,
  children,
  tone = 'azurite',
  className = '',
}: {
  title: string;
  vol?: string;
  children?: ReactNode;
  tone?: Pigment;
  className?: string;
}) {
  return (
    <div
      className={`relative flex h-44 w-32 shrink-0 overflow-hidden rounded-xs shadow-[2px_3px_0_var(--c-line)] ${className}`}
      style={{ background: `color-mix(in srgb, ${PIGMENT[tone]} var(--shade-pct), var(--c-shade))` }}
    >
      {/* 纸纹 */}
      <span
        className="absolute inset-0 opacity-30"
        style={{
          backgroundImage: 'repeating-linear-gradient(90deg, transparent 0 3px, rgb(255 255 255 / .06) 3px 4px)',
        }}
      />
      {/* 题签 */}
      <TitleSlip title={title} vol={vol} className="absolute top-2.5 left-2.5 max-h-[75%]" />
      {/* 订线：右侧四眼 */}
      <span className="absolute inset-y-0 right-2 w-px bg-white/40" />
      {[14, 38, 62, 86].map((t) => (
        <span key={t} className="absolute right-0 h-px w-2 bg-white/60" style={{ top: `${t}%` }} />
      ))}
      {children && <div className="absolute right-4 bottom-2 left-2 text-[12px] text-white/90">{children}</div>}
    </div>
  );
}

/** 题签：浅色竖条签，细边框，经名竖写 */
export function TitleSlip({ title, vol, className = '' }: { title: string; vol?: string; className?: string }) {
  return (
    <span
      className={`inline-flex border border-black/25 px-1 py-1.5 font-kai outline outline-1 outline-offset-[-3px] outline-black/10 ${className}`}
      style={{ writingMode: 'vertical-rl', background: 'var(--c-slip)', color: 'var(--c-slip-ink)' }}
    >
      {/* 长经名字号缩小，尽量写全；再长才省略（最小 12.5px，再小就看不清了） */}
      <span
        className="overflow-hidden leading-none tracking-[0.1em] text-ellipsis whitespace-nowrap"
        style={{ fontSize: [...title].length > 8 ? 12.5 : [...title].length > 6 ? 13.5 : 15 }}
      >
        {title}
      </span>
      {vol && <span className="mt-1.5 shrink-0 text-[12px] leading-none whitespace-nowrap opacity-70">{vol}</span>}
    </span>
  );
}

/** 牌记：卷末双线框，记底本、来源、许可。内容长时左对齐 */
export function Colophon({ title = msg('牌记'), children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  const t = useT();
  return (
    <div className={`mx-auto w-fit max-w-2xl border-[3px] border-double border-ink/60 p-1 ${className}`}>
      <div className="border border-ink/35 px-4 py-3 sm:px-6">
        <div className="mb-2 flex items-center justify-center gap-2">
          <Fishtail size={11} dir="right" color="cinnabar" />
          <span className="font-kai text-base tracking-display text-ink">{t(title)}</span>
          <Fishtail size={11} dir="left" color="cinnabar" />
        </div>
        <div className="space-y-0.5 text-xs leading-relaxed text-ink-soft">{children}</div>
      </div>
    </div>
  );
}
