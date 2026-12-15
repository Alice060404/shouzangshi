/**
 * 历法：公历日 → 农历、干支、节气、道历纪年。不依赖第三方库：
 * - 农历查表（1900–2100，见 LUNAR_YEARS）；
 * - 节气按太阳视黄经自算（Meeus《天文算法》第 25 章低精度公式，误差在一刻钟内），取东八区日期；
 *   交节时刻离子夜太近、算差一天的 14 处另表修正（TERM_FIX）。
 * 农历、节气、日干支都与 lunar-javascript 逐日对照过 1901–2099 年，全部一致（见 ROADMAP「道历」）。
 *
 * 日期统一用「日序」：1970-01-01 起的天数（与时区无关的公历日）。
 */

export const MIN_YEAR = 1901;
export const MAX_YEAR = 2099;

const DAY_MS = 86_400_000;

/** 公历年月日 → 日序 */
export const dayOf = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m - 1, d) / DAY_MS);

/** 日序 → 公历年月日、星期（0 = 周日） */
export function ymdOf(n: number) {
  const t = new Date(n * DAY_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), week: t.getUTCDay() };
}

/** 本机当天的日序 */
export function today() {
  const t = new Date();
  return dayOf(t.getFullYear(), t.getMonth() + 1, t.getDate());
}

// ---------- 干支 ----------

export const STEMS = '甲乙丙丁戊己庚辛壬癸';
export const BRANCHES = '子丑寅卯辰巳午未申酉戌亥';
/** 第 i 个干支（0 = 甲子） */
export const ganzhi = (i: number) => STEMS[((i % 10) + 10) % 10] + BRANCHES[((i % 12) + 12) % 12];
/** 日序的日干支序号：1970-01-01 为辛巳（17） */
export const dayGzIndex = (n: number) => (((n + 17) % 60) + 60) % 60;
/** 农历年的干支序号：公元 4 年为甲子 */
export const yearGzIndex = (lunarYear: number) => (((lunarYear - 4) % 60) + 60) % 60;

// ---------- 农历 ----------

export interface LunarDate {
  /** 农历年对应的公历年（春节所在年） */
  year: number;
  month: number;
  leap: boolean;
  day: number;
}

const CN_NUM = '一二三四五六七八九十';

/**
 * 农历 1900–2100 年，每年一个数：第 0–11 位为正月至十二月是否大月（30 天），第 12–15 位为闰几月（0 无闰），
 * 第 16 位为闰月是否大月，第 17 位起为正月初一距公历 1 月 1 日的天数。
 * 由 lunar-javascript（寿星万年历算法，与紫金山天文台历书一致）生成；浏览器自带的 Intl 中国历在 1917、1987、2027、2030 等
 * 11 个年份与历书不合，不用。
 */
const LUNAR_YEARS = [
  0x3c8bd2, 0x620752, 0x4c0ea5, 0x385b2a, 0x5c064b, 0x440a9b, 0x314aa6, 0x56056a, 0x400b59, 0x2a2baa,
  0x500752, 0x3a6da5, 0x600b25, 0x480a4b, 0x335a4b, 0x5802ad, 0x42056b, 0x2c25b5, 0x520da9, 0x3f7e92,
  0x640e92, 0x4c0d25, 0x365d2d, 0x5c0a56, 0x4602b6, 0x2f4ad5, 0x5606d4, 0x400ea9, 0x2c2f4a, 0x500e92,
  0x3a66a6, 0x5e052b, 0x480a57, 0x335956, 0x580b5a, 0x4406d4, 0x2f3761, 0x520749, 0x3d7b13, 0x620a93,
  0x4c052b, 0x35651b, 0x5a0aad, 0x46056a, 0x314da5, 0x560ba4, 0x400b49, 0x2a2d4b, 0x500a95, 0x387aad,
  0x5e0536, 0x480aad, 0x355aca, 0x5805b2, 0x420da5, 0x2f3ea2, 0x540d4a, 0x3c8595, 0x600a97, 0x4c0556,
  0x366575, 0x5a0ad5, 0x4606d2, 0x304755, 0x560ea5, 0x40064a, 0x28364f, 0x4e0a9b, 0x3a7ada, 0x5e056a,
  0x480b69, 0x345bb2, 0x5a0b52, 0x420b25, 0x2c4b2b, 0x520a4b, 0x3c8aab, 0x6002ad, 0x4a056d, 0x3765a9,
  0x5c0da9, 0x460d92, 0x304e95, 0x560d25, 0x40ae4d, 0x640a56, 0x4e02b6, 0x3862f5, 0x5e06d5, 0x480ea9,
  0x345f52, 0x5a0e92, 0x440d26, 0x2c352e, 0x500a57, 0x3c8ad6, 0x62035a, 0x4a06d5, 0x365b69, 0x5c0749,
  0x460693, 0x2e4a9b, 0x54052b, 0x3e0a5b, 0x2a2aae, 0x4e056a, 0x387dd5, 0x600ba4, 0x4a0b49, 0x325d53,
  0x580a95, 0x42052d, 0x2c455d, 0x500ab5, 0x3c9baa, 0x6205d2, 0x4c0da5, 0x376e8a, 0x5c0d4a, 0x460c95,
  0x304a9e, 0x540556, 0x3e0ab5, 0x2a2ada, 0x5006d2, 0x386765, 0x5e0725, 0x48064b, 0x325657, 0x560cab,
  0x42055a, 0x2c356e, 0x520b69, 0x3cbf52, 0x620b52, 0x4c0b25, 0x376d0b, 0x5a0a4b, 0x4404ab, 0x2e52bb,
  0x5405ad, 0x3e0b6a, 0x2a2daa, 0x500d92, 0x3a7ea5, 0x5e0d25, 0x480a55, 0x335a4d, 0x5804b6, 0x4005b5,
  0x2d36d2, 0x520ec9, 0x3e8f92, 0x620e92, 0x4c0d26, 0x376516, 0x5a0a57, 0x4404d6, 0x2f4365, 0x540755,
  0x400749, 0x28374b, 0x4e0693, 0x387aab, 0x5e052b, 0x460a5b, 0x325aba, 0x58056a, 0x420b65, 0x2c4baa,
  0x520b4a, 0x3c8d95, 0x620a95, 0x4a052d, 0x34656d, 0x5a0ab5, 0x4605aa, 0x2e45d5, 0x540da5, 0x400d4a,
  0x2a3e4d, 0x4e0c96, 0x387cce, 0x5e0556, 0x480ab5, 0x335ad2, 0x5806d2, 0x420ea5, 0x2e472a, 0x50068b,
  0x3a8697, 0x6004ab, 0x4a055b, 0x356556, 0x5a0b6a, 0x460752, 0x304b95, 0x540b45, 0x3e0a8b, 0x282a4f,
  0x4e04ab,
];
const LUNAR_FIRST = 1900;

interface LunarMonth {
  month: number;
  leap: boolean;
  days: number;
}

const monthsCache = new Map<number, LunarMonth[]>();
/** 农历某年的各月（含闰月，按先后） */
function monthsOf(y: number): LunarMonth[] {
  const hit = monthsCache.get(y);
  if (hit) return hit;
  const v = LUNAR_YEARS[y - LUNAR_FIRST];
  const leap = (v >> 12) & 0xf;
  const r: LunarMonth[] = [];
  for (let m = 1; m <= 12; m++) {
    r.push({ month: m, leap: false, days: (v >> (m - 1)) & 1 ? 30 : 29 });
    if (m === leap) r.push({ month: m, leap: true, days: (v >> 16) & 1 ? 30 : 29 });
  }
  monthsCache.set(y, r);
  return r;
}
/** 农历某年正月初一的日序 */
const newYearOf = (y: number) => dayOf(y, 1, 1) + (LUNAR_YEARS[y - LUNAR_FIRST] >> 17);

/** 日序 → 农历（含所在月的天数） */
export function lunarOf(n: number): LunarDate & { monthDays: number } {
  let y = ymdOf(n).y;
  if (n < newYearOf(y)) y--;
  let rest = n - newYearOf(y);
  for (const m of monthsOf(y)) {
    if (rest < m.days) return { year: y, month: m.month, leap: m.leap, day: rest + 1, monthDays: m.days };
    rest -= m.days;
  }
  throw new RangeError(`农历超出范围：${n}`);
}

/** 农历日期 → 日序（没有这一天，如小月三十、无此闰月，返回 undefined） */
export function dayOfLunar(y: number, month: number, day: number, leap = false): number | undefined {
  if (y < LUNAR_FIRST || y >= LUNAR_FIRST + LUNAR_YEARS.length) return undefined;
  let n = newYearOf(y);
  for (const m of monthsOf(y)) {
    if (m.month === month && m.leap === leap) return day <= m.days ? n + day - 1 : undefined;
    n += m.days;
  }
  return undefined;
}

const MONTH_NAMES = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
export const lunarMonthName = (l: Pick<LunarDate, 'month' | 'leap'>) => `${l.leap ? '闰' : ''}${MONTH_NAMES[l.month - 1]}月`;
export function lunarDayName(d: number) {
  if (d === 10) return '初十';
  if (d === 20) return '二十';
  if (d === 30) return '三十';
  return ['初', '十', '廿'][Math.floor(d / 10)] + CN_NUM[(d % 10) - 1];
}

/** 汉字数字纪年：4723 → 四七二三 */
export const cnYear = (y: number) => [...String(y)].map((c) => '〇一二三四五六七八九'[+c]).join('');
/** 道历纪年：公元 + 2697（以黄帝纪元为准，随农历年） */
export const daoYear = (lunarYear: number) => lunarYear + 2697;

// ---------- 节气 ----------

/** 从小寒（太阳黄经 285°）起，每 15° 一个 */
export const TERMS = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至',
  '小暑', '大暑', '立秋', '处暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
] as const;
export type Term = (typeof TERMS)[number];

const RAD = Math.PI / 180;
const JD_EPOCH = 2440587.5; // 1970-01-01 0h UT

/** 太阳视黄经（度），jde 为力学时儒略日 */
function sunLongitude(jde: number) {
  const T = (jde - 2451545) / 36525;
  const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
  const M = (357.52911 + 35999.05029 * T - 0.0001537 * T * T) * RAD;
  const C =
    (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M) +
    (0.019993 - 0.000101 * T) * Math.sin(2 * M) +
    0.000289 * Math.sin(3 * M);
  const omega = (125.04 - 1934.136 * T) * RAD;
  return L0 + C - 0.00569 - 0.00478 * Math.sin(omega);
}

/** ΔT（秒），Espenak–Meeus 多项式 */
function deltaT(y: number) {
  if (y < 1920) {
    const t = y - 1900;
    return -2.79 + 1.494119 * t - 0.0598939 * t ** 2 + 0.0061966 * t ** 3 - 0.000197 * t ** 4;
  }
  if (y < 1941) {
    const t = y - 1920;
    return 21.2 + 0.84493 * t - 0.0761 * t ** 2 + 0.0020936 * t ** 3;
  }
  if (y < 1961) {
    const t = y - 1950;
    return 29.07 + 0.407 * t - t ** 2 / 233 + t ** 3 / 2547;
  }
  if (y < 1986) {
    const t = y - 1975;
    return 45.45 + 1.067 * t - t ** 2 / 260 - t ** 3 / 718;
  }
  if (y < 2005) {
    const t = y - 2000;
    return 63.86 + 0.3345 * t - 0.060374 * t ** 2 + 0.0017275 * t ** 3 + 0.000651814 * t ** 4 + 0.00002373599 * t ** 5;
  }
  if (y < 2050) {
    const t = y - 2000;
    return 62.92 + 0.32217 * t + 0.005589 * t ** 2;
  }
  return -20 + 32 * ((y - 1820) / 100) ** 2 - 0.5628 * (2150 - y);
}

/** 交节时刻离子夜几分钟内、公式算差一天的（据 lunar-javascript 逐年对照得出） */
const TERM_FIX: Record<string, number> = {
  '1912寒露': 1, '1917大雪': 1, '1923雨水': -1, '1950谷雨': -1, '1951冬至': 1, '2008小满': 1, '2014惊蛰': 1,
  '2016小暑': 1, '2045小暑': 1, '2047惊蛰': 1, '2051春分': -1, '2082大寒': 1, '2084芒种': 1, '2097立夏': 1,
};

const termCache = new Map<number, number[]>();

/** 公历某年 24 节气（小寒 … 冬至）所在的日序（东八区） */
export function termsOfYear(y: number): number[] {
  const hit = termCache.get(y);
  if (hit) return hit;
  const dt = deltaT(y) / 86400;
  const r = TERMS.map((_, k) => {
    const target = (285 + 15 * k) % 360;
    let jde = JD_EPOCH + dayOf(y, 1, 6) + k * 15.22;
    for (let i = 0; i < 6; i++) {
      const diff = ((((target - sunLongitude(jde)) % 360) + 540) % 360) - 180;
      jde += (diff * 365.2422) / 360;
    }
    return Math.floor(jde - dt - JD_EPOCH + 8 / 24) + (TERM_FIX[`${y}${TERMS[k]}`] ?? 0);
  });
  termCache.set(y, r);
  return r;
}

/** 日序当天的节气（没有则 undefined） */
export function termOf(n: number): Term | undefined {
  const k = termsOfYear(ymdOf(n).y).indexOf(n);
  return k < 0 ? undefined : TERMS[k];
}

/**
 * 某个节日从 from（日序）起最近的一次：农历月日（小月无三十的取二十九），或节气名（如「夏至」）。
 * 经目信息页的圣诞链接用它打开道历的那一天；算不出（超出可查年份）返回 undefined。
 */
export function nextFeastDay(x: { month?: number; day?: number; term?: string }, from: number): number | undefined {
  const { y } = ymdOf(from);
  for (const yy of [y - 1, y, y + 1]) {
    let n: number | undefined;
    if (x.term) {
      const k = TERMS.indexOf(x.term as Term);
      if (k >= 0 && yy >= MIN_YEAR && yy <= MAX_YEAR) n = termsOfYear(yy)[k];
    } else if (x.month && x.day) {
      n = dayOfLunar(yy, x.month, x.day) ?? (x.day === 30 ? dayOfLunar(yy, x.month, 29) : undefined);
    }
    if (n !== undefined && n >= from) return n;
  }
  return undefined;
}
