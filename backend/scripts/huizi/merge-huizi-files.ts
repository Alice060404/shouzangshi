/**
 * 将 docs/gaps/huizi-files/ 下已核对并生成好的 SVG 与组字式合入 data/huizi/：
 * - 已有的条目：同字形者保留原有释义/出处并更新 SVG；旧字形有误者全量替换字形，并清空与旧字形矛盾的拆字释义。
 * - 本站未收者：新增条目，仅填确切已知的讳名、所属神、分类、码位/组字式、字形来源，释义/用途/出处原文留空不瞎编。
 * - 本站原有但本次清单未涉及的条目：原样保留。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HuiziAltForm, HuiziCategory, HuiziEntry } from '../../src/huizi.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const FILES_DIR = path.join(ROOT, 'docs/gaps/huizi-files');
const HUIZI_DIR = path.join(ROOT, 'data/huizi');

interface ResultItem {
  id: string;
  imgName: string;
  note: string;
  rawIds: string;
  stdIds: string;
  method: 'unicode' | 'kage';
  char: string;
  codepoint: string;
  fontOrEngine: string;
  svgFile: string;
}

const REF_SOURCE = [{ type: 'ref' as const, title: '道教常用讳字图谱（项目整理，已核对组字式）' }];

function glyphSourceOf(r: ResultItem): string {
  if (r.method === 'unicode') return `${r.fontOrEngine}，即 Unicode 码表字形`;
  return '按结构组字：GlyphWiki 部件，Kage 引擎生成，项目负责人已对照图谱核对';
}

function copySvg(r: ResultItem, targetFile: string): string {
  const src = path.join(FILES_DIR, r.svgFile);
  const dst = path.join(HUIZI_DIR, targetFile);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  return targetFile;
}

/** 构造字形字段（char / ids / svg / glyph_source） */
function glyphFields(r: ResultItem, svgRel: string) {
  copySvg(r, svgRel);
  const out: { char?: string; ids: string; svg: string; glyph_source: string } = {
    ids: r.stdIds,
    svg: svgRel,
    glyph_source: glyphSourceOf(r),
  };
  if (r.method === 'unicode' && r.char) out.char = r.char;
  return out;
}

interface NewSpec {
  id: string;
  name: string;
  deity: string;
  category: string;
  srcId: string;
  form?: string;
  altSrcs?: { label: string; srcId: string; svgSuffix: string }[];
}

/** 与本站已有条目的替换映射 */
const EXISTING_REPLACEMENTS: Record<
  string,
  {
    srcId: string;
    keepMetaIfSameGlyph?: boolean;
    rename?: string;
    deity?: string;
    form?: string;
    altSrcs?: { label: string; srcId: string; svgSuffix: string }[];
  }
> = {
  // 三清三宝
  yuqing: { srcId: '01-2', keepMetaIfSameGlyph: true },
  shangqing: { srcId: '01-3', keepMetaIfSameGlyph: true },
  taiqing: { srcId: '01-1', keepMetaIfSameGlyph: true },
  'hz-008': { srcId: '27-1' }, // 道宝讳
  'hz-009': { srcId: '28-1' }, // 经宝讳
  'hz-010': { srcId: '29-1' }, // 师宝讳

  // 玉皇四御
  ziwei: { srcId: '05-2', keepMetaIfSameGlyph: true },
  'hz-013': { srcId: '03-1', rename: '太乙讳（青华大帝讳）' },
  'hz-014': { srcId: '05-4' }, // 勾陈天皇大帝讳
  'hz-015': { srcId: '05-3' }, // 南极长生大帝讳
  'hz-016': { srcId: '05-1' }, // 后土皇地祇讳

  // 北极四圣
  'hz-019': { srcId: '10-1' }, // 天蓬讳
  'hz-020': { srcId: '10-2' }, // 天猷讳
  'hz-021': { srcId: '10-3' }, // 翊圣讳
  'hz-017': { srcId: '10-4' }, // 真武讳

  // 雷部天罡
  leizu: { srcId: '08-1', keepMetaIfSameGlyph: true },
  'hz-022': { srcId: '25-1', keepMetaIfSameGlyph: true }, // 天罡讳
  'hz-037': { srcId: '21-1', rename: '五雷讳（其一）' },
  'hz-038': { srcId: '58-1', rename: '邓元帅讳' },
  'hz-039': { srcId: '56-1', rename: '辛元帅讳' },
  'hz-040': {
    srcId: '45-1',
    rename: '张元帅讳',
    form: '其一',
    altSrcs: [{ label: '其二', srcId: '59-1', svgSuffix: '2' }],
  },

  // 星斗五老
  doumu: { srcId: '19-1' }, // 斗姆讳
  'hz-025': { srcId: '30-1' }, // 太阳日君讳
  'hz-026': { srcId: '31-1' }, // 太阴月君讳
  'hz-029': { srcId: '12-1' }, // 东方青老讳
  'hz-030': { srcId: '12-2' }, // 南方赤老讳
  'hz-031': { srcId: '12-3' }, // 西方白老讳
  'hz-032': { srcId: '12-4' }, // 北方黑老讳
  'hz-033': { srcId: '12-5' }, // 中央黄老讳
  'hz-043': { srcId: '14-1', rename: '北斗第一天枢贪狼星君讳', deity: '北斗第一天枢贪狼星君' },

  // 祖师仙真
  'hz-034': { srcId: '02-1' }, // 萨天师讳
  'hz-044': { srcId: '02-2', keepMetaIfSameGlyph: true }, // 张天师讳
  'hz-045': { srcId: '15-1' }, // 九天玄女讳

  // 符头通用
  'hz-047': {
    srcId: '17-1',
    form: '日君',
    altSrcs: [
      { label: '月君', srcId: '17-2', svgSuffix: 'yue' },
      { label: '天罡', srcId: '17-3', svgSuffix: 'gang' },
    ],
  },
};

/** 新增条目清单（按分类整理，信息仅取自已核对清单与原文说明，不瞎编） */
const NEW_ENTRIES: NewSpec[] = [
  // 玉皇四御
  { id: 'yudi', name: '玉帝讳', deity: '昊天金阙至尊玉皇上帝', category: '玉皇四御', srcId: '06-1' },
  { id: 'sanhuang-tian', name: '天皇讳', deity: '三皇·天皇', category: '玉皇四御', srcId: '07-1' },
  { id: 'sanhuang-di', name: '地皇讳', deity: '三皇·地皇', category: '玉皇四御', srcId: '07-2' },
  { id: 'sanhuang-ren', name: '人皇讳', deity: '三皇·人皇', category: '玉皇四御', srcId: '07-3' },
  { id: 'sanshiliudi', name: '三十六帝讳', deity: '三十六帝', category: '玉皇四御', srcId: '20-1' },

  // 雷部天罡：五雷其余四讳 + 灵官讳 + 诸位元帅讳
  { id: 'wulei-2', name: '五雷讳（其二）', deity: '五雷', category: '雷部天罡', srcId: '21-2' },
  { id: 'wulei-3', name: '五雷讳（其三）', deity: '五雷', category: '雷部天罡', srcId: '21-3' },
  { id: 'wulei-4', name: '五雷讳（其四）', deity: '五雷', category: '雷部天罡', srcId: '21-4' },
  { id: 'wulei-5', name: '五雷讳（其五）', deity: '五雷', category: '雷部天罡', srcId: '21-5' },
  { id: 'lingguan', name: '灵官讳', deity: '王灵官', category: '雷部天罡', srcId: '26-1' },
  {
    id: 'marshal-zhu',
    name: '朱元帅讳',
    deity: '朱元帅',
    category: '雷部天罡',
    srcId: '32-1',
    form: '其一',
    altSrcs: [{ label: '其二', srcId: '46-1', svgSuffix: '2' }],
  },
  { id: 'marshal-lv', name: '吕元帅讳', deity: '吕元帅', category: '雷部天罡', srcId: '33-1' },
  { id: 'marshal-lu', name: '卢元帅讳', deity: '卢元帅', category: '雷部天罡', srcId: '34-1' },
  { id: 'marshal-he', name: '何元帅讳', deity: '何元帅', category: '雷部天罡', srcId: '35-1' },
  { id: 'marshal-che', name: '车元帅讳', deity: '车元帅', category: '雷部天罡', srcId: '36-1' },
  { id: 'marshal-jiang', name: '蒋元帅讳', deity: '蒋元帅', category: '雷部天罡', srcId: '37-1' },
  { id: 'marshal-xia', name: '夏元帅讳', deity: '夏元帅', category: '雷部天罡', srcId: '38-1' },
  { id: 'marshal-li', name: '李元帅讳', deity: '李元帅', category: '雷部天罡', srcId: '39-1' },
  { id: 'marshal-gao', name: '高元帅讳', deity: '高元帅', category: '雷部天罡', srcId: '40-1' },
  { id: 'marshal-kang', name: '康元帅讳', deity: '康元帅', category: '雷部天罡', srcId: '41-1' },
  { id: 'marshal-gen-42', name: '亘元帅讳', deity: '亘元帅', category: '雷部天罡', srcId: '42-1' },
  { id: 'marshal-yin', name: '殷元帅讳', deity: '殷元帅', category: '雷部天罡', srcId: '43-1' },
  { id: 'marshal-pang', name: '庞元帅讳', deity: '庞元帅', category: '雷部天罡', srcId: '44-1' },
  {
    id: 'marshal-ma',
    name: '马元帅讳',
    deity: '马元帅',
    category: '雷部天罡',
    srcId: '47-1',
    form: '其一（四层）',
    altSrcs: [{ label: '其二（三层）', srcId: '50-1', svgSuffix: '2' }],
  },
  { id: 'marshal-tian', name: '田元帅讳', deity: '田元帅', category: '雷部天罡', srcId: '48-1' },
  { id: 'marshal-xu', name: '许元帅讳', deity: '许元帅', category: '雷部天罡', srcId: '49-1' },
  { id: 'marshal-geng', name: '耿元帅讳', deity: '耿元帅', category: '雷部天罡', srcId: '51-1' },
  { id: 'marshal-guan', name: '关元帅讳', deity: '关元帅', category: '雷部天罡', srcId: '52-1' },
  { id: 'marshal-liu', name: '刘元帅讳', deity: '刘元帅', category: '雷部天罡', srcId: '53-1' },
  { id: 'marshal-zhou', name: '周元帅讳', deity: '周元帅', category: '雷部天罡', srcId: '54-1' },
  { id: 'marshal-zhao', name: '赵元帅讳', deity: '赵元帅', category: '雷部天罡', srcId: '55-1' },
  { id: 'marshal-zou', name: '邹元帅讳', deity: '邹元帅', category: '雷部天罡', srcId: '57-1' },
  { id: 'marshal-gou', name: '苟元帅讳', deity: '苟元帅', category: '雷部天罡', srcId: '60-1' },
  { id: 'marshal-wen', name: '温元帅讳', deity: '温元帅', category: '雷部天罡', srcId: '61-1' },
  { id: 'marshal-yang', name: '杨元帅讳', deity: '杨元帅', category: '雷部天罡', srcId: '62-1' },
  { id: 'marshal-bi', name: '毕元帅讳', deity: '毕元帅', category: '雷部天罡', srcId: '63-1' },
  { id: 'marshal-he-64', name: '贺元帅讳', deity: '贺元帅', category: '雷部天罡', srcId: '64-1' },
  { id: 'marshal-qiu', name: '邱元帅讳', deity: '邱元帅', category: '雷部天罡', srcId: '65-1' },
  { id: 'marshal-wang', name: '王元帅讳', deity: '王元帅', category: '雷部天罡', srcId: '66-1' },
  { id: 'marshal-fang', name: '方元帅讳', deity: '方元帅', category: '雷部天罡', srcId: '67-1' },

  // 星斗五老：南斗六星 + 北斗其余六星 + 二十八宿
  { id: 'nandou-1', name: '南斗第一天府司命星君讳', deity: '南斗第一天府宫司命星君', category: '星斗五老', srcId: '13-1' },
  { id: 'nandou-2', name: '南斗第二天相司禄星君讳', deity: '南斗第二天相宫司禄星君', category: '星斗五老', srcId: '13-2' },
  { id: 'nandou-3', name: '南斗第三天梁延寿星君讳', deity: '南斗第三天梁宫延寿星君', category: '星斗五老', srcId: '13-3' },
  { id: 'nandou-4', name: '南斗第四天同益算星君讳', deity: '南斗第四天同宫益算星君', category: '星斗五老', srcId: '13-4' },
  { id: 'nandou-5', name: '南斗第五天枢度厄星君讳', deity: '南斗第五天枢宫度厄星君', category: '星斗五老', srcId: '13-5' },
  { id: 'nandou-6', name: '南斗第六天机上生星君讳', deity: '南斗第六天机宫上生星君', category: '星斗五老', srcId: '13-6' },
  { id: 'beidou-2', name: '北斗第二天璇巨门星君讳', deity: '北斗第二天璇巨门星君', category: '星斗五老', srcId: '14-2' },
  { id: 'beidou-3', name: '北斗第三天玑禄存星君讳', deity: '北斗第三天玑禄存星君', category: '星斗五老', srcId: '14-3' },
  { id: 'beidou-4', name: '北斗第四天权文曲星君讳', deity: '北斗第四天权文曲星君', category: '星斗五老', srcId: '14-4' },
  { id: 'beidou-5', name: '北斗第五玉衡廉贞星君讳', deity: '北斗第五玉衡廉贞星君', category: '星斗五老', srcId: '14-5' },
  { id: 'beidou-6', name: '北斗第六开阳武曲星君讳', deity: '北斗第六开阳武曲星君', category: '星斗五老', srcId: '14-6' },
  { id: 'beidou-7', name: '北斗第七摇光破军星君讳', deity: '北斗第七摇光破军星君', category: '星斗五老', srcId: '14-7' },
  { id: 'ershibaxiu', name: '二十八宿讳', deity: '二十八宿', category: '星斗五老', srcId: '23-1' },

  // 祖师仙真：葛/许天师 + 西王母 + 三官 + 五岳 + 钟馗 + 文昌 + 五路财神 + 妈祖
  { id: 'tianshi-ge', name: '葛天师讳', deity: '葛玄（葛天师）', category: '祖师仙真', srcId: '02-3' },
  { id: 'tianshi-xu', name: '许天师讳', deity: '许逊（许天师）', category: '祖师仙真', srcId: '02-4' },
  { id: 'xiwangmu', name: '西王母讳', deity: '西王母', category: '祖师仙真', srcId: '04-1' },
  { id: 'sanguan-tian', name: '天官讳', deity: '三官大帝·天官', category: '祖师仙真', srcId: '09-1' },
  { id: 'sanguan-di', name: '地官讳', deity: '三官大帝·地官', category: '祖师仙真', srcId: '09-2' },
  { id: 'sanguan-shui', name: '水官讳', deity: '三官大帝·水官', category: '祖师仙真', srcId: '09-3' },
  { id: 'wuyue-nan', name: '南岳讳', deity: '五岳·南岳', category: '祖师仙真', srcId: '11-1' },
  { id: 'wuyue-dong', name: '东岳讳', deity: '五岳·东岳', category: '祖师仙真', srcId: '11-2' },
  { id: 'wuyue-zhong', name: '中岳讳', deity: '五岳·中岳', category: '祖师仙真', srcId: '11-3' },
  { id: 'wuyue-xi', name: '西岳讳', deity: '五岳·西岳', category: '祖师仙真', srcId: '11-4' },
  { id: 'wuyue-bei', name: '北岳讳', deity: '五岳·北岳', category: '祖师仙真', srcId: '11-5' },
  { id: 'zhongkui', name: '钟馗讳', deity: '钟馗', category: '祖师仙真', srcId: '16-1' },
  { id: 'wenchang', name: '文昌讳', deity: '文昌帝君', category: '祖师仙真', srcId: '18-1' },
  { id: 'caishen-1', name: '五路财神讳（其一）', deity: '五路财神', category: '祖师仙真', srcId: '22-1' },
  { id: 'caishen-2', name: '五路财神讳（其二）', deity: '五路财神', category: '祖师仙真', srcId: '22-2' },
  { id: 'caishen-3', name: '中路财神赵公明讳', deity: '中路财神赵公明', category: '祖师仙真', srcId: '22-3' },
  { id: 'caishen-4', name: '五路财神讳（其四）', deity: '五路财神', category: '祖师仙真', srcId: '22-4' },
  { id: 'caishen-5', name: '五路财神讳（其五）', deity: '五路财神', category: '祖师仙真', srcId: '22-5' },
  { id: 'mazu', name: '妈祖讳', deity: '妈祖', category: '祖师仙真', srcId: '24-1' },
];

function main() {
  const res = JSON.parse(fs.readFileSync(path.join(FILES_DIR, 'result.json'), 'utf8')) as { entries: ResultItem[] };
  const bySrc = new Map(res.entries.map((r) => [r.id, r]));

  const huiziPath = path.join(HUIZI_DIR, 'huizi.json');
  const data = JSON.parse(fs.readFileSync(huiziPath, 'utf8')) as {
    说明?: string;
    categories: HuiziCategory[];
    entries: HuiziEntry[];
  };

  // Sanity check: ensure all 111 srcIds are covered
  const covered = new Set<string>();
  for (const rep of Object.values(EXISTING_REPLACEMENTS)) {
    covered.add(rep.srcId);
    for (const a of rep.altSrcs ?? []) covered.add(a.srcId);
  }
  for (const spec of NEW_ENTRIES) {
    covered.add(spec.srcId);
    for (const a of spec.altSrcs ?? []) covered.add(a.srcId);
  }
  const uncovered = res.entries.filter((r) => !covered.has(r.id)).map((r) => `${r.id}(${r.imgName})`);
  if (uncovered.length) {
    throw new Error(`以下条目未纳入映射：${uncovered.join(', ')}`);
  }

  let sameGlyphUpdated = 0;
  let replacedCount = 0;
  let untouchedCount = 0;

  // 1. Update existing entries
  const updatedExisting: HuiziEntry[] = data.entries.map((e) => {
    const rep = EXISTING_REPLACEMENTS[e.id];
    if (!rep) {
      untouchedCount++;
      return e;
    }
    const r = bySrc.get(rep.srcId);
    if (!r) throw new Error(`找不到源编号 ${rep.srcId}`);

    const gf = glyphFields(r, e.svg);
    if (rep.keepMetaIfSameGlyph) {
      sameGlyphUpdated++;
      const next: HuiziEntry = { ...e, ids: gf.ids, svg: gf.svg };
      if (gf.char) next.char = gf.char;
      return next;
    }

    replacedCount++;
    const next: HuiziEntry = {
      id: e.id,
      name: rep.rename ?? e.name,
      deity: rep.deity ?? e.deity,
      category: e.category,
      ...(gf.char ? { char: gf.char } : {}),
      ids: gf.ids,
      svg: gf.svg,
      glyph_source: gf.glyph_source,
      sources: REF_SOURCE,
    };
    if (rep.form && rep.altSrcs?.length) {
      next.form = rep.form;
      next.alt_forms = rep.altSrcs.map((a): HuiziAltForm => {
        const ar = bySrc.get(a.srcId);
        if (!ar) throw new Error(`找不到源编号 ${a.srcId}`);
        const agf = glyphFields(ar, `svg/${e.id}-${a.svgSuffix}.svg`);
        return {
          label: a.label,
          ...(agf.char ? { char: agf.char } : {}),
          ids: agf.ids,
          svg: agf.svg,
          glyph_source: agf.glyph_source,
        };
      });
    }
    return next;
  });

  // 2. Build new entries
  const existingIds = new Set(updatedExisting.map((e) => e.id));
  const addedEntries: HuiziEntry[] = NEW_ENTRIES.map((spec) => {
    if (existingIds.has(spec.id)) throw new Error(`新增 id 冲突：${spec.id}`);
    const r = bySrc.get(spec.srcId);
    if (!r) throw new Error(`找不到源编号 ${spec.srcId}`);
    const gf = glyphFields(r, `svg/${spec.id}.svg`);
    const entry: HuiziEntry = {
      id: spec.id,
      name: spec.name,
      deity: spec.deity,
      category: spec.category,
      ...(gf.char ? { char: gf.char } : {}),
      ids: gf.ids,
      svg: gf.svg,
      glyph_source: gf.glyph_source,
      sources: REF_SOURCE,
    };
    if (spec.form && spec.altSrcs?.length) {
      entry.form = spec.form;
      entry.alt_forms = spec.altSrcs.map((a): HuiziAltForm => {
        const ar = bySrc.get(a.srcId);
        if (!ar) throw new Error(`找不到源编号 ${a.srcId}`);
        const agf = glyphFields(ar, `svg/${spec.id}-${a.svgSuffix}.svg`);
        return {
          label: a.label,
          ...(agf.char ? { char: agf.char } : {}),
          ids: agf.ids,
          svg: agf.svg,
          glyph_source: agf.glyph_source,
        };
      });
    }
    return entry;
  });

  // 3. Group all entries in category order (existing first within each category, then newly added)
  const catOrder = data.categories.map((c) => c.name);
  const allEntries: HuiziEntry[] = [];
  for (const cat of catOrder) {
    for (const e of updatedExisting) if (e.category === cat) allEntries.push(e);
    for (const e of addedEntries) if (e.category === cat) allEntries.push(e);
  }

  data.entries = allEntries;
  fs.writeFileSync(huiziPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');

  const totalGlyphs = allEntries.reduce((s, e) => s + 1 + (e.alt_forms?.length ?? 0), 0);
  console.log(
    `Merged successfully!\n` +
      `  Covered source items: ${covered.size} / ${res.entries.length}\n` +
      `  Same-glyph SVG refreshed: ${sameGlyphUpdated}\n` +
      `  Existing wrong glyphs replaced: ${replacedCount}\n` +
      `  Untouched existing entries kept: ${untouchedCount}\n` +
      `  New entries added: ${addedEntries.length}\n` +
      `  Total entries in huizi.json: ${allEntries.length} (total glyphs incl. alt_forms: ${totalGlyphs})`,
  );
}

main();
