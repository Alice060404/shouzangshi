/**
 * 缓存策略（Cache-Control）。
 *
 * max-age 给浏览器，s-maxage 给 Cloudflare 边缘：经 Cloudflare 代理时，大部分阅读请求在边缘命中，
 * 不再回源到 1 核服务器。Cloudflare 默认不缓存 JSON，需在后台为 /api/* 配置缓存规则
 * （Edge TTL 选「使用源站 Cache-Control」），见 deploy/CLOUDFLARE.md。
 *
 * 导入新经文后，边缘最多 s-maxage 时长内仍返回旧内容；需要立即生效时在 Cloudflare 后台清除缓存。
 */
export const CACHE = {
  /** 单卷正文：浏览器只存 5 分钟，与书影清单一致（改过叶码的卷，两边新旧不一就标不出书影对应的经文）；边缘存一天，发布时清 */
  content: 'public, max-age=300, s-maxage=86400',
  /** 目录、讳字、音频列表 */
  catalog: 'public, max-age=300, s-maxage=3600',
  /** 检索结果：热门词在边缘缓存，挡住重复请求 */
  search: 'public, max-age=60, s-maxage=600',
  /** 健康检查、错误响应（404 / 429 / 500）：任何一层都不缓存 */
  none: 'no-store',
} as const;
