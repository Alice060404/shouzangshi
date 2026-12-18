import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type HtmlTagDescriptor, type Plugin } from 'vite';
import { daoProof } from './scripts/proof-dev';

/** public/ 中要预缓存的文件（离线时页面外壳要用到） */
const PUBLIC_PRECACHE = [
  '/favicon.svg',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

/** 预缓存这几页的代码（离线时能打开首页、目录、阅读页与经目信息页），以及阅读时离线也要用的繁简转换、讳字卡片 */
const PRECACHE_PAGES = ['/src/pages/Home.tsx', '/src/pages/Daozang.tsx', '/src/pages/TextInfo.tsx', '/src/lib/t2s.ts', '/src/components/HuiziModal.tsx'];

/**
 * 离线阅读：把 sw/sw.js 输出为 dist/sw.js，注入本次构建的 /assets/* 清单与版本号
 * （版本号取清单的哈希，前端有改动时才变，浏览器据此换新外壳）。只在构建时生效。
 */
function daoServiceWorker(): Plugin {
  return {
    name: 'dao-service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      // 只预缓存离线阅读用得到的：主包、首页、道藏（目录与阅读）、经目信息页，连同它们静态引入的块与样式；
      // 道史、道历、道韵、讳字、关于本站等页与按需载入的面板，第一次打开时由 sw.js 存进外壳缓存（「其余同源静态文件」那段）
      const roots = Object.values(bundle).filter(
        // 道藏页的块可能没有 facadeModuleId（与别的模块合并时），所以按块里含哪些模块认
        (c) => c.type === 'chunk' && (c.isEntry || c.moduleIds.some((m) => PRECACHE_PAGES.some((p) => m.replace(/\\/g, '/').endsWith(p))))
      );
      const keep = new Set<string>();
      const walk = (name: string) => {
        const c = bundle[name];
        if (!c || keep.has(name)) return;
        keep.add(name);
        if (c.type !== 'chunk') return;
        c.imports.forEach(walk);
        c.viteMetadata?.importedCss.forEach((css) => keep.add(css));
      };
      roots.forEach((c) => walk(c.fileName));
      const assets = [...keep]
        .filter((f) => f.startsWith('assets/') && /\.(js|css)$/.test(f))
        .sort()
        .map((f) => `/${f}`);
      const list = [...assets, ...PUBLIC_PRECACHE];
      const version = createHash('sha1').update(list.join('\n')).digest('hex').slice(0, 10);
      const source = fs
        .readFileSync(new URL('./sw/sw.js', import.meta.url), 'utf8')
        .replace('self.__DAO_PRECACHE__', JSON.stringify(list))
        .replace('__DAO_VERSION__', version);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

/**
 * 字体：预加载楷体、宋体首片（每页都要用，见 backend/scripts/build-fonts.ts），并让 fonts.css 不阻塞首屏
 * （字体本就 font-display: swap，先用系统字显示）。首片文件名带哈希，从 npm run fonts 生成的 fonts.css 里读。
 */
function daoFonts(assetBase: string): Plugin {
  const dir = new URL('./public/mock-assets/fonts/', import.meta.url);
  return {
    name: 'dao-fonts',
    transformIndexHtml() {
      const base = `${assetBase.replace(/\/+$/, '')}/fonts`;
      const tags: HtmlTagDescriptor[] = [];
      if (/^https?:/.test(base)) {
        tags.push({ tag: 'link', attrs: { rel: 'preconnect', href: new URL(base).origin, crossorigin: true }, injectTo: 'head-prepend' });
      }
      const css = fs.existsSync(new URL('fonts.css', dir)) ? fs.readFileSync(new URL('fonts.css', dir), 'utf8') : '';
      for (const prefix of ['kai', 'serif']) {
        const first = css.match(new RegExp(`\\./(${prefix}-00\\.[0-9a-f]+\\.woff2)`))?.[1];
        if (first) {
          tags.push({
            tag: 'link',
            attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `${base}/${first}`, crossorigin: true },
            injectTo: 'head-prepend',
          });
        }
      }
      return tags;
    },
  };
}

/**
 * 书影：npm run scans:build 输出到仓库根的 .scans/site（三家本有十几万张图，放进 public/ 会让 Vite 监视、构建时整个拷进 dist）。
 * 开发时在 /mock-assets/scans/ 下照原路径提供；生产走 R2（deploy/scans-upload.ps1）。
 */
function daoScans(): Plugin {
  const root = fileURLToPath(new URL('../.scans/site/', import.meta.url));
  const types: Record<string, string> = { '.webp': 'image/webp', '.json': 'application/json; charset=utf-8' };
  return {
    name: 'dao-scans',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/mock-assets/scans', (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? '/').split('?')[0]);
        const file = path.join(root, rel);
        if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
        fs.createReadStream(file).pipe(res);
      });
    },
  };
}

/**
 * 给搜索引擎直出正文用的数据：另拷一份到 dist/data/，后端输出 /audio、/daoli、/daoshi、/about 页正文时读它们
 * （生产包里没有 frontend/src）。
 */
const SEO_DATA = ['bili-audio.json', 'shengdan.json', 'daoli-rules.json', 'daoshi.json', 'about.json', 'groups.json', 'contact.json', 'sections.json'];
function daoSeoData(): Plugin {
  return {
    name: 'dao-seo-data',
    apply: 'build',
    generateBundle() {
      for (const f of SEO_DATA) {
        this.emitFile({ type: 'asset', fileName: `data/${f}`, source: fs.readFileSync(new URL(`./src/data/${f}`, import.meta.url), 'utf8') });
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), daoServiceWorker(), daoFonts(loadEnv(mode, process.cwd(), 'VITE_').VITE_ASSET_BASE_URL ?? ''), daoScans(), daoProof(), daoSeoData()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    // API_TARGET：后端不在 3000 端口时用（如 API_TARGET=http://localhost:3001）
    proxy: { '/api': { target: process.env.API_TARGET || 'http://127.0.0.1:3000', changeOrigin: true } },
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        // 图标归成一个包：不然 Rollup 会把几个页面共用的图标各拆成一个小文件，一页首屏要多发好几个请求
        manualChunks: { react: ['react', 'react-dom', 'react-router-dom'], icons: ['lucide-react'] },
      },
    },
  },
}));
