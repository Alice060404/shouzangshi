import { useEffect } from 'react';
import { useLang, t } from '../i18n';

/**
 * 浏览器标签页标题：「邓帅讳 · 讳字 · 守藏室」。
 * 传 null 表示这一页不管标题（如道藏打开了某卷，标题由阅读器按经名、卷名设）；不传或传空串用首页标题「守藏室 · 道藏与道教文化数字典藏」。
 */
export function useTitle(title?: string | null) {
  // title 由调用处按当前语言译好；站名、首页标题在这里译
  const { lang } = useLang();
  useEffect(() => {
    if (title === null) return;
    // 首页标题与服务器写进 HTML 的一致（backend/src/seo.ts HOME_TITLE）
    document.title = title ? `${title} · ${t('守藏室')}` : `${t('守藏室')} · ${t('道藏与道教文化数字典藏')}`;
  }, [title, lang]);
}
