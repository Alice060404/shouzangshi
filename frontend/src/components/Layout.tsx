import { Suspense, useLayoutEffect } from 'react';
import { Backdrop } from './Backdrop';
import { PageSkeleton } from './Skeleton';
import { WifiOff } from 'lucide-react';
import { Link, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { useBiliPlayer } from '../contexts/BiliPlayer';
import { CONTACT_EMAIL, SITE_HOST } from '../lib/contact';
import { useOnline } from '../lib/offline';
import { ErrorBoundary } from './ErrorBoundary';
import { Header } from './Header';
import { ScrollButtons } from './ScrollButtons';
import { tn, useT } from '../i18n';

/**
 * 点链接进入另一页时回到页首（前端路由默认停在原来的滚动位置）。
 * 只管换了路径的前进：后退由浏览器与各页的 useScrollMemory 复原；筛选、翻页等用 replace 的不动；带 # 的交给该页跳节。
 * 放在内容前面：同一次提交里它先跑，阅读页随后跳到上次读到的地方不受影响。
 */
function ScrollToTop() {
  const { pathname, hash } = useLocation();
  const type = useNavigationType();
  useLayoutEffect(() => {
    if (type === 'PUSH' && !hash) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}

export function Layout() {
  const online = useOnline();
  const { dockHeight } = useBiliPlayer();
  const { pathname } = useLocation();
  const t = useT();
  return (
    <div className="flex min-h-screen flex-col" style={dockHeight ? { paddingBottom: dockHeight } : undefined}>
      {/* 全站背景纹样：正中八卦环与太极、宽屏两侧每日经句、页底云纹（见 Backdrop） */}
      <Backdrop />
      {/* 键盘读者：第一下 Tab 先到这里，回车跳过页头导航直达正文 */}
      <a
        href="#main"
        data-print-hide
        // 不改网址的 #：直接把焦点移到正文（免得前端路由与「关于本站」按 # 跳节的逻辑把它当成换页）
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-paper focus:px-3 focus:py-2 focus:text-sm focus:shadow focus:outline-2 focus:outline-cinnabar"
      >
        {t('跳到正文')}
      </a>
      <Header />
      {!online && (
        <div data-print-hide role="status" className="border-b border-line bg-paper-2 px-4 py-1.5 text-center text-xs text-ink-soft">
          <WifiOff className="mr-1 inline size-3.5 align-[-2px]" />
          {t('当前离线：读过的卷与「离线保存」的经仍可阅读，检索暂不可用')}
        </div>
      )}
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 outline-none sm:px-6 sm:py-8">
        <ScrollToTop />
        {/* 某一页出错：页头页脚照常，换一页就恢复 */}
        <ErrorBoundary resetKey={pathname}>
          {/* 切到还没载入代码的页面时：页头页脚不动，只在内容区显示占位 */}
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>
      <footer data-focus-hide className="mt-12 border-t border-line bg-paper-2/40 px-4 py-8 text-center text-xs text-ink-soft">
        <p className="font-kai text-base tracking-display text-ink/80">{t('道法自然 · 典藏传承')}</p>
        {/* 来源与许可详见「关于本站」，页脚只放链接；每行居中 */}
        <p className="mt-3">
          <Link to="/about" className="underline underline-offset-2 hover:text-cinnabar">
            {t('关于本站：来源、许可与已知问题')}
          </Link>
        </p>
        <p className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1">
          <span>
            {tn('联系：{mail}', {
              mail: (
                <a href={`mailto:${CONTACT_EMAIL}`} className="underline underline-offset-2 hover:text-cinnabar">
                  {CONTACT_EMAIL}
                </a>
              ),
            })}
          </span>
          <span>{SITE_HOST}</span>
        </p>
      </footer>
      <div data-print-hide>
        <ScrollButtons lift={dockHeight} />
      </div>
    </div>
  );
}
