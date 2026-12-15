/**
 * 子进程入口：把演示经文（seed-data/）导入 DB_PATH。由 db.ts 在空库首次启动时 fork，
 * 使繁简词典等导入时才需要的内存不留在服务进程里。
 */
import { openDatabase, SEED_DATA_DIR } from './database.js';
import { importData } from './importer.js';

const db = openDatabase();
const report = await importData(db, SEED_DATA_DIR);
db.close();
const failed = report.texts.filter((t) => t.status === 'skipped');
for (const t of failed) for (const i of t.issues) console.error(`[seed] ${t.id} ${i.file ?? ''} ${i.msg}`);
console.log(`[seed] 已导入演示经文 ${report.texts.length - failed.length} 部（用时 ${report.ms} ms）`);
process.exit(failed.length ? 1 : 0);
