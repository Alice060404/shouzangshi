/**
 * 把 docs/gaps/31-名经简介草稿.csv 里核定过的简介与异名写进 data/title-alts.json。
 *
 *   npm run catalog:drafts      # 写进 title-alts.json
 *   npm run catalog:alts        # 再同步到本地数据库与检索索引
 *
 * 「核定（填）」留空或写「不用」的跳过；其余（如「采用」「改」）都算采用：
 * 「简介（填）」有字就用它，否则用「简介草稿」；「异名（填）」有字就用它，否则用「建议补的异名」。
 * 异名只增不删，与库里已有的合并；用「、」「，」或空格分隔。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCsvRecords } from '../glyphs/recognized.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const DRAFTS_CSV = path.join(ROOT, 'docs/gaps/31-名经简介草稿.csv');
const ALTS_JSON = path.join(ROOT, 'data/title-alts.json');

type Entry = { title_alt?: string[]; summary?: string };

export function loadDraftDecisions(csvPath = DRAFTS_CSV): Map<string, Entry> {
  const { head, rows } = readCsvRecords(csvPath);
  const col = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`${path.basename(csvPath)} 缺少列「${name}」`);
    return i;
  };
  const [iId, iDraft, iAlt, iOk, iSum, iAltFill] = ['本站编号', '简介草稿', '建议补的异名', '核定（填）', '简介（填）', '异名（填）'].map(col);
  const out = new Map<string, Entry>();
  for (const r of rows) {
    const ok = (r[iOk] ?? '').trim();
    if (!ok || ok === '不用') continue;
    const summary = (r[iSum] ?? '').trim() || (r[iDraft] ?? '').trim();
    const alts = ((r[iAltFill] ?? '').trim() || (r[iAlt] ?? '').trim())
      .split(/[、，,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const e: Entry = {};
    if (summary) e.summary = summary;
    if (alts.length) e.title_alt = alts;
    if (e.summary || e.title_alt) out.set(r[iId].trim(), e);
  }
  return out;
}

function main() {
  const decisions = loadDraftDecisions();
  const json = JSON.parse(fs.readFileSync(ALTS_JSON, 'utf8')) as { _comment: string; entries: Record<string, Entry> };
  let changed = 0;
  for (const [id, d] of decisions) {
    const cur = json.entries[id] ?? {};
    const next: Entry = { ...cur };
    if (d.title_alt) next.title_alt = [...new Set([...(cur.title_alt ?? []), ...d.title_alt])];
    if (d.summary) next.summary = d.summary;
    if (JSON.stringify(next) !== JSON.stringify(cur)) {
      json.entries[id] = next;
      changed++;
    }
  }
  if (!changed) return console.log(`[catalog:drafts] 核定 ${decisions.size} 条，title-alts.json 无需改动`);
  const ids = Object.keys(json.entries).sort();
  const body = ids.map((id) => `    ${JSON.stringify(id)}: ${JSON.stringify(json.entries[id])}`).join(',\n');
  fs.writeFileSync(ALTS_JSON, `{\n  "_comment": ${JSON.stringify(json._comment)},\n  "entries": {\n${body}\n  }\n}\n`);
  console.log(`[catalog:drafts] 核定 ${decisions.size} 条，写进 title-alts.json ${changed} 条；接着跑 npm run catalog:alts 同步到数据库`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
