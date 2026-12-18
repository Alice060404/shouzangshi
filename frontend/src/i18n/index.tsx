/**
 * 界面语言：简体中文（原文）、繁体中文（台湾正体）、英文。只管界面与说明文字，经文、讳字、经名、引文不随之变。
 *
 * 写法：界面文字照旧写简体中文，外面套 t()：t('检索经文')、t('共 {n} 部', { n })。
 * 简体原文就是键；繁体表（zh-Hant.json）由 npm run i18n 用 opencc（台湾用语）从键生成，个别改字写进 zh-Hant.fix.json；
 * 英文表（en.json）人工翻译，npm run i18n 会列出缺译与已不用的条目。查不到译文时显示简体原文。
 *
 * 英文里的复数：{n:text|texts}，n 为 1 时取前一个。
 * 句中夹链接等元素时用 tn()：tn('烦请来信告知：{mail}', { mail: <a …/> }) 返回 ReactNode。
 *
 * 组件里用 useT() 取 t（语言变时组件跟着重绘）；不在组件里的代码可直接 import { t }，但调用它的组件要用过 useT()。
 */
import { createContext, Fragment, startTransition, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Lang = 'zh-Hans' | 'zh-Hant' | 'en';
export const LANGS: { lang: Lang; label: string; short: string }[] = [
  { lang: 'zh-Hans', label: '简体中文', short: '简' },
  { lang: 'zh-Hant', label: '繁體中文', short: '繁' },
  { lang: 'en', label: 'English', short: 'EN' },
];
const KEY = 'dao-lang';
/** 阅读器简繁偏好（ScriptureReader、TextInfo 用 usePersistentState 存这个键） */
export const READER_TRAD_KEY = 'dao-reader-trad';
/** 界面换成简体 / 繁体时发出，打开着的阅读器跟着换（detail：是否繁体） */
export const READER_TRAD_EVENT = 'dao-reader-trad';

type Dict = Record<string, string>;
const dicts: Partial<Record<Lang, Dict>> = { 'zh-Hans': {} };
const loaders: Record<Exclude<Lang, 'zh-Hans'>, () => Promise<{ default: Dict }>> = {
  'zh-Hant': () => import('./zh-Hant.json'),
  en: () => import('./en.json'),
};

let current: Lang = 'zh-Hans';
export const getLang = () => current;

/** 首次来访：按浏览器语言（台港澳、Hant → 繁体，其他中文 → 简体，非中文 → 英文）；搜索引擎一律简体（本站收录的是简体） */
function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'zh-Hans' || saved === 'zh-Hant' || saved === 'en') return saved;
  } catch {
    /* 隐私模式 */
  }
  if (/bot|crawl|spider|slurp|preview|lighthouse/i.test(navigator.userAgent)) return 'zh-Hans';
  const first = (navigator.languages?.[0] ?? navigator.language ?? 'zh-CN').toLowerCase();
  if (!first.startsWith('zh')) return 'en';
  return /hant|-tw|-hk|-mo/.test(first) ? 'zh-Hant' : 'zh-Hans';
}

async function load(lang: Lang) {
  if (!dicts[lang]) dicts[lang] = (await loaders[lang as Exclude<Lang, 'zh-Hans'>]()).default;
}

function apply(lang: Lang) {
  current = lang;
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'zh-Hans' ? 'zh-CN' : lang === 'zh-Hant' ? 'zh-TW' : 'en';
}

/** 换成某语言（载入译文表），不经 React：测试与 initLang 用；页面上切换用 useLang().setLang */
export async function loadLang(lang: Lang) {
  await load(lang);
  apply(lang);
}

/** 挂载前调用：定下语言并载入其译文表（简体不用载） */
export async function initLang() {
  const lang = detect();
  try {
    await load(lang);
    apply(lang);
  } catch {
    apply('zh-Hans');
  }
}

type Params = Record<string, string | number>;

function lookup(key: string) {
  return dicts[current]?.[key] ?? key;
}

function fill(s: string, params?: Params) {
  if (!params) return s;
  return s.replace(/\{(\w+)(?::([^{}|]*)\|([^{}]*))?\}/g, (m, name: string, one?: string, many?: string) => {
    if (!(name in params)) return m;
    const v = params[name];
    return one === undefined ? String(v) : Number(v) === 1 ? one : many!;
  });
}

/**
 * 只作记号、不翻译：写在常量表里的界面文字（如导航项）用 msg('首页') 标出，npm run i18n 才收得到；用的地方再 t(n.label)
 */
export const msg = (key: string) => key;

/** 界面文字：key 为简体原文 */
export function t(key: string, params?: Params): string {
  return fill(lookup(key), params);
}

/** 栏目名的拼音：英文界面的页首标题写成「意译 (拼音)」，如 Taboo Glyphs (Huizi) */
const PINYIN: Record<string, string> = {
  守藏室: 'Shoucang Shi',
  道藏: 'Daozang',
  讳字: 'Huizi',
  道史: 'Daoshi',
  道历: 'Daoli',
  道韵: 'Daoyun',
};

/** 页首标题：英文界面在译名后附拼音 */
export function tp(key: string): string {
  const s = t(key);
  return current === 'en' && PINYIN[key] && !s.includes(PINYIN[key]) ? `${s} (${PINYIN[key]})` : s;
}

/** 同 t，但参数可以是元素（链接、强调等），返回 ReactNode */
export function tn(key: string, params: Record<string, ReactNode>): ReactNode {
  const s = lookup(key);
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of s.matchAll(/\{(\w+)\}/g)) {
    if (!(m[1] in params)) continue;
    out.push(s.slice(last, m.index), <Fragment key={i++}>{params[m[1]]}</Fragment>);
    last = m.index! + m[0].length;
  }
  out.push(s.slice(last));
  return out;
}

const LangCtx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: 'zh-Hans', setLang: () => {} });

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setState] = useState<Lang>(current);
  const setLang = useCallback((l: Lang) => {
    load(l).then(
      () => {
        apply(l);
        // 过渡更新：页面要下载说明数据的译本时（i18n/data.ts 挂起），先留着旧页面，不闪载入中
        startTransition(() => setState(l));
        try {
          localStorage.setItem(KEY, l);
          // 换成简体或繁体界面时，经文也跟着换成同一种字（阅读器的简繁偏好）；英文界面不动经文
          if (l !== 'en') {
            localStorage.setItem(READER_TRAD_KEY, JSON.stringify(l === 'zh-Hant'));
            dispatchEvent(new CustomEvent(READER_TRAD_EVENT, { detail: l === 'zh-Hant' }));
          }
        } catch {
          /* 隐私模式 */
        }
      },
      () => {
        /* 译文表载不下来（离线等）：保持原语言 */
      }
    );
  }, []);
  // 别的标签页换了语言：本页跟着换
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY && (e.newValue === 'zh-Hans' || e.newValue === 'zh-Hant' || e.newValue === 'en')) setLang(e.newValue);
    };
    addEventListener('storage', onStorage);
    return () => removeEventListener('storage', onStorage);
  }, [setLang]);
  return <LangCtx.Provider value={{ lang, setLang }}>{children}</LangCtx.Provider>;
}

/** 当前语言与切换函数 */
export const useLang = () => useContext(LangCtx);

/**
 * 组件里取 t：语言一变，用到它的组件就重绘。每种语言给一个新的函数，
 * 放进 useMemo / useEffect 依赖里的 t 也就跟着语言重算。
 */
export function useT() {
  const { lang } = useContext(LangCtx);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- lang 只用来换出新函数
  return useMemo(() => (key: string, params?: Params) => t(key, params), [lang]);
}
