/**
 * 漢籍リポジトリ（Kanseki Repository，https://github.com/kanripo）道部 KR5 → 数据规范目录格式。
 *
 * 原数据（mandoku 格式）要点与对应关系：
 *   #+TITLE / #+PROPERTY …        文件头 → 丢弃（BASEEDITION、WITNESS 读入元数据）
 *   <md:KR5a0001_HFL_001-016b>    底本（涵芬楼本等）页码 → [页:1-16b]
 *   <pb:KR5a0002_HFL_001-001a>    与 BASEEDITION 同一版本（涵芬楼、四库、四部丛刊）的页码 → [页:1-1a]（卷中已有 <md:> 时不取，免得重复）
 *   <pb:…> / <PB …>               其他版本（三家本 SJB 等校本）页码 → 丢弃
 *   ¶                             底本原行的换行 → 去掉；段落由「短行」与缩进变化推断
 *   行首全角空格（低格）          1 格 → 整段注 [注:…]（等长四至七字句以空格隔开的韵文 → [偈:…]）；2 格的单行短句 → [题2:…]（一连三行以上的是列表 → [偈:…]）；≥3 格 → 每行一句 [偈:…]
 *   * / ** / ***                  org 标题 → 与经名相同则丢弃；** → [题:]；*** 及以下 → [题2:]
 *   @fw…                          书口、卷首题等版面文字 → 丢弃（保留其中的页码）
 *   (…)                           小字 → 正文中为夹注 [注:…]；在注、题、偈中改为〔…〕（不是标点，无标点的经也可用）
 *   {原字:规范字}                  异体规范化 → 保留原字
 *   卷首题、卷末题、撰者题署、卷首前的帙号目次等 → 丢弃并计入转换报告
 *
 * 双行小注：原数据绝大多数已用括号标出（转为 [注:…]）；未标出的只占极少数，多在表格、符图说明、名录中（摸底见 ROADMAP「双行小注摸底」）。
 */
import { foldVariants } from '../../src/variants.js';

/* ---------- 目录 ---------- */

export interface CatalogEntry {
  kr: string; // KR5a0001
  sub: string; // a–j
  raw: string; // 經名-朝代-作者
  lei: string | null; // 十二類（繁體）
  props: Record<string, string>;
}

/** 解析 KR-Catalog 的 KR5x.txt（org 格式） */
export function parseCatalog(text: string, sub: string): CatalogEntry[] {
  const out: CatalogEntry[] = [];
  let lei: string | null = null;
  let cur: CatalogEntry | null = null;
  for (const line of text.split(/\r?\n/)) {
    const c = line.match(/^#\s*\*\*\s+\S+\s+(\S+類)/);
    if (c) lei = c[1];
    const m = line.match(/^\*\*\* (KR5\w\d{4}) (.*)$/);
    if (m) {
      cur = { kr: m[1], sub, raw: m[2].trim(), lei, props: {} };
      out.push(cur);
      continue;
    }
    if (/^\*{1,2} /.test(line)) cur = null; // 进入新的部类
    const p = line.match(/^:([A-Za-z_]+):\s*(.*)$/);
    if (cur && p && p[1] !== 'PROPERTIES' && p[1] !== 'END') cur.props[p[1]] = p[2].trim();
  }
  return out;
}

const BU: Record<string, { collection: string; bu: string | null }> = {
  a: { collection: '正统道藏', bu: '洞真部' },
  b: { collection: '正统道藏', bu: '洞玄部' },
  c: { collection: '正统道藏', bu: '洞神部' },
  d: { collection: '正统道藏', bu: '太玄部' },
  e: { collection: '正统道藏', bu: '太平部' },
  f: { collection: '正统道藏', bu: '太清部' },
  g: { collection: '正统道藏', bu: '正一部' },
  h: { collection: '万历续道藏', bu: '续道藏' },
  i: { collection: '其他', bu: null }, // 清代道教文獻
  j: { collection: '其他', bu: null }, // 敦煌道教文獻
};
const SUB_NOTE: Record<string, string> = { i: '清代道教文献（漢籍リポジトリ KR5i）', j: '敦煌道教文献（漢籍リポジトリ KR5j）' };

const LEI: Record<string, string> = {
  本文類: '本文类', 神符類: '神符类', 玉訣類: '玉诀类', 靈圖類: '灵图类', 譜錄類: '谱录类', 譜籙類: '谱录类',
  戒律類: '戒律类', 威儀類: '威仪类', 方法類: '方法类', 眾術類: '众术类', 記傳類: '记传类', 讚頌類: '赞颂类', 表奏類: '表奏类',
};

const BASE_EDITIONS: Record<string, string> = {
  HFL: '涵芬楼影印本正统道藏',
  WYG: '文渊阁四库全书',
  SBCK: '四部丛刊',
  'CK-KZ': '重刊道藏辑要',
};
export const baseEditionName = (code?: string) => (code ? (BASE_EDITIONS[code] ?? code) : '未注明');

/** 朝代 / 年代 → 数据规范的 10 档粗分 */
export function coarseEra(dynasty?: string, date?: string): string {
  const d = dynasty ?? '';
  const table: [RegExp, string][] = [
    [/^(南朝|北朝)/, '魏晋南北朝'], // 「南朝宋」「北朝齐」：先认南北朝，免得「宋」被当成赵宋
    [/清/, '清'],
    [/明/, '明'],
    [/金|元/, '金元'],
    [/宋/, '宋'],
    [/隋|唐|五代|南唐|前蜀|後蜀/, '隋唐五代'],
    [/晉|晋|六朝|南北朝|梁|陳|齊|魏/, '魏晋南北朝'],
    [/漢|汉|秦/, '秦汉'],
    [/周|春秋|[戰戦][國国]|先秦/, '先秦'], // 目录中有「戦國」（日文字形）
  ];
  for (const [re, era] of table) if (re.test(d)) return era;
  const y = Number((date ?? d).match(/-?\d{3,4}/)?.[0]);
  if (Number.isFinite(y) && y !== 0) {
    if (y < -221) return '先秦';
    if (y < 220) return '秦汉';
    if (y < 581) return '魏晋南北朝';
    if (y < 960) return '隋唐五代';
    if (y < 1279) return '宋';
    if (y < 1368) return '金元';
    if (y < 1644) return '明';
    if (y < 1912) return '清';
    return '民国';
  }
  return '不详';
}

export interface TextMetaOut {
  id: string;
  dz_no?: number;
  title: string;
  collection: string;
  bu: string | null;
  lei: string | null;
  authors: { name: string; role: string; dynasty?: string }[];
  dynasty: string;
  notes: string[];
}

/**
 * 目录条目 → 编号与元数据。
 * DZ 栏取第一个形如 DZ0263 / DZ0263a 的编号；带括号的（存疑）、xx、缺失时改用 KR 编号；已被占用时也改用 KR 编号。
 */
export function mapEntry(e: CatalogEntry, usedIds: Set<string>): TextMetaOut {
  const notes: string[] = [];
  const dzRaw = e.props.DZ ?? '';
  const m = dzRaw.match(/^\s*DZ(\d{4})([a-z]?)/);
  let id = e.kr.toUpperCase();
  let dz_no: number | undefined;
  if (m) {
    const cand = `DZ${m[1]}${m[2].toUpperCase()}`;
    if (!usedIds.has(cand)) {
      id = cand;
      dz_no = Number(m[1]);
    } else notes.push(`目录中 DZ 编号 ${cand} 已被其他文献使用，改用漢籍リポジトリ编号`);
    if (/,|\.\d/.test(dzRaw)) notes.push(`目录 DZ 栏为「${dzRaw}」，取第一个编号`);
  } else if (dzRaw) {
    notes.push(`目录 DZ 栏为「${dzRaw}」（存疑或缺失），改用漢籍リポジトリ编号`);
  }
  usedIds.add(id);

  const [rawTitle, dyn, author] = e.raw.replace(/-+$/, '').split('-').concat(['', '']);
  // 漢籍リポジトリ用「(一)」「(二)」区分同名文献；本站以编号区分，经名中去掉
  const title = rawTitle.replace(/[(（][一二三四五六七八九十]+[)）]$/, '');
  const map = BU[e.sub] ?? { collection: '其他', bu: null };
  const lei = map.bu && ['洞真部', '洞玄部', '洞神部'].includes(map.bu) ? (e.lei ? (LEI[e.lei] ?? null) : null) : null;
  const dynasty = e.props.DYNASTY || dyn || '';
  const isComm = /[註注疏解義訓箋]/.test(title.slice(-6));
  const authors = author?.trim()
    ? [{ name: author.trim(), role: isComm ? '注' : '撰', ...(dynasty && !/\d/.test(dynasty) ? { dynasty } : {}) }]
    : [];
  if (SUB_NOTE[e.sub]) notes.push(SUB_NOTE[e.sub]);
  if (e.props.ZHDZ) notes.push(`中华道藏位置 ${e.props.ZHDZ}`);
  return {
    id,
    ...(dz_no !== undefined ? { dz_no } : {}),
    title: title.trim(),
    collection: map.collection,
    bu: map.bu,
    lei,
    authors,
    dynasty: coarseEra(dynasty, e.props.DATE),
    notes,
  };
}

/* ---------- 正文 ---------- */

type Tok =
  | { t: 'ch'; c: string }
  | { t: 'lb' }
  | { t: 'page'; v: string }
  | { t: 'no' }
  | { t: 'nc' }
  | { t: 'phys'; indent: number }
  | { t: 'head'; level: number; text: string; juan?: boolean };

type Inl = string | { page: string } | { note: Inl[] };

interface Para {
  kind: 'para' | 'head';
  indent: number;
  /** 写满一整行（到底本行尾）、行内没有空格的行数：散文折行的标志 */
  fullLines?: number;
  /** 低三格以上接行时的断行位置：[inl 下标, 该处文字的长度]（-1 表示断在这个元素之后） */
  cuts?: [number, number][];
  level?: number;
  /** 文件中途的分卷标题（:JUAN: 后的 #…#）：保留为标题，不当作卷首题丢弃 */
  juan?: boolean;
  inl: Inl[];
  hflLines: number;
}

export interface VolumeStats {
  paragraphs: number;
  notesBlock: number;
  notesInline: number;
  headings: number;
  verses: number;
  pages: number;
  droppedTitle: number;
  droppedFront: number;
  droppedAuthor: number;
  /** 同卷多篇时保留为标题的篇首经名行 */
  sectionTitles: number;
  unbalanced: number;
  lineWidth: number;
  /** 低三格以上写满接行、但没有合并（拆回逐行）的：接了几行、为什么不合并、原文（供人工确认，见 convert.ts --dump-split） */
  splitBack?: { lines: number; reason: '只接两行' | '含长小注'; text: string }[];
}

const FW = '　';
const CN = '[〇一二三四五六七八九十百千零上中下]+';
/** 卷首 / 卷末题的尾部：卷上、卷之一、卷第三終、竟……，可再带帙号（千字文一字 + 数字，如「慕一」「傷一」） */
const VOL_TAIL = new RegExp(`((卷|巻|卷之|巻之|卷第|巻第|第)${CN}([卷巻])?(終|竟|畢)?|終|竟|同[卷巻])([\\u4e00-\\u9fff][一二三四五六七八九十]{1,3})?$`);
/** 只有帙号（千字文一字 + 数字），如「太上養生胎息氣經盡四」 */
const ZHI_HAO = new RegExp(`^[\u4e00-\u9fff][一二三四五六七八九十]{1,3}$`);
/** 卷内小标题：「體道章第一」「玉宸大道品」「序」等 */
const HEADING_LIKE = new RegExp(`(第${CN}|[章品篇序訣頌]|${CN}章)$`);
const AUTHOR_LINE = /^.{2,18}(註|注|譔|撰|述|集|編|纂|輯|校|著|傳|解|疏|述註|集註|上進|奉勑撰|奉敕撰|釋文|音義|音|校定|校正)$/;

/**
 * 源文件组字式统一表：同一个字在源文件里有几种写法（或用了 IDS 无法表达的「+」）时，
 * 按源文件原样的写法（方括号内）指定统一的 IDS。每条须核对过底本影印。
 */
export const KANRIPO_IDS_ALIASES: Readonly<Record<string, string>> = {
  // 太公陰符經卷二 十二神表「未」位的符号字：宀、日、夰上下相叠（重刊道藏輯要本卷二 4b、7b、8a，已核影印）
  '宴-女+夰': '⿱宀昦',
  '(宴-女)/(大/(介-人))': '⿱宀昦',
  '(宴-女)/大/(介-人)': '⿱宀昦',
  // 列子 卷三 周穆王「[齊above合]𠜦為右」，全库唯一英文方位关键词组字式，已据 DZ0298/DZ0668/DZ0729/DZ0731/DZ0732/DZ0783 核定
  '齊above合': '𧮼',
};

/**
 * 字阵卷：底本把一段文字按图形排开（每节一块，读起来像乱序），转换时照原行排成 [阵:…]。
 * 按 KR 编号列出卷号（源文件名末三位）；只对列出的卷启用，避免把名号、符名列表误判成字阵。
 */
export const KANRIPO_GRID_VOLUMES: Readonly<Record<string, readonly string[]>> = {
  KR5i0056: ['003', '004'], // 天仙金丹心法 卷三、卷四：每节「图文」与讚、詩
};

/**
 * 漢籍リポジトリ的组字式 → Unicode 表意文字描述序列（IDS，数据规范 §8）：
 *   A*B 左右（⿰，三个部件 ⿲）、A/B 上下（⿱，三个部件 ⿳）、A-B 减去部件（㇯）、括号分组；
 *   优先级：减号最高，其次左右，上下最低（如 [禾*嵗-丿] = 禾 + （嵗 减 丿））。
 * 「+」「@」等 IDS 无法表达的写法返回 null（按缺字处理）。
 */
export function kanripoIds(expr: string): string | null {
  const cs = [...expr];
  let i = 0;
  const OPS = new Set(['*', '/', '-', '+', '(', ')']);
  const atom = (): string | null => {
    const c = cs[i];
    if (c === undefined) return null;
    if (c === '(') {
      i++;
      const v = vert();
      if (cs[i] !== ')') return null;
      i++;
      return v;
    }
    if (OPS.has(c) || !/\p{Script=Han}|[⺀-⻿⼀-⿕㇀-㇣ㄅ-ㄩ]/u.test(c)) return null;
    i++;
    return c;
  };
  const minus = (): string | null => {
    let a = atom();
    while (a !== null && cs[i] === '-') {
      i++;
      const b = atom();
      a = b === null ? null : `㇯${a}${b}`;
    }
    return cs[i] === '+' ? null : a;
  };
  const join = (op: string, two: string, three: string, next: () => string | null) => (): string | null => {
    const parts = [next()];
    while (parts.at(-1) !== null && cs[i] === op) {
      i++;
      parts.push(next());
    }
    if (parts.some((p) => p === null)) return null;
    if (parts.length === 1) return parts[0];
    if (parts.length === 3) return three + parts.join('');
    return parts.slice(0, -1).reduceRight((acc, p) => two + p + acc, parts.at(-1)!);
  };
  const horiz = join('*', '⿰', '⿲', minus);
  const vert: () => string | null = join('/', '⿱', '⿳', horiz);
  const out = vert();
  return out !== null && i === cs.length && [...out].length > 1 ? out : null;
}

/** 编辑距离（按码位） */
function editDistance(a: string[], b: string[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** 收为 [页:] 的 <pb:> 版本：有影印本可对照的底本（CHANT 等电子底本的页码对不上任何印本，不收） */
const PAGE_EDITIONS = new Set(['HFL', 'WYG', 'SBCK']);

/** 页码标记 → 标签：KR5a0001_HFL_001-016b → 1-16b */
function pageLabel(id: string): string {
  const m = id.match(/_([0-9]+)-([0-9]+)([a-z]?)$/);
  return m ? `${Number(m[1])}-${Number(m[2])}${m[3]}` : id.replace(/^.*_/, '');
}

function tokenize(
  text: string,
  idsToChar?: ReadonlyMap<string, string>,
  composites?: ReadonlyMap<string, string>
): { toks: Tok[]; base?: string; witness?: string; title?: string; fwTitles: number } {
  const toks: Tok[] = [];
  let base: string | undefined;
  let witness: string | undefined;
  let title: string | undefined;
  let fwTitles = 0;
  // 卷首文件开头混进的末卷末叶叶码（如 KR5a0247 的 005-012b，紧接着就是 000-001a）：去掉，不然打开卷首先翻到全书最后一叶
  text = text.replace(/(?<=^(?:#.*\s+|\s)*[¶\s]*)<md:\w+_\d*[1-9]\d*-\d+[ab]>(?=(?:[¶\s]|<pb:[^>]*>)*<md:\w+_0+-0*1a>)/, '');
  // 卷中有 <md:>（底本页码）就只取 <md:>；否则取与 BASEEDITION 同一版本的 <pb:>（BASEEDITION 在文件头，先于正文读到）
  // 例外：<md:> 是别的版本（四部丛刊），卷中另有涵芬楼 <pb:> 的（KR5c0048、49、51、65）取涵芬楼：书影是三家本（缩印涵芬楼本），叶码要同一套
  const preferHfl = /^<pb:\w+_HFL_/m.test(text) && !/<md:\w+_HFL_/.test(text.replace(/^#.*$/gm, ''));
  const hasMd = !preferHfl && text.includes('<md:');
  /** 页码标记的 id（KR5a0002_HFL_001-001a）；不收的返回 null */
  const pageId = (tag: string): string | null => {
    const m = tag.match(/^<(md|pb):([^>]+)>$/);
    if (!m) return null;
    if (m[1] === 'md') return preferHfl ? null : m[2];
    // 文件头没写 BASEEDITION 的（KR5d0085、KR5g0020）：正文标的是涵芬楼叶码就按涵芬楼收
    const ed = preferHfl ? 'HFL' : (base ?? 'HFL');
    if (hasMd || !PAGE_EDITIONS.has(ed)) return null;
    return m[2].match(/^KR5\w+?_([A-Z][A-Z-]*)_/)?.[1] === ed ? m[2] : null;
  };
  const pagesIn = (s: string) => {
    for (const m of s.matchAll(/<(?:md|pb):[^>]+>/g)) {
      const id = pageId(m[0]);
      if (id) toks.push({ t: 'page', v: pageLabel(id) });
    }
  };
  const scan = (s: string) => {
    for (let i = 0; i < s.length; ) {
      const rest = s.slice(i);
      const tag = rest.match(/^<[^>]*>/);
      const pid = tag && pageId(tag[0]);
      if (pid) {
        toks.push({ t: 'page', v: pageLabel(pid) });
        i += tag[0].length;
        continue;
      }
      const other = rest.match(/^<[^>]*>/);
      if (other) {
        i += other[0].length; // <pb:…>、<PB …> 等校本页码
        continue;
      }
      // 外字实体（&KR1234;）：Unicode 未收的字，原数据以编号引用字图，按缺字处理
      const gaiji = rest.match(/^&KR\d+;/);
      if (gaiji) {
        toks.push({ t: 'ch', c: MISSING });
        i += gaiji[0].length;
        continue;
      }
      // 组字式（如 [車*莫]）：转为 IDS，无法表达的按缺字处理；方括号在输出时才写出（见 esc）
      const comp = rest.match(/^\[([^[\]\r\n]{1,30})\]/);
      if (comp) {
        // 先查统一表，再按 IDS 规则转换；含「+」「@」等表达不了的，查组字式对照表（composites.tsv），都没有才按缺字处理
        const ids = KANRIPO_IDS_ALIASES[comp[1]] ?? kanripoIds(comp[1]);
        const mapped = ids ? `[${ids}]` : composites?.get(comp[1]);
        let c = MISSING;
        if (mapped?.startsWith('[') && mapped.endsWith(']')) {
          const inner = mapped.slice(1, -1);
          // 已认定为现成字的组字式（docs/gaps 认字清单的「认定字」列）直接换成该字
          c = idsToChar?.get(inner) ?? `${IDS_OPEN}${inner}${IDS_CLOSE}`;
        } else if (mapped) c = mapped; // 现成的字或符号
        toks.push({ t: 'ch', c });
        i += comp[0].length;
        continue;
      }
      // 意义不明的行内标记（如 :i:），丢弃
      const mark = rest.match(/^:[a-z]:/);
      if (mark) {
        i += mark[0].length;
        continue;
      }
      // 含假名的全角括注是录入者的日文按语（如「（YP_Zは無し）」），不是原文，丢弃
      const jaNote = rest.match(/^（[^（）]*[぀-ヿ][^（）]*）/);
      if (jaNote) {
        i += jaNote[0].length;
        continue;
      }
      const variant = rest.match(/^\{([^:{}]+):[^{}]*\}/);
      if (variant) {
        for (const c of variant[1]) toks.push({ t: 'ch', c });
        i += variant[0].length;
        continue;
      }
      const ch = String.fromCodePoint(s.codePointAt(i)!);
      i += ch.length;
      if (ch === '¶') toks.push({ t: 'lb' });
      else if (ch === '(') toks.push({ t: 'no' });
      else if (ch === ')') toks.push({ t: 'nc' });
      else if (ch === '/') continue; // 双行小注的分栏处（右行 / 左行），合并为一行
      else if (ch === ' ' || ch === '\t' || ch === '\r') continue;
      // 私用区字符（原数据个别未能对应标准字的字）：无法确认字形，按缺字处理
      else if (isPrivateUse(ch)) toks.push({ t: 'ch', c: MISSING });
      else toks.push({ t: 'ch', c: ch });
    }
  };
  // Windows 上 git 检出时会把换行改成 CRLF，一律按 \r?\n 切分
  let juanNext = false;
  for (let line of text.split(/\r?\n/)) {
    // org 属性行（:JUAN:、:PROPERTIES:、:END: 等）；:JUAN: 表示文件中途另起一卷，下一行 #…# 为该卷卷首题
    const prop = line.match(/^:([A-Z_]+):/);
    if (prop) {
      if (prop[1] === 'JUAN') juanNext = true;
      continue;
    }
    const jt = juanNext ? line.match(/^#(.+)#\s*$/) : null;
    juanNext = false;
    if (jt) {
      // 去掉尾部帙号（如「  形四」）
      const clean = jt[1].replace(/<[^>]*>/g, '').trim().replace(/[\s　]{2,}\S{1,4}$/, '').replace(/[\s　]+/g, FW);
      toks.push({ t: 'head', level: 1, text: clean, juan: true });
      continue;
    }
    if (line.startsWith('#')) {
      const p = line.match(/^#\+(?:PROPERTY:\s*)?(\w+):?\s+(.*)$/);
      if (p?.[1] === 'BASEEDITION') base = p[2].trim();
      if (p?.[1] === 'WITNESS') witness = p[2].trim();
      if (p?.[1] === 'TITLE') title = p[2].trim();
      continue;
    }
    if (line.startsWith('@')) {
      pagesIn(line);
      if (VOL_TAIL.test(line.replace(/<[^>]*>|¶|[\s　]/g, ''))) fwTitles++; // 书口里的卷首题
      continue;
    }
    const h = line.match(/^(\*+)\s+(.*)$/);
    if (h) {
      const [headText, ...after] = h[2].split('¶');
      const clean = headText.replace(/<[^>]*>/g, '').replace(/[()]/g, '').replace(/^[\s　]+|[\s　]+$/g, '').replace(/　+/g, FW);
      // 标题行里的页码：标题文字之前的算在标题前（该叶从标题起），之后的算在标题后
      const lead = headText.match(/^(?:[\s　]*<[^>]*>)*/)![0];
      pagesIn(lead);
      toks.push({ t: 'head', level: h[1].length, text: clean });
      pagesIn(headText.slice(lead.length) + after.join(''));
      continue;
    }
    if (!line.trim()) continue;
    // 校本《重刊道藏輯要》每页开头、四库全书每卷开头的版名，单独成行
    if (/^[\s　]*(重[刊刋]道藏輯要|欽定四庫全書([\s　]+[經史子集]部\S*)?)[\s　]*(¶[\s　]*)?$/.test(line)) continue;
    line = line.replace(/^([\s　]*)重[刊刋]道藏輯要[\s　]*(?=[^\s　¶<])/, '$1'); // 版名与经名连写在同一行
    const ind = line.match(/^　*/)![0].length;
    const physAt = toks.length;
    toks.push({ t: 'phys', indent: ind });
    const from = toks.length;
    scan(line.slice(ind));
    // 只有页码等标记、没有文字的行（如 <pb:…>¶）：既不是原书空行，也不代表缩进变化——
    // 去掉其中的换行与「新行」记号，以免把段落、注文断开
    if (!toks.slice(from).some((t) => t.t === 'ch')) {
      for (let k = toks.length - 1; k >= from; k--) if (toks[k].t === 'lb') toks.splice(k, 1);
      toks.splice(physAt, 1);
    }
  }
  return { toks, base, witness, title, fwTitles };
}

/** 底本每行格数（小注两字一格）：取正文（不低格）行长的众数，缺省 17（正统道藏常见行款） */
function lineWidth(toks: Tok[]): number {
  const counts = new Map<number, number>();
  let indent = 0;
  let start = 0;
  let len = 0;
  let depth = 0;
  for (const tk of toks) {
    if (tk.t === 'phys') indent = tk.indent;
    else if (tk.t === 'no') depth++;
    else if (tk.t === 'nc') depth = Math.max(0, depth - 1);
    else if (tk.t === 'ch') {
      if (len === 0) start = indent;
      len += depth ? 0.5 : 1; // 与段落推断一致：双行小注两字占一格
    } else if (tk.t === 'lb') {
      const cells = Math.round(len);
      if (start === 0 && cells >= 10) counts.set(cells, (counts.get(cells) ?? 0) + 1);
      len = 0;
    }
  }
  let best = 17;
  let n = 0;
  for (const [l, c] of counts) if (c > n) [best, n] = [l, c];
  return best;
}

/**
 * 按经确认的行类型（docs/gaps/7-行类型待确认.csv，见 ./line-decisions.ts）：
 * fold「合并」低格折行一律合成一句，「合并两行」只合并只接两行的；pairs「列表」两行连着的低两格短句作偈（像篇名的仍作小标题）
 */
export interface LineDecision {
  fold?: '合并' | '合并两行';
  pairs?: '列表';
}

/** 由「短行」与缩进变化把底本行拼成段落 */
function toParas(toks: Tok[], W: number, grid = false, decision?: LineDecision): { paras: Para[]; unbalanced: number; splitBack: NonNullable<VolumeStats['splitBack']> } {
  const paras: Para[] = [];
  const splitBack: NonNullable<VolumeStats['splitBack']> = [];
  let cur = null as Para | null; // 用 as：赋值都在闭包里，避免被收窄成 null
  let physIndent = 0;
  let hflLen = 0;
  let hflStart = 0;
  let noteDepth = 0;
  let unbalanced = 0;
  let sawPage = false;
  let lineGap = false; // 本行字间有全角空格（偈颂分句、表格分栏）
  let lineText = ''; // 本行的正文字（不含小注），用来认撰者题署、篇名
  let pendingPages: string[] = [];
  const stack: Inl[][] = [];

  const target = () => (stack.length ? stack[stack.length - 1] : cur!.inl);
  const start = (indent: number) => {
    cur = { kind: 'para', indent, inl: pendingPages.map((p) => ({ page: p })), hflLines: 0 };
    pendingPages = [];
    stack.length = 0;
  };
  const flush = () => {
    if (cur) {
      while (stack.length) {
        stack.pop();
        unbalanced++;
      }
      noteDepth = 0;
      if (cur.inl.some((x) => typeof x === 'string' || 'note' in x)) paras.push(...keepOrSplit(cur));
      else pendingPages.push(...cur.inl.filter((x): x is { page: string } => typeof x !== 'string' && 'page' in x).map((x) => x.page));
    }
    cur = null;
    hflLen = 0;
  };
  /**
   * 低三格以上接起来的段落：只有不含长小注、接了三行以上的才保留（多为提要、文书等散文）；
   * 否则按断行位置拆回一行一段（列表、诗题等与折行的文字分不出，先照原样逐行）
   */
  const keepOrSplit = (p: Para): Para[] => {
    const cuts = p.cuts ?? [];
    if (!cuts.length) return [p];
    // 小注只许一两个字（如四库提要开头的〔臣〕、文书里的〔某〕）；列表条目常带长注，不合并
    const plain3 = cuts.length >= 2 && !p.inl.some((x) => typeof x !== 'string' && 'note' in x && squash(plainOf(x.note)).length > 2);
    // 按经确认：「合并」全部合并，「合并两行」再合并只接两行的
    // 但某行以小注收尾、下一行又以正文起头的，是列表里一条带注的条目接着下一条（如「…内㫖〔告下…〕／泰清飛集…」），在那里不接
    const isNote = (x: Inl | undefined) => !!x && typeof x !== 'string' && 'note' in x;
    const isPage = (x: Inl | undefined) => !!x && typeof x !== 'string' && 'page' in x;
    // 断行处前后夹着的页码不算（底本换页常落在两行之间）
    const prevText = (i: number) => { while (i >= 0 && isPage(p.inl[i])) i--; return p.inl[i]; };
    const nextText = (i: number) => { while (i < p.inl.length && isPage(p.inl[i])) i++; return p.inl[i]; };
    const itemBreak = cuts.some(([i, off]) => off === -1 && isNote(prevText(i)) && typeof nextText(i + 1) === 'string');
    const decided = !itemBreak && (decision?.fold === '合并' || (decision?.fold === '合并两行' && cuts.length < 2));
    if (plain3 || decided) {
      // 保留合并；末尾的页码留给下一段开头
      while (p.inl.length && typeof p.inl[p.inl.length - 1] !== 'string' && 'page' in (p.inl[p.inl.length - 1] as object))
        pendingPages.unshift((p.inl.pop() as { page: string }).page);
      return [p];
    }
    splitBack.push({ lines: cuts.length + 1, reason: cuts.length < 2 ? '只接两行' : '含长小注', text: plainOf(p.inl) });
    const out: Para[] = [];
    let piece: Inl[] = [];
    let ci = 0;
    p.inl.forEach((x, i) => {
      let rest: Inl | null = x;
      while (rest !== null && ci < cuts.length && cuts[ci][0] === i) {
        const off = cuts[ci][1];
        if (typeof rest === 'string' && off >= 0 && off < (x as string).length) {
          const head = rest.slice(0, off - (x as string).length + rest.length);
          piece.push(head);
          rest = rest.slice(head.length);
        } else {
          piece.push(rest);
          rest = null;
        }
        out.push({ kind: 'para', indent: p.indent, inl: piece, hflLines: 1 });
        piece = [];
        ci++;
      }
      if (rest !== null && rest !== '') piece.push(rest);
    });
    out.push({ kind: 'para', indent: p.indent, inl: piece, hflLines: Math.max(1, p.hflLines - cuts.length) });
    // 只剩页码的一段：页码并到下一段开头（与逐行成段时一样）
    const hasText = (q: Para) => q.inl.some((x) => typeof x === 'string' || 'note' in x);
    const kept: Para[] = [];
    let carry: Inl[] = [];
    for (const q of out) {
      if (!hasText(q)) {
        carry.push(...q.inl);
        continue;
      }
      kept.push(carry.length ? { ...q, inl: [...carry, ...q.inl] } : q);
      carry = [];
    }
    // 末尾只剩页码：留给下一段开头
    pendingPages.push(...carry.filter((x): x is { page: string } => typeof x !== 'string' && 'page' in x).map((x) => x.page));
    return kept;
  };
  const pushText = (c: string) => {
    const t = target();
    const last = t[t.length - 1];
    if (typeof last === 'string') t[t.length - 1] = last + c;
    else t.push(c);
  };

  for (const tk of toks) {
    switch (tk.t) {
      case 'head':
        flush();
        paras.push({ kind: 'head', indent: 0, level: tk.level, juan: tk.juan, inl: [tk.text], hflLines: 1 });
        break;
      case 'phys':
        if (cur && tk.indent !== cur.indent && noteDepth === 0) flush();
        physIndent = tk.indent;
        break;
      case 'ch':
        if (!cur) start(physIndent);
        if (hflLen === 0) hflStart = physIndent;
        else if (tk.c === '　') lineGap = true;
        if (!noteDepth) lineText += tk.c;
        pushText(tk.c);
        hflLen += noteDepth ? 0.5 : 1; // 小字双行，两字占一格
        break;
      case 'page':
        sawPage = true;
        if (cur) target().push({ page: tk.v });
        else pendingPages.push(tk.v);
        break;
      case 'no': {
        if (!cur) start(physIndent);
        const note: Inl[] = [];
        target().push({ note });
        stack.push(note);
        noteDepth++;
        break;
      }
      case 'nc':
        if (stack.length) {
          stack.pop();
          noteDepth--;
        } else unbalanced++;
        break;
      case 'lb': {
        const afterPage = sawPage;
        sawPage = false;
        if (!cur) break;
        if (hflLen === 0) {
          // 空的底本行：紧跟换页标记的是换页带来的空行，忽略；否则是原书空行，结束段落
          if (!afterPage && noteDepth === 0) flush();
          lineText = '';
          break;
        }
        cur.hflLines++;
        const full = hflLen + hflStart;
        // 写满一整行、字间没有空格：是一段文字折到下一行（低格的提要、文书常见），不是偈颂的一句
        // 撰者题署、篇名、整行只有小注的（多为题署），即使写满一行也自成一段（后面按规则删去或作标题）
        // 估出的每行字数太少（全书多是表格、短行）时不合并，以免把表格行接成一串
        const wraps = W >= 14 && full >= W - 1 && !lineGap && squash(lineText).length > 0 && !AUTHOR_LINE.test(squash(lineText)) && !HEADING_LIKE.test(squash(lineText));
        lineGap = false;
        lineText = '';
        if (wraps && cur.indent >= 3) {
          cur.fullLines = (cur.fullLines ?? 0) + 1;
          if (noteDepth === 0) {
            const last = cur.inl[cur.inl.length - 1];
            (cur.cuts ??= []).push([cur.inl.length - 1, typeof last === 'string' ? last.length : -1]);
          }
        }
        // 小字注未结束时不断段（双行小注常跨行）
        // 字阵卷：低两格的每一行单独成段（字阵按原行排出）
        // 低三格以上：除非这一行写满了、文字接到下一行，否则每行单独成段（偈颂）
        if (noteDepth === 0 && (full < W - 1 || (cur.indent >= 3 && !wraps) || (grid && cur.indent === 2))) flush();
        hflLen = 0;
        break;
      }
    }
  }
  flush();
  return { paras, unbalanced, splitBack };
}

/* ---------- 输出 ---------- */

/** 缺字占位（私用区字符转换而来），输出时写成 [缺] */
const MISSING = '\u0001';
function isPrivateUse(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  return (cp >= 0xe000 && cp <= 0xf8ff) || cp >= 0xf0000;
}
/** 组字式占位：IDS_OPEN + IDS + IDS_CLOSE，输出时写成 [IDS] */
const IDS_OPEN = '\u0003';
const IDS_CLOSE = '\u0004';
const esc = (s: string) =>
  s
    .replace(/[\\[\]]/g, (m) => `\\${m}`)
    .replace(/　+/g, FW)
    .replaceAll(MISSING, '[缺]')
    .replaceAll(IDS_OPEN, '[')
    .replaceAll(IDS_CLOSE, ']');
const plainOf = (inl: Inl[]): string =>
  inl.map((x) => (typeof x === 'string' ? x : 'note' in x ? plainOf(x.note) : '')).join('');
const squash = (s: string) => s.replace(/[\s　]/g, '');

/** 序列化行内内容；allowNote=false 时小字改用〔…〕（注、题、偈中不能再嵌夹注；〔〕不算标点，白文经也能用） */
function inlText(inl: Inl[], allowNote: boolean): string {
  return inl
    .map((x) => {
      if (typeof x === 'string') return esc(x);
      if ('page' in x) return `[页:${x.page}]`;
      const inner = inlText(x.note, false);
      return allowNote ? `[注:${inner}]` : `〔${inner}〕`;
    })
    .join('')
    // 首尾的全角空格去掉；夹在页码外侧的也去掉（页码不算字）
    .replace(/^((?:\[页:[^\]]*\])*)　+/, '$1')
    .replace(/　+((?:\[页:[^\]]*\])*)$/, '$1');
}

/**
 * 转换一卷。toS：繁→简（只用于比对经名，不改变正文）。
 * idsToChar：组字式 → 认定的现成字（见 backend/scripts/glyphs/recognized.ts），有则替换。
 * composites：含「+」「@」等的源文件组字式 → 正文标记（composites.tsv，见 composite.ts）。
 * grid：字阵卷（见 KANRIPO_GRID_VOLUMES）。低两格的长行照原行写成 [阵:…]，「讚／曰」两栏合成一句偈。
 * 返回规范标记文本（空卷返回空字符串）与统计。
 */
export function convertVolume(
  text: string,
  titles: string[],
  toS: (s: string) => string,
  idsToChar?: ReadonlyMap<string, string>,
  composites?: ReadonlyMap<string, string>,
  grid = false,
  decision?: LineDecision
): { markup: string; stats: VolumeStats; base?: string; witness?: string } {
  const { toks, base, witness, title, fwTitles } = tokenize(text, idsToChar, composites);
  const W = lineWidth(toks);
  const { paras, unbalanced, splitBack } = toParas(toks, W, grid, decision);
  const stats: VolumeStats = {
    paragraphs: 0, notesBlock: 0, notesInline: 0, headings: 0, verses: 0, pages: 0,
    droppedTitle: fwTitles, droppedFront: 0, droppedAuthor: 0, sectionTitles: 0, unbalanced, lineWidth: W, splitBack,
  };

  const keys = [...titles, title ?? ''].filter(Boolean).map((t) => foldVariants(toS(squash(t)))); // 异体归一：寳/寶、髙/高 等转换词典不处理的写法
  /** 两串等长且不同的字不超过 15%（至少容 1 字）：容忍 淸/清、説/說 等转换词典不处理的异体 */
  /**
   * 经名近似：编辑距离不超过经名的 25%（至少容 1 字）。容忍 淸/清、辤/辭、呪/咒、玊/玉 等转换词典不处理的异体，
   * 以及目录与卷首题偶有一字之差（如「五顯觀」与「五顯靈觀」）。
   */
  const near = (a: string[], b: string[]) =>
    a.length > 0 && Math.abs(a.length - b.length) <= 2 && editDistance(a, b) <= Math.max(1, Math.floor(b.length * 0.25));
  /**
   * 经名行分类：'title' 为卷首 / 卷末题（丢弃）；'preface' 为「经名 + 序」（改为标题保留）。
   * 只看大字：经名后的解题小注（如「上清太玄九陽圖(并序)調九」）不影响判断。
   */
  const classifyTitle = (p: Para): 'title' | 'preface' | null => {
    if (p.juan) return null;
    const raw = p.inl.filter((x): x is string => typeof x === 'string').join('').trim();
    // 「莊子注巻一　晉　郭象　注」：经名与撰者题署同在一行（四库本常见），以空格分开
    const parts = raw.split(/[\s　]+/);
    if (parts.length > 1 && AUTHOR_LINE.test(squash(parts.slice(1).join('')))) {
      return classifyTitle({ ...p, inl: [parts[0]] });
    }
    const s = [...foldVariants(toS(squash(raw)))];
    if (!s.length || s.length > 60) return null;
    for (const key of keys) {
      const k = [...key];
      // 经名后接卷次、帙号、「上 / 中 / 下」或「序」；经名本身可能多一两字或少一两字，切点前后各试两字
      for (let cut = Math.max(1, k.length - 2); cut <= Math.min(s.length, k.length + 2); cut++) {
        if (!near(s.slice(0, cut), k)) continue;
        const tail = s.slice(cut).join('');
        if (!tail || VOL_TAIL.test(tail) || ZHI_HAO.test(tail) || /^[上中下]$/.test(tail)) return 'title';
        if (/^序/.test(tail) && (tail === '序' || VOL_TAIL.test(tail.slice(1)) || ZHI_HAO.test(tail.slice(1)))) return 'preface';
      }
      if (s.join('').startsWith(key.slice(0, 4)) && VOL_TAIL.test(s.join(''))) return 'title';
    }
    return null;
  };
  const isTitleLine = (p: Para) => classifyTitle(p) === 'title';

  // 卷首前的帙号、目次、重刊题记等：在前 15 段里找最后一个「之前全是卷首杂项」的经名行，丢弃它之前的内容。
  // 卷首杂项 = 标题、很短的行、低格的目次条目（不超过两行、40 字）或经名行；
  // 一旦遇到长段（正文，或低格的序文、注文），就不再往后找，以免把序文、卷末题之前的正文当成卷首杂项丢掉。
  const frontLike = (p: Para) => {
    const n = [...squash(plainOf(p.inl))].length;
    return p.kind === 'head' || n <= 12 || (p.indent >= 1 && p.hflLines <= 2 && n <= 40) || isTitleLine(p);
  };
  let firstTitle = -1;
  for (let i = 0; i < Math.min(paras.length, 15); i++) {
    if (classifyTitle(paras[i])) firstTitle = i;
    if (!frontLike(paras[i])) break;
  }
  // 卷首第一段就是经名行时，它之前没有帙号可丢；与后一个经名行之间若只是撰者题署、小注、短行，照常丢弃（后面会作为卷首题、撰者处理），
  // 若有较长的段落（如《孔雀經白文》经名后的启请词「大㢤玄妙洞靈章萬刼修来孔雀王」），那是正文，不作卷首杂项丢弃
  const minorLine = (p: Para) => {
    const s = squash(plainOf(p.inl.filter((x) => typeof x === 'string')));
    return p.kind === 'head' || !s || [...s].length <= 12 || AUTHOR_LINE.test(s) || !!classifyTitle(p);
  };
  if (firstTitle > 0 && classifyTitle(paras[0]) && !paras.slice(1, firstTitle).every(minorLine)) firstTitle = -1;
  const kept: Para[] = [];
  // 被丢弃段落中的页码不能丢：移到下一个保留的段落开头
  let carry: Inl[] = [];
  const drop = (p: Para) => void carry.push(...p.inl.filter((x) => typeof x !== 'string' && 'page' in x));
  let afterTitle = false; // 紧跟经名行（或其后的撰者行）：可再丢弃撰者题署，如「晉　張湛　注」「唐　殷敬慎　釋文」
  paras.forEach((p, i) => {
    if (firstTitle > 0 && i < firstTitle) {
      stats.droppedFront++;
      return drop(p);
    }
    const kind = classifyTitle(p);
    if (kind === 'title') {
      afterTitle = true;
      // 同一文件中途的经名行：其后接正文的是新一篇的开头（如《黄庭外景經》上、中、下三篇同在一卷），保留为标题；
      // 其后接另一经名行或已到文件末尾的是卷末题，丢弃
      const next = paras.slice(i + 1).find((q) => squash(plainOf(q.inl)));
      const midFile = kept.some((q) => squash(plainOf(q.inl)));
      if (!(midFile && next && !classifyTitle(next))) {
        stats.droppedTitle++;
        return drop(p);
      }
      stats.sectionTitles++;
      p = { ...p, kind: 'head', level: 1 };
    }
    if (kind === 'preface') {
      // 「某某經序」：序的标题，保留为标题（去掉解题小注与帙号以外的内容不变）
      p = { ...p, kind: 'head', level: 1 };
    }
    if (afterTitle && AUTHOR_LINE.test(squash(plainOf(p.inl)))) {
      stats.droppedAuthor++;
      return drop(p);
    }
    afterTitle = false;
    if (carry.length) {
      p = { ...p, inl: [...carry, ...p.inl] };
      carry = [];
    }
    kept.push(p);
  });
  stripZhiHao(kept, (p) => classifyTitle(p), stats);

  // 不低格为正文段落；低一格为整段注文（各底本都是如此，四库本的序、提要也低一格，一并按注处理）
  const isBodyIndent = (indent: number) => indent === 0;
  /** 低两格以上、开头是篇名（≤20 字、形如「…第一」）、其余全是小注 */
  const headingWithNote = (p: Para) => {
    if (p.indent < 2) return false;
    // 页码不算：把被页码隔开的字接回一串再数
    const runs = p.inl.filter((x) => typeof x === 'string' || 'note' in x).reduce<Inl[]>((a, x) => {
      if (typeof x === 'string' && typeof a[a.length - 1] === 'string') a[a.length - 1] += x;
      else a.push(x);
      return a;
    }, []);
    const strs = runs.filter((x): x is string => typeof x === 'string');
    const main = squash(strs.join(''));
    const firstText = p.inl.find((x) => typeof x === 'string' || 'note' in x);
    return (
      typeof firstText === 'string' && strs.length === 1 && main.length > 0 && [...main].length <= 20 &&
      HEADING_LIKE.test(main) && p.inl.some((x) => typeof x !== 'string' && 'note' in x)
    );
  };
  const lines: string[] = [];
  /** 低两格的单行：行号 → 原判作小标题还是偈（用来认出表格、列表） */
  const listRows = new Map<number, 'head' | 'verse'>();
  /** 低三格以上的单行：行号 → [原判作小标题还是偈, 低几格]（用来认出列表里碰巧以「章」「品」等结尾的条目） */
  const deepRows = new Map<number, ['head' | 'verse', number]>();
  /** 整段注所在的行号（跨行小注只能续接到整段注上，不能续接到以夹注开头的正文段落） */
  const noteBlocks = new Set<number>();
  let pendingPage = '';
  for (const p of kept) {
    // 只含页码的段落：页码并入下一段开头
    const body = inlText(p.inl, p.kind === 'para' && isBodyIndent(p.indent));
    if (!squash(body.replace(/\[页:[^\]]*\]/g, ''))) {
      pendingPage += body;
      continue;
    }
    stats.pages += (body.match(/\[页:/g) ?? []).length;
    const prefix = pendingPage;
    const content = prefix + body;
    pendingPage = '';
    if (p.kind === 'head') {
      stats.headings++;
      lines.push(p.level! <= 2 ? `[题:${content}]` : `[题2:${content}]`);
    } else if (spacedCredit(p)) {
      // 字间加空格的撰者题署（「宋　張　商　英　天　覺　註」）：在序题、篇名之后的，是序或其中一篇的作者，照无空格的题署一样保留作偈，
      // 只去掉字间空格（不作小标题，免得刷进卷内目录）；紧跟卷首经名的，前面已按撰者题署删去
      stats.verses++;
      lines.push(`[偈:${prefix}${inlText(p.inl.map((x) => (typeof x === 'string' ? squash(x) : x)), false)}]`);
    } else if (isBodyIndent(p.indent)) {
      stats.paragraphs++;
      stats.notesInline += (content.match(/\[注:/g) ?? []).length;
      lines.push(content);
    } else if (grid && p.indent === 2 && [...squash(plainOf(p.inl))].length >= 8 && !/　　/.test(plainOf(p.inl))) {
      // 字阵的一行（中间有大段空格的是「篇名　撰者」标题行，不算）
      stats.verses++;
      lines.push(`[阵:${content}]`);
    } else if (p.indent === 1) {
      stats.notesBlock++;
      noteBlocks.add(lines.length);
      lines.push(`[注:${content}]`);
    } else if (p.indent >= 3 && (p.cuts?.length ?? 0) >= 2) {
      // 低三格以上、一行行写满接下去的一段文字（如四库本卷首的提要、科仪文书、连写的玉文）：合成一句，不按底本行拆开；
      // 仍作偈（与原先逐行时的字号、缩进、检索范围相同），只是不再在行尾断开
      stats.verses++;
      lines.push(`[偈:${content}]`);
    } else if (headingWithNote(p)) {
      // 「天瑞第一(題解小注…)」：篇名后紧跟解题小注 → 小标题 + 整段注
      const isNote = (x: Inl) => typeof x !== 'string' && 'note' in x;
      const head = p.inl.filter((x) => !isNote(x));
      const notes = p.inl.filter(isNote).flatMap((x) => (x as { note: Inl[] }).note);
      stats.headings++;
      stats.notesBlock++;
      lines.push(`[题2:${prefix}${inlText(head, false)}]`);
      noteBlocks.add(lines.length);
      lines.push(`[注:${inlText(notes, false)}]`);
    } else if (noteBlocks.has(lines.length - 1) && !p.inl.some((x) => typeof x === 'string' && squash(x))) {
      // 只有小注的低格行，紧接在注后：是上一段小注跨行的延续（如篇名解题的第二行）
      const notes = p.inl.flatMap((x) => (typeof x !== 'string' && 'note' in x ? x.note : typeof x === 'string' ? [] : [x]));
      lines[lines.length - 1] = lines[lines.length - 1].slice(0, -1) + prefix + inlText(notes, false) + ']';
    } else if (!p.inl.some((x) => typeof x === 'string' && squash(x)) && p.inl.some((x) => typeof x !== 'string' && 'note' in x)) {
      // 只有小注的低格行（跨行的解题、符下说明、小字写的玉文）：作整段注，不作小标题或一行只有小注的偈；各行自成一段，不并入前后
      const notes = p.inl.flatMap((x) => (typeof x !== 'string' && 'note' in x ? x.note : typeof x === 'string' ? [] : [x]));
      stats.notesBlock++;
      lines.push(`[注:${prefix}${inlText(notes, false)}]`);
    } else if (
      p.hflLines <= 1 &&
      [...squash(plainOf(p.inl))].length <= 20 &&
      (p.indent === 2 || HEADING_LIKE.test(squash(plainOf(p.inl))))
    ) {
      // 低两格的单行短句，或低格且形如「體道章第一」「玉宸大道品」的单行 → 小标题
      stats.headings++;
      if (p.indent === 2) listRows.set(lines.length, 'head');
      else if (p.indent >= 3) deepRows.set(lines.length, ['head', p.indent]);
      lines.push(`[题2:${content}]`);
    } else {
      stats.verses++;
      // 折成两行的长条目（如很长的天尊号）也是列表的一行，不能把列表断开
      if (p.indent === 2) listRows.set(lines.length, 'verse');
      else if (p.indent >= 3 && p.hflLines <= 1) deepRows.set(lines.length, ['verse', p.indent]);
      lines.push(`[偈:${content}]`);
    }
  }
  // 低两格的单行一连三行以上：是表格、列表（名山表、数字表、符名、药方），不是小标题；
  // 小标题后面总跟着正文或注，不会一连几行都是低两格的单行
  for (let i = 0; i < lines.length; ) {
    if (!listRows.has(i)) {
      i++;
      continue;
    }
    let j = i;
    while (listRows.has(j)) j++;
    // 合起来不过 20 字的，是被拆成几行的一个篇名（如「辨／相明部袠品／第六」），照旧作小标题
    const total = lines
      .slice(i, j)
      .map((l) => [...squash(l.slice(l.indexOf(':') + 1, -1).replace(/\[[^\]]*\]/g, ''))].length)
      .reduce((a, b) => a + b, 0);
    // 按经确认为「列表」的：两行连着的也是列表（像篇名的一行仍作小标题）
    const pairList = decision?.pairs === '列表' && j - i === 2;
    if ((j - i >= 3 && total > 20) || pairList) {
      for (let k = i; k < j; k++) {
        if (listRows.get(k) !== 'head') continue;
        if (pairList && HEADING_LIKE.test(squash(lines[k].slice(lines[k].indexOf(':') + 1, -1).replace(/\[[^\]]*\]/g, '')))) continue;
        // 列表最后一行是「神咒品六章」这样的篇名、后面接着正文的：是下一篇的标题，照旧
        const plainK = squash(lines[k].slice(lines[k].indexOf(':') + 1, -1).replace(/\[[^\]]*\]/g, ''));
        if (k === j - 1 && k + 1 < lines.length && !lines[k + 1].startsWith('[') && HEADING_LIKE.test(plainK)) continue;
        lines[k] = '[偈:' + lines[k].slice('[题2:'.length);
        stats.headings--;
        stats.verses++;
      }
    }
    i = j;
  }
  // 低三格以上的列表里，碰巧以「章」「品」「訣」等结尾的一条（前后都是同样低格的单行偈）也是列表条目，不作小标题
  for (const [k, [kind, ind]] of deepRows) {
    if (kind !== 'head') continue;
    const prev = deepRows.get(k - 1);
    const next = deepRows.get(k + 1);
    if (prev?.[0] !== 'verse' || next?.[0] !== 'verse' || prev[1] !== ind || next[1] !== ind) continue;
    lines[k] = '[偈:' + lines[k].slice('[题2:'.length);
    stats.headings--;
    stats.verses++;
  }
  // 同一卷里同一句小标题出现 5 次以上的，是套语（「至心歸命信禮」「年月日牒」「偈曰」），不是篇名，作偈，免得卷内目录被刷屏；
  // 注本里标「無註」「未詳」的是注释状态，作小注
  const headText = (l: string) => squash(l.slice('[题2:'.length, -1).replace(/\[页:[^\]]*\]/g, ''));
  const headCount = new Map<string, number>();
  for (const l of lines) if (l.startsWith('[题2:')) headCount.set(headText(l), (headCount.get(headText(l)) ?? 0) + 1);
  for (let k = 0; k < lines.length; k++) {
    if (!lines[k].startsWith('[题2:') || (headCount.get(headText(lines[k])) ?? 0) < 5) continue;
    const kind = /^(無註|无注|未詳|未详)$/.test(headText(lines[k])) ? '注' : '偈';
    lines[k] = `[${kind}:` + lines[k].slice('[题2:'.length);
    stats.headings--;
    if (kind === '注') stats.notesBlock++;
    else stats.verses++;
  }
  if (grid) {
    // 「讚　爐兮爐兮　分名別號」「曰　萬古傳眞　統斯一竅」：标签竖写在两栏顶上，两栏合成一句偈
    for (let i = 0; i + 1 < lines.length; i++) {
      const a = lines[i].match(/^\[注:([讚贊詩頌銘歌偈])　(.+)\]$/);
      const b = lines[i + 1].match(/^\[注:曰　(.+)\]$/);
      if (!a || !b) continue;
      lines.splice(i, 2, `[偈:${a[1]}曰　${a[2]}　${b[1]}]`);
      stats.notesBlock -= 2;
      stats.verses++;
    }
  }
  // 低一格的韵文（咒、讚、頌、玉文，以及药方、名号一类整齐的列表）：一行由三句以上等长的四至七字句以空格隔开 → 作偈，不作整段注；
  // 同一段里紧挨着的两句一行（多为收尾）也一并作偈。带小注的不算（多是注文里引的句子，句中夹着解释）
  const verseSegs = (l: string) => {
    if (!l.startsWith('[注:')) return null;
    const s = l.slice('[注:'.length, -1).replace(/\[页:[^\]]*\]/g, '').replace(/\[[^\]]*\]/g, '□');
    if (/[〔〕]/.test(s)) return null;
    const parts = s.split(/　+/).filter(Boolean);
    const n = [...(parts[0] ?? '')].length;
    return parts.length >= 2 && n >= 4 && n <= 7 && parts.every((x) => [...x].length === n) ? { count: parts.length, n } : null;
  };
  const segs = lines.map(verseSegs);
  const toVerse = new Set(segs.flatMap((g, k) => (g && g.count >= 3 ? [k] : [])));
  for (const k of [...toVerse]) {
    for (const step of [-1, 1]) {
      for (let j = k + step; segs[j] && segs[j]!.n === segs[k]!.n && !toVerse.has(j); j += step) toVerse.add(j);
    }
  }
  for (const k of toVerse) {
    lines[k] = '[偈:' + lines[k].slice('[注:'.length);
    stats.notesBlock--;
    stats.verses++;
  }
  return { markup: lines.length ? lines.join('\n') + '\n' : '', stats, base, witness };
}

/** 字间都加了空格的撰者题署，如「宋　張　商　英　天　覺　註」「唐　玄　宗　御　製」 */
const CREDIT_END = /(御製|御制|註解|注解)$/;
function spacedCredit(p: Para): boolean {
  if (p.inl.some((x) => typeof x !== 'string' && 'note' in x)) return false;
  const raw = p.inl.filter((x): x is string => typeof x === 'string').join('').trim();
  if (!/^([^\s　]　){3,}[^\s　]$/.test(raw)) return false;
  const s = squash(raw);
  return AUTHOR_LINE.test(s) || (CREDIT_END.test(s) && [...s].length <= 20);
}

const DIGIT = /[一二三四五六七八九十]/;
/** 「…序」后的帙号（千字文一字 + 数字），如「抱朴子内篇序疲六」「明道篇序　芥三」 */
const PREFACE_ZHI = /^(.{2,24}?[序叙敘敍])[\s　]*[一-鿿][一二三四五六七八九十]{1,3}/;

/**
 * 卷首题、序题带的帙号：
 * - 序题（作标题的、或单独一段的「某某序」）末尾的帙号删去；
 * - 第一段开头就是「经名 + 帙号」（卷首题没有单独成行，如「元始天王歡樂經　宿七元始天尊成就…」）：删去经名与帙号；
 *   开头是「某某序 + 帙号」的（如「明道篇序　芥三原夫道本…」）：拆出「某某序」作标题。
 */
function stripZhiHao(kept: Para[], classify: (p: Para) => 'title' | 'preface' | null, stats: VolumeStats) {
  const lastStr = (p: Para) => {
    for (let i = p.inl.length - 1; i >= 0; i--) if (typeof p.inl[i] === 'string') return i;
    return -1;
  };
  for (const p of kept) {
    if (p.kind !== 'head') continue;
    const i = lastStr(p);
    if (i < 0) continue;
    const s = (p.inl[i] as string).trimEnd();
    const m = s.match(PREFACE_ZHI);
    if (m && m[0].length === s.length) p.inl[i] = m[1];
  }
  const fi = kept.findIndex((p) => p.inl.some((x) => typeof x === 'string' && squash(x)));
  if (fi < 0 || kept[fi].kind === 'head') return;
  const p = kept[fi];
  const si = p.inl.findIndex((x) => typeof x === 'string' && squash(x));
  const s = p.inl[si] as string;
  const onlyThis = p.inl.every((x, k) => k === si || (typeof x !== 'string' && 'page' in x));
  // 「某某序 + 帙号」：整段就是序题时改作标题，后面接着正文时拆开
  const pm = s.match(PREFACE_ZHI);
  if (pm) {
    const rest = s.slice(pm[0].length).replace(/^[\s　]+/, '');
    if (!rest && onlyThis) {
      p.inl[si] = pm[1];
      kept[fi] = { ...p, kind: 'head', level: 1 };
      return;
    }
    if (rest && !DIGIT.test(rest[0])) {
      const head: Para = { kind: 'head', level: 1, indent: p.indent, inl: [...p.inl.slice(0, si), pm[1]], hflLines: 1 };
      kept.splice(fi, 1, head, { ...p, inl: [rest, ...p.inl.slice(si + 1)] });
      return;
    }
  }
  // 「经名 + 帙号」粘在首段开头：在前 50 字里找「一字 + 数字」作切点，切出的前半是卷首题就删去
  const cs = [...s];
  for (let k = 1; k < Math.min(cs.length, 50); k++) {
    if (!DIGIT.test(cs[k]) || DIGIT.test(cs[k - 1]) || !/[一-鿿]/.test(cs[k - 1])) continue;
    let e = k;
    while (e < cs.length && e - k < 3 && DIGIT.test(cs[e])) e++;
    const prefix = cs.slice(0, e).join('');
    const rest = cs.slice(e).join('').replace(/^[\s　]+/, '');
    if (!rest || DIGIT.test(rest[0])) continue;
    if (classify({ ...p, inl: [prefix] }) === 'title') {
      p.inl[si] = rest;
      stats.droppedTitle++;
      return;
    }
  }
  // 经名、解题小注、帙号分在几个元素里（如「九天上聖祕傳金符經(附…)吹三金經曰…」）：删去经名与帙号，小注留着
  const ni = si + 1;
  const after = p.inl[ni + 1];
  if (classify({ ...p, inl: [s] }) === 'title' && typeof p.inl[ni] !== 'string' && 'note' in (p.inl[ni] as object) && typeof after === 'string') {
    const zm = after.match(/^[\s　]*[一-鿿][一二三四五六七八九十]{1,3}(?=[^一二三四五六七八九十])/);
    if (zm) {
      p.inl[ni + 1] = after.slice(zm[0].length);
      // 「下同卷」「二同卷」只是说明几卷合为一册，随卷首题一起删；「一名…」「附…」等解题留着
      const note = squash(plainOf((p.inl[ni] as { note: Inl[] }).note));
      p.inl.splice(si, /同[卷巻]$/.test(note) ? 2 : 1);
      stats.droppedTitle++;
    }
  }
}

/** 判断全文的标点类型（数据规范 §6） */
/**
 * 白文、句读本中零星的非句读符号（数据规范 §6 不允许）：
 * 全角括号改为 〔〕（括注、图题）；白文中的半角标点多为录入错误，删去（保留标记的「[关键字:」与转义字符）。
 */
export function tidyPunct(markup: string, mode: 'judou' | 'none'): string {
  const s = markup.replace(/（/g, '〔').replace(/）/g, '〕');
  if (mode !== 'none') return s;
  return s.replace(/(\\.)|(\[[^[\]\\:]*:)|[.,;:?!]/g, (_m, esc?: string, kw?: string) => esc ?? kw ?? '');
}

export function detectPunctuation(markups: string[]): 'modern' | 'judou' | 'none' {
  const all = markups.join('');
  const marks = new Set(all.match(/[，、；：。？！「」『』《》]/g) ?? []);
  if (!marks.size) return 'none';
  if ([...marks].every((c) => c === '。' || c === '、')) return 'judou';
  return 'modern';
}
