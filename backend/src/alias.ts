/**
 * 从经的异名里挑出用在页面标题、描述里的几个：只取简体写法（繁体异名如「莊子」留给检索），
 * 跳过与经名相同或已包含在经名里的（如《黄帝阴符经》的「阴符经」），保持原有先后。
 */
import { T2S_FROM, T2S_TO } from './t2s.js';

const TRAD = (() => {
  const from = Array.from(T2S_FROM);
  const to = Array.from(T2S_TO);
  return new Set(from.filter((c, i) => c !== to[i]));
})();

export function pickAliases(title: string, alts: string[], max = 3): string[] {
  const out: string[] = [];
  for (const raw of alts) {
    const a = raw.trim();
    if (!a || a === title || title.includes(a) || out.includes(a)) continue;
    if (Array.from(a).some((c) => TRAD.has(c))) continue;
    out.push(a);
    if (out.length >= max) break;
  }
  return out;
}

export function parseAlts(json: string | null | undefined): string[] {
  try {
    const a = JSON.parse(json ?? '[]');
    return Array.isArray(a) ? a.map(String) : [];
  } catch {
    return [];
  }
}
