import { Component, type ErrorInfo, type ReactNode } from 'react';
import { CONTACT_EMAIL } from '../lib/contact';
import { useTitle } from '../lib/useTitle';
import { useT } from '../i18n';

/**
 * 出错时的兜底页面：某一页的组件抛错时显示，而不是整页白屏。
 *
 * - 包在 Layout 的 <Outlet> 外：页头、页脚照常，点导航到别的页就恢复（resetKey 用网址）；
 * - main.tsx 里再包一层整站的（页头本身出错时），只用普通链接，不依赖路由；
 * - 网站更新后旧页面去取已不存在的分包会失败：自动刷新一次取新版本（一分钟内只刷一次，免得循环），再失败才显示兜底页。
 */

const CHUNK_ERROR = /dynamically imported module|Importing a module script failed|Loading chunk/i;
const RELOADED = 'dao-chunk-reload';

interface Props {
  children: ReactNode;
  /** 变了就清掉错误（如网址） */
  resetKey?: string;
}

export class ErrorBoundary extends Component<Props, { error: Error | null; key?: string }> {
  state: { error: Error | null; key?: string } = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: { error: Error | null; key?: string }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
    // 新版本上线后取旧分包失败：刷新一次；一分钟内刷过就不再刷，免得循环
    if (CHUNK_ERROR.test(error.message) && navigator.onLine) {
      try {
        const last = Number(sessionStorage.getItem(RELOADED) ?? 0);
        if (Date.now() - last > 60_000) {
          sessionStorage.setItem(RELOADED, String(Date.now()));
          location.reload();
        }
      } catch {
        /* sessionStorage 不可用就不自动刷新 */
      }
    }
  }

  render() {
    return this.state.error ? <ErrorPage error={this.state.error} /> : this.props.children;
  }
}

function ErrorPage({ error }: { error: Error }) {
  const t = useT();
  useTitle(t('出错了'));
  const chunk = CHUNK_ERROR.test(error.message);
  const offline = !navigator.onLine;
  const report = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('【出错】' + location.pathname)}&body=${encodeURIComponent(
    t('网址：{url}\n时间：{time}\n浏览器：{ua}\n错误：{err}\n\n我当时在做什么（可选）：\n', {
      url: location.href,
      time: new Date().toLocaleString('zh-CN'),
      ua: navigator.userAgent,
      err: error.message,
    })
  )}`;
  return (
    <div role="alert" className="mx-auto max-w-xl py-16 text-center sm:py-24">
      <p className="font-kai text-6xl text-cinnabar">{t('阻')}</p>
      <h1 className="mt-5 font-kai text-2xl tracking-title">{t('此页出了点问题，暂时显示不出来')}</h1>
      <p className="mt-2 text-sm text-ink-soft">
        {offline
          ? t('当前离线：没保存过的内容要联网才能打开，联网后再试。')
          : chunk
            ? t('网站可能刚更新过，重新载入即可。')
            : t('可以重新载入试试；若一再出现，烦请来信告知，附上下面的错误信息。')}
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button onClick={() => location.reload()} className="btn btn-accent">
          {t('重新载入')}
        </button>
        <a href="/" className="btn">
          {t('返回首页')}
        </a>
        {!chunk && (
          <a href={report} className="btn">
            {t('来信告知')}
          </a>
        )}
      </div>
      <details className="mt-8 text-left text-xs text-ink-soft">
        <summary className="cursor-pointer text-center">{t('错误信息')}</summary>
        <pre className="mt-2 overflow-x-auto whitespace-pre-wrap card p-3 font-mono">
          {error.message || String(error)}
        </pre>
      </details>
    </div>
  );
}
