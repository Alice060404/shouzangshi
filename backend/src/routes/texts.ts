/**
 * 经文接口（数据规范 v0.2 的 texts / volumes 两层结构）
 *
 *   GET /api/catalog                    目录分组与部数、默认打开的第一部经（目录树先只取这个）
 *   GET /api/texts?group=洞神部          一组的经目（展开该组时才取）；不带 group 返回全部经目
 *   GET /api/texts?era=魏晋南北朝         某一时代成书的经目（道史页「本期经目」）
 *   GET /api/texts/titles               全部经名（简、繁、异名）与卷数，供目录「按经名查找」；用到时才取
 *   GET /api/texts/:id                  一部经的元数据与卷目        ?t=1 繁体
 *   GET /api/texts/:id/:juan            一卷正文（AST）、卷目、上一部 / 下一部   ?t=1 繁体（另附简体 AST 供高亮定位）
 *   GET /api/search?q=&offset=&limit=&scope=body&group=洞神部&era=宋&text=DZ0001&sort=canon
 *
 * 编号不区分大小写（网址里用小写，如 /daozang/dz0001/3）。
 */
import type { Context } from 'hono';
import type Database from 'better-sqlite3';
import { Hono } from 'hono';
import { CACHE } from '../cache.js';
import { ID_RE } from '../ids.js';
import { db } from '../db.js';
import { rateLimit } from '../rate-limit.js';
import { toMatchQuery } from '../search-index.js';
import { buildTitleDisambiguators } from '../seo.js';
import { findRanges, foldQi, foldVariants, qiVariants } from '../variants.js';
import { pickAliases, parseAlts } from '../alias.js';

/** 高亮标记：前端按这两个控制字符切分后渲染 <mark>，避免返回 HTML 带来 XSS 风险 */
export const HL_START = '\u0002';
export const HL_END = '\u0003';

const normId = (s: string) => s.toUpperCase();
const wantsTrad = (c: Context) => c.req.query('t') === '1';

interface TextRow {
  id: string;
  dz_no: number | null;
  title_s: string;
  title_t: string;
  title_alt: string;
  collection: string;
  bu: string | null;
  lei: string | null;
  authors: string;
  dynasty: string | null;
  dynasty_note: string;
  script: 'simp' | 'trad';
  punctuation: 'modern' | 'judou' | 'none';
  summary: string;
  source: string;
}

/**
 * 目录分组：三洞四辅与续道藏按部（bu），其余按所属丛书（藏外道书、其他）。
 * 全部道藏约 1700 部，经目一次全取约 300 KB，因此目录树按组懒加载。
 */
const GROUP = 'COALESCE(t.bu, t.collection)';
const listSql = (where: string) => `
  SELECT t.id, t.dz_no, t.title_s AS title, t.collection, t.bu, t.lei, t.dynasty,
         COUNT(v.id) AS volume_count, COALESCE(SUM(v.chars), 0) AS chars, MIN(v.juan_no) AS first_juan
  FROM texts t LEFT JOIN volumes v ON v.text_id = t.id
  ${where}
  GROUP BY t.id
  ORDER BY t.dz_no NULLS LAST, t.id
`;
const listStmt = db.prepare(listSql(''));
/** 按经名查找用：只取经名与定位所需的几项，比完整经目小得多 */
const titlesStmt = db.prepare(`
  SELECT t.id, t.dz_no, t.title_s, t.title_t, t.title_alt, ${GROUP} AS grp,
         COUNT(v.id) AS vols, MIN(v.juan_no) AS first_juan
  FROM texts t LEFT JOIN volumes v ON v.text_id = t.id
  GROUP BY t.id
  ORDER BY t.dz_no NULLS LAST, t.id
`);
const groupListStmt = db.prepare(listSql(`WHERE ${GROUP} = ?`));
const eraListStmt = db.prepare(listSql(`WHERE COALESCE(t.dynasty, '不详') = ?`));
const catalogStmt = db.prepare(`SELECT ${GROUP} AS key, COUNT(*) AS count FROM texts t GROUP BY key`);
/** 全站总量（关于页显示） */
const totalsStmt = db.prepare(
  'SELECT (SELECT COUNT(*) FROM texts) AS texts, COUNT(*) AS volumes, COALESCE(SUM(chars), 0) AS chars FROM volumes'
);
const firstStmt = db.prepare(`
  SELECT t.id, MIN(v.juan_no) AS juan
  FROM texts t JOIN volumes v ON v.text_id = t.id
  GROUP BY t.id
  ORDER BY t.dz_no NULLS LAST, t.id
  LIMIT 1
`);
const textStmt = db.prepare('SELECT * FROM texts WHERE id = ?');
const volsStmt = db.prepare('SELECT juan_no, title_s, title_t, chars FROM volumes WHERE text_id = ? ORDER BY juan_no');
const volStmt = db.prepare('SELECT juan_no, title_s, title_t, doc_s, doc_t FROM volumes WHERE text_id = ? AND juan_no = ?');
const titleDisambig = buildTitleDisambiguators(db);

function textMeta(r: TextRow, trad: boolean) {
  const disambig = titleDisambig.get(r.id);
  return {
    id: r.id,
    dz_no: r.dz_no,
    title: trad ? r.title_t : r.title_s,
    ...(disambig ? { title_disambig: disambig } : {}),
    title_alt: JSON.parse(r.title_alt) as string[],
    title_alias: pickAliases(r.title_s, parseAlts(r.title_alt), 1)[0] ?? '',
    collection: r.collection,
    bu: r.bu,
    lei: r.lei,
    authors: JSON.parse(r.authors),
    dynasty: r.dynasty,
    dynasty_note: r.dynasty_note,
    script: r.script,
    punctuation: r.punctuation,
    summary: r.summary,
    source: JSON.parse(r.source),
  };
}

/* ---------- 检索 ---------- */

const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_OFFSET = 500; // 更深的翻页对阅读无意义，限制以免被用来做大范围扫描
const SNIPPET_BEFORE = 24;
const SNIPPET_LEN = 80;

/** 朝代粗分（数据规范 §3 的取值，按时间先后）；检索可按此筛选 */
const ERAS = ['先秦', '秦汉', '魏晋南北朝', '隋唐五代', '宋', '金元', '明', '清', '民国', '不详'];

/**
 * 命中卷按「目录分组 × 朝代」计数：用来算总数（含筛选）和筛选项旁的卷数。
 * 最常见的字也只命中约 6000 卷，按卷连表分组只要几毫秒，因此每次检索都算，不再单独计数。
 */
const facetStmt = db.prepare(`
  SELECT ${GROUP} AS g, COALESCE(t.dynasty, '不详') AS e, COUNT(*) AS n
  FROM volumes_idx JOIN volumes v ON v.id = volumes_idx.rowid JOIN texts t ON t.id = v.text_id
  WHERE volumes_idx MATCH @match AND (@text IS NULL OR t.id = @text)
  GROUP BY g, e
`);
/**
 * 先在索引里排好序并分页（经名 5 : 正文 1 : 注文 0.5），再回表取元数据；
 * 片段优先取正文中的命中处，正文没有时取注文；只截取 80 字，不把整卷读进内存。
 */
/** 命中卷（已排序、分页）：不筛选时直接在索引里排序分页 */
const HITS = `
      SELECT rowid, bm25(volumes_idx, 5.0, 1.0, 0.5) AS score, bm25(volumes_idx, 5.0, 1.0, 0.5) AS ord
      FROM volumes_idx WHERE volumes_idx MATCH @match
      ORDER BY score LIMIT @limit OFFSET @offset`;

/**
 * 检索结果的排法：rel 相关度（默认）；canon 经序（DZ 编号、卷次）；vols 经的卷数少的在前；chars 卷的字数少的在前。
 * 后三种都要先取出全部命中再排，同带筛选的路子。
 */
export const SORTS = ['rel', 'canon', 'vols', 'chars'] as const;
export type Sort = (typeof SORTS)[number];
const ORDER_BY: Record<Sort, string> = {
  rel: 'm.score',
  canon: 'ft.dz_no IS NULL, ft.dz_no, ft.id, fv.juan_no',
  vols: '(SELECT COUNT(*) FROM volumes cv WHERE cv.text_id = ft.id), ft.dz_no IS NULL, ft.dz_no, ft.id, fv.juan_no',
  chars: 'fv.chars, m.score',
};
/**
 * 带部类 / 朝代筛选：先在索引中取出全部命中（物化，最多约 6000 卷），再连表筛选、排序分页。
 * 若把筛选写成 rowid IN (…) 放进索引查询，SQLite 会改为逐个 rowid 去索引里核对，慢一个数量级。
 */
const filteredHits = (sort: Sort) => `
      SELECT m.id AS rowid, m.score, ROW_NUMBER() OVER (ORDER BY ${ORDER_BY[sort]}) AS ord
      FROM m JOIN volumes fv ON fv.id = m.id JOIN texts ft ON ft.id = fv.text_id
      WHERE (@grp IS NULL OR COALESCE(ft.bu, ft.collection) = @grp) AND (@era IS NULL OR COALESCE(ft.dynasty, '不详') = @era)
        AND (@text IS NULL OR ft.id = @text)
      ORDER BY ord LIMIT @limit OFFSET @offset`;
const searchSql = (filtered: boolean, qi: boolean, sort: Sort = 'rel', fold = qi ? 'dao_fold_qi' : 'dao_fold') => `
  ${filtered ? `WITH m AS MATERIALIZED (SELECT rowid AS id, bm25(volumes_idx, 5.0, 1.0, 0.5) AS score FROM volumes_idx WHERE volumes_idx MATCH @match)` : ''}
  SELECT text_id, juan_no, title, volume_title, bu, lei, collection, dz_no, in_notes,
         CASE in_notes WHEN 0 THEN substr(body, max(bp - ${SNIPPET_BEFORE}, 1), ${SNIPPET_LEN})
                       ELSE substr(notes, max(np - ${SNIPPET_BEFORE}, 1), ${SNIPPET_LEN}) END AS piece,
         CASE in_notes WHEN 0 THEN max(bp - ${SNIPPET_BEFORE}, 1) ELSE max(np - ${SNIPPET_BEFORE}, 1) END AS start,
         CASE in_notes WHEN 0 THEN length(body) ELSE length(notes) END AS len
  FROM (
    SELECT v.text_id, v.juan_no, t.title_s AS title, v.title_s AS volume_title, t.bu, t.lei, t.collection, t.dz_no,
           v.body, v.notes, hit.ord,
           instr(${fold}(v.body), @first) AS bp, instr(${fold}(v.notes), @first) AS np,
           CASE WHEN instr(${fold}(v.body), @first) = 0 AND instr(${fold}(v.notes), @first) > 0 THEN 1 ELSE 0 END AS in_notes
    FROM (${filtered ? filteredHits(sort) : HITS}
    ) AS hit
    JOIN volumes v ON v.id = hit.rowid
    JOIN texts t ON t.id = v.text_id
  )
  ORDER BY ord
`;
/** 是否筛选（含非相关度排法）× 是否「炁、气同搜」× 排法 → 语句；用到才预编译 */
const searchStmts = new Map<string, Database.Statement>();
function searchStmt(filtered: boolean, qi: boolean, sort: Sort) {
  const key = `${+filtered}${+qi}${sort}`;
  let st = searchStmts.get(key);
  if (!st) searchStmts.set(key, (st = db.prepare(searchSql(filtered, qi, sort))));
  return st;
}

/** 给命中处加标记；按异体归一比较，原文中的 𤣥 也能被「玄」标出 */
function markTerms(text: string, terms: string[]) {
  let out = '';
  let pos = 0;
  for (const [s, e] of findRanges(text, terms)) {
    out += text.slice(pos, s) + HL_START + text.slice(s, e) + HL_END;
    pos = e;
  }
  return out + text.slice(pos);
}

interface HitRow {
  text_id: string;
  juan_no: number;
  title: string;
  volume_title: string;
  bu: string | null;
  lei: string | null;
  collection: string;
  dz_no: number | null;
  in_notes: number;
  piece: string;
  start: number;
  len: number;
}

/** 检索限流：每 IP 每分钟 40 次，全站每分钟 1200 次（可用环境变量调整） */
const searchLimit = rateLimit({
  windowMs: 60_000,
  perIp: Number(process.env.SEARCH_RATE_PER_IP) || 40,
  global: Number(process.env.SEARCH_RATE_GLOBAL) || 1200,
  message: '检索过于频繁，请稍后再试',
});

const titleOnlyStmt = db.prepare('SELECT title_s FROM texts WHERE id = ?');

export const search = new Hono().get('/', searchLimit, (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 64);
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const offset = Math.min(Math.max(Number(c.req.query('offset')) || 0, 0), MAX_OFFSET);
  const scope = c.req.query('scope') === 'body' ? 'body' : 'all';
  const group = c.req.query('group')?.trim().slice(0, 30) || null;
  const eraQ = c.req.query('era');
  const era = eraQ && ERAS.includes(eraQ) ? eraQ : null;
  /** ?qi=1：「炁、气同搜」 */
  const qi = c.req.query('qi') === '1';
  /** ?text=DZ0001：只在这一部经里检索 */
  const textQ = c.req.query('text')?.trim().toUpperCase();
  const text = textQ && ID_RE.test(textQ) ? textQ : null;
  const sortQ = c.req.query('sort') as Sort | undefined;
  const sort: Sort = sortQ && SORTS.includes(sortQ) ? sortQ : 'rel';
  const terms = [...new Set(q.split(/\s+/).filter(Boolean))].slice(0, 5);
  const match = toMatchQuery(terms, scope, qi);
  // 高亮用的词：同搜时把每种写法都列上（原文里的 炁 才会被标出）
  const hlTerms = qi ? [...new Set(terms.flatMap(qiVariants))] : terms;
  c.header('Cache-Control', CACHE.search);
  const empty = { groups: [], eras: [] };
  if (!match) return c.json({ q, terms, scope, qi, group, era, text, sort, total: 0, all: 0, facets: empty, offset, limit, results: [] });

  // 分组计数：部类选项按已选朝代计、朝代选项按已选部类计（选了一项后另一项的数字仍对应可选的结果）
  const cells = facetStmt.all({ match, text }) as { g: string; e: string; n: number }[];
  const tally = (pick: (r: { g: string; e: string }) => string, keep: (r: { g: string; e: string }) => boolean) => {
    const m = new Map<string, number>();
    for (const r of cells) if (keep(r)) m.set(pick(r), (m.get(pick(r)) ?? 0) + r.n);
    return [...m].map(([key, count]) => ({ key, count }));
  };
  const facets = {
    groups: tally((r) => r.g, (r) => !era || r.e === era),
    eras: tally((r) => r.e, (r) => !group || r.g === group).sort((a, b) => ERAS.indexOf(a.key) - ERAS.indexOf(b.key)),
  };
  const all = cells.reduce((a, r) => a + r.n, 0);
  const total = cells.reduce((a, r) => a + ((!group || r.g === group) && (!era || r.e === era) ? r.n : 0), 0);
  const params = { match, first: qi ? foldQi(terms[0]) : foldVariants(terms[0]), limit, offset };
  const filtered = !!(group || era || text) || sort !== 'rel';
  const stmt = searchStmt(filtered, qi, sort);
  const rows = total > offset ? (stmt.all(filtered ? { ...params, grp: group, era, text } : params) as HitRow[]) : [];
  const results = rows.map(({ piece, start, len, in_notes, ...r }) => {
    const text = (start > 1 ? '…' : '') + piece.replace(/\n+/g, ' ') + (start - 1 + SNIPPET_LEN < len ? '…' : '');
    return {
      ...r,
      in_notes: !!in_notes,
      titleHl: markTerms(r.title, hlTerms),
      snippet: markTerms(text, hlTerms),
    };
  });
  // 只在一部经里检索时附上经名，供前端写「只在《某经》里」
  const textTitle = text ? ((titleOnlyStmt.get(text) as { title_s: string } | undefined)?.title_s ?? null) : null;
  return c.json({ q, terms, scope, qi, group, era, text, textTitle, sort, total, all, facets, offset, limit, results });
});

/* ---------- 经目与正文 ---------- */

export const catalog = new Hono().get('/', (c) => {
  c.header('Cache-Control', CACHE.catalog);
  return c.json({
    groups: catalogStmt.all() as { key: string; count: number }[],
    first: (firstStmt.get() as { id: string; juan: number } | undefined) ?? null,
    totals: totalsStmt.get() as { texts: number; volumes: number; chars: number },
  });
});

/**
 * 上一部 / 下一部：按 DZ 编号排（分册按编号），DZ 经之间翻，没有 DZ 编号的经按本站编号另成一串，两串不相接。
 * 经目导入后不变（换库会重启进程），第一次用到时排一次。
 */
type Sibling = { id: string; title: string; first_juan: number };
let siblingOrder: { list: { id: string; title_s: string; title_t: string; first: number; dz: boolean }[]; at: Map<string, number> } | null = null;
function siblingsOf(id: string, trad: boolean): { prev: Sibling | null; next: Sibling | null } {
  if (!siblingOrder) {
    const list = db
      .prepare(
        `SELECT t.id, t.title_s, t.title_t, MIN(v.juan_no) AS first, t.dz_no IS NOT NULL AS dz
         FROM texts t JOIN volumes v ON v.text_id = t.id
         GROUP BY t.id ORDER BY t.dz_no NULLS LAST, t.id`
      )
      .all() as { id: string; title_s: string; title_t: string; first: number; dz: number }[];
    siblingOrder = { list: list.map((r) => ({ ...r, dz: !!r.dz })), at: new Map(list.map((r, i) => [r.id, i])) };
  }
  const { list, at } = siblingOrder;
  const i = at.get(id);
  if (i === undefined) return { prev: null, next: null };
  const pick = (j: number): Sibling | null => {
    const r = list[j];
    return r && r.dz === list[i].dz ? { id: r.id, title: trad ? r.title_t : r.title_s, first_juan: r.first } : null;
  };
  return { prev: pick(i - 1), next: pick(i + 1) };
}

export const texts = new Hono()
  .get('/', (c) => {
    c.header('Cache-Control', CACHE.catalog);
    const group = c.req.query('group');
    const era = c.req.query('era');
    if (era !== undefined) return c.json(ERAS.includes(era) ? eraListStmt.all(era) : []);
    return c.json(group === undefined ? listStmt.all() : groupListStmt.all(group));
  })
  .get('/titles', (c) => {
    c.header('Cache-Control', CACHE.catalog);
    const rows = titlesStmt.all() as {
      id: string;
      dz_no: number | null;
      title_s: string;
      title_t: string;
      title_alt: string;
      grp: string;
      vols: number;
      first_juan: number;
    }[];
    return c.json(
      rows.map((r) => ({
        id: r.id,
        dz_no: r.dz_no,
        title: r.title_s,
        title_t: r.title_t,
        alt: JSON.parse(r.title_alt) as string[],
        group: r.grp,
        volume_count: r.vols,
        first_juan: r.first_juan,
      }))
    );
  })
  .get('/:id', (c) => {
    const id = normId(c.req.param('id'));
    const r = ID_RE.test(id) ? (textStmt.get(id) as TextRow | undefined) : undefined;
    if (!r) return c.json({ error: '未找到该经' }, 404);
    const trad = wantsTrad(c);
    c.header('Cache-Control', CACHE.catalog);
    const vols = volsStmt.all(id) as { juan_no: number; title_s: string; title_t: string; chars: number }[];
    return c.json({
      ...textMeta(r, trad),
      volumes: vols.map((v) => ({ juan_no: v.juan_no, title: trad ? v.title_t : v.title_s, chars: v.chars })),
    });
  })
  .get('/:id/:juan{[0-9]+}', (c) => {
    const id = normId(c.req.param('id'));
    const r = ID_RE.test(id) ? (textStmt.get(id) as TextRow | undefined) : undefined;
    const v = r
      ? (volStmt.get(id, Number(c.req.param('juan'))) as
          | { juan_no: number; title_s: string; title_t: string; doc_s: string; doc_t: string }
          | undefined)
      : undefined;
    if (!r || !v) return c.json({ error: '未找到该卷' }, 404);
    const trad = wantsTrad(c);
    c.header('Cache-Control', CACHE.content);
    const vols = volsStmt.all(id) as { juan_no: number; title_s: string; title_t: string }[];
    return c.json({
      script: trad ? 't' : 's',
      text: textMeta(r, trad),
      juan_no: v.juan_no,
      title: trad ? v.title_t : v.title_s,
      doc: JSON.parse(trad ? v.doc_t : v.doc_s),
      // 繁体时附简体 AST：结构与繁体一一对应，前端用它定位检索词（检索词是简体）
      ...(trad ? { doc_s: JSON.parse(v.doc_s) } : {}),
      volumes: vols.map((x) => ({ juan_no: x.juan_no, title: trad ? x.title_t : x.title_s })),
      // 上一部 / 下一部（DZ 顺序），阅读页首卷、末卷的翻页处用
      ...siblingsOf(id, trad),
    });
  });
