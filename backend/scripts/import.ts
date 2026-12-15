/**
 * 按数据规范（docs/DATA_SPEC.md）导入经文。
 *
 *   npm run import -- <数据目录>                 导入（新增 / 按编号更新）
 *   npm run import -- <数据目录> --dry-run       只校验、出报告，不写库
 *   npm run import -- <数据目录> --only DZ0001,DZ0620
 *   npm run import -- <数据目录> --prune         同时删除库中有、目录中没有的经
 *   npm run import -- <数据目录>/DZ0001          只导入一部经
 *
 * 每次运行都会在当前目录的 .import-reports/ 下生成 import-report-时间.md；有错误的经整部跳过。
 * 退出码：有经被跳过时为 1，便于在脚本里判断。
 */
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../src/database.js';
import { importData, reportToMarkdown } from '../src/importer.js';
import { loadEraFills } from './catalog/era-fill.js';
import { loadTitleAltFills } from './catalog/title-alt.js';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--only');
const cwd = process.env.INIT_CWD ?? process.cwd();

if (positional.length !== 1) {
  console.error('用法：npm run import -- <数据目录> [--dry-run] [--only DZ0001,DZ0002] [--prune]');
  process.exit(2);
}
const root = path.resolve(cwd, positional[0]);
if (/\.jsonl?$/i.test(root)) {
  console.error('JSON / JSONL 导入格式已停用，请按 docs/DATA_SPEC.md 整理为目录格式');
  process.exit(2);
}
if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
  console.error(`找不到目录：${root}`);
  process.exit(2);
}

const only = value('--only')
  ?.split(',')
  .map((s) => s.trim().toUpperCase())
  .filter(Boolean);

// 项目负责人在「时代不详」清单里填好的时代，以及俗称异名与重点提要补充表
const era = loadEraFills();
const { titleAltFill, summaryFill } = loadTitleAltFills();
const db = openDatabase();
const report = await importData(db, root, {
  dryRun: flag('--dry-run'),
  prune: flag('--prune'),
  only: only?.length ? new Set(only) : undefined,
  dynastyFill: era.fills,
  titleAltFill,
  summaryFill,
  log: (m) => console.log(m),
});
if (era.fills.size) report.notes.push(`据 docs/gaps/9-时代不详.csv 的「时代（填）」改正时代或加时代说明：${era.fills.size} 部（只对本次导入的经生效）`);
if (era.bad.length) report.notes.push(`「时代（填）」认不出、没有采用：${era.bad.join('、')}`);
db.pragma('wal_checkpoint(TRUNCATE)');
db.close();

const md = reportToMarkdown(report);
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const dir = path.join(cwd, '.import-reports');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `import-report-${stamp}.md`);
fs.writeFileSync(file, md);

const skipped = report.texts.filter((t) => t.status === 'skipped').length;
const errors = report.texts.reduce((n, t) => n + t.issues.filter((i) => i.level === 'error').length, 0);
const warns = report.texts.reduce((n, t) => n + t.issues.filter((i) => i.level === 'warn').length, 0);
console.log(
  `\n[import] ${report.dryRun ? '试运行完成（未写库）' : '完成'}：${report.texts.length} 部经，跳过 ${skipped}，错误 ${errors}，警告 ${warns}，用时 ${(report.ms / 1000).toFixed(1)} 秒`
);
console.log(`[import] 报告：${file}`);
if (!report.dryRun && report.texts.some((t) => t.status === 'added' || t.status === 'updated'))
  console.log('[import] 有新经文时请运行 npm run fonts 重新生成字体分片；生产环境还需清除 Cloudflare 缓存');
process.exit(skipped ? 1 : 0);
