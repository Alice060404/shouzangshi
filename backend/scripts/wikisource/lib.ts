/**
 * 中文维基文库（zh.wikisource.org）MediaWiki API 解析与转 DATA_SPEC 工具。
 *
 * 选用 action=parse（HTML 输出）：自动展开 <pages>（ProofreadPage 校对页嵌入）、{{雙行夾注}}、{{簡轉繁}} 等模板，
 * 再将结构化 HTML 转换为本站 DATA_SPEC v0.4 规范的正文标记（[题:]、[题2:]、[注:]、[偈:]）。
 */

const UA = 'qingwei-archive/1.0 (https://dao.litcheng.com)';
const API = 'https://zh.wikisource.org/w/api.php';

const PUA_RE = /[\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu;

/** 常见 HTML 实体解码 */
export function decodeHtml(s: string): string {
  const NAMED: Record<string, string> = {
    nbsp: ' ',
    ensp: ' ',
    emsp: '　',
    thinsp: ' ',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    mdash: '—',
    ndash: '–',
    hellip: '…',
    middot: '·',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    times: '×',
  };
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, dec, hex, name) => {
    if (dec) return String.fromCodePoint(Number(dec));
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    return NAMED[name.toLowerCase()] ?? m;
  });
}

/** 正文普通文字清洗：解实体、NFC、去零宽与控制符、转义半角方括号、私用区→[缺] */
export function cleanInline(raw: string): string {
  let s = decodeHtml(raw)
    .normalize('NFC')
    .replace(/[\u200B-\u200F\uFEFF\u00AD]/g, '')
    .replace(/\r?\n+/g, '')
    .replace(/\t+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/\[/g, '〔')
    .replace(/\]/g, '〕');
  s = s.replace(PUA_RE, '[缺]');
  return s;
}

/** 用线性标签深度计数器精确移除匹配条件的嵌套 HTML 元素（避免正则跨多层嵌套误删正文） */
function removeElements(html: string, tag: string, shouldDrop: (openTag: string) => boolean): string {
  const re = new RegExp(`<(\\/?)${tag}\\b[^>]*>`, 'gi');
  let out = '';
  let last = 0;
  let depth = 0;
  for (const m of html.matchAll(re)) {
    const isClose = m[1] === '/';
    const selfClose = !isClose && m[0].endsWith('/>');
    const idx = m.index!;
    if (depth === 0) {
      if (!isClose && shouldDrop(m[0])) {
        out += html.slice(last, idx);
        if (selfClose) {
          last = idx + m[0].length;
        } else {
          depth = 1;
        }
      }
    } else {
      if (isClose) {
        depth--;
        if (depth === 0) last = idx + m[0].length;
      } else if (!selfClose) {
        depth++;
      }
    }
  }
  if (depth === 0) out += html.slice(last);
  return out;
}

const DROP_CLASS_RE =
  /\b(?:ws-header|headertemplate|ws-noexport|license|navbox|ambox|mbox|ombox|toc|noprint|mw-editsection|pagenum|prp-pagequality|thumb|gallery|printfooter|sisterproject|dablink|hatnote|metadata|plainlinks|reference|references|reflist|mw-empty-elt)\b/i;
const DROP_ID_RE = /\bid=["'](?:header|ws-header|toc|catlinks)["']/i;
/** 维基文库站务模板残留行过滤（版权声明、姐妹计划、丛书提示等） */
export const WS_BOILERPLATE_RE =
  /^(?:(?:本|此).{0,6}作品在全世界都[属屬][于於]公有[领領]域|\d{4}年\d+月\d+日[，,]?[这這]部作品在原著作[国國]家或地[区區][属屬][于於]公有[领領]域|(?:[参參][见見阅閱])?[维維]基百科|本作品收[录錄][于於]《|此[页頁]面的[内內]容|Public domain)|姊妹[计計][划劃][:：]/i;
/** 维基文库前后章导航条与顶栏元信息残留行过滤 */
export const WS_NAV_RE = /^←[\s　]|[\s　]→$|^上一[卷章回篇]|^下一[卷章回篇]|[\s　]作者[:：]/;
const shouldDropEl = (openTag: string) => DROP_ID_RE.test(openTag) || (/\bclass=["'][^"']+["']/i.test(openTag) && DROP_CLASS_RE.test(openTag));

/** 去掉维基文库页面里的非正文块（顶栏、版权框、目录、编辑链接、页码锚点、缩略图、注释引用编号等） */
function stripNonBody(html: string): string {
  let s = html;
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(?:style|script|noscript|figure)\b[^>]*>[\s\S]*?<\/(?:style|script|noscript|figure)>/gi, '');
  s = removeElements(s, 'table', shouldDropEl);
  s = removeElements(s, 'div', shouldDropEl);
  s = removeElements(s, 'ol', shouldDropEl);
  s = removeElements(s, 'span', shouldDropEl);
  s = removeElements(s, 'sup', shouldDropEl);
  return s;
}

/** 把一段 HTML 片段转成行内文本（保留小字夹注为 [注:...]） */
function htmlInlineToMarkup(frag: string): string {
  // 处理双行夹注 / <small> 夹注（忽略只含空白或嵌套标记的空注）
  let s = frag.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<span\b[^>]*class=["'][^"']*(?:zh-double-note|small|inline-note|ws-small)[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi, (_, inner) => {
    const t = cleanInline(inner.replace(/<[^>]+>/g, '')).trim();
    return t ? `\x01NOTE_START\x02${t}\x01NOTE_END\x02` : '';
  });
  s = s.replace(/<small\b[^>]*>([\s\S]*?)<\/small>/gi, (_, inner) => {
    const t = cleanInline(inner.replace(/<[^>]+>/g, '')).trim();
    return t ? `\x01NOTE_START\x02${t}\x01NOTE_END\x02` : '';
  });
  // 去掉其余 HTML 标签
  s = s.replace(/<[^>]+>/g, '');
  // 按行切分，分别清洗并还原夹注标记
  return s
    .split('\n')
    .map((line) => {
      const cleaned = cleanInline(line)
        .replace(/\x01NOTE_START\x02([^\x01]*?)\x01NOTE_END\x02/g, (_, n) => `[注:${n}]`)
        .replace(/^[\s　]+|[\s　]+$/g, '');
      return cleaned;
    })
    .filter(Boolean)
    .join('\n');
}

export interface ConvertOptions {
  /** 跳过正文首部中与卷名/经名重复的标题 */
  dropTitles?: string[];
  /** 跳过某些现代编者章节（按标题正则匹配，跳至下一个同级或高级标题） */
  skipSectionHeadings?: RegExp[];
  /** 清洗标题文本（如去掉现代编者添加的分类前缀） */
  cleanHeading?: (h: string) => string;
  /** 是否忽略第一个标题之前的内容（用于跳过现代编者导语） */
  dropBeforeFirstHeading?: boolean;
  /** 标题最低级别映射（默认 h2→[题:], h3/h4→[题2:]；若全页只有 h3 可设 baseHeading=3） */
  baseHeading?: 2 | 3;
  /** 四库全书等整页用 <poem> 包裹的散文：去掉 [偈:] 前缀改为普通段落 */
  unwrapPoem?: boolean;
}

/**
 * 将 MediaWiki parse 返回的 HTML 转成 DATA_SPEC 正文行数组。
 */
export function htmlToSpecLines(html: string, opts: ConvertOptions = {}): string[] {
  let s = stripNonBody(html);
  // 若有 prp-pages-output，尽量保持顺序但把整个文档视为块流
  // 规范化 <div class="mw-heading mw-heading2"><h2...>Title</h2></div> → <h2...>Title</h2>
  s = s.replace(/<div\b[^>]*class=["'][^"']*mw-heading[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi, '$1');
  // 兼容 {{VtextStart}} 竖排单行 div（ws-dynlayout-disable）→ 转为 <p> 提取正文
  s = s.replace(/<div\b[^>]*class=["'][^"']*\bws-dynlayout-disable\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi, '<p>$1</p>');

  const lines: string[] = [];
  const baseH = opts.baseHeading ?? 2;
  let seenHeading = false;
  let skipUntilLevel = 0;

  // 提取顶层块级元素：h1-h6、div.poem、p、li、tr、blockquote、dd、dt
  // 策略：把 div.poem 整体作为原子块，其余逐块扫描
  const TOKEN_RE =
    /<div\b[^>]*class=["'][^"']*\bpoem\b[^"']*["'][^>]*>([\s\S]*?)<\/div>|<h([1-6])\b[^>]*>([\s\S]*?)<\/h\2>|<p\b[^>]*>([\s\S]*?)<\/p>|<li\b[^>]*>([\s\S]*?)<\/li>|<tr\b[^>]*>([\s\S]*?)<\/tr>|<dd\b[^>]*>([\s\S]*?)<\/dd>|<dt\b[^>]*>([\s\S]*?)<\/dt>/gi;

  for (const m of s.matchAll(TOKEN_RE)) {
    const [, poemInner, hLevelStr, hInner, pInner, liInner, trInner, ddInner, dtInner] = m;

    if (hLevelStr !== undefined) {
      const level = Number(hLevelStr);
      let title = cleanInline(hInner.replace(/<[^>]+>/g, ''))
        .replace(/〔编辑〕|〔編輯〕/g, '')
        .trim();
      if (!title) continue;
      if (opts.cleanHeading) title = opts.cleanHeading(title).trim();
      if (!title) continue;

      if (skipUntilLevel && level <= skipUntilLevel) skipUntilLevel = 0;
      if (opts.skipSectionHeadings?.some((re) => re.test(title))) {
        skipUntilLevel = level;
        continue;
      }
      if (skipUntilLevel) continue;

      seenHeading = true;
      if (lines.length === 0 && opts.dropTitles?.some((dt) => dt === title)) continue;
      const tag = level <= baseH ? '题' : '题2';
      lines.push(`[${tag}:${title}]`);
      continue;
    }

    if (skipUntilLevel) continue;
    if (opts.dropBeforeFirstHeading && !seenHeading) continue;

    if (poemInner !== undefined) {
      const text = htmlInlineToMarkup(poemInner);
      for (const ln of text.split('\n')) {
        const t = ln.trim();
        if (t) lines.push(opts.unwrapPoem ? t : `[偈:${t}]`);
      }
      continue;
    }

    if (trInner !== undefined) {
      // 跳过纯布局或导览表格里误漏的短无意义行
      const cells = [...trInner.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)]
        .map((c) => htmlInlineToMarkup(c[1]).replace(/\n+/g, '　').trim())
        .filter(Boolean);
      if (cells.length) {
        const joined = cells.join('　');
        if (!WS_NAV_RE.test(joined) && !WS_BOILERPLATE_RE.test(joined)) {
          lines.push(joined);
        }
      }
      continue;
    }

    const rawFrag = pInner ?? liInner ?? ddInner ?? dtInner ?? '';
    const text = htmlInlineToMarkup(rawFrag);
    for (const ln of text.split('\n')) {
      const t = ln.trim();
      if (!t) continue;
      // 过滤维基文库残余提示语、前后章导览条与公有领域声明
      if (WS_BOILERPLATE_RE.test(t) || WS_NAV_RE.test(t)) continue;
      if (lines.length === 0 && opts.dropTitles?.some((dt) => dt === t)) continue;
      lines.push(t);
    }
  }

  // 合并相邻完全重复的标题；若整段只有一个 [注:...] 保留为整段注（DATA_SPEC §5.1 原生支持）
  const dedup: string[] = [];
  for (const ln of lines) {
    if (dedup.length && dedup[dedup.length - 1] === ln && /^\[题2?:/.test(ln)) continue;
    dedup.push(ln);
  }
  return dedup;
}

/** 自动判定字形：抽查常见繁简特征字 */
export function detectScript(text: string): 'simp' | 'trad' {
  const tradChars = (text.match(/[與為無說經書學問體氣陰陽萬寶靈聖賢國時來後從這們見門問開關發進還達過遠長馬鳥魚龍龜]/g) ?? []).length;
  const simpChars = (text.match(/[与为无说经书学问体气阴阳万宝灵圣贤国时来后从这们见门问开关发进还达过远长马鸟鱼龙龟]/g) ?? []).length;
  return simpChars > tradChars ? 'simp' : 'trad';
}

/** 自动判定标点模式（严格对齐 backend/src/markup.ts checkPunct） */
export function detectPunct(text: string): 'modern' | 'judou' | 'none' {
  const plain = text.replace(/\[(?:题2?|注|偈|缺)(?::[^\]]*)?\]/g, '');
  const any = /[，。、；：？！「」『』（）《》〈〉…—·“”‘’]/.test(plain);
  const modern = /[，；：？！「」『』（）《》〈〉…—·“”‘’]/.test(plain);
  return !any ? 'none' : modern ? 'modern' : 'judou';
}

/** 请求维基文库 API（带礼貌延时与重试） */
export async function wsApi(params: Record<string, string | number>): Promise<Record<string, unknown>> {
  const u = new URL(API);
  for (const [k, v] of Object.entries({ format: 'json', ...params })) u.searchParams.set(k, String(v));
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as Record<string, unknown>;
    } catch (e) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 1000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/** 拉取单个维基文库页面展开后的 HTML 与 revision id */
export async function fetchWsPage(pageTitle: string): Promise<{ title: string; revid: number; html: string }> {
  const d = (await wsApi({
    action: 'parse',
    page: pageTitle,
    prop: 'text|revid',
    redirects: 1,
    disablelimitreport: 1,
    disableeditsection: 1,
  })) as { error?: { code: string; info: string }; parse?: { title: string; revid: number; text: { '*': string } } };
  if (d.error || !d.parse) throw new Error(`Wikisource parse failed for "${pageTitle}": ${d.error?.info ?? 'empty'}`);
  return { title: d.parse.title, revid: d.parse.revid, html: d.parse.text['*'] };
}

/** 延时（礼貌控制请求频率） */
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
