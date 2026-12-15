/**
 * 服务进程使用的数据库单例：打开、迁移，空库时在子进程导入演示经文。
 * 导入程序等其他工具请直接用 database.ts 的 openDatabase，避免触发这里的单例与自动导入。
 */
import type Database from 'better-sqlite3';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB_PATH, openDatabase, SEED_DATA_DIR } from './database.js';

/**
 * 空库时在子进程中导入演示经文（seed-data/，数据规范目录格式）。
 * 导入要加载繁简词典（约 49 MB），放在子进程里，服务进程的常驻内存不受影响。
 * 设置 DAO_SEED=0 可跳过（如测试、或准备直接导入真实数据时）。
 */
async function seedTexts(db: Database.Database, file: string) {
  if (process.env.DAO_SEED === '0') return;
  if ((db.prepare('SELECT COUNT(*) AS n FROM texts').get() as { n: number }).n > 0) return;
  if (!fs.existsSync(SEED_DATA_DIR)) return;
  const self = fileURLToPath(import.meta.url);
  const runner = path.join(path.dirname(self), `seed-run${path.extname(self)}`); // 开发 .ts / 生产 .js
  const code = await new Promise<number | null>((resolve) => {
    fork(runner, { env: { ...process.env, DB_PATH: file }, stdio: 'inherit' })
      .on('exit', resolve)
      .on('error', () => resolve(1));
  });
  if (code !== 0) console.warn('[db] 演示经文导入失败，可手动运行 npm run import -- backend/seed-data');
}

export const db = openDatabase();
await seedTexts(db, DB_PATH);
