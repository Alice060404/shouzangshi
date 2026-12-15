/**
 * 经文检索索引：FTS5 单字索引（contentless），以「卷」为单位。
 *
 * 写入索引前把文本拆成「一个字一个词元」（用空格隔开），检索时把关键词拆成同样的词元做短语查询，
 * 因此任意长度（含 1–2 字）的关键词都能走索引，不再全表扫描。
 * 实测（2000 万字合成语料）：索引 84 MB，约为 trigram 索引的 36%；最常见字组合的检索约 4 ms。
 *
 * - 三列：title（经名 + 卷名）、body（正文纯文本）、notes（注文纯文本），可按列限定检索范围。
 * - 标点、空白、缺字 □ 统一替换为占位词元 SEP，短语不会跨标点、跨段落误匹配。
 * - 组字式的组字符（⿰ 等）作为普通词元，整个组字式可被检索。
 * - 索引由导入程序维护（indexVolume / removeFromIndex），不用触发器：标题来自 texts 表，
 *   且导入时一并计算词元，任何连接都无需注册自定义 SQL 函数。
 */
import type Database from 'better-sqlite3';
import { foldVariants, qiVariants, VARIANTS_SIGNATURE } from './variants.js';

/** 标点 / 空白占位词元：极少用的拉丁扩展字母，unicode61 会把它当作普通词元 */
const SEP = 'ǂ';
/** 表意文字描述符（组字式用）：默认不是词元字符，须显式声明 */
const IDC = '⿰⿱⿲⿳⿴⿵⿶⿷⿸⿹⿺⿻⿼⿽⿾⿿㇯';
const WORD = /[\p{L}\p{N}⿰-⿿㇯]/u;

/** 文本 → 词元串，如「清静，经」→「清 静 ǂ 经」；先做异体归一（𤣥→玄 等，见 variants.ts） */
export function toTokens(text: string): string {
  const out: string[] = [];
  for (const ch of foldVariants(text)) {
    if (WORD.test(ch)) out.push(ch);
    else if (out[out.length - 1] !== SEP) out.push(SEP); // 连续标点 / 空白只记一个
  }
  return out.join(' ');
}

/** 一个关键词 → 短语（词元串）；空的返回 null */
function phraseOf(term: string): string | null {
  const toks = toTokens(term.trim()).split(' ').filter(Boolean);
  // 去掉首尾占位符；词中的标点保留，使「清，静」只匹配原文同样带标点处
  while (toks[0] === SEP) toks.shift();
  while (toks[toks.length - 1] === SEP) toks.pop();
  return toks.length ? `"${toks.join(' ')}"` : null;
}

/**
 * 关键词数组 → FTS5 MATCH 表达式；每个关键词是一个短语，多个关键词之间为 AND。
 * qi（「炁、气同搜」）：含 气 / 炁 的关键词展开成几种写法，彼此 OR，如 ("元 气" OR "元 炁")
 */
export function toMatchQuery(terms: string[], scope: 'all' | 'body' = 'all', qi = false): string | null {
  const phrases = terms
    .map((t) => {
      const alts = [...new Set((qi ? qiVariants(t) : [t]).map(phraseOf).filter((p): p is string => !!p))];
      return alts.length > 1 ? `(${alts.join(' OR ')})` : alts[0];
    })
    .filter(Boolean);
  if (!phrases.length) return null;
  const q = phrases.join(' AND ');
  return scope === 'body' ? `{title body} : (${q})` : q;
}

export const SEARCH_SCHEMA = /* sql */ `
CREATE VIRTUAL TABLE IF NOT EXISTS volumes_idx USING fts5(
  title, body, notes,
  content='', contentless_delete=1,
  tokenize="unicode61 remove_diacritics 0 tokenchars '${IDC}'"
);
-- 键值表：记录建索引时所用的异体归一表签名，表变化时自动重建索引
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

/** 索引结构版本：含 title_alt 进 FTS5 title 列 */
const INDEX_SIGNATURE = `${VARIANTS_SIGNATURE}:alt1`;

/** 拼出写入 FTS5 title 列的标题串：经名 + 异名（俗称/简称）+ 卷名 */
export function indexTitle(titleS: string, volTitleS: string, titleAlt?: string | string[] | null): string {
  let alts: string[] = [];
  if (Array.isArray(titleAlt)) alts = titleAlt;
  else if (typeof titleAlt === 'string' && titleAlt.trim()) {
    try {
      const parsed = JSON.parse(titleAlt);
      if (Array.isArray(parsed)) alts = parsed.map(String);
    } catch {
      /* 忽略非 JSON */
    }
  }
  return [titleS, ...alts.filter(Boolean), volTitleS].filter(Boolean).join(' ');
}

export interface IndexRow {
  id: number;
  title: string; // 经名 + 异名 + 卷名（简体）
  body: string;
  notes: string;
}

export function indexVolume(db: Database.Database, row: IndexRow) {
  db.prepare('DELETE FROM volumes_idx WHERE rowid = ?').run(row.id);
  db.prepare('INSERT INTO volumes_idx(rowid, title, body, notes) VALUES (?, ?, ?, ?)').run(
    row.id,
    toTokens(row.title),
    toTokens(row.body),
    toTokens(row.notes)
  );
}

export function removeFromIndex(db: Database.Database, volumeId: number) {
  db.prepare('DELETE FROM volumes_idx WHERE rowid = ?').run(volumeId);
}

/** 索引条数与卷数不一致（例如中途中断的导入）、或异体归一表有变化时全量重建 */
export function ensureSearchIndex(db: Database.Database) {
  const vols = (db.prepare('SELECT COUNT(*) AS n FROM volumes').get() as { n: number }).n;
  const idx = (db.prepare('SELECT COUNT(*) AS n FROM volumes_idx_docsize').get() as { n: number }).n;
  const sig = (db.prepare("SELECT value FROM meta WHERE key = 'variants'").get() as { value: string } | undefined)?.value;
  if (vols === idx && sig === INDEX_SIGNATURE) return;
  const setSig = () =>
    db.prepare("INSERT INTO meta (key, value) VALUES ('variants', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(INDEX_SIGNATURE);
  if (!vols) {
    setSig();
    return;
  }
  const t0 = Date.now();
  // 按 id 分批读取（每批 200 卷）：全库约 3000 万字，一次读进来会超出生产环境 64 MB 的 JS 堆；
  // 不用 iterate()：同一连接在游标打开时不能再写入。
  // 实测（2026-12-02，全库 6176 卷）：约 8.5 秒，峰值约 80 MB。每批 100 / 50 卷或每批单独提交，峰值只低 1–4 MB，
  // 却慢一到三倍：内存主要花在 FTS5 建索引与合并上，与批大小关系不大
  const batch = db.prepare(
    `SELECT v.id, t.title_s, t.title_alt, v.title_s AS vol_title_s, v.body, v.notes
     FROM volumes v JOIN texts t ON t.id = v.text_id
     WHERE v.id > ? ORDER BY v.id LIMIT 200`
  );
  db.transaction(() => {
    db.exec('DELETE FROM volumes_idx');
    for (
      let last = 0, rows: { id: number; title_s: string; title_alt: string; vol_title_s: string; body: string; notes: string }[];
      (rows = batch.all(last) as { id: number; title_s: string; title_alt: string; vol_title_s: string; body: string; notes: string }[]).length;
      last = rows[rows.length - 1].id
    )
      for (const r of rows)
        indexVolume(db, { id: r.id, title: indexTitle(r.title_s, r.vol_title_s, r.title_alt), body: r.body, notes: r.notes });
    setSig();
  })();
  db.exec("INSERT INTO volumes_idx(volumes_idx) VALUES('optimize')");
  // 重建与合并时 SQLite 用了不少缓存：还给系统，否则这部分会一直留在服务进程里
  db.pragma('shrink_memory');
  const rss = (process.memoryUsage().rss / 1048576).toFixed(1);
  console.log(`[search] 已重建检索索引：${vols} 卷，用时 ${Date.now() - t0} ms，进程内存 ${rss} MB`);
}
