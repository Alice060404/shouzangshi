/**
 * 阅读页正文 DOM 里的文字位置：段落号 + 段内比例 与 DOM 位置互换，以及「复制链接」取检索词。
 * 从 components/ScriptureReader.tsx 拆出，只做 DOM 与字符串计算，不涉 React。
 */

/** 段落里的文字（不算显示出来的底本叶码），节点或片段 */
export const PAGE_SEL = '.dz-page';
export function textNodes(root: Node): Text[] {
  const out: Text[] = [];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => ((n.parentElement?.closest(PAGE_SEL) && root.contains(n.parentElement.closest(PAGE_SEL))) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n as Text);
  return out;
}
export const textLen = (root: Node) => textNodes(root).reduce((a, t) => a + t.data.length, 0);

/**
 * 段落号 + 段内比例 → DOM 里的位置（按段内字数比例，与估页的算法同一种近似）。
 * 段落还没挂载的：起点取最后一个已挂载段落的末尾；end 时找不到就取同样的末尾。
 */
export function pointIn(root: HTMLElement, pos: { block: number; frac: number }, end = false): { node: Text; offset: number } | null {
  let el = root.querySelector<HTMLElement>(`[data-b="${pos.block}"]`);
  let frac = pos.frac;
  if (!el) {
    const all = root.querySelectorAll<HTMLElement>('[data-b]');
    const last = all[all.length - 1];
    if (!last || Number(last.dataset.b) > pos.block) return null;
    el = last;
    frac = 1;
  }
  const ts = textNodes(el);
  if (!ts.length) return null;
  const total = ts.reduce((a, t) => a + t.data.length, 0);
  let k = Math.round(frac * total);
  for (const t of ts) {
    if (k <= t.data.length && (k < t.data.length || end || t === ts[ts.length - 1])) {
      // 不切开一个字的两个代理项
      if (k > 0 && k < t.data.length && /[\uD800-\uDBFF]/.test(t.data[k - 1])) k++;
      return { node: t, offset: Math.min(k, t.data.length) };
    }
    k -= t.data.length;
  }
  const t = ts[ts.length - 1];
  return { node: t, offset: t.data.length };
}

/**
 * 「复制链接」用的检索词：去掉空白与标点（检索不比标点），字图标记处截断，取最长的一段、至多 24 字。
 * 太短（不足 2 字）的不带，只链到这一卷。
 */
export function quoteForLink(quote: string): string {
  const parts = quote
    .split(/\[[^\]]*\]|[\s\p{P}\p{S}]+/u)
    .filter(Boolean)
    .sort((a, b) => [...b].length - [...a].length);
  const best = [...(parts[0] ?? '')].slice(0, 24).join('');
  return [...best].length >= 2 ? best : '';
}
