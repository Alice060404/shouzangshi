/**
 * 道韵曲目表校验：npm run audio:check（-- --online 再查 B 站视频是否还在）
 *
 * 读 frontend/src/data/bili-audio.json：
 *   - 格式：编号、BV 号不重复，BV 号格式、分类、时长、投稿者主页；
 *   - 「读原经」：经与卷在本站库里有，经名、卷名对得上（卷名写该卷卷名的开头，只有一卷的经写「全一卷」）；
 *   - 与 docs/gaps/28-道韵曲目待补.csv 一致（每条都在、BV 号相同）。
 * 有错时退出码为 1（npm run build 前会跑）。没有本地库时跳过经卷核对。
 *
 * 另写两份清单到 docs/gaps/（npm run gaps 登记进 README）：
 *   29-道韵失效.csv        --online 时：B 站接口查不到、分 P 没了、时长变了的视频（不加 --online 时保留上次的结果）
 *   30-道韵最初出处待补.csv  转载整理的视频还没写最初出处（origin）的
 * 两份的「（填）」列重跑时保留。
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCsvRecords } from './glyphs/recognized.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'frontend/src/data/bili-audio.json');
const OUT = path.join(ROOT, 'docs/gaps');
const LIST = path.join(OUT, '28-道韵曲目待补.csv');
const DEAD = '29-道韵失效.csv';
const ORIGIN = '30-道韵最初出处待补.csv';
const DB = process.env.DB_PATH ?? path.join(ROOT, 'backend/data/dao.db');
const SITE = 'https://dao.litcheng.com';
const ONLINE = process.argv.includes('--online');

interface Item {
  id: string;
  bvid: string;
  page: number;
  title: string;
  biliTitle: string;
  category: string;
  duration: number;
  uploader: string;
  uploaderTag: string;
  uploaderUrl: string;
  place?: string;
  yun?: string;
  origin?: { name: string; url?: string };
  intro: string;
  sourceText?: { title: string; juan?: string; to: string };
}
const data = JSON.parse(fs.readFileSync(DATA, 'utf8')) as { categories: string[]; items: Item[] };
const items = data.items;

const errors: string[] = [];
const warns: string[] = [];
const err = (x: Item | null, msg: string) => errors.push(`${x ? `${x.id}《${x.title}》` : ''}${msg}`);

/* ---------- 格式 ---------- */
const seenId = new Set<string>();
const seenBv = new Set<string>();
for (const x of items) {
  if (!/^[A-Z]\d{2,}$/.test(x.id)) err(x, `编号「${x.id}」应为大写字母加两位以上数字`);
  if (seenId.has(x.id)) err(x, '编号重复');
  seenId.add(x.id);
  if (!/^BV1[0-9A-Za-z]{9}$/.test(x.bvid)) err(x, `BV 号「${x.bvid}」格式不对`);
  const bv = `${x.bvid}#${x.page}`;
  if (seenBv.has(bv)) err(x, `与别的条目是同一视频同一分 P（${bv}）`);
  seenBv.add(bv);
  if (!Number.isInteger(x.page) || x.page < 1) err(x, '分 P（page）应为正整数');
  if (!data.categories.includes(x.category)) err(x, `分类「${x.category}」不在 categories 里`);
  if (!(x.duration > 0)) err(x, '时长（秒）缺');
  if (!/^https:\/\/space\.bilibili\.com\/\d+$/.test(x.uploaderUrl)) err(x, `投稿者主页「${x.uploaderUrl}」应为 https://space.bilibili.com/数字`);
  for (const k of ['title', 'biliTitle', 'uploader', 'uploaderTag', 'intro'] as const) if (!x[k]?.trim()) err(x, `${k} 是空的`);
  if (x.origin && !x.origin.name?.trim()) err(x, 'origin 有了却没写 name');
}

/* ---------- 读原经：经卷对得上 ---------- */
if (fs.existsSync(DB)) {
  const db = new Database(DB, { readonly: true });
  const textStmt = db.prepare('SELECT title_s FROM texts WHERE id = ?');
  const volStmt = db.prepare('SELECT title_s FROM volumes WHERE text_id = ? AND juan_no = ?');
  const countStmt = db.prepare('SELECT COUNT(*) AS n FROM volumes WHERE text_id = ?');
  for (const x of items) {
    const s = x.sourceText;
    if (!s) continue;
    const m = s.to.match(/^\/daozang\/([A-Za-z0-9]+)\/(\d+)$/);
    if (!m) {
      err(x, `「读原经」网址「${s.to}」应为 /daozang/编号/卷序`);
      continue;
    }
    const [, tid, juan] = m;
    const t = textStmt.get(tid.toUpperCase()) as { title_s: string } | undefined;
    if (!t) {
      err(x, `「读原经」的经 ${tid} 本站没有`);
      continue;
    }
    if (t.title_s !== s.title) err(x, `「读原经」经名写作「${s.title}」，本站为「${t.title_s}」`);
    const v = volStmt.get(tid.toUpperCase(), Number(juan)) as { title_s: string } | undefined;
    if (!v) {
      err(x, `「读原经」${tid} 没有卷序 ${juan}`);
      continue;
    }
    const n = (countStmt.get(tid.toUpperCase()) as { n: number }).n;
    if (s.juan === '全一卷') {
      if (n !== 1) err(x, `写「全一卷」，但 ${tid} 有 ${n} 卷`);
    } else if (s.juan && !v.title_s.startsWith(s.juan)) {
      err(x, `「读原经」卷名写作「${s.juan}」，卷序 ${juan} 实为「${v.title_s}」`);
    }
  }
  db.close();
} else {
  warns.push(`没有本地库 ${DB}，跳过「读原经」经卷核对`);
}

/* ---------- 与清单 28 一致 ---------- */
if (fs.existsSync(LIST)) {
  const { head, rows } = readCsvRecords(LIST);
  const iBv = head.findIndex((h) => h.startsWith('B站BV号'));
  const byId = new Map(rows.map((r) => [r[0], r]));
  for (const x of items) {
    const r = byId.get(x.id);
    if (!r) warns.push(`${x.id}《${x.title}》不在 ${path.basename(LIST)} 里`);
    else if (iBv >= 0 && !r[iBv]?.includes(x.bvid)) warns.push(`${x.id} 的 BV 号与 ${path.basename(LIST)} 不同（清单：${r[iBv]}）`);
  }
  for (const id of byId.keys()) if (!seenId.has(id)) warns.push(`${path.basename(LIST)} 里的 ${id} 不在曲目表里`);
}

/* ---------- 清单 ---------- */
function csv(name: string, header: string[], rows: (string | number)[][]) {
  const q = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
  fs.writeFileSync(path.join(OUT, name), '﻿' + [header, ...rows].map((r) => r.map(q).join(',')).join('\r\n') + '\r\n');
}
/** 已有清单里「（填）」列的内容，按编号 */
function keep(name: string): Map<string, Map<string, string>> {
  const f = path.join(OUT, name);
  const out = new Map<string, Map<string, string>>();
  if (!fs.existsSync(f)) return out;
  const { head, rows } = readCsvRecords(f);
  for (const r of rows) out.set(r[0], new Map(head.map((h, i): [string, string] => [h, r[i] ?? '']).filter(([h, v]) => h.includes('（填）') && v.trim())));
  return out;
}
const fmt = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(Math.floor(s % 60)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

// 30：转载整理、还没写最初出处的
const oKeep = keep(ORIGIN);
const oHead = ['本站编号', '曲目', '投稿者', 'B站标题', '原视频', '本站网址', '最初出处（填）', '出处网址（填）'];
const oRows = items
  .filter((x) => /转载/.test(x.uploaderTag) && !x.origin)
  .map((x) => {
    const k = oKeep.get(x.id);
    return [x.id, x.title, x.uploader, x.biliTitle, `https://www.bilibili.com/video/${x.bvid}/`, `${SITE}/audio?id=${x.id}`, k?.get('最初出处（填）') ?? '', k?.get('出处网址（填）') ?? ''];
  });
csv(ORIGIN, oHead, oRows);

// 29：B 站上还在不在
async function online() {
  const dKeep = keep(DEAD);
  const rows: (string | number)[][] = [];
  const byBv = new Map<string, Item[]>();
  for (const x of items) byBv.set(x.bvid, [...(byBv.get(x.bvid) ?? []), x]);
  let i = 0;
  for (const [bvid, xs] of byBv) {
    i++;
    process.stdout.write(`\r查 B 站 ${i}/${byBv.size}`);
    let pages: { page: number; duration: number }[] | null = null;
    let problem = '';
    try {
      const r = await fetch(`https://api.bilibili.com/x/player/pagelist?bvid=${bvid}`, { headers: { 'User-Agent': 'Mozilla/5.0 (audio-check)' } });
      const j = (await r.json()) as { code: number; message: string; data?: { page: number; duration: number }[] };
      if (j.code === 0 && j.data) pages = j.data;
      else problem = `查不到（${j.code} ${j.message}），可能已删除或下架`;
    } catch (e) {
      problem = `接口出错（${(e as Error).message}），稍后重跑`;
    }
    for (const x of xs) {
      let p = problem;
      let now = '';
      if (pages) {
        const pg = pages.find((q) => q.page === x.page);
        if (!pg) p = `没有第 ${x.page} P（现有 ${pages.length} P）`;
        else if (Math.abs(pg.duration - x.duration) > 5) {
          p = '时长变了，可能换了视频内容';
          now = fmt(pg.duration);
        }
      }
      if (!p) continue;
      const k = dKeep.get(x.id);
      rows.push([x.id, x.title, x.bvid, x.page, `https://www.bilibili.com/video/${x.bvid}/`, x.uploader, fmt(x.duration), now, p, k?.get('替换 BV 号（填）') ?? '', k?.get('处理（填）') ?? '']);
    }
    await new Promise((res) => setTimeout(res, 400));
  }
  process.stdout.write('\n');
  csv(DEAD, ['本站编号', '曲目', 'BV 号', '分 P', '原视频', '投稿者', '表中时长', 'B 站现在时长', '问题', '替换 BV 号（填）', '处理（填）'], rows);
  return rows.length;
}

const deadN = ONLINE ? await online() : null;

for (const w of warns) console.warn(`提醒：${w}`);
for (const e of errors) console.error(`错误：${e}`);
console.log(
  `道韵曲目 ${items.length} 条：错误 ${errors.length}，提醒 ${warns.length}；最初出处待补 ${oRows.length}` +
    (deadN === null ? '（未查 B 站；加 -- --online 查失效）' : `；B 站失效或有变 ${deadN}`)
);
if (errors.length) process.exit(1);
