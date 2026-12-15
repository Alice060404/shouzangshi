/**
 * 勘误独立数据库（与 dao.db 彻底解耦，避免整库切换发版时覆盖用户勘误记录）。
 *
 * 生产环境默认路径通过 ERRATA_DB_PATH=/var/lib/dao/errata.db 指定；
 * 本地开发默认落在 backend/errata.db（已由根目录 .gitignore 的 *.db 忽略）。
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ERRATA_DB_PATH = path.resolve(__dirname, '../errata.db');

export type ErrataScope = 'text' | 'volume';
export type ErrataScript = 'simp' | 'trad';
export type ErrataCategory = 'typo' | 'glyph' | 'punctuation' | 'structure' | 'other';
export type ErrataTgStatus = 'pending' | 'sent' | 'failed' | 'skipped';

export interface NewErratum {
  scope: ErrataScope;
  textId: string;
  juanNo: number | null;
  textTitle: string;
  juanTitle: string;
  script: ErrataScript;
  category: ErrataCategory;
  quote: string;
  context: string;
  suggestion: string;
  contact: string;
  pageUrl: string;
  ipHash: string;
  userAgent: string;
}

export interface ErratumRow {
  id: number;
  scope: ErrataScope;
  text_id: string;
  juan_no: number | null;
  text_title: string;
  juan_title: string;
  script: ErrataScript;
  category: ErrataCategory;
  quote: string;
  context: string;
  suggestion: string;
  contact: string;
  page_url: string;
  ip_hash: string;
  user_agent: string;
  tg_status: ErrataTgStatus;
  tg_message_id: number | null;
  tg_error: string;
  tg_attempts: number;
  status: 'open' | 'resolved' | 'ignored';
  created_at: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS errata (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  scope          TEXT    NOT NULL CHECK (scope IN ('text', 'volume')),
  text_id        TEXT    NOT NULL,
  juan_no        INTEGER,
  text_title     TEXT    NOT NULL,
  juan_title     TEXT    NOT NULL DEFAULT '',
  script         TEXT    NOT NULL DEFAULT 'simp' CHECK (script IN ('simp', 'trad')),
  category       TEXT    NOT NULL,
  quote          TEXT    NOT NULL DEFAULT '',
  context        TEXT    NOT NULL DEFAULT '',
  suggestion     TEXT    NOT NULL,
  contact        TEXT    NOT NULL DEFAULT '',
  page_url       TEXT    NOT NULL,
  ip_hash        TEXT    NOT NULL,
  user_agent     TEXT    NOT NULL DEFAULT '',
  tg_status      TEXT    NOT NULL DEFAULT 'pending' CHECK (tg_status IN ('pending', 'sent', 'failed', 'skipped')),
  tg_message_id  INTEGER,
  tg_error       TEXT    NOT NULL DEFAULT '',
  tg_attempts    INTEGER NOT NULL DEFAULT 0,
  status         TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'ignored')),
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_errata_created_at ON errata(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_errata_text_juan  ON errata(text_id, juan_no);
CREATE INDEX IF NOT EXISTS idx_errata_tg_status  ON errata(tg_status);
`;

export function openErrataDb(file = process.env.ERRATA_DB_PATH || DEFAULT_ERRATA_DB_PATH): Database.Database {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }
  const conn = new Database(file);
  conn.pragma('journal_mode = WAL');
  conn.pragma('busy_timeout = 5000');
  conn.pragma('synchronous = NORMAL');
  // 限制页缓存（约 512 KB），契合低内存生产进程
  conn.pragma('cache_size = -512');
  conn.exec(SCHEMA);
  // 早期建的库没有 tg_attempts 列，补上（推送重试计数）
  const cols = conn.prepare('PRAGMA table_info(errata)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'tg_attempts')) {
    conn.exec('ALTER TABLE errata ADD COLUMN tg_attempts INTEGER NOT NULL DEFAULT 0');
  }
  return conn;
}

export class ErrataStore {
  private readonly insertStmt: Database.Statement;
  private readonly updateTgStmt: Database.Statement;
  private readonly unsentStmt: Database.Statement;

  constructor(readonly db: Database.Database) {
    this.insertStmt = db.prepare(`
      INSERT INTO errata (
        scope, text_id, juan_no, text_title, juan_title, script, category,
        quote, context, suggestion, contact, page_url, ip_hash, user_agent
      ) VALUES (
        @scope, @textId, @juanNo, @textTitle, @juanTitle, @script, @category,
        @quote, @context, @suggestion, @contact, @pageUrl, @ipHash, @userAgent
      )
    `);
    this.updateTgStmt = db.prepare(`
      UPDATE errata
      SET tg_status = @tgStatus, tg_message_id = @tgMessageId, tg_error = @tgError,
          tg_attempts = tg_attempts + 1
      WHERE id = @id
    `);
    this.unsentStmt = db.prepare(`
      SELECT * FROM errata
      WHERE tg_status IN ('pending', 'failed')
        AND tg_attempts < @maxAttempts
        AND created_at >= @since AND created_at <= @until
      ORDER BY id
      LIMIT @limit
    `);
  }

  insert(item: NewErratum): { id: number; createdAt: string } {
    const info = this.insertStmt.run(item);
    const id = Number(info.lastInsertRowid);
    const row = this.db.prepare('SELECT created_at FROM errata WHERE id = ?').get(id) as { created_at: string };
    return { id, createdAt: row.created_at };
  }

  updateTelegram(id: number, tgStatus: ErrataTgStatus, tgMessageId: number | null, tgError = ''): void {
    this.updateTgStmt.run({ id, tgStatus, tgMessageId, tgError: tgError.slice(0, 500) });
  }

  /** 待补推的记录：推送失败或进程中断未推出的（pending），且未超过重试次数、在时间窗内 */
  listUnsent({ maxAttempts, since, until, limit }: { maxAttempts: number; since: string; until: string; limit: number }): ErratumRow[] {
    return this.unsentStmt.all({ maxAttempts, since, until, limit }) as ErratumRow[];
  }

  close(): void {
    this.db.close();
  }
}

let singleton: ErrataStore | null = null;

/** 懒加载单例：只有真正收到勘误请求时才打开 errata.db */
export function getErrataStore(): ErrataStore {
  if (!singleton) {
    singleton = new ErrataStore(openErrataDb());
  }
  return singleton;
}

/** 仅供测试清理句柄 */
export function closeErrataStore(): void {
  if (singleton) {
    singleton.close();
    singleton = null;
  }
}
