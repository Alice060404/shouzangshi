import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureSearchIndex, SEARCH_SCHEMA } from './search-index.js';
import { foldQi, foldVariants } from './variants.js';
import { HUIZI_DIR, importHuizi, migrateHuiziTable } from './huizi.js';
import { rebuildHuiziOcc } from './huizi-occ.js';

/**
 * 数据库版本（PRAGMA user_version）
 *   2：单字检索索引
 *   3：经文按数据规范拆为 texts（经）/ volumes（卷），旧 scriptures 表（仅演示数据）删除后由演示数据目录重新导入
 *   4：texts.dz_no 不再唯一（DZ0263A、DZ0263B 等分册共用一个《道藏通检》编号）
 *   5：texts 加 dynasty_note（时代说明：托名、说法不一等，经目信息页显示）
 *   6：huizi 表改为讳字的正式结构（data/huizi），演示数据的旧表删掉重建
 *   7：huizi 加 meaning（释义），旧表删掉后重新导入
 *   8：加 huizi_category（讳字分类的次序与说明），由 data/huizi 导入
 *   9：huizi 加 usage（用途）、meaning_source（释义、用途从哪里来），旧表删掉后重新导入
 *   10：huizi 加 origin（出处原文），旧表删掉后重新导入
 *   11：huizi 加 form、alt_forms（同一个讳的几种写法，如真武讳的玄讳、武讳），旧表删掉后重新导入
 *   12：huizi 加 occ_skip（经文里同字但不作讳用的地方），旧表删掉后重新导入
 */
const SCHEMA_VERSION = 12;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** 数据库文件：默认 backend/data/dao.db，可用 DB_PATH 覆盖 */
export const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.resolve(__dirname, '../data/dao.db');

/** 演示经文（数据规范目录格式），空库首次启动时自动导入 */
export const SEED_DATA_DIR = path.resolve(__dirname, '../seed-data');

/** 经表的列定义（建表与 v4 迁移共用） */
const TEXTS_COLUMNS = /* sql */ `
  id          TEXT PRIMARY KEY,
  dz_no       INTEGER,                   -- 《道藏通检》编号；分册（DZ0263A…）共用同一编号
  title_s     TEXT NOT NULL,             -- 经名（简体）
  title_t     TEXT NOT NULL,             -- 经名（繁体）
  title_alt   TEXT NOT NULL DEFAULT '[]',-- 异名（JSON 数组）
  collection  TEXT NOT NULL,             -- 正统道藏 / 万历续道藏 / 藏外道书 / 其他
  bu          TEXT,                      -- 三洞四辅部名；续道藏为「续道藏」
  lei         TEXT,                      -- 十二类（仅三洞）
  authors     TEXT NOT NULL DEFAULT '[]',-- JSON：[{ name, role, dynasty? }]
  dynasty     TEXT,
  script      TEXT NOT NULL,             -- simp / trad：哪种字形是权威文本
  punctuation TEXT NOT NULL,             -- modern / judou / none
  summary     TEXT NOT NULL DEFAULT '',
  source      TEXT NOT NULL,             -- JSON：{ base_edition, digital, license, notes? }
  imported_at TEXT NOT NULL
`;

const SCHEMA = /* sql */ `
-- 经（数据规范 §3）；id 如 DZ0001，同时决定网址
CREATE TABLE IF NOT EXISTS texts (${TEXTS_COLUMNS});
CREATE INDEX IF NOT EXISTS idx_texts_bu ON texts(bu, lei);
CREATE INDEX IF NOT EXISTS idx_texts_dz ON texts(dz_no);

-- 卷（数据规范 §4、§5）
CREATE TABLE IF NOT EXISTS volumes (
  id        INTEGER PRIMARY KEY,         -- 内部编号（检索索引 rowid），不对外
  text_id   TEXT NOT NULL REFERENCES texts(id) ON DELETE CASCADE,
  juan_no   INTEGER NOT NULL,
  title_s   TEXT NOT NULL,
  title_t   TEXT NOT NULL,
  raw       TEXT NOT NULL,               -- 规范化后的标记文本（权威字形），可再次解析
  raw_hash  TEXT NOT NULL,               -- 用于重复导入时跳过未变化的卷
  doc_s     TEXT NOT NULL,               -- AST（JSON），简体
  doc_t     TEXT NOT NULL,               -- AST（JSON），繁体
  body      TEXT NOT NULL,               -- 正文纯文本（简体），检索与上下文片段用
  notes     TEXT NOT NULL,               -- 注文纯文本（简体）
  chars     INTEGER NOT NULL,            -- 正文 + 注文字数
  UNIQUE (text_id, juan_no)
);
`;

/** v2 及更早：经文存在单表 scriptures（只有演示数据），直接删除 */
function migrateLegacy(db: Database.Database) {
  db.exec(`
    DROP TRIGGER IF EXISTS scriptures_ai; DROP TRIGGER IF EXISTS scriptures_ad; DROP TRIGGER IF EXISTS scriptures_au;
    DROP TRIGGER IF EXISTS scriptures_idx_ai; DROP TRIGGER IF EXISTS scriptures_idx_ad; DROP TRIGGER IF EXISTS scriptures_idx_au;
    DROP TABLE IF EXISTS scriptures_fts;
    DROP TABLE IF EXISTS scriptures_idx;
    DROP TABLE IF EXISTS scriptures;
  `);
}

/** v3 → v4：重建 texts 表以去掉 dz_no 的 UNIQUE 约束（SQLite 不能直接删除约束） */
function migrateV4(db: Database.Database) {
  // 必须先关闭外键：否则 DROP TABLE texts 会级联删除所有卷
  db.pragma('foreign_keys = OFF');
  db.transaction(() => {
    db.exec(`
      CREATE TABLE texts_v4 (${TEXTS_COLUMNS});
      INSERT INTO texts_v4 SELECT * FROM texts;
      DROP TABLE texts;
      ALTER TABLE texts_v4 RENAME TO texts;
    `);
  })();
  db.pragma('foreign_keys = ON');
}

function seedMisc(db: Database.Database) {
  const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  // 讳字：空表时从 data/huizi 导入（没有那个目录就留空）
  if ((count('huizi') === 0 || count('huizi_category') === 0) && fs.existsSync(HUIZI_DIR)) importHuizi(db);
  // 讳字的经文出现处：加这张表之前建的库补算一次
  else if (count('huizi_occ') === 0 && count('huizi') > 0 && count('volumes') > 0) rebuildHuiziOcc(db);
  // 道韵改为嵌入哔哩哔哩（frontend/src/data/bili-audio.ts），原演示曲目表不再使用
  db.exec('DROP TABLE IF EXISTS audios');
}

/** 打开数据库并建表 / 迁移（不导入经文）。导入程序与服务共用。 */
export function openDatabase(file = DB_PATH): Database.Database {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  // 小内存服务器调优：WAL + 小页缓存 + 关闭 mmap
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = -2000'); // ≈2MB
  db.pragma('temp_store = MEMORY');
  db.pragma('mmap_size = 0');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000'); // 导入子进程与服务同时打开时等待而不是报错
  // 检索片段用：按异体归一后的正文定位关键词（归一不改变字数，位置可直接用于原文）
  db.function('dao_fold', { deterministic: true }, (s: unknown) => foldVariants(String(s ?? '')));
  // 「炁、气同搜」时定位检索片段用：归一后再把 炁 当作 气
  db.function('dao_fold_qi', { deterministic: true }, (s: unknown) => foldQi(String(s ?? '')));

  const version = db.pragma('user_version', { simple: true }) as number;
  if (version < 3) migrateLegacy(db);
  else if (version === 3) migrateV4(db);
  db.exec(SCHEMA);
  migrateHuiziTable(db);
  // v5：旧库补列（新库建表时已有）
  if (!(db.prepare('PRAGMA table_info(texts)').all() as { name: string }[]).some((c) => c.name === 'dynasty_note'))
    db.exec("ALTER TABLE texts ADD COLUMN dynasty_note TEXT NOT NULL DEFAULT ''");
  db.exec(SEARCH_SCHEMA);
  if (version < SCHEMA_VERSION) db.pragma(`user_version = ${SCHEMA_VERSION}`);
  seedMisc(db);
  ensureSearchIndex(db);
  return db;
}

