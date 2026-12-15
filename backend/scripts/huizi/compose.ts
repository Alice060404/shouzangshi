/**
 * 讳字 SVG（按结构组字）：data/huizi/huizi.json 里写了 ids、没写 char 的条目（Unicode 未收的讳字），
 * 用 GlyphWiki 部件按结构拼字（Kage 引擎，与阅读页外字图同一套），写成 data/huizi/{svg}。
 *
 *   npm run huizi:compose            # 只写还没有的 SVG
 *   npm run huizi:compose -- --force # 这类条目全部重写（手工做的 SVG 也会被覆盖，慎用）
 *
 * 写了 char 的条目不归这里，用 python -I backend/scripts/huizi/font2svg.py 从 Jigmo 字体取字形。
 * 结构若其实已有码位（BabelStone IDS 精确命中），不组字，提示改写 char。
 * 其他写法（alt_forms）同样处理；写了 compose_ids 的按它排版（只影响字形）。
 * 新生成的条目没写 glyph_source 的，补上 COMPOSED_SOURCE。
 * 需要 .glyph-cache 里的 IDS.TXT 与 GlyphWiki dump（npm run glyphs -- --fetch 会下载）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HUIZI_DIR, type HuiziEntry } from '../../src/huizi.js';
import {
  composeIdsToKage,
  createMinchoKage,
  loadBabelStoneIds,
  loadGlyphWikiDump,
  lookupUnicodeCandidates,
  parseIds,
  renderKageToSvg,
  type Box,
} from '../glyphs/lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.resolve(__dirname, '../../../.glyph-cache');

/** 组字生成的字形写进 glyph_source 的说明 */
export const COMPOSED_SOURCE = '按结构组字：GlyphWiki 部件，Kage 引擎生成，未对照原书';

async function main() {
  const force = process.argv.includes('--force');
  const file = path.join(HUIZI_DIR, 'huizi.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { entries: HuiziEntry[] };
  // 主字形与其他写法（alt_forms）都组；name 只用来打印，其他写法记作「编号·写法名」
  type Form = { name: string; e: { char?: string; ids?: string; compose_ids?: string; svg: string; glyph_source?: string } };
  const forms: Form[] = data.entries.flatMap((e) => [{ name: e.id, e }, ...(e.alt_forms ?? []).map((a) => ({ name: `${e.id}·${a.label}`, e: a }))]);
  const todo = forms.filter(({ e }) => !e.char && e.ids && (force || !fs.existsSync(path.join(HUIZI_DIR, e.svg))));
  if (!todo.length) {
    console.log('没有要组字的条目（只处理写了 ids、没写 char、还没有 SVG 的；加 --force 重写）');
    return;
  }
  const idsTxt = path.join(CACHE, 'IDS.TXT');
  const dumpTxt = path.join(CACHE, 'dump_newest_only.txt');
  for (const f of [idsTxt, dumpTxt]) if (!fs.existsSync(f)) throw new Error(`缺少 ${f}，先运行 npm run glyphs -- --fetch`);

  const idsDb = await loadBabelStoneIds(idsTxt);
  const dump = await loadGlyphWikiDump(dumpTxt);
  const kage = createMinchoKage();
  const registered = new Set<string>();
  const bounds = new Map<string, Box>();
  let changed = false;

  for (const { name, e } of todo) {
    // compose_ids 只影响排版（如 ⿱雨罡 按 ⿱雨⿱罒正 分三层排）
    const ast = parseIds(e.compose_ids ?? e.ids!);
    if (!ast) {
      console.log(`${name}：结构式 ${e.compose_ids ?? e.ids} 读不懂，跳过`);
      continue;
    }
    const hits = lookupUnicodeCandidates(e.ids!, idsDb);
    const exact = hits.filter((h) => h.matchType === 'exact');
    if (exact.length) {
      console.log(`${name}：${e.ids} 已有码位 ${exact.map((h) => `${h.char}（${h.codepoint}）`).join('、')}，请写 char 改用字体字形，跳过`);
      continue;
    }
    if (hits.length) console.log(`${name}：提示，写法相近的已编码字 ${hits.map((h) => `${h.char}（${h.codepoint}）`).join('、')}，可核对是否同字`);
    const { kageData, missing } = composeIdsToKage(ast, dump, bounds);
    if (missing.length) {
      console.log(`${name}：GlyphWiki 没有部件 ${missing.join('、')}，组不出来，跳过`);
      continue;
    }
    const out = path.join(HUIZI_DIR, e.svg);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, renderKageToSvg(kage, kageData, dump, registered, `${name} ${e.ids}`));
    if (!e.glyph_source) {
      e.glyph_source = COMPOSED_SOURCE;
      changed = true;
    }
    console.log(`${name}：${e.ids}${e.compose_ids ? `（按 ${e.compose_ids} 排版）` : ''} → ${e.svg}`);
  }
  if (changed) fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  console.log('改完后运行 npm run huizi:import');
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
