import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyPageAnchors, convertBook, fixAuthorText, formatCredits, parseAuthors, type Book } from '../scripts/books/lib.js';
import { assignIds, describeVolumes, isJuanTitle, juanNumber, detectPunctuation, formatIdTable, parseIdTable, parseVolumeOverride, planVolumes } from '../scripts/books/shidian.js';
import { htmlToSpecLines } from '../scripts/wikisource/lib.js';

const book: Book = {
  bookId: 'DZ9999',
  title: '测试经',
  chapters: [
    { title: '测试经序', order: 1, blocks: [{ type: 'title', text: '测试经序', pageNum: 1 }, { type: 'paragraph', text: '序文。', pageNum: 1 }] },
    {
      title: '测试经卷上',
      order: 2,
      pageStartNum: 2,
      pageEndNum: 5,
      blocks: [
        { type: 'title', text: '测试经卷上', pageNum: 2 },
        { type: 'paragraph', text: '游句1，步华阳。', pageNum: null },
        { type: 'paragraph', text: '门人天台 稽首。', pageNum: 3 },
      ],
    },
    { title: '药物', order: 3, blocks: [{ type: 'title', text: '药物', pageNum: 4 }, { type: 'paragraph', text: '辰砂[一]两。', pageNum: 4 }] },
  ],
};

describe('自行整理的经文转换', () => {
  const { volumes, gaps } = convertBook(book, {
    kr: 'KR5a0000',
    volumes: [
      { juan: 0, title: '序', chapters: [1] },
      { juan: 1, title: '卷上', chapters: [2, 3] },
    ],
  });

  it('卷首保留序题；各卷删去卷首题，卷内小节作 [题:]；页码变化处加 [页:N]', () => {
    assert.equal(volumes[0].markup, '[题:[页:1]测试经序]\n序文。\n');
    const v1 = volumes[1].markup.split('\n');
    assert.equal(v1[0], '[页:2]游句[缺]，步华阳。');
    assert.equal(v1[1], '[页:3]门人天台[缺]稽首。');
    assert.equal(v1[2], '[题:[页:4]药物]');
    assert.equal(v1[3], '辰砂\\[一\\]两。'); // 方括号转义
  });

  it('代替未录字的「1」、空格记入待核清单，没有页码的写这一章的页码范围', () => {
    assert.deepEqual(
      gaps.map((g) => [g.juan, g.page, g.context]),
      [
        [1, '2–5', '游句【[缺]】，步华阳。'],
        [1, '3', '门人天台【[缺]】稽首。'],
      ],
    );
  });

  it('八字以内、不带标点、后接正文的短句作小标题；列进 notHeadings 的、后面不是正文的不作', () => {
    const b: Book = {
      bookId: 'DZ9998',
      title: '测试',
      chapters: [
        {
          title: '测试',
          order: 1,
          blocks: [
            { type: 'paragraph', text: '二书同卷', pageNum: null }, // 后面不是带标点的正文
            { type: 'paragraph', text: '天隐子', pageNum: null },
            { type: 'paragraph', text: '易简', pageNum: null },
            { type: 'paragraph', text: '易曰：天地之道易简者。', pageNum: null },
            { type: 'paragraph', text: '北午', pageNum: null }, // 图中文字
            { type: 'paragraph', text: '冬吠彩急，', pageNum: null },
          ],
        },
      ],
    };
    const r = convertBook(b, { kr: 'KR5a0000', volumes: [{ juan: 1, chapters: [1] }], notHeadings: ['北午'] });
    assert.equal(r.volumes[0].markup, '二书同卷\n天隐子\n[题2:易简]\n易曰：天地之道易简者。\n北午\n冬吠彩急，\n');
    assert.deepEqual(r.headings.map((h) => [h.text, h.taken]), [['易简', true], ['北午', false]]);
  });

  it('章节没有分到卷里时报错', () => {
    assert.throws(() => convertBook(book, { kr: 'KR5a0000', volumes: [{ juan: 1, chapters: [2] }] }), /没有分到卷里/);
  });

  it('识典书目拆错的撰者据书内署名改正，别的不动', () => {
    const toS = (s: string) => s.replace('吳', '吴').replace('與', '与').replace('陳', '陈').replace('銘', '铭');
    const of = (t: string) => parseAuthors(fixAuthorText(t).text, toS).authors;
    assert.deepEqual(of('[吴] 明伯與 撰'), [{ name: '吴伯与', role: '撰', dynasty: '明' }]);
    assert.deepEqual(of('[南朝陈] 明治安 撰'), [{ name: '陈治安', role: '撰', dynasty: '明' }]);
    assert.deepEqual(of('[南朝宋] 清常星 撰'), [{ name: '宋常星', role: '撰', dynasty: '清' }]);
    assert.deepEqual(of('[南朝陈] 清銘珪 撰'), [{ name: '陈铭珪', role: '撰', dynasty: '清' }]);
    assert.equal(fixAuthorText('[清] 劉一明 撰').note, undefined);
  });

  it('撰者：转简体、角色归入数据规范的几种，「序」另列，佚名不列', () => {
    const toS = (s: string) => s.replace('張', '张').replace('編', '编');
    const r = parseAuthors('[北宋] 張伯端 撰，[元] 陳達靈 序，[南宋] 白玉蟾 傳，[元] 戴起宗 編，[南北朝] 佚名 撰', toS);
    assert.deepEqual(r.authors, [
      { name: '张伯端', role: '撰', dynasty: '北宋' },
      { name: '白玉蟾', role: '传', dynasty: '南宋' },
      { name: '戴起宗', role: '编', dynasty: '元' },
    ]);
    assert.deepEqual(r.others, ['[元] 陳達靈 序']);
  });
});

const ch = (order: number, title: string, text = '正文。', titleBlock = true) => ({
  title,
  order,
  blocks: [...(titleBlock ? [{ type: 'title', text: title, pageNum: null }] : []), { type: 'paragraph', text, pageNum: null }],
});
const id = (s: string) => s;

describe('按识典编号整理的书', () => {
  it('「1」、句中空格、乱码作 [缺] 并列入待核；无句读段落的空格作全角间隔；解 &#N; 实体；删去「质量问题反馈」行', () => {
    const b: Book = {
      bookId: 'X',
      title: '测试',
      chapters: [
        {
          title: '測試',
          order: 1,
          blocks: [
            { type: 'title', text: '測試', pageNum: null },
            { type: 'paragraph', text: '申东岳 申水府', pageNum: 1 },
            { type: 'paragraph', text: '徘 翼飞龙，满1令，帝阙\uFFFD。', pageNum: null },
            { type: 'paragraph', text: '截邪&#22270;根。', pageNum: null },
            { type: 'paragraph', text: '校订质量问题反馈：someone@163.com', pageNum: null },
          ],
        },
      ],
    };
    const r = convertBook(b, { volumes: [{ juan: 1, chapters: [1], keepTitle: true }], mode: 'shidian', toS: (s) => s.replace('測試', '测试') });
    assert.equal(r.volumes[0].markup, '[题:测试]\n[页:1]申东岳　申水府\n徘[缺]翼飞龙，满[缺]令，帝阙[缺]。\n截邪图根。\n');
    assert.equal(r.gaps.length, 3);
    assert.equal(r.gaps[0].context, '徘【[缺]】翼飞龙，满1令，帝阙\uFFFD。');
    assert.equal(r.dropped.length, 1);
  });

  it('自动分卷：经名 + 卷二… → 第一章即卷一，卷名章各起一卷，后面的章并入作标题', () => {
    const b: Book = { bookId: 'X', title: '历代神仙史', chapters: [ch(1, '歷代神仙史'), ch(2, '卷二'), ch(3, '某仙传'), ch(4, '卷三')] };
    const p = planVolumes(b, (s) => s.replace('歷', '历'));
    assert.deepEqual(p.volumes, [
      { juan: 1, title: '卷一', chapters: [1] },
      { juan: 2, title: '卷二', chapters: [2, 3] },
      { juan: 3, title: '卷三', chapters: [4] },
    ]);
  });

  it('自动分卷：序、目录作卷首；卷名去掉经名；「卷第二（二）」接续前一卷并删去其章名', () => {
    const b: Book = { bookId: 'X', title: '大成金书', chapters: [ch(1, '序'), ch(2, '目录'), ch(3, '大成金书卷第一'), ch(4, '大成金书卷第二'), ch(5, '大成金书卷第二（二）')] };
    assert.deepEqual(planVolumes(b, id).volumes, [
      { juan: 0, title: '卷首', chapters: [1, 2] },
      { juan: 1, title: '卷第一', chapters: [3] },
      { juan: 2, title: '卷第二', chapters: [4, 5], dropTitle: [5] },
    ]);
  });

  it('自动分卷：章名不是卷名的整部一卷；只有一章、章名是「卷一」的删去，是小节名的保留', () => {
    const flat: Book = { bookId: 'X', title: '慧命经', chapters: [ch(1, '叙书'), ch(2, '漏尽图第一')] };
    assert.deepEqual(planVolumes(flat, id).volumes, [{ juan: 1, chapters: [1, 2], keepTitle: true }]);
    assert.deepEqual(planVolumes({ bookId: 'X', title: '某经', chapters: [ch(1, '卷一')] }, id).volumes, [{ juan: 1, chapters: [1] }]);
    assert.deepEqual(planVolumes({ bookId: 'X', title: '玉枢十解', chapters: [ch(1, '威天')] }, id).volumes, [{ juan: 1, chapters: [1], keepTitle: true }]);
  });

  it('分卷清单「改为（填）」', () => {
    const b: Book = { bookId: 'X', title: '某经', chapters: [ch(1, '序'), ch(2, '甲'), ch(3, '乙')] };
    assert.deepEqual(parseVolumeOverride('0:序=1；1:卷上=2-3', b, id), [
      { juan: 0, title: '序', chapters: [1] },
      { juan: 1, title: '卷上', chapters: [2, 3] },
    ]);
    assert.equal(parseVolumeOverride('每章一卷', b, id).length, 3);
    assert.throws(() => parseVolumeOverride('卷上', b, id), /看不懂/);
    assert.equal(describeVolumes(parseVolumeOverride('0:序=1；1:卷上=2-3', b, id)), '0:序=1；1:卷上=2-3');
  });

  it('编号：ZWDS 的给 ZW、其余给 OT，已分配的不动，新的接在后面', () => {
    const out = assignIds(
      [{ code: 'ZWDS0100', id: 'ZW0001', title: '甲', codes: ['ZWDS0100'], name: '甲' }],
      [
        { code: 'ZWDS0100', codes: ['ZWDS0100'], title: '甲', name: '甲' },
        { code: 'ZHXDZ008', codes: ['ZHXDZ008', 'ZWDS0429'], title: '乙', name: '乙' },
        { code: 'ZWDS0112c', codes: ['ZWDS0112c'], title: '丙', name: '丙' },
        { code: 'PC2002', codes: ['PC2002'], title: '丁', name: '丁' },
      ],
    );
    assert.deepEqual(out.map((e) => `${e.code}=${e.id}`), ['ZWDS0100=ZW0001', 'ZWDS0112c=ZW0002', 'ZHXDZ008=ZW0003', 'PC2002=OT0001']);
    assert.deepEqual(parseIdTable(formatIdTable(out)).length, 4);
  });

  it('标点：新式、句读、无', () => {
    const mk = (text: string): Book => ({ bookId: 'X', title: 'X', chapters: [ch(1, 'X', text, false)] });
    assert.equal(detectPunctuation(mk('天地玄黄，宇宙洪荒。日月盈昃；辰宿列张。')), 'modern');
    assert.equal(detectPunctuation(mk('天地玄黄。宇宙洪荒。日月盈昃。辰宿列张。')), 'judou');
    assert.equal(detectPunctuation(mk('天地玄黄宇宙洪荒日月盈昃辰宿列张')), 'none');
    assert.equal(detectPunctuation(mk('天地玄黄宇宙洪荒'.repeat(50) + '日月盈昃，')), 'modern'); // 导入程序不许 none 里有一个标点
  });
});

describe('卷数', () => {
  it('中文卷数', () => {
    assert.deepEqual(['卷第十二', '卷一百零六', '卷之二', '卷廿一', '卷上', '卷9', '卷九九'].map(juanNumber), [12, 106, 2, 21, null, 9, 99]);
  });
});

describe('卷名', () => {
  it('卷末题、诗题不算卷名', () => {
    assert.deepEqual(['卷三', '初集卷一', '贞居先生诗集卷三终', '题郭天锡画卷三首', '上卷', '卷'].map(isJuanTitle), [true, true, false, false, true, true]);
  });
});

describe('整理者署名', () => {
  it('「校录责任人」块移出正文，按角色汇总人名（括号改全角、去重）', () => {
    const b: Book = {
      bookId: 'X',
      title: '某科',
      chapters: [
        {
          title: '某科',
          order: 1,
          blocks: [
            { type: 'paragraph', text: '建坛终', pageNum: null },
            { type: 'paragraph', text: '校录责任人:', pageNum: null },
            { type: 'paragraph', text: '初校:崔振声(罗虚) 那思雨(三守)', pageNum: null },
            { type: 'paragraph', text: '标点:崔振声(罗虚)闵敏(崇参)', pageNum: null },
            { type: 'paragraph', text: '校订质量问题反馈:someone@163.com', pageNum: null },
            { type: 'paragraph', text: '早朝。', pageNum: null },
            { type: 'paragraph', text: '校录责任人：', pageNum: null },
            { type: 'paragraph', text: '初校：闵敏（崇参） 崔振声（罗虚）', pageNum: null },
            { type: 'paragraph', text: '复校：杨自然', pageNum: null },
          ],
        },
      ],
    };
    const r = convertBook(b, { volumes: [{ juan: 1, chapters: [1], keepTitle: true }], mode: 'shidian' });
    assert.equal(r.volumes[0].markup, '建坛终\n早朝。\n');
    assert.equal(formatCredits(r.credits), '初校 崔振声（罗虚）、那思雨（三守）、闵敏（崇参）；标点 崔振声（罗虚）、闵敏（崇参）；复校 杨自然');
  });

  it('没有「校录责任人」一行、但连着几行「初校刘琦」「复校…」的也是署名', () => {
    const b: Book = { bookId: 'X', title: 'X', chapters: [{ title: 'X', order: 1, blocks: ['早赴香坛会。', '初校刘琦', '复校崔振声（罗虚）', '[题]', '三校刊'].map((text) => ({ type: 'paragraph', text, pageNum: null })) }] };
    const r = convertBook(b, { volumes: [{ juan: 1, chapters: [1], keepTitle: true }], mode: 'shidian' });
    // 单独一行的「三校刊」（前后都不是署名）照正文
    assert.equal(r.volumes[0].markup, '早赴香坛会。\n\\[题\\]\n三校刊\n');
    assert.equal(formatCredits(r.credits), '初校 刘琦；复校 崔振声（罗虚）');
  });

  it('不在「校录责任人」后面的「初校：」照正文', () => {
    const b: Book = { bookId: 'X', title: 'X', chapters: [{ title: 'X', order: 1, blocks: [{ type: 'paragraph', text: '初校：某某。', pageNum: null }] }] };
    const r = convertBook(b, { volumes: [{ juan: 1, chapters: [1], keepTitle: true }], mode: 'shidian' });
    assert.equal(r.volumes[0].markup, '初校：某某。\n');
    assert.equal(r.credits.length, 0);
  });

  it('assignIds 尊重已占用的编号（避免与维基文库等外部导入撞号）', () => {
    const res = assignIds(
      [{ code: 'ZWDS0001', id: 'ZW0001', title: '甲', codes: ['ZWDS0001'], name: '甲' }],
      [
        { code: 'ZWDS0002', title: '乙', codes: ['ZWDS0002'], name: '乙' },
        { code: 'PC1000', title: '丙', codes: ['PC1000'], name: '丙' },
      ],
      ['ZW0255', 'OT0124']
    );
    assert.equal(res.find((e) => e.code === 'ZWDS0002')?.id, 'ZW0256');
    assert.equal(res.find((e) => e.code === 'PC1000')?.id, 'OT0125');
  });

  it('维基文库 HTML 转正文标记：剔除嵌套目录/版权框/前后章导览条、保留夹注与偈颂', () => {
    const html = `
      <div class="mw-parser-output">
        <div id="toc" class="toc"><div><h2>目錄</h2></div></div>
        <table class="ambox"><tr><td>校对提示</td></tr></table>
        <table><tr><td>←　前篇</td><td>本篇</td><td>後篇　→</td></tr></table>
        <p>←　上一卷　本卷</p>
        <p>陰符經註　作者：劉一明　清朝</p>
        <h2>大道說</h2>
        <p>道可道<small>小字夾注</small>，非常道。</p>
        <div class="poem"><p>養氣忘言守，<br />降心為不為。</p></div>
        <p>此清朝作品在全世界都属于公有领域，因为作者逝世已经超过100年。</p>
      </div>`;
    assert.deepEqual(htmlToSpecLines(html), ['[题:大道說]', '道可道[注:小字夾注]，非常道。', '[偈:養氣忘言守，]', '[偈:降心為不為。]']);
  });

  it('公版影印 OCR 产出的 book.json（带页码与多章）可无缝走通 planVolumes + convertBook', () => {
    const ocrBook: Book = {
      bookId: 'OCR_TEST_01',
      title: '玄門日誦早晚功課經',
      chapters: [
        {
          title: '卷首',
          order: 1,
          blocks: [
            { type: 'paragraph', text: '竊以金書玉笈。為入道之門牆。', pageNum: 1 },
            { type: 'paragraph', text: '功課者。課功也。', pageNum: 2 },
          ],
        },
        {
          title: '卷一',
          order: 2,
          blocks: [
            { type: 'paragraph', text: '琳琅振響。十方肅清。', pageNum: 3 },
            { type: 'paragraph', text: '萬靈鎮伏。招集群仙。', pageNum: 3 },
          ],
        },
      ],
    };
    assert.equal(detectPunctuation(ocrBook), 'judou');
    const plan = planVolumes(ocrBook, id);
    assert.equal(plan.volumes.length, 2);
    const out = convertBook(ocrBook, { volumes: plan.volumes, mode: 'shidian' });
    assert.equal(out.volumes.length, 2);
    assert.equal(out.volumes[0].markup, '[页:1]竊以金書玉笈。為入道之門牆。\n[页:2]功課者。課功也。\n');
    assert.equal(out.volumes[1].markup, '[页:3]琳琅振響。十方肅清。\n萬靈鎮伏。招集群仙。\n');
  });

  it('applyPageAnchors 按顺序重插 [页:N]、将页锚插进段落级标题内，且缺锚点时报错', () => {
    const raw = '[页:1]首段乙乙。\n[题2:小节]\n丙丙乙乙。\n';
    const out = applyPageAnchors(raw, [[1, '首段'], [2, '[题2:小节]'], [3, '乙乙', 1]], 'T/1');
    assert.equal(out, '[页:1]首段乙乙。\n[题2:[页:2]小节]\n丙丙[页:3]乙乙。\n');
    assert.throws(() => applyPageAnchors(raw, [[1, '不存在']], 'T/1'), /未找到/);
  });
});
