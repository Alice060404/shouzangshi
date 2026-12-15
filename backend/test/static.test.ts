import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { Hono } from 'hono';
import { serveSpa } from '../src/static.js';

describe('静态文件（生产模式托管 frontend/dist）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dao-static-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>t</title>');
  fs.writeFileSync(path.join(dir, 'sw.js'), 'self.addEventListener("fetch", () => {});');
  fs.writeFileSync(path.join(dir, 'manifest.webmanifest'), '{}');
  fs.writeFileSync(path.join(dir, 'assets', 'index-abc.js'), 'export {};');
  fs.writeFileSync(path.join(dir, 'favicon.svg'), '<svg/>');
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const app = new Hono().use('*', serveSpa(dir));
  const get = (p: string) => app.request(p);

  it('带哈希的 /assets/* 强缓存一年', async () => {
    const r = await get('/assets/index-abc.js');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('cache-control') ?? '', /immutable/);
  });

  it('Service Worker 脚本与 manifest 不缓存（浏览器每次确认，才能及时换新版本）', async () => {
    const sw = await get('/sw.js');
    assert.equal(sw.headers.get('cache-control'), 'no-cache');
    assert.match(sw.headers.get('content-type') ?? '', /javascript/);
    const m = await get('/manifest.webmanifest');
    assert.equal(m.headers.get('cache-control'), 'no-cache');
    assert.match(m.headers.get('content-type') ?? '', /manifest\+json/);
  });

  it('其他静态文件缓存 1 小时；前端路由回退 index.html 且不缓存', async () => {
    assert.equal((await get('/favicon.svg')).headers.get('cache-control'), 'public, max-age=3600');
    const page = await get('/daozang/dz0001/info');
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    assert.equal((await get('/missing.js')).status, 404);
  });

  it('带 ETag；内容没变时 If-None-Match 回 304，文件改了换 ETag', async () => {
    for (const p of ['/sw.js', '/daozang/dz0001/info']) {
      const r = await get(p);
      const etag = r.headers.get('etag')!;
      assert.match(etag, /^W\/"/, p);
      const again = await app.request(p, { headers: { 'If-None-Match': etag } });
      assert.equal(again.status, 304, p);
      assert.equal(await again.text(), '');
    }
    const before = (await get('/sw.js')).headers.get('etag');
    fs.writeFileSync(path.join(dir, 'sw.js'), '// 新版本，长度也不同');
    const after = await get('/sw.js');
    assert.notEqual(after.headers.get('etag'), before);
    assert.equal(await after.text(), '// 新版本，长度也不同');
  });

  it('坏的百分号编码回 404 页，不报 500', async () => {
    const r = await get('/%E0%A4');
    assert.notEqual(r.status, 500);
    const site = new Hono().use('*', serveSpa(dir, () => ({ status: 404, title: '页面不存在', description: '', body: '' })));
    assert.equal((await site.request('/daozang/%E0%A4')).status, 404);
  });

  it('按网址写出的页面留在内存：同一网址只算一次', async () => {
    let n = 0;
    const site = new Hono().use('*', serveSpa(dir, () => (n++, { status: 200, title: 't', description: '', body: '<p>x</p>' })));
    await site.request('/daoli');
    await site.request('/daoli');
    assert.equal(n, 1);
    await site.request('/daoli?x=1');
    assert.equal(n, 2);
  });
});
