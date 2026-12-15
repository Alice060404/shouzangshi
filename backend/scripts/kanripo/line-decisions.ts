/**
 * 读 docs/gaps/7-行类型待确认.csv 的「处理（填）」：本站编号 → 该经的行类型处理（见 lib.ts 的 LineDecision）。
 * 低格折行：「合并」「合并两行」；两行小标题：「列表」。填「照旧」或留空的不处理。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCsvRecords } from '../glyphs/recognized.js';
import type { LineDecision } from './lib.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const LINE_REVIEW_CSV = path.join(REPO_ROOT, 'docs', 'gaps', '7-行类型待确认.csv');

export function loadLineDecisions(csvPath = LINE_REVIEW_CSV): Map<string, LineDecision> {
  const { head, rows } = readCsvRecords(csvPath);
  const iId = head.indexOf('本站编号');
  const iKind = head.indexOf('类型');
  const iDo = head.indexOf('处理（填）');
  const map = new Map<string, LineDecision>();
  if (iId < 0 || iKind < 0 || iDo < 0) return map;
  for (const c of rows) {
    const id = c[iId]?.trim();
    const d = c[iDo]?.trim();
    if (!id || !d) continue;
    const cur = map.get(id) ?? {};
    if (c[iKind] === '低格折行' && (d === '合并' || d === '合并两行')) cur.fold = d;
    else if (c[iKind] === '两行小标题' && d === '列表') cur.pairs = '列表';
    else continue;
    map.set(id, cur);
  }
  return map;
}
