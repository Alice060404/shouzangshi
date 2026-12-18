import { createPortal } from 'react-dom';
import daily from '../data/daily.json';
import { today } from '../lib/calendar';

/**
 * 页面背景里的道教纹样（全站，挂在 Layout 里）：正中一圈先天八卦、环心太极，两侧每日经句，整页最底部一道卷云纹。
 *
 * - 八卦环固定在视口正中，不随页面上下滚动；云纹贴在整页底部（body 设了 position: relative）。
 *   都挂到 body 下：页面根元素有淡入动画，带 transform，放在里面 position: fixed 会跟着页面走；
 * - 只作背景：z-index 在正文之下、不接收点击，打印时不出现；
 * - 颜色取主题色（泥金、墨），深浅两种主题都只是一层极淡的线；
 * - 八卦环极慢旋转（二十分钟一周），系统设了「减少动态效果」时不转。
 */
export function Backdrop() {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <>
      {/* 八卦环：固定在视口正中，不随页面滚动 */}
      <div data-print-hide aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <BaguaRing className="backdrop-ring absolute top-1/2 left-1/2 size-[88vmin] max-h-[720px] max-w-[720px] -translate-x-1/2 -translate-y-1/2 text-gold opacity-[0.07] dark:opacity-[0.1]" />
        {/* 两侧留白处竖排经句：与首页「每日一段」同一组摘句，每天各换一句（三处互不相同）；只在宽屏放得下时出现 */}
        <SideVerse side="left" item={pick(SIDE, 0)} />
        <SideVerse side="right" item={pick(SIDE, Math.floor(SIDE.length / 2))} />
      </div>
      {/* 云纹：贴在整页最底部（页脚下沿），滚到页尾才看见 */}
      <div data-print-hide aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-16 overflow-hidden">
        <CloudBand className="size-full text-gold opacity-[0.16] dark:opacity-[0.2]" />
      </div>
    </>,
    document.body
  );
}

type Passage = (typeof daily.items)[number];
/** 两侧只取短句（二十字以内），竖排一行放得下 */
const SIDE = daily.items.filter((d) => [...d.text].length <= 20);
/** 按日序轮流取一句；offset 让左右两句错开，也与扉页那句（按全组日序取）基本不撞 */
function pick(list: Passage[], offset: number): Passage {
  const n = list.length;
  const i = (((today() + offset + 37) % n) + n) % n;
  return list[i];
}

/** 宽屏两侧留白里的一行竖排经句，墨色极淡；出处为经名 */
function SideVerse({ side, item }: { side: 'left' | 'right'; item: Passage }) {
  return (
    <div
      className={`absolute top-1/2 hidden -translate-y-1/2 gap-3 font-kai text-ink [writing-mode:vertical-rl] min-[1440px]:flex ${
        side === 'left' ? 'left-[max(1.5rem,calc((100vw-80rem)/4))]' : 'right-[max(1.5rem,calc((100vw-80rem)/4))]'
      }`}
    >
      <span className="text-xl whitespace-nowrap tracking-[0.4em] opacity-[0.13] dark:opacity-[0.16]">{item.text}</span>
      <span className="text-sm whitespace-nowrap tracking-[0.3em] opacity-[0.12] dark:opacity-[0.15]">《{item.title}》</span>
    </div>
  );
}

/**
 * 先天八卦（伏羲八卦）：乾南坤北、离东坎西、兑东南、震东北、巽西南、艮西北。
 * 照古图上南下北、左东右西摆，自上顺时针为 乾 巽 坎 艮 坤 震 离 兑。
 * 每卦三爻由内向外为初、二、三爻（阳爻一画，阴爻断开）。
 */
const TRIGRAMS: { name: string; lines: [number, number, number] }[] = [
  { name: '乾', lines: [1, 1, 1] },
  { name: '巽', lines: [0, 1, 1] },
  { name: '坎', lines: [0, 1, 0] },
  { name: '艮', lines: [0, 0, 1] },
  { name: '坤', lines: [0, 0, 0] },
  { name: '震', lines: [1, 0, 0] },
  { name: '离', lines: [1, 0, 1] },
  { name: '兑', lines: [1, 1, 0] },
];

function BaguaRing({ className = '' }: { className?: string }) {
  const R = [60, 68, 76]; // 初、二、三爻所在半径
  const half = 13; // 爻长的一半
  const gap = 3.2; // 阴爻中间断开的一半
  return (
    <svg viewBox="-100 -100 200 200" className={className} fill="none" stroke="currentColor">
      {/* 内外界圈 */}
      <circle r="96" strokeWidth="0.6" />
      <circle r="93" strokeWidth="0.3" />
      <circle r="52" strokeWidth="0.6" />
      <circle r="49" strokeWidth="0.3" />
      {/* 环心太极：阴鱼淡填，阳鱼留白，两点鱼眼；随环一起转 */}
      <circle r="38" strokeWidth="0.6" />
      <path d="M0,-38 A38,38 0 0 1 0,38 A19,19 0 0 1 0,0 A19,19 0 0 0 0,-38 Z" fill="currentColor" fillOpacity="0.45" strokeWidth="0.4" />
      <circle cy="-19" r="5" fill="currentColor" fillOpacity="0.45" stroke="none" />
      <circle cy="19" r="5" fill="var(--color-paper, #f4efe4)" stroke="currentColor" strokeWidth="0.4" />
      {/* 二十四刻度：每卦三格 */}
      {Array.from({ length: 24 }, (_, i) => (
        <line key={i} y1="-93" y2="-89" strokeWidth={i % 3 === 0 ? 0.6 : 0.3} transform={`rotate(${i * 15 + 22.5})`} />
      ))}
      {TRIGRAMS.map((g, i) => (
        <g key={g.name} transform={`rotate(${i * 45})`}>
          {g.lines.map((yang, k) =>
            yang ? (
              <line key={k} x1={-half} x2={half} y1={-R[k]} y2={-R[k]} strokeWidth="3.4" />
            ) : (
              <g key={k} strokeWidth="3.4">
                <line x1={-half} x2={-gap} y1={-R[k]} y2={-R[k]} />
                <line x1={gap} x2={half} y1={-R[k]} y2={-R[k]} />
              </g>
            )
          )}
          <text y="-82.5" textAnchor="middle" fontSize="7" fill="currentColor" stroke="none" className="font-kai">
            {g.name}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** 卷云纹：一朵云头（大卷、小卷）接一道波，横向连续铺满；上沿渐隐 */
function CloudBand({ className = '' }: { className?: string }) {
  return (
    <svg className={className} preserveAspectRatio="none" aria-hidden>
      <defs>
        <pattern id="dao-cloud" width="160" height="64" patternUnits="userSpaceOnUse">
          <g fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            {/* 底波 */}
            <path d="M0 52 C 20 52 26 40 44 40 S 70 52 80 52 S 116 40 124 40 S 150 52 160 52" />
            {/* 大云头：外卷、内卷 */}
            <path d="M44 40 C 30 40 24 28 30 19 C 36 10 52 11 55 21 C 58 30 48 35 43 29 C 39 24 44 19 48 22" />
            <path d="M55 21 C 60 12 74 12 76 22 C 77 29 70 32 67 27" />
            {/* 小云头（反向） */}
            <path d="M124 40 C 134 40 140 31 136 25 C 132 19 122 21 122 28 C 122 33 128 34 130 30" />
          </g>
        </pattern>
        <linearGradient id="dao-cloud-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.45" stopColor="#fff" stopOpacity="1" />
        </linearGradient>
        <mask id="dao-cloud-mask">
          <rect width="100%" height="100%" fill="url(#dao-cloud-fade)" />
        </mask>
      </defs>
      <rect width="100%" height="100%" fill="url(#dao-cloud)" mask="url(#dao-cloud-mask)" />
    </svg>
  );
}
