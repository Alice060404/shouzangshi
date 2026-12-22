/**
 * 自行整理的经文（docs/gaps/file/<目录>/book.json）→ 数据规范目录格式。
 *
 * book.json：{ bookId, title, authorText, edition, editionDynasty, chapters: [{ title, order, blocks: [{ type, text, pageNum }] }] }，
 * type 为 title（标题）或 paragraph（段落）；正文为简体、新式标点。
 *
 * 分卷由 BOOKS 按章节序号指定（底本的卷与整理时的「章节」不一定一一对应，如金华冲碧丹经秘旨传的「药物」「神室法象」是卷上里的小节）。
 * 每卷开头那一章的标题就是卷首题，删去（卷名另写在 text.json 的 volumes）；其他标题 → [题:…]。
 * 段落一段一行；页码变化处加 [页:N]（N 是整理时原书影像的页序，即 images/page-000N.webp）。
 * 整理稿里代替未录字的「1」与半角空格 → [缺]，并列入待核清单。
 */

export interface BookBlock {
  type: string;
  text: string;
  pageNum: number | null;
}
export interface BookChapter {
  title: string;
  order: number;
  pageStartNum?: number;
  pageEndNum?: number;
  blocks: BookBlock[];
}
export interface Book {
  bookId: string;
  title: string;
  authorText?: string;
  edition?: string;
  editionDynasty?: string;
  chapters: BookChapter[];
}

export interface VolumeConfig {
  juan: number;
  title?: string;
  chapters: number[];
  /** 不删这一卷第一章的章名标题（整部书只有一卷、章名是小节名时） */
  keepTitle?: boolean;
  /** 另外要删去章名标题的章（如「卷第二（二）」这样接续上一章的） */
  dropTitle?: number[];
}

export interface BookConfig {
  /** 对应的漢籍リポジトリ目录编号，用来取本站编号、部类、时代（识典编号的书不用） */
  kr?: string;
  /** 各卷：卷序（0 为卷首）、卷名、包含的章节序号（chapter.order） */
  volumes: VolumeConfig[];
  /**
   * self：早先自录的 8 部 DZ 经，「1」与半角空格一概作未录字；
   * shidian：按识典编号整理的书，见 shidianMarks（空格分有无标点两种），另解 &#N; 实体、删去「校订质量问题反馈」行、章名转简体
   */
  mode?: 'self' | 'shidian';
  /** mode 为 shidian 时用来把标题转简体 */
  toS?: (s: string) => string;
  /** 不按规则作小标题的短句（看过上下文：图中文字、名号列表、题署、断句残段等）；true 表示这部书一概不认 */
  notHeadings?: string[] | true;
  /** 整理稿里看出的缺文（列入待核清单） */
  missing?: { juan: number; page: string; context: string }[];
  /** 据原书影像改正的录入误字：from 在整部书里须恰好出现一次，换成 to */
  fixes?: { from: string; to: string }[];
}

/** docs/gaps/file 下的目录名 → 配置 */
export const BOOKS: Record<string, BookConfig> = {
  // 「帝曲育九昌」等是诸天与天帝名号的列表，不是小标题
  // fixes：与「云篆度人经」字体（执笔之龙整理，OFL）的释文逐字对照后，逐处看原书影像核定（2026-12-14）
  DZ0080_云篆度人妙经: {
    kr: 'KR5a0080',
    volumes: [{ juan: 1, chapters: [1] }],
    notHeadings: true,
    fixes: [
      { from: '盲者回明', to: '盲者目明' },
      { from: '鬼妋灭', to: '鬼妖灭' },
      { from: '皆得种仙', to: '皆得神仙' },
      { from: '上品妙音', to: '上品妙首' },
      { from: '黄会天', to: '黄曾天' },
      { from: '帝怙𢙓', to: '帝恬𢙓' },
      { from: '变化上清', to: '变化上请' },
      { from: '鬼兵，摩幢', to: '鬼兵，麾幢' },
      { from: '阿荟，无想', to: '阿荟，无惒' },
    ],
  },
  DZ0141_紫阳真人悟真篇注疏: {
    kr: 'KR5a0142',
    volumes: [
      { juan: 0, title: '序', chapters: [1, 2] },
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ juan: n, title: `卷之${'一二三四五六七八'[n - 1]}`, chapters: [n + 2] })),
    ],
  },
  DZ0366_太上说牛癀妙经: {
    kr: 'KR5b0050',
    volumes: [{ juan: 1, chapters: [1] }],
    // 据自录书影 p1–p3 补齐 p2 漏录三处并改正二字（2026-12-22，见 docs/gaps/34-缺段.csv DZ0366/1/1）
    fixes: [
      { from: '吉曰', to: '吉日' },
      { from: '铺舒玄恩，而作颂曰：', to: '铺舒宝座，然灯焚香，转诵灵文，禳谢神杀，能消灾祸，涤除时瘟，永不为害。真人普善仰谢玄恩，而作颂曰：' },
      { from: '而作颂曰：莫越大乘经。', to: '而作颂曰：天尊恩如海，普救世间人。若要除毒害，莫越大乘经。' },
      { from: '唯凭真经力，太上说牛广妙经终。', to: '唯凭真经力，须赖圣威光，龙神常拥护，蹄角永繁昌。真人说是颂毕，及诸仙众各各作礼而退。太上说牛癀妙经终。' },
    ],
  },
  DZ0914_金华冲碧丹经秘旨传: {
    kr: 'KR5c0312',
    volumes: [
      { juan: 1, title: '卷上', chapters: [1, 2, 3, 4] },
      { juan: 2, title: '卷下', chapters: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19] },
    ],
  },
  DZ1007_周易参同契解: {
    kr: 'KR5d0025',
    volumes: [
      { juan: 0, title: '叙', chapters: [1] },
      { juan: 1, title: '上篇', chapters: [2] },
      { juan: 2, title: '中篇', chapters: [3] },
      { juan: 3, title: '下篇', chapters: [4] },
    ],
    // 图中的方位、干支等文字，与引来讨论的经句
    notHeadings: ['北午', '冬至', '甲丙戊庚壬', '饲日都沙', '以金为隄防'],
  },
  DZ1026_天隐子: {
    kr: 'KR5d0049',
    volumes: [
      { juan: 0, title: '序', chapters: [1] },
      { juan: 1, chapters: [2] },
    ],
    missing: [
      { juan: 1, page: '3–11', context: '神仙【此节只录了末句】则成功矣。' },
      { juan: 1, page: '3–11', context: '存想……【坐忘一节未录，神解一节缺开头】本一性而言，谓之真如。' },
    ],
  },
  LSDZ0956_王屋山中岩台正一先生庙碣: { kr: 'KR5c0370', volumes: [{ juan: 1, chapters: [1] }] },
  NGJ892411999005828100340_华阳陶隐居集: {
    kr: 'KR5d0073',
    volumes: [
      { juan: 0, title: '卷前', chapters: [1] },
      { juan: 1, title: '卷上', chapters: [2] },
      { juan: 2, title: '卷下', chapters: [3] },
    ],
    // 校勘者题署、句末残段
    notHeadings: ['大洞弟子陈桷校勘', '又明其偏有得也'],
  },
};

/** 新式标点；不带这些的短句才可能是小标题 */
const PUNCT = /[，。：；？！、「」『』《》]/;
/** 小节名的最大字数 */
const HEADING_MAX = 8;

/** 整理稿里代替未录字的符号：「1」、半角空格 */
const PLACEHOLDER = /[1 ]/g;

/** 一处要替换的字符：repl 是标记（已转义），kind 不为空的列入待核 */
export interface Mark {
  index: number;
  length: number;
  repl: string;
  kind?: string;
}

const KIND_ONE = '未录的字（整理稿作「1」），暂显示为「缺」';
const KIND_SPACE = '未录的字（整理稿作「空格」），暂显示为「缺」';

export function selfMarks(text: string): Mark[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => ({ index: m.index!, length: 1, repl: '[缺]', kind: m[0] === ' ' ? KIND_SPACE : KIND_ONE }));
}

/** 带句读的段落（有这些标点的，空格才当作未录字） */
const SENTENCE_PUNCT = /[，。；：？！]/;

/**
 * 按识典编号整理的书：
 * - 「1」→ [缺]（整理稿里代替未录字）；
 * - 半角空格：有句读的段落里是未录的字 → [缺]；没有句读的段落（名号、篇目、偈句的列表，如「申东岳 申水府」）是间隔 → 全角空格，不列入待核；
 * - U+FFFD 与私用区字符 → [缺]。
 */
export function shidianMarks(text: string): Mark[] {
  const out: Mark[] = [];
  const sentence = SENTENCE_PUNCT.test(text);
  for (const m of text.matchAll(/1| +|�|[-]/g)) {
    const c = m[0];
    if (c === '1') out.push({ index: m.index!, length: 1, repl: '[缺]', kind: KIND_ONE });
    else if (c[0] === ' ') out.push(sentence ? { index: m.index!, length: c.length, repl: '[缺]', kind: KIND_SPACE } : { index: m.index!, length: c.length, repl: '　' });
    else out.push({ index: m.index!, length: 1, repl: '[缺]', kind: c === '�' ? '乱码（整理稿作「�」），暂显示为「缺」' : `私用区字符 U+${c.codePointAt(0)!.toString(16).toUpperCase()}，暂显示为「缺」` });
  }
  return out;
}

/** 整理稿里混进来的「校订质量问题反馈：…@….com」一行（不是经文），整段删去 */
export const FEEDBACK_RE = /质量问题反馈|[\w.]+@[\w-]+\.(?:com|cn|net)/;

/**
 * 整理稿各节末的整理者署名块（项目负责人定：移到出处说明，不留在正文，2026-12-05）：
 *   校录责任人：
 *   初校：崔振声(罗虚) 那思雨(三守)
 *   复校：… / 标点：… / 三校：…
 */
const CREDIT_HEAD = /^校录责任人[:：.。．]?$/;
/** 角色后可以没有冒号（「初校刘琦」）；人名里不会有句读 */
const CREDIT_LINE = /^(初校|复校|三校|四校|终校|标点|录入|审校|校对)[:：.。．]?\s*([^，。；？！]{1,40})$/;

export interface Credit {
  role: string;
  names: string[];
}

/** 署名汇总：「初校 崔振声（罗虚）、那思雨（三守）；复校 崔振声（罗虚）」 */
export const formatCredits = (cs: Credit[]) => cs.map((c) => `${c.role} ${c.names.join('、')}`).join('；');

/** HTML 数字实体 &#22270; → 字 */
export const decodeEntities = (s: string) =>
  s.replace(/&#(\d+);|&#x([0-9a-f]+);/gi, (_, d, h) => String.fromCodePoint(d ? Number(d) : parseInt(h, 16)));

/** 按 marks 替换，其余部分转义 */
function applyMarks(text: string, marks: Mark[]): string {
  let out = '';
  let at = 0;
  for (const m of marks) {
    out += esc(text.slice(at, m.index)) + m.repl;
    at = m.index + m.length;
  }
  return out + esc(text.slice(at));
}

export interface BookGap {
  juan: number;
  /** 原书影像页序；该段没有记页码时写这一章的页码范围 */
  page: string;
  /** 上下文，缺失处用【】标出 */
  context: string;
  kind: string;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]');

/** 一部书 → 各卷正文标记与待核处 */
/** 小标题候选：段落、八字以内、不带标点，下一段是带标点的正文 */
export interface HeadingCandidate {
  juan: number;
  text: string;
  next: string;
  /** 是否作小标题；不作的写原因 */
  taken: boolean;
  why: string;
}

export function convertBook(
  book: Book,
  cfg: BookConfig,
): { volumes: { juan: number; title?: string; markup: string }[]; gaps: BookGap[]; headings: HeadingCandidate[]; dropped: string[]; credits: Credit[] } {
  const shidian = cfg.mode === 'shidian';
  const toS = cfg.toS ?? ((s: string) => s);
  const byOrder = new Map(book.chapters.map((c) => [c.order, c]));
  const used = new Set<number>();
  const dropped: string[] = [];
  const fixCount = new Map<string, number>();
  const credits: Credit[] = [];
  let inCredits = false;
  const gaps: BookGap[] = [];
  const headings: HeadingCandidate[] = [];
  const volumes = cfg.volumes.map((v) => {
    const lines: string[] = [];
    let page: number | null = null;
    let pending = '';
    v.chapters.forEach((order, ci) => {
      const ch = byOrder.get(order);
      if (!ch) throw new Error(`${book.bookId}：找不到第 ${order} 章`);
      used.add(order);
      const range = ch.pageStartNum ? (ch.pageEndNum && ch.pageEndNum !== ch.pageStartNum ? `${ch.pageStartNum}–${ch.pageEndNum}` : String(ch.pageStartNum)) : '';
      const nonEmpty = ch.blocks.filter((x) => x.text.trim());
      // 整章段落都没记页码的（整理稿导出时常见），章首以这一章的起始页作锚点，书影对照才能按章对上（识典的书没有影像，不加）
      const chStart = !shidian && ch.pageStartNum ? Number(ch.pageStartNum) : null;
      ch.blocks.forEach((b, bi) => {
        const where = b.pageNum != null ? String(b.pageNum) : range;
        const rawText = b.text.trim();
        const pageNum = b.pageNum ?? (bi === 0 ? chStart : null);
        if (pageNum != null && pageNum !== page) {
          page = pageNum;
          pending += `[页:${page}]`;
        }
        // 「/」是录入残留（项目负责人确认，2026-12-03），删去
        let text = rawText.replace(/\//g, '');
        for (const f of cfg.fixes ?? []) {
          const n = text.split(f.from).length - 1;
          if (n) {
            fixCount.set(f.from, (fixCount.get(f.from) ?? 0) + n);
            text = text.split(f.from).join(f.to);
          }
        }
        if (shidian) {
          text = decodeEntities(text);
          if (FEEDBACK_RE.test(text)) {
            dropped.push(text);
            return;
          }
          if (CREDIT_HEAD.test(text)) {
            inCredits = true;
            dropped.push(text);
            return;
          }
          // 署名块：「校录责任人」之后，或没有这一行、但连着两行以上都是「初校…」「复校…」的
          const nextText = decodeEntities(ch.blocks.slice(bi + 1).find((x) => x.text.trim())?.text.trim() ?? '');
          const cm = inCredits || CREDIT_LINE.test(nextText) ? text.match(CREDIT_LINE) : null;
          if (cm) {
            inCredits = true;
            // 「张朋远（三墨）崔振声（罗虚）」中间没有空格的，在右括号后断开
            const names = cm[2].replace(/\(/g, '（').replace(/\)/g, '）').replace(/）(?=[^\s、，,])/g, '）、').split(/[\s、，,]+/).filter(Boolean);
            let c = credits.find((x) => x.role === cm[1]);
            if (!c) credits.push((c = { role: cm[1], names: [] }));
            for (const nm of names) if (!c.names.includes(nm)) c.names.push(nm);
            dropped.push(text);
            return;
          }
          inCredits = false;
          if (b.type === 'title') text = toS(text);
        }
        if (!text) return;
        // 卷首题：每卷第一章（卷首 000 除外）开头的标题与章名相同
        const firstTitle = b.type === 'title' && bi === ch.blocks.findIndex((x) => x.type === 'title') && text === (shidian ? toS(ch.title.trim()) : ch.title.trim());
        if (firstTitle && ((v.juan > 0 && ci === 0 && !v.keepTitle) || v.dropTitle?.includes(order))) return;
        const marks = shidian ? shidianMarks(text) : selfMarks(text);
        for (const m of marks) {
          if (m.kind) gaps.push({ juan: v.juan, page: where, kind: m.kind, context: text.slice(Math.max(0, m.index - 15), m.index) + '【[缺]】' + text.slice(m.index + m.length, m.index + m.length + 15) });
        }
        const body = applyMarks(text, marks);
        // 小节名（如天隐子的「神仙」「易简」、悟真篇的「七言四韵」）：整理稿里是普通段落，按形式认作小标题
        let sub = false;
        // 识典编号的书不按形式认小标题：科仪文书里「伏以」「恭请」「惟冀」这样抬头另起的行比小节名多得多（试点 13 部，候选 463 个几乎都是这种）；
        // 小节以章名为准
        if (!shidian && b.type === 'paragraph' && [...text].length <= HEADING_MAX && !PUNCT.test(text)) {
          const next = nonEmpty[nonEmpty.indexOf(b) + 1];
          if (next && next.type === 'paragraph' && PUNCT.test(next.text)) {
            const excluded = cfg.notHeadings === true || (cfg.notHeadings ?? []).includes(text);
            sub = !excluded;
            headings.push({ juan: v.juan, text, next: next.text.trim().slice(0, 20), taken: sub, why: excluded ? (cfg.notHeadings === true ? '这部书的短句是名号列表' : '看过上下文，不是小标题') : '' });
          }
        }
        lines.push(b.type === 'title' ? `[题:${pending}${body}]` : sub ? `[题2:${pending}${body}]` : pending + body);
        pending = '';
      });
    });
    return { juan: v.juan, ...(v.title ? { title: v.title } : {}), markup: lines.join('\n') + '\n' };
  });
  const unused = book.chapters.filter((c) => !used.has(c.order)).map((c) => c.title);
  if (unused.length) throw new Error(`${book.bookId}：这些章节没有分到卷里：${unused.join('、')}`);
  const badFix = (cfg.fixes ?? []).filter((f) => fixCount.get(f.from) !== 1).map((f) => `${f.from}（${fixCount.get(f.from) ?? 0} 处）`);
  if (badFix.length) throw new Error(`${book.bookId}：改正的误字须恰好出现一次：${badFix.join('、')}`);
  for (const m of cfg.missing ?? []) gaps.push({ juan: m.juan, page: m.page, kind: '缺文（整理稿未录）', context: m.context });
  return { volumes, gaps, headings, dropped, credits };
}

const ROLE: Record<string, string> = { 撰: '撰', 注: '注', 註: '注', 疏: '疏', 述: '述', 集: '集', 編: '编', 编: '编', 校: '校', 傳: '传', 传: '传' };

/**
 * 识典书目拆错的撰者：「明·吳伯與」误拆成朝代「吳」、姓名「明伯與」。据书内署名逐条改正，键为整理稿原文；
 * 书目的朝代也跟着错了，改正过的书时代以改正后的撰者朝代为准。
 */
const AUTHOR_FIXES: Record<string, { text: string; note: string }> = {
  '[吴] 明伯與 撰': { text: '[明] 吳伯與 撰', note: '撰者据各卷卷端「延陵吴伯与福生隅解」改正（整理稿误作「[吴] 明伯与」）' },
  '[南朝陈] 明治安 撰': { text: '[明] 陳治安 撰', note: '撰者据《南华本义》卷三「会稽陈治安父注」、《附录》自叙署名改正（整理稿误作「[南朝陈] 明治安」）' },
  '[南朝宋] 清常星 撰': { text: '[清] 宋常星 撰', note: '撰者据书首康熙序「元老故臣宋龙渊所注道德经讲义」改正，常星字龙渊（整理稿误作「[南朝宋] 清常星」）' },
  '[南朝陈] 清銘珪 撰': { text: '[清] 陳銘珪 撰', note: '撰者据《长春道教源流》自序署「罗浮酥醪洞主陈教友」、卷三小传「名铭圭，字友珊，东莞人」改正（整理稿误作「[南朝陈] 清铭珪」）' },
};
export function fixAuthorText(authorText: string | undefined): { text: string; note?: string } {
  return AUTHOR_FIXES[(authorText ?? '').trim()] ?? { text: authorText ?? '' };
}

/** 「[北宋] 張伯端 撰，[南宋] 翁葆光 注，[元] 陳達靈 序」→ 撰者（角色不在数据规范之列的，如「序」，另列） */
export function parseAuthors(authorText: string, toS: (s: string) => string) {
  const authors: { name: string; role: string; dynasty?: string }[] = [];
  const others: string[] = [];
  for (const part of authorText.split(/[，,；;]/)) {
    const m = part.trim().match(/^(?:\[([^\]]+)\]\s*)?(.+?)\s+(\S+)$/);
    if (!m) continue;
    const [, dyn, name, role] = m;
    const r = ROLE[role];
    const n = toS(name.trim());
    if (r && n !== '佚名') authors.push({ name: n, role: r, ...(dyn && dyn !== '不详' ? { dynasty: toS(dyn) } : {}) });
    else if (!r) others.push(`${dyn ? `[${toS(dyn)}] ` : ''}${n} ${toS(role)}`);
  }
  return { authors, others };
}

/** 经文逐页锚点：[页序, 锚点片段, 第几次出现（默认 1）]；在去掉旧 [页:…] 的正文中按顺序匹配 */
export type PageAnchor = [number, string] | [number, string, number];

/** 去掉已有 [页:…] 后按 verified anchors 重新插入；遇 [题:/[题2: 开头时插到标记内，避免破坏段落级标记独占一行 */
export function applyPageAnchors(markup: string, anchors: PageAnchor[], label = ''): string {
  const clean = markup.replace(/\[页:[^\]]+\]/g, '');
  const marks: { at: number; page: number }[] = [];
  let pos = 0;
  for (const [page, pat, occ = 1] of anchors) {
    let sf = pos;
    let idx = -1;
    for (let k = 0; k < occ; k++) {
      idx = clean.indexOf(pat, sf);
      if (idx < 0) throw new Error(`${label} 第 ${page} 页锚点未找到（第 ${k + 1}/${occ} 次，自偏移 ${pos}）：${JSON.stringify(pat)}`);
      sf = idx + 1;
    }
    const hm = clean.slice(idx).match(/^\[(?:题\d*|偈|诗|赞|咒|标):/);
    marks.push({ at: hm ? idx + hm[0].length : idx, page });
    pos = idx + 1;
  }
  let out = '';
  let last = 0;
  for (const m of marks) {
    out += clean.slice(last, m.at) + `[页:${m.page}]`;
    last = m.at;
  }
  return out + clean.slice(last);
}
