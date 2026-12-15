import { Hono } from 'hono';
import { db } from '../db.js';
import { huiziPatterns } from '../huizi-occ.js';
import { makeZip } from '../zip.js';
import { parseOrigin, type HuiziAltFormRow, type HuiziOccSkip, type HuiziRow, type HuiziSource } from '../huizi.js';

const getStmt = db.prepare('SELECT * FROM huizi WHERE id = ?');
/** 全部分类（还没收字的也列出），按 huizi.json 的次序 */
const catStmt = db.prepare(
  'SELECT c.name AS category, c.note, COUNT(h.id) AS count FROM huizi_category c LEFT JOIN huizi h ON h.category = c.name GROUP BY c.name ORDER BY c.sort'
);
const textStmt = db.prepare('SELECT title_s FROM texts WHERE id = ?');
const volStmt = db.prepare('SELECT title_s FROM volumes WHERE text_id = ? AND juan_no = ?');
const byTitleStmt = db.prepare('SELECT id FROM texts WHERE title_s = ? ORDER BY id');
const occStmt = db.prepare(
  'SELECT o.text_id, t.title_s AS title, o.juan_no AS juan, o.n, o.snippet FROM huizi_occ o JOIN texts t ON t.id = o.text_id WHERE o.huizi_id = ? ORDER BY o.text_id, o.juan_no'
);

const occOfTextStmt = db.prepare('SELECT huizi_id, juan_no AS juan, n FROM huizi_occ WHERE text_id = ? ORDER BY juan_no');
const occByTextStmt = db.prepare('SELECT text_id, huizi_id, SUM(n) AS n FROM huizi_occ GROUP BY text_id, huizi_id');
const sourcesStmt = db.prepare('SELECT id, sources FROM huizi');
const textMetaStmt = db.prepare('SELECT id, title_s AS title, dz_no FROM texts WHERE id = ?');

/** 各讳出处（sources）里引到的道藏经、卷：[讳 id, 经, 卷] */
function citedVolumes(): [string, string, number][] {
  return (sourcesStmt.all() as { id: string; sources: string }[]).flatMap((r) =>
    (JSON.parse(r.sources) as HuiziSource[]).flatMap((s) => (s.type === 'daozang' ? [[r.id, s.text_id, s.juan] as [string, string, number]] : []))
  );
}

type InText = { juans: { juan: number; n: number; cited: boolean }[]; n: number };
/**
 * 一部经里的讳：本站经文中所见（huizi_occ，每卷几处）与出处引到的卷合在一起。
 * 出处引到、录文里却找不到该字的卷（如录文无雨头、原书隐去作 ▲）n 为 0、cited 为 true。
 */
function huiziInText(textId: string): Map<string, InText> {
  const out = new Map<string, InText>();
  const at = (id: string, juan: number) => {
    const e = out.get(id) ?? { juans: [], n: 0 };
    out.set(id, e);
    let j = e.juans.find((x) => x.juan === juan);
    if (!j) e.juans.push((j = { juan, n: 0, cited: false }));
    return { e, j };
  };
  for (const r of occOfTextStmt.all(textId) as { huizi_id: string; juan: number; n: number }[]) {
    const { e, j } = at(r.huizi_id, r.juan);
    j.n += r.n;
    e.n += r.n;
  }
  for (const [id, t, juan] of citedVolumes()) if (t === textId) at(id, juan).j.cited = true;
  for (const e of out.values()) e.juans.sort((a, b) => a.juan - b.juan);
  return out;
}

/** 有讳字的经（经文中所见或出处引到），供讳字页「按出处经」选：每部经几个讳、经文中共几处 */
function huiziTexts() {
  const per = new Map<string, { ids: Set<string>; n: number }>();
  const add = (t: string, id: string, n: number) => {
    const e = per.get(t) ?? { ids: new Set(), n: 0 };
    per.set(t, e);
    e.ids.add(id);
    e.n += n;
  };
  for (const r of occByTextStmt.all() as { text_id: string; huizi_id: string; n: number }[]) add(r.text_id, r.huizi_id, r.n);
  for (const [id, t] of citedVolumes()) add(t, id, 0);
  return [...per]
    .flatMap(([t, e]) => {
      const meta = textMetaStmt.get(t) as { id: string; title: string; dz_no: number | null } | undefined;
      return meta ? [{ text_id: meta.id, title: meta.title, dz_no: meta.dz_no, count: e.ids.size, n: e.n }] : [];
    })
    .sort((a, b) => b.count - a.count || a.text_id.localeCompare(b.text_id));
}

const sameCatStmt =db.prepare('SELECT id, name FROM huizi WHERE category = ? ORDER BY sort');
/** 同一类里的上一个、下一个（讳字信息页翻页）；到头为 null */
function neighbors(row: HuiziRow) {
  const list = sameCatStmt.all(row.category) as { id: string; name: string }[];
  const i = list.findIndex((h) => h.id === row.id);
  return { prev: list[i - 1] ?? null, next: list[i + 1] ?? null };
}

type OccRow = { text_id: string; title: string; juan: number; n: number; snippet: string };
/** 本站经文中所见：按经归并，每卷记次数与第一处的上下文 */
function occurrences(id: string) {
  const out: { text_id: string; title: string; juans: { juan: number; n: number; snippet: string }[] }[] = [];
  for (const r of occStmt.all(id) as OccRow[]) {
    const last = out[out.length - 1];
    const j = { juan: r.juan, n: r.n, snippet: r.snippet };
    if (last?.text_id === r.text_id) last.juans.push(j);
    else out.push({ text_id: r.text_id, title: r.title, juans: [j] });
  }
  return out;
}

/**
 * 出处原文里引到的经：本站有同名的经就链接（引到卷的链接到那一卷，没写卷或本站没有那一卷的链接到经目信息），
 * 没有的不链接，也不加任何标记。同名的经不止一部时，取有那一卷的、编号最小的。
 */
export function originLinks(origin: string): { text: string; href?: string }[] {
  return parseOrigin(origin).map(({ text, title, juan }) => {
    if (!title) return { text };
    const ids = (byTitleStmt.all(title) as { id: string }[]).map((r) => r.id);
    if (!ids.length) return { text };
    const withJuan = juan != null ? ids.find((id) => volStmt.get(id, juan)) : undefined;
    return { text, href: withJuan ? `/daozang/${withJuan.toLowerCase()}/${juan}` : `/daozang/${ids[0].toLowerCase()}/info` };
  });
}

/** 出处展开：道藏出处补上经名、卷名（本库没有的留空，前端不给链接） */
function present(row: HuiziRow) {
  const sources = (JSON.parse(row.sources) as HuiziSource[]).map((s) => {
    if (s.type !== 'daozang') return s;
    const text = textStmt.get(s.text_id) as { title_s: string } | undefined;
    const vol = text ? (volStmt.get(s.text_id, s.juan) as { title_s: string } | undefined) : undefined;
    return { ...s, text_title: text?.title_s ?? '', juan_title: vol?.title_s ?? '' };
  });
  // marks：阅读页里按这些写法标出讳字（讳字本身或组字式，含 alt_forms；常用字不标）
  return {
    ...row,
    sources,
    alt_forms: JSON.parse(row.alt_forms) as HuiziAltFormRow[],
    occ_skip: JSON.parse(row.occ_skip) as HuiziOccSkip[],
    origin_parts: row.origin ? originLinks(row.origin) : [],
    marks: huiziPatterns(row),
  };
}

export const huizi = new Hono()
  /** /api/huizi?category=三清&q=紫微&text=DZ0219（text：只列这部经里有的讳，每条附 in_text） */
  .get('/', (c) => {
    const category = c.req.query('category')?.trim();
    const q = c.req.query('q')?.trim().slice(0, 32);
    const textId = c.req.query('text')?.trim().toUpperCase().slice(0, 32);
    const where: string[] = [];
    const params: string[] = [];
    const inText = textId ? huiziInText(textId) : null;
    if (inText) {
      if (!inText.size) return c.json([]);
      where.push(`id IN (${[...inText.keys()].map(() => '?').join(',')})`);
      params.push(...inText.keys());
    }
    if (category) {
      where.push('category = ?');
      params.push(category);
    }
    let order = 'sort';
    if (q) {
      // ids：按结构或部件查（搜「鬼」找到 ⿺鬼鄧 等）
      where.push("(name LIKE ? ESCAPE '\\' OR deity LIKE ? ESCAPE '\\' OR char = ? OR ids LIKE ? ESCAPE '\\' OR alt_forms LIKE ? ESCAPE '\\' OR meaning LIKE ? ESCAPE '\\' OR usage LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\')");
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      params.push(like, like, q, like, like, like, like, like);
      // 讳名、神名、字、结构里有的排在前，只在释义、用途、说明里提到的排在后（搜「鬼」时四帅讳在紫微讳之前）
      order = "CASE WHEN name LIKE ? ESCAPE '\\' OR deity LIKE ? ESCAPE '\\' OR char = ? OR ids LIKE ? ESCAPE '\\' OR alt_forms LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, sort";
      params.push(like, like, q, like, like);
    }
    const sql = `SELECT * FROM huizi ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${order}`;
    const rows = (db.prepare(sql).all(...params) as HuiziRow[]).map(present);
    return c.json(inText ? rows.map((r) => ({ ...r, in_text: inText.get(r.id) })) : rows);
  })
  .get('/categories', (c) => c.json(catStmt.all()))
  .get('/texts', (c) => c.json(huiziTexts()))
  /** 全部字形打包下载：每个讳一个 SVG（按网页上的次序编号），另附说明（讳名、所属、码位、结构、字形来源） */
  .get('/svg.zip', (c) => {
    const rows = db.prepare('SELECT * FROM huizi ORDER BY sort').all() as HuiziRow[];
    const pad = String(rows.length).length;
    const u = new URL(c.req.url);
    const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim();
    const origin = proto === 'https' || proto === 'http' ? `${proto}://${u.host}` : u.origin;
    const CRLF = '\r\n'; // 说明.txt 用 Windows 换行，记事本也能正常显示
    /** 一个讳的各个字形：主字形，再加 alt_forms；有几种写法的，文件名后面加写法名 */
    type Form = { label: string; char: string; codepoint: string; ids: string; svg: string; glyph_source: string };
    const formsOf = (r: HuiziRow): Form[] => [
      { label: r.form, char: r.char, codepoint: r.codepoint, ids: r.ids, svg: r.svg, glyph_source: r.glyph_source },
      ...(JSON.parse(r.alt_forms) as HuiziAltFormRow[]),
    ];
    const fileName = (r: HuiziRow, i: number, f: Form, many: boolean) =>
      `${String(i + 1).padStart(pad, '0')}-${r.name}${many ? `-${f.label}` : ''}.svg`;
    const files: { name: string; data: string }[] = [];
    const notes: string[] = [];
    rows.forEach((r, i) => {
      const forms = formsOf(r);
      const many = forms.length > 1;
      notes.push(`${String(i + 1).padStart(pad, '0')}  ${r.name}（${r.category}）  ${r.deity}`);
      for (const f of forms) {
        const fn = fileName(r, i, f, many);
        files.push({ name: fn, data: f.svg });
        notes.push(
          ...[
            `  ${fn}${many ? `（${f.label}）` : ''}`,
            f.char ? `    字：${f.char}  ${f.codepoint}` : '    字：Unicode 未收',
            f.ids ? `    结构：${f.ids}` : '',
            `    字形：${f.glyph_source || 'Jigmo 字体（CC0），即 Unicode 码表字形'}`,
          ].filter(Boolean)
        );
      }
      notes.push(`  网址：${origin}/huizi/${r.id}`, '');
    });
    const readme = [
      '守藏室 · 讳字 字形',
      '',
      '每个字形一个 SVG（fill="currentColor"）；一个讳有几种写法的（如真武讳的玄讳、武讳），每种一个文件。',
      '字形来源见下：「Jigmo 字体」即 Unicode 码表字形，取自字雲 Jigmo（CC0 1.0）；「按结构组字」用 GlyphWiki 部件与 Kage 引擎生成。',
      '释义、用途、出处见网页上的讳字信息页。',
      '',
      ...notes,
    ].join(CRLF);
    const zip = makeZip([{ name: '说明.txt', data: readme }, ...files]);
    return c.body(zip, 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="huizi-svg.zip"; filename*=UTF-8''${encodeURIComponent('讳字-SVG.zip')}`,
    });
  })
  .get('/:id{[a-z0-9-]+}', (c) => {
    const row = getStmt.get(c.req.param('id')) as HuiziRow | undefined;
    return row ? c.json({ ...present(row), occurrences: occurrences(row.id), ...neighbors(row) }) : c.json({ error: '未找到该讳字' }, 404);
  });
