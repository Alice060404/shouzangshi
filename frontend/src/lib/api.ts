import type { Catalog, Huizi, HuiziCategory, HuiziDetail, HuiziText, Related, SearchResponse, SearchSort, TextDetail, TextListItem, TitleItem, VolumeDoc } from './types';
import { t } from '../i18n';

const cache = new Map<string, Promise<unknown>>();

async function get<T>(url: string, useCache = true): Promise<T> {
  if (useCache && cache.has(url)) return cache.get(url) as Promise<T>;
  const p = fetch(url).then(async (r) => {
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? t('请求失败（{s}）', { s: r.status }));
    return r.json() as Promise<T>;
  });
  if (useCache) {
    cache.set(url, p);
    p.catch(() => cache.delete(url));
  }
  return p;
}

const qs = (params: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
};

export const api = {
  /** 目录分组与部数（目录树先只取这个） */
  catalog: () => get<Catalog>('/api/catalog'),
  /** 一组的经目（展开该组时才取） */
  textsIn: (group: string) => get<TextListItem[]>(`/api/texts${qs({ group })}`),
  /** 某一时代成书的经目（道史页「本期经目」） */
  textsOfEra: (era: string) => get<TextListItem[]>(`/api/texts${qs({ era })}`),
  /** 全部经名（简、繁、异名），供目录「按经名查找」；输入时才取 */
  titles: () => get<TitleItem[]>('/api/texts/titles'),
  /** 一部经的元数据与卷目 */
  text: (id: string, trad = false) => get<TextDetail>(`/api/texts/${id.toLowerCase()}${trad ? '?t=1' : ''}`),
  /** 一卷正文；繁体时另附简体 AST */
  volume: (id: string, juan: number, trad = false) =>
    get<VolumeDoc>(`/api/texts/${id.toLowerCase()}/${juan}${trad ? '?t=1' : ''}`),
  /** 全文检索；bodyOnly 时只搜经名与正文，不搜注文；qi 时「炁、气同搜」；group、era 按部类、朝代筛选；text 只搜一部经；sort 排法 */
  search: (
    q: string,
    o: {
      offset?: number;
      limit?: number;
      bodyOnly?: boolean;
      qi?: boolean;
      group?: string | null;
      era?: string | null;
      text?: string | null;
      sort?: SearchSort;
    } = {}
  ) =>
    get<SearchResponse>(
      `/api/search${qs({
        q,
        offset: o.offset || undefined,
        limit: o.limit || undefined,
        scope: o.bodyOnly ? 'body' : undefined,
        qi: o.qi ? 1 : undefined,
        group: o.group || undefined,
        era: o.era || undefined,
        text: o.text || undefined,
        sort: o.sort && o.sort !== 'rel' ? o.sort : undefined,
      })}`
    ),
  huizi: (p: { category?: string; q?: string; text?: string } = {}) => get<Huizi[]>(`/api/huizi${qs(p)}`),
  huiziOne: (id: string) => get<HuiziDetail>(`/api/huizi/${encodeURIComponent(id)}`),
  huiziCategories: () => get<HuiziCategory[]>('/api/huizi/categories'),
  /** 有讳字的经（讳字页「按出处经」、经目信息页「本经讳字」） */
  huiziTexts: () => get<HuiziText[]>('/api/huizi/texts'),
  /** 引到这部经的神仙圣诞、道史大事、道韵曲目（经目信息页「相关」） */
  related: (id: string) => get<Related>(`/api/related/${encodeURIComponent(id)}`),
  /** 免登录勘误上报 */
  submitErrata: async (payload: {
    scope: 'text' | 'volume';
    textId: string;
    juan?: number;
    script: 'simp' | 'trad';
    category: 'typo' | 'glyph' | 'punctuation' | 'structure' | 'other';
    quote?: string;
    context?: string;
    suggestion: string;
    contact?: string;
    turnstileToken?: string;
    website?: string;
  }): Promise<{ ok: true; id?: number }> => {
    const r = await fetch('/api/errata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await r.json().catch(() => null)) as { ok?: boolean; id?: number; error?: string } | null;
    if (!r.ok) throw new Error(data?.error ?? t('提交失败（{s}）', { s: r.status }));
    return { ok: true, id: data?.id };
  },
};
