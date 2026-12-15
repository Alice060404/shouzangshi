import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';
import { registerServiceWorker } from './lib/offline';
import { captureSsr } from './lib/ssr';

registerServiceWorker();

const root = document.getElementById('root')!;
// 服务器写进来的正文先存下：数据到之前占位处照样显示它（lib/ssr.ts）
captureSsr(root);

createRoot(root).render(
  <StrictMode>
    {/* 页头等整站部分出错时的兜底；各页自己的错误由 Layout 里那层接住 */}
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
