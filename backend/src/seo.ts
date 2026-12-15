/**
 * 搜索引擎可见性：生产模式下返回 index.html 之前，按网址把这一页的标题、描述、规范网址与正文
 * 直接写进 HTML（百度等搜索引擎基本不执行脚本，只看服务器给的 HTML）。
 *
 * - 写进 <div id="root"> 的是这一页的纯 HTML（阅读页是整卷正文），前端 createRoot 挂载时整块替换掉；
 *   挂载前前端先存下这段，数据到之前占位处显示它而不是占位条（frontend/src/lib/ssr.ts）；
 * - 不存在的经、卷、讳字返回 404（前端照样显示「页面不存在」），检索结果页与单卷无简介的经目信息页不让收录；
 * - /audio 写出道韵曲目表，/daoli 写出神仙圣诞与斋日规则，/daoshi 写出各期大事，/about 写出「关于本站」全文
 *   （读 dist/data/ 下的 bili-audio.json、shengdan.json、daoli-rules.json、daoshi.json、about.json、groups.json、contact.json，
 *   开发时读 frontend/src/data）；
 * - 经目信息页另列引到这部经的神仙圣诞、道史大事、道韵曲目（related，/api/related/:id 也用它）；
 * - /sitemap.xml 列出首页、各栏目、多卷或有简介的经目信息页、每一卷（带 lastmod，取这部经的导入日期）、每个讳字；/robots.txt 指向它。
 *
 * 网站地址取 SITE_URL（默认 https://dao.litcheng.com）；SITE_NOINDEX=1（预发布环境）时整站禁止收录。
 */
import type Database from 'better-sqlite3';
import fs from 'node:fs';
import type { Block, Doc, Inline } from './markup.js';
import { pickAliases, parseAlts } from './alias.js';

export const SITE_NAME = '守藏室';
export const SITE_URL = (process.env.SITE_URL ?? 'https://dao.litcheng.com').replace(/\/+$/, '');
export const NOINDEX = process.env.SITE_NOINDEX === '1';
/** 首页标题：「守藏室 · 道藏与道教文化数字典藏」（前端 useTitle 不传标题时同此） */
export const HOME_TITLE = `${SITE_NAME} · 道藏与道教文化数字典藏`;
const DEFAULT_DESC = '守藏室：道藏与道教文化数字典藏。三洞四辅经文全文检索、讳字、道历、道史、道韵。';
/** 分享卡片（frontend/og/og-image.html 生成，放在 public/ 下） */
const OG_IMAGE = { path: '/og-image.png', width: 1200, height: 630, alt: '守藏室 · 道藏与道教文化数字典藏' };

export interface Page {
  status: 200 | 404;
  /** 不含站名；空串只显示站名 */
  title: string;
  description: string;
  /** 站内路径，如 /daozang/dz0001/1；不设则不写 canonical */
  path?: string;
  /** 检索结果等不该收录的页 */
  noindex?: boolean;
  /** 首页的 WebSite 结构化数据里写的站长邮箱 */
  contact?: string;
  /** 面包屑（不含首页），写成 BreadcrumbList 结构化数据；最后一项是本页 */
  crumbs?: Crumb[];
  /** 写进 #root 的 HTML（已转义） */
  body: string;
}

export interface Crumb {
  name: string;
  path: string;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ESC[ch]);

/** 描述截到 n 字（按码位算，不截断扩展区汉字） */
function clip(s: string, n: number) {
  const cs = [...s.replace(/\s+/g, ' ').trim()];
  return cs.length > n ? cs.slice(0, n).join('') + '…' : cs.join('');
}

const cnNum = (n: number) => {
  const D = '〇一二三四五六七八九';
  if (n < 10) return D[n];
  if (n < 20) return '十' + (n % 10 ? D[n % 10] : '');
  if (n < 100) return D[Math.floor(n / 10)] + '十' + (n % 10 ? D[n % 10] : '');
  return String(n);
};

/* ---------- 正文 AST → HTML ---------- */

function inline(ns: Inline[]): string {
  let out = '';
  for (const n of ns) {
    if (typeof n === 'string') out += esc(n);
    else if (n.k === '注' || n.k === '疏' || n.k === '校') out += `<small>${inline(n.c)}</small>`;
    else if (n.k === '圈' || n.k === '框') out += inline(n.c);
    else if (n.k === '缺') out += '□';
    else if (n.k === 'ids' || n.k === '字') out += esc(n.v);
    // 页码不进正文
  }
  return out;
}

/** 纯文本（描述用）：只取正文，注文、页码、缺字都略去 */
function plain(ns: Inline[]): string {
  return ns.map((n) => (typeof n === 'string' ? n : n.k === '圈' || n.k === '框' ? plain(n.c) : n.k === 'ids' || n.k === '字' ? n.v : '')).join('');
}

function block(b: Block): string {
  switch (b.k) {
    case '题':
      return b.l === 1 ? `<h2>${inline(b.c)}</h2>` : `<h3>${inline(b.c)}</h3>`;
    case '注段':
      return `<p><small>${inline(b.c)}</small></p>`;
    case '图':
      return b.cap.length ? `<p>${inline(b.cap)}</p>` : '';
    default:
      return `<p>${inline(b.c)}</p>`;
  }
}

export function docHtml(doc: Doc) {
  return doc.map(block).join('\n');
}

export function docText(doc: Doc, n = 120) {
  let s = '';
  for (const b of doc) {
    if (b.k === '题' || b.k === '图') continue;
    s += plain(b.c);
    if ([...s].length > n) break;
  }
  return clip(s, n);
}

/* ---------- 各页 ---------- */

interface TextRow {
  id: string;
  title_s: string;
  title_alt: string;
  collection: string;
  bu: string | null;
  lei: string | null;
  authors: string;
  dynasty: string | null;
  summary: string;
  source: string;
}
interface Author {
  name: string;
  role?: string;
  dynasty?: string;
}

const lower = (id: string) => id.toLowerCase();
const textPath = (id: string) => `/daozang/${lower(id)}`;
const link = (href: string, text: string) => `<a href="${esc(href)}">${esc(text)}</a>`;

function authorLine(r: TextRow) {
  let as: Author[] = [];
  try {
    as = JSON.parse(r.authors);
  } catch {
    /* 坏数据就不写 */
  }
  return as.map((a) => `${a.dynasty ? `[${a.dynasty}] ` : ''}${a.name}${a.role ? ` ${a.role}` : ''}`).join('，');
}

const shelf = (r: TextRow) => [r.collection, r.bu, r.lei].filter(Boolean).join(' · ');

const nav = (...items: string[]) => `<nav>${[link('/', SITE_NAME), ...items].join(' › ')}</nav>`;

function wrap(inner: string) {
  return `<div class="mx-auto max-w-3xl px-4 py-6 leading-loose">${inner}</div>`;
}

const DAOZANG_CRUMB: Crumb = { name: '道藏', path: '/daozang' };

/** 404 页：说明可能的原因，给回常用栏目的链接与站长邮箱（搜索引擎与不跑脚本的读者看到的就是这一段） */
const notFound = (email = ''): Page => ({
  status: 404,
  title: '页面不存在',
  description: DEFAULT_DESC,
  noindex: true,
  body: wrap(
    [
      '<h1>页面不存在</h1>',
      '<p>网址可能有误，或者这一页已经移走。可以从下面回到常用的地方：</p>',
      `<p>${[link('/', '首页'), link('/daozang', '道藏'), link('/huizi', '讳字'), link('/daoli', '道历'), link('/daoshi', '道史'), link('/audio', '道韵'), link('/about', '关于本站')].join(' · ')}</p>`,
      email && `<p>若是从本站某处点进来的，烦请来信告知：${link(`mailto:${email}`, email)}</p>`,
    ]
      .filter(Boolean)
      .join('\n')
  ),
});

/** 多卷经或已有简介的经才让 /info 进入索引；单卷无简介的 /info 内容过薄，标 noindex 并从 sitemap 移除 */
export const shouldIndexInfo = (summary: string, volCount: number) => volCount > 1 || summary.trim().length > 0;

/**
 * 为库中重名的经生成消歧后缀（撰者 → 朝代 → 编号），避免不同经的标题与描述撞车被搜索引擎判为重复。
 * 同名组内若撰者或朝代仍相同，再附编号兜底，保证同组内唯一。
 */
export function buildTitleDisambiguators(db: Database.Database): Map<string, string> {
  const rows = db
    .prepare(
      `SELECT id, title_s, dynasty, authors FROM texts
       WHERE title_s IN (SELECT title_s FROM texts GROUP BY title_s HAVING COUNT(*) > 1)
       ORDER BY title_s, id`
    )
    .all() as { id: string; title_s: string; dynasty: string | null; authors: string }[];
  const groups = new Map<string, typeof rows>();
  for (const r of rows) groups.set(r.title_s, [...(groups.get(r.title_s) ?? []), r]);
  const out = new Map<string, string>();
  for (const rs of groups.values()) {
    const tags = rs.map((r) => {
      let as: Author[] = [];
      try {
        as = JSON.parse(r.authors);
      } catch {
        /* 坏数据忽略 */
      }
      const byAuthor = as.map((a) => `${a.name}${a.role ?? ''}`).join('、');
      if (byAuthor) return byAuthor;
      if (r.dynasty && r.dynasty !== '不详') return r.dynasty;
      return r.id;
    });
    const freq = new Map<string, number>();
    for (const t of tags) freq.set(t, (freq.get(t) ?? 0) + 1);
    rs.forEach((r, i) => {
      const t = tags[i];
      out.set(r.id, (freq.get(t) ?? 0) > 1 && t !== r.id ? `${t} · ${r.id}` : t);
    });
  }
  return out;
}

interface AudioItem {
  id: string;
  title: string;
  category: string;
  uploader: string;
  place?: string;
  yun?: string;
  intro: string;
  sourceText?: { title: string; juan?: string; to: string };
}
interface AudioData {
  categories: string[];
  items: AudioItem[];
}

/** 神仙圣诞（shengdan.json 的 items）：农历月日或节气；sources 为 [本站编号, 卷, 经名, 引文] */
interface ShengdanItem {
  id: string;
  month?: number;
  day?: number;
  term?: string;
  name: string;
  deity: string;
  huizi?: string;
  texts?: string[][];
  checked: boolean;
  basis?: string;
  note?: string;
  sources?: (string | number)[][];
  refs?: string;
}
/** 斋日规则（daoli-rules.json）：srcs 为 [本站编号, 卷, 经名, 引文] */
interface DaoliRule {
  kind: string;
  title: string;
  desc: string;
  srcs: (string | number)[][];
}
/** 道史（daoshi.json） */
interface DaoshiEvent {
  id: string;
  year: string;
  reign?: string;
  title: string;
  academic: string;
  tradition?: string;
  doubt?: string;
  texts?: string[][];
  sources?: string[];
  verified?: (string | number)[][];
  about?: string;
}
interface DaoshiPeriod {
  id: string;
  name: string;
  span: string;
  status: 'draft' | 'todo';
  lead?: string;
  events: DaoshiEvent[];
}

/** 引到某部经的圣诞、道史、道韵（见 createPages 的 related） */
export interface Related {
  shengdan: { id: string; name: string; term?: string; month?: number; day?: number }[];
  daoshi: { id: string; period: string; periodName: string; year: string; title: string }[];
  audio: { id: string; title: string }[];
}

/** 「关于本站」（about.json）：一节的正文是一串 block，写法见该文件的「说明」 */
type AboutBlock =
  | { p: string }
  | { h: string }
  | { ul: string[]; cols?: number }
  | { note: string }
  | { cite: string }
  | { fold: string; blocks: AboutBlock[] }
  | { widget: string };
interface AboutData {
  intro: { name: string; origin: string; lead: string };
  groups: { title: string; sections: { id: string; title: string; blocks: AboutBlock[] }[] }[];
  faq: { q: string; a: string; to: string }[];
  changelog: [string, string[]][];
}

/**
 * about.json 的行内写法转 HTML：[文字](网址) 链接，**文字** 加粗，_文字_ 斜体，{email} 换成站长邮箱
 * （与 frontend/src/pages/About.tsx 的 Inline 一致）。站外链接加 rel="noopener"。
 */
export function aboutInline(text: string, email = ''): string {
  const s = text.replaceAll('{email}', email);
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|_(.+?)_/g;
  let out = '';
  let last = 0;
  for (const m of s.matchAll(re)) {
    out += esc(s.slice(last, m.index));
    if (m[1] !== undefined) {
      const ext = /^https?:/.test(m[2]);
      out += `<a href="${esc(m[2])}"${ext ? ' rel="noopener"' : ''}>${esc(m[1])}</a>`;
    } else if (m[3] !== undefined) out += `<strong>${esc(m[3])}</strong>`;
    else out += `<i>${esc(m[4])}</i>`;
    last = m.index! + m[0].length;
  }
  return out + esc(s.slice(last));
}

/** 农历月日：正月初九、十二月廿二 */
const LUNAR_MONTH = ['', '正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
function lunarDay(d: number) {
  if (d <= 10) return '初' + (d === 10 ? '十' : cnNum(d));
  if (d < 20) return '十' + cnNum(d - 10);
  if (d === 20) return '二十';
  if (d < 30) return '廿' + cnNum(d - 20);
  return '三十';
}
/** 节气在农历里大致的月份（只用来给圣诞表排序） */
const TERM_MONTH: Record<string, number> = { 夏至: 5.5, 冬至: 11.5 };

/** 引文与出处链接：「……」《经名》卷一 */
const quoteLink = ([tid, juan, title, quote]: (string | number)[]) =>
  `${quote ? `「${esc(String(quote))}」` : ''}${link(`${textPath(String(tid))}/${Number(juan)}`, `《${title}》卷${cnNum(Number(juan))}`)}`;

/**
 * dataDirs：直出正文用的数据（bili-audio.json 等）可能在的目录，按顺序找；
 * 读到一次就留着（数据随构建发布，换数据会重启进程），读不到的页只输出一句介绍。
 */
export function createPages(db: Database.Database, dataDirs: string[] = []) {
  const loaded = new Map<string, unknown>();
  function loadData<T>(name: string): T | null {
    if (loaded.has(name)) return loaded.get(name) as T;
    for (const dir of dataDirs) {
      const f = `${dir.replace(/[\\/]+$/, '')}/${name}`;
      try {
        if (!fs.existsSync(f)) continue;
        const v = JSON.parse(fs.readFileSync(f, 'utf8')) as T;
        loaded.set(name, v);
        return v;
      } catch {
        /* 坏文件：试下一个 */
      }
    }
    return null;
  }

  /** 站长邮箱（contact.json）：404 页、关于本站、首页结构化数据、security.txt 共用 */
  const contactEmail = () => loadData<{ email: string }>('contact.json')?.email ?? '';

  /** 栏目的搜索描述：「道韵：」+ sections.json 里的简介（与首页入口共用）+ 只给搜索引擎的补充；读不到时只写栏目名 */
  const sectionDesc = (key: string, title: string) => {
    const x = loadData<{ sections: Record<string, { desc: string; more?: string }> }>('sections.json')?.sections[key];
    return x ? `${title}：${x.desc}${x.more ?? ''}` : title;
  };

  const disambig = buildTitleDisambiguators(db);
  const bookName = (r: { id: string; title_s: string }) => {
    const tag = disambig.get(r.id);
    return tag ? `《${r.title_s}》（${tag}）` : `《${r.title_s}》`;
  };
  const textStmt = db.prepare('SELECT * FROM texts WHERE id = ?');
  const volsStmt = db.prepare('SELECT juan_no, title_s, chars FROM volumes WHERE text_id = ? ORDER BY juan_no');
  const volStmt = db.prepare('SELECT juan_no, title_s, doc_s FROM volumes WHERE text_id = ? AND juan_no = ?');
  const listStmt = db.prepare(`
    SELECT t.id, t.title_s, t.summary, t.imported_at, COALESCE(t.bu, t.collection) AS grp,
           MIN(v.juan_no) AS first, COUNT(v.juan_no) AS vols
    FROM texts t JOIN volumes v ON v.text_id = t.id
    GROUP BY t.id ORDER BY t.dz_no NULLS LAST, t.id`);
  const huiziStmt = db.prepare('SELECT id, name, deity, category, char, ids, meaning, usage, sources, form, svg, alt_forms FROM huizi WHERE id = ?');
  const huiziSvgStmt = db.prepare('SELECT svg, alt_forms FROM huizi WHERE id = ?');
  const titleStmt = db.prepare('SELECT id, title_s FROM texts WHERE id = ?');
  const huiziListStmt = db.prepare('SELECT id, name, deity, category, svg, alt_forms FROM huizi ORDER BY sort');
  interface HuiziListRow {
    id: string;
    name: string;
    deity: string;
    category: string;
    svg: string;
    alt_forms: string;
  }

  /**
   * 讳字字形图：主字形 /huizi/{id}.svg，另几种写法 /huizi/{id}.2.svg、.3.svg……（讳字页直出与 sitemap 的图片都指这里，
   * 不放在 /api 下：接口响应带 X-Robots-Tag: noindex，图片就进不了图片搜索）
   */
  const huiziSvgPaths = (id: string, svg: string, altForms: string) => {
    let alts: { svg: string; label: string }[] = [];
    try {
      alts = JSON.parse(altForms);
    } catch {
      /* 坏数据就只给主字形 */
    }
    return [
      ...(svg ? [{ path: `/huizi/${id}.svg`, label: '' }] : []),
      ...alts.map((a, i) => (a.svg ? { path: `/huizi/${id}.${i + 2}.svg`, label: a.label } : null)).filter((x) => x !== null),
    ];
  };

  /** 按网址里的编号与第几种写法取字形 SVG（n 为 1 是主字形）；没有就回 null */
  function huiziSvg(id: string, n = 1): string | null {
    const r = huiziSvgStmt.get(id) as { svg: string; alt_forms: string } | undefined;
    if (!r) return null;
    if (n === 1) return r.svg || null;
    try {
      return (JSON.parse(r.alt_forms) as { svg: string }[])[n - 2]?.svg || null;
    } catch {
      return null;
    }
  }

  type Vol = { juan_no: number; title_s: string; chars: number };
  type ListRow = { id: string; title_s: string; summary: string; imported_at?: string; grp: string; first: number; vols: number };
  const volTitle = (v: { juan_no: number; title_s: string }) => v.title_s || `卷${cnNum(v.juan_no)}`;

  /**
   * 引到某部经的圣诞、道史大事与道韵曲目（经目信息页「相关」一栏与 /api/related/:id 共用）。
   * 圣诞取 texts 与 sources，道史取 texts 与 verified，道韵取 sourceText；数据随构建发布，只算一次。
   */
  let relatedIdx: Map<string, Related> | null = null;
  function related(tid: string): Related {
    if (!relatedIdx) {
      const idx = new Map<string, Related>();
      const at = (id: string) => {
        const k = id.toUpperCase();
        let r = idx.get(k);
        if (!r) idx.set(k, (r = { shengdan: [], daoshi: [], audio: [] }));
        return r;
      };
      for (const x of loadData<{ items: ShengdanItem[] }>('shengdan.json')?.items ?? []) {
        const ids = new Set([...(x.texts ?? []).map(([id]) => id), ...(x.sources ?? []).map(([id]) => String(id))].map((i) => i.toUpperCase()));
        for (const id of ids)
          at(id).shengdan.push({ id: x.id, name: x.name, ...(x.term ? { term: x.term } : { month: x.month, day: x.day }) });
      }
      for (const p of loadData<{ periods: DaoshiPeriod[] }>('daoshi.json')?.periods ?? []) {
        if (p.status === 'todo') continue;
        for (const e of p.events) {
          const ids = new Set([...(e.texts ?? []).map(([id]) => id), ...(e.verified ?? []).map(([id]) => String(id))].map((i) => i.toUpperCase()));
          for (const id of ids) at(id).daoshi.push({ id: e.id, period: p.id, periodName: p.name, year: e.year, title: e.title });
        }
      }
      for (const a of loadData<AudioData>('bili-audio.json')?.items ?? []) {
        const id = a.sourceText?.to.match(/^\/daozang\/([^/]+)/)?.[1];
        if (id) at(id).audio.push({ id: a.id, title: a.title });
      }
      relatedIdx = idx;
    }
    return relatedIdx.get(tid.toUpperCase()) ?? { shengdan: [], daoshi: [], audio: [] };
  }
  const feastWhen = (x: { term?: string; month?: number; day?: number }) =>
    x.term ? x.term : `${LUNAR_MONTH[x.month!]}${lunarDay(x.day!)}`;

  function volumePage(r: TextRow, juan: number): Page {
    const v = volStmt.get(r.id, juan) as { juan_no: number; title_s: string; doc_s: string } | undefined;
    if (!v) return notFound(contactEmail());
    const vols = volsStmt.all(r.id) as Vol[];
    const i = vols.findIndex((x) => x.juan_no === juan);
    const doc = JSON.parse(v.doc_s) as Doc;
    const title = bookName(r);
    const name = `${title}${volTitle(v)}`;
    const meta = [shelf(r), r.dynasty, authorLine(r)].filter(Boolean).join(' · ');
    const step = (x: Vol | undefined, label: string) => (x ? link(`${textPath(r.id)}/${x.juan_no}`, `${label}：${volTitle(x)}`) : '');
    const body = wrap(
      [
        nav(link('/daozang', '道藏'), link(`${textPath(r.id)}/info`, title)),
        `<h1>${esc(name)}</h1>`,
        meta && `<p>${esc(meta)}</p>`,
        `<article>${docHtml(doc)}</article>`,
        `<p>${[step(vols[i - 1], '上一卷'), step(vols[i + 1], '下一卷'), link(`${textPath(r.id)}/info`, '经目信息')].filter(Boolean).join(' · ')}</p>`,
      ]
        .filter(Boolean)
        .join('\n')
    );
    const lead = docText(doc, 100);
    // 首卷描述带上常用异名，读者按俗称搜也能在结果里认出这部经
    const aka = i === 0 ? pickAliases(r.title_s, parseAlts(r.title_alt)) : [];
    return {
      status: 200,
      title: `${name} · 道藏`,
      description: clip(`${name}${r.dynasty ? `（${r.dynasty}）` : ''}${aka.length ? `，又名${aka.map((a) => `《${a}》`).join('')}` : ''}${lead ? `：${lead}` : ''}`, 150),
      path: `${textPath(r.id)}/${juan}`,
      // 经目信息页不收录时（单卷无简介）不列这一级，免得面包屑指向不收录的网址
      crumbs: [
        DAOZANG_CRUMB,
        ...(shouldIndexInfo(r.summary, vols.length) ? [{ name: title, path: `${textPath(r.id)}/info` }] : []),
        { name: shouldIndexInfo(r.summary, vols.length) ? volTitle(v) : name, path: `${textPath(r.id)}/${juan}` },
      ],
      body,
    };
  }

  function relatedHtml(tid: string): string[] {
    const rel = related(tid);
    const out: string[] = [];
    if (rel.shengdan.length)
      out.push('<h2>神仙圣诞</h2>', `<ul>${rel.shengdan.map((x) => `<li>${link('/daoli', `${feastWhen(x)} · ${x.name}`)}</li>`).join('')}</ul>`);
    if (rel.daoshi.length)
      out.push(
        '<h2>道史</h2>',
        `<ul>${rel.daoshi.map((x) => `<li>${link(`/daoshi?p=${x.period}&open=${x.id}`, `${x.periodName} · ${x.year} · ${x.title}`)}</li>`).join('')}</ul>`
      );
    if (rel.audio.length)
      out.push('<h2>道韵</h2>', `<ul>${rel.audio.map((x) => `<li>${link(`/audio?id=${x.id}`, x.title)}</li>`).join('')}</ul>`);
    return out;
  }

  function infoPage(r: TextRow): Page {
    const vols = volsStmt.all(r.id) as Vol[];
    let alt: string[] = [];
    let source: { base_edition?: string } = {};
    try {
      alt = JSON.parse(r.title_alt);
      source = JSON.parse(r.source);
    } catch {
      /* 坏数据就不写 */
    }
    const title = bookName(r);
    const indexable = shouldIndexInfo(r.summary, vols.length);
    const chars = vols.reduce((s, v) => s + v.chars, 0);
    const facts = [
      ['编号', r.id],
      ['异名', alt.join('；')],
      ['所属', shelf(r)],
      ['时代', r.dynasty ?? ''],
      ['撰者', authorLine(r)],
      ['底本', source.base_edition ?? ''],
      ['卷数', `${vols.length} 卷，${chars.toLocaleString('zh-CN')} 字`],
    ].filter(([, v]) => v);
    const body = wrap(
      [
        nav(link('/daozang', '道藏')),
        `<h1>${esc(title)}</h1>`,
        r.summary && `<p>${esc(r.summary)}</p>`,
        `<dl>${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`,
        `<h2>卷目</h2>`,
        `<ol>${vols.map((v) => `<li>${link(`${textPath(r.id)}/${v.juan_no}`, volTitle(v))}</li>`).join('')}</ol>`,
        ...relatedHtml(r.id),
      ]
        .filter(Boolean)
        .join('\n')
    );
    // 标题与描述带上常用异名（只取简体、不与经名重复的），如「《太上老君说常清静妙经》（又名《清静经》）」
    const aka = pickAliases(r.title_s, alt);
    const akaLead = aka.length ? `${title}，又名${aka.map((a) => `《${a}》`).join('')}。` : '';
    const desc =
      akaLead +
      (r.summary ||
        `${akaLead ? '' : `${title}，`}${[r.dynasty, authorLine(r)].filter(Boolean).join('，') || '撰者不详'}；${shelf(r)}；${vols.length} 卷，${chars.toLocaleString('zh-CN')} 字。`);
    return {
      status: 200,
      title: `${title}${aka.length ? `（又名《${aka[0]}》）` : ''}经目信息 · 道藏`,
      description: clip(desc, 150),
      path: indexable ? `${textPath(r.id)}/info` : undefined,
      noindex: !indexable,
      crumbs: indexable ? [DAOZANG_CRUMB, { name: title, path: `${textPath(r.id)}/info` }] : undefined,
      body,
    };
  }

  function catalogPage(): Page {
    const rows = listStmt.all() as ListRow[];
    const groups = new Map<string, ListRow[]>();
    for (const r of rows) groups.set(r.grp, [...(groups.get(r.grp) ?? []), r]);
    const body = wrap(
      [
        nav(),
        '<h1>道藏</h1>',
        `<p>收经 ${rows.length.toLocaleString('zh-CN')} 部，可按经名浏览、全文检索。</p>`,
        ...[...groups].map(
          ([g, rs]) =>
            `<h2>${esc(g)}</h2>\n<ul>${rs
              .map((r) => `<li>${link(shouldIndexInfo(r.summary, r.vols) ? `${textPath(r.id)}/info` : `${textPath(r.id)}/${r.first}`, bookName(r))}</li>`)
              .join('')}</ul>`
        ),
      ].join('\n')
    );
    return {
      status: 200,
      title: '道藏',
      description: `正统道藏、万历续道藏、藏外道书等道教经典 ${rows.length.toLocaleString('zh-CN')} 部的全文，按三洞四辅分类浏览，支持全文检索、繁简转换与竖排阅读。`,
      path: '/daozang',
      body,
    };
  }

  function huiziPage(id: string): Page {
    const h = huiziStmt.get(id) as
      | { id: string; name: string; deity: string; category: string; char: string; ids: string; meaning: string; usage: string; sources: string; form: string; svg: string; alt_forms: string }
      | undefined;
    if (!h) return notFound(contactEmail());
    let sources: { type: string; text_id?: string; juan?: number; quote?: string; note?: string; title?: string; detail?: string }[] = [];
    try {
      sources = JSON.parse(h.sources);
    } catch {
      /* 坏数据就不写 */
    }
    // 经文出处链到原卷；别的书只写书名与说明
    const source = (s: (typeof sources)[number]) => {
      if (s.type === 'daozang' && s.text_id && s.juan) {
        const t = titleStmt.get(s.text_id) as { id: string; title_s: string } | undefined;
        const where = link(`${textPath(s.text_id)}/${s.juan}`, `${t ? bookName(t) : s.text_id}卷${cnNum(s.juan)}`);
        return `<li>${s.quote ? `「${esc(s.quote)}」` : ''}${where}${s.note ? `：${esc(s.note)}` : ''}</li>`;
      }
      return s.title ? `<li>${esc(s.title)}${s.detail ? `：${esc(s.detail)}` : ''}</li>` : '';
    };
    const glyph = h.char || h.ids;
    const body = wrap(
      [
        nav(link('/huizi', '讳字')),
        `<h1>${esc(h.name)}${glyph ? `（${esc(glyph)}）` : ''}</h1>`,
        `<p>${esc([h.category, h.deity].join(' · '))}</p>`,
        `<h2>字形</h2><p>${esc([h.char && `字：${h.char}`, h.ids && `结构：${h.ids}`].filter(Boolean).join('；') || '字形见图')}</p>`,
        // 字形图：Unicode 未收、只能组字的讳，搜索引擎只有从图上才看得到字形（「某某讳怎么写」也常在图片搜索里找）
        ...huiziSvgPaths(h.id, h.svg, h.alt_forms).map(
          (g) =>
            `<p><img src="${esc(g.path)}" alt="${esc(`${h.name}${glyph ? `「${glyph}」` : ''}${g.label ? `（${g.label}）` : ''}的字形`)}" width="128" height="128" /></p>`
        ),
        h.meaning && `<h2>释义</h2><p>${esc(h.meaning)}</p>`,
        h.usage && `<h2>用途</h2><p>${esc(h.usage)}</p>`,
        sources.length > 0 && `<h2>出处</h2><ul>${sources.map(source).join('')}</ul>`,
      ]
        .filter(Boolean)
        .join('\n')
    );
    return {
      status: 200,
      // 标题、描述点明这一页有字形、释义与出处（读者常搜「某某讳怎么写、什么意思、出自哪里」）
      title: `${h.name}：字形、释义与出处 · 讳字`,
      description: clip(`${h.name}${glyph ? `「${glyph}」` : ''}，${h.deity}之讳，附字形、释义与经文出处。${h.meaning}`, 150),
      path: `/huizi/${h.id}`,
      crumbs: [{ name: '讳字', path: '/huizi' }, { name: h.name, path: `/huizi/${h.id}` }],
      body,
    };
  }

  function huiziListPage(): Page {
    const rows = huiziListStmt.all() as HuiziListRow[];
    const groups = new Map<string, typeof rows>();
    for (const r of rows) groups.set(r.category, [...(groups.get(r.category) ?? []), r]);
    const body = wrap(
      [
        nav(),
        '<h1>讳字</h1>',
        ...[...groups].map(([g, rs]) => `<h2>${esc(g)}</h2>\n<ul>${rs.map((r) => `<li>${link(`/huizi/${r.id}`, `${r.name}（${r.deity}）`)}</li>`).join('')}</ul>`),
      ].join('\n')
    );
    return { status: 200, title: '讳字', description: sectionDesc('huizi', '讳字'), path: '/huizi', body };
  }

  const simple = (path: string, title: string, description: string, h1 = title): Page => ({
    status: 200,
    title,
    description,
    path,
    body: wrap(`${nav()}\n<h1>${esc(h1)}</h1>\n<p>${esc(description)}</p>`),
  });

  function audioPage(): Page {
    const desc = sectionDesc('audio', '道韵');
    const data = loadData<AudioData>('bili-audio.json');
    if (!data) return simple('/audio', '道韵', desc);
    const item = (x: AudioItem) =>
      // 曲目名不做链接：/audio?id= 各曲都 canonical 回 /audio，链出去只会让搜索引擎多抓一遍
      `<li>${esc(x.title)}（${esc([x.place, x.yun, x.uploader].filter(Boolean).join(' · '))}）${esc(x.intro)}${
        x.sourceText ? ` 原经：${link(x.sourceText.to.toLowerCase(), `《${x.sourceText.title}》${x.sourceText.juan ?? ''}`)}` : ''
      }</li>`;
    const body = wrap(
      [
        nav(),
        '<h1>道韵</h1>',
        `<p>${esc(desc)}</p>`,
        ...data.categories.map((cat) => {
          const xs = data.items.filter((x) => x.category === cat);
          return xs.length ? `<h2>${esc(cat)}</h2>\n<ul>${xs.map(item).join('')}</ul>` : '';
        }),
      ].join('\n')
    );
    return { status: 200, title: '道韵', description: desc, path: '/audio', body };
  }

  function daoliPage(): Page {
    const desc = sectionDesc('daoli', '道历');
    const sd = loadData<{ items: ShengdanItem[] }>('shengdan.json');
    const rules = loadData<{ rules: DaoliRule[] }>('daoli-rules.json');
    if (!sd && !rules) return simple('/daoli', '道历', desc);
    const when = (x: ShengdanItem) => (x.term ? x.term : `${LUNAR_MONTH[x.month!]}${lunarDay(x.day!)}`);
    const order = (x: ShengdanItem) => (x.term ? (TERM_MONTH[x.term] ?? 13) * 100 : x.month! * 100 + x.day!);
    const feast = (x: ShengdanItem) =>
      [
        `<h3>${esc(when(x))} · ${esc(x.name)}${x.checked ? '' : '（待核）'}</h3>`,
        `<p>${esc(x.deity)}${x.basis || x.note ? `。${esc((x.basis || x.note)!)}` : ''}</p>`,
        ...(x.sources ?? []).map((s) => `<p>${quoteLink(s)}</p>`),
        x.refs && `<p>另据：${esc(x.refs)}</p>`,
        (x.huizi || x.texts?.length) &&
          `<p>${[x.huizi && link(`/huizi/${x.huizi}`, '讳字'), ...(x.texts ?? []).map(([tid, title]) => link(`${textPath(tid)}/info`, `《${title}》`))]
            .filter(Boolean)
            .join(' · ')}</p>`,
      ]
        .filter(Boolean)
        .join('\n');
    const rule = (r: DaoliRule) => [`<h3>${esc(r.title)}</h3>`, `<p>${esc(r.desc)}</p>`, ...r.srcs.map((s) => `<p>${quoteLink(s)}</p>`)].join('\n');
    const body = wrap(
      [
        nav(),
        '<h1>道历</h1>',
        `<p>${esc(desc)}</p>`,
        sd && '<h2>神仙圣诞</h2>',
        ...(sd ? [...sd.items].sort((a, b) => order(a) - order(b)).map(feast) : []),
        rules && '<h2>斋日与节日</h2>',
        ...(rules?.rules ?? []).map(rule),
        `<p>神仙圣诞的核定、出处与闰月的算法，农历与节气的依据、道历纪年的算法见${link('/about#daoli', '关于本站')}。</p>`,
      ]
        .filter(Boolean)
        .join('\n')
    );
    return { status: 200, title: '道历', description: desc, path: '/daoli', body };
  }

  function daoshiPage(): Page {
    const desc = sectionDesc('daoshi', '道史');
    const data = loadData<{ periods: DaoshiPeriod[] }>('daoshi.json');
    if (!data) return simple('/daoshi', '道史', desc);
    const periods = data.periods.filter((p) => p.status !== 'todo');
    const event = (e: DaoshiEvent) => {
      const titleOf = (tid: string) => e.texts?.find(([id]) => id === tid)?.[1] ?? tid;
      return [
        `<h3>${esc([e.year, e.reign].filter(Boolean).join(' · '))}　${esc(e.title)}</h3>`,
        `<p>史：${esc(e.academic)}</p>`,
        e.doubt && `<p>一说：${esc(e.doubt)}</p>`,
        e.tradition && `<p>传：${esc(e.tradition)}</p>`,
        ...(e.verified ?? []).map(([tid, juan, quote]) => `<p>${quoteLink([tid, juan, titleOf(String(tid)), quote])}</p>`),
        (e.texts?.length || e.about) &&
          `<p>${[...(e.texts ?? []).map(([tid, title]) => link(`${textPath(tid)}/info`, `《${title}》`)), e.about && link(`/about#${e.about}`, '关于本站')]
            .filter(Boolean)
            .join(' · ')}</p>`,
        e.sources?.length && `<p>据：${esc(e.sources.join('、'))}</p>`,
      ]
        .filter(Boolean)
        .join('\n');
    };
    const body = wrap(
      [
        nav(),
        '<h1>道史</h1>',
        `<p>${esc(desc)}</p>`,
        periods.some((p) => p.status === 'draft') && '<p>各期为初稿：年份与所据之书正在逐条核对，引文附原文的已与本站录文对过。</p>',
        ...periods.map((p) =>
          [`<h2>${esc(p.name)}（${esc(p.span)}）</h2>`, p.lead && `<p>${esc(p.lead)}</p>`, ...p.events.map(event)].filter(Boolean).join('\n')
        ),
      ]
        .filter(Boolean)
        .join('\n')
    );
    return { status: 200, title: '道史', description: desc, path: '/daoshi', body };
  }

  function aboutPage(): Page {
    const desc = '本站经文来源、已知问题、许可与引用、勘误与补充，以及各功能的说明。';
    const about = loadData<AboutData>('about.json');
    if (!about) return simple('/about', '关于本站', desc);
    const groups = loadData<{ groups: Record<string, { short: string; picks: string[][] }> }>('groups.json')?.groups ?? {};
    const email = contactEmail();
    const titleOf = Object.fromEntries(about.groups.flatMap((g) => g.sections.map((x) => [x.id, x.title])));
    const inl = (t: string) => aboutInline(t, email);
    // 页面上的按钮、复制框、来信模板不写；折叠的一段照写全文
    const blocks = (bs: AboutBlock[]): string =>
      bs
        .map((b) => {
          if ('p' in b || 'note' in b) return `<p>${inl('p' in b ? b.p : b.note)}</p>`;
          if ('h' in b) return `<h3>${inl(b.h)}</h3>`;
          if ('ul' in b) return `<ul>${b.ul.map((x) => `<li>${inl(x)}</li>`).join('')}</ul>`;
          if ('cite' in b) return `<blockquote>${esc(b.cite)}</blockquote>`;
          if ('fold' in b) return blocks(b.blocks);
          if (b.widget === 'groups') {
            return `<dl>${Object.entries(groups)
              .map(
                ([k, g]) =>
                  `<dt>${esc(k)}</dt><dd>${esc(g.short)}如${g.picks.map(([id, title]) => link(`${textPath(id)}/info`, `《${title}》`)).join('、')}。</dd>`
              )
              .join('')}</dl>`;
          }
          if (b.widget === 'faq') {
            return `<dl>${about.faq
              .map(({ q, a, to }) => `<dt>${esc(q)}</dt><dd>${esc(a)}${link(`#${to}`, `详见「${titleOf[to] ?? to}」`)}</dd>`)
              .join('')}</dl>`;
          }
          if (b.widget === 'changelog') {
            return `<ol>${about.changelog.map(([date, items]) => `<li>${esc(date)}<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></li>`).join('')}</ol>`;
          }
          return '';
        })
        .filter(Boolean)
        .join('\n');
    const body = wrap(
      [
        nav(),
        '<h1>关于本站</h1>',
        `<p>${esc(about.intro.origin)}</p>`,
        `<p>${esc(about.intro.lead)}</p>`,
        ...about.groups.flatMap((g) => g.sections.map((x) => `<section id="${esc(x.id)}">\n<h2>${esc(x.title)}</h2>\n${blocks(x.blocks)}\n</section>`)),
      ].join('\n')
    );
    return { status: 200, title: '关于本站', description: desc, path: '/about', body };
  }

  /** 按网址生成这一页；返回 null 表示不认识的路径（照常返回原 index.html） */
  function page(pathname: string, search: URLSearchParams): Page | null {
    const p = pathname.replace(/\/+$/, '') || '/';
    if (p === '/') return { ...simple('/', '', DEFAULT_DESC, SITE_NAME), body: wrap(`<h1>${SITE_NAME}</h1>\n<p>${esc(DEFAULT_DESC)}</p>\n<p>${[link('/daozang', '道藏'), link('/huizi', '讳字'), link('/daoli', '道历'), link('/daoshi', '道史'), link('/audio', '道韵'), link('/about', '关于本站')].join(' · ')}</p>`), contact: contactEmail() };
    if (p === '/daozang') {
      if (search.get('q')) return { ...simple('/daozang', `检索「${search.get('q')}」 · 道藏`, DEFAULT_DESC), noindex: true, path: undefined };
      return catalogPage();
    }
    if (p === '/huizi') return huiziListPage();
    if (p === '/daoli') return daoliPage();
    if (p === '/daoshi') return daoshiPage();
    if (p === '/audio') return audioPage();
    if (p === '/about') return aboutPage();

    let m = p.match(/^\/huizi\/([^/]+)$/);
    if (m) return huiziPage(decodeURIComponent(m[1]));

    m = p.match(/^\/daozang\/([^/]+)(?:\/(info|\d+))?$/i);
    if (m) {
      const r = textStmt.get(m[1].toUpperCase()) as TextRow | undefined;
      if (!r) return notFound(contactEmail());
      if (m[2] === 'info') return infoPage(r);
      if (m[2]) return volumePage(r, Number(m[2]));
      // 不带卷号：前端打开上次读到的卷或第一卷；对搜索引擎给第一卷
      const first = (volsStmt.all(r.id) as Vol[])[0];
      return first ? volumePage(r, first.juan_no) : infoPage(r);
    }
    // 前端没有的网址（如 /assets/、/foo）：回 404，别让搜索引擎当成内容页（软 404）
    return notFound(contactEmail());
  }

  /**
   * 经目信息页与各卷带 <lastmod>：取这部经最后一次导入（或同步简介、异名）的日期，即 texts.imported_at，
   * 是真实的改动时间；栏目页与讳字页没有可靠的改动时间，不写。
   */
  function sitemap(): string {
    const urls: [string, string?][] = ['/', '/daozang', '/huizi', '/daoli', '/daoshi', '/audio', '/about'].map((u) => [u]);
    for (const r of listStmt.all() as ListRow[]) {
      const mod = /^\d{4}-\d{2}-\d{2}/.exec(r.imported_at ?? '')?.[0];
      if (shouldIndexInfo(r.summary, r.vols)) urls.push([`${textPath(r.id)}/info`, mod]);
      for (const v of volsStmt.all(r.id) as Vol[]) urls.push([`${textPath(r.id)}/${v.juan_no}`, mod]);
    }
    // 讳字页另登记字形图（图片 sitemap），供图片搜索收录
    const images = new Map<string, string[]>();
    for (const h of huiziListStmt.all() as HuiziListRow[]) {
      const u = `/huizi/${encodeURIComponent(h.id)}`;
      urls.push([u]);
      images.set(u, huiziSvgPaths(h.id, h.svg, h.alt_forms).map((g) => g.path));
    }
    const img = (u: string) => (images.get(u) ?? []).map((p) => `<image:image><image:loc>${esc(SITE_URL + p)}</image:loc></image:image>`).join('');
    return (
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' +
      urls.map(([u, mod]) => `<url><loc>${esc(SITE_URL + u)}</loc>${mod ? `<lastmod>${mod}</lastmod>` : ''}${img(u)}</url>`).join('\n') +
      '\n</urlset>\n'
    );
  }

  return { page, sitemap, related, contactEmail, huiziSvg };
}

/**
 * /.well-known/security.txt（RFC 9116）：报告安全问题的联系方式。邮箱读 contact.json，
 * Expires 写进程启动后一年（换版本会重启，始终不过期）；没有邮箱时不提供（回 null）。
 */
export function securityTxt(email: string, now = new Date()): string | null {
  if (!email) return null;
  const expires = new Date(now.getTime() + 365 * 86400_000);
  expires.setUTCHours(0, 0, 0, 0);
  return [
    `Contact: mailto:${email}`,
    `Expires: ${expires.toISOString()}`,
    'Preferred-Languages: zh, en',
    `Canonical: ${SITE_URL}/.well-known/security.txt`,
    '',
  ].join('\n');
}

export function robotsTxt() {
  if (NOINDEX) return 'User-agent: *\nDisallow: /\n';
  // 前端渲染页面要请求 /api/catalog、/api/texts、/api/huizi，不能整段屏蔽 /api/
  // （否则 Googlebot 跑 JS 时接口全被拦、各页退化成相同的报错空壳）；不让接口 JSON 被收录由响应头 X-Robots-Tag: noindex 负责
  return [
    'User-agent: *',
    'Disallow: /api/search',
    'Disallow: /api/huizi/svg.zip',
    'Disallow: /api/health',
    '',
    `Sitemap: ${SITE_URL}/sitemap.xml`,
    '',
  ].join('\n');
}

/**
 * 结构化数据：首页写 WebSite（站名、首页网址、语言、站内检索入口，有邮箱时写发布者与联系方式），带面包屑的页写 BreadcrumbList。
 * 放进 <script> 里，把 < 写成 Unicode 转义，免得正文里的「</script>」提前结束标签。
 */
function jsonLd(pg: Page): string | undefined {
  let data: object | undefined;
  if (pg.path === '/') {
    data = {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_NAME,
      url: `${SITE_URL}/`,
      inLanguage: 'zh-CN',
      ...(pg.contact && {
        publisher: {
          '@type': 'Organization',
          name: SITE_NAME,
          url: `${SITE_URL}/`,
          email: pg.contact,
          contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: pg.contact, availableLanguage: ['zh'] },
        },
      }),
      potentialAction: {
        '@type': 'SearchAction',
        target: { '@type': 'EntryPoint', urlTemplate: `${SITE_URL}/daozang?q={search_term_string}` },
        'query-input': 'required name=search_term_string',
      },
    };
  } else if (pg.crumbs?.length) {
    data = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [{ name: SITE_NAME, path: '/' }, ...pg.crumbs].map((c, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: c.name,
        item: SITE_URL + c.path,
      })),
    };
  }
  return data && JSON.stringify(data).replace(/</g, '\\u003c');
}

/** 把一页写进 index.html 模板：标题、描述、canonical、Open Graph、#root 里的正文 */
export function renderIndex(template: string, pg: Page) {
  const title = pg.title ? `${pg.title} · ${SITE_NAME}` : HOME_TITLE;
  const url = pg.path !== undefined ? SITE_URL + pg.path : undefined;
  const ld = !pg.noindex && pg.status === 200 && jsonLd(pg);
  const head = [
    url && `<link rel="canonical" href="${esc(url)}" />`,
    (pg.noindex || NOINDEX) && '<meta name="robots" content="noindex, follow" />',
    `<meta property="og:site_name" content="${esc(SITE_NAME)}" />`,
    `<meta property="og:type" content="${pg.path && /^\/daozang\/[^/]+\/\d+$/.test(pg.path) ? 'article' : 'website'}" />`,
    `<meta property="og:title" content="${esc(pg.title || HOME_TITLE)}" />`,
    `<meta property="og:description" content="${esc(pg.description)}" />`,
    url && `<meta property="og:url" content="${esc(url)}" />`,
    '<meta property="og:locale" content="zh_CN" />',
    `<meta property="og:image" content="${esc(SITE_URL + OG_IMAGE.path)}" />`,
    `<meta property="og:image:width" content="${OG_IMAGE.width}" />`,
    `<meta property="og:image:height" content="${OG_IMAGE.height}" />`,
    `<meta property="og:image:alt" content="${esc(OG_IMAGE.alt)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    ld && `<script type="application/ld+json">${ld}</script>`,
  ]
    .filter(Boolean)
    .join('\n    ');
  return template
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>\n    ${head}`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${esc(pg.description)}" />`)
    .replace('<div id="root"></div>', () => `<div id="root">${pg.body}</div>`);
}
