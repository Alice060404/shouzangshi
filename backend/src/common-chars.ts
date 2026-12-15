/**
 * 常用字表：讳字候选清单与阅读页标讳字共用。雲、雷、霖这类常用字在经文里多是普通用法，不当讳字标出。
 */

let cache: Set<string> | undefined;

/** GB2312 与 Big5 第一级常用字（算一次，之后复用） */
export function commonChars(): Set<string> {
  if (cache) return cache;
  const set = new Set<string>();
  const gb = new TextDecoder('gb18030');
  for (let a = 0xb0; a <= 0xf7; a++)
    for (let b = 0xa1; b <= 0xfe; b++) {
      const c = gb.decode(new Uint8Array([a, b]));
      if ([...c].length === 1 && c !== '�') set.add(c);
    }
  const big5 = new TextDecoder('big5');
  for (let a = 0xa4; a <= 0xc6; a++)
    for (let b = 0x40; b <= 0xfe; b++) {
      if ((b > 0x7e && b < 0xa1) || (a === 0xc6 && b > 0x7e)) continue;
      const c = big5.decode(new Uint8Array([a, b]));
      if ([...c].length === 1 && c !== '�') set.add(c);
    }
  return (cache = set);
}
