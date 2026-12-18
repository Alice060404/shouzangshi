/**
 * 把 fixes.ts 的校改直接套在已转换好的 data/<编号>/ 上（不重新抓取，保留转换后的人工处理）。
 * 可重复运行：已改过的不会再变。
 *
 *   npx --prefix backend tsx backend/scripts/wikisource/fix-data.ts --only OT0147,OT0148
 *
 * 之后照常 npm run import -- data --only ... 导入。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WS_BOOKS } from './books.js';
import { applyFixes, mergeWrappedLines } from './fixes.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const args = process.argv.slice(2);
const i = args.indexOf('--only');
const only = i >= 0 ? args[i + 1].split(/[,，]/).map((s) => s.trim().toUpperCase()) : [];
if (!only.length) {
  console.error('用法：fix-data.ts --only OT0147,OT0148');
  process.exit(2);
}

const NOTE = '改正繁简误转（如引语前的「雲」作「云」、自称的「餘」作「余」）与个别错字';

for (const id of only) {
  const book = WS_BOOKS.find((b) => b.id === id);
  const dir = path.join(REPO_ROOT, 'data', id);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'text.json'), 'utf8'));
  const files = fs.readdirSync(dir).filter((f) => /^\d{3}\.txt$/.test(f));
  const missCount = new Map<string, number>();
  let changed = 0;
  for (const f of files) {
    const p = path.join(dir, f);
    const before = fs.readFileSync(p, 'utf8');
    const merged = book?.mergeWrapped ? mergeWrappedLines(before, book.mergeWrapped) : before;
    const r = applyFixes(id, merged, meta.script);
    r.missed.forEach((m) => missCount.set(m, (missCount.get(m) ?? 0) + 1));
    if (r.text !== before) {
      fs.writeFileSync(p, r.text, 'utf8');
      changed++;
    }
  }
  for (const [m, n] of missCount) if (n === files.length) console.warn(`  ! ${id} 校改规则没有命中（或早已改过）：${m}`);
  if (changed && !String(meta.source?.notes ?? '').includes(NOTE)) {
    meta.source.notes += `；${NOTE}${book?.mergeWrapped ? '，合并底本硬折行' : ''}`;
    fs.writeFileSync(path.join(dir, 'text.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
  }
  console.log(`[fix-data] ${id}：改动 ${changed} 个文件`);
}
