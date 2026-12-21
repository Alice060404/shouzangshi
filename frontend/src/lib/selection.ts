/**
 * 正文划词提取工具：从浏览器 Selection 中提取选中文本、还原字图/组字式节点，并截取前后上下文。
 */

const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, li, blockquote, section, article, div';
const MAX_QUOTE_LEN = 1000;
const CONTEXT_PAD = 25;

/** 递归提取节点文本，兼容本站字图（.dz-gw）与组字式（.dz-ids）节点 */
export function extractNodeText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.nodeValue ?? '';
  }
  if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
    return '';
  }

  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as Element;
    if (el.getAttribute('aria-hidden') === 'true') return '';

    // 字图 / 组字式 SVG 容器：还原其 aria-label（如「字图 g000123」）
    if (el.classList.contains('dz-gw')) {
      const img = el.querySelector('[role="img"][aria-label]');
      const label = img?.getAttribute('aria-label')?.trim();
      return label ? `[${label}]` : '□';
    }
    if (el.classList.contains('dz-ids')) {
      const title = el.getAttribute('title')?.trim();
      const match = title?.match(/组字式\s+([^\s（(]+)/);
      if (match) return `[${match[1]}]`;
    }
  }

  let out = '';
  for (let child = node.firstChild; child; child = child.nextSibling) {
    out += extractNodeText(child);
  }
  return out;
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

export interface CapturedSelection {
  quote: string;
  context: string;
  rect: DOMRect;
}

/**
 * 读取当前在 container 内的有效选区；若选区不在容器内或为空则返回 null。
 * 超过 MAX_QUOTE_LEN 时截取前段并以「…」结尾（不附上下文，避免【】误标截断处）。
 */
export function captureSelectionIn(container: HTMLElement): CapturedSelection | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;

  const range = sel.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;

  const rawQuote = normalizeWhitespace(extractNodeText(range.cloneContents()));
  if (!rawQuote) return null;
  const truncated = rawQuote.length > MAX_QUOTE_LEN;
  const quote = truncated ? `${rawQuote.slice(0, MAX_QUOTE_LEN - 1)}…` : rawQuote;

  const rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;

  // 在所在块级节点内截取前后各 ~25 字上下文（被截断的超长选区不附上下文，免得【】标得不准）
  let context = '';
  const ancestorEl =
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;
  const block = truncated ? null : ancestorEl?.closest(BLOCK_SELECTOR);

  if (block && container.contains(block)) {
    try {
      const beforeRange = document.createRange();
      beforeRange.selectNodeContents(block);
      beforeRange.setEnd(range.startContainer, range.startOffset);
      const beforeText = normalizeWhitespace(extractNodeText(beforeRange.cloneContents()));

      const afterRange = document.createRange();
      afterRange.selectNodeContents(block);
      afterRange.setStart(range.endContainer, range.endOffset);
      const afterText = normalizeWhitespace(extractNodeText(afterRange.cloneContents()));

      const head = beforeText.length > CONTEXT_PAD ? `…${beforeText.slice(-CONTEXT_PAD)}` : beforeText;
      const tail = afterText.length > CONTEXT_PAD ? `${afterText.slice(0, CONTEXT_PAD)}…` : afterText;
      context = `${head}【${quote}】${tail}`;
    } catch {
      context = '';
    }
  }

  return { quote, context, rect };
}
