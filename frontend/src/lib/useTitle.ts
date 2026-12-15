import { useEffect } from 'react';

const SITE = '守藏室';
/** 首页标题，与服务器写进 HTML 的一致（backend/src/seo.ts HOME_TITLE） */
const HOME = `${SITE} · 道藏与道教文化数字典藏`;

/**
 * 浏览器标签页标题：「邓帅讳 · 讳字 · 守藏室」。
 * 传 null 表示这一页不管标题（如道藏打开了某卷，标题由阅读器按经名、卷名设）；不传或传空串用首页标题「守藏室 · 道藏与道教文化数字典藏」。
 */
export function useTitle(title?: string | null) {
  useEffect(() => {
    if (title === null) return;
    document.title = title ? `${title} · ${SITE}` : HOME;
  }, [title]);
}
