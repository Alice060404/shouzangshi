/**
 * IndexNow：发布时把新增、改动的网址告诉 Bing 等搜索引擎（Bing、Yandex、Naver、Seznam 等共用这套协议），不用等它们自己来抓。
 * deploy/release.ps1 调用，分两步：
 *
 *   npx tsx scripts/indexnow.ts diff <输出文件>
 *     切换前运行：拿本机这次要发布的数据（backend/data/dao.db 与 frontend/dist/data 或 src/data）算出 sitemap，
 *     与线上 /sitemap.xml 比：线上没有的网址、lastmod 变了的网址算改动；没有 lastmod 的（栏目页、讳字页），
 *     取线上这一页服务器写的正文与本机算出的比，不一样的算改动。结果每行一个网址写进输出文件。
 *   npx tsx scripts/indexnow.ts submit <网址文件>
 *     切换成功、清完缓存后运行：把文件里的网址提交给 api.indexnow.org（一次最多 10000 条）。
 *
 * 密钥：frontend/public/ 下 32 位十六进制命名的 .txt，内容即密钥（协议要求放在站上公开可取，不是机密）。
 * 网站地址取 SITE_URL；SITE_NOINDEX=1 时什么也不做。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/database.js';
import { createPages, NOINDEX, SITE_URL } from '../src/seo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const PUBLIC = path.join(ROOT, 'frontend/public');
const UA = 'qingwei-archive-release/1.0';

export function parseSitemap(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(m[1])?.[1];
    if (loc) out.set(loc.replaceAll('&amp;', '&'), /<lastmod>([^<]+)<\/lastmod>/.exec(m[1])?.[1] ?? '');
  }
  return out;
}

/** 线上页面 #root 里服务器写的正文 */
export function rootBody(html: string): string | null {
  const start = html.indexOf('<div id="root">');
  const bodyEnd = html.lastIndexOf('</body>');
  if (start < 0 || bodyEnd < 0) return null;
  const end = html.lastIndexOf('</div>', bodyEnd);
  return end > start ? html.slice(start + '<div id="root">'.length, end) : null;
}
/**
 * 比较前的整理：Cloudflare 的邮件地址混淆会把邮箱链接和正文里的邮箱都改成 /cdn-cgi/l/email-protection 链接，
 * 两边的邮箱链接、邮箱都换成同一个占位再比
 */
export const normalize = (s: string) =>
  s
    .replace(/<a href="(?:mailto:[^"]*|\/cdn-cgi\/l\/email-protection[^"]*)"[^>]*>[\s\S]*?<\/a>/g, 'EMAIL')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, 'EMAIL')
    .trim();

/** 本机这次要发布的 sitemap 与线上的差：新增、lastmod 变了、无 lastmod 但正文变了的网址 */
async function diff(outFile: string) {
  const db = openDatabase();
  const pages = createPages(db, [path.join(ROOT, 'frontend/dist/data'), path.join(ROOT, 'frontend/src/data')]);
  const local = parseSitemap(pages.sitemap());
  const res = await fetch(`${SITE_URL}/sitemap.xml`, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`取线上 sitemap 失败：HTTP ${res.status}`);
  const live = parseSitemap(await res.text());

  const changed: string[] = [];
  const toCompare: string[] = [];
  for (const [loc, mod] of local) {
    if (!live.has(loc)) changed.push(loc);
    else if (mod) {
      if (live.get(loc) !== mod) changed.push(loc);
    } else toCompare.push(loc);
  }

  // 没有 lastmod 的页：比正文（每次 4 个并发，共一百多页）
  let i = 0;
  const worker = async () => {
    while (i < toCompare.length) {
      const loc = toCompare[i++];
      const u = new URL(loc);
      const mine = pages.page(decodeURIComponent(u.pathname), u.searchParams)?.body ?? '';
      try {
        const r = await fetch(loc, { headers: { 'User-Agent': UA } });
        const theirs = rootBody(await r.text());
        if (!r.ok || theirs === null || normalize(theirs) !== normalize(mine)) changed.push(loc);
      } catch {
        changed.push(loc); // 取不到就当改过，多报一条无妨
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  db.close();

  fs.writeFileSync(outFile, changed.length ? changed.join('\n') + '\n' : '');
  console.log(`    IndexNow：本机 ${local.size} 个网址，线上 ${live.size} 个；新增或改动 ${changed.length} 个，已写入 ${outFile}`);
  for (const u of changed.slice(0, 10)) console.log(`      ${u}`);
  if (changed.length > 10) console.log(`      ……另 ${changed.length - 10} 个`);
}

function keyOf(): string {
  const f = fs.readdirSync(PUBLIC).find((n) => /^[0-9a-f]{32}\.txt$/.test(n));
  if (!f) throw new Error('frontend/public/ 下没有 IndexNow 密钥文件（32 位十六进制命名的 .txt）');
  return f.slice(0, -4);
}

async function submit(listFile: string) {
  const urls = fs.existsSync(listFile) ? fs.readFileSync(listFile, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean) : [];
  if (!urls.length) {
    console.log('    IndexNow：这次没有新增或改动的网址，不提交');
    return;
  }
  const key = keyOf();
  const host = new URL(SITE_URL).host;
  for (let k = 0; k < urls.length; k += 10000) {
    const urlList = urls.slice(k, k + 10000);
    const r = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'User-Agent': UA },
      body: JSON.stringify({ host, key, keyLocation: `${SITE_URL}/${key}.txt`, urlList }),
    });
    // 200 已收到、202 已收到待验证密钥；其余（400、403 密钥不对、422 网址不属于本站、429 太频繁）报出来
    if (r.status !== 200 && r.status !== 202) throw new Error(`IndexNow 提交失败：HTTP ${r.status} ${await r.text()}`);
    console.log(`    IndexNow：已提交 ${urlList.length} 个网址（HTTP ${r.status}）`);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [cmd, file] = process.argv.slice(2);
  if (NOINDEX) {
    console.log('    IndexNow：SITE_NOINDEX=1，跳过');
  } else if (cmd === 'diff' && file) {
    await diff(path.resolve(file));
  } else if (cmd === 'submit' && file) {
    await submit(path.resolve(file));
  } else {
    console.error('用法：tsx scripts/indexnow.ts diff <输出文件> | submit <网址文件>');
    process.exit(2);
  }
}
