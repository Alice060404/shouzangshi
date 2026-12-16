/**
 * 说明数据的译本（「关于本站」、栏目简介等，src/data/<name>.json 的繁体、英文版，见 scripts/i18n-data.ts）。
 * 用法：const about = useLocalized('about', aboutData)；按条翻译的用 useItemTr('shengdan')。简体直接用原件；其他语言第一次用到时才下载译本，
 * 下载期间挂起（由外层 Suspense 显示载入中），没有译本或下载失败时用原件。
 */
import { useLang, type Lang } from '.';

type Other = Exclude<Lang, 'zh-Hans'>;
type Loader = () => Promise<{ default: unknown }>;

const LOADERS: Record<string, Partial<Record<Other, Loader>>> = {
  about: {
    'zh-Hant': () => import('./data/about.zh-Hant.json'),
    en: () => import('./data/about.en.json'),
  },
  sections: {
    'zh-Hant': () => import('./data/sections.zh-Hant.json'),
    en: () => import('./data/sections.en.json'),
  },
  // 以下按条翻译：{ 条目 id: { 字段: 译文 } }，用 useItemTr 取
  groups: {
    'zh-Hant': () => import('./data/groups.zh-Hant.json'),
    en: () => import('./data/groups.en.json'),
  },
  'daoli-rules': {
    'zh-Hant': () => import('./data/daoli-rules.zh-Hant.json'),
    en: () => import('./data/daoli-rules.en.json'),
  },
  shengdan: {
    'zh-Hant': () => import('./data/shengdan.zh-Hant.json'),
    en: () => import('./data/shengdan.en.json'),
  },
  'bili-audio': {
    'zh-Hant': () => import('./data/bili-audio.zh-Hant.json'),
    en: () => import('./data/bili-audio.en.json'),
  },
  daoshi: {
    'zh-Hant': () => import('./data/daoshi.zh-Hant.json'),
    en: () => import('./data/daoshi.en.json'),
  },
  // 经目页的提要与时代说明（原文在数据库，按本站编号）
  texts: {
    'zh-Hant': () => import('./data/texts.zh-Hant.json'),
    en: () => import('./data/texts.en.json'),
  },
};
export type DataName = keyof typeof LOADERS;

const cache = new Map<string, unknown>();
const pending = new Map<string, Promise<void>>();

export function useLocalized<T>(name: DataName, base: T): T {
  const { lang } = useLang();
  if (lang === 'zh-Hans') return base;
  const load = LOADERS[name][lang];
  if (!load) return base;
  const key = `${name}.${lang}`;
  if (cache.has(key)) return cache.get(key) as T;
  let p = pending.get(key);
  if (!p) {
    p = load().then(
      (m) => void cache.set(key, m.default),
      () => void cache.set(key, base),
    );
    pending.set(key, p);
  }
  throw p;
}

export type ItemTr = Record<string, Record<string, string | undefined> | undefined>;
const NONE: ItemTr = {};

/**
 * 按条翻译的说明数据（三洞四辅短注、道历规则、神仙圣诞、道韵简介）：返回 { 条目 id: { 字段: 译文 } }，
 * 简体返回空表。取值：tr[id]?.short ?? 原文。神仙圣诞名、规则名在英文界面里是英文释名，页面上与中文名并写。
 */
export const useItemTr = (name: 'groups' | 'daoli-rules' | 'shengdan' | 'bili-audio' | 'daoshi' | 'texts'): ItemTr => useLocalized(name, NONE);
