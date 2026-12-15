/**
 * 服务器写进 #root 的正文（backend/src/seo.ts）：createRoot 挂载时会整块清掉，换成页面的占位条，
 * 等接口数据到了才有内容。搜索引擎渲染脚本时若正赶上这一段（批量抓取时接口请求常被推迟），截到的就只有占位条。
 *
 * 所以挂载前先把这段正文存下来：首次打开的这个网址还在载入时，占位组件（components/Skeleton.tsx）
 * 改为显示这段正文，数据一到照常换成页面。换到别的网址就照常显示占位条。
 */

interface Snapshot {
  path: string;
  /** 整段正文：经目信息、讳字信息、阅读页等整页的占位用 */
  full: string;
  /** 去掉面包屑与大标题：页面自己有页首、只有列表部分在载入时用 */
  body: string;
}

let snap: Snapshot | null = null;

const norm = (p: string) => p.replace(/\/+$/, '') || '/';

/** 挂载前调用：读下 #root 里服务器给的正文 */
export function captureSsr(root: HTMLElement) {
  const wrap = root.firstElementChild;
  if (!wrap || !wrap.textContent?.trim()) return;
  const body = wrap.cloneNode(true) as HTMLElement;
  body.querySelectorAll(':scope > nav, :scope > h1').forEach((el) => el.remove());
  snap = { path: norm(location.pathname), full: wrap.innerHTML, body: body.innerHTML };
}

/** 当前网址就是首次打开的那个时，返回服务器给的正文；否则 null */
export function ssrHtml(part: 'full' | 'body' = 'full'): string | null {
  return snap && norm(location.pathname) === snap.path ? snap[part] : null;
}
