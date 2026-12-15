/* ---------- 经文（数据规范 v0.2：经 / 卷两层） ---------- */

/** 目录分组（/api/catalog） */
export interface CatalogGroup {
  /** 部名（洞真部…正一部、续道藏）或所属丛书（藏外道书、其他） */
  key: string;
  count: number;
}
export interface Catalog {
  groups: CatalogGroup[];
  /** 默认打开的第一部经及其第一卷 */
  first: { id: string; juan: number } | null;
  /** 全站部数、卷数、字数 */
  totals: { texts: number; volumes: number; chars: number };
}

/** 经目（目录树） */
export interface TextListItem {
  id: string; // 如 DZ0001
  dz_no: number | null;
  title: string;
  collection: string;
  bu: string | null;
  lei: string | null;
  dynasty: string | null;
  volume_count: number;
  chars: number;
  /** 第一卷的卷序（有卷首时为 0） */
  first_juan: number;
}

/** 按经名查找用的经目（/api/texts/titles） */
export interface TitleItem {
  id: string;
  dz_no: number | null;
  title: string;
  title_t: string;
  alt: string[];
  group: string;
  volume_count: number;
  first_juan: number;
}

export interface Author {
  name: string;
  role: string;
  dynasty?: string;
}

export interface TextMeta {
  id: string;
  dz_no: number | null;
  title: string;
  /** 库中存在同名经时的消歧后缀（如撰者、朝代或编号），用于页面标题避免重复 */
  title_disambig?: string;
  title_alt: string[];
  /** 用在页面标题里的常用异名（简体、不与经名重复），没有则为空串；与服务端 backend/src/alias.ts 一致 */
  title_alias?: string;
  collection: string;
  bu: string | null;
  lei: string | null;
  authors: Author[];
  dynasty: string | null;
  /** 时代说明：托名、说法不一等（可空） */
  dynasty_note?: string;
  /** 权威文本的字形 */
  script: 'simp' | 'trad';
  /** 原文标点类型，决定阅读页可选的标点显示方式 */
  punctuation: 'modern' | 'judou' | 'none';
  summary: string;
  source: { base_edition: string; digital: string; license: string; notes?: string };
}

export interface VolumeRef {
  juan_no: number;
  title: string;
  chars?: number;
}

/** 引到某部经的神仙圣诞、道史大事、道韵曲目（/api/related/:id） */
export interface Related {
  shengdan: { id: string; name: string; term?: string; month?: number; day?: number }[];
  daoshi: { id: string; period: string; periodName: string; year: string; title: string }[];
  audio: { id: string; title: string }[];
}

export interface TextDetail extends TextMeta {
  volumes: VolumeRef[];
}

/** 正文 AST（由后端导入时生成，见 backend/src/markup.ts） */
export type Inline =
  | string
  | { k: '注' | '疏' | '校'; c: Inline[] }
  | { k: '圈' | '框'; c: Inline[] } // 底本里圈起来、框起来的字
  | { k: '页'; v: string }
  | { k: '缺' }
  | { k: 'ids'; v: string }
  | { k: '字'; v: string };

export type Block =
  | { k: 'p'; c: Inline[] }
  | { k: '题'; l: 1 | 2; c: Inline[] }
  | { k: '注段'; c: Inline[] }
  | { k: '阵'; c: Inline[] } // 字阵的一行
  | { k: '偈'; c: Inline[] }
  | { k: '图'; src: string; cap: Inline[] };

export interface VolumeDoc {
  script: 's' | 't';
  text: TextMeta;
  juan_no: number;
  title: string;
  doc: Block[];
  /** 繁体响应附带的简体 AST（结构一一对应），用于定位简体检索词 */
  doc_s?: Block[];
  volumes: VolumeRef[];
  /** 按 DZ 顺序的上一部、下一部经（DZ 经与无 DZ 编号的经各成一串）；没有为 null。旧缓存里可能缺这两项 */
  prev?: SiblingText | null;
  next?: SiblingText | null;
}

export interface SiblingText {
  id: string;
  title: string;
  first_juan: number;
}

export interface SearchResult {
  text_id: string;
  juan_no: number;
  title: string;
  volume_title: string;
  bu: string | null;
  lei: string | null;
  collection: string;
  dz_no: number | null;
  /** 命中只在注文中 */
  in_notes: boolean;
  titleHl: string;
  snippet: string;
}

export type SearchSort = 'rel' | 'canon' | 'vols' | 'chars';

export interface SearchResponse {
  q: string;
  terms: string[];
  scope: 'all' | 'body';
  /** 「炁、气同搜」是否打开 */
  qi: boolean;
  /** 部类（目录分组）与朝代筛选；未筛选为 null */
  group: string | null;
  era: string | null;
  /** 只在这一部经里检索（本站编号）与它的经名；不限为 null */
  text: string | null;
  textTitle?: string | null;
  /** 排法：相关度、经序、经的卷数、卷的字数 */
  sort: SearchSort;
  /** 命中总卷数（含筛选） */
  total: number;
  /** 不加部类、朝代筛选时的命中卷数 */
  all: number;
  /** 各筛选项的命中卷数：部类按已选朝代计，朝代按已选部类计 */
  facets: { groups: { key: string; count: number }[]; eras: { key: string; count: number }[] };
  offset: number;
  limit: number;
  results: SearchResult[];
}

/* ---------- 讳字、音频 ---------- */

export type HuiziSource =
  | { type: 'daozang'; text_id: string; juan: number; quote: string; note?: string; text_title: string; juan_title: string }
  | { type: 'ref'; title: string; detail?: string; url?: string };

export interface Huizi {
  id: string;
  name: string;
  deity: string;
  category: string;
  char: string;
  codepoint: string;
  ids: string;
  /** 字形（内联 SVG，fill=currentColor） */
  svg: string;
  glyph_source: string;
  sources: HuiziSource[];
  /** 释义：这个讳是谁的、怎么用 */
  meaning: string;
  /** 用途：在科仪、符箓里怎么用 */
  usage: string;
  /** 释义、用途从哪里来；空即据本条出处 */
  meaning_source: string;
  /** 出处原文 */
  origin: string;
  /** 出处原文分段；本站有的经带链接 */
  origin_parts: { text: string; href?: string }[];
  note: string;
  /** 一个讳有几种写法时，主字形的写法名（如真武讳的「玄讳」）；只有一种写法的为空 */
  form: string;
  /** 同一个讳的其他写法（如真武讳的「武讳」） */
  alt_forms: HuiziForm[];
  /** 经文里同字但不作讳用的经、卷（不写 juan 即全经）：阅读页不标，「本站经文中所见」不列 */
  occ_skip: { text_id: string; juan?: number; note: string }[];
  /** 阅读页里按这些写法标出（讳字本身或「[组字式]」，含其他写法）；常用字不在内 */
  marks: string[];
  /** 按出处经筛选（?text=）时才有：这个讳在那部经里的卷与次数 */
  in_text?: HuiziInText;
}

/** 一个讳在一部经里：各卷几处（经文中所见），cited 为出处引到的卷；出处引到、录文里找不到该字的卷 n 为 0 */
export interface HuiziInText {
  juans: { juan: number; n: number; cited: boolean }[];
  n: number;
}

/** 有讳字的经（讳字页「按出处经」） */
export interface HuiziText {
  text_id: string;
  title: string;
  dz_no: number | null;
  /** 几个讳 */
  count: number;
  /** 经文中共几处 */
  n: number;
}

/** 讳的一种写法 */
export interface HuiziForm {
  label: string;
  char: string;
  codepoint: string;
  ids: string;
  svg: string;
  glyph_source: string;
}

/** 讳字在本站一部经里的出现处 */
export interface HuiziOccurrence {
  text_id: string;
  title: string;
  /** 每卷的次数与第一处的上下文（讳字用【】标出，组字式带方括号） */
  juans: { juan: number; n: number; snippet: string }[];
}

export interface HuiziDetail extends Huizi {
  occurrences: HuiziOccurrence[];
  /** 同一类里的上一个、下一个；到头为 null */
  prev: { id: string; name: string } | null;
  next: { id: string; name: string } | null;
}

export interface HuiziCategory {
  category: string;
  /** 这一类收什么 */
  note: string;
  count: number;
}

