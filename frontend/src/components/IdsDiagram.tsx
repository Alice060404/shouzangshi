/**
 * 讳字结构图解：把 IDS（如 ⿱雨泓）画成「上：雨 ＋ 下：泓」。嵌套的部件在虚线框里再拆一层。
 */
import type { ReactNode } from 'react';
import { msg, useT } from '../i18n';

type Node = { ch: string } | { op: string; kids: Node[] };

const NAME: Record<string, string> = {
  '⿰': msg('左右'),
  '⿱': msg('上下'),
  '⿲': msg('左中右'),
  '⿳': msg('上中下'),
  '⿴': msg('全包围'),
  '⿵': msg('上三包围'),
  '⿶': msg('下三包围'),
  '⿷': msg('左三包围'),
  '⿸': msg('左上包围'),
  '⿹': msg('右上包围'),
  '⿺': msg('左下包围'),
  '⿻': msg('交叠'),
};
const VERTICAL = new Set(['⿱', '⿳']);

function parse(cs: string[], i = { v: 0 }): Node | null {
  const c = cs[i.v++];
  if (c === undefined) return null;
  if (!NAME[c]) return { ch: c };
  const n = c === '⿲' || c === '⿳' ? 3 : 2;
  const kids: Node[] = [];
  for (let k = 0; k < n; k++) {
    const kid = parse(cs, i);
    if (!kid) return null;
    kids.push(kid);
  }
  return { op: c, kids };
}

function View({ node, depth }: { node: Node; depth: number }): ReactNode {
  const t = useT();
  if ('ch' in node) {
    return <span className={`font-kai leading-none text-ink ${depth === 0 ? 'text-5xl' : depth === 1 ? 'text-4xl' : 'text-2xl'}`}>{node.ch}</span>;
  }
  const vertical = VERTICAL.has(node.op);
  const body = (
    <span className={`flex items-center gap-2 ${vertical ? 'flex-col' : 'flex-row'}`}>
      {node.kids.map((k, i) => (
        <span key={i} className={`flex items-center gap-2 ${vertical ? 'flex-col' : 'flex-row'}`}>
          {i > 0 && <span className="text-sm text-cinnabar">＋</span>}
          <View node={k} depth={depth + 1} />
        </span>
      ))}
    </span>
  );
  if (depth === 0) return body;
  // 嵌套的一层：虚线框，角上注结构名
  return (
    <span className="relative inline-flex border border-dashed border-line px-3 pt-4 pb-2">
      <span className="absolute top-0.5 left-1.5 text-[12px] leading-none text-ink-soft">{t(NAME[node.op])}</span>
      {body}
    </span>
  );
}

export function IdsDiagram({ ids }: { ids: string }) {
  const node = parse([...ids]);
  const t = useT();
  if (!node || 'ch' in node) return <span>{ids}</span>;
  return (
    <figure className="my-1">
      <div className="inline-flex flex-col items-center gap-2 border border-line bg-paper-2/40 px-5 py-3">
        <View node={node} depth={0} />
      </div>
      {/* 结构描述符（⿱⿰ 等）多数字体没有字形，会显示成方框，只放在提示里供复制 */}
      <figcaption className="mt-1 text-xs text-ink-soft" title={t('结构描述：{ids}', { ids })}>
        {t('{name}结构', { name: t(NAME[node.op]) })}
      </figcaption>
    </figure>
  );
}
