/**
 * 二十四节气盘：按太阳在黄道上的位置画指针。古图南在上：夏至在上、冬至在下、春分在左，顺时针走。
 */
import { useMemo } from 'react';
import { TERMS, termsOfYear, ymdOf } from '../lib/calendar';
import { useT } from '../i18n';
import { zhName, zhOnly } from '../i18n/names';

/** 太阳黄经 → 盘上坐标 */
const pt = (lam: number, r: number, c = 150) => {
  const th = ((180 - lam) * Math.PI) / 180;
  return [c + r * Math.cos(th), c - r * Math.sin(th)] as const;
};
const arc = (a: number, b: number, r: number) => {
  const [x1, y1] = pt(a, r);
  const [x2, y2] = pt(b, r);
  return `M${x1} ${y1}A${r} ${r} 0 0 1 ${x2} ${y2}`;
};

/** 某日所在节气、下一节气、还有几日，及太阳黄经（按两气之间的日数线性插值，作图够用） */
export function sunAt(n: number) {
  const { y } = ymdOf(n);
  // 去年冬至、今年 24 气、明年小寒连成一串
  const days = [termsOfYear(y - 1)[23], ...termsOfYear(y), termsOfYear(y + 1)[0]];
  const lams = [270, ...TERMS.map((_, k) => 285 + 15 * k), 285 + 360];
  let k = 0;
  while (k < days.length - 1 && days[k + 1] <= n) k++;
  const lam = lams[k] + (15 * (n - days[k])) / (days[k + 1] - days[k]);
  return {
    lam: lam % 360,
    cur: TERMS[(k + 23) % 24],
    next: TERMS[k % 24],
    left: days[k + 1] - n,
    isTermDay: days[k] === n,
  };
}

const SEASONS: [number, number, string, string][] = [
  [315, 405, 'malachite', '春'],
  [45, 135, 'cinnabar', '夏'],
  [135, 225, 'ochre', '秋'],
  [225, 315, 'azurite', '冬'],
];

export function TermDial({ n, className = '' }: { n: number; className?: string }) {
  const { lam, cur, next, left } = useMemo(() => sunAt(n), [n]);
  const [nx, ny] = pt(lam, 104);
  const t = useT();
  return (
    <svg
      viewBox="0 0 300 300"
      className={className}
      role="img"
      aria-label={t('二十四节气盘：时在{cur}，距{next}还有{n}日', { cur: zhName(cur), next: zhName(next), n: left })}
    >
      <circle cx="150" cy="150" r="146" fill="none" stroke="var(--c-line)" />
      <circle cx="150" cy="150" r="120" fill="none" stroke="var(--c-line)" />
      {SEASONS.map(([a, b, c, s]) => {
        const [lx, ly] = pt((a + b) / 2, 64);
        return (
          <g key={s}>
            <path d={arc(a + 1, b - 1, 113)} fill="none" stroke={`var(--c-${c})`} strokeWidth="9" opacity="0.75" />
            <text x={lx} y={ly} textAnchor="middle" dominantBaseline="central" fontFamily="var(--font-kai)" fontSize="16" fill={`var(--c-${c})`}>
              {s}
            </text>
          </g>
        );
      })}
      {TERMS.map((t, k) => {
        const l = 285 + 15 * k;
        const [x1, y1] = pt(l, 120);
        const [x2, y2] = pt(l, 106);
        const [tx, ty] = pt(l, 133);
        const on = t === cur;
        return (
          <g key={t}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--c-paper)" strokeWidth={k % 2 ? 2 : 1} />
            <text
              x={tx}
              y={ty}
              textAnchor="middle"
              dominantBaseline="central"
              fontFamily="var(--font-kai)"
              fontSize={on ? 13.5 : 12.5}
              fill={on ? 'var(--c-cinnabar)' : 'var(--c-ink-soft)'}
              fontWeight={on ? 700 : 400}
            >
              {zhOnly(t)}
            </text>
          </g>
        );
      })}
      {/* 太极心 */}
      <circle cx="150" cy="150" r="28" fill="var(--c-paper)" stroke="var(--c-line)" />
      <path d="M150 122a14 14 0 0 1 0 28a14 14 0 0 0 0 28a28 28 0 0 1 0-56Z" fill="var(--c-ink)" opacity="0.8" />
      <circle cx="150" cy="136" r="3.5" fill="var(--c-ink)" opacity="0.8" />
      <circle cx="150" cy="164" r="3.5" fill="var(--c-paper)" />
      {/* 指针 */}
      <line x1="150" y1="150" x2={nx} y2={ny} stroke="var(--c-cinnabar)" strokeWidth="2" strokeLinecap="round" />
      <circle cx={nx} cy={ny} r="4.5" fill="var(--c-cinnabar)" />
      <circle cx="150" cy="150" r="3" fill="var(--c-cinnabar)" />
    </svg>
  );
}
