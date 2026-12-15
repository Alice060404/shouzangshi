import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { IdsDatabase, UnicodeCandidate } from '../scripts/glyphs/lib.js';
import { parseComposite, resolveComposite } from '../scripts/kanripo/composite.js';

// 只放测试用到的结构（真实数据来自 BabelStone IDS.TXT）
const charIds = new Map<string, string[]>([
  ['魎', ['⿺鬼兩']],
  ['喧', ['⿰口宣']],
  ['宣', ['⿱宀亘']],
  ['亘', ['⿱一旦']],
  ['沐', ['⿰氵木']],
  ['凶', ['⿶凵㐅']],
]);
const cand = (char: string, ids: string): UnicodeCandidate => ({ codepoint: 'U+' + char.codePointAt(0)!.toString(16).toUpperCase(), char, sources: '', ids, matchType: 'exact' });
const db: IdsDatabase = {
  exact: new Map([
    ['⿰氵术', [cand('沭', '⿰氵术')]],
    ['⿰石襄', [cand('𥗝', '⿰石襄')]],
    ['⿱一一', [cand('二', '⿱一一'), cand('𠄞', '⿱一一')]],
  ]),
  normalized: new Map(),
};
const ctx = { db, charIds };
const r = (expr: string) => resolveComposite(expr, ctx);

describe('组字式写法解析', () => {
  it('「-」比「+」「@」优先，「*」次之，「/」最低', () => {
    assert.deepEqual(parseComposite('A-B+C'), { t: 'bin', op: '+', a: { t: 'bin', op: '-', a: { t: 'ch', c: 'A' }, b: { t: 'ch', c: 'B' } }, b: { t: 'ch', c: 'C' } });
    assert.equal(parseComposite('甲*乙/丙')?.t, 'join');
    assert.equal(parseComposite('雨/'), null);
    assert.equal(parseComposite('~○/⚭'), null);
  });
});

describe('组字式求解', () => {
  it('换部件：在结构里找到部件换掉', () => {
    assert.deepEqual(r('魎-兩+爾'), { markup: '[⿺鬼爾]', review: false, note: '' });
    assert.equal(r('喧-旦+血').markup, '[⿰口⿱宀⿱一血]');
    assert.equal(r('喧-旦+血').review, true); // 要往下拆两层才找到「旦」
  });
  it('换完是 Unicode 已收的字就用那个字', () => {
    assert.equal(r('沐-木+术').markup, '沭');
  });
  it('注音、片假名当笔画用时视同汉字笔画', () => {
    assert.equal(r('凶-ㄨ+廾').markup, '[⿶凵廾]');
  });
  it('圈字、框字与带圈符号', () => {
    assert.equal(r('○@神').markup, '[圈:神]');
    assert.equal(r('○@(神氣)').markup, '[圈:神氣]');
    assert.equal(r('多少分明@○').markup, '[圈:多少分明]');
    assert.equal(r('□@註').markup, '[框:註]');
    assert.equal(r('○@・').markup, '⊙');
    assert.equal(r('○@').markup, '○');
  });
  it('包围：按外框定组字符', () => {
    assert.equal(r('門@夕').markup, '[⿵門夕]');
    assert.equal(r('匚@金').markup, '[⿷匚金]');
  });
  it('两部件相合：Unicode 里唯一的字，或结构唯一时按结构组字（都要核对）', () => {
    assert.deepEqual(r('石+襄').markup, '𥗝');
    assert.equal(r('石+襄').review, true);
    assert.equal(r('(一+一)/册').markup, '[⿱⿱一一册]');
    assert.equal(r('門+肖').markup, null);
  });
  it('部件里有录入时没认出的字（⬤）、写法残缺的，求不出', () => {
    assert.equal(r('⬤*旋*攵').markup, null);
    assert.equal(r('王(厂@王)').markup, null);
  });
});
