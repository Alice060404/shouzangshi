/**
 * 界面语言表：代码里每条界面文字都有繁体与英文，占位对得上；t() 的占位与英文复数写法。
 * 新加了界面文字后这里失败：运行 npm run i18n（生成繁体、列出缺的英文），补好 en.json。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DATA_NAMES, ITEM_DATA, compareItems, compareShape, mapText } from '../scripts/i18n-data.ts';
import { collectKeys, placeholders } from '../scripts/i18n-keys.ts';

const src = new URL('../src/', import.meta.url);
const read = (f: string) => JSON.parse(fs.readFileSync(new URL(`i18n/${f}`, src), 'utf8')) as Record<string, string>;
const keys = [...collectKeys(fileURLToPath(src)).keys()];

test('每条界面文字都有繁体', () => {
  const hant = read('zh-Hant.json');
  const missing = keys.filter((k) => !hant[k]);
  assert.deepEqual(missing, [], '繁体表不是最新的：运行 npm run i18n');
});

test('每条界面文字都有英文，且不出现键里没有的占位', () => {
  const en = read('en.json');
  assert.deepEqual(
    keys.filter((k) => !en[k]),
    [],
    '英文缺译：运行 npm run i18n 查看，补进 frontend/src/i18n/en.json'
  );
  const bad = keys.filter((k) => placeholders(en[k]).some((p) => !placeholders(k).includes(p)));
  assert.deepEqual(bad, []);
});

test('t()：占位与英文复数', async () => {
  const { t } = await import('../src/i18n/index.tsx');
  assert.equal(t('共 {n} 部', { n: 3 }), '共 3 部');
  assert.equal(t('没有这条：{x}', { x: 'a' }), '没有这条：a'); // 表里没有的键照原文显示
  // 复数写法（英文表里用）：直接测替换规则
  assert.equal(t('{n:text|texts}', { n: 1 }), 'text');
  assert.equal(t('{n:text|texts}', { n: 2 }), 'texts');
});

test('说明数据的繁体、英文版与简体原件结构一致', () => {
  for (const name of DATA_NAMES) {
    const base = JSON.parse(fs.readFileSync(new URL(`data/${name}.json`, src), 'utf8'));
    for (const lang of ['zh-Hant', 'en']) {
      const tr = JSON.parse(fs.readFileSync(new URL(`i18n/data/${name}.${lang}.json`, src), 'utf8'));
      assert.deepEqual(compareShape(base, tr, `${name}.${lang}`), [], `${name}.${lang}.json 与原件对不上：运行 npm run i18n 查看`);
    }
  }
});

test('说明数据：mapText 不转链接网址、去掉「说明」', () => {
  const out = mapText({ 说明: 'x', a: '见[经文](/daozang?q=经)与经' }, (s) => s.replaceAll('经', '經')) as Record<string, string>;
  assert.deepEqual(out, { a: '见[經文](/daozang?q=经)与經' });
});

test('按条翻译的说明数据：繁体、英文齐全，链接与占位不变', () => {
  for (const [name, spec] of Object.entries(ITEM_DATA)) {
    if (spec.fromDb) {
      // 原文在数据库（测试环境未必有）：只对繁体（由库生成）与英文的条目、字段是否一一对应
      const fields = (f: string) => JSON.parse(fs.readFileSync(new URL(`i18n/data/${name}.${f}.json`, src), 'utf8')) as Record<string, Record<string, string>>;
      const shape = (o: Record<string, Record<string, string>>) => Object.entries(o).flatMap(([id, f]) => Object.keys(f).map((k) => `${id}.${k}`)).sort();
      assert.deepEqual(shape(fields('en')), shape(fields('zh-Hant')), `${name}.en.json 与繁体条目不一致：运行 npm run i18n 查看`);
      continue;
    }
    const base = JSON.parse(fs.readFileSync(new URL(`data/${name}.json`, src), 'utf8'));
    for (const lang of ['zh-Hant', 'en']) {
      const tr = JSON.parse(fs.readFileSync(new URL(`i18n/data/${name}.${lang}.json`, src), 'utf8'));
      assert.deepEqual(compareItems(spec, base, tr, lang), [], `${name}.${lang}.json：运行 npm run i18n 查看`);
    }
  }
});

test('道历用语：英文附释义，繁体转字形', async () => {
  const i18n = await import('../src/i18n/index.tsx');
  const cal = await import('../src/i18n/calendar.ts');
  const l = { month: 4, leap: true, day: 7 };
  assert.equal(cal.lunarText(l), '闰四月初七');
  assert.equal(cal.gzText(0), '甲子');
  assert.equal(cal.gzTextOf('戊子'), '戊子');
  await i18n.loadLang('en');
  assert.equal(cal.lunarText(l), '闰四月初七 (leap 4th month, day 7)');
  assert.equal(cal.gzText(0), '甲子 jiazi');
  assert.equal(cal.gzTextOf('戊子'), '戊子 wuzi');
  assert.equal(cal.zhName('立春'), '立春 Start of Spring');
  assert.equal(cal.monthEn({ month: 12, leap: false }), '12th month');
  await i18n.loadLang('zh-Hant');
  assert.equal(cal.lunarText(l), '閏四月初七');
  assert.equal(cal.zhName('惊蛰'), '驚蟄');
  await i18n.loadLang('zh-Hans');
});

test('sw.js 断网说明都已收进词表', () => {
  const sw = fs.readFileSync(new URL('../sw/sw.js', import.meta.url), 'utf8');
  const offline = fs.readFileSync(new URL('../src/lib/offline.ts', import.meta.url), 'utf8');
  const en = JSON.parse(fs.readFileSync(new URL('../src/i18n/en.json', import.meta.url), 'utf8'));
  const said = [...sw.matchAll(/'(当前离线[^']*)'/g)].map((m) => m[1]);
  assert.ok(said.length >= 3);
  for (const s of said) {
    assert.ok(offline.includes(`msg('${s}')`), `offline.ts 的 SW_MESSAGES 缺：${s}`);
    assert.ok(en[s], `en.json 缺：${s}`);
  }
});
