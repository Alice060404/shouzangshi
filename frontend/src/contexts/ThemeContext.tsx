import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

type Theme = 'light' | 'dark';
const KEY = 'dao-theme';

/** origin：切换从哪一点（通常是按钮中心，视口坐标）向外扩散 */
type Toggle = (origin?: { x: number; y: number }) => void;
const ThemeCtx = createContext<{ theme: Theme; toggle: Toggle }>({ theme: 'light', toggle: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    // 浏览器地址栏、状态栏的颜色跟着站内的主题切换走（index.html 里按系统深浅色写了两条，这里都改成当前纸色）
    const paper = getComputedStyle(document.documentElement).getPropertyValue('--c-paper').trim();
    if (paper) document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => (m.content = paper));
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      /* 隐私模式下忽略 */
    }
  }, [theme]);

  /**
   * 切换主题：新主题从 origin 处像一团光向外漫开（视图过渡 + 边缘柔和的圆形遮罩，样式见 index.css「主题切换」），
   * 不是整屏同时一变。浏览器不支持视图过渡、或系统设了「减少动态效果」时，照旧直接切换。
   */
  const toggle = useCallback<Toggle>((origin) => {
    const next = () => {
      const root = document.documentElement;
      const to: Theme = root.classList.contains('dark') ? 'light' : 'dark';
      // 先同步改好 class，视图过渡拍「新画面」时颜色已是新主题
      root.classList.toggle('dark', to === 'dark');
      flushSync(() => setTheme(to));
    };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!doc.startViewTransition || reduce) {
      next();
      return;
    }
    const x = origin?.x ?? window.innerWidth - 40;
    const y = origin?.y ?? 32;
    // 扩散到最远的屏幕角为止
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    const st = document.documentElement.style;
    st.setProperty('--vt-x', `${x}px`);
    st.setProperty('--vt-y', `${y}px`);
    st.setProperty('--vt-end', `${Math.ceil(r) + 160}px`);
    doc.startViewTransition(next);
  }, []);
  return <ThemeCtx.Provider value={{ theme, toggle }}>{children}</ThemeCtx.Provider>;
}

export const useTheme = () => useContext(ThemeCtx);
