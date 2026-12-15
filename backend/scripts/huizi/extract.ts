/**
 * 从经文标记文本里找出「諱」字处，初拟神名、姓、讳、字，并初判类别。
 * 供 `npm run gaps` 生成讳字候选清单；以后建讳字库时，核对过的清单与这里的初拟结果一起用。
 *
 * 只是初拟：连写的讳录（「崑崙君諱明五色君諱嵩」）分不出讳与下一位神名，传记里的人名讳与神讳也只能按词形大致分开，
 * 都要人工核对。
 */

export type HuiziKind = '名讳' | '字形' | '隐去' | '标题' | '人名' | '一般词义';

export interface HuiziHit {
  /** 卷内第几个「諱」（从 1 起，一般词义也计数），与经、卷合起来作清单编号 */
  n: number;
  /** 「諱」在 raw 中的位置 */
  index: number;
  kind: HuiziKind;
  /** 原书页：最近的 [页:…] 标记 */
  page: string;
  name: string;
  xing: string;
  /** 讳（初拟）；标题式（「[偈:內諱]」后另起一行）取下一行 */
  hui: string;
  zi: string;
  /** 需人工留意的情形 */
  flags: string[];
}

const PAGE = /\[(?:页|頁):([^\]]*)\]/g;
const PUA = '\\u{E000}-\\u{F8FF}\\u{F0000}-\\u{10FFFD}';
/** 一个字：组字式、[缺]、外字（私用区）、□ ⬤ ▲ 也各算一个 */
const UNIT = new RegExp(`^(?:\\[[⿰-⿿㇯][^[\\]]*\\]|\\[缺\\]|[${PUA}]|[\\p{Script=Han}□⬤▲])`, 'u');
/** 打不出、要看原书的：组字式、[缺]、外字、□、⬤（▲ 是原书隐去，另算） */
const UNENCODABLE = new RegExp(`\\[[⿰-⿿㇯][^[\\]]*\\]|\\[缺\\]|[${PUA}]|[□⬤]`, 'u');
/** 讳文里一连串的隐去、缺字、组字式不受字数限制 */
const ODD = /^(?:\[[⿰-⿿㇯][^[\]]*\]|\[缺\]|[▲□⬤])/;
/** 讳文后面常接的字，读到就停（「諱曜靈字…」「姓王諱褒衣九色…」「諱智清不知何許人」） */
const STOP = /^[字號号衣頭头形治主侍養养在者也乃乗乘冠服身長长年居卽即歸归姓諱曰不]/;

/** 去掉页码标记（只用于「諱」前后的小窗口） */
const noPages = (s: string) => s.replace(PAGE, '');

/** 一般词义：忌諱、避諱、不諱、廟諱、名諱、諱言，以及直音的「喙音諱」 */
const isGeneric = (before: string, after: string) => /(?:[忌避犯廟]|不|[无無]所|名|[^內内隱隐祕秘]音)$/.test(before) || /^[言疾飾莫]/.test(after);

/** 人名讳：传记里的「先生諱坦」「張天師諱道陵」「帝父諱毅」「第二十六代諱嗣宗」 */
const isPerson = (name: string) => /(?:先生|處士|処士|居士|翁|考|妣|[伯叔祖帝]父|^父|師|代)$/.test(name);

/** 神名常见的收尾：讳录连写时据此把「影元白君」断成讳「影」、下一位「元白君」 */
const TITLE_END = /(?:君|帝|王|神|人|母|女|官|將|将|帥|帅|夫人|使者|童子)$/;
/** 连写的一段（上一个「諱」与下一个「諱」之间）断成讳与下一位神名：神名以 TITLE_END 收尾时，按一字讳断开 */
const splitChain = (seg: string) => {
  const chars = seg.match(new RegExp(UNIT.source.slice(1), 'gu')) ?? [];
  return chars.length >= 3 && TITLE_END.test(seg) ? { hui: chars[0], next: chars.slice(1).join('') } : null;
};

/** 从开头读讳（或字）：读到 STOP 里的字、标点、空白、标记为止，最多 max 个字 */
function readUnits(s: string, max: number) {
  let i = 0;
  let units = 0;
  for (;;) {
    const rest = s.slice(i);
    if (units > 0 && STOP.test(rest)) break;
    const m = rest.match(UNIT);
    if (!m || (units >= max && !ODD.test(rest))) break;
    i += m[0].length;
    units++;
  }
  const rest = s.slice(i);
  // 读满了字数、后面还是字：讳文到哪里为止拿不准
  const open = units >= max && UNIT.test(rest) && !STOP.test(rest);
  return { text: s.slice(0, i), stop: rest.slice(0, 1), units, open };
}

export function findHuizi(raw: string): HuiziHit[] {
  const hits: HuiziHit[] = [];
  const pages = [...raw.matchAll(PAGE)].map((m) => ({ at: m.index!, page: m[1] }));
  let n = 0;
  for (const m of raw.matchAll(/諱/g)) {
    n++;
    const i = m.index!;
    const before = noPages(raw.slice(Math.max(0, i - 80), i));
    const after = noPages(raw.slice(i + 1, i + 200));
    let page = '';
    for (const p of pages) if (p.at < i) page = p.page;
    const flags: string[] = [];

    // 神名、姓：取「諱」前到最近的断句处或标记
    let tail = before.split(/[\n[\]〔〕。，、；：:　 ．·()（）]/).pop() ?? '';
    if (tail.includes('諱')) {
      // 「…君諱明五色君諱嵩」：前一条的讳与本条神名连写
      const seg = tail.slice(tail.lastIndexOf('諱') + 1);
      const sp = splitChain(seg);
      tail = sp ? sp.next : seg;
      flags.push(sp ? '讳录连写，按一字讳断开' : '神名与前一条的讳连写');
    }
    let name = tail.slice(-12);
    let xing = '';
    const sx = name.match(/^(.*?)姓(.{0,3})$/);
    if (sx) {
      [, name, xing] = sx;
      if (!xing) flags.push('只有「姓」字，姓空缺');
    }

    const base = { n, index: i, page, name, xing, flags };
    if (isGeneric(before, after)) {
      hits.push({ ...base, kind: '一般词义', hui: '', zi: '' });
      continue;
    }

    let hui = '';
    let zi = '';
    let heading = false;
    const body = after.replace(/^[曰：:　]+/, '');
    if (/^[\]\n〕]/.test(after) || !body) {
      // 标题式：「[偈:內諱]」「開道幡首書上帝諱]」。讳文若有，在下一行：
      // 短（十六字以内）、自己不带「諱」的才算；长的是正文，带「諱」的是下一条
      heading = true;
      const next = after.includes('\n') ? after.slice(after.indexOf('\n') + 1).split('\n')[0] : '';
      if (/^\[(?:图|圖):/.test(next)) hui = '（图）';
      else if (next && !/^\[(?:偈|题|題|注|疏|校|字)/.test(next) && !next.includes('諱')) {
        // 满是缺字、组字式的行（符讳的录文）可以长些
        const len = [...next.replace(/\[[^\]]*\]/g, '□')].length;
        if (len <= 16 || (len <= 48 && UNENCODABLE.test(next))) hui = next;
      }
    } else {
      const r = readUnits(body, 4);
      hui = r.text;
      if (!hui) flags.push('未读出讳文');
      else if (r.stop === '諱' && r.units > 1) {
        const sp = splitChain(hui);
        if (sp) hui = sp.hui ?? hui;
        else flags.push('讳与下一条神名连写，需断开');
      }
      else if (r.open) flags.push('讳文止于何处待定');
      if (r.stop === '字') zi = readUnits(body.slice(r.text.length + 1), 4).text;
    }

    let kind: HuiziKind;
    if (UNENCODABLE.test(hui) || hui.includes('（图）')) kind = '字形';
    else if (hui.includes('▲')) kind = '隐去';
    else if (heading) kind = '标题';
    else if (isPerson(name)) kind = '人名';
    else kind = '名讳';
    hits.push({ ...base, kind, hui, zi });
  }
  return hits;
}
