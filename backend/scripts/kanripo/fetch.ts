/**
 * 下载漢籍リポジトリ道部（KR5）：目录仓库 KR-Catalog 与各经仓库（git 浅克隆，只取最新版本）。
 *
 *   npm run kanripo:fetch -- --dest <下载目录> [--sub a,c] [--only KR5a0001,KR5c0001] [--limit 20]
 *
 * 结果：<下载目录>/KR-Catalog/、<下载目录>/repos/KR5a0001/ …；已存在的仓库跳过，可反复运行补齐。
 * 全部 KR5 约 1700 个仓库、数百 MB，首次下载需要较长时间；失败的仓库记入 fetch-failures.txt。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseCatalog } from './lib.js';

const args = process.argv.slice(2);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const cwd = process.env.INIT_CWD ?? process.cwd();
const destArg = value('--dest');
if (!destArg) {
  console.error('用法：npm run kanripo:fetch -- --dest <下载目录> [--sub a,c] [--only KR5a0001] [--limit 20]');
  process.exit(2);
}
const dest = path.resolve(cwd, destArg);
const only = new Set((value('--only') ?? '').split(',').map((s) => s.trim()).filter(Boolean));
const subs = new Set((value('--sub') ?? 'abcdefghij').replace(/,/g, '').split(''));
const limit = Number(value('--limit')) || Infinity;
const CONCURRENCY = 4;

function git(argv: string[], cwdDir?: string): Promise<number> {
  return new Promise((resolve) => {
    const p = spawn('git', argv, { cwd: cwdDir, stdio: 'ignore' });
    p.on('exit', (code) => resolve(code ?? 1));
    p.on('error', () => resolve(1));
  });
}

async function cloneOrSkip(name: string, dir: string): Promise<boolean> {
  if (fs.existsSync(path.join(dir, '.git'))) return true;
  for (let attempt = 1; attempt <= 3; attempt++) {
    fs.rmSync(dir, { recursive: true, force: true });
    const code = await git([
      '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=60',
      'clone', '--quiet', '--depth', '1', `https://github.com/kanripo/${name}.git`, dir,
    ]);
    if (code === 0) return true;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return false;
}

fs.mkdirSync(path.join(dest, 'repos'), { recursive: true });
console.log('[kanripo] 下载目录仓库 KR-Catalog …');
if (!(await cloneOrSkip('KR-Catalog', path.join(dest, 'KR-Catalog')))) {
  console.error('[kanripo] KR-Catalog 下载失败，请检查网络后重试');
  process.exit(1);
}

const names: string[] = [];
for (const sub of 'abcdefghij') {
  if (!subs.has(sub)) continue;
  const f = path.join(dest, 'KR-Catalog', 'KR', `KR5${sub}.txt`);
  if (!fs.existsSync(f)) continue;
  for (const e of parseCatalog(fs.readFileSync(f, 'utf8'), sub)) if (!only.size || only.has(e.kr)) names.push(e.kr);
}
const todo = names.slice(0, limit);
console.log(`[kanripo] 共 ${todo.length} 部，开始下载（已存在的跳过）…`);

const failed: string[] = [];
let next = 0;
let finished = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < todo.length) {
      const name = todo[next++];
      const ok = await cloneOrSkip(name, path.join(dest, 'repos', name));
      if (!ok) failed.push(name);
      if (++finished % 25 === 0 || finished === todo.length) console.log(`[kanripo] ${finished}/${todo.length}`);
    }
  })
);
fs.writeFileSync(path.join(dest, 'fetch-failures.txt'), failed.join('\n') + (failed.length ? '\n' : ''));
console.log(`[kanripo] 完成：成功 ${todo.length - failed.length}，失败 ${failed.length}${failed.length ? '（见 fetch-failures.txt，可重新运行补齐）' : ''}`);
