import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getBuhinData, rewriteSubtract } from '../scripts/glyphs/lib.js';
import { loadUnicodeAdopted } from '../scripts/glyphs/recognized.js';

describe('GlyphWiki 部件', () => {
  const dump = new Map([
    ['u6210-02', '1:0:0:94:55:188:55'],
    ['u6210-02@5', '1:0:0:10:10:20:20'],
  ]);
  it('引用旧版本（@N）而 dump 里没有时用最新版', () => {
    assert.equal(getBuhinData('u6210-02@3', dump), '1:0:0:94:55:188:55');
  });
  it('dump 里有该版本时用该版本；没有的部件返回 undefined', () => {
    assert.equal(getBuhinData('u6210-02@5', dump), '1:0:0:10:10:20:20');
    assert.equal(getBuhinData('u57ce-02', dump), undefined);
  });
});

// 只放测试用到的几个字的结构式（真实数据来自 BabelStone IDS.TXT）
const charIds = new Map<string, string[]>([
  ['打', ['⿰扌丁']],
  ['你', ['⿰亻尔']],
  ['倢', ['⿰亻疌']],
  ['周', ['⿵⺆⿱土口']],
  ['衣', ['⿱亠𧘇']],
  ['嵗', ['⿱山⿵戌𣥂']],
  ['戌', ['⿵戊一']],
  ['戊', ['⿹⿰丿丶一']],
]);

describe('减笔符 ㇯ 改写', () => {
  it('去掉被减字的直接部件', () => {
    assert.deepEqual(rewriteSubtract('⿰㇯打丁㇯倢亻', charIds), { ids: '⿰扌疌', certain: true });
    assert.deepEqual(rewriteSubtract('⿱失㇯衣亠', charIds), { ids: '⿱失𧘇', certain: true });
  });

  it('部件在被减字的结构式里更深一层也算直接部件', () => {
    assert.deepEqual(rewriteSubtract('⿱刀㇯周口', charIds), { ids: '⿱刀⿵⺆土', certain: true });
  });

  it('人与亻等偏旁写法视为同一部件', () => {
    assert.deepEqual(rewriteSubtract('㇯你人', charIds), { ids: '尔', certain: true });
  });

  it('要拆开下级部件才找到的标为需核对', () => {
    const r = rewriteSubtract('⿰禾㇯嵗丿', charIds);
    assert.ok(r.ids && !r.ids.includes('㇯'));
    assert.equal(r.certain, false);
  });

  it('找不到要减的部件时不改写', () => {
    assert.deepEqual(rewriteSubtract('㇯打口', charIds), { ids: null, certain: false });
    assert.deepEqual(rewriteSubtract('㇯未知亻', charIds), { ids: null, certain: false });
  });
});

describe('检索摘要里的组字式切分', () => {
  it('按部件数取出完整的组字式，其余是文字', async () => {
    const { splitIds } = await import('../../frontend/src/lib/ids.js');
    assert.deepEqual(splitIds('分地⿰車與⿰車莫輪'), [
      { ids: false, s: '分地' },
      { ids: true, s: '⿰車與' },
      { ids: true, s: '⿰車莫' },
      { ids: false, s: '輪' },
    ]);
    assert.deepEqual(splitIds('⿳⿰出出厂和·⿰禾㇯嵗丿'), [
      { ids: true, s: '⿳⿰出出厂和' },
      { ids: false, s: '·' },
      { ids: true, s: '⿰禾㇯嵗丿' },
    ]);
  });
  it('摘要在组字式中间截断：末尾的半个去掉，开头的只剩部件照原样', async () => {
    const { splitIds } = await import('../../frontend/src/lib/ids.js');
    assert.deepEqual(splitIds('…車莫輪⿰車'), [{ ids: false, s: '…車莫輪' }]);
    assert.deepEqual(splitIds('𡿧⿳…'), [{ ids: false, s: '𡿧…' }]);
  });
});

describe('Unicode 反查清单的采纳列', () => {
  it('只取「采纳（填）」填了「是」、且只有一个候选字的行', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uni-'));
    const f = path.join(dir, 'u.csv');
    fs.writeFileSync(
      f,
      [
        '\uFEFF组字式,匹配类型,候选字,码位,来源区域,标准IDS,出现次数,涉及经数,首见,首见网址,上下文,处理,采纳（填）,备注（填）',
        '⿰弓口,精确,𪪺,U+2AABA,G,⿰弓口,0,1,,,,已换回正文,是,',
        '⿰糸系,精确,𮈔,U+2E214,JS,⿰糸系,9,1,,,,待核对,,',
        '⿰月麥,精确,𫆯,U+2B1AF,Z,⿰月麥,7,2,,,,待核对,否,不是这个字',
      ].join('\r\n'),
    );
    assert.deepEqual([...loadUnicodeAdopted(f)], [['⿰弓口', '𪪺']]);
    fs.rmSync(dir, { recursive: true });
  });
});
