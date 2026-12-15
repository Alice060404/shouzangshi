/**
 * 生成检索用「繁→简」单字表：backend/src/t2s.ts 与 frontend/src/lib/t2s.ts（两份内容相同）。
 *
 *   npm run t2s
 *
 * 用途：用户输入繁体关键词（如「道德經」）也能搜到。检索索引与高亮比较时，两边都按这张表逐字归一，
 * 因此即使单字转换与 opencc 按词转换的结果不同（如「著」），两边也一致。
 * 取 opencc（t → cn）对单个字的转换结果，只收「一个码位 → 另一个码位」的，保证归一前后位置一一对应。
 * EXCLUDE 中的字在转换后的简体正文里仍大量保留（「乾坤」「乾卦」的乾），归一会让检索「干」也命中它们，故不收。
 * 一般不必重新生成；opencc 升级后可重跑，表变化时服务启动会自动重建检索索引。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXCLUDE = new Set(['乾']);
const RANGES: [number, number][] = [
  [0x3400, 0x4dbf], // 扩展 A
  [0x4e00, 0x9fff], // 基本区
  [0xf900, 0xfaff], // 兼容表意文字
  [0x20000, 0x3134f], // 第 2、3 平面
];

const { Converter } = await import('opencc-js/t2cn');
const toS = Converter({ from: 't', to: 'cn' });
let from = '';
let to = '';
let n = 0;
for (const [a, b] of RANGES)
  for (let c = a; c <= b; c++) {
    const ch = String.fromCodePoint(c);
    const s = toS(ch);
    if (s === ch || [...s].length !== 1 || EXCLUDE.has(ch)) continue;
    from += ch;
    to += s;
    n++;
  }

const body = `/**
 * 检索用「繁→简」单字表（${n} 字），由 backend/scripts/build-t2s.ts 据 opencc 生成，请勿手改。
 * 两个字符串按码位一一对应：T2S_FROM 的第 i 个字 → T2S_TO 的第 i 个字。
 */
export const T2S_FROM = '${from}';
export const T2S_TO = '${to}';
`;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
for (const f of ['backend/src/t2s.ts', 'frontend/src/lib/t2s.ts']) {
  fs.writeFileSync(path.join(root, f), body);
  console.log(`[t2s] ${f}：${n} 字，${Buffer.byteLength(body)} 字节`);
}
