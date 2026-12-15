/**
 * 用识典《藏外道书》清乾隆刘体恕 32 卷本（ZWDS0130）补齐 ZW0251《吕祖全书》中
 * 中文维基文库尚未校对的 10 卷（卷三至八、卷二十四至二十七），统一按原书卷次重排为 29 卷（000–028）。
 *
 * 用法（在仓库根目录）：
 *   npx --prefix backend tsx backend/scripts/wikisource/patch-zw0251.ts --shidian "D:\workspace\古书典籍抓取\output\ZWDS0130_吕祖全书\book.json"
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertBook, type Book, type VolumeConfig } from '../books/lib.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const args = process.argv.slice(2);
const argVal = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const shidianBookPath =
  argVal('--shidian') ??
  path.join('D:', 'workspace', '古书典籍抓取', 'output', 'ZWDS0130_吕祖全书', 'book.json');
const textDir = path.resolve(REPO_ROOT, 'data', 'ZW0251');

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** 缺失 10 卷在 ZWDS0130 中的章节序号（1-based order） */
const SUPPLEMENTS: { juan: number; title: string; chapters: number[] }[] = [
  { juan: 3, title: '卷三 文集上', chapters: range(72, 96) },
  { juan: 4, title: '卷四 文集下', chapters: range(97, 114) },
  { juan: 5, title: '卷五 詞集', chapters: range(115, 126) },
  { juan: 6, title: '卷六 指玄篇', chapters: range(127, 155) },
  { juan: 7, title: '卷七 忠誥', chapters: range(156, 162) },
  { juan: 8, title: '卷八 孝誥', chapters: range(163, 195) },
  { juan: 19, title: '卷二十四 玉樞寶經讚', chapters: range(347, 350) },
  { juan: 20, title: '卷二十五 葫頭集上', chapters: range(351, 364) },
  { juan: 21, title: '卷二十六 葫頭集下', chapters: range(365, 383) },
  { juan: 22, title: '卷二十七 涵三雜詠', chapters: range(384, 428) },
];

/** 规范顺序（共 29 卷：000 卷首 + 001..028），每项以卷标题锚定来源 */
const CANONICAL_ORDER: { juan: number; title: string; fromShidian?: boolean }[] = [
  { juan: 0, title: '卷首（序、凡例）' },
  { juan: 1, title: '卷一 呂祖本傳' },
  { juan: 2, title: '卷二 靈應事蹟' },
  { juan: 3, title: '卷三 文集上', fromShidian: true },
  { juan: 4, title: '卷四 文集下', fromShidian: true },
  { juan: 5, title: '卷五 詞集', fromShidian: true },
  { juan: 6, title: '卷六 指玄篇', fromShidian: true },
  { juan: 7, title: '卷七 忠誥', fromShidian: true },
  { juan: 8, title: '卷八 孝誥', fromShidian: true },
  { juan: 9, title: '卷九至十 前八品經' },
  { juan: 10, title: '卷十一 後八品經' },
  { juan: 11, title: '卷十二 五品仙經' },
  { juan: 12, title: '卷十三至十五 清微三品經' },
  { juan: 13, title: '卷十六至十八 參同經' },
  { juan: 14, title: '卷十九 聖德諸品經' },
  { juan: 15, title: '卷二十 金丹直指諸品經' },
  { juan: 16, title: '卷二十一 醒心真經' },
  { juan: 17, title: '卷二十二 四神咒經' },
  { juan: 18, title: '卷二十三 修真仙懺' },
  { juan: 19, title: '卷二十四 玉樞寶經讚', fromShidian: true },
  { juan: 20, title: '卷二十五 葫頭集上', fromShidian: true },
  { juan: 21, title: '卷二十六 葫頭集下', fromShidian: true },
  { juan: 22, title: '卷二十七 涵三雜詠', fromShidian: true },
  { juan: 23, title: '卷二十八 涵三語錄' },
  { juan: 24, title: '卷二十九至三十 修真傳道論' },
  { juan: 25, title: '卷三十一 敲爻歌沁園春註解' },
  { juan: 26, title: '卷三十二 呂祖誥附諸誥' },
  { juan: 27, title: '卷三十三 附靈寶畢法' },
  { juan: 28, title: '附 九品仙經' },
];

/** 仅转换正文与标题内容，保留标记关键字（[题:/[题2:/[注:/[偈:/[页:/[缺]）与「卷」字 */
function convertMarkupToTrad(markup: string, toT: (s: string) => string): string {
  const keepJuan = (src: string, out: string) => {
    const a = [...src];
    const b = [...out];
    if (a.length !== b.length) return out;
    return b.map((ch, i) => (a[i] === '卷' ? '卷' : ch)).join('');
  };
  const conv = (s: string) => keepJuan(s, toT(s));
  // 按标记拆分：[题:...]、[题2:...]、[注:...]、[偈:...]、[页:...]、[缺]
  return markup.replace(/(\[(?:题2?|注|偈|页):|\[缺\]|\])|([^[\]]+)/g, (m, tag, text) => {
    if (tag) return tag;
    return conv(text);
  });
}

async function main() {
  if (!fs.existsSync(shidianBookPath)) {
    throw new Error(`找不到 ZWDS0130 book.json：${shidianBookPath}`);
  }
  const metaPath = path.join(textDir, 'text.json');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
    id: string;
    title: string;
    summary?: string;
    volumes: { juan_no: number; title: string }[];
    source: { base_edition: string; digital: string; license: string; notes?: string };
    [k: string]: unknown;
  };

  // 先把现有维基文库各卷按卷名读入内存（支持幂等重跑）
  const existingByTitle = new Map<string, string>();
  for (const v of meta.volumes) {
    const file = path.join(textDir, `${String(v.juan_no).padStart(3, '0')}.txt`);
    if (fs.existsSync(file)) {
      existingByTitle.set(v.title, fs.readFileSync(file, 'utf8'));
    }
  }

  const [{ Converter: T2CN }, { Converter: CN2T }] = await Promise.all([
    import('opencc-js/t2cn'),
    import('opencc-js/cn2t'),
  ]);
  const toS = T2CN({ from: 't', to: 'cn' });
  const toT = CN2T({ from: 'cn', to: 't' });

  const book = JSON.parse(fs.readFileSync(shidianBookPath, 'utf8')) as Book;
  const wantOrders = new Set(SUPPLEMENTS.flatMap((s) => s.chapters));
  const subBook: Book = { ...book, chapters: book.chapters.filter((c) => wantOrders.has(c.order)) };
  const volCfgs: VolumeConfig[] = SUPPLEMENTS.map((s) => ({
    juan: s.juan,
    title: s.title,
    chapters: s.chapters,
    keepTitle: true,
  }));
  const converted = convertBook(subBook, { volumes: volCfgs, mode: 'shidian', toS });
  const shidianByTitle = new Map<string, string>();
  for (const v of converted.volumes) {
    const tradMarkup = convertMarkupToTrad(v.markup, toT);
    shidianByTitle.set(v.title ?? '', tradMarkup);
  }

  // 校验所有 29 卷齐全
  const outFiles: { juan: number; title: string; content: string; src: 'wikisource' | 'shidian' }[] = [];
  for (const slot of CANONICAL_ORDER) {
    if (slot.fromShidian) {
      const content = shidianByTitle.get(slot.title);
      if (!content || !content.trim()) throw new Error(`补录卷为空：${slot.title}`);
      outFiles.push({ juan: slot.juan, title: slot.title, content, src: 'shidian' });
    } else {
      const content = existingByTitle.get(slot.title);
      if (!content || !content.trim()) throw new Error(`找不到现有维基文库卷：${slot.title}`);
      outFiles.push({ juan: slot.juan, title: slot.title, content, src: 'wikisource' });
    }
  }

  // 清理旧 .txt 并写入规范 000–028.txt
  for (const f of fs.readdirSync(textDir)) {
    if (/^\d{3}\.txt$/.test(f)) fs.unlinkSync(path.join(textDir, f));
  }
  let addedChars = 0;
  let totalChars = 0;
  for (const item of outFiles) {
    const fpath = path.join(textDir, `${String(item.juan).padStart(3, '0')}.txt`);
    fs.writeFileSync(fpath, item.content, 'utf8');
    const plainLen = item.content.replace(/\[(?:题2?|注|偈|页):|\[缺\]|\]|\s/g, '').length;
    totalChars += plainLen;
    if (item.src === 'shidian') addedChars += plainLen;
  }

  meta.volumes = outFiles.map((x) => ({ juan_no: x.juan, title: x.title }));
  meta.summary =
    '清乾隆七年（1742）义陵无我子刘体恕汇辑之吕纯阳祖师经忏、内丹、传记、诗词与劝善总集（三十二卷并附卷全本）。卷首、卷一至二、卷九至二十三、卷二十八至三十三及附九品仙经据中文维基文库已校本，卷三至八（文集、词集、指玄篇、忠孝诰）与卷二十四至二十七（玉枢宝经赞、葫头集、涵三杂咏）据《藏外道书》清乾隆七年刊本（ZWDS0130）补齐，全书首尾完具。';
  meta.source.notes =
    '《藏外道书》《中华续道藏》收（识典编号 ZHXDZ179、ZWDS0130；邵志琳增订六十四卷本另收于 OT0125）；卷首、卷一至二、卷九至二十三、卷二十八至三十三及附九品仙经据中文维基文库（rev.1450739，CC BY-SA 4.0），卷三至八与卷二十四至二十七据《藏外道书》清乾隆七年刊本（ZWDS0130，CC BY-SA 4.0）补齐并统一转为繁体；本站修改：按三十二卷原次编为 29 卷（000–028），保留原小字夹注与章节标题，删去维基页眉版权框与整理稿冗余行';
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');

  console.log(`[patch-zw0251] 已补齐 10 卷（+${addedChars.toLocaleString()} 字），ZW0251 现共 ${outFiles.length} 卷、约 ${totalChars.toLocaleString()} 字`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
