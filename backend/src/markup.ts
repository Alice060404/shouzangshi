/**
 * 正文标记解析（数据规范 §5）：`[关键字:内容]` → 结构化文档（AST）。
 *
 * 导入时：原始文本 → parse() → 自动修正标点 → 校验 → 存储
 *   - raw   规范化后的标记文本（stringify 生成，可再次解析，保留为权威文本）
 *   - doc   AST（JSON），阅读页直接渲染，不在浏览器里再解析
 *   - plain 去掉标记的纯文本（正文 / 注文分开），用于检索与上下文片段
 */

/* ---------- AST ---------- */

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
  | { k: '偈'; c: Inline[] }
  | { k: '阵'; c: Inline[] } // 字阵的一行（底本按图形排字，照原行列排出；竖排即一列）
  | { k: '图'; src: string; cap: Inline[] };

export type Doc = Block[];

export interface Issue {
  level: 'error' | 'warn';
  line?: number;
  msg: string;
}

/* ---------- 关键字（繁体写法视同简体） ---------- */

const KEYWORDS: Record<string, string> = {
  题: '题', 題: '题',
  题2: '题2', 題2: '题2',
  注: '注', 疏: '疏', 偈: '偈',
  图: '图', 圖: '图',
  阵: '阵', 陣: '阵',
  校: '校',
  页: '页', 頁: '页',
  字: '字',
  圈: '圈',
  框: '框',
};
const PARA = new Set(['题', '题2', '偈', '图', '阵']);
const isIDC = (ch: string | undefined) => {
  if (!ch) return false;
  const c = ch.codePointAt(0)!;
  return (c >= 0x2ff0 && c <= 0x2fff) || c === 0x31ef;
};

/* ---------- 解析 ---------- */

interface RawMark {
  kw: string; // 规范化后的关键字；'ids' / '缺' / 'bad'
  c: RawNode[];
}
type RawNode = string | RawMark;

/** 解析一行；返回块（空行为 null）及问题列表 */
export function parseLine(line: string, lineNo?: number): { block: Block | null; issues: Issue[] } {
  const issues: Issue[] = [];
  const err = (msg: string) => issues.push({ level: 'error', line: lineNo, msg });
  const warn = (msg: string) => issues.push({ level: 'warn', line: lineNo, msg });

  let src = line.replace(/\s+$/u, '');
  if (/^[ \t　]+/u.test(src)) {
    warn('行首有空格或缩进，已去掉（缩进由阅读页决定）');
    src = src.replace(/^[ \t　]+/u, '');
  }
  if (src.includes('\t')) {
    warn('含制表符，已去掉');
    src = src.replace(/\t/g, '');
  }
  if (!src) return { block: null, issues };

  const chars = [...src];
  let i = 0;

  const parseSeq = (depth: number): RawNode[] => {
    const out: RawNode[] = [];
    let text = '';
    const flush = () => {
      if (text) out.push(text);
      text = '';
    };
    while (i < chars.length) {
      const ch = chars[i];
      if (ch === '\\') {
        const nx = chars[i + 1];
        if (nx === '[' || nx === ']' || nx === '\\') {
          text += nx;
          i += 2;
        } else {
          err('反斜杠后只能是 [ ] \\');
          i++;
        }
        continue;
      }
      if (ch === '[') {
        flush();
        i++;
        const inner = parseSeq(depth + 1);
        if (chars[i] !== ']') {
          err('方括号未闭合');
          out.push(...inner);
          return out;
        }
        i++;
        out.push(classify(inner));
        continue;
      }
      if (ch === ']') {
        if (depth === 0) {
          err('多余的 ]');
          i++;
          continue;
        }
        break;
      }
      text += ch;
      i++;
    }
    flush();
    return out;
  };

  const classify = (inner: RawNode[]): RawMark => {
    const first = inner[0];
    if (typeof first === 'string') {
      if (isIDC([...first][0])) {
        if (inner.length > 1) err('组字式内不能再含标记');
        return { kw: 'ids', c: [first] };
      }
      if (first === '缺' && inner.length === 1) return { kw: '缺', c: [] };
      const m = first.match(/^([^:：\[\]]{1,3})([:：])/u);
      if (m) {
        const kw = KEYWORDS[m[1]];
        if (!kw) {
          err(`未知关键字「${m[1]}」`);
          return { kw: 'bad', c: [] };
        }
        if (m[2] === '：') warn(`[${m[1]}：…] 用了全角冒号，已改为半角`);
        const rest = first.slice(m[0].length);
        return { kw, c: (rest ? [rest] : ([] as RawNode[])).concat(inner.slice(1)) };
      }
    }
    err('无法识别的方括号内容（关键字须写成 [关键字:内容]）');
    return { kw: 'bad', c: [] };
  };

  const nodes = parseSeq(0);
  if (i < chars.length) err('方括号未闭合');

  const flat = (c: RawNode[]) => c.map((n) => (typeof n === 'string' ? n : '')).join('');
  const onlyText = (m: RawMark) => m.c.every((n) => typeof n === 'string');

  // 转成 Inline，并检查嵌套规则（§5.2-4）
  const toInline = (list: RawNode[], parent: string | null): Inline[] => {
    const out: Inline[] = [];
    for (const n of list) {
      if (typeof n === 'string') {
        out.push(n);
        continue;
      }
      switch (n.kw) {
        case 'bad':
          break;
        case 'ids':
          out.push({ k: 'ids', v: n.c[0] as string });
          break;
        case '缺':
          out.push({ k: '缺' });
          break;
        case '字': {
          const v = flat(n.c).trim();
          if (!onlyText(n) || !/^g\d{6}$/.test(v)) err(`[字:${v}] 编号须为 g + 6 位数字`);
          out.push({ k: '字', v });
          break;
        }
        case '圈':
        case '框': {
          // 圈字、框字：字级标记，里面只能是文字、组字式、缺字
          if (n.c.some((x) => typeof x !== 'string' && !['ids', '缺'].includes(x.kw))) err(`[${n.kw}:…] 里只能是文字、组字式或缺字`);
          const c = toInline(n.c, n.kw);
          if (!c.length) err(`[${n.kw}:…] 内容为空`);
          out.push({ k: n.kw, c });
          break;
        }
        case '页':
          // 页码只是位置锚点：底本换页常落在注文、偈颂中间，因此允许出现在注、疏、题、偈内，但不能在校勘记、图说里
          if (parent === '校' || parent === '图') err(`[页:…] 不能放在 [${parent}:…] 里`);
          if (!onlyText(n)) err('[页:…] 内只能是页码文字');
          out.push({ k: '页', v: flat(n.c).trim() });
          break;
        case '校':
          if (parent && !['注', '疏', '题', '题2', '偈', '阵'].includes(parent)) err(`[校:…] 不能放在 [${parent}:…] 里`);
          if (parent === '校') err('[校:…] 不能嵌套');
          out.push({ k: '校', c: toInline(n.c, '校') });
          break;
        case '注':
        case '疏':
          if (parent) err(`[${n.kw}:…] 不能放在 [${parent}:…] 里`);
          out.push({ k: n.kw, c: toInline(n.c, n.kw) });
          break;
        default:
          // 段落级标记出现在行内
          err(`[${n.kw}:…] 必须独占一行`);
      }
    }
    return out;
  };

  // 段落级：整行只有一个标记
  if (nodes.length === 1 && typeof nodes[0] !== 'string') {
    const m = nodes[0];
    if (PARA.has(m.kw)) {
      if (m.kw === '图') {
        const first = typeof m.c[0] === 'string' ? (m.c[0] as string) : '';
        const bar = first.indexOf('|');
        const pathPart = (bar >= 0 ? first.slice(0, bar) : first).trim();
        const capFirst = bar >= 0 ? first.slice(bar + 1) : '';
        const capNodes: RawNode[] = (capFirst ? [capFirst] : ([] as RawNode[])).concat(m.c.slice(1));
        if (bar < 0 && m.c.length > 1) err('[图:…] 路径与图说之间须用 | 分隔');
        if (!/^figures\/[A-Za-z0-9_\-./]+\.(webp|png|jpe?g|svg)$/i.test(pathPart) || pathPart.includes('..'))
          err(`[图:${pathPart}] 路径须形如 figures/编号/001-01.webp`);
        if (capNodes.some((x) => typeof x === 'string' && x.includes('|'))) err('[图:…] 图说中不能再有 |');
        return { block: { k: '图', src: pathPart, cap: toInline(capNodes, '图') }, issues };
      }
      const c = toInline(m.c, m.kw);
      if (m.kw === '偈') return { block: { k: '偈', c }, issues };
      if (m.kw === '阵') return { block: { k: '阵', c }, issues };
      return { block: { k: '题', l: m.kw === '题2' ? 2 : 1, c }, issues };
    }
    if (m.kw === '注') return { block: { k: '注段', c: toInline(m.c, '注') }, issues };
  }
  return { block: { k: 'p', c: toInline(nodes, null) }, issues };
}

/** 解析整卷 */
export function parseVolume(text: string): { doc: Doc; issues: Issue[] } {
  const doc: Doc = [];
  const issues: Issue[] = [];
  text.split('\n').forEach((line, idx) => {
    const r = parseLine(line, idx + 1);
    issues.push(...r.issues);
    if (r.block) doc.push(r.block);
  });
  return { doc, issues };
}

/* ---------- 序列化（规范化后的权威文本） ---------- */

const esc = (s: string) => s.replace(/[\\[\]]/g, (m) => `\\${m}`);

function inlineToText(list: Inline[]): string {
  return list
    .map((n) => {
      if (typeof n === 'string') return esc(n);
      switch (n.k) {
        case 'ids':
          return `[${n.v}]`;
        case '缺':
          return '[缺]';
        case '字':
          return `[字:${n.v}]`;
        case '页':
          return `[页:${n.v}]`;
        default:
          return `[${n.k}:${inlineToText(n.c)}]`;
      }
    })
    .join('');
}

export function stringify(doc: Doc): string {
  return (
    doc
      .map((b) => {
        switch (b.k) {
          case 'p':
            return inlineToText(b.c);
          case '题':
            return `[${b.l === 2 ? '题2' : '题'}:${inlineToText(b.c)}]`;
          case '注段':
            return `[注:${inlineToText(b.c)}]`;
          case '偈':
            return `[偈:${inlineToText(b.c)}]`;
          case '阵':
            return `[阵:${inlineToText(b.c)}]`;
          case '图':
            return `[图:${b.src}${b.cap.length ? `|${inlineToText(b.cap)}` : ''}]`;
        }
      })
      .join('\n') + '\n'
  );
}

/* ---------- 遍历工具 ---------- */

/** 对所有正文文字节点（不含组字式、字图编号、图片路径、页码）做变换 */
export function mapText(doc: Doc, fn: (s: string) => string): Doc {
  const mi = (list: Inline[]): Inline[] =>
    list.map((n) => {
      if (typeof n === 'string') return fn(n);
      if (n.k === '注' || n.k === '疏' || n.k === '校' || n.k === '圈' || n.k === '框') return { k: n.k, c: mi(n.c) } as Inline;
      return n;
    });
  return doc.map((b) => (b.k === '图' ? { ...b, cap: mi(b.cap) } : { ...b, c: mi(b.c) }) as Block);
}

/** 收集所有文字节点（用于标点检查等） */
export function textNodes(doc: Doc): string[] {
  const out: string[] = [];
  const walk = (list: Inline[]) => {
    for (const n of list) {
      if (typeof n === 'string') out.push(n);
      else if (n.k === '注' || n.k === '疏' || n.k === '校' || n.k === '圈' || n.k === '框') walk(n.c);
    }
  };
  for (const b of doc) walk(b.k === '图' ? b.cap : b.c);
  return out;
}

/* ---------- 纯文本（检索、片段） ---------- */

/**
 * 正文纯文本（标题、段落、偈、图说）与注文纯文本（夹注、疏、整段注）分开；校勘记、页码不参与。
 * 缺字用 □ 占位（检索时作为分隔，不与任何字匹配）；组字式整体保留，字图有组字式时用组字式。
 */
export function toPlain(doc: Doc, glyphIds: Record<string, string> = {}): { body: string; notes: string } {
  const body: string[] = [];
  const notes: string[] = [];
  const walk = (list: Inline[], sink: string[], noteSink: string[]): string => {
    let s = '';
    for (const n of list) {
      if (typeof n === 'string') s += n;
      else if (n.k === 'ids') s += n.v;
      else if (n.k === '字') s += glyphIds[n.v] ?? '□';
      else if (n.k === '缺') s += '□';
      else if (n.k === '圈' || n.k === '框') s += walk(n.c, sink, noteSink); // 圈字、框字按字本身检索
      else if (n.k === '注' || n.k === '疏') noteSink.push(walk(n.c, noteSink, noteSink));
      // 校、页：不进入检索文本
    }
    return s;
  };
  for (const b of doc) {
    if (b.k === '注段') notes.push(walk(b.c, notes, notes));
    else if (b.k === '图') body.push(walk(b.cap, body, notes));
    else body.push(walk(b.c, body, notes));
  }
  return { body: body.filter(Boolean).join('\n'), notes: notes.filter(Boolean).join('\n') };
}

/** 文档中引用的图片与字图（用于检查文件是否存在） */
export function references(doc: Doc): { figures: string[]; glyphs: string[] } {
  const figures: string[] = [];
  const glyphs: string[] = [];
  const walk = (list: Inline[]) => {
    for (const n of list) {
      if (typeof n === 'string') continue;
      if (n.k === '字') glyphs.push(n.v);
      else if (n.k === '注' || n.k === '疏' || n.k === '校' || n.k === '圈' || n.k === '框') walk(n.c);
    }
  };
  for (const b of doc) {
    if (b.k === '图') {
      figures.push(b.src);
      walk(b.cap);
    } else walk(b.c);
  }
  return { figures, glyphs };
}

/* ---------- 标点（§6） ---------- */

const CJK = /[\p{Script=Han}　-〿＀-￯□]/u;
const ASCII_PUNCT: Record<string, string> = { ',': '，', ';': '；', ':': '：', '?': '？', '!': '！', '(': '（', ')': '）' };

/**
 * 自动修正：弯引号 → 直角引号；中文语境中的半角标点 → 全角。返回修正后的文档与修正次数。
 * （英文、数字之间的半角符号保持不变，如 3.14、Unicode）
 */
export function normalizePunct(doc: Doc): { doc: Doc; quotes: number; ascii: number } {
  let quotes = 0;
  let ascii = 0;
  const fix = (s: string) => {
    let out = s.replace(/[“”‘’]/g, (q) => {
      quotes++;
      return { '“': '「', '”': '」', '‘': '『', '’': '』' }[q]!;
    });
    out = out.replace(/\.{3,}/g, (m, idx: number, all: string) => {
      const near = (all[idx - 1] ?? '') + (all[idx + m.length] ?? '');
      if (!CJK.test(near)) return m;
      ascii++;
      return '……';
    });
    const arr = [...out];
    for (let k = 0; k < arr.length; k++) {
      const ch = arr[k];
      const full = ASCII_PUNCT[ch] ?? (ch === '.' ? '。' : undefined);
      if (!full) continue;
      const prev = arr[k - 1] ?? '';
      const next = arr[k + 1] ?? '';
      if (ch === '.' && /\d/.test(prev) && /\d/.test(next)) continue;
      if (CJK.test(prev) || (CJK.test(next) && ch !== '.')) {
        arr[k] = full;
        ascii++;
      }
    }
    return arr.join('');
  };
  return { doc: mapText(doc, fix), quotes, ascii };
}

const ANY_PUNCT = /[，。、；：？！「」『』（）《》〈〉…—·“”‘’]/u;
const JUDOU_ALLOWED = new Set(['。', '、']);

/** 按声明的标点类型检查；返回首个违规字符（最多列 5 个不同字符） */
export function checkPunct(doc: Doc, mode: 'modern' | 'judou' | 'none'): string[] {
  if (mode === 'modern') return [];
  const bad = new Set<string>();
  for (const s of textNodes(doc))
    for (const ch of s) {
      if (!ANY_PUNCT.test(ch)) continue;
      if (mode === 'judou' && JUDOU_ALLOWED.has(ch)) continue;
      bad.add(ch);
      if (bad.size >= 5) return [...bad];
    }
  return [...bad];
}
