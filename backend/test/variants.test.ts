import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { toMatchQuery, toTokens } from '../src/search-index.js';
import { T2S_FROM, T2S_TO } from '../src/t2s.js';
import * as frontT2S from '../../frontend/src/lib/t2s.js';
import { findRanges, foldTable, foldVariants, qiVariants, VARIANTS } from '../src/variants.js';
import * as front from '../../frontend/src/lib/variants.js';

describe('异体归一表', () => {
  it('前后端两张表一致', () => {
    assert.deepEqual(front.VARIANTS, VARIANTS);
  });

  it('键与值都是单个码位（归一不改变字数，片段与高亮位置才能对应）', () => {
    for (const [k, v] of Object.entries(VARIANTS)) {
      assert.equal([...k].length, 1, `键 ${k}`);
      assert.equal([...v].length, 1, `值 ${v}`);
      assert.notEqual(k, v);
    }
  });

  it('归一的目标字不会再被转换（不成链）', () => {
    for (const [k, v] of Object.entries(VARIANTS)) assert.equal(foldVariants(v), v, `${k}→${v}`);
  });

  it('有意不收的字保持原样：炁、涅槃之槃、另有其字者、咒语与神名用字', () => {
    const keep = '炁槃寔軿祇唵吽魒䰢';
    assert.equal(foldVariants(keep), keep);
  });

  it('审定时存疑、后经确认也归一的字：如 旡玊攺榖祅劵荅姪', () => {
    assert.equal(foldVariants('旡玊攺榖祅劵荅姪'), '无玉改谷妖券答侄');
    assert.equal(foldVariants('衹'), '祇'); // 归到「祇」，而「祇」本身不再转
  });

  it('全库摸底补充的异体：如 縁勑徧㑹衞 可用规范字检索', () => {
    assert.equal(foldVariants('縁勑徧㑹衞歳劒鬭𩔖'), '缘敕遍会卫岁剑斗类');
    const text = '说经一徧，诸天大圣同时稽首';
    const [[s, e]] = findRanges(text, ['一遍']);
    assert.equal(text.slice(s, e), '一徧');
  });

  it('第二批（100–299 次）：如 愽戯噐虗経竝様 可用规范字检索；乹 归「乾」而不再转', () => {
    assert.equal(foldVariants('愽戯噐虗経竝様覧乹'), '博戏器虚经并样览乾');
  });

  it('归一后字数不变', () => {
    const s = '元始度人𤣥明洞淵，死䰟';
    assert.equal([...foldVariants(s)].length, [...s].length);
    assert.equal(foldVariants(s), '元始度人玄明洞渊，死魂'); // 淵 由繁→简单字表归一
  });
});

describe('检索与高亮', () => {
  it('索引与查询都先归一：「玄」与「𤣥」得到同样的词元', () => {
    assert.equal(toTokens('𤣥明'), '玄 明');
    assert.equal(toMatchQuery(['𤣥']), toMatchQuery(['玄']));
  });

  it('findRanges 在原文上返回区间（含代理对字符）', () => {
    const text = '受元始度人𤣥明洞淵';
    const [[s, e]] = findRanges(text, ['玄明']);
    assert.equal(text.slice(s, e), '𤣥明');
    assert.deepEqual(findRanges('道可道，非常道', ['道']).length, 3);
    assert.deepEqual(findRanges('无关', ['玄']), []);
  });

  it('多个检索词取最长匹配，不重叠', () => {
    const text = '玄之又玄，眾妙之門';
    const r = findRanges(text, ['玄', '玄之又玄']);
    assert.deepEqual(r.map(([s, e]) => text.slice(s, e)), ['玄之又玄']);
  });

  it('前端的 findRanges 与后端结果相同', () => {
    for (const [t, q] of [
      ['受元始度人𤣥明洞淵𤣥', ['玄']],
      ['ABC abc', ['b']],
    ] as [string, string[]][])
      assert.deepEqual(front.findRanges(t, q), findRanges(t, q));
  });
});

describe('「炁、气同搜」', () => {
  it('把每个 气 / 炁（含繁体 氣）展开成两种写法；没有时原样；超过 4 处不展开', () => {
    assert.deepEqual(qiVariants('元气').sort(), ['元气', '元炁'].sort());
    assert.deepEqual(qiVariants('元氣').sort(), ['元气', '元炁'].sort());
    assert.equal(qiVariants('炁气').length, 4);
    assert.deepEqual(qiVariants('清静'), ['清静']);
    assert.equal(qiVariants('气气气气气').length, 1);
  });

  it('前后端的展开结果相同', async () => {
    await front.loadT2S();
    for (const t of ['元气', '元氣', '炁气', '清静', '一炁化三清']) assert.deepEqual(front.qiVariants(t), qiVariants(t));
  });

  it('检索式：同搜时含 气 的词变成 OR 短语组，其余照旧', () => {
    assert.equal(toMatchQuery(['元气', '清静'], 'all', true), '("元 气" OR "元 炁") AND "清 静"');
    assert.equal(toMatchQuery(['元气']), '"元 气"');
    assert.equal(toMatchQuery(['元气'], 'body', true), '{title body} : (("元 气" OR "元 炁"))');
  });

  it('高亮：展开后的词能标出原文的 炁', () => {
    const text = '一炁化三清，元气之始';
    const r = findRanges(text, qiVariants('炁')).map(([s, e]) => text.slice(s, e));
    assert.deepEqual(r, ['炁', '气']);
  });
});

describe('繁体检索（繁→简单字表）', () => {
  it('前后端两份表相同、按码位一一对应，且不收「乾」', () => {
    assert.equal(frontT2S.T2S_FROM, T2S_FROM);
    assert.equal(frontT2S.T2S_TO, T2S_TO);
    assert.equal([...T2S_FROM].length, [...T2S_TO].length);
    assert.ok(![...T2S_FROM].includes('乾'));
  });

  it('前端加载单字表后，归一表与后端完全相同', async () => {
    await front.loadT2S();
    assert.deepEqual([...front.foldTable()].sort(), [...foldTable()].sort());
  });

  it('繁体关键词与简体关键词得到同样的检索式', () => {
    assert.equal(toMatchQuery(['道德經']), toMatchQuery(['道德经']));
    assert.equal(toMatchQuery(['靈寶 無量']), toMatchQuery(['灵宝 无量']));
    assert.equal(toMatchQuery(['寶']), toMatchQuery(['寳'])); // 繁体与异体都归到「宝」
    assert.equal(toTokens('乾坤'), '乾 坤');
  });

  it('繁体关键词能在简体底稿上标出位置', () => {
    const text = '太上洞玄灵宝无量度人上品妙经';
    const [[s, e]] = findRanges(text, ['靈寶無量']);
    assert.equal(text.slice(s, e), '灵宝无量');
    assert.deepEqual(front.findRanges(text, ['靈寶']), findRanges(text, ['靈寶']));
  });
});
