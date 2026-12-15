import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkPunct,
  mapText,
  normalizePunct,
  parseLine,
  parseVolume,
  stringify,
  toPlain,
  type Block,
} from '../src/markup.js';
import { toMatchQuery, toTokens } from '../src/search-index.js';

const block = (line: string) => {
  const r = parseLine(line, 1);
  assert.deepEqual(
    r.issues.filter((i) => i.level === 'error'),
    [],
    `「${line}」不应有错误`
  );
  return r.block as Block;
};
const errorsOf = (line: string) =>
  parseLine(line, 1)
    .issues.filter((i) => i.level === 'error')
    .map((i) => i.msg);

describe('标记解析：合法写法', () => {
  it('段落级标记', () => {
    assert.deepEqual(block('[题:第一章]'), { k: '题', l: 1, c: ['第一章'] });
    assert.deepEqual(block('[题2:偈]'), { k: '题', l: 2, c: ['偈'] });
    assert.deepEqual(block('[偈:玄之又玄]'), { k: '偈', c: ['玄之又玄'] });
    assert.deepEqual(block('[图:figures/DZ0001/001-01.webp|符图]'), { k: '图', src: 'figures/DZ0001/001-01.webp', cap: ['符图'] });
    assert.deepEqual(block('[图:figures/DZ0001/001-01.svg]'), { k: '图', src: 'figures/DZ0001/001-01.svg', cap: [] });
  });

  it('独占一行的注为整段注，与正文同行为夹注', () => {
    assert.deepEqual(block('[注:整段]'), { k: '注段', c: ['整段'] });
    assert.deepEqual(block('经文[注:夹注]经文'), { k: 'p', c: ['经文', { k: '注', c: ['夹注'] }, '经文'] });
  });

  it('行内与字级标记、嵌套', () => {
    assert.deepEqual(block('[页:1册2a]道[校:某本作导]可道[注:一级][疏:二级]'), {
      k: 'p',
      c: [{ k: '页', v: '1册2a' }, '道', { k: '校', c: ['某本作导'] }, '可道', { k: '注', c: ['一级'] }, { k: '疏', c: ['二级'] }],
    });
    assert.deepEqual(block('缺□与[缺]，[⿰木咅]，[字:g000123]'), {
      k: 'p',
      c: ['缺□与', { k: '缺' }, '，', { k: 'ids', v: '⿰木咅' }, '，', { k: '字', v: 'g000123' }],
    });
    assert.deepEqual(block('[注:此[⿰木咅]字[校:某本无]]'), {
      k: '注段',
      c: ['此', { k: 'ids', v: '⿰木咅' }, '字', { k: '校', c: ['某本无'] }],
    });
  });

  it('繁体关键字视同简体', () => {
    assert.deepEqual(block('[題:第一章]'), { k: '题', l: 1, c: ['第一章'] });
    assert.deepEqual(block('[圖:figures/a/b.webp]'), { k: '图', src: 'figures/a/b.webp', cap: [] });
    assert.deepEqual(block('[頁:1a]文'), { k: 'p', c: [{ k: '页', v: '1a' }, '文'] });
  });

  it('页码可出现在注、偈、题之内（底本换页常落在注文中间）', () => {
    assert.deepEqual(block('[注:注文[页:2b]续]'), { k: '注段', c: ['注文', { k: '页', v: '2b' }, '续'] });
    assert.deepEqual(block('[偈:上句[页:3a]]'), { k: '偈', c: ['上句', { k: '页', v: '3a' }] });
  });

  it('转义的方括号是普通文字', () => {
    assert.deepEqual(block('\\[字面\\]\\\\'), { k: 'p', c: ['[字面]\\'] });
  });

  it('全角冒号自动改正并给出警告', () => {
    const r = parseLine('[注：夹注]经', 1);
    assert.deepEqual(r.block, { k: 'p', c: [{ k: '注', c: ['夹注'] }, '经'] });
    assert.ok(r.issues.some((i) => i.level === 'warn' && i.msg.includes('全角冒号')));
  });

  it('行首缩进与空行', () => {
    const r = parseVolume('　　道可道\n\n  非常道\n');
    assert.deepEqual(r.doc, [
      { k: 'p', c: ['道可道'] },
      { k: 'p', c: ['非常道'] },
    ]);
    assert.equal(r.issues.filter((i) => i.level === 'warn').length, 2);
  });
});

describe('标记解析：错误写法', () => {
  const cases: [string, string][] = [
    ['道可道[注:未闭合', '未闭合'],
    ['多余]括号', '多余'],
    ['[题:标题]后面还有正文', '独占一行'],
    ['正文[偈:不能在行内]', '独占一行'],
    ['[注:注[疏:疏不能套进注]]', '不能放在'],
    ['[释:未知关键字]', '未知关键字'],
    ['正文[校:校记里[页:1a]不行]', '[页:…] 不能放在 [校'],
    ['[字:abc]', 'g + 6 位数字'],
    ['[图:a.webp|说明]', '路径须形如'],
    ['[图:figures/a.webp|说明|多余]', '不能再有 |'],
    ['[图:figures/../x.webp]', '路径须形如'],
    ['[随便写点]', '无法识别'],
    ['[⿰木[缺]]', '组字式内不能再含标记'],
  ];
  for (const [line, want] of cases)
    it(line, () => {
      const errs = errorsOf(line);
      assert.ok(
        errs.some((e) => e.includes(want)),
        `期望包含「${want}」，实际：${errs.join('；') || '无错误'}`
      );
    });
});

describe('序列化与派生', () => {
  const src = [
    '[题:第一章]',
    '[页:1a]道可道，[注:注文][疏:疏文]非常道。[校:某本无「非」]',
    '[注:整段注，有[⿰木咅]字]',
    '[偈:玄之又玄]',
    '[图:figures/OT0001/001-01.webp|图说]',
    '缺□[缺]与[字:g000001]，\\[字面\\]',
  ].join('\n');
  const { doc, issues } = parseVolume(src);

  it('无错误', () => assert.deepEqual(issues, []));

  it('stringify 可再解析为同一文档', () => {
    const again = parseVolume(stringify(doc));
    assert.deepEqual(again.doc, doc);
    assert.deepEqual(again.issues, []);
  });

  it('正文与注文分开，校勘记与页码不进入检索文本', () => {
    const p = toPlain(doc, { g000001: '⿱艹木' });
    assert.equal(p.body, '第一章\n道可道，非常道。\n玄之又玄\n图说\n缺□□与⿱艹木，[字面]');
    assert.equal(p.notes, '注文\n疏文\n整段注，有⿰木咅字');
  });

  it('mapText 只转换文字，不动组字式、字图、路径、页码', () => {
    const up = mapText(doc, (s) => s.replace(/木/g, 'MU'));
    const json = JSON.stringify(up);
    assert.ok(json.includes('⿰木咅'));
    assert.ok(json.includes('figures/OT0001/001-01.webp'));
    assert.ok(json.includes('"v":"1a"'));
  });
});

describe('标点', () => {
  it('弯引号与中文语境的半角标点改为全角，英文数字保持', () => {
    const { doc } = parseVolume('他说“道可道”, 又曰:可名... Unicode 3.14 (A)');
    const r = normalizePunct(doc);
    assert.deepEqual(r.doc, [{ k: 'p', c: ['他说「道可道」， 又曰：可名…… Unicode 3.14 (A)'] }]);
    assert.equal(r.quotes, 2);
    assert.ok(r.ascii >= 3);
  });

  it('按声明检查', () => {
    const { doc } = parseVolume('大道无形。生育天地、运行日月，长养万物；');
    assert.deepEqual(checkPunct(doc, 'modern'), []);
    assert.deepEqual(checkPunct(doc, 'judou').sort(), ['，', '；'].sort());
    assert.equal(checkPunct(doc, 'none').length, 4);
    assert.deepEqual(checkPunct(parseVolume('大道无形生育天地').doc, 'none'), []);
  });
});

describe('检索词元', () => {
  it('一个字一个词元，标点与缺字为分隔', () => {
    assert.equal(toTokens('清静，经□道'), '清 静 ǂ 经 ǂ 道');
  });
  it('组字式整体可检索', () => {
    assert.equal(toTokens('有⿰木咅字'), '有 ⿰ 木 咅 字');
    assert.equal(toMatchQuery(['⿰木咅']), '"⿰ 木 咅"');
  });
  it('多词为 AND，可限定只搜正文', () => {
    assert.equal(toMatchQuery(['玄', '众妙']), '"玄" AND "众 妙"');
    assert.equal(toMatchQuery(['清静'], 'body'), '{title body} : ("清 静")');
    assert.equal(toMatchQuery(['，。']), null);
  });
});

describe('圈字、框字', () => {
  it('解析为字级标记，可含组字式与缺字，可放在注里', () => {
    const b = block('其形爲[圈:神氣]，[注:如[框:註]][圈:[⿰口血][缺]]');
    assert.deepEqual(b, {
      k: 'p',
      c: [
        '其形爲',
        { k: '圈', c: ['神氣'] },
        '，',
        { k: '注', c: ['如', { k: '框', c: ['註'] }] },
        { k: '圈', c: [{ k: 'ids', v: '⿰口血' }, { k: '缺' }] },
      ],
    });
  });

  it('按字本身检索；序列化后可再解析；简繁转换作用于里面的文字', () => {
    const { doc, issues } = parseVolume('[圈:乾]坤[注:[框:陰陽]]');
    assert.deepEqual(issues, []);
    assert.deepEqual(toPlain(doc), { body: '乾坤', notes: '陰陽' });
    assert.deepEqual(parseVolume(stringify(doc)).doc, doc);
    assert.ok(JSON.stringify(mapText(doc, (s) => s.replace('陰陽', '阴阳'))).includes('阴阳'));
  });

  it('里面不能再放别的标记，也不能为空', () => {
    assert.ok(errorsOf('[圈:[注:不行]]').some((e) => e.includes('只能是文字')));
    assert.ok(errorsOf('[框:]').some((e) => e.includes('内容为空')));
  });
});

describe('字阵', () => {
  it('[阵:…] 独占一行，可含圈字与组字式；按行检索、可再解析', () => {
    const { doc, issues } = parseVolume('[题2:名號]\n[阵:焉學[圈:爐]枳]\n[阵:[⿰口血]河議]');
    assert.deepEqual(issues, []);
    assert.deepEqual(doc[1], { k: '阵', c: ['焉學', { k: '圈', c: ['爐'] }, '枳'] });
    assert.equal(toPlain(doc).body, '名號\n焉學爐枳\n⿰口血河議');
    assert.deepEqual(parseVolume(stringify(doc)).doc, doc);
    assert.ok(errorsOf('正文[阵:不能在行内]').some((e) => e.includes('独占一行')));
  });
});
