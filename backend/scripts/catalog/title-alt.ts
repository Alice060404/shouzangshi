/**
 * 读取 data/title-alts.json：为高频常用经补齐俗称异名（title_alt）与重点大部头子目提要（summary）。
 * 导入程序（npm run import）会自动合并这些异名与提要，重跑 kanripo:convert / books:convert 不会丢失。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TITLE_ALTS_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/title-alts.json');

export interface TitleAltEntry {
  title_alt?: string[];
  summary?: string;
}

export function loadTitleAltFills(filePath = TITLE_ALTS_FILE): {
  titleAltFill: Map<string, string[]>;
  summaryFill: Map<string, string>;
} {
  const titleAltFill = new Map<string, string[]>();
  const summaryFill = new Map<string, string>();
  if (!fs.existsSync(filePath)) return { titleAltFill, summaryFill };
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { entries?: Record<string, TitleAltEntry> };
  for (const [id, entry] of Object.entries(raw.entries ?? {})) {
    const key = id.trim().toUpperCase();
    if (!key) continue;
    if (Array.isArray(entry.title_alt) && entry.title_alt.length) {
      titleAltFill.set(key, [...new Set(entry.title_alt.map((s) => s.trim()).filter(Boolean))]);
    }
    if (entry.summary?.trim()) summaryFill.set(key, entry.summary.trim());
  }
  return { titleAltFill, summaryFill };
}
