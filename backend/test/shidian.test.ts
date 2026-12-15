import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadEraFills } from '../scripts/catalog/era-fill.js';
import { eraAdvice, eraDoubt, eraOf, looksLikeVariant, shelfmark, similarity, sourceOf, titleKey, tooLate, TUOMING, type ShidianBook } from '../scripts/catalog/shidian.js';

const { Converter } = await import('opencc-js/t2cn');
const toS = Converter({ from: 't', to: 'cn' });
const book = (o: Partial<ShidianBook>): ShidianBook => ({ bookId: 'X', bookName: '', displayName: '', dynasty: '', authors: [], authorText: '', categoryPath: '道教部', url: '', ...o });

describe('识典书目比对', () => {
  it('据编号推断出处', () => {
    assert.equal(sourceOf({ bookId: 'DZ0263c', bookName: '' }), '道藏');
    assert.equal(sourceOf({ bookId: 'LSDZ0028', bookName: '' }), '道藏（另一份目录）');
    assert.equal(sourceOf({ bookId: 'JYH192', bookName: '' }), '道藏辑要');
    assert.equal(sourceOf({ bookId: 'ZWDS0139b', bookName: '' }), '藏外道书');
    assert.equal(sourceOf({ bookId: 'ZHXDZ001', bookName: '' }), '中华续道藏');
    assert.equal(sourceOf({ bookId: '7638956149118599231', bookName: 'Дх1870＋1622＋240太上洞玄靈寶空洞靈章' }), '敦煌吐鲁番写本');
    assert.equal(sourceOf({ bookId: '7581372276591820815', bookName: '吕祖无极宝忏' }), '其他');
  });

  it('经名去馆藏号、卷次，繁简异体归一', () => {
    assert.equal(shelfmark('P.Ch.2728+2848金真玉光八景飛經'), 'P.Ch.2728+2848');
    assert.equal(titleKey('P.Ch.3280太玄真一本際經卷第九', toS), '太玄真一本际经');
    assert.equal(titleKey('P.Ch.3280太玄真一本際經卷第九', toS, true), '太玄真一本际经卷第九');
    assert.equal(titleKey('元始天尊説梓潼帝君應驗經', toS), titleKey('元始天尊說梓潼帝君應驗經', toS));
    assert.equal(titleKey('黃帝陰符經註', toS), titleKey('黄帝阴符经注', toS));
  });

  it('相似度与异写', () => {
    assert.ok(similarity('紫阳真人悟真篇三注', '悟真篇三注') >= 0.6);
    assert.ok(similarity('白云仙表', '太上感应篇') < 0.3);
    assert.ok(looksLikeVariant('太上玄一真人说三涂五苦劝戒经', '太上玄一真人说三途五苦劝戒经'));
    assert.ok(!looksLikeVariant('道德经测', '道德经注'), '经名短，差一字就可能是另一部书');
  });

  it('朝代粗分与存疑', () => {
    assert.equal(eraOf('南朝宋'), '魏晋南北朝');
    assert.equal(eraOf('北宋'), '宋');
    assert.equal(eraOf('北周'), '魏晋南北朝');
    assert.equal(eraOf('战国'), '先秦');
    assert.equal(eraOf('五代'), '隋唐五代');
    assert.equal(eraOf('不详'), '');
    assert.ok(eraDoubt(book({ dynasty: '南朝宋', authorText: '[南朝宋] 謝守灝 撰' }))[0].includes('南朝宋'));
    assert.deepEqual(eraDoubt(book({ dynasty: '东汉', authorText: '[东汉] 託張良 撰', authors: [{ name: '託張良', dynasty: '东汉', role: '撰' }] })), [TUOMING]);
    assert.deepEqual(eraDoubt(book({ dynasty: '战国', authorText: '[秦] 莊周 撰', authors: [{ name: '莊周', dynasty: '秦', role: '撰' }] })), []);
    assert.ok(tooLate('民国', '正统道藏'));
    assert.ok(!tooLate('清', '其他'));
  });

  it('读「时代（填）」：朝代折成粗分时代，认不出的单列', () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'era-')), '9.csv');
    const lines = ['本站编号,经名,时代（填）', 'DZ0670,南华真经,战国', 'DZ0011,高上玉皇本行集经,北宋', 'KR5I0001,元始大洞玉经,隋唐五代', 'DZ0002,某经,', 'DZ0003,某经,待查'];
    fs.writeFileSync(f, '﻿' + lines.join('\r\n') + '\r\n');
    const { fills, bad } = loadEraFills(f);
    assert.deepEqual([...fills], [['DZ0670', { era: '先秦' }], ['DZ0011', { era: '宋' }], ['KR5I0001', { era: '隋唐五代' }]]);
    assert.deepEqual(bad, ['DZ0003「待查」']);
  });

  it('建议时代与给读者的时代说明', () => {
    const a = (dynasty: string, name: string, ad = dynasty, role = '撰') => book({ dynasty, authorText: `[${ad}] ${name} ${role}`, authors: [{ name, dynasty: ad, role }] });
    // 单一说法：直接建议，不加说明
    assert.deepEqual(eraAdvice([a('唐', '吳筠')], '正统道藏'), { hint: '隋唐五代', doubts: [], note: '' });
    // 托名：不建议，说明旧题
    const tm = eraAdvice([a('东汉', '託張良')], '正统道藏');
    assert.equal(tm.hint, '');
    assert.equal(tm.note, '旧题东汉張良撰，系托名，成书时代待考。');
    // 只有「南朝宋」：不建议，说明疑为赵宋
    const song = eraAdvice([a('南朝宋', '佚名')], '正统道藏');
    assert.equal(song.hint, '');
    assert.match(song.note, /^成书时代待考（识典古籍书目作南朝宋，疑为赵宋之误/);
    // 另有北宋一说时「南朝宋」不算
    assert.equal(eraAdvice([a('南朝宋', '張伯端'), a('北宋', '張伯端')], '正统道藏').hint, '宋');
    // 说法不一：列出各说
    const multi = eraAdvice([a('唐', '佚名'), a('南北朝', '佚名')], '正统道藏');
    assert.equal(multi.hint, '');
    assert.equal(multi.note, '成书时代说法不一，有唐、南北朝诸说。');
    // 明刊《道藏》里的经记作民国：不算
    assert.equal(eraAdvice([a('民国', '佚名', '唐')], '正统道藏').hint, '');
    // 有建议、撰注者时代不一：列出撰注者
    const zhu = eraAdvice([book({ dynasty: '唐', authorText: '[西晋] 郭象 注、[唐] 成玄英 疏', authors: [{ name: '郭象', dynasty: '西晋', role: '注' }, { name: '成玄英', dynasty: '唐', role: '疏' }] })], '正统道藏');
    assert.deepEqual([zhu.hint, zhu.note], ['隋唐五代', '撰注者时代不一：郭象（西晋）注、成玄英（唐）疏。']);
    // 旧题：照给建议，加说明
    const ti = eraAdvice([a('西汉', '題劉向')], '正统道藏');
    assert.deepEqual([ti.hint, ti.note], ['秦汉', '旧题西汉劉向撰，或系依托。']);
  });
});
