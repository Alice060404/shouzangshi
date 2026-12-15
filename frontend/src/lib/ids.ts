/** 组字式（表意文字描述序列）的纯文字处理：不依赖浏览器，前后端测试可直接引用 */

/** 组字符 → 部件数（⿾⿿ 为一，⿲⿳ 为三，其余为二） */
const IDC_ARITY: Record<string, number> = { '⿲': 3, '⿳': 3, '⿾': 1, '⿿': 1 };
const isIdc = (c: string) => (c >= '⿰' && c <= '⿿') || c === '㇯';
/** 部件：汉字、部首、笔画 */
const isPart = (c: string) => /\p{Script=Han}|[⺀-⿕㇀-㇣]/u.test(c);

/**
 * 把纯文字（检索摘要等，组字式不带方括号）切成普通文字与组字式。
 * 组字式按部件数取完整的一段。摘要在组字式中间截断时，末尾那半个组字式没有意义，去掉；
 * 开头截断的只剩部件、没有组字符，照原样当文字。
 */
export function splitIds(text: string): { ids: boolean; s: string }[] {
  const cs = [...text];
  const out: { ids: boolean; s: string }[] = [];
  const push = (ids: boolean, s: string) => {
    const last = out.at(-1);
    if (!ids && last && !last.ids) last.s += s;
    else out.push({ ids, s });
  };
  for (let i = 0; i < cs.length; ) {
    if (isIdc(cs[i])) {
      let need = 1;
      let j = i;
      while (j < cs.length && need > 0) {
        const c = cs[j];
        if (!isIdc(c) && !isPart(c)) break; // 省略号、标点等不是部件：组字式到这里还没完整
        j++;
        need += isIdc(c) ? (IDC_ARITY[c] ?? 2) - 1 : -1;
      }
      if (need === 0) push(true, cs.slice(i, j).join(''));
      i = j; // 到结尾也没凑齐部件的（摘要截断），整段去掉
      continue;
    }
    push(false, cs[i++]);
  }
  return out;
}
