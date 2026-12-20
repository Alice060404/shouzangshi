/**
 * 按 djy_align_tags.py 生成的补丁计划 JSON，原地向 dao.db 现有 volumes.raw 注入 [页:卷-叶a/b] 锚点：
 *   - 绝不修改现有标点、段落、标题或任何非页码字符；
 *   - 写入前硬校验：newRaw.replace(/\[页:[^\]]*\]/g, '') === oldRaw（字节级一致）；
 *   - 复用 importer.ts 的 updateVolumeRaw() 同步重算 doc_s / doc_t / body / notes / raw_hash / FTS；
 *   - 结束后优化 volumes_idx 并重算 huizi_occ。
 *
 * 用法（在仓库根目录运行）：
 *   npx tsx backend/scripts/scans/djy-apply-tags.ts --plan .scans/djy/tag-plan.json [--only KR5I0001,KR5I0058] [--dry-run] [--min-cov 0.90]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../../src/database.js';
import { rebuildHuiziOcc } from '../../src/huizi-occ.js';
import { updateVolumeRaw } from '../../src/importer.js';
import { parseVolume } from '../../src/markup.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

interface BookPlan {
  tid: string;
  ok: boolean;
  reason?: string;
  src_cov?: number;
  db_cov?: number;
  total_tags?: number;
  placed_tags?: number;
  src_leaves?: number;
  pdf_leaves?: number;
  vol_hashes?: Record<string, string>;
  inserts?: Record<string, [number, string][]>;
}

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const val = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const planPath = val('--plan');
if (!planPath) {
  console.error('缺少 --plan <path>');
  process.exit(2);
}
const dry = flag('--dry-run');
const only = new Set((val('--only') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));
const minCov = Number(val('--min-cov') ?? '0.90');
const allowDiff = flag('--allow-leaf-diff');

const glyphIdxFile = path.join(ROOT, 'glyphs', 'index.json');
const glyphIndex: Record<string, string> = fs.existsSync(glyphIdxFile)
  ? JSON.parse(fs.readFileSync(glyphIdxFile, 'utf8'))
  : {};

const plan = JSON.parse(fs.readFileSync(path.resolve(ROOT, planPath), 'utf8')) as Record<string, BookPlan>;
const db = openDatabase();

let updatedBooks = 0;
let updatedVols = 0;
let skippedBooks = 0;

for (const [tid, bp] of Object.entries(plan).sort()) {
  if (only.size && !only.has(tid)) continue;
  if (!bp.ok || !bp.inserts || !bp.vol_hashes) {
    console.log(`[SKIP] ${tid}: ${bp.reason ?? 'no plan'}`);
    skippedBooks++;
    continue;
  }
  if ((bp.db_cov ?? 0) < minCov) {
    console.log(`[SKIP] ${tid}: db_cov=${bp.db_cov} < ${minCov}`);
    skippedBooks++;
    continue;
  }
  if (!allowDiff && bp.src_leaves !== bp.pdf_leaves) {
    console.log(`[SKIP] ${tid}: leaf diff src=${bp.src_leaves} pdf=${bp.pdf_leaves} (use --allow-leaf-diff to force)`);
    skippedBooks++;
    continue;
  }

  let bookVols = 0;
  let bookTags = 0;
  const volUpdates: { juan: number; next: string; tags: number }[] = [];
  let bad = false;

  for (const [jStr, items] of Object.entries(bp.inserts)) {
    const juan = Number(jStr);
    const row = db
      .prepare('SELECT raw, raw_hash FROM volumes WHERE text_id = ? AND juan_no = ?')
      .get(tid, juan) as { raw: string; raw_hash: string } | undefined;
    if (!row) {
      console.error(`[ERR] ${tid} v${juan}: missing in DB`);
      bad = true;
      break;
    }
    if (row.raw_hash !== bp.vol_hashes[jStr]) {
      console.error(`[ERR] ${tid} v${juan}: raw_hash changed since plan generation`);
      bad = true;
      break;
    }
    // 幂等：若该卷已有 [页:] 锚点，先跳过（避免重复注入）
    if (/\[页:/.test(row.raw)) {
      console.log(`[SKIP-ALREADY] ${tid} v${juan}: already has [页:] tags`);
      continue;
    }
    // 按偏移分组（保持原序）并在逆序位置插入
    const byPos = new Map<number, string[]>();
    for (const [pos, lab] of items) {
      if (pos < 0 || pos > row.raw.length) {
        console.error(`[ERR] ${tid} v${juan}: pos ${pos} out of bounds (${row.raw.length})`);
        bad = true;
        break;
      }
      const arr = byPos.get(pos) ?? [];
      arr.push(`[页:${lab}]`);
      byPos.set(pos, arr);
    }
    if (bad) break;

    const positions = [...byPos.keys()].sort((a, b) => b - a);
    let next = row.raw;
    for (const pos of positions) {
      next = next.slice(0, pos) + byPos.get(pos)!.join('') + next.slice(pos);
    }

    // 硬校验 1：字节级无损（剥离所有 [页:...] 后必须与原 raw 完全一致）
    if (next.replace(/\[页:[^\]]*\]/g, '') !== row.raw) {
      console.error(`[ERR] ${tid} v${juan}: invariance check failed!`);
      bad = true;
      break;
    }
    // 硬校验 2：标记语法零错误
    const parsed = parseVolume(next.replace(/\r\n?/g, '\n').normalize('NFC'));
    const errs = parsed.issues.filter((x) => x.level === 'error');
    if (errs.length) {
      console.error(`[ERR] ${tid} v${juan}: parseVolume errors: ${errs.map((e) => e.msg).join('；')}`);
      bad = true;
      break;
    }
    volUpdates.push({ juan, next, tags: items.length });
    bookVols++;
    bookTags += items.length;
  }

  if (bad) {
    skippedBooks++;
    continue;
  }
  if (!volUpdates.length) {
    continue;
  }
  if (!dry) {
    for (const u of volUpdates) {
      await updateVolumeRaw(db, tid, u.juan, u.next, glyphIndex);
    }
  }
  console.log(`${dry ? '○' : '✓'} ${tid}: ${bookVols} 卷注入 ${bookTags} 处 [页:] 锚点（db_cov=${((bp.db_cov ?? 0) * 100).toFixed(1)}%）`);
  updatedBooks++;
  updatedVols += bookVols;
}

if (!dry && updatedVols > 0) {
  db.exec("INSERT INTO volumes_idx(volumes_idx) VALUES('optimize')");
  rebuildHuiziOcc(db);
  db.pragma('wal_checkpoint(TRUNCATE)');
}
db.close();
console.log(`\n[djy-apply-tags] ${dry ? 'DRY-RUN' : 'APPLIED'}: updated ${updatedBooks} books (${updatedVols} vols), skipped ${skippedBooks}`);
