/**
 * 免登录勘误接口测试：独立临时 dao.db + errata.db，mock Turnstile 与 Telegram 推送。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dao-errata-'));
process.env.DB_PATH = path.join(tmp, 'dao.db');
process.env.ERRATA_DB_PATH = path.join(tmp, 'errata.db');
process.env.DAO_SEED = '0';
process.env.DAO_LOG = '0';
process.env.SITE_URL = 'https://dao.litcheng.com';

const { openDatabase } = await import('../src/database.js');
const { importData } = await import('../src/importer.js');
{
  const initDb = openDatabase();
  await importData(initDb, path.resolve(__dirname, '../../docs/data-example'));
  await importData(initDb, path.resolve(__dirname, '../seed-data'));
  initDb.close();
}

const { db: daoDb } = await import('../src/db.js');
const { ErrataStore, openErrataDb } = await import('../src/errata-db.js');
const { createErrataRouter, retryUnsentErrata, settleErrataPushes } = await import('../src/routes/errata.js');
const { formatErratumHtml, sendErratumToTelegram } = await import('../src/telegram.js');
const { verifyTurnstile } = await import('../src/turnstile.js');

const store = new ErrataStore(openErrataDb(path.join(tmp, 'errata.db')));

after(() => {
  store.close();
  daoDb.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function makeApp(opts: Parameters<typeof createErrataRouter>[0] = {}) {
  const a = new Hono();
  a.route(
    '/api/errata',
    createErrataRouter({
      daoDb,
      getStore: () => store,
      verifyTurnstileFn: async () => ({ ok: true }),
      sendTelegramFn: async () => ({ status: 'sent', messageId: 9001 }),
      ratePerIp: 20,
      rateGlobal: 100,
      ...opts,
    })
  );
  return a;
}

const post = async (a: Hono, body: unknown) => {
  const res = await a.request('/api/errata', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'errata-test' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any, headers: res.headers };
};

describe('POST /api/errata', () => {
  it('单卷勘误：落盘 errata.db、补全经名卷名并推送 Telegram', async () => {
    let pushed: any = null;
    const a = makeApp({
      sendTelegramFn: async (payload) => {
        pushed = payload;
        return { status: 'sent', messageId: 12345 };
      },
    });

    const r = await post(a, {
      scope: 'volume',
      textId: 'dz0001',
      juan: 1,
      script: 'trad',
      category: 'typo',
      quote: '道可道',
      context: '开篇【道可道】非常道',
      suggestion: '此处底本作「道可道」，仅作测试勘误。',
      contact: '清微读者',
      turnstileToken: 'tok-1',
    });

    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(typeof r.body.id, 'number');
    assert.ok(pushed);
    assert.equal(pushed.textId, 'DZ0001');
    assert.equal(pushed.juanNo, 1);
    assert.equal(pushed.pageUrl, 'https://dao.litcheng.com/daozang/dz0001/1?t=1');

    await settleErrataPushes();
    const row = store.db.prepare('SELECT * FROM errata WHERE id = ?').get(r.body.id) as any;
    assert.equal(row.scope, 'volume');
    assert.equal(row.text_id, 'DZ0001');
    assert.equal(row.script, 'trad');
    assert.equal(row.tg_status, 'sent');
    assert.equal(row.tg_message_id, 12345);
    assert.equal(row.contact, '清微读者');
  });

  it('整部勘误：不要求 juan，链接指向 /info', async () => {
    let pushed: any = null;
    const a = makeApp({
      sendTelegramFn: async (payload) => {
        pushed = payload;
        return { status: 'sent', messageId: 12346 };
      },
    });

    const r = await post(a, {
      scope: 'text',
      textId: 'DZ0001',
      category: 'structure',
      suggestion: '经目作者朝代疑应补注说明。',
      turnstileToken: 'tok-2',
    });

    assert.equal(r.status, 200);
    assert.equal(pushed.juanNo, null);
    assert.equal(pushed.pageUrl, 'https://dao.litcheng.com/daozang/dz0001/info');
  });

  it('Telegram 推送失败时仍留底落盘并返回 ok', async () => {
    const a = makeApp({
      sendTelegramFn: async () => ({ status: 'failed', messageId: null, error: 'timeout' }),
    });

    const r = await post(a, {
      scope: 'volume',
      textId: 'dz0001',
      juan: 1,
      category: 'glyph',
      suggestion: '某字图显示缺失，建议核查补绘。',
      turnstileToken: 'tok-3',
    });

    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    await settleErrataPushes();
    const row = store.db.prepare('SELECT tg_status, tg_error, tg_attempts FROM errata WHERE id = ?').get(r.body.id) as any;
    assert.equal(row.tg_status, 'failed');
    assert.equal(row.tg_error, 'timeout');
    assert.equal(row.tg_attempts, 1);
  });

  it('先回复读者，不等 Telegram 推送完成', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const a = makeApp({
      sendTelegramFn: async () => {
        await gate;
        return { status: 'sent', messageId: 777 };
      },
    });
    const r = await post(a, {
      scope: 'text',
      textId: 'DZ0001',
      category: 'other',
      suggestion: '后台推送测试，读者无需等待。',
    });
    assert.equal(r.status, 200);
    const before = store.db.prepare('SELECT tg_status FROM errata WHERE id = ?').get(r.body.id) as any;
    assert.equal(before.tg_status, 'pending');
    release();
    await settleErrataPushes();
    const afterRow = store.db.prepare('SELECT tg_status, tg_message_id FROM errata WHERE id = ?').get(r.body.id) as any;
    assert.equal(afterRow.tg_status, 'sent');
    assert.equal(afterRow.tg_message_id, 777);
  });

  it('补推：失败的勘误按次数上限重推，成功后不再重推', async () => {
    store.db.prepare(`UPDATE errata SET tg_status = 'sent'`).run();
    const { id } = store.insert({
      scope: 'text', textId: 'DZ0001', juanNo: null, textTitle: '测试经', juanTitle: '', script: 'simp',
      category: 'typo', quote: '', context: '', suggestion: '补推测试。', contact: '', pageUrl: 'https://x/', ipHash: 'h', userAgent: '',
    });
    store.updateTelegram(id, 'failed', null, 'timeout');
    const later = Date.now() + 5 * 60_000;

    let calls = 0;
    const fail = async () => (calls++, { status: 'failed' as const, messageId: null, error: 'again' });
    for (let i = 0; i < 6; i++) await retryUnsentErrata({ store, send: fail, now: later });
    assert.equal(calls, 4); // 首次 1 次 + 补推 4 次 = 5 次上限

    store.db.prepare('UPDATE errata SET tg_attempts = 1 WHERE id = ?').run(id);
    const ok = async () => ({ status: 'sent' as const, messageId: 1 });
    assert.equal(await retryUnsentErrata({ store, send: ok, now: later }), 1);
    assert.equal(await retryUnsentErrata({ store, send: ok, now: later }), 0);
    // 超过 24 小时的不再补推
    store.updateTelegram(id, 'failed', null, 'x');
    assert.equal(await retryUnsentErrata({ store, send: ok, now: later + 25 * 3600_000 }), 0);
  });

  it('蜜罐命中：静默返回 200，不落库不推送', async () => {
    let called = false;
    const beforeCount = (store.db.prepare('SELECT COUNT(*) AS n FROM errata').get() as { n: number }).n;
    const a = makeApp({
      sendTelegramFn: async () => {
        called = true;
        return { status: 'sent', messageId: 1 };
      },
    });

    const r = await post(a, {
      scope: 'text',
      textId: 'dz0001',
      category: 'other',
      suggestion: 'spam content',
      website: 'https://spam.example',
    });

    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(called, false);
    const afterCount = (store.db.prepare('SELECT COUNT(*) AS n FROM errata').get() as { n: number }).n;
    assert.equal(afterCount, beforeCount);
  });

  it('请求体过大时直接拒（413），不读完', async () => {
    const r = await post(makeApp(), { scope: 'text', textId: 'dz0001', category: 'other', suggestion: '道'.repeat(20000) });
    assert.equal(r.status, 413);
  });

  it('经目或卷号不存在时返回 400', async () => {
    const a = makeApp();
    const r1 = await post(a, {
      scope: 'text',
      textId: 'DZ9999',
      category: 'typo',
      suggestion: '不存在的经目',
    });
    assert.equal(r1.status, 400);

    const r2 = await post(a, {
      scope: 'volume',
      textId: 'DZ0001',
      juan: 99,
      category: 'typo',
      suggestion: '不存在的卷号',
    });
    assert.equal(r2.status, 400);
  });

  it('Turnstile 未通过返回 400', async () => {
    const a = makeApp({
      verifyTurnstileFn: async () => ({ ok: false, reason: 'invalid-input-response' }),
    });
    const r = await post(a, {
      scope: 'text',
      textId: 'DZ0001',
      category: 'typo',
      suggestion: '人机校验失败场景测试。',
    });
    assert.equal(r.status, 400);
  });

  it('生产环境未配置 IP 哈希盐时拒收', async () => {
    const prev = { env: process.env.NODE_ENV, salt: process.env.ERRATA_IP_SALT };
    process.env.NODE_ENV = 'production';
    delete process.env.ERRATA_IP_SALT;
    try {
      const r = await post(makeApp(), { scope: 'text', textId: 'DZ0001', category: 'other', suggestion: '缺盐测试。' });
      assert.equal(r.status, 503);
      process.env.ERRATA_IP_SALT = 'test-salt';
      const ok = await post(makeApp(), { scope: 'text', textId: 'DZ0001', category: 'other', suggestion: '有盐测试。' });
      assert.equal(ok.status, 200);
      await settleErrataPushes();
    } finally {
      process.env.NODE_ENV = prev.env;
      if (prev.salt === undefined) delete process.env.ERRATA_IP_SALT;
      else process.env.ERRATA_IP_SALT = prev.salt;
    }
  });

  it('短时重复提交拦截与限流生效', async () => {
    const a = makeApp({ ratePerIp: 2, rateGlobal: 10 });
    const payload = {
      scope: 'text',
      textId: 'DZ0001',
      category: 'punctuation',
      suggestion: '重复提交测试内容一二三四。',
    };
    const r1 = await post(a, payload);
    assert.equal(r1.status, 200);
    const r2 = await post(a, payload);
    assert.equal(r2.status, 429);
    // 第 3 次触发限流
    const r3 = await post(a, { ...payload, suggestion: '第三条不同内容触发限流。' });
    assert.equal(r3.status, 429);
    assert.ok(r3.headers.get('retry-after'));
  });
});

describe('Turnstile 与 Telegram 单元测试', () => {
  it('formatErratumHtml 正确转义 HTML 特殊字符', () => {
    const html = formatErratumHtml({
      id: 7,
      scope: 'volume',
      textId: 'DZ0001',
      juanNo: 1,
      textTitle: '测试经',
      juanTitle: '卷一',
      script: 'simp',
      category: 'typo',
      quote: '<script>alert(1)</script> & 測試',
      context: '前文【<script>alert(1)</script>】后文',
      suggestion: '建议改为 a < b & c > d',
      contact: '<b>用户</b>',
      pageUrl: 'https://dao.litcheng.com/daozang/dz0001/1',
      ipHash: 'abcdef1234567890',
      createdAt: '2026-12-10T01:02:03Z',
    });
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(html.includes('a &lt; b &amp; c &gt; d'));
    assert.ok(html.includes('&lt;b&gt;用户&lt;/b&gt;'));
  });

  it('verifyTurnstile 校验 action 与 hostname', async () => {
    const oldSecret = process.env.TURNSTILE_SECRET_KEY;
    const oldHosts = process.env.TURNSTILE_HOSTNAMES;
    process.env.TURNSTILE_SECRET_KEY = 'real-secret-key';
    process.env.TURNSTILE_HOSTNAMES = 'dao.litcheng.com';
    try {
      const okRes = await verifyTurnstile({
        token: 'valid-token',
        remoteIp: '1.2.3.4',
        fetchImpl: async () =>
          new Response(JSON.stringify({ success: true, action: 'errata', hostname: 'dao.litcheng.com' }), { status: 200 }),
      });
      assert.equal(okRes.ok, true);

      const badHost = await verifyTurnstile({
        token: 'valid-token',
        fetchImpl: async () =>
          new Response(JSON.stringify({ success: true, action: 'errata', hostname: 'evil.com' }), { status: 200 }),
      });
      assert.equal(badHost.ok, false);
      assert.equal(badHost.reason, 'hostname-mismatch');

      const badAction = await verifyTurnstile({
        token: 'valid-token',
        fetchImpl: async () =>
          new Response(JSON.stringify({ success: true, action: 'other', hostname: 'dao.litcheng.com' }), { status: 200 }),
      });
      assert.equal(badAction.ok, false);
      assert.equal(badAction.reason, 'action-mismatch');
    } finally {
      if (oldSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
      else process.env.TURNSTILE_SECRET_KEY = oldSecret;
      if (oldHosts === undefined) delete process.env.TURNSTILE_HOSTNAMES;
      else process.env.TURNSTILE_HOSTNAMES = oldHosts;
    }
  });

  it('sendErratumToTelegram 正确发送并返回 messageId', async () => {
    const oldTok = process.env.TG_BOT_TOKEN;
    const oldChat = process.env.TG_CHAT_ID;
    process.env.TG_BOT_TOKEN = '123:abc';
    process.env.TG_CHAT_ID = '-100123456';
    try {
      let calledUrl = '';
      const res = await sendErratumToTelegram(
        {
          id: 9,
          scope: 'text',
          textId: 'DZ0001',
          juanNo: null,
          textTitle: '测试经',
          juanTitle: '',
          script: 'simp',
          category: 'other',
          quote: '',
          context: '',
          suggestion: '测试推送',
          contact: '',
          pageUrl: 'https://dao.litcheng.com/daozang/dz0001/info',
          ipHash: '1234567890abcdef',
          createdAt: '2026-12-10T01:02:03Z',
        },
        async (url) => {
          calledUrl = String(url);
          return new Response(JSON.stringify({ ok: true, result: { message_id: 777 } }), { status: 200 });
        }
      );
      assert.equal(calledUrl, 'https://api.telegram.org/bot123:abc/sendMessage');
      assert.equal(res.status, 'sent');
      assert.equal(res.messageId, 777);
    } finally {
      if (oldTok === undefined) delete process.env.TG_BOT_TOKEN;
      else process.env.TG_BOT_TOKEN = oldTok;
      if (oldChat === undefined) delete process.env.TG_CHAT_ID;
      else process.env.TG_CHAT_ID = oldChat;
    }
  });
});
