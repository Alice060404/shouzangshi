/**
 * IndexNow 发布前比对用的几个小函数：解析 sitemap、取页面正文、比较前的整理（Cloudflare 邮件地址混淆）。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalize, parseSitemap, rootBody } from '../scripts/indexnow.js';

describe('IndexNow 比对', () => {
  it('解析 sitemap：网址与 lastmod，没有 lastmod 的记空串', () => {
    const m = parseSitemap(
      '<urlset><url><loc>https://x/daozang/dz0001/1</loc><lastmod>2026-12-01</lastmod></url>\n<url><loc>https://x/huizi/a?b=1&amp;c=2</loc><image:image><image:loc>https://x/huizi/a.svg</image:loc></image:image></url></urlset>'
    );
    assert.equal(m.get('https://x/daozang/dz0001/1'), '2026-12-01');
    assert.equal(m.get('https://x/huizi/a?b=1&c=2'), '');
    assert.equal(m.size, 2);
  });

  it('取 #root 里的正文：到 </body> 前最后一个 </div>，后面插的脚本不算', () => {
    const html = '<html><body><div id="root"><div><p>正文</p></div></div><script src="/cdn-cgi/x.js"></script></body></html>';
    assert.equal(rootBody(html), '<div><p>正文</p></div>');
    assert.equal(rootBody('<html><body>无</body></html>'), null);
  });

  it('比较前把邮箱链接、邮箱与 Cloudflare 混淆后的链接都换成同一个占位', () => {
    const mine = '<p>来信：<a href="mailto:dao@litcheng.com">dao@litcheng.com</a>；改为 dao@litcheng.com</p>';
    const theirs =
      '<p>来信：<a href="/cdn-cgi/l/email-protection#abc"><span class="__cf_email__" data-cfemail="abc">[email&#160;protected]</span></a>；改为 <a href="/cdn-cgi/l/email-protection" class="__cf_email__" data-cfemail="abc">[email&#160;protected]</a></p>';
    assert.equal(normalize(mine), normalize(theirs));
    assert.notEqual(normalize('<p>甲</p>'), normalize('<p>乙</p>'));
  });
});
