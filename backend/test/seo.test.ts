/**
 * 搜索引擎可见性：服务器按网址写进 index.html 的标题、描述、canonical 与正文；sitemap.xml、robots.txt。
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dao-seo-'));
process.env.DB_PATH = path.join(tmp, 'seo.db');
process.env.DAO_SEED = '0';
process.env.DAO_LOG = '0';

const { openDatabase } = await import('../src/database.js');
const { importData } = await import('../src/importer.js');
{
  const db = openDatabase();
  await importData(db, path.resolve(__dirname, '../seed-data'));
  db.close();
}
const { app } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { aboutInline, createPages, docText, esc, renderIndex, securityTxt, SITE_URL } = await import('../src/seo.js');
const { serveSpa } = await import('../src/static.js');

const dist = path.join(tmp, 'dist');
fs.mkdirSync(dist);
fs.writeFileSync(
  path.join(dist, 'index.html'),
  '<!doctype html><html><head><meta name="description" content="默认" />\n<title>守藏室</title></head><body><div id="root"></div></body></html>'
);
const site = new Hono().use('*', serveSpa(dist, createPages(db).page));
const html = async (p: string) => {
  const r = await site.request(p);
  return { status: r.status, body: await r.text() };
};

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('服务器写进 HTML 的页面', () => {
  it('阅读页：标题、描述、canonical 与整卷正文', async () => {
    const { status, body } = await html('/daozang/DZ0664/1');
    assert.equal(status, 200);
    assert.match(body, /<title>《道德真经》节选（第一至五章） · 道藏 · 守藏室<\/title>/);
    assert.match(body, new RegExp(`<link rel="canonical" href="${SITE_URL}/daozang/dz0664/1" />`));
    assert.match(body, /<meta name="description" content="《道德真经》节选（第一至五章）（先秦），又名《道德经》《老子》：道可道，非常道/);
    assert.match(body, /<h2>第一章<\/h2>/);
    assert.match(body, /<p>道可道，非常道；名可名，非常名。<\/p>/);
    assert.match(body, /href="\/daozang\/dz0664\/info"/);
    assert.doesNotMatch(body, /content="默认"/);
  });

  it('首页：标题带站点说明，结构化数据写 WebSite 与站内检索入口', async () => {
    const { body } = await html('/');
    assert.match(body, /<title>守藏室 · 道藏与道教文化数字典藏<\/title>/);
    const ld = JSON.parse(body.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
    assert.equal(ld['@type'], 'WebSite');
    assert.equal(ld.url, `${SITE_URL}/`);
    assert.equal(ld.potentialAction.target.urlTemplate, `${SITE_URL}/daozang?q={search_term_string}`);
  });

  it('面包屑：阅读页与讳字页写 BreadcrumbList；不收录的经目信息页不列、也不写', async () => {
    const ld = (b: string) => JSON.parse(b.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
    const vol = ld((await html('/daozang/DZ0664/1')).body);
    assert.equal(vol['@type'], 'BreadcrumbList');
    assert.deepEqual(
      vol.itemListElement.map((x: { name: string; item: string }) => [x.name, x.item.replace(SITE_URL, '')]),
      [['守藏室', '/'], ['道藏', '/daozang'], ['《道德真经》节选（第一至五章）', '/daozang/dz0664/1']]
    );
    assert.doesNotMatch((await html('/daozang/dz0664/info')).body, /ld\+json/);
    assert.doesNotMatch((await html('/daozang/dz9999')).body, /ld\+json/);
  });

  it('不带卷号的经：给第一卷，canonical 指向第一卷', async () => {
    const { status, body } = await html('/daozang/dz0664');
    assert.equal(status, 200);
    assert.match(body, /rel="canonical" href="[^"]+\/daozang\/dz0664\/1"/);
  });

  it('经目信息页：单卷无简介标 noindex 且不写 canonical，仍输出完整内容供读者', async () => {
    const { body } = await html('/daozang/dz0664/info');
    assert.match(body, /<h1>《道德真经》<\/h1>/);
    assert.match(body, /道德经；老子/);
    assert.match(body, /正统道藏 · 洞神部 · 本文类/);
    assert.match(body, /<a href="\/daozang\/dz0664\/1">节选（第一至五章）<\/a>/);
    assert.match(body, /<meta name="robots" content="noindex, follow" \/>/);
    assert.doesNotMatch(body, /rel="canonical"/);
  });

  it('道藏：按部列出全部经，单卷无简介直接链到第一卷', async () => {
    const { body } = await html('/daozang');
    assert.match(body, /<h2>洞神部<\/h2>/);
    assert.match(body, /<a href="\/daozang\/dz0664\/1">《道德真经》<\/a>/);
  });

  it('不存在的经、卷返回 404 且不让收录；检索结果页不让收录', async () => {
    // 前端没有的网址（目录、拼错的栏目）也回 404，不当成内容页
    for (const p of ['/daozang/dz9999', '/daozang/dz0664/9', '/huizi/no-such', '/assets/', '/foo', '/daozang/dz0664/1/extra']) {
      const { status, body } = await html(p);
      assert.equal(status, 404, p);
      assert.match(body, /noindex/);
    }
    // 404 页给回常用栏目的链接；读到 contact.json 时附站长邮箱
    const nf = await html('/foo');
    assert.match(nf.body, /<a href="\/daoshi">道史<\/a>/);
    const withMail = createPages(db, [path.resolve(__dirname, '../../frontend/src/data')]).page('/foo', new URLSearchParams())!;
    assert.equal(withMail.status, 404);
    assert.ok(withMail.body.includes('<a href="mailto:dao@litcheng.com">dao@litcheng.com</a>'));
    const q = await html('/daozang?q=%E9%81%93');
    assert.equal(q.status, 200);
    assert.match(q.body, /noindex/);
    assert.doesNotMatch(q.body, /rel="canonical"/);
  });

  it('道韵：写出曲目表，各曲链到曲目网址与原经；读不到曲目表时只有一句介绍', () => {
    const audio = path.join(tmp, 'bili-audio.json');
    fs.writeFileSync(audio, JSON.stringify({ categories: ['经典诵持'], items: [{ id: 'B01', title: '清静经<试>', category: '经典诵持', uploader: '某人', place: '白云观', yun: '十方韵', intro: '介绍', sourceText: { title: '太上老君说常清静妙经', juan: '全一卷', to: '/daozang/DZ0620/1' } }] }));
    const pg = createPages(db, [path.join(tmp, 'none'), tmp]).page('/audio', new URLSearchParams())!;
    assert.equal(pg.path, '/audio');
    assert.ok(pg.body.includes('<h2>经典诵持</h2>'));
    assert.ok(pg.body.includes('<li>清静经&lt;试&gt;（白云观 · 十方韵 · 某人）'));
    assert.doesNotMatch(pg.body, /\?id=/);
    assert.ok(pg.body.includes('href="/daozang/dz0620/1"'));
    const bare = createPages(db, [path.join(tmp, 'none')]).page('/audio', new URLSearchParams())!;
    assert.doesNotMatch(bare.body, /<h2>/);
  });

  const frontData = path.resolve(__dirname, '../../frontend/src/data');

  it('道历：写出全部神仙圣诞（按农历月日排、节气的插在中间）与各类斋日的经文出处', () => {
    const pg = createPages(db, [frontData]).page('/daoli', new URLSearchParams())!;
    assert.equal(pg.path, '/daoli');
    assert.ok(pg.body.includes('<h2>神仙圣诞</h2>'));
    assert.ok(pg.body.includes('<h3>正月初九 · 玉皇上帝圣诞</h3>'));
    assert.ok(pg.body.includes('<h3>夏至 · 灵宝天尊圣诞</h3>'));
    assert.ok(pg.body.includes('<h3>十二月廿二 · 重阳祖师圣诞</h3>'));
    const at = (s: string) => pg.body.indexOf(s);
    assert.ok(at('吕祖圣诞') < at('灵宝天尊圣诞') && at('灵宝天尊圣诞') < at('雷祖圣诞'));
    assert.ok(pg.body.includes('href="/huizi/hz-011"'));
    assert.ok(pg.body.includes('<a href="/daozang/dz0482/1">《诸师圣诞冲举酌献仪》卷一</a>'));
    assert.ok(pg.body.includes('<h3>十直斋日</h3>'));
    assert.ok(pg.body.includes('<a href="/daozang/dz1480a/1">'));
    assert.ok(pg.body.includes('href="/about#daoli"'));
    const bare = createPages(db, [path.join(tmp, 'none')]).page('/daoli', new URLSearchParams())!;
    assert.doesNotMatch(bare.body, /<h2>/);
  });

  it('道史：写出各期导语与每条大事的史、传、引文与相关经', () => {
    const pg = createPages(db, [frontData]).page('/daoshi', new URLSearchParams())!;
    assert.equal(pg.path, '/daoshi');
    assert.ok(pg.body.includes('<h2>先秦（—前 221）</h2>'));
    assert.ok(pg.body.includes('黄帝问道于广成子</h3>'));
    assert.ok(pg.body.includes('<p>史：黄帝是传说中的上古帝王。'));
    assert.ok(pg.body.includes('<p>传：黄帝在崆峒山向广成子问道'));
    assert.ok(pg.body.includes('<a href="/daozang/dz0670/4">《南华真经》卷四</a>'));
    assert.ok(pg.body.includes('<a href="/daozang/dz0770/info">《混元圣纪》</a>'));
    assert.ok(pg.body.includes('据：《庄子·在宥》、《史记·封禅书》'));
    assert.equal((pg.body.match(/<h2>/g) ?? []).length, 9);
  });

  it('讳字页：标题点明字形、释义与出处；正文写结构式与出处，经文出处链到原卷', () => {
    db.prepare(
      `INSERT INTO huizi (id, sort, name, deity, category, char, ids, svg, sources, meaning, usage)
       VALUES ('test-hz', 999, '测试讳', '某真君', '测试类', '', '⿱雨某', '<svg/>', ?, '释义文字', '用途文字')`
    ).run(JSON.stringify([
      { type: 'daozang', text_id: 'DZ0664', juan: 1, quote: '道可道', note: '说明' },
      { type: 'ref', title: '某书', detail: '某页' },
    ]));
    db.prepare("UPDATE huizi SET alt_forms = ? WHERE id = 'test-hz'").run(
      JSON.stringify([{ label: '武讳', char: '', codepoint: '', ids: '', svg: '<svg id="alt"/>', glyph_source: '' }])
    );
    try {
      const pg = createPages(db).page('/huizi/test-hz', new URLSearchParams())!;
      assert.equal(pg.title, '测试讳：字形、释义与出处 · 讳字');
      assert.match(pg.description, /^测试讳「⿱雨某」，某真君之讳，附字形、释义与经文出处。释义文字/);
      assert.ok(pg.body.includes('<h1>测试讳（⿱雨某）</h1>'));
      assert.ok(pg.body.includes('<p>结构：⿱雨某</p>'));
      assert.ok(pg.body.includes('<li>「道可道」<a href="/daozang/dz0664/1">《道德真经》卷一</a>：说明</li>'));
      assert.ok(pg.body.includes('<li>某书：某页</li>'));
      // 字形图：主字形与另一种写法，alt 写讳名与字形
      assert.ok(pg.body.includes('<img src="/huizi/test-hz.svg" alt="测试讳「⿱雨某」的字形" width="128" height="128" />'));
      assert.ok(pg.body.includes('<img src="/huizi/test-hz.2.svg" alt="测试讳「⿱雨某」（武讳）的字形"'));
    } finally {
      db.prepare("DELETE FROM huizi WHERE id = 'test-hz'").run();
    }
  });

  it('讳字字形图：/huizi/{id}.svg 与 .2.svg 回 SVG，不存在的写法与讳回 404；sitemap 登记字形图', async () => {
    db.prepare(
      `INSERT INTO huizi (id, sort, name, deity, category, char, ids, svg, sources, meaning, usage, alt_forms)
       VALUES ('test-img', 998, '图讳', '某君', '测试类', '', '', '<svg id="main"/>', '[]', '', '', ?)`
    ).run(JSON.stringify([{ label: '二', char: '', codepoint: '', ids: '', svg: '<svg id="alt"/>', glyph_source: '' }]));
    try {
      const main = await app.request('/huizi/test-img.svg');
      assert.equal(main.status, 200);
      assert.match(main.headers.get('content-type') ?? '', /image\/svg\+xml/);
      assert.equal(main.headers.get('x-robots-tag'), null);
      assert.equal(await main.text(), '<svg id="main"/>');
      assert.equal(await (await app.request('/huizi/test-img.2.svg')).text(), '<svg id="alt"/>');
      assert.equal((await app.request('/huizi/test-img.3.svg')).status, 404);
      assert.equal((await app.request('/huizi/no-such.svg')).status, 404);
      const xml = createPages(db).sitemap();
      assert.match(xml, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
      assert.ok(
        xml.includes(
          `<url><loc>${SITE_URL}/huizi/test-img</loc><image:image><image:loc>${SITE_URL}/huizi/test-img.svg</image:loc></image:image><image:image><image:loc>${SITE_URL}/huizi/test-img.2.svg</image:loc></image:image></url>`
        )
      );
    } finally {
      db.prepare("DELETE FROM huizi WHERE id = 'test-img'").run();
    }
  });

  it('关于本站：写出各节全文（折叠的一段也写）、三洞四辅各部、常见问题与更新记录', () => {
    const pg = createPages(db, [frontData]).page('/about', new URLSearchParams())!;
    assert.equal(pg.path, '/about');
    assert.ok(pg.body.includes('<section id="sources">\n<h2>经文来源</h2>'));
    assert.ok(pg.body.includes('<a href="https://www.kanripo.org/" rel="noopener">漢籍リポジトリ（Kanseki Repository）</a>'));
    assert.ok(pg.body.includes('原数据<strong>绝大多数已经标出</strong>'));
    assert.ok(pg.body.includes('<i>The Taoist Canon</i>'));
    assert.ok(pg.body.includes('删去每卷开头和结尾重复的经名'));
    assert.ok(pg.body.includes('<dt>洞真部</dt>'));
    assert.ok(pg.body.includes('<a href="/daozang/dz0001/info">《灵宝无量度人上品妙经》</a>'));
    assert.ok(pg.body.includes('<a href="mailto:dao@litcheng.com">dao@litcheng.com</a>'));
    assert.ok(pg.body.includes('<a href="#changes">详见「本站所做的修改」</a>'));
    assert.ok(pg.body.includes('<li>2026-11-30<ul><li>建站</li></ul></li>'));
    assert.doesNotMatch(pg.body, /\{email\}|\*\*|\]\(/);
  });

  it('关于本站的行内写法：链接、加粗、斜体，其余照常转义', () => {
    assert.equal(aboutInline('a<[b](#c)>**d**_e_{email}', 'x@y'), 'a&lt;<a href="#c">b</a>&gt;<strong>d</strong><i>e</i>x@y');
    assert.equal(aboutInline('「車*莫」'), '「車*莫」');
  });

  it('网址与正文里的特殊字符都转义', () => {
    assert.equal(esc('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
    const out = renderIndex('<title>x</title><meta name="description" content="d" /><div id="root"></div>', {
      status: 200,
      title: '检索「<script>」',
      description: '"引号"',
      body: '',
    });
    assert.match(out, /<title>检索「&lt;script&gt;」/);
    assert.match(out, /content="&quot;引号&quot;"/);
    const ld = renderIndex('<title>x</title><div id="root"></div>', {
      status: 200,
      title: 't',
      description: 'd',
      path: '/x',
      crumbs: [{ name: '</script><b>', path: '/x' }],
      body: '',
    });
    assert.doesNotMatch(ld, /<\/script><b>/);
    assert.ok(ld.includes('\\u003c/script>\\u003cb>'));
  });

  it('描述只取正文：略去小标题、注文与页码', () => {
    const t = docText(
      [
        { k: '题', l: 1, c: ['第一章'] },
        { k: 'p', c: [{ k: '页', v: '1a' }, '道可道', { k: '注', c: ['注文'] }, '，非常道'] },
      ],
      100
    );
    assert.equal(t, '道可道，非常道');
  });
  it('经目信息页标题、描述与首卷描述带常用异名（只取简体、不与经名重复）', async () => {
    const db2 = openDatabase(':memory:');
    db2
      .prepare(
        `INSERT INTO texts (id, dz_no, title_s, title_t, title_alt, collection, bu, lei, authors, dynasty, dynasty_note, script, punctuation, summary, source, imported_at)
         VALUES ('DZ0670', 670, '南华真经', '南華真經', ?, '正统道藏', '洞神部', '本文类', '[]', '先秦', '', 'trad', 'modern', '战国庄周及其后学所作。', '{}', '2026-12-14')`
      )
      .run(JSON.stringify(['莊子', '南華經', '庄子', '南华经', '南华']));
    const insertVol = db2.prepare(`
      INSERT INTO volumes (text_id, juan_no, title_s, title_t, raw, raw_hash, doc_s, doc_t, body, notes, chars)
      VALUES ('DZ0670', ?, ?, ?, '正文', 'h', '[{"k":"p","c":["正文"]}]', '[{"k":"p","c":["正文"]}]', '正文', '', 10)
    `);
    insertVol.run(1, '卷一', '卷一');
    insertVol.run(2, '卷二', '卷二');
    const site2 = new Hono().use('*', serveSpa(dist, createPages(db2).page));
    const get = async (p: string) => (await site2.request(p)).text();

    const info = await get('/daozang/dz0670/info');
    // 繁体「莊子」「南華經」跳过；「南华」已含在经名里也跳过
    assert.match(info, /<title>《南华真经》（又名《庄子》）经目信息 · 道藏 · 守藏室<\/title>/);
    assert.match(info, /<meta name="description" content="《南华真经》，又名《庄子》《南华经》。战国庄周及其后学所作。"/);
    assert.match(await get('/daozang/dz0670/1'), /<meta name="description" content="《南华真经》卷一（先秦），又名《庄子》《南华经》：/);
    assert.doesNotMatch(await get('/daozang/dz0670/2'), /又名/);
  });

  it('多卷或有简介的经 /info 可收录，同名经按撰者/朝代/编号消歧', async () => {
    const db2 = openDatabase(':memory:');
    const insertText = db2.prepare(`
      INSERT INTO texts (id, dz_no, title_s, title_t, title_alt, collection, bu, lei, authors, dynasty, dynasty_note, script, punctuation, summary, source, imported_at)
      VALUES (?, ?, ?, ?, '[]', '正统道藏', '洞玄部', '方法类', ?, ?, '', 'trad', 'modern', ?, '{}', '2026-12-09')
    `);
    const insertVol = db2.prepare(`
      INSERT INTO volumes (text_id, juan_no, title_s, title_t, raw, raw_hash, doc_s, doc_t, body, notes, chars)
      VALUES (?, ?, ?, ?, '正文', 'h', '[{"k":"p","c":["正文"]}]', '[{"k":"p","c":["正文"]}]', '正文', '', 10)
    `);
    // 同名不同撰者：DZ1221（多卷）与 DZ1223（单卷但有简介）
    insertText.run('DZ1221', 1221, '上清灵宝大法', '上清靈寶大法', '[{"name":"王契真","role":"撰"}]', '宋', '');
    insertVol.run('DZ1221', 1, '卷一', '卷一');
    insertVol.run('DZ1221', 2, '卷二', '卷二');
    insertText.run('DZ1223', 1223, '上清灵宝大法', '上清靈寶大法', '[{"name":"金允中","role":"撰"}]', '宋', '南宋灵宝科仪汇编。');
    insertVol.run('DZ1223', 1, '卷一', '卷一');
    // 同名且同撰者：兜底附编号
    insertText.run('DZ0678', 678, '唐玄宗御制道德真经疏', '唐玄宗御製道德真經疏', '[{"name":"玄宗","role":"注"}]', '隋唐五代', '');
    insertVol.run('DZ0678', 1, '卷一', '卷一');
    insertText.run('DZ0679', 679, '唐玄宗御制道德真经疏', '唐玄宗御製道德真經疏', '[{"name":"玄宗","role":"注"}]', '隋唐五代', '');
    insertVol.run('DZ0679', 1, '卷一', '卷一');

    const pages2 = createPages(db2);
    const site2 = new Hono().use('*', serveSpa(dist, pages2.page));
    const get = async (p: string) => (await site2.request(p)).text();

    // 同名经卷页与经目页标题消歧
    const v1 = await get('/daozang/dz1221/1');
    const v2 = await get('/daozang/dz1223/1');
    assert.match(v1, /<title>《上清灵宝大法》（王契真撰）卷一 · 道藏 · 守藏室<\/title>/);
    assert.match(v2, /<title>《上清灵宝大法》（金允中撰）卷一 · 道藏 · 守藏室<\/title>/);

    // 同名同撰者兜底附编号
    assert.match(await get('/daozang/dz0678/1'), /<title>《唐玄宗御制道德真经疏》（玄宗注 · DZ0678）卷一 · 道藏 · 守藏室<\/title>/);
    assert.match(await get('/daozang/dz0679/1'), /<title>《唐玄宗御制道德真经疏》（玄宗注 · DZ0679）卷一 · 道藏 · 守藏室<\/title>/);

    // 多卷经（DZ1221）和有简介经（DZ1223）的 /info 均可收录且带 canonical
    for (const p of ['/daozang/dz1221/info', '/daozang/dz1223/info']) {
      const body = await get(p);
      assert.doesNotMatch(body, /noindex/, p);
      assert.match(body, new RegExp(`<link rel="canonical" href="${SITE_URL}${p}" />`), p);
    }
    // 单卷无简介（DZ0678）的 /info 标 noindex
    assert.match(await get('/daozang/dz0678/info'), /noindex/);

    // sitemap：收录多卷/有简介的 /info，排除单卷无简介的 /info
    const sm = pages2.sitemap();
    assert.ok(sm.includes(`${SITE_URL}/daozang/dz1221/info`));
    assert.ok(sm.includes(`${SITE_URL}/daozang/dz1223/info`));
    assert.ok(!sm.includes(`${SITE_URL}/daozang/dz0678/info`));
    assert.ok(sm.includes(`${SITE_URL}/daozang/dz0678/1`));

    // 目录页：可收录 /info 的链到 /info，否则直链第一卷，且带消歧名
    const cat = await get('/daozang');
    assert.match(cat, /<a href="\/daozang\/dz1221\/info">《上清灵宝大法》（王契真撰）<\/a>/);
    assert.match(cat, /<a href="\/daozang\/dz0678\/1">《唐玄宗御制道德真经疏》（玄宗注 · DZ0678）<\/a>/);

    db2.close();
  });
});

describe('sitemap.xml 与 robots.txt', () => {
  it('sitemap 列出各栏目、可收录的经目信息页与每一卷，排除单卷无简介的 /info', async () => {
    const r = await app.request('/sitemap.xml');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /xml/);
    const x = await r.text();
    for (const u of ['/', '/daozang', '/audio', '/daozang/dz0664/1', '/daozang/dz0001/1'])
      assert.ok(x.includes(`<loc>${SITE_URL}${u}</loc>`), u);
    assert.ok(!x.includes(`<loc>${SITE_URL}/daozang/dz0664/info</loc>`));
  });

  it('经的各页带 lastmod（取导入日期），栏目页不写', async () => {
    const x = await (await app.request('/sitemap.xml')).text();
    assert.match(x, new RegExp(`<loc>${SITE_URL}/daozang/dz0001/1</loc><lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod>`));
    assert.ok(x.includes(`<url><loc>${SITE_URL}/</loc></url>`));
  });

  it('经目信息页列出引到这部经的圣诞、道史、道韵，/api/related 同此', async () => {
    const frontData = path.resolve(__dirname, '../../frontend/src/data');
    const pg = createPages(db, [frontData]);
    const rel = pg.related('dz0001');
    assert.ok(rel.shengdan.some((x) => x.id === 'yuanshi' && x.term === '冬至'));
    const body = pg.page('/daozang/dz0001/info', new URLSearchParams())!.body;
    assert.match(body, /<h2>神仙圣诞<\/h2>/);
    assert.ok(body.includes('冬至 · 元始天尊圣诞'));
    if (rel.daoshi.length) assert.match(body, /href="\/daoshi\?p=[a-z]+&amp;open=/);
    assert.deepEqual(pg.related('NOPE'), { shengdan: [], daoshi: [], audio: [] });
    const r = await app.request('/api/related/dz0001');
    assert.equal(r.status, 200);
    assert.ok(((await r.json()) as typeof rel).shengdan.length > 0);
  });

  it('robots.txt 指向 sitemap，放行渲染所需数据接口，只屏蔽检索、打包与健康检查', async () => {
    const t = await (await app.request('/robots.txt')).text();
    assert.doesNotMatch(t, /^Disallow: \/api\/$/m);
    assert.match(t, /^Disallow: \/api\/search$/m);
    assert.match(t, /^Disallow: \/api\/huizi\/svg\.zip$/m);
    assert.match(t, /^Disallow: \/api\/health$/m);
    assert.match(t, new RegExp(`^Sitemap: ${SITE_URL}/sitemap.xml$`, 'm'));
  });

  it('security.txt：联系方式读 contact.json，Expires 在一年后，没有邮箱时不提供', async () => {
    const r = await app.request('/.well-known/security.txt');
    assert.equal(r.status, 200);
    const t = await r.text();
    // app 先读 frontend/dist/data（上次构建的拷贝），再读 src/data，所以这里只看格式；地址本身见下面直接调用
    assert.match(t, /^Contact: mailto:[^@\s]+@\S+$/m);
    assert.match(securityTxt('dao@litcheng.com')!, /^Contact: mailto:dao@litcheng\.com$/m);
    assert.match(t, new RegExp(`^Canonical: ${SITE_URL}/\\.well-known/security\\.txt$`, 'm'));
    const exp = Date.parse(/^Expires: (.+)$/m.exec(t)![1]);
    assert.ok(exp > Date.now() + 300 * 86400_000);
    assert.equal(securityTxt(''), null);
  });

  it('分享卡片：每页都带 og:image 与 twitter:card；栏目描述读 sections.json', async () => {
    const { body } = await html('/daozang/DZ0664/1');
    assert.ok(body.includes(`<meta property="og:image" content="${SITE_URL}/og-image.png" />`));
    assert.ok(body.includes('<meta name="twitter:card" content="summary_large_image" />'));
    const pages = createPages(db, [path.resolve(__dirname, '../../frontend/src/data')]);
    assert.match(pages.page('/audio', new URLSearchParams())!.description, /^道韵：各宫观.+边听边读。$/);
    assert.match(pages.page('/daoshi', new URLSearchParams())!.description, /^道史：道教发展的大事年表/);
    assert.equal(createPages(db).page('/huizi', new URLSearchParams())!.description, '讳字');
  });

  it('首页结构化数据：读到 contact.json 时写语言、发布者与联系邮箱', () => {
    const pg = createPages(db, [path.resolve(__dirname, '../../frontend/src/data')]).page('/', new URLSearchParams())!;
    const out = renderIndex('<title>x</title><div id="root"></div>', pg);
    const ld = JSON.parse(/<script type="application\/ld\+json">(.+?)<\/script>/.exec(out)![1]);
    assert.equal(ld.inLanguage, 'zh-CN');
    assert.equal(ld.publisher.email, 'dao@litcheng.com');
    assert.equal(ld.publisher.contactPoint.email, 'dao@litcheng.com');
  });

  it('所有 /api/* 响应均带 X-Robots-Tag: noindex，避免接口 JSON 本身被收录', async () => {
    for (const [url, method] of [
      ['/api/catalog', 'GET'],
      ['/api/texts/dz0664/1', 'GET'],
      ['/api/texts/dz0664/1', 'HEAD'],
      ['/api/huizi/svg.zip', 'GET'],
      ['/api/texts/DZ9999', 'GET'],
      ['/api/no-such', 'GET'],
    ] as const) {
      const r = await app.request(url, { method });
      assert.equal(r.headers.get('x-robots-tag'), 'noindex', `${method} ${url}`);
    }
  });
});

describe('安全响应头', async () => {
  const { assetOrigins, buildCsp, cspHeader, cspMode, inlineScriptHashes } = await import('../src/security.js');
  const page =
    '<!doctype html><html><head><link rel="preload" as="style" href="https://static.example.org/fonts/fonts.css" crossorigin />' +
    '<script>var a = 1;</script><script type="application/ld+json">{"x":1}</script><script type="module" src="/assets/i.js"></script>' +
    '</head><body><div id="root"></div></body></html>';

  it('内联脚本按 sha256 放行；JSON-LD 与外链脚本不算', () => {
    const want = `'sha256-${crypto.createHash('sha256').update('var a = 1;').digest('base64')}'`;
    assert.deepEqual(inlineScriptHashes(page), [want]);
    assert.deepEqual(inlineScriptHashes('<script></script>'), ["'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='"]);
    // CRLF 与 LF 算出同一个哈希（浏览器解析时先换成 LF）
    assert.deepEqual(inlineScriptHashes('<script>a;\r\nb;</script>'), inlineScriptHashes('<script>a;\nb;</script>'));
  });

  it('静态资源域取自 index.html 的外链，放进字体、图片、样式、请求各项', () => {
    assert.deepEqual(assetOrigins(page), ['https://static.example.org']);
    const csp = buildCsp(page);
    for (const d of ['font-src', 'img-src', 'style-src', 'connect-src'])
      assert.match(csp, new RegExp(`${d} [^;]*https://static\\.example\\.org`), d);
    assert.match(csp, /script-src 'self' 'sha256-[^']+' https:\/\/challenges\.cloudflare\.com/);
    assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
    assert.match(csp, /frame-src https:\/\/player\.bilibili\.com/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /frame-ancestors 'self'/);
  });

  it('默认拦截；CSP=report-only 只报告，CSP=off 不发', () => {
    assert.equal(cspMode(undefined), 'enforce');
    assert.equal(cspMode('report-only'), 'report-only');
    assert.equal(cspMode('enforce'), 'enforce');
    assert.ok('Content-Security-Policy' in cspHeader(page, 'enforce'));
    assert.ok('Content-Security-Policy-Report-Only' in cspHeader(page, 'report-only'));
    assert.deepEqual(cspHeader(page, cspMode('off')), {});
  });

  it('页面响应带 CSP，静态文件不带', async () => {
    const r = await site.request('/daozang');
    assert.match(r.headers.get('content-security-policy') ?? '', /default-src 'self'/);
    const missing = await site.request('/no-such-page');
    assert.equal(missing.status, 404);
    assert.ok(missing.headers.get('content-security-policy'));
    fs.writeFileSync(path.join(dist, 'robots-test.txt'), 'x');
    const file = await site.request('/robots-test.txt');
    assert.equal(file.headers.get('content-security-policy'), null);
  });
});
