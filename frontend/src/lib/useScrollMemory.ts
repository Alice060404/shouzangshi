import { useEffect, useRef, type RefObject } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * 记住这一页的滚动位置（按历史记录项存在 sessionStorage）：从别的页面返回时，内容载好（ready）后回到原处。
 * root 是这一页的根元素：路由切换时 Suspense 会先把它隐藏，隐藏时页面变短引起的滚动不记。
 */
export function useScrollMemory(ready: boolean, root: RefObject<HTMLElement>) {
  const { key } = useLocation();
  const keyRef = useRef(key);
  keyRef.current = key;
  const restored = useRef(false);

  useEffect(() => {
    if (restored.current || !ready) return;
    restored.current = true;
    const y = Number(sessionStorage.getItem(`scroll:${key}`));
    if (y > 0) window.scrollTo({ top: y, behavior: 'instant' });
  }, [ready, key]);

  // 网址换了（筛选、打开详情都用 replace，键会变）时把当前位置记到新键下
  useEffect(() => {
    const save = () => {
      if (!restored.current || !root.current?.offsetParent) return;
      try {
        sessionStorage.setItem(`scroll:${keyRef.current}`, String(Math.round(window.scrollY)));
      } catch {
        /* ignore */
      }
    };
    save();
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, [key, root]);
}
