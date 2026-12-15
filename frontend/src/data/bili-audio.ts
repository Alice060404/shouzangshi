/**
 * 道韵曲目：数据在 bili-audio.json（后端的校验脚本、搜索引擎输出也读它），这里加类型与常用的派生值。
 * 通过哔哩哔哩官方 iframe 播放器在原站播放，本站不抓取或托管音视频流。
 */
import data from './bili-audio.json';

export type { BiliAudioItem } from './bili-types';
export { playerUrl, videoUrl } from './bili-types';
import type { BiliAudioItem } from './bili-types';

export const BILI_CATEGORIES: readonly string[] = data.categories;
export const BILI_AUDIOS: BiliAudioItem[] = data.items;

/** 「读原经」所指的经，如 /daozang/OT0128/2 → OT0128 */
export const textIdOf = (x: BiliAudioItem) => x.sourceText?.to.match(/^\/daozang\/([^/]+)/)?.[1]?.toUpperCase();

/** 某部经可听的曲目（阅读页的「道韵」提示用） */
export function audiosForText(tid: string): BiliAudioItem[] {
  const t = tid.toUpperCase();
  return BILI_AUDIOS.filter((x) => textIdOf(x) === t);
}

/** 筛选项：出现过的值及条数，按条数多少排 */
export function facet(key: 'place' | 'yun'): [value: string, n: number][] {
  const m = new Map<string, number>();
  for (const x of BILI_AUDIOS) if (x[key]) m.set(x[key]!, (m.get(x[key]!) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
}
