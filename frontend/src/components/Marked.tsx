import { splitIds } from '../lib/ids';
import { IdsChar } from './Glyph';

/** 一段纯文字：其中的组字式（如 ⿰車莫）与阅读页一样显示字图或部件 */
function WithIds({ text }: { text: string }) {
  return (
    <>
      {splitIds(text).map((p, i) => (p.ids ? <IdsChar key={i} ids={p.s} /> : p.s))}
    </>
  );
}

/** 渲染后端以 \u0002…\u0003 标记的高亮片段（纯文本切分，无 innerHTML） */
export function Marked({ text }: { text: string }) {
  const parts = text.split(/(\u0002[^\u0003]*\u0003)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('\u0002') ? (
          <mark key={i}>
            <WithIds text={p.slice(1, -1)} />
          </mark>
        ) : (
          <span key={i}>
            <WithIds text={p} />
          </span>
        )
      )}
    </>
  );
}
