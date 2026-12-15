import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findHuizi } from '../scripts/huizi/extract.js';
import { commonChars, findRainGlyphs } from '../scripts/huizi/glyphs.js';
import { loadHuizi, parseOrigin } from '../src/huizi.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const pick = (raw: string) => findHuizi(raw).map(({ kind, name, xing, hui, zi }) => ({ kind, name, xing, hui, zi }));

describe('讳字候选', () => {
  it('姓、讳、字', () => {
    assert.deepEqual(pick('上清金闕帝君姓李諱弘元字山淵\n青要帝君'), [{ kind: '名讳', name: '上清金闕帝君', xing: '李', hui: '弘元', zi: '山淵' }]);
  });

  it('讳文读到「衣」「字」等就停', () => {
    assert.equal(pick('白帝玉司君姓王諱玄度衣素華明光白錦之衣')[0].hui, '玄度');
  });

  it('讳录连写按一字讳断开', () => {
    const hits = findHuizi('甲君諱影元白君諱鵲南嶽君諱北');
    assert.deepEqual(hits.map((h) => [h.name, h.hui]), [['甲君', '影'], ['元白君', '鵲'], ['南嶽君', '北']]);
    assert.ok(hits[1].flags.includes('讳录连写，按一字讳断开'));
  });

  it('一般词义不作讳', () => {
    assert.deepEqual(findHuizi('天下多忌諱而民彌貧 丹家諱言心腎 喙音諱').map((h) => h.kind), ['一般词义', '一般词义', '一般词义']);
  });

  it('▲ 记作原书隐去，□ 与组字式记作字形', () => {
    assert.equal(findHuizi('天王姓混諱▲𩃇衣九色')[0].kind, '隐去');
    assert.equal(findHuizi('天王姓津諱□□衣七色')[0].kind, '字形');
    assert.equal(findHuizi('金神鳩浮楊諱[⿱雨⿰鬼丑]一曰')[0].hui, '[⿱雨⿰鬼丑]一');
  });

  it('标题式取下一行；下一行带「諱」或是长段正文的不取', () => {
    assert.deepEqual(pick('[偈:內諱]\n岏□君皇嗒唷敕\n[注:右符]')[0], { kind: '字形', name: '內', xing: '', hui: '岏□君皇嗒唷敕', zi: '' });
    assert.equal(findHuizi('甲道君諱\n乙道君諱\n')[0].kind, '标题');
    assert.equal(findHuizi('甲道君諱\n乙道君諱\n')[0].hui, '');
  });

  it('传记里的人名讳', () => {
    assert.equal(findHuizi('八代天師諱逈字彦超')[0].kind, '人名');
  });

  it('记下原书页', () => {
    assert.equal(findHuizi('[页:2-16a]天王姓王諱褒')[0].page, '2-16a');
  });
});

describe('雨字头讳字', () => {
  const rain = new Map([['霐', '⿱雨泓'], ['𩃇', '⿱雨均'], ['雲', '⿱雨云']]);
  const common = commonChars();
  const vol = (raw: string) => ({ text_id: 'T', juan_no: 1, raw });

  it('常用字与生僻字', () => {
    assert.ok(common.has('雲') && common.has('雷'));
    assert.ok(!common.has('霐') && !common.has('𩃇'));
  });

  it('生僻字每处都记，常用字只记讳文里的', () => {
    const got = findRainGlyphs([vol('帝諱[⿱雨杓]𩃇[⿱雨維]\n玉清霐雲行')], rain, common);
    assert.deepEqual(got.map((c) => [c.glyph, c.occurrences.length, c.occurrences[0].inHui]), [
      ['[⿱雨杓]', 1, true],
      ['𩃇', 1, true],
      ['[⿱雨維]', 1, true],
      ['霐', 1, false],
    ]);
    assert.equal(got[1].occurrences[0].name, '帝');
  });

  it('讳文里的常用字也记', () => {
    const got = findRainGlyphs([vol('天王姓精諱霧雲▲')], rain, common);
    assert.deepEqual(got.map((c) => c.glyph), ['雲']);
  });
});

describe('出处原文分段', () => {
  it('经名与卷一段，其余原样', () => {
    assert.deepEqual(parseOrigin('《道法会元》卷一百五十六〈北极驱邪院〉（亦见《上清天蓬伏魔大法》）'), [
      { text: '《道法会元》卷一百五十六', title: '道法会元', juan: 156 },
      { text: '〈北极驱邪院〉（亦见' },
      { text: '《上清天蓬伏魔大法》', title: '上清天蓬伏魔大法', juan: null },
      { text: '）' },
    ]);
    assert.equal(parseOrigin('《灵宝领教济度金书》卷二百六十三')[0].juan, 263);
    assert.equal(parseOrigin('《上清灵宝大法》卷十')[0].juan, 10);
  });
});

describe('讳字数据', () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'huizi-'));
  const write = (dir: string, entries: unknown[], svgs: Record<string, string> = {}) => {
    fs.writeFileSync(path.join(dir, 'huizi.json'), JSON.stringify({ categories: [{ name: '三清三宝' }], entries }));
    for (const [f, s] of Object.entries(svgs)) fs.writeFileSync(path.join(dir, f), s);
  };
  const ok = { id: 'a', name: '甲讳', deity: '甲', category: '三清三宝', char: '霐', svg: 'a.svg', sources: [{ type: 'ref', title: '某书' }] };

  it('本库的 data/huizi 没有错误', () => {
    const r = loadHuizi();
    assert.deepEqual(r.errors, []);
    assert.ok(r.rows.length >= 7);
  });

  it('算出码位', () => {
    const dir = tmp();
    write(dir, [ok], { 'a.svg': '<svg viewBox="0 0 1 1"/>' });
    assert.equal(loadHuizi(dir).rows[0].codepoint, 'U+9710');
  });

  it('缺字段、id 重复、缺 SVG、SVG 带脚本都报错', () => {
    const dir = tmp();
    write(dir, [ok, { ...ok }, { ...ok, id: 'b', svg: 'b.svg' }, { ...ok, id: 'c', svg: 'c.svg', sources: [] }], {
      'a.svg': '<svg/>',
      'c.svg': '<svg onload="x()"/>',
    });
    const { errors } = loadHuizi(dir);
    assert.ok(errors.some((e) => e.includes('id 重复')));
    assert.ok(errors.some((e) => e.includes('找不到字形文件 b.svg')));
    assert.ok(errors.some((e) => e.includes('不是干净的 SVG')));
    assert.ok(errors.some((e) => e.includes('至少要有一条出处')));
  });

  it('分类要在 categories 里', () => {
    const dir = tmp();
    write(dir, [{ ...ok, category: '三清' }], { 'a.svg': '<svg/>' });
    assert.ok(loadHuizi(dir).errors.some((e) => e.includes('分类「三清」不在 categories 里')));
  });
});

describe('讳字在经文中的出现处', async () => {
  const { default: Database } = await import('better-sqlite3');
  const { huiziPattern, huiziPatterns, huiziSnippet, rebuildHuiziOcc } = await import('../src/huizi-occ.js');

  it('常用字不标，组字式带方括号', () => {
    assert.equal(huiziPattern({ char: '霐', ids: '⿱雨泓' }), '霐');
    assert.equal(huiziPattern({ char: '霖', ids: '⿱雨林' }), '');
    assert.equal(huiziPattern({ char: '', ids: '⿱雨杓' }), '[⿱雨杓]');
  });

  it('有码位的讳也按组字式找（录文成于收字之前），常用字两样都不找', () => {
    assert.deepEqual(huiziPatterns({ char: '𳌶', ids: '⿺鬼旨' }), ['𳌶', '[⿺鬼旨]']);
    assert.deepEqual(huiziPatterns({ char: '霖', ids: '⿱雨林' }), []);
    assert.deepEqual(huiziPatterns({ char: '', ids: '⿱雨維', alt_forms: JSON.stringify([{ char: '𳉘', ids: '⿱雨炓' }]) }), ['[⿱雨維]', '𳉘', '[⿱雨炓]']);
  });

  it('上下文去掉标记，只取讳字所在的那一行', () => {
    const raw = '上一行霐\n[注:帝諱[⿱雨杓][页:3-2a]𩃇]\n下一行';
    assert.equal(huiziSnippet(raw, raw.indexOf('[⿱雨杓]'), '[⿱雨杓]'.length), '帝諱【[⿱雨杓]】𩃇');
  });

  it('逐卷计数，重算时先清空', () => {
    const db = new Database(':memory:');
    db.exec("CREATE TABLE huizi (id TEXT, char TEXT, ids TEXT); CREATE TABLE volumes (text_id TEXT, juan_no INTEGER, raw TEXT);");
    db.exec("INSERT INTO huizi VALUES ('yuqing', '霐', '⿱雨泓'), ('lin', '霖', '⿱雨林'), ('jiu', '', '⿱雨杓')");
    db.exec("INSERT INTO volumes VALUES ('DZ0001', 1, '森羅淨霐大行梵炁霐霖雨'), ('DZ0398', 3, '[注:帝諱[⿱雨杓]𩃇]')");
    assert.equal(rebuildHuiziOcc(db), 2);
    assert.equal(rebuildHuiziOcc(db), 2);
    const rows = db.prepare('SELECT huizi_id, text_id, n, snippet FROM huizi_occ ORDER BY huizi_id').all();
    assert.deepEqual(rows, [
      { huizi_id: 'jiu', text_id: 'DZ0398', n: 1, snippet: '帝諱【[⿱雨杓]】𩃇' },
      { huizi_id: 'yuqing', text_id: 'DZ0001', n: 2, snippet: '森羅淨【霐】大行梵炁霐霖雨' },
    ]);
    db.close();
  });

  it('其他写法合计；occ_skip 里的经、卷不算', () => {
    const db = new Database(':memory:');
    db.exec("CREATE TABLE huizi (id TEXT, char TEXT, ids TEXT, alt_forms TEXT, occ_skip TEXT); CREATE TABLE volumes (text_id TEXT, juan_no INTEGER, raw TEXT);");
    db.prepare('INSERT INTO huizi VALUES (?, ?, ?, ?, ?)').run(
      'zhenwu', '', '⿱雨玄', JSON.stringify([{ char: '𮦔', ids: '⿱雨武' }]), JSON.stringify([{ text_id: 'DZ0002', juan: 1 }])
    );
    db.exec("INSERT INTO volumes VALUES ('DZ0001', 1, '𮦔[⿱雨玄]𮦔'), ('DZ0002', 1, '𮦔'), ('DZ0002', 2, '[⿱雨玄]')");
    assert.equal(rebuildHuiziOcc(db), 2);
    assert.deepEqual(db.prepare('SELECT text_id, juan_no, n FROM huizi_occ ORDER BY text_id, juan_no').all(), [
      { text_id: 'DZ0001', juan_no: 1, n: 3 },
      { text_id: 'DZ0002', juan_no: 2, n: 1 },
    ]);
    db.close();
  });
});

describe('ZIP 打包', async () => {
  const { crc32 } = await import('../src/zip.js');
  it('CRC-32 与标准值一致', () => {
    assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  });
});
