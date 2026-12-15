/**
 * 接口测试：在临时数据库中导入规范示例与演示经文，再直接调用 Hono 应用（不监听端口）。
 * 环境变量须在导入 app 之前设置（db.ts 在加载时打开数据库）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dao-api-'));
process.env.DB_PATH = path.join(tmp, 'api.db');
process.env.DAO_SEED = '0';
process.env.DAO_LOG = '0';
process.env.SEARCH_RATE_PER_IP = '1000';

const { openDatabase } = await import('../src/database.js');
const { importData } = await import('../src/importer.js');
{
  const db = openDatabase();
  await importData(db, path.resolve(__dirname, '../../docs/data-example'));
  await importData(db, path.resolve(__dirname, '../seed-data'));
  db.close();
}
const { app } = await import('../src/app.js');
const { db } = await import('../src/db.js');

after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const get = async (url: string) => {
  const res = await app.request(url);
  return { status: res.status, cache: res.headers.get('cache-control'), body: (await res.json()) as any };
};

describe('经目与正文', () => {
  it('经目按 DZ 编号排序，DZ 在前', async () => {
    const r = await get('/api/texts');
    assert.equal(r.status, 200);
    assert.deepEqual(
      r.body.map((t: any) => [t.id, t.volume_count]),
      [
        ['DZ0001', 1],
        ['DZ0620', 1],
        ['DZ0664', 1],
        ['OT0001', 2],
        ['OT0002', 1],
        ['OT0003', 1],
      ]
    );
    assert.match(r.cache!, /s-maxage=3600/);
  });

  it('目录：分组与部数、第一部经；按组取经目', async () => {
    const r = await get('/api/catalog');
    assert.equal(r.status, 200);
    const counts = Object.fromEntries(r.body.groups.map((g: any) => [g.key, g.count]));
    assert.equal(Object.values(counts).reduce((a: number, b: any) => a + b, 0), 6);
    assert.deepEqual(r.body.first, { id: 'DZ0001', juan: 1 });
    assert.equal(r.body.totals.texts, 6);
    assert.ok(r.body.totals.volumes >= 6 && r.body.totals.chars > 0);
    assert.match(r.cache!, /s-maxage=3600/);
    for (const [key, n] of Object.entries(counts)) {
      const g = await get(`/api/texts?group=${encodeURIComponent(key)}`);
      assert.equal(g.body.length, n, key);
      assert.ok(g.body.every((t: any) => (t.bu ?? t.collection) === key));
    }
    assert.deepEqual((await get('/api/texts?group=' + encodeURIComponent('没有这一组'))).body, []);
  });

  it('按时代取经目（道史页本期经目）', async () => {
    const all = (await get('/api/texts')).body as any[];
    const era = all.find((t) => t.dynasty)?.dynasty as string;
    const r = await get('/api/texts?era=' + encodeURIComponent(era));
    assert.equal(r.body.length, all.filter((t) => t.dynasty === era).length);
    assert.deepEqual((await get('/api/texts?era=' + encodeURIComponent('没有这一代'))).body, []);
  });

  it('一部经：元数据与卷目，编号不区分大小写', async () => {
    const r = await get('/api/texts/ot0001');
    assert.equal(r.status, 200);
    assert.equal(r.body.id, 'OT0001');
    assert.equal(r.body.punctuation, 'modern');
    assert.deepEqual(r.body.authors.map((a: any) => a.role), ['撰', '注']);
    assert.deepEqual(r.body.volumes.map((v: any) => v.title), ['卷上', '卷下']);
    const t = await get('/api/texts/OT0002?t=1');
    assert.equal(t.body.title, '示例繁體句讀經');
  });

  it('一卷正文：简体只给 AST，繁体另附简体 AST', async () => {
    const s = await get('/api/texts/dz0664/1');
    assert.equal(s.status, 200);
    assert.equal(s.body.script, 's');
    assert.deepEqual(s.body.doc[0], { k: '题', l: 1, c: ['第一章'] });
    assert.equal(s.body.doc_s, undefined);
    assert.match(s.cache!, /s-maxage=86400/);

    const t = await get('/api/texts/dz0664/1?t=1');
    assert.equal(t.body.script, 't');
    assert.equal(t.body.text.title, '道德真經');
    assert.equal(t.body.doc.length, t.body.doc_s.length);
    assert.ok(JSON.stringify(t.body.doc).includes('萬物之母'));
  });

  it('不存在的经、卷、非法编号：404 且不缓存', async () => {
    for (const url of ['/api/texts/DZ9999', '/api/texts/DZ0001/9', '/api/texts/abc', '/api/texts/abc/1']) {
      const r = await get(url);
      assert.equal(r.status, 404, url);
      assert.equal(r.cache, 'no-store', url);
    }
  });

  it('HEAD 请求保留与 GET 一致的缓存头', async () => {
    const vol = await app.request('/api/texts/dz0664/1', { method: 'HEAD' });
    assert.equal(vol.status, 200);
    assert.match(vol.headers.get('cache-control')!, /s-maxage=86400/);

    const cat = await app.request('/api/catalog', { method: 'HEAD' });
    assert.equal(cat.status, 200);
    assert.match(cat.headers.get('cache-control')!, /s-maxage=3600/);

    const health = await app.request('/api/health', { method: 'HEAD' });
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('cache-control'), 'no-store');

    const miss = await app.request('/api/texts/DZ9999', { method: 'HEAD' });
    assert.equal(miss.status, 404);
    assert.equal(miss.headers.get('cache-control'), 'no-store');
  });
});

describe('检索', () => {
  const search = (q: string, extra = '') => get(`/api/search?q=${encodeURIComponent(q)}${extra}`);

  it('单字、多词、经名命中', async () => {
    const one = await search('道');
    assert.ok(one.body.total >= 4);
    const and = await search('玄 众妙');
    // 两部都同时含「玄」与「众妙」（按相关度排序，顺序不固定）
    assert.deepEqual(and.body.results.map((r: any) => r.text_id).sort(), ['DZ0664', 'OT0001']);
    const title = await search('清静经');
    assert.equal(title.body.results[0].text_id, 'DZ0620');
    assert.match(title.body.results[0].titleHl, /\u0002清静经\u0003/);
  });

  it('text= 只在一部经里检索，返回经名；编号不合法时不限经', async () => {
    const all = await search('道');
    const one = await search('道', '&text=dz0620');
    assert.equal(one.body.text, 'DZ0620');
    assert.equal(one.body.textTitle, '太上老君说常清静经');
    assert.ok(one.body.total >= 1 && one.body.total < all.body.total);
    assert.ok(one.body.results.every((r: any) => r.text_id === 'DZ0620'));
    assert.equal(one.body.all, one.body.total);
    const bad = await search('道', '&text=x;drop');
    assert.equal(bad.body.text, null);
    assert.equal(bad.body.total, all.body.total);
  });

  it('sort= 换排法：命中不变；canon 按 DZ 编号，chars 按卷字数；不认得的排法按相关度', async () => {
    const rel = await search('道');
    const canon = await search('道', '&sort=canon');
    const chars = await search('道', '&sort=chars');
    const vols = await search('道', '&sort=vols');
    assert.equal(canon.body.sort, 'canon');
    for (const r of [canon, chars, vols]) assert.equal(r.body.total, rel.body.total);
    const key = (x: any) => `${x.text_id}/${x.juan_no}`;
    assert.deepEqual(canon.body.results.map(key).sort(), rel.body.results.map(key).sort());
    const dz = canon.body.results.map((x: any) => x.dz_no ?? Infinity);
    assert.deepEqual(dz, [...dz].sort((a, b) => a - b));
    const size = db.prepare('SELECT chars FROM volumes WHERE text_id = ? AND juan_no = ?');
    const sizes = chars.body.results.map((x: any) => (size.get(x.text_id, x.juan_no) as { chars: number }).chars);
    assert.deepEqual(sizes, [...sizes].sort((a, b) => a - b));
    assert.equal((await search('道', '&sort=nope')).body.sort, 'rel');
  });

  it('繁体权威文本可用简体词检索', async () => {
    const r = await search('大道无形');
    const ids = r.body.results.map((x: any) => x.text_id);
    assert.ok(ids.includes('OT0002'));
    assert.ok(ids.includes('DZ0620'));
  });

  it('qi=1（炁、气同搜）：返回 qi，命中只多不少，筛选与分页照常', async () => {
    const plain = await search('气');
    const both = await search('气', '&qi=1');
    assert.equal(both.status, 200);
    assert.equal(plain.body.qi, false);
    assert.equal(both.body.qi, true);
    assert.ok(both.body.total >= plain.body.total);
    const filtered = await search('气', `&qi=1&era=${encodeURIComponent('不详')}`);
    assert.equal(filtered.status, 200);
    assert.ok(filtered.body.total <= both.body.total);
  });

  it('只在注文中的词：标出 in_notes，片段取自注文；scope=body 时不命中', async () => {
    const r = await search('紧跟一级注');
    assert.equal(r.body.total, 1);
    assert.equal(r.body.results[0].in_notes, true);
    assert.match(r.body.results[0].snippet, /\u0002紧跟一级注\u0003/);
    const body = await search('紧跟一级注', '&scope=body');
    assert.equal(body.body.total, 0);
  });

  it('校勘记与页码不参与检索；组字式可整体检索', async () => {
    assert.equal((await search('某本无此字')).body.total, 0);
    assert.equal((await search('1册1a')).body.total, 0);
    const ids = await search('⿰木咅');
    assert.equal(ids.body.results[0]?.text_id, 'OT0001');
  });

  it('片段不含标记符号，带缓存头', async () => {
    const r = await search('众妙之门');
    for (const x of r.body.results) assert.doesNotMatch(x.snippet, /\[(注|疏|校|页|偈|题):/);
    assert.match(r.cache!, /s-maxage=600/);
  });

  it('按部类、朝代筛选；分组计数与总数一致', async () => {
    const all = await search('玄 众妙');
    assert.equal(all.body.all, all.body.total);
    const sum = (xs: { count: number }[]) => xs.reduce((a, x) => a + x.count, 0);
    assert.equal(sum(all.body.facets.groups), all.body.total);
    assert.equal(sum(all.body.facets.eras), all.body.total);

    const dz = all.body.results.find((r: any) => r.text_id === 'DZ0664');
    const group = dz.bu ?? dz.collection;
    const byGroup = await search('玄 众妙', `&group=${encodeURIComponent(group)}`);
    assert.equal(byGroup.body.group, group);
    assert.ok(byGroup.body.results.every((r: any) => (r.bu ?? r.collection) === group));
    assert.equal(byGroup.body.total, all.body.facets.groups.find((g: any) => g.key === group).count);
    assert.equal(byGroup.body.all, all.body.total); // 未筛选的总数，供界面提示
    // 选了部类后，朝代计数只算该部类
    assert.equal(sum(byGroup.body.facets.eras), byGroup.body.total);

    const era = all.body.facets.eras[0].key;
    const byEra = await search('玄 众妙', `&era=${encodeURIComponent(era)}`);
    assert.equal(byEra.body.total, all.body.facets.eras[0].count);

    // 无效的朝代忽略；不存在的部类没有结果
    assert.equal((await search('玄 众妙', '&era=xx')).body.era, null);
    assert.equal((await search('玄 众妙', '&group=' + encodeURIComponent('没有这一组'))).body.total, 0);
  });

  it('按异名（title_alt）检索', async () => {
    const r = await search('老子');
    assert.ok(r.body.results.some((x: any) => x.text_id === 'DZ0664'));
  });

  it('分页', async () => {
    const all = await search('道');
    const page = await search('道', '&limit=2&offset=2');
    assert.equal(page.body.results.length, Math.min(2, all.body.total - 2));
    assert.deepEqual(
      page.body.results.map((x: any) => `${x.text_id}/${x.juan_no}`),
      all.body.results.slice(2, 4).map((x: any) => `${x.text_id}/${x.juan_no}`)
    );
  });
});

describe('上一部 / 下一部', () => {
  it('按 DZ 编号接上前后的经，DZ 经与无编号的经不相接', async () => {
    const first = await get('/api/texts/dz0001/1');
    assert.equal(first.body.prev, null);
    assert.equal(first.body.next.id, 'DZ0620');
    assert.equal(typeof first.body.next.first_juan, 'number');
    const mid = await get('/api/texts/dz0620/1');
    assert.equal(mid.body.prev.id, 'DZ0001');
    assert.equal(mid.body.next.id, 'DZ0664');
    const last = await get(`/api/texts/dz0664/${(await get('/api/texts/dz0664')).body.volumes[0].juan_no}`);
    assert.equal(last.body.next, null);
    const ot = await get('/api/texts/ot0001/1');
    assert.equal(ot.body.prev, null);
    assert.equal(ot.body.next.id, 'OT0002');
  });
});

describe('其他接口仍可用', () => {
  it('讳字、健康检查；演示音频接口已去掉', async () => {
    const hz = (await get('/api/huizi')).body;
    assert.ok(hz.length >= 7);
    const yuqing = hz.find((h: any) => h.id === 'yuqing');
    assert.equal(yuqing.char, '霐');
    assert.equal(yuqing.codepoint, 'U+9710');
    assert.ok(yuqing.svg.startsWith('<svg'));
    assert.ok(yuqing.sources.some((s: any) => s.type === 'daozang' && s.text_id === 'DZ0219'));
    assert.match(yuqing.meaning, /元始天尊/);
    assert.ok(yuqing.usage && yuqing.meaning_source);
    // 出处原文分段后拼回原样；测试库里没有所引的经，一个也不链接
    const tp = (await get('/api/huizi/hz-019')).body;
    assert.equal(tp.origin_parts.map((p: any) => p.text).join(''), tp.origin);
    assert.ok(tp.origin_parts.every((p: any) => !p.href));
    assert.equal((await get('/api/huizi?q=紫微')).body[0].id, 'ziwei');
    assert.deepEqual((await get('/api/huizi?q=三天隐讳')).body.map((h: any) => h.id), ['yuqing', 'shangqing', 'taiqing']);
    assert.equal((await get('/api/huizi/ziwei')).body.char, '𳊌');
    // 阅读页标讳字的写法：有码位的另按组字式找；常用字（木星岁星讳「霖」）不标；单条接口带「本站经文中所见」
    assert.deepEqual(yuqing.marks, ['霐', '[⿱雨泓]']);
    assert.deepEqual(hz.find((h: any) => h.char === '霖')?.marks, []);
    // 多写法讳字：三光讳（日君、月君、天罡），阅读页与检索都能命中
    const sanguang = hz.find((h: any) => h.id === 'hz-047');
    assert.equal(sanguang.form, '日君');
    assert.deepEqual(
      sanguang.alt_forms.map((f: any) => [f.label, f.char, f.codepoint]),
      [
        ['月君', '', ''],
        ['天罡', '𳉘', 'U+33258'],
      ]
    );
    assert.ok(sanguang.alt_forms[0].svg.startsWith('<svg'));
    assert.deepEqual(sanguang.marks, ['[⿱雨晅]', '[⿱雨朒]', '𳉘', '[⿱雨炓]']);
    assert.ok((await get('/api/huizi?q=𳉘')).body.some((h: any) => h.id === 'hz-047'));
    assert.ok(Array.isArray((await get('/api/huizi/yuqing')).body.occurrences));
    // 按部件查：「鬼」找到含鬼部件的讳（如 辛元帅讳、陶帅讳、车元帅讳、南斗/北斗等）
    const gui = (await get('/api/huizi?q=鬼')).body.map((h: any) => h.id);
    // 结构里有「鬼」的排在前面
    assert.ok(gui.includes('hz-039') && gui.includes('hz-041') && gui.includes('marshal-che') && gui.includes('nandou-1'));
    // 同一类里的上一个、下一个
    const yq = (await get('/api/huizi/yuqing')).body;
    assert.equal(yq.prev, null);
    assert.equal(yq.next.id, 'shangqing');
    // 全部字形压缩包：说明 + 每讳一个 SVG
    const zr = await app.request('/api/huizi/svg.zip');
    assert.equal(zr.status, 200);
    assert.equal(zr.headers.get('content-type'), 'application/zip');
    const zb = new Uint8Array(await zr.arrayBuffer());
    assert.deepEqual([...zb.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
    assert.equal(new DataView(zb.buffer).getUint16(zb.length - 12, true), hz.length + 1 + hz.reduce((a: number, h: any) => a + h.alt_forms.length, 0));
    // 按出处经：列出有讳字的经（本库没有的经不列），选一部经只列其中的讳，各附卷与次数
    const texts = (await get('/api/huizi/texts')).body;
    assert.ok(Array.isArray(texts));
    for (const t of texts.slice(0, 3)) {
      const inT = (await get(`/api/huizi?text=${t.text_id.toLowerCase()}`)).body;
      assert.equal(inT.length, t.count);
      assert.ok(inT.every((h: any) => h.in_text.juans.length > 0));
      assert.equal(inT.reduce((a: number, h: any) => a + h.in_text.n, 0), t.n);
    }
    assert.deepEqual((await get('/api/huizi?text=NOPE')).body, []);
    assert.ok(!('in_text' in (await get('/api/huizi')).body[0]));
    const cats = (await get('/api/huizi/categories')).body;
    assert.equal(cats[0].category, '三清三宝');
    assert.equal(cats.length, 7);
    assert.ok(cats.every((c: any) => c.note && typeof c.count === 'number'));
    assert.equal(cats.reduce((a: number, c: any) => a + c.count, 0), hz.length);
    // 道韵改为嵌入哔哩哔哩，原演示曲目接口已去掉
    assert.equal((await app.request('/api/audios')).status, 404);
    const h = await get('/api/health');
    assert.equal(h.cache, 'no-store');
  });
});
