/**
 * 道韵曲目的类型与播放地址：不带曲目表本身（bili-audio.json），常驻的播放器（contexts/BiliPlayer）只引这里，
 * 曲目表随道韵页、阅读页按需载入。
 */
export interface BiliAudioItem {
  /** 本站编号，如 B04；曲目网址 /audio?id=B04 */
  id: string;
  bvid: string;
  page: number;
  title: string;
  biliTitle: string;
  category: string;
  /** 秒 */
  duration: number;
  uploader: string;
  uploaderTag: string;
  uploaderUrl: string;
  /** 宫观（标题、介绍里写明的才填） */
  place?: string;
  /** 韵腔 */
  yun?: string;
  /** 转载视频注明的最初出处 */
  origin?: { name: string; url?: string };
  intro: string;
  sourceText?: { title: string; juan?: string; to: string };
  /** 对应的神仙圣诞（shengdan.json 的 id）：圣诞当天「今日一曲」优先推荐 */
  shengdan?: string[];
  /** 可并排对照的同一种功课（如「早课」「晚课」）：展开时列出同组的其他宫观、韵腔 */
  compare?: string[];
}

export const videoUrl = (x: BiliAudioItem) => `https://www.bilibili.com/video/${x.bvid}/${x.page > 1 ? `?p=${x.page}` : ''}`;
/** auto：读者点了「上一首 / 下一首」时自动开播；点开曲目、打开转发的网址时不自动播 */
export const playerUrl = (x: BiliAudioItem, auto = false) =>
  `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(x.bvid)}&page=${x.page}&danmaku=0&autoplay=${auto ? 1 : 0}`;
