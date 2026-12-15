import { serve } from '@hono/node-server';
import { app, isProd } from './app.js';
import { db } from './db.js';
import { settleErrataPushes, startErrataRetry, warnErrataConfig } from './routes/errata.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const server = serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (info) => {
  console.log(`[dao] ${isProd ? '生产' : '开发'}模式 · http://localhost:${info.port}`);
});

warnErrataConfig();
startErrataRetry();

const shutdown = () => {
  server.close();
  // 等正在推送的勘误推完（最多 6 秒），没推出的下次启动由补推接上
  Promise.race([settleErrataPushes(), new Promise((r) => setTimeout(r, 6_000))]).finally(() => {
    db.close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
