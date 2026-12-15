/**
 * 道历的历法计算（lib/calendar.ts、lib/daoli.ts）与阅读页取检索词（lib/textpos.ts）。
 * 只测纯计算，不碰 DOM；npm test -w frontend 运行。
 * 日期取历书上公认的：春节 2024-02-10、2026-02-17、2027-02-06；2024 年夏至 6-21、冬至 12-21（东八区）。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dayOf, dayOfLunar, ganzhi, lunarDayName, lunarMonthName, lunarOf, nextFeastDay, termOf, termsOfYear, TERMS, yearGzIndex, ymdOf } from '../src/lib/calendar';
import { benmingOf, cnNumber, marksOf, SHENGDAN } from '../src/lib/daoli';
import { quoteForLink } from '../src/lib/textpos';

const ymd = (n: number) => {
  const { y, m, d } = ymdOf(n);
  return `${y}-${m}-${d}`;
};

describe('农历', () => {
  it('春节是正月初一，农历与公历互换一致', () => {
    for (const [y, m, d] of [
      [2024, 2, 10],
      [2026, 2, 17],
      [2027, 2, 6],
    ]) {
      const l = lunarOf(dayOf(y, m, d));
      assert.deepEqual([l.year, l.month, l.day, l.leap], [y, 1, 1, false], `${y}-${m}-${d}`);
      assert.equal(dayOfLunar(y, 1, 1), dayOf(y, m, d));
    }
  });

  it('月日的叫法', () => {
    assert.equal(lunarMonthName({ month: 1, leap: false }), '正月');
    assert.equal(lunarMonthName({ month: 6, leap: true }), '闰六月');
    assert.deepEqual([1, 10, 11, 20, 21, 30].map(lunarDayName), ['初一', '初十', '十一', '二十', '廿一', '三十']);
  });

  it('没有的日子返回 undefined', () => {
    assert.equal(dayOfLunar(2026, 13, 1), undefined);
    assert.equal(dayOfLunar(1800, 1, 1), undefined);
  });
});

describe('节气与干支', () => {
  it('2024 年夏至、冬至落在历书上的那一天', () => {
    const t = termsOfYear(2024);
    assert.equal(ymd(t[TERMS.indexOf('夏至')]), '2024-6-21');
    assert.equal(ymd(t[TERMS.indexOf('冬至')]), '2024-12-21');
    assert.equal(termOf(dayOf(2024, 12, 21)), '冬至');
    assert.equal(termOf(dayOf(2024, 12, 20)), undefined);
  });

  it('年干支：2024 甲辰；本命 1984 甲子', () => {
    assert.equal(ganzhi(yearGzIndex(2024)), '甲辰');
    assert.equal(ganzhi(benmingOf(1984)), '甲子');
  });

  it('cnNumber', () => {
    assert.deepEqual([1, 10, 15, 100, 319].map(cnNumber), ['一', '十', '十五', '一百', '三百一十九']);
  });
});

describe('神仙圣诞', () => {
  it('每条圣诞都在它那一天的 marksOf 里（取 2027 年的那一天）', () => {
    const from = dayOf(2027, 1, 1);
    for (const s of SHENGDAN) {
      const n = nextFeastDay(s, from);
      assert.ok(n !== undefined, s.id);
      assert.ok(
        marksOf(n).some((m) => m.kind === 'shengdan' && m.item?.id === s.id),
        `${s.id} ${ymd(n)}`
      );
    }
  });

  it('nextFeastDay：今年已过取明年；节气圣诞取节气那天', () => {
    assert.equal(ymd(nextFeastDay({ month: 1, day: 9 }, dayOf(2026, 12, 14))!), '2027-2-14');
    assert.equal(ymd(nextFeastDay({ month: 1, day: 9 }, dayOf(2027, 2, 14))!), '2027-2-14');
    assert.equal(ymd(nextFeastDay({ term: '冬至' }, dayOf(2024, 12, 1))!), '2024-12-21');
    assert.equal(nextFeastDay({ term: '没有' }, dayOf(2024, 12, 1)), undefined);
  });
});

describe('复制链接取的检索词', () => {
  it('去掉标点与标记，取最长的一段，不足两字不带', () => {
    assert.equal(quoteForLink('大道无形，生育天地运行日月'), '生育天地运行日月');
    assert.equal(quoteForLink('[缺]上清大洞真经'), '上清大洞真经');
    assert.equal(quoteForLink('道。'), '');
    assert.equal([...quoteForLink('一'.repeat(40))].length, 24);
  });
});
