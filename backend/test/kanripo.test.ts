import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { coarseEra, convertVolume, detectPunctuation, kanripoIds, mapEntry, parseCatalog, tidyPunct, type CatalogEntry } from '../scripts/kanripo/lib.js';
import { parseVolume } from '../src/markup.js';

const { Converter } = await import('opencc-js/t2cn');
const toS = Converter({ from: 't', to: 'cn' });
/** 测试样本按 Windows 检出后的样子用 CRLF 连接 */
const crlf = (lines: string[]) => lines.join('\r\n') + '\r\n';
const convert = (lines: string[], title: string) => convertVolume(crlf(lines), [title], toS);

describe('Kanripo 正文转换：文件头没写 BASEEDITION', () => {
  it('正文标的是涵芬楼叶码就收，别的版本不收', () => {
    const lines = (ed: string) => [
      '#+TITLE: 測試經',
      `<pb:KR5x0001_${ed}_000-001a>¶`,
      '一二三四五六七八九十一二三四五六七¶',
      `<pb:KR5x0001_${ed}_000-001b>¶`,
      '八九十¶',
    ];
    assert.equal(convert(lines('HFL'), '測試經').markup.match(/\[页:[^\]]+\]/g)?.join(''), '[页:0-1a][页:0-1b]');
    assert.doesNotMatch(convert(lines('SJB'), '測試經').markup, /页:/);
  });
});

describe('Kanripo 正文转换：底本行款（每行 17 字）', () => {
  const r = convert(
    [
      '# -*- mode: mandoku-view; -*-',
      '#+TITLE: 測試經',
      '#+PROPERTY: BASEEDITION HFL',
      '<pb:KR5x0001_HFL_000-001a>¶',
      '二經同卷傷一¶', // 帙号
      '　測試經¶', // 目次
      '　另一經¶',
      '測試經¶', // 卷首题
      '一二三四五六七八九十一二三四五六{縁:緣}¶',
      '八九十(小/字)一二三四五六七八九十一二三¶', // 小字注占半格；/ 为双行分栏
      '二三四¶', // 短行：段落结束
      '<pb:KR5x0001_HFL_000-001b>¶', // 只有标记的行：不断段
      '甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚¶',
      '<md:KR5x0001_HFL_000-002a>¶辛壬癸¶', // 换页标记后的空行：忽略
      '　　　體道章第一¶', // 低格的「…第N」→ 小标题
      '　注文一二三四五六七八九十一二三四五¶', // 低一格 → 整段注
      '<pb:KR5x0001_HFL_000-002b>¶',
      '　六七八九十¶',
      '測試經¶', // 卷末题
    ],
    '測試經'
  );

  it('输出', () => {
    assert.deepEqual(r.markup.split('\n').filter(Boolean), [
      '一二三四五六七八九十一二三四五六縁八九十[注:小字]一二三四五六七八九十一二三二三四',
      '甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚[页:0-2a]辛壬癸',
      '[题2:體道章第一]',
      '[注:注文一二三四五六七八九十一二三四五六七八九十]',
    ]);
  });

  it('统计', () => {
    assert.equal(r.base, 'HFL');
    assert.equal(r.stats.lineWidth, 17);
    assert.equal(r.stats.droppedFront, 3);
    assert.equal(r.stats.droppedTitle, 2);
    assert.equal(r.stats.paragraphs, 2);
    assert.equal(r.stats.notesBlock, 1);
    assert.equal(r.stats.notesInline, 1);
    assert.equal(r.stats.headings, 1);
    assert.equal(r.stats.unbalanced, 0);
  });

  it('输出符合数据规范（可被导入程序解析）', () => {
    assert.deepEqual(parseVolume(r.markup).issues, []);
  });
});

describe('Kanripo 正文转换：底本同版本的 <pb:> 叶码', () => {
  const lines = (base: string) => [
    '#+TITLE: 測試經',
    `#+PROPERTY: BASEEDITION ${base}`,
    '<pb:KR5x0003_SJB_010417b>¶', // 三家本页码：丢弃
    `<pb:KR5x0003_${base}_001-001a>¶`,
    '甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚¶',
    `<pb:KR5x0003_${base}_001-001b>¶`,
    '辛壬癸¶',
  ];

  it('涵芬楼本：收为 [页:卷-叶面]，三家本页码丢弃', () => {
    const r = convert(lines('HFL'), '測試經');
    assert.deepEqual(r.markup.split('\n').filter(Boolean), ['[页:1-1a]甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚[页:1-1b]辛壬癸']);
    assert.deepEqual(parseVolume(r.markup).issues, []);
  });

  it('电子底本（CHANT）的页码对不上印本，不收', () => {
    assert.deepEqual(convert(lines('CHANT'), '測試經').markup.split('\n').filter(Boolean), ['甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚辛壬癸']);
  });

  it('页码不挡段首空格的去除，也不让小注收尾的条目接上下一条', () => {
    const r = convert(
      [
        '#+TITLE: 測試經',
        '#+PROPERTY: BASEEDITION HFL',
        '甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚¶',
        '　　　一二三四五六七八九十一二三(注注)¶',
        '<pb:KR5x0004_HFL_001-002a>¶',
        '　　　呪曰¶',
      ],
      '測試經'
    );
    assert.deepEqual(r.markup.split('\n').filter(Boolean), ['甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚', '[偈:一二三四五六七八九十一二三〔注注〕]', '[偈:[页:1-2a]呪曰]']);
  });
});

describe('Kanripo 正文转换：底本叶码不是涵芬楼的', () => {
  const marks = (l: string[]) => convert(l, '測試經').markup.match(/\[页:[^\]]+\]/g)?.join('');
  it('<md:> 是四部丛刊、另有涵芬楼 <pb:>：取涵芬楼（与三家本书影同一套叶码）', () => {
    assert.equal(
      marks([
        '#+PROPERTY: BASEEDITION SBCK',
        '#+PROPERTY: LASTPB  <md:KR5x0005_SBCK_001-001a>',
        '<md:KR5x0005_SBCK_001-001b>¶',
        '甲乙丙丁戊己庚辛壬癸',
        '<pb:KR5x0005_HFL_000-002a>',
        '子丑寅卯辰巳午未',
        '<md:KR5x0005_SBCK_001-002a>¶',
        '申酉戌亥',
        '<pb:KR5x0005_HFL_000-002b>',
        '天地玄黃',
      ]),
      '[页:0-2a][页:0-2b]'
    );
  });
  it('卷首开头混进的末卷末叶叶码：去掉；正文中间的空白叶照留', () => {
    const head = ['#+PROPERTY: BASEEDITION HFL', '#+PROPERTY: JUAN 0'];
    assert.equal(
      marks([...head, '¶¶¶¶<md:KR5x0005_HFL_005-012b>¶¶¶<pb:KR5x0005_CK-KZ_01p093b>', '<md:KR5x0005_HFL_000-001a>¶<pb:KR5x0005_CK-KZ_01p052a>', '甲乙丙丁戊己庚辛壬癸甲乙丙丁戊¶己庚辛', '<md:KR5x0005_HFL_000-001b>¶', '子丑寅卯']),
      '[页:0-1a][页:0-1b]'
    );
  });
  it('<md:> 本是涵芬楼：照旧只取 <md:>', () => {
    assert.equal(
      marks(['#+PROPERTY: BASEEDITION HFL', '<md:KR5x0005_HFL_001-001a>¶', '甲乙丙丁戊己庚辛', '<pb:KR5x0005_HFL_009-009a>', '子丑寅卯', '<md:KR5x0005_HFL_001-001b>¶', '天地玄黃']),
      '[页:1-1a][页:1-1b]'
    );
  });
});

describe('Kanripo 正文转换：校本行款（行中夹 ¶）', () => {
  const r = convert(
    [
      '#+TITLE: 測試經註',
      '<md:KR5x0002_HFL_000-001a>¶<pb:KR5x0002_CK-KZ_01p001a>',
      '重刊道藏輯要', // 校本版名
      '測試經註　　¶　　　某某子註¶', // 经名 + 撰者题署
      '經文甲乙丙丁戊己庚辛壬癸甲乙丙丁戊¶己庚辛',
      '壬癸¶',
      '　注文子丑寅卯辰巳午未申酉戌亥子丑¶寅卯',
      '　辰巳(小字)¶',
    ],
    '測試經註(一)'.replace(/\(.\)$/, '')
  );

  it('输出：经文与注文分段；被丢弃的经名行上的页码移到下一段', () => {
    assert.deepEqual(r.markup.split('\n').filter(Boolean), [
      '[页:0-1a]經文甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚辛壬癸',
      '[注:注文子丑寅卯辰巳午未申酉戌亥子丑寅卯辰巳〔小字〕]',
    ]);
    assert.equal(r.stats.droppedTitle, 1);
    assert.equal(r.stats.droppedAuthor, 1);
    assert.deepEqual(parseVolume(r.markup).issues, []);
  });
});

describe('Kanripo 正文转换：其他', () => {
  it('org 标题：与经名相同的丢弃，** → 题，*** → 题2', () => {
    const r = convert(['* 測試經¶', '** 第一品¶', '正文¶', '*** 一節¶', '又文¶'], '測試經');
    assert.deepEqual(r.markup.split('\n').filter(Boolean), ['[题:第一品]', '正文', '[题2:一節]', '又文']);
  });

  it('低三格以上的非标题行 → 每行一句偈', () => {
    const r = convert(['　　　　太皇黃曾天　　　帝鬱¶', '　　　　太明玉完天　　　帝須¶', '正文¶'], '測試經');
    assert.deepEqual(r.markup.split('\n').filter(Boolean), ['[偈:太皇黃曾天　帝鬱]', '[偈:太明玉完天　帝須]', '正文']);
  });

  it('只有页码、没有正文的卷输出为空', () => {
    assert.equal(convert(['<md:KR5x_HFL_000-001a>¶¶¶¶', '@fw測試經卷之一¶'], '測試經').markup, '');
  });

  it(':JUAN: 后的 #…# 为文件中途的分卷标题：保留为 [题]，去掉帙号', () => {
    const r = convert(['序文一二三¶', ':JUAN: ', '#測試經卷之一   形四#', '正文¶'], '測試經');
    assert.deepEqual(r.markup.split('\n').filter(Boolean), ['序文一二三', '[题:測試經卷之一]', '正文']);
  });

  it('卷首即经名行：其后的启请词等正文不当作卷首杂项丢弃；只隔着撰者、短行的照常丢弃', () => {
    const body = '一二三四五六七八九十一二三四五六七¶';
    const a = convert(['測試經¶', '　　知啓舉¶', '　大慈悲長生保命天尊¶', '　大㢤玄妙洞靈章萬刼修来孔雀王¶', '測試經卷下¶', body, '正文¶'], '測試經');
    assert.equal(a.stats.droppedFront, 0);
    const lines = a.markup.split('\n').filter(Boolean);
    assert.ok(lines.some((l) => l.includes('大㢤玄妙洞靈章萬刼修来孔雀王')), lines.join(' | '));
    assert.ok(lines.includes('[题:測試經卷下]'), lines.join(' | '));
    const b = convert(['測試經注卷之三暑三¶', '觀復子某某學¶', '測試經¶', body, '正文¶'], '測試經');
    assert.equal(b.markup.split('\n').filter(Boolean)[0], `${body.slice(0, -1)}正文`);
  });

  it('四库本卷首：版名、「经名卷一　朝代　撰者　注」、连续撰者行、经名 + 帙号都丢弃', () => {
    const a = convert(['欽定四庫全書¶', '　測試經巻一　　晉　某甲　注¶', '　　唐　某乙　釋文¶', '正文¶'], '測試經');
    assert.deepEqual(a.markup.split('\n').filter(Boolean), ['正文']);
    const b = convert(['測試經盡四¶', '正文¶'], '測試經');
    assert.deepEqual(b.markup.split('\n').filter(Boolean), ['正文']);
  });

  it('每行格数按小注两字一格计算：夹注很多的行不被当成短行', () => {
    const r = convert(
      [
        '一二三四五六七八九十(甲乙/丙丁)一二三四五六¶', // 16 + 2 = 18 格
        '一二三四五六七八九十一二三四五六七八¶',
        '一二三四五六(甲乙丙丁/戊己庚辛)一二三四五六七八¶',
        '一二三四五六七八九十一二三四五六七八¶',
        '末行¶',
        '另段¶',
      ],
      '測試經'
    );
    assert.equal(r.stats.lineWidth, 18);
    assert.equal(r.markup.split('\n').filter(Boolean).length, 2);
  });

  it('篇名后紧跟解题小注（可跨行） → 小标题 + 整段注', () => {
    const r = convert(['　　天瑞第一(解題甲/解題乙)¶', '　　(解題丙/解題丁)¶', '正文¶'], '測試經');
    assert.deepEqual(r.markup.split('\n').filter(Boolean), ['[题2:天瑞第一]', '[注:解題甲解題乙解題丙解題丁]', '正文']);
  });

  it('外字实体 → [缺]；:i: 与含假名的日文按语丢弃', () => {
    const r = convert(['甲&KR3861;乙:i:丙第十六（YP_Zは無し）丁¶'], '測試經');
    assert.equal(r.markup, '甲[缺]乙丙第十六丁\n');
  });

  it('跨行小注只续接到整段注，不续接到以夹注开头的正文段落', () => {
    const r = convert(['(也)甲乙丙¶', '　　　(續注)¶'], '測試經');
    const lines = r.markup.split('\n').filter(Boolean);
    assert.equal(lines[0], '[注:也]甲乙丙');
    assert.deepEqual(parseVolume(r.markup).issues, []);
  });

  it('白文、句读本：全角括号改为〔〕，白文删去零星半角标点，标记不受影响', () => {
    assert.equal(tidyPunct('甲.乙?[注:丙;丁]（戊）\\[己\\]', 'none'), '甲乙[注:丙丁]〔戊〕\\[己\\]');
    assert.equal(tidyPunct('甲。（乙）', 'judou'), '甲。〔乙〕');
  });

  it('经名识别：异体与增减字、解题小注与帙号、上中下；同卷多篇保留篇题；「经名序」改为标题', () => {
    const a = convert(
      ['測試眞經上¶', '一二三四五六七八九十一二三四五六七¶', '甲文結束一二三四五六七¶', '測試眞經上¶', '測試眞經中¶', '一二三四五六七八九十一二三四五六七¶', '乙文結束一二三四五六七¶', '測試眞經中¶'],
      '測試真經'
    );
    assert.deepEqual(a.markup.split('\n').filter(Boolean), ['一二三四五六七八九十一二三四五六七甲文結束一二三四五六七', '[题:測試眞經中]', '一二三四五六七八九十一二三四五六七乙文結束一二三四五六七']);
    // 正文：一整行（17 字）+ 短行，段落推断才有底本行款可依
    const L = '一二三四五六七八九十一二三四五六七';
    const b = convert(['上清測試九陽圖(并序)調九¶', `${L}¶`, `${L}¶`, '正文¶'], '上清測試九陽圖');
    assert.deepEqual(b.markup.split('\n').filter(Boolean), [`${L}${L}正文`]);
    const c = convert(['太上洞淵辤瘟神呪妙經¶', `${L}¶`, `${L}¶`, '正文¶'], '太上洞淵辭瘟神咒妙經');
    assert.deepEqual(c.markup.split('\n').filter(Boolean), [`${L}${L}正文`]);
    const d = convert(['重刋道藏輯要', '測試經序¶', `${L}¶`, `${L}¶`, '序文¶'], '測試經');
    assert.deepEqual(d.markup.split('\n').filter(Boolean), ['[题:測試經序]', `${L}${L}序文`]);
  });

  it('组字式 → IDS；无法表达的按缺字处理；其中的括号不当作小注', () => {
    assert.equal(kanripoIds('車*莫'), '⿰車莫');
    assert.equal(kanripoIds('雨/維'), '⿱雨維');
    assert.equal(kanripoIds('禾*嵗-丿'), '⿰禾㇯嵗丿');
    assert.equal(kanripoIds('(出*出)/厂/和'), '⿳⿰出出厂和');
    assert.equal(kanripoIds('券-刀+土'), null);
    assert.equal(kanripoIds('○＠綱'), null);
    const r = convert(['陀嘛[口*(台/木)]攴叭[券-刀+土]¶'], '測試經');
    assert.equal(r.markup, '陀嘛[⿰口⿱台木]攴叭[缺]\n');
    assert.deepEqual(parseVolume(r.markup).issues, []);
  });

  it('认字清单里认定的组字式直接换成该字', () => {
    const known = new Map([['⿰㇯打丁㇯倢亻', '捷']]);
    const r = convertVolume(crlf(['何等直[打-丁*倢-亻]自然[口*(台/木)]¶']), ['測試經'], toS, known);
    assert.equal(r.markup, '何等直捷自然[⿰口⿱台木]\n');
  });

  it('统一表里的源文件写法（含「+」的也行）转为同一个组字式', () => {
    const r = convert(['未[宴-女+夰]醫[(宴-女)/大/(介-人)]尅[(宴-女)/(大/(介-人))]¶'], '測試經');
    assert.equal(r.markup, '未[⿱宀昦]醫[⿱宀昦]尅[⿱宀昦]\n');
  });

  it('含「+」「@」的组字式查对照表；表里没有的按缺字处理', () => {
    const table = new Map([
      ['魎-兩+爾', '[⿺鬼爾]'],
      ['○@神', '[圈:神]'],
      ['沐-木+术', '沭'],
    ]);
    const r = convertVolume(crlf(['甲[魎-兩+爾]乙[○@神]丙[沐-木+术]丁[王(厂@王)]¶']), ['測試經'], toS, undefined, table);
    assert.equal(r.markup, '甲[⿺鬼爾]乙[圈:神]丙沭丁[缺]\n');
    assert.deepEqual(parseVolume(r.markup).issues, []);
  });

  it('字阵卷：低两格的长行照原行排成字阵，「讚／曰」两栏合成一句偈；不启用时照旧', () => {
    const src = crlf([
      '正文第一段很長很長很長很長很長很長很長很長¶',
      '　　名號¶',
      '　　焉學密柱稠枳妒偓訟之銘曰跟甲乙丙丁戊¶',
      '　　河議仔炫之之銘曰褪漳鰓吐臟甲乙丙丁戊¶',
      '　讚　　爐兮爐兮　　　分名別號¶',
      '　曰　　萬古傳眞　　　統斯一竅¶',
    ]);
    const on = convertVolume(src, ['測試經'], toS, undefined, undefined, true).markup.split('\n').filter(Boolean);
    assert.deepEqual(on.slice(1), [
      '[题2:名號]',
      '[阵:焉學密柱稠枳妒偓訟之銘曰跟甲乙丙丁戊]',
      '[阵:河議仔炫之之銘曰褪漳鰓吐臟甲乙丙丁戊]',
      '[偈:讚曰　爐兮爐兮　分名別號　萬古傳眞　統斯一竅]',
    ]);
    const off = convertVolume(src, ['測試經'], toS).markup;
    assert.ok(!off.includes('[阵:') && off.includes('[注:讚'));
  });

  it('低四格写满的散文（如提要）三行以上接成一段；带长注的列表、只有两行的照旧逐行', () => {
    const body = '甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚'; // 17 字一行，定出行款
    const F = '　　　　';
    const src = crlf([
      `${body}¶`, `${body}¶`, `${body}¶`, '正文完¶',
      `${F}(臣)等謹案一二三四五六七八九十一¶`, // 〔臣〕一个字的小注不算长注
      `${F}二三四五六七八九十一二三四¶`,
      `${F}五六七八九十一二三四五六七¶`,
      `${F}結束¶`,
      '正文又起¶',
      `${F}萌(玉虚之靈黄房眞晨道)¶`, // 带长注的列表条目：逐行
      `${F}導(高上空洞混沌九天元)¶`,
      `${F}延(玉虚太極四眞人元君)¶`,
      '正文三¶',
      `${F}一二三四五六七八九十一二三¶`, // 只接两行：逐行
      `${F}四五¶`,
    ]);
    const lines = convertVolume(src, ['測試經'], toS).markup.split('\n').filter(Boolean);
    assert.ok(lines.includes('[偈:〔臣〕等謹案一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七結束]'), lines.join('\n'));
    assert.equal(lines.filter((l) => l.startsWith('[偈:萌') || l.startsWith('[偈:導') || l.startsWith('[偈:延')).length, 3);
    assert.ok(lines.includes('[偈:一二三四五六七八九十一二三]') && lines.includes('[偈:四五]'));
    // 拆回逐行的记进 stats.splitBack，供行类型待确认清单
    const split = convertVolume(src, ['測試經'], toS).stats.splitBack ?? [];
    assert.deepEqual(
      split.map((s) => [s.reason, s.lines]),
      [['只接两行', 2]],
    );
  });

  it('低两格的单行一连三行以上是列表，不作小标题；合起来很短的照旧作小标题', () => {
    const T = '　　';
    const src = crlf([
      '正文一¶',
      `${T}朱砂(熟入酒)　雌黄　雲母¶`, // 药名表：三行连着
      `${T}陽起石(入酒)　礬石¶`,
      `${T}銀屑　白堊　銅鏡鼻¶`,
      '正文二¶',
      `${T}辨¶`, // 一个篇名被拆成三行，合起来不过 20 字
      `${T}相明部袠品¶`,
      `${T}第六¶`,
      '正文三¶',
      `${T}道德章第一¶`, // 单独一行：小标题
      '正文四¶',
    ]);
    const lines = convertVolume(src, ['測試經'], toS).markup.split('\n').filter(Boolean);
    assert.ok(lines.includes('[偈:朱砂〔熟入酒〕　雌黄　雲母]'), lines.join('\n'));
    assert.ok(lines.includes('[偈:銀屑　白堊　銅鏡鼻]'));
    assert.ok(['[题2:辨]', '[题2:相明部袠品]', '[题2:第六]', '[题2:道德章第一]'].every((l) => lines.includes(l)), lines.join('\n'));
  });

  it('列表里的长条目、以「頌」「品」结尾的条目都按列表处理；列表后接正文的篇名照旧作小标题', () => {
    const T = '　　';
    const D = '　　　';
    const body = '甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚'; // 17 字一行，定出行款
    const src = crlf([
      `${body}¶`, `${body}¶`, `${body}¶`, '正文一¶',
      `${T}信禮虛無自然元始天尊¶`, // 第一条后面隔着一条写满折行的长条目，仍是同一个列表
      `${T}信禮天上金闕玉房虛無自然天尊¶`,
      `${T}信禮香林園¶`,
      `${T}信禮妙觀仙慧天尊¶`,
      '正文二¶',
      `${T}靈寶玉篇眞文¶`, // 注本里的词条一连几行，最后一行是下一篇的篇名
      `${T}俱觧見前¶`,
      `${T}眥音姿又音子¶`,
      `${T}神咒品六章¶`,
      '於是元始天尊撫几高抗¶',
      `${D}歩虚灑淨¶`, // 低三格的科仪节次：中间碰巧以「頌」结尾的一条
      `${D}燒香頌¶`,
      `${D}各禮師存念如法¶`,
      '正文三¶',
    ]);
    const lines = convertVolume(src, ['測試經'], toS).markup.split('\n').filter(Boolean);
    assert.ok(lines.includes('[偈:信禮虛無自然元始天尊]'), lines.join('\n'));
    assert.ok(lines.includes('[偈:俱觧見前]') && lines.includes('[题2:神咒品六章]'), lines.join('\n'));
    assert.ok(lines.includes('[偈:燒香頌]'), lines.join('\n'));
  });

  it('按经确认的行类型：「合并」接起只接两行的折行（条目以小注收尾、下一行另起的不接），「列表」两行连着的短句作偈', () => {
    const body = '甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己庚'; // 17 字一行
    const F = '　　　　';
    const T = '　　';
    const src = crlf([
      `${body}¶`, `${body}¶`, `${body}¶`, '正文一¶',
      `${F}自鳳州還至秦川驛寄守倅薛姚二¶`, // 诗题写满折行
      `${F}君¶`,
      '正文二¶',
      `${F}上帝號令雷霆内㫖(告下太玄元)¶`, // 以小注收尾，下一行是另一条
      `${F}泰清飛集宏元洞章¶`,
      '正文三¶',
      `${T}乾薑　甘草¶`, // 两行药方
      `${T}大棗¶`,
      '正文四¶',
      `${T}卷上¶`, // 两行里像篇名的一行仍作小标题
      `${T}道德章第一¶`,
      '正文五¶',
    ]);
    const plainRun = convertVolume(src, ['測試經'], toS).markup.split('\n');
    assert.ok(plainRun.includes('[偈:自鳳州還至秦川驛寄守倅薛姚二]') && plainRun.includes('[题2:乾薑　甘草]'), plainRun.join('\n'));
    const lines = convertVolume(src, ['測試經'], toS, undefined, undefined, false, { fold: '合并', pairs: '列表' }).markup.split('\n');
    assert.ok(lines.includes('[偈:自鳳州還至秦川驛寄守倅薛姚二君]'), lines.join('\n'));
    assert.ok(!lines.some((l) => l.includes('内㫖〔告下太玄元〕泰清')), lines.join('\n'));
    assert.ok(lines.includes('[偈:乾薑　甘草]') && lines.includes('[偈:大棗]'), lines.join('\n'));
    assert.ok(lines.includes('[题2:道德章第一]'), lines.join('\n'));
  });

  it('抽查问题：同卷重复 5 次以上的小标题作偈（「無註」作注）；只有小注的低格行作注；卷首题、序题的帙号删去', () => {
    const T = '　　';
    const rep = ['正文¶', ...Array.from({ length: 5 }, () => [`${T}至心歸命信禮¶`, '天尊¶']).flat(), ...Array.from({ length: 5 }, () => [`${T}無註¶`, '卦辭¶']).flat()];
    const a = convertVolume(crlf(rep), ['測試經'], toS).markup.split('\n');
    assert.ok(!a.some((l) => l.startsWith('[题2:')), a.join('\n'));
    assert.equal(a.filter((l) => l === '[偈:至心歸命信禮]').length, 5);
    assert.equal(a.filter((l) => l === '[注:無註]').length, 5);

    const b = convertVolume(crlf(['正文¶', `${T}(嵗星輔肝角)¶`, '　　　　(亢鎭眞氐房)¶', '正文¶']), ['測試經'], toS).markup.split('\n');
    assert.ok(b.includes('[注:嵗星輔肝角]') && b.includes('[注:亢鎭眞氐房]'), b.join('\n'));

    const c = convertVolume(crlf(['元始天王歡樂經　宿七元始天尊成就十方國土¶']), ['元始天王歡樂經'], toS).markup;
    assert.equal(c, '元始天尊成就十方國土\n');
    const d = convertVolume(crlf(['明道篇序　芥三原夫道本常明¶']), ['明道篇'], toS).markup;
    assert.equal(d, '[题:明道篇序]\n原夫道本常明\n');
    const e = convertVolume(crlf(['鳴真集序同二¶', '道本無言非言不顯¶']), ['玄虛子鳴真集'], toS).markup;
    assert.equal(e, '[题:鳴真集序]\n道本無言非言不顯\n');
  });

  it('抽查问题：低一格的等长句韵文作偈（收尾的两句行一并）；字间空格的撰者题署去掉空格作偈', () => {
    const O = '　';
    const a = convertVolume(crlf([
      '正文¶',
      `${O}靈根獨秀　眞人間生　仙非積學¶`,
      `${O}道乃天成　汪汪德貌¶`,
      `${O}解曰此言神仙之道¶`, // 散文注：照旧
      `${O}引句如此　其義如此　皆(小注)可知¶`, // 带小注：照旧
      '正文¶',
    ]), ['測試經'], toS).markup.split('\n');
    assert.ok(a.includes('[偈:靈根獨秀　眞人間生　仙非積學]') && a.includes('[偈:道乃天成　汪汪德貌]'), a.join('\n'));
    assert.ok(a.includes('[注:解曰此言神仙之道]') && a.some((l) => l.startsWith('[注:引句如此')), a.join('\n'));

    const b = convertVolume(crlf([
      '正文¶',
      '測試經序¶',
      '　　宋　張　商　英　天　覺　註¶',
      '序文¶',
      '　唐　玄　宗　御　製¶',
      '正文¶',
    ]), ['測試經'], toS).markup.split('\n');
    assert.ok(b.includes('[偈:宋張商英天覺註]') && b.includes('[偈:唐玄宗御製]'), b.join('\n'));
    assert.ok(!b.some((l) => l.startsWith('[题2:')), b.join('\n'));
  });

  it('私用区字符 → [缺]', () => {
    const r = convert([`甲${String.fromCodePoint(0xf01b7)}乙${String.fromCodePoint(0xe001)}丙¶`], '測試經');
    assert.equal(r.markup, '甲[缺]乙[缺]丙\n');
    assert.deepEqual(parseVolume(r.markup).issues, []);
  });

  it('标点类型判断', () => {
    assert.equal(detectPunctuation(['無標點文字']), 'none');
    assert.equal(detectPunctuation(['句。讀、文']), 'judou');
    assert.equal(detectPunctuation(['有，標點？']), 'modern');
  });
});

describe('Kanripo 目录与编号', () => {
  const catalog = [
    '** KR5a ZB5a 洞真部',
    '# ** CMTS0101\t譜籙類 Genealogies',
    '*** KR5a0001 甲經--',
    ':PROPERTIES:',
    ':DZ: DZ0001 / JY001',
    ':DATE: ca. 400',
    ':ZHDZ: ZHDZ34p0315',
    ':END:',
    '*** KR5a0002 太上老君說常清靜經註(一)--李道純',
    ':PROPERTIES:',
    ':DZ: DZ0263a',
    ':END:',
  ].join('\n');

  it('解析目录：编号、经名、属性、十二类注释', () => {
    const es = parseCatalog(catalog, 'a');
    assert.equal(es.length, 2);
    assert.equal(es[0].kr, 'KR5a0001');
    assert.equal(es[0].lei, '譜籙類');
    assert.equal(es[0].props.DZ, 'DZ0001 / JY001');
  });

  const entry = (raw: string, dz: string | undefined, sub = 'a', lei: string | null = '本文類'): CatalogEntry => ({
    kr: `KR5${sub}0099`,
    sub,
    raw,
    lei,
    props: dz ? { DZ: dz } : {},
  });

  it('DZ 编号：带字母后缀为分册，括号、xx、缺失、被占用时改用 KR 编号', () => {
    const used = new Set<string>();
    assert.deepEqual([mapEntry(entry('甲--', 'DZ0001 / JY001'), used)].map((m) => [m.id, m.dz_no]), [['DZ0001', 1]]);
    assert.deepEqual([mapEntry(entry('乙--', 'DZ0263a'), used)].map((m) => [m.id, m.dz_no]), [['DZ0263A', 263]]);
    for (const dz of ['(DZ0559)', 'xx', undefined]) {
      const m = mapEntry(entry('丙--', dz), used);
      assert.equal(m.id, 'KR5A0099');
      assert.equal(m.dz_no, undefined);
      used.delete('KR5A0099');
    }
    const dup = mapEntry(entry('丁--', 'DZ0001'), used);
    assert.equal(dup.id, 'KR5A0099');
    assert.ok(dup.notes.some((n) => n.includes('已被其他文献使用')));
    const multi = mapEntry(entry('戊--', 'DZ1067 , DZ1068, DZ1069'), new Set());
    assert.equal(multi.id, 'DZ1067');
    assert.ok(multi.notes.some((n) => n.includes('取第一个编号')));
  });

  it('经名去掉「(一)」，注疏类作者角色为「注」；部类与十二类映射', () => {
    const m = mapEntry(entry('太上老君說常清靜經註(一)-元-李道純', 'DZ0755', 'c', '玉訣類'), new Set());
    assert.equal(m.title, '太上老君說常清靜經註');
    assert.deepEqual(m.authors, [{ name: '李道純', role: '注', dynasty: '元' }]);
    assert.deepEqual([m.collection, m.bu, m.lei, m.dynasty], ['正统道藏', '洞神部', '玉诀类', '金元']);
    const siFu = mapEntry(entry('甲--', 'DZ1000', 'd', '本文類'), new Set());
    assert.deepEqual([siFu.bu, siFu.lei], ['太玄部', null]); // 四辅无十二类
    const qing = mapEntry(entry('乙--', undefined, 'i', null), new Set());
    assert.deepEqual([qing.collection, qing.bu], ['其他', null]);
    const xu = mapEntry(entry('丙--', 'DZ1435', 'h', null), new Set());
    assert.deepEqual([xu.collection, xu.bu], ['万历续道藏', '续道藏']);
  });

  it('时代粗分', () => {
    assert.equal(coarseEra('唐'), '隋唐五代');
    assert.equal(coarseEra('戦國'), '先秦');
    assert.equal(coarseEra('', 'ca. 400'), '魏晋南北朝');
    assert.equal(coarseEra('1154)'), '宋');
    assert.equal(coarseEra('元 or 明'), '明');
    assert.equal(coarseEra(''), '不详');
  });
});
