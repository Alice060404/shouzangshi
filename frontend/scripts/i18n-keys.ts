/**
 * 收集界面文字的键：frontend/src 里 t('…')、tr('…')、tn('…')、tp('…')、msg('…') 的第一个参数（简体原文）。
 * npm run i18n（backend/scripts/i18n.ts）与前端测试共用。
 */
import fs from 'node:fs';
import path from 'node:path';

const CALL = /\b(?:t|tr|tn|tp|msg)\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/g;

function unescape(s: string) {
  return s.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|.)/g, (_, c: string) => {
    if (c === 'n') return '\n';
    if (c === 't') return '\t';
    if (c[0] === 'u') return String.fromCodePoint(parseInt(c.replace(/[u{}]/g, ''), 16));
    return c;
  });
}

function walk(dir: string, out: string[]) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
}

/** 返回 键 → 出现的文件（相对 src） */
export function collectKeys(srcDir: string): Map<string, string[]> {
  const files: string[] = [];
  walk(srcDir, files);
  const keys = new Map<string, string[]>();
  for (const f of files.sort()) {
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(CALL)) {
      const key = unescape(m[2]);
      if (!/[　-鿿＀-￯]/.test(key)) continue; // 只收含中文的
      const rel = path.relative(srcDir, f).replace(/\\/g, '/');
      const list = keys.get(key) ?? [];
      if (!list.includes(rel)) list.push(rel);
      keys.set(key, list);
    }
  }
  return keys;
}

/** 键里的占位名：{n}、{title}；英文复数写法 {n:a|b} 只取名字 */
export const placeholders = (s: string) => [...s.matchAll(/\{(\w+)(?::[^{}]*)?\}/g)].map((m) => m[1]).sort();
