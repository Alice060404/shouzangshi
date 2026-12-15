/**
 * 讳字导入：npm run huizi:import [-- --dry-run]
 *
 * 读 data/huizi/huizi.json 与 data/huizi/svg/，整表替换数据库里的讳字（可用 HUIZI_DIR、DB_PATH 指向别处）。
 * 格式有误时不动数据库；出处里的经、卷本库没有的只提示。
 */
import { openDatabase } from '../../src/database.js';
import { HUIZI_DIR, importHuizi, loadHuizi } from '../../src/huizi.js';

const dry = process.argv.includes('--dry-run');
const db = openDatabase();
try {
  const res = dry ? loadHuizi(HUIZI_DIR, db) : importHuizi(db);
  for (const w of res.warnings) console.warn(`提示：${w}`);
  if (res.errors.length) {
    console.error(res.errors.join('\n'));
    process.exitCode = 1;
  } else console.log(`${dry ? '（试运行，未写入）' : ''}讳字 ${res.rows.length} 条：${res.rows.map((r) => r.name).join('、')}`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  db.close();
}
