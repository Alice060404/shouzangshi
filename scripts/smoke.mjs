/**
 * 浏览器冒烟测试：npm run smoke
 *
 * 构建前端（输出到临时目录，不动 frontend/dist）与后端，用演示经文（seed-data）新建一个临时数据库，
 * 以生产参数（64 MB 堆）启动服务，再用本机 Chrome / Edge 的无头模式（DevTools 协议，不加依赖）逐页检查：
 *   1. 页面能打开，没有脚本错误、控制台报错
 *   2. 手机宽度（375 px）下没有伸出屏幕的内容；阅读页的书签菜单不出屏
 *   3. 浅色、深色主题下文字与背景对比度达标（WCAG：小字 4.5、大字 3）
 *   4. 离线阅读：Service Worker 接管页面；停掉服务器后，读过的卷仍能打开、取过的字图仍能取到，没读过的卷给出说明
 * 全部通过时退出码为 0，否则为 1。
 *
 * 环境变量：CHROME_PATH 指定浏览器；SMOKE_KEEP=1 保留临时目录；SMOKE_SKIP_BUILD=1 跳过构建（用上次的临时目录）。
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECKS } from './smoke-checks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = path.join(os.tmpdir(), 'dao-smoke');
const DIST = path.join(WORK, 'dist');
const PORT = 3999;
const BASE = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const pass = (name) => (results.push({ ok: true, name }), console.log(`  ✓ ${name}`));
const fail = (name, detail) => (results.push({ ok: false, name, detail }), console.log(`  ✗ ${name}\n      ${detail}`));

/* ---------- 构建 ---------- */
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} 失败（退出码 ${r.status}）`);
}
if (process.env.SMOKE_SKIP_BUILD !== '1') {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });
  console.log('构建前端（临时目录）与后端…');
  run('npm', ['run', 'build', '-w', 'frontend', '--', '--outDir', DIST, '--emptyOutDir'], {
    env: { ...process.env, VITE_ASSET_BASE_URL: '/mock-assets' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  run('npm', ['run', 'build', '-w', 'backend'], { stdio: ['ignore', 'ignore', 'inherit'] });
}
// 字图：mock-assets/glyphs/ 不进 git，新克隆时可能没有；从仓库的 glyphs/ 放一份进临时构建目录
{
  const src = path.join(ROOT, 'glyphs');
  const dest = path.join(DIST, 'mock-assets', 'glyphs');
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(src)) if (/^(g\d{6}\.svg|index\.json)$/.test(f)) fs.copyFileSync(path.join(src, f), path.join(dest, f));
}
const DB = path.join(WORK, 'smoke.db');
for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) fs.rmSync(f, { force: true });

/* ---------- 服务 ---------- */
let server;
async function startServer() {
  server = spawn(process.execPath, ['--max-old-space-size=64', '--max-semi-space-size=2', 'dist/index.js'], {
    cwd: path.join(ROOT, 'backend'),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(PORT),
      HOST: '127.0.0.1',
      DB_PATH: DB,
      STATIC_DIR: DIST,
      SEARCH_RATE_PER_IP: '100000',
      SEARCH_RATE_GLOBAL: '100000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 600 && !log.includes(`localhost:${PORT}`); i++) {
    if (server.exitCode !== null) throw new Error(`服务启动失败：\n${log}`);
    await sleep(100);
  }
  if (!log.includes(`localhost:${PORT}`)) throw new Error(`服务 60 秒内未就绪：\n${log}`);
}
const stopServer = async () => {
  if (server && server.exitCode === null) {
    server.kill();
    for (let i = 0; i < 50 && server.exitCode === null; i++) await sleep(100);
  }
};

/* ---------- 浏览器 ---------- */
function findChrome() {
  const env = process.env.CHROME_PATH;
  if (env && fs.existsSync(env)) return env;
  const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = [
    ...pf.map((p) => path.join(p, 'Google/Chrome/Application/chrome.exe')),
    ...pf.map((p) => path.join(p, 'Microsoft/Edge/Application/msedge.exe')),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((c) => fs.existsSync(c));
}

let chrome;
async function startChrome() {
  const exe = findChrome();
  if (!exe) throw new Error('找不到 Chrome 或 Edge；可用 CHROME_PATH 指定');
  const profile = path.join(WORK, 'chrome-profile');
  fs.rmSync(profile, { recursive: true, force: true });
  chrome = spawn(
    exe,
    ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'],
    { stdio: 'ignore' }
  );
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
  const page = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  return connect(page.webSocketDebuggerUrl);
}

/** 极简 DevTools 协议客户端 */
async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((r, j) => {
    ws.addEventListener('open', r, { once: true });
    ws.addEventListener('error', j, { once: true });
  });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id) {
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    } else for (const l of listeners) l(msg);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const go = async (p) => {
    await send('Page.navigate', { url: BASE + p });
    for (let i = 0; i < 100; i++) {
      await sleep(100);
      if ((await evaluate('document.readyState').catch(() => '')) === 'complete') break;
    }
    // 等内容渲染、淡入动画结束（animate-fade-in 约 0.4 秒）
    await evaluate(`new Promise(r => { let n = 0; const t = setInterval(() => {
      if (!document.querySelector('.animate-spin') || ++n > 50) { clearInterval(t); setTimeout(r, 600); } }, 100); })`);
  };
  return { send, evaluate, go, on: (l) => listeners.push(l), close: () => ws.close() };
}

/* ---------- 主流程 ---------- */
let code = 1;
try {
  console.log('启动服务（演示经文、临时数据库）…');
  await startServer();
  console.log('启动无头浏览器…');
  const page = await startChrome();
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Log.enable');
  await CHECKS({ page, pass, fail, stopServer, sleep });
  page.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length} 项通过，${bad.length} 项未通过`);
  code = bad.length ? 1 : 0;
} catch (e) {
  console.error(`\n冒烟测试中断：${e.message}`);
} finally {
  await stopServer();
  chrome?.kill();
  await sleep(300);
  if (process.env.SMOKE_KEEP !== '1' && process.env.SMOKE_SKIP_BUILD !== '1')
    fs.rmSync(path.join(WORK, 'chrome-profile'), { recursive: true, force: true });
}
process.exit(code);
