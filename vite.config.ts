import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) results.push(...walkFiles(full));
    else results.push(full);
  }
  return results;
}

function serviceWorkerPrecache(): Plugin {
  let outDir = 'dist';
  return {
    name: 'x-batch-sw-precache',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const swPath = join(outDir, 'sw.js');
      const indexPath = join(outDir, 'index.html');
      if (!existsSync(swPath) || !existsSync(indexPath)) return;
      const files = walkFiles(outDir)
        .map((file) => relative(outDir, file).split('\\').join(posix.sep))
        .filter((rel) => rel !== 'sw.js' && rel !== 'index.html' && !rel.endsWith('.map'))
        .sort();
      const hash = createHash('sha256');
      hash.update(readFileSync(indexPath));
      for (const rel of files) hash.update(rel).update(readFileSync(join(outDir, rel)));
      const version = hash.digest('hex').slice(0, 10);
      const urls = files.map((rel) => `/${rel}`);
      const swSource = readFileSync(swPath, 'utf8')
        .replace("const CACHE = 'x-batch-shell-v1';", `const CACHE = 'x-batch-shell-${version}';`)
        .replace('const PRECACHE_ASSETS = [];', `const PRECACHE_ASSETS = ${JSON.stringify(urls)};`);
      writeFileSync(swPath, swSource);
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorkerPrecache()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) return 'vendor';
        },
      },
    },
  },
  server: { port: 5173 },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    clearMocks: true,
    restoreMocks: true,
    unstubGlobals: true,
  },
});
