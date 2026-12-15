/**
 * 把 data/title-alts.json 里的俗称异名与重点提要同步到本地数据库，并刷新受影响经卷的 FTS5 检索索引。
 *
 *   npm run catalog:alts
 */
import { openDatabase } from '../../src/database.js';
import { indexTitle, indexVolume } from '../../src/search-index.js';
import { loadTitleAltFills } from './title-alt.js';

const { titleAltFill, summaryFill } = loadTitleAltFills();
const db = openDatabase();

const ids = new Set([...titleAltFill.keys(), ...summaryFill.keys()]);
const getText = db.prepare('SELECT id, title_s, title_alt, summary FROM texts WHERE id = ?');
// imported_at 一并改成现在：sitemap 的 lastmod 取它，简介、异名变了页面也就变了
const updateText = db.prepare('UPDATE texts SET title_alt = ?, summary = ?, imported_at = ? WHERE id = ?');
const getVols = db.prepare('SELECT id, title_s, body, notes FROM volumes WHERE text_id = ?');

let updatedTexts = 0;
let reindexedVols = 0;
const missing: string[] = [];

db.transaction(() => {
  for (const id of ids) {
    const t = getText.get(id) as { id: string; title_s: string; title_alt: string; summary: string } | undefined;
    if (!t) {
      missing.push(id);
      continue;
    }
    const existingAlt = (() => {
      try {
        const a = JSON.parse(t.title_alt);
        return Array.isArray(a) ? a.map(String) : [];
      } catch {
        return [];
      }
    })();
    const extraAlt = titleAltFill.get(id) ?? [];
    const mergedAlt = [...new Set([...existingAlt, ...extraAlt].map((s) => s.trim()).filter((s) => s && s !== t.title_s))];
    const nextAltJson = JSON.stringify(mergedAlt);
    const nextSummary = summaryFill.get(id) ?? t.summary;
    const altChanged = nextAltJson !== t.title_alt;
    const sumChanged = nextSummary !== t.summary;
    if (!altChanged && !sumChanged) continue;
    updateText.run(nextAltJson, nextSummary, new Date().toISOString(), id);
    updatedTexts++;
    if (altChanged) {
      const vols = getVols.all(id) as { id: number; title_s: string; body: string; notes: string }[];
      for (const v of vols) {
        indexVolume(db, { id: v.id, title: indexTitle(t.title_s, v.title_s, mergedAlt), body: v.body, notes: v.notes });
        reindexedVols++;
      }
    }
  }
})();

if (reindexedVols) db.exec("INSERT INTO volumes_idx(volumes_idx) VALUES('optimize')");
db.pragma('wal_checkpoint(TRUNCATE)');
db.close();

console.log(`[catalog:alts] 已更新 ${updatedTexts} 部经（重建 ${reindexedVols} 卷索引标题）`);
if (missing.length) console.log(`[catalog:alts] 库中暂无：${missing.join('、')}`);
