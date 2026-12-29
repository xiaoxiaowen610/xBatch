import { existsSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { deferred } from './fixtures';

const source = readFileSync('public/sw.js', 'utf8');
type TestRequest = { method: string; url: string; mode: string };
type FetchEvent = { request: TestRequest; respondWith: ReturnType<typeof vi.fn> };
type LifecycleEvent = { waitUntil: ReturnType<typeof vi.fn> };

function createWorker(scriptSource = source) {
  const listeners = new Map<string, (event: unknown) => void>();
  const stored = new Map<string, Response>();
  const cacheKeys = new Set<string>();
  const cache = {
    put: vi.fn(async (key: string | TestRequest, response: Response) => {
      stored.set(typeof key === 'string' ? key : key.url, response);
    }),
    addAll: vi.fn(async (urls: string[]) => {
      for (const url of urls) {
        stored.set(url, new Response(`precached:${url}`, { status: 200 }));
      }
    }),
  };
  const fetchMock = vi.fn();
  const caches = {
    open: vi.fn(async (name: string) => {
      cacheKeys.add(name);
      return cache;
    }),
    keys: vi.fn(async () => Array.from(cacheKeys)),
    delete: vi.fn(async (name: string) => cacheKeys.delete(name)),
    match: vi.fn(async (key: string | TestRequest) => stored.get(typeof key === 'string' ? key : key.url)),
  };
  runInNewContext(scriptSource, {
    self: {
      location: { origin: 'https://workbench.example' },
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn() },
      addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    },
    caches,
    fetch: fetchMock,
    URL,
  });
  return {
    cache,
    caches,
    cacheKeys,
    stored,
    fetchMock,
    async install() {
      let pending: Promise<unknown> | undefined;
      const event: LifecycleEvent = { waitUntil: vi.fn((promise: Promise<unknown>) => { pending = promise; }) };
      listeners.get('install')!(event);
      await pending;
    },
    async activate() {
      let pending: Promise<unknown> | undefined;
      const event: LifecycleEvent = { waitUntil: vi.fn((promise: Promise<unknown>) => { pending = promise; }) };
      listeners.get('activate')!(event);
      await pending;
    },
    dispatch(request: TestRequest) {
      let response: Promise<Response> | undefined;
      const event: FetchEvent = {
        request,
        respondWith: vi.fn((value: Promise<Response>) => { response = value; }),
      };
      listeners.get('fetch')!(event);
      return { event, response };
    },
  };
}

function request(mode = 'same-origin'): TestRequest {
  return { method: 'GET', url: 'https://workbench.example/assets/app.js', mode };
}

describe('Service Worker 缓存边界', () => {
  it('同源 GET 静态资源缓存成功响应', async () => {
    const worker = createWorker();
    const response = new Response('app', { status: 200 });
    worker.fetchMock.mockResolvedValue(response);
    const { response: result } = worker.dispatch(request());
    await expect(result).resolves.toBe(response);
    expect(worker.cache.put).toHaveBeenCalledTimes(1);
    const cached = worker.cache.put.mock.calls[0][1];
    await expect(cached.text()).resolves.toBe('app');
  });

  it('跨源云端请求、本地项目文件接口和同源写请求不进入缓存策略', () => {
    const worker = createWorker();
    const remote = worker.dispatch({ ...request(), url: 'https://project.supabase.co/rest/v1/drafts' });
    const localFs = worker.dispatch({ ...request(), url: 'https://workbench.example/__xbatch_fs/state' });
    const localRss = worker.dispatch({ ...request(), url: 'https://workbench.example/__xbatch_rss?url=https%3A%2F%2Fopenai.com%2Fnews%2Frss.xml' });
    const write = worker.dispatch({ ...request(), method: 'POST' });
    expect(remote.event.respondWith).not.toHaveBeenCalled();
    expect(localFs.event.respondWith).not.toHaveBeenCalled();
    expect(localRss.event.respondWith).not.toHaveBeenCalled();
    expect(write.event.respondWith).not.toHaveBeenCalled();
    expect(worker.fetchMock).not.toHaveBeenCalled();
  });

  it('导航断网时返回已缓存的应用外壳', async () => {
    const worker = createWorker();
    const cached = new Response('cached shell');
    worker.stored.set('/', cached);
    worker.fetchMock.mockRejectedValue(new TypeError('offline'));
    const { response } = worker.dispatch(request('navigate'));
    await expect(response).resolves.toBe(cached);
  });

  it('导航响应等待首页缓存写入完成后才返回', async () => {
    const worker = createWorker();
    const write = deferred<void>();
    worker.cache.put.mockImplementation(() => write.promise);
    const response = new Response('new shell');
    worker.fetchMock.mockResolvedValue(response);
    const { response: result } = worker.dispatch(request('navigate'));
    let settled = false;
    void result!.then(() => { settled = true; });
    await vi.waitFor(() => expect(worker.cache.put).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(settled).toBe(false);
    write.resolve();
    await expect(result).resolves.toBe(response);
  });

  it('非成功导航响应不会覆盖可用的离线首页', async () => {
    const worker = createWorker();
    const cached = new Response('last good shell');
    worker.stored.set('/', cached);
    const unavailable = new Response('unavailable', { status: 503 });
    worker.fetchMock.mockResolvedValue(unavailable);
    const { response } = worker.dispatch(request('navigate'));
    await expect(response).resolves.toBe(unavailable);
    expect(worker.cache.put).not.toHaveBeenCalled();
    expect(worker.stored.get('/')).toBe(cached);
  });

  it('构建后的 Service Worker 预缓存带哈希入口资源，首次打开后直接断网刷新也能命中缓存', async () => {
    if (!existsSync('dist/sw.js') || !existsSync('dist/index.html')) {
      execSync('npm run build', { stdio: 'ignore' });
    }
    const builtSw = readFileSync('dist/sw.js', 'utf8');
    const builtHtml = readFileSync('dist/index.html', 'utf8');
    const entryUrls = Array.from(builtHtml.matchAll(/(?:src|href)="(\/(?:[^/"]+\/)*assets\/[^"]+)"/g), (match) => match[1]);
    expect(entryUrls.length).toBeGreaterThanOrEqual(2);
    const base = entryUrls[0].slice(0, entryUrls[0].lastIndexOf('assets/'));

    const worker = createWorker(builtSw);
    worker.cacheKeys.add('x-batch-shell-old');
    await worker.install();
    await worker.activate();

    expect(worker.cacheKeys.has('x-batch-shell-old')).toBe(false);
    expect(Array.from(worker.cacheKeys)).toEqual([expect.stringMatching(/^x-batch-shell-[0-9a-f]{10}$/)]);

    worker.fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const nav = await worker.dispatch({ method: 'GET', url: 'https://workbench.example' + base, mode: 'navigate' }).response;
    await expect(nav?.text()).resolves.toBe('precached:' + base);

    for (const assetPath of entryUrls) {
      const res = await worker.dispatch({ method: 'GET', url: `https://workbench.example${assetPath}`, mode: 'cors' }).response;
      await expect(res?.text()).resolves.toBe(`precached:${assetPath}`);
    }
    expect(worker.fetchMock).toHaveBeenCalledTimes(1);
  });
});
