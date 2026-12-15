/**
 * 讳字（神仙讳字，如玉清讳「霐」= ⿱雨泓）候选：经文里所有雨字头的字，分 Unicode 已收的与组字式。
 *
 * 判断用三样东西：
 * - 字形：BabelStone IDS 里结构为 ⿱雨… 的字，加上 ⿱雨 开头的组字式；
 * - 常用与否：在 GB2312 或 Big5 常用字（第一级）里的算常用字（雲、雷、霄、霍…），一般是普通用法，
 *   只列它出现在讳文里的那几处（如「帝諱𩅺霍[⿱雨持]」的霍）；
 * - 上下文：落在 findHuizi 读出的讳文里的算「在讳文中」，神名线索取那一处初拟的神名；
 *   不在讳文里的，神名线索取前面四十字内最近的「諱」处。
 */
import fs from 'node:fs';
import { findHuizi } from './extract.js';

export interface VolumeLike {
  text_id: string;
  juan_no: number;
  raw: string;
}

export interface GlyphOccurrence {
  vol: VolumeLike;
  index: number;
  /** 卷内第几个候选讳字（从 1 起），与经、卷合起来作清单编号 */
  n: number;
  page: string;
  inHui: boolean;
  /** 最近的「諱」处初拟的神名 */
  name: string;
}

export interface GlyphCandidate {
  /** 字本身，或组字式（带方括号，如 [⿱雨杓]） */
  glyph: string;
  /** 结构式，如 ⿱雨泓 */
  ids: string;
  common: boolean;
  occurrences: GlyphOccurrence[];
}

/** 读 BabelStone IDS.TXT：字 → 雨字头下面的部分（只收结构为 ⿱雨… 的） */
export function loadRainChars(idsTxt: string): Map<string, string> {
  const rain = new Map<string, string>();
  if (!fs.existsSync(idsTxt)) return rain;
  for (const line of fs.readFileSync(idsTxt, 'utf8').split(/\r?\n/)) {
    if (line.startsWith('#')) continue;
    const [, ch, ...seqs] = line.split('\t');
    const ids = seqs.map((s) => s.replace(/^\^|\$.*$/g, '')).find((s) => s.startsWith('⿱雨'));
    if (ch && ids) rain.set(ch, ids);
  }
  return rain;
}

export { commonChars } from '../../src/common-chars.js';

const PAGE = /\[(?:页|頁):([^\]]*)\]/g;
/** 「諱」之后多远以内算讳文 */
const HUI_WINDOW = 40;

export function findRainGlyphs(vols: VolumeLike[], rain: Map<string, string>, common: Set<string>): GlyphCandidate[] {
  const out = new Map<string, GlyphCandidate>();
  for (const vol of vols) {
    const pages = [...vol.raw.matchAll(PAGE)].map((m) => ({ at: m.index!, page: m[1] }));
    const huis = findHuizi(vol.raw)
      .filter((h) => h.kind !== '一般词义')
      .map((h) => {
        // 讳文在 raw 里的范围（讳文是去掉页码后的，按原文找回来）
        const at = h.hui ? vol.raw.indexOf(h.hui, h.index) : -1;
        return { ...h, from: at >= 0 && at - h.index < 60 ? at : -1, to: at >= 0 && at - h.index < 60 ? at + h.hui.length : -1 };
      });
    let n = 0;
    for (const m of vol.raw.matchAll(/\[⿱雨[^[\]]*\]|[\p{Script=Han}]/gu)) {
      const g = m[0];
      const ids = g.startsWith('[') ? g.slice(1, -1) : rain.get(g);
      if (!ids) continue;
      const i = m.index!;
      const inside = huis.find((h) => h.from <= i && i < h.to);
      const near = inside ?? huis.filter((h) => h.index < i && i - h.index <= HUI_WINDOW).pop();
      const isCommon = !g.startsWith('[') && common.has(g);
      // 常用字只记在讳文里的
      if (isCommon && !inside) continue;
      n++;
      let page = '';
      for (const p of pages) if (p.at < i) page = p.page;
      const c = out.get(g) ?? { glyph: g, ids, common: isCommon, occurrences: [] };
      c.occurrences.push({ vol, index: i, n, page, inHui: !!inside, name: near?.name ?? '' });
      out.set(g, c);
    }
  }
  return [...out.values()];
}
