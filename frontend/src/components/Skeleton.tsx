import type { CSSProperties, ReactNode } from 'react';
import { ssrHtml } from '../lib/ssr';
import { msg, useT } from '../i18n';

/**
 * 首次打开的网址还在载入时，不画占位条，先显示服务器写进 HTML 的正文（见 lib/ssr.ts），
 * 免得搜索引擎渲染时截到一片占位条。
 */
function SsrContent({ html, className = '' }: { html: string; className?: string }) {
  return <div aria-busy="true" className={`ssr-content ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** 占位条：内容载入前先画出大致版面，载入后版面不跳动（减弱动态时不闪烁，见 index.css） */
export function Bar({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return <span aria-hidden className={`block animate-pulse rounded bg-ink/[0.07] ${className}`} style={style} />;
}

/** 整块占位的外壳：读屏只念一句「载入中」 */
function Shell({ label = msg('载入中'), className = '', children }: { label?: string; className?: string; children: ReactNode }) {
  const t = useT();
  return (
    <div role="status" aria-live="polite" className={className}>
      <span className="sr-only">{t(label)}…</span>
      {children}
    </div>
  );
}

/** 几行正文：最后一行短一些 */
function Lines({ n, className = 'h-4' }: { n: number; className?: string }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: n }, (_, i) => (
        <Bar key={i} className={className} style={{ width: i === n - 1 ? '62%' : `${94 - ((i * 7) % 12)}%` }} />
      ))}
    </div>
  );
}

/** 阅读区：经名、工具条、几段正文 */
export function ReaderSkeleton() {
  const html = ssrHtml();
  if (html) return <SsrContent html={html} className="mx-auto max-w-3xl" />;
  return (
    <Shell label={msg('正在载入经文')} className="overflow-hidden rounded-md border border-line bg-paper">
      <div className="flex flex-col items-center gap-2 border-b border-line bg-paper-2/50 px-5 pt-6 pb-4">
        <Bar className="h-3 w-40" />
        <Bar className="h-7 w-64 max-w-full" />
        <Bar className="h-3.5 w-32" />
      </div>
      <div className="flex gap-2 border-b border-line bg-paper-2/50 px-3 py-2.5">
        {[16, 10, 10, 10, 12, 10].map((w, i) => (
          <Bar key={i} className="h-5" style={{ width: `${w * 4}px` }} />
        ))}
      </div>
      <div className="mx-auto max-w-3xl space-y-8 px-5 py-8 sm:px-10">
        <Bar className="mx-auto h-5 w-44" />
        <Lines n={6} className="h-5" />
        <Lines n={4} className="h-5" />
      </div>
    </Shell>
  );
}

/** 检索结果：几张结果卡片 */
export function ResultsSkeleton({ n = 4 }: { n?: number }) {
  return (
    <Shell label={msg('正在检索')} className="space-y-3">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="card space-y-2.5 px-5 py-4">
          <Bar className="h-5 w-56 max-w-full" />
          <div className="flex gap-1.5">
            <Bar className="h-4 w-20" />
            <Bar className="h-4 w-14" />
          </div>
          <Lines n={2} />
        </div>
      ))}
    </Shell>
  );
}

/** 讳字卡片网格 */
export function GlyphGridSkeleton({ n = 12 }: { n?: number }) {
  // 讳字页自己有页首，只显示列表部分
  const html = ssrHtml('body');
  if (html) return <SsrContent html={html} />;
  return (
    <Shell className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="card p-3">
          <Bar className="aspect-square w-full" />
          <Bar className="mt-3 h-5 w-2/3" />
          <Bar className="mt-1.5 h-3 w-1/3" />
        </div>
      ))}
    </Shell>
  );
}

/** 信息页（经目信息、讳字信息）：页首卡片、字段、几行 */
export function InfoSkeleton() {
  const html = ssrHtml();
  if (html) return <SsrContent html={html} className="mx-auto max-w-3xl" />;
  return (
    <Shell className="mx-auto max-w-3xl">
      <Bar className="mb-4 h-4 w-48" />
      <div className="card flex flex-col items-center gap-2.5 px-5 py-6">
        <Bar className="h-3 w-16" />
        <Bar className="h-8 w-72 max-w-full" />
        <Bar className="h-3.5 w-48" />
        <div className="mt-2 flex gap-2">
          <Bar className="h-8 w-24" />
          <Bar className="h-8 w-32" />
        </div>
      </div>
      <div className="card mt-4 grid gap-3 px-5 py-4 sm:grid-cols-2">
        {Array.from({ length: 6 }, (_, i) => (
          <Bar key={i} className="h-4" style={{ width: `${70 - (i % 3) * 12}%` }} />
        ))}
      </div>
      <div className="mt-8">
        <Lines n={3} />
      </div>
    </Shell>
  );
}

/** 整页（按路由拆包，切页时载入新页的代码）：标题与几行 */
export function PageSkeleton() {
  const html = ssrHtml();
  if (html) return <SsrContent html={html} className="mx-auto max-w-3xl" />;
  // 至少一屏高：新页载入后变长时，页脚不会先露出来再被推下去
  return (
    <Shell className="min-h-screen space-y-6 py-2">
      <div className="space-y-3 border-b border-line pb-5">
        <Bar className="h-8 w-40" />
        <Bar className="h-4 w-80 max-w-full" />
      </div>
      <Lines n={5} />
    </Shell>
  );
}
