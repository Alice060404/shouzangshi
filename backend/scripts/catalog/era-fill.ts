/**
 * docs/gaps/9-时代不详.csv 的「时代（填）」：项目负责人查证后填写的成书时代。
 * 导入时（npm run import）据此改正 texts.dynasty；填「唐」「北宋」这样的朝代，或直接填本站的粗分时代（「隋唐五代」），
 * 都折算成检索「朝代」筛选所用的粗分时代。认不出的不用，记进导入报告。
 * 「时代说明（填）」写给读者看（托名、说法不一等），经目信息页显示在朝代下面。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCsvRecords } from '../glyphs/recognized.js';
import { eraOf } from './shidian.js';

export const ERA_CSV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/gaps/9-时代不详.csv');
export const ERA_FILL_COL = '时代（填）';
export const ERA_NOTE_COL = '时代说明（填）';

export function loadEraFills(csvPath = ERA_CSV): { fills: Map<string, { era?: string; note?: string }>; bad: string[] } {
  const { head, rows } = readCsvRecords(csvPath);
  const iId = head.indexOf('本站编号');
  const iFill = head.indexOf(ERA_FILL_COL);
  const iNote = head.indexOf(ERA_NOTE_COL);
  const fills = new Map<string, { era?: string; note?: string }>();
  const bad: string[] = [];
  if (iId < 0 || iFill < 0) return { fills, bad };
  for (const r of rows) {
    const raw = r[iFill]?.trim();
    const note = iNote >= 0 ? r[iNote]?.trim() : '';
    const era = raw ? eraOf(raw) : '';
    if (raw && !era) bad.push(`${r[iId]}「${raw}」`);
    if (era || note) fills.set(r[iId].toUpperCase(), { ...(era ? { era } : {}), ...(note ? { note } : {}) });
  }
  return { fills, bad };
}
