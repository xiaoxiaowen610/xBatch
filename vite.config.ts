import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, posix, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { createFeedReader } from './supabase/functions/aihot-feed/feed.ts';
import { readPublicArticle } from './server/publicArticle.ts';
import { createLocalFileStore, type CommitPayload } from './server/localFileStore.ts';

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) results.push(...walkFiles(full));
    else results.push(full);
  }
  return results;
}

function isLocalhostHeader(value: string | undefined) {
  if (!value) return true;
  return /^(?:http:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(value.trim());
}

function isSafePublicRssUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost'
      || host.endsWith('.local')
      || host === '[::1]'
      || /^127\./.test(host)
      || /^10\./.test(host)
      || /^192\.168\./.test(host)
      || /^169\.254\./.test(host)
      || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      || /^0\./.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function readRequestBody(req: IncomingMessage, maxBytes = 60 * 1024 * 1024): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        rejectBody(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rejectBody);
  });
}

function localProjectDataPlugin(): Plugin {
  const readAihot = createFeedReader(true);
  const store = createLocalFileStore(resolve(process.cwd(), 'data'));

  const attachMiddleware = (middlewares: {
    use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
  }) => {
    middlewares.use((req, res, next) => {
      const rawUrl = req.url || '';
      if (!rawUrl.startsWith('/__xbatch_fs') && !rawUrl.startsWith('/__xbatch_rss')
        && !rawUrl.startsWith('/__xbatch_article') && !rawUrl.startsWith('/__xbatch_aihot')) {
        next();
        return;
      }

      if (
        req.headers['x-xbatch-local'] !== '1'
        || !isLocalhostHeader(req.headers.host)
        || !isLocalhostHeader(req.headers.origin)
      ) {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'Local project access only' }));
        return;
      }

      void (async () => {
        const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');

        if (req.method === 'GET' && ['/__xbatch_article', '/__xbatch_aihot'].includes(parsedUrl.pathname)) {
          const isFeed = parsedUrl.pathname === '/__xbatch_aihot';
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          try {
            const result = isFeed ? await readAihot() : await readPublicArticle(parsedUrl.searchParams.get('url') || '');
            res.end(JSON.stringify(result));
          } catch (error) {
            res.statusCode = 502;
            const detail = error instanceof Error ? error.message : '';
            const message = isFeed
              ? 'AIHOT 暂时无法访问，请稍后重试。' + (/^AIHOT HTTP \d+$/.test(detail) ? detail : '')
              : /[\u4e00-\u9fa5]/.test(detail) ? detail : '网页读取失败或超时，请打开原文后手动粘贴。';
            res.end(JSON.stringify({ error: message }));
          }
          return;
        }

        if (parsedUrl.pathname === '/__xbatch_rss' && req.method === 'GET') {
          const target = isSafePublicRssUrl(parsedUrl.searchParams.get('url') || '');
          if (!target) {
            res.statusCode = 400;
            res.end('Invalid public HTTPS RSS URL');
            return;
          }
          const upstream = await fetch(target.href, {
            redirect: 'follow',
            signal: AbortSignal.timeout(8000),
            headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
          });
          res.statusCode = upstream.status;
          res.setHeader('Content-Type', 'application/xml; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(await upstream.text());
          return;
        }

        if (parsedUrl.pathname === '/__xbatch_fs/state' && req.method === 'GET') {
          const state = await store.readState();
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(state));
          return;
        }

        if (parsedUrl.pathname.startsWith('/__xbatch_fs/asset/') && req.method === 'GET') {
          const id = decodeURIComponent(parsedUrl.pathname.slice('/__xbatch_fs/asset/'.length));
          const asset = await store.readAsset(id);
          if (!asset) {
            res.statusCode = 404;
            res.end('Asset not found');
            return;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', asset.mimeType);
          res.setHeader('Cache-Control', 'no-store');
          res.end(Buffer.from(asset.bytes));
          return;
        }

        if (parsedUrl.pathname === '/__xbatch_fs/commit' && req.method === 'POST') {
          const bodyText = await readRequestBody(req);
          const payload = JSON.parse(bodyText) as CommitPayload;
          const result = await store.commit(payload);
          res.statusCode = result.ok ? 200 : 409;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(result));
          return;
        }

        res.statusCode = 404;
        res.end('Not found');
      })().catch((err: unknown) => {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Local store failure' }));
      });
    });
  };

  return {
    name: 'x-batch-local-project-data',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}

function serviceWorkerPrecache(): Plugin {
  let outDir = 'dist';
  let basePath = '/';
  return {
    name: 'x-batch-sw-precache',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
      basePath = config.base.endsWith('/') ? config.base : `${config.base}/`;
    },
    closeBundle() {
      const swPath = join(outDir, 'sw.js');
      const indexPath = join(outDir, 'index.html');
      if (!existsSync(swPath) || !existsSync(indexPath)) return;
      const files = walkFiles(outDir)
        .map((file) => relative(outDir, file).split('\\').join(posix.sep))
        .filter((rel) => rel !== 'sw.js' && rel !== 'index.html' && rel !== 'rising.json' && !rel.endsWith('.map'))
        .sort();
      const hash = createHash('sha256');
      hash.update(readFileSync(indexPath));
      for (const rel of files) hash.update(rel).update(readFileSync(join(outDir, rel)));
      const version = hash.digest('hex').slice(0, 10);
      const urls = files.map((rel) => `${basePath}${rel}`);
      const swSource = readFileSync(swPath, 'utf8')
        .replace("const CACHE = 'x-batch-shell-v1';", `const CACHE = 'x-batch-shell-${version}';`)
        .replace("const BASE_PATH = '/';", `const BASE_PATH = ${JSON.stringify(basePath)};`)
        .replace('const PRECACHE_ASSETS = [];', `const PRECACHE_ASSETS = ${JSON.stringify(urls)};`);
      writeFileSync(swPath, swSource);
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), localProjectDataPlugin(), serviceWorkerPrecache()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) return 'vendor';
        },
      },
    },
  },
  server: { host: 'localhost', port: 5173, strictPort: true },
  preview: { host: 'localhost', port: 4187, strictPort: true },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    clearMocks: true,
    restoreMocks: true,
    unstubGlobals: true,
  },
});
