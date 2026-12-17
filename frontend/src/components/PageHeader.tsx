import type { ReactNode } from 'react';
import { FishtailRule, Seal, type Pigment } from './Marks';

/**
 * 各页统一的页首：栏目印、楷体大标题、一句简介，下有鱼尾界栏。children 放简介之后的按钮等
 */
export function PageHeader({
  title,
  desc,
  seal,
  children,
}: {
  title: ReactNode;
  desc?: ReactNode;
  /** 栏目印：一个字，及印色与刻法 */
  seal?: { text: string; color?: Pigment; kind?: 'zhu' | 'bai' };
  children?: ReactNode;
}) {
  return (
    <header className="mb-8">
      <div className="flex items-center gap-3">
        {seal && <Seal text={seal.text} color={seal.color} kind={seal.kind} size={40} />}
        <h1 className="font-kai text-3xl tracking-display sm:text-[2rem]">{title}</h1>
      </div>
      {desc && <p className="mt-2 max-w-3xl text-sm text-ink-soft">{desc}</p>}
      {children && <div className="mt-3 flex flex-wrap items-center gap-2">{children}</div>}
      <FishtailRule className="mt-5" mark={seal} />
    </header>
  );
}
