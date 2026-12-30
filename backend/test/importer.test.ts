import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/database.js';
import { defaultVolumeTitle, fixQianInDoc, importData } from '../src/importer.js';
import { mapText, parseVolume, stringify } from '../src/markup.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLES = path.resolve(__dirname, '../../docs/data-example');
const SEED = path.resolve(__dirname, '../seed-data');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dao-import-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

let n = 0;
/** 新建一个空数据库 */
function freshDb() {
  return openDatabase(path.join(tmp, `t${++n}.db`));
}

/** 在临时目录里写一部经 */
function writeText(root: string, id: string, meta: Record<string, unknown>, volumes: string[]) {
  const dir = path.join(root, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'text.json'),
    JSON.stringify({
      id,
      title: '测试经',
      collection: '其他',
      bu: null,
      lei: null,
      script: 'simp',
      punctuation: 'modern',
      source: { base_edition: '测试', digital: '测试', license: 'self-entered' },
      ...meta,
    })
  );
  volumes.forEach((v, i) => fs.writeFileSync(path.join(dir, `${String(i + 1).padStart(3, '0')}.txt`), v));
  return dir;
}
const newRoot = () => fs.mkdtempSync(path.join(tmp, 'data-'));

describe('卷名', () => {
  it('默认卷名为中文数字', () => {
    assert.deepEqual([1, 10, 12, 20, 61, 100, 105, 112, 268].map(defaultVolumeTitle), [
      '卷一', '卷十', '卷十二', '卷二十', '卷六十一', '卷一百', '卷一百零五', '卷一百一十二', '卷二百六十八',
    ]);
  });
});

describe('导入规范示例与演示经文', () => {
  const db = freshDb();
  after(() => db.close());

  it('试运行不写库', async () => {
    const r = await importData(db, EXAMPLES, { dryRun: true });
    assert.equal(r.texts.length, 3);
    assert.ok(r.texts.every((t) => t.status === 'added'));
    assert.equal((db.prepare('SELECT COUNT(*) n FROM texts').get() as { n: number }).n, 0);
  });

  it('三部示例全部导入、无错误', async () => {
    const r = await importData(db, EXAMPLES);
    assert.deepEqual(
      r.texts.map((t) => [t.id, t.status, t.issues.filter((i) => i.level === 'error').length]),
      [
        ['OT0001', 'added', 0],
        ['OT0002', 'added', 0],
        ['OT0003', 'added', 0],
      ]
    );
    assert.equal((db.prepare('SELECT COUNT(*) n FROM volumes').get() as { n: number }).n, 4);
    assert.equal((db.prepare('SELECT COUNT(*) n FROM volumes_idx_docsize').get() as { n: number }).n, 4);
  });

  it('再次导入：全部未变', async () => {
    const r = await importData(db, EXAMPLES);
    assert.ok(r.texts.every((t) => t.status === 'unchanged' && t.volumes.unchanged === t.volumes.total));
  });

  it('繁体为权威文本：繁体原样保存，简体由系统转出并用于检索', () => {
    const v = db.prepare("SELECT doc_s, doc_t, body FROM volumes WHERE text_id = 'OT0002'").get() as Record<string, string>;
    assert.ok(v.doc_t.includes('大道無形'));
    assert.ok(v.doc_s.includes('大道无形'));
    assert.ok(v.body.startsWith('老君曰。大道无形'));
    const t = db.prepare("SELECT title_s, title_t FROM texts WHERE id = 'OT0002'").get() as Record<string, string>;
    assert.deepEqual(t, { title_s: '示例繁体句读经', title_t: '示例繁體句讀經' });
  });

  it('卷名中的「卷」不被转成「捲」', () => {
    const v = db.prepare("SELECT title_t FROM volumes WHERE text_id = 'OT0001' AND juan_no = 1").get() as { title_t: string };
    assert.equal(v.title_t, '卷上');
  });

  it('繁体转简体保留卦名与专名中的「乾」，不误伤「唇乾」「煎而乾之」「乾[页]地黄」', () => {
    const src = parseVolume(
      '[页:168-中b]乾\u3000金柱鐵關\n乾 汎汎栢舟\n[页:117-中b]乾\n乾之師泰之乾\n三三為乾 乾溪 乾侯 乾位 乾龍 乾行\n唇乾 乾薑 煎而乾之 乾[页:74-15b]地黄'
    ).doc;
    const conv = mapText(src, (s) =>
      s
        .replaceAll('乾', '干')
        .replaceAll('鐵', '铁')
        .replaceAll('關', '关')
        .replaceAll('師', '师')
        .replaceAll('為', '为')
        .replaceAll('龍', '龙')
        .replaceAll('薑', '姜')
    );
    const out = stringify(fixQianInDoc(src, conv));
    assert.match(out, /\[页:168-中b\]乾\u3000金柱铁关/);
    assert.match(out, /\n乾 汎汎栢舟\n/);
    assert.match(out, /\[页:117-中b\]乾\n/);
    assert.match(out, /乾之师泰之乾/);
    assert.match(out, /三三为乾 乾溪 乾侯 乾位 乾龙 乾行/);
    assert.match(out, /唇干 干姜 煎而干之 干\[页:74-15b\]地黄/);
  });

  it('卷名中的「（乾）」在繁体转简体时保留「乾」', async () => {
    const tmp = newRoot();
    const d = path.join(tmp, 'OT0199');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(
      path.join(d, 'text.json'),
      JSON.stringify({
        id: 'OT0199',
        title: '測試經',
        collection: '其他',
        script: 'trad',
        punctuation: 'none',
        volumes: [{ juan_no: 1, title: '第一冊（乾）：序論' }],
        source: { base_edition: '抄本', digital: '测试', license: 'CC-BY-SA-4.0' },
      })
    );
    fs.writeFileSync(path.join(d, '001.txt'), '乾坤清寧');
    await importData(db, tmp, { only: new Set(['OT0199']) });
    const v = db.prepare("SELECT title_s, title_t FROM volumes WHERE text_id = 'OT0199' AND juan_no = 1").get() as {
      title_s: string;
      title_t: string;
    };
    assert.equal(v.title_s, '第一册（乾）：序论');
    assert.equal(v.title_t, '第一冊（乾）：序論');
  });

  it('演示经文可导入', async () => {
    const r = await importData(db, SEED);
    assert.deepEqual(r.texts.map((t) => `${t.id}:${t.status}`), ['DZ0001:added', 'DZ0620:added', 'DZ0664:added']);
    assert.ok(r.texts.every((t) => t.issues.length === 0));
  });
});

describe('按编号更新、删除卷、prune', () => {
  const db = freshDb();
  const root = newRoot();
  after(() => db.close());
  const body = () => db.prepare("SELECT juan_no, body FROM volumes WHERE text_id = 'OT0100' ORDER BY juan_no").all();

  it('首次导入三卷', async () => {
    writeText(root, 'OT0100', {}, ['卷一正文。\n', '卷二正文。\n', '卷三正文。\n']);
    writeText(root, 'OT0101', { title: '另一部' }, ['另一部正文。\n']);
    const r = await importData(db, root);
    assert.deepEqual(r.texts.map((t) => t.status), ['added', 'added']);
    assert.equal(body().length, 3);
  });

  it('只改一卷：一卷更新，其余未变，检索随之更新', async () => {
    fs.writeFileSync(path.join(root, 'OT0100', '002.txt'), '卷二改过的正文，含新词玄牝。\n');
    const r = await importData(db, root);
    const t = r.texts.find((x) => x.id === 'OT0100')!;
    assert.equal(t.status, 'updated');
    assert.deepEqual(t.volumes, { added: 0, updated: 1, unchanged: 2, removed: 0, total: 3 });
    const hit = db.prepare(`SELECT rowid FROM volumes_idx WHERE volumes_idx MATCH '"玄 牝"'`).all();
    assert.equal(hit.length, 1);
  });

  it('删掉末卷文件：库中对应的卷与索引一并删除', async () => {
    fs.rmSync(path.join(root, 'OT0100', '003.txt'));
    const r = await importData(db, root);
    assert.equal(r.texts.find((x) => x.id === 'OT0100')!.volumes.removed, 1);
    assert.equal(body().length, 2);
    assert.equal((db.prepare('SELECT COUNT(*) n FROM volumes_idx_docsize').get() as { n: number }).n, 3);
  });

  it('改经名：索引中的标题随之更新', async () => {
    writeText(root, 'OT0101', { title: '改名之经' }, ['另一部正文。\n']);
    const r = await importData(db, root);
    assert.equal(r.texts.find((x) => x.id === 'OT0101')!.status, 'updated');
    assert.equal(db.prepare(`SELECT rowid FROM volumes_idx WHERE volumes_idx MATCH '"改 名 之 经"'`).all().length, 1);
  });

  it('目录中删掉一部经：默认保留，--prune 才删除', async () => {
    fs.rmSync(path.join(root, 'OT0101'), { recursive: true });
    await importData(db, root);
    assert.equal((db.prepare("SELECT COUNT(*) n FROM texts WHERE id = 'OT0101'").get() as { n: number }).n, 1);
    const r = await importData(db, root, { prune: true });
    assert.deepEqual(r.pruned, ['OT0101']);
    assert.equal((db.prepare("SELECT COUNT(*) n FROM texts WHERE id = 'OT0101'").get() as { n: number }).n, 0);
    assert.equal((db.prepare('SELECT COUNT(*) n FROM volumes').get() as { n: number }).n, 2);
    assert.equal((db.prepare('SELECT COUNT(*) n FROM volumes_idx_docsize').get() as { n: number }).n, 2);
  });

  it('--only 只处理指定的经', async () => {
    writeText(root, 'OT0102', {}, ['新经。\n']);
    const r = await importData(db, root, { only: new Set(['OT0102']) });
    assert.deepEqual(r.texts.map((t) => t.id), ['OT0102']);
  });
});

describe('错误：整部经跳过，不写库', () => {
  const db = freshDb();
  after(() => db.close());

  const cases: { name: string; id: string; meta?: Record<string, unknown>; vols?: string[]; setup?: (dir: string) => void; want: string }[] = [
    { name: 'id 与目录名不一致', id: 'OT0200', meta: { id: 'OT0299' }, want: '须与目录名' },
    { name: 'DZ 编号与 dz_no 不一致', id: 'DZ0010', meta: { collection: '正统道藏', bu: '太玄部', dz_no: 11 }, want: '不一致' },
    { name: '缺版权说明', id: 'OT0201', meta: { source: { base_edition: 'a', digital: 'b' } }, want: 'license' },
    { name: '部类不在词表', id: 'OT0202', meta: { collection: '正统道藏', bu: '洞天部' }, want: '/bu' },
    { name: '卷文件不连续', id: 'OT0203', setup: (d) => fs.renameSync(path.join(d, '002.txt'), path.join(d, '003.txt')), vols: ['一', '二'], want: '连续编号' },
    { name: '没有卷文件', id: 'OT0204', vols: [], want: '没有卷文件' },
    { name: '私用区字符', id: 'OT0205', vols: ['道可道\n'], want: '私用区' },
    { name: '标记未闭合', id: 'OT0206', vols: ['道[注:未闭合\n'], want: '未闭合' },
    { name: '无标点声明却有标点', id: 'OT0207', meta: { punctuation: 'none' }, vols: ['道可道，非常道\n'], want: '无标点' },
    { name: '句读声明却有新式标点', id: 'OT0208', meta: { punctuation: 'judou' }, vols: ['道可道、非常道；\n'], want: '句读' },
    {
      name: '不是 UTF-8',
      id: 'OT0209',
      vols: ['占位\n'],
      setup: (d) => fs.writeFileSync(path.join(d, '001.txt'), Buffer.from([0xb5, 0xc0, 0xbf, 0xc9])), // GBK「道可」
      want: 'UTF-8',
    },
    { name: 'text.json 不是合法 JSON', id: 'OT0210', setup: (d) => fs.writeFileSync(path.join(d, 'text.json'), '{ 坏了'), want: '合法 JSON' },
  ];

  let report: Awaited<ReturnType<typeof importData>>;
  before(async () => {
    const root = newRoot();
    for (const c of cases) {
      const dir = writeText(root, c.id, c.meta ?? {}, c.vols ?? ['道可道。\n']);
      c.setup?.(dir);
    }
    report = await importData(db, root);
  });

  for (const c of cases)
    it(c.name, () => {
      const t = report.texts.find((x) => x.id === c.id || x.dir === c.id)!;
      assert.ok(t, `报告中没有 ${c.id}`);
      assert.equal(t.status, 'skipped');
      const errs = t.issues.filter((i) => i.level === 'error').map((i) => i.msg);
      assert.ok(
        errs.some((e) => e.includes(c.want)),
        `期望包含「${c.want}」，实际：${errs.join('；')}`
      );
    });

  it('库中没有写入任何经', () => {
    assert.equal((db.prepare('SELECT COUNT(*) n FROM texts').get() as { n: number }).n, 0);
  });
});

describe('卷首（000.txt）与新的编号形式', () => {
  it('000.txt 为卷首（卷序 0），正文卷仍须从 001 起', async () => {
    const db = freshDb();
    const root = newRoot();
    const dir = writeText(root, 'OT0400', {}, ['卷一。\n', '卷二。\n']);
    fs.writeFileSync(path.join(dir, '000.txt'), '序文。\n');
    const r = await importData(db, root);
    assert.equal(r.texts[0].status, 'added');
    const vols = db.prepare("SELECT juan_no, title_s FROM volumes WHERE text_id = 'OT0400' ORDER BY juan_no").all();
    assert.deepEqual(vols, [
      { juan_no: 0, title_s: '卷首' },
      { juan_no: 1, title_s: '卷一' },
      { juan_no: 2, title_s: '卷二' },
    ]);
    // 只有 000.txt、没有 001.txt：报错
    const root2 = newRoot();
    const d2 = writeText(root2, 'OT0401', {}, []);
    fs.writeFileSync(path.join(d2, '000.txt'), '只有卷首。\n');
    const r2 = await importData(db, root2);
    assert.equal(r2.texts[0].status, 'skipped');
    db.close();
  });

  it('删掉 000.txt 后，库中的卷首随之删除', async () => {
    const db = freshDb();
    const root = newRoot();
    const dir = writeText(root, 'OT0402', {}, ['卷一。\n']);
    fs.writeFileSync(path.join(dir, '000.txt'), '序文。\n');
    await importData(db, root);
    fs.rmSync(path.join(dir, '000.txt'));
    const r = await importData(db, root);
    assert.equal(r.texts[0].volumes.removed, 1);
    assert.deepEqual(db.prepare("SELECT juan_no FROM volumes WHERE text_id = 'OT0402'").all(), [{ juan_no: 1 }]);
    db.close();
  });

  it('DZ 分册（DZ0263A、DZ0263B）共用同一 dz_no；KR 编号可用于无 DZ 编号的文献', async () => {
    const db = freshDb();
    const root = newRoot();
    const tj = { collection: '正统道藏', bu: '洞真部', lei: '方法类', dz_no: 263 };
    writeText(root, 'DZ0263A', { ...tj, title: '分册甲' }, ['甲。\n']);
    writeText(root, 'DZ0263B', { ...tj, title: '分册乙' }, ['乙。\n']);
    writeText(root, 'KR5I0010', { title: '清代文献' }, ['丙。\n']);
    const r = await importData(db, root);
    assert.deepEqual(r.texts.map((t) => `${t.id}:${t.status}`), ['DZ0263A:added', 'DZ0263B:added', 'KR5I0010:added']);
    assert.equal((db.prepare('SELECT COUNT(*) n FROM texts WHERE dz_no = 263').get() as { n: number }).n, 2);
    db.close();
  });

  it('编号格式与 dz_no 一致性', async () => {
    const db = freshDb();
    const root = newRoot();
    writeText(root, 'DZ0263C', { collection: '正统道藏', bu: '太玄部', dz_no: 264 }, ['甲。\n']);
    writeText(root, 'KR5i0011', {}, ['乙。\n']); // 小写不合规范（编号一律大写）
    const r = await importData(db, root);
    assert.equal(r.texts.find((t) => t.id === 'DZ0263C')!.status, 'skipped');
    assert.equal(r.texts.find((t) => t.dir === 'KR5i0011')!.status, 'skipped');
    db.close();
  });
});

describe('其他规则', () => {
  it('同一 DZ 编号即同一部经：在另一个目录里再导入视为更新', async () => {
    const db = freshDb();
    const root = newRoot();
    writeText(root, 'DZ0005', { collection: '正统道藏', bu: '太玄部', dz_no: 5 }, ['甲。\n']);
    await importData(db, root);
    const root2 = newRoot();
    writeText(root2, 'DZ0005', { collection: '正统道藏', bu: '太玄部', dz_no: 5, title: '同号' }, ['乙。\n']);
    const r = await importData(db, root2);
    assert.equal(r.texts[0].status, 'updated');
    assert.equal((db.prepare('SELECT title_s FROM texts').get() as { title_s: string }).title_s, '同号');
    db.close();
  });

  it('自动修正标点并记为警告，存储规范化后的文本', async () => {
    const db = freshDb();
    const root = newRoot();
    writeText(root, 'OT0300', {}, ['他说“道”, 又曰:可。\n']);
    const r = await importData(db, root);
    const warns = r.texts[0].issues.filter((i) => i.level === 'warn').map((i) => i.msg);
    assert.ok(warns.some((w) => w.includes('直角引号')));
    assert.ok(warns.some((w) => w.includes('半角标点')));
    const v = db.prepare('SELECT raw FROM volumes').get() as { raw: string };
    assert.equal(v.raw, '他说「道」， 又曰：可。\n');
    db.close();
  });

  it('引用的图片与字图找不到时给警告', async () => {
    const db = freshDb();
    const root = newRoot();
    writeText(root, 'OT0301', {}, ['[图:figures/OT0301/001-01.webp]\n字[字:g000009]\n']);
    const r = await importData(db, root);
    const warns = r.texts[0].issues.filter((i) => i.level === 'warn').map((i) => i.msg);
    assert.equal(r.texts[0].status, 'added');
    assert.ok(warns.some((w) => w.includes('图片')));
    assert.ok(warns.some((w) => w.includes('字图')));
    db.close();
  });

  it('非目录格式的错误信息', async () => {
    const db = freshDb();
    const root = newRoot();
    fs.mkdirSync(path.join(root, 'notes'));
    const r = await importData(db, root);
    assert.ok(r.notes.some((x) => x.includes('notes')));
    assert.equal(r.texts.length, 0);
    db.close();
  });

  it('「时代（填）」优先于 text.json 的 dynasty，未填的照旧', async () => {
    const db = freshDb();
    const root = newRoot();
    writeText(root, 'OT0101', { dynasty: '不详' }, ['正文。']);
    writeText(root, 'OT0102', { dynasty: '不详' }, ['正文。']);
    await importData(db, root, { dynastyFill: new Map([['OT0101', { era: '隋唐五代' }], ['OT0102', { note: '成书时代说法不一。' }]]) });
    const rows = db.prepare('SELECT id, dynasty, dynasty_note FROM texts ORDER BY id').all();
    assert.deepEqual(rows, [
      { id: 'OT0101', dynasty: '隋唐五代', dynasty_note: '' },
      { id: 'OT0102', dynasty: '不详', dynasty_note: '成书时代说法不一。' },
    ]);
    db.close();
  });
});
