/**
 * 认定为现成字的组字式：读 docs/gaps/3-组字式-减笔认字.csv 的「认定字（填）」列。
 *
 * 填了一个字的行，转换程序（npm run kanripo:convert）会把正文里这个组字式直接换成该字，
 * 不再用字图。填的不是单个汉字（如留空、写了说明）的行忽略。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsvLine } from './csv.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const RECOGNIZE_CSV = path.join(REPO_ROOT, 'docs', 'gaps', '3-组字式-减笔认字.csv');
export const RECOGNIZE_IDS_COL = '组字式';
export const RECOGNIZE_CHAR_COL = '认定字（填）';
export const RECOGNIZE_NOTE_COL = '备注（填）';

/** 一行 CSV 的列名 → 值 */
export function readCsvRecords(csvPath: string): { head: string[]; rows: string[][] } {
  if (!fs.existsSync(csvPath)) return { head: [], rows: [] };
  const lines = fs.readFileSync(csvPath, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const head = parseCsvLine(lines[0] ?? '');
  return { head, rows: lines.slice(1).map(parseCsvLine) };
}

export function loadRecognized(csvPath = RECOGNIZE_CSV): Map<string, string> {
  const { head, rows } = readCsvRecords(csvPath);
  const iIds = head.indexOf(RECOGNIZE_IDS_COL);
  const iChar = head.indexOf(RECOGNIZE_CHAR_COL);
  const map = new Map<string, string>();
  if (iIds < 0 || iChar < 0) return map;
  for (const cols of rows) {
    const ids = cols[iIds]?.trim();
    const ch = cols[iChar]?.trim() ?? '';
    if (ids && [...ch].length === 1 && /\p{Script=Han}/u.test(ch)) map.set(ids, ch);
  }
  return map;
}

/**
 * Unicode 反查清单（docs/gaps/3-组字式-unicode反查.csv）里核对后采纳的行：「采纳（填）」填了「是」的，
 * 转换程序把正文里这个组字式换成「候选字」。只有一个候选字的行才生效。
 */
export const UNICODE_CSV = path.join(REPO_ROOT, 'docs', 'gaps', '3-组字式-unicode反查.csv');
export const UNICODE_ADOPT_COL = '采纳（填）';
export const UNICODE_NOTE_COL = '备注（填）';
const ADOPT_YES = new Set(['是', '采纳', 'y', 'Y', 'yes', '√', '✓']);

export function loadUnicodeAdopted(csvPath = UNICODE_CSV): Map<string, string> {
  const { head, rows } = readCsvRecords(csvPath);
  const iIds = head.indexOf('组字式');
  const iChar = head.indexOf('候选字');
  const iAdopt = head.indexOf(UNICODE_ADOPT_COL);
  const map = new Map<string, string>();
  if (iIds < 0 || iChar < 0 || iAdopt < 0) return map;
  for (const cols of rows) {
    const ids = cols[iIds]?.trim();
    const ch = cols[iChar]?.trim() ?? '';
    if (ids && ADOPT_YES.has(cols[iAdopt]?.trim() ?? '') && [...ch].length === 1) map.set(ids, ch);
  }
  return map;
}
