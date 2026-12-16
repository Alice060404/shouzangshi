/**
 * 书影校字页（/proof，只在开发服务器上有）读写 docs/gaps/32-书影校字.csv：
 *   GET  /__proof/rows                      → { head, rows }
 *   POST /__proof/save { key, fix, note }    → 改那一行的「改为（填）」「备注（填）」，写回 CSV（带 BOM、CRLF）
 * 清单由 npm run proof:build 生成，改进正文用 npm run proof:apply。
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const CSV = fileURLToPath(new URL('../../docs/gaps/32-书影校字.csv', import.meta.url));

function parseLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function read() {
  const lines = fs.readFileSync(CSV, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  return { head: parseLine(lines[0]), rows: lines.slice(1).map(parseLine) };
}

function write(head: string[], rows: string[][]) {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const tmp = `${CSV}.tmp`;
  fs.writeFileSync(tmp, '﻿' + [head, ...rows].map((r) => r.map((x) => q(x ?? '')).join(',')).join('\r\n') + '\r\n');
  fs.renameSync(tmp, CSV);
}

export function daoProof(): Plugin {
  return {
    name: 'dao-proof',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__proof', (req, res) => {
        const send = (code: number, body: unknown) => {
          res.statusCode = code;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify(body));
        };
        if (!fs.existsSync(CSV)) return send(404, { error: '还没有清单：先运行 npm run proof:build' });
        if (req.method === 'GET' && req.url?.startsWith('/rows')) return send(200, read());
        if (req.method === 'POST' && req.url?.startsWith('/save')) {
          let body = '';
          req.on('data', (c) => (body += c));
          req.on('end', () => {
            try {
              const { key, fix, note } = JSON.parse(body) as { key: string; fix: string; note?: string };
              const { head, rows } = read();
              const row = rows.find((r) => r[0] === key);
              if (!row) return send(404, { error: `清单里没有 ${key}（清单可能刚重新生成过，请刷新）` });
              if (row[head.indexOf('状态')] === '已改') return send(409, { error: '这一处已经改进正文了' });
              row[head.indexOf('改为（填）')] = String(fix ?? '').trim();
              if (note !== undefined) row[head.indexOf('备注（填）')] = String(note).trim();
              write(head, rows);
              send(200, { ok: true });
            } catch (e) {
              send(400, { error: (e as Error).message });
            }
          });
          return;
        }
        send(404, { error: 'not found' });
      });
    },
  };
}
