/**
 * 把 glyphs/ 中的字图（gXXXXXX.svg）与 index.json 同步到静态资源目录，供阅读页显示。
 *
 * 本地默认是 frontend/public/mock-assets/glyphs/（VITE_ASSET_BASE_URL=/mock-assets）；
 * 上线时把同一目录上传到 R2 的 glyphs/。审校页 preview.html、overrides.txt 不复制。
 * 目标目录里 glyphs/ 已没有的旧字图会删掉。
 *
 * 用法：npm run glyphs:sync [-- --out <目标目录>]（npm run glyphs 结束时也会自动执行）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const GLYPH_SRC = path.join(REPO_ROOT, 'glyphs');
export const GLYPH_ASSETS = path.join(REPO_ROOT, 'frontend', 'public', 'mock-assets', 'glyphs');

const PUBLISHED = /^(g\d{6}\.svg|index\.json)$/;

export function publishGlyphs(src = GLYPH_SRC, dest = GLYPH_ASSETS): { copied: number; removed: number } {
  if (!fs.existsSync(path.join(src, 'index.json'))) throw new Error(`找不到 ${path.join(src, 'index.json')}，请先运行 npm run glyphs`);
  fs.mkdirSync(dest, { recursive: true });
  const want = fs.readdirSync(src).filter((f) => PUBLISHED.test(f));
  let copied = 0;
  for (const f of want) {
    const from = path.join(src, f);
    const to = path.join(dest, f);
    const buf = fs.readFileSync(from);
    if (fs.existsSync(to) && fs.readFileSync(to).equals(buf)) continue;
    fs.writeFileSync(to, buf);
    copied++;
  }
  const keep = new Set(want);
  let removed = 0;
  for (const f of fs.readdirSync(dest)) {
    if (PUBLISHED.test(f) && !keep.has(f)) {
      fs.rmSync(path.join(dest, f));
      removed++;
    }
  }
  return { copied, removed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--out');
  const dest = i > 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : GLYPH_ASSETS;
  const { copied, removed } = publishGlyphs(GLYPH_SRC, dest);
  console.log(`字图已同步到 ${path.relative(REPO_ROOT, dest)}：更新 ${copied} 个，删除 ${removed} 个`);
}
