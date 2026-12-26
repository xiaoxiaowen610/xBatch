import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { deferred } from './fixtures';

const source = readFileSync('public/sw.js', 'utf8');
type TestRequest = { method: string; url: string; mode: string };
type FetchEvent = { request: TestRequest; respondWith: ReturnType<typeof vi.fn> };

function createWorker() {
  const listeners = new Map<string, (event: FetchEvent) => void>();
  const stored = new Map<string, Response>();
  const cache = {
    put: vi.fn(async (key: string | TestRequest, response: Response) => {
      stored.set(typeof key === 'string' ? key : key.url, response);
    }),
  };
  const fetchMock = vi.fn();
  const caches = {
    open: vi.fn(async () => cache),
    match: vi.fn(async (key: string | TestRequest) => stored.get(typeof key === 'string' ? key : key.url)),
  };
  runInNewContext(source, {
    self: {
      location: { origin: 'https://workbench.example' },
      addEventListener: (type: string, listener: (event: FetchEvent) => void) => listeners.set(type, listener),
    },
    caches,
    fetch: fetchMock,
    URL,
  });
  return {
    cache,
    stored,
    fetchMock,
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

  it('跨源云端请求和同源写请求不进入缓存策略', () => {
    const worker = createWorker();
    const remote = worker.dispatch({ ...request(), url: 'https://project.supabase.co/rest/v1/drafts' });
    const write = worker.dispatch({ ...request(), method: 'POST' });
    expect(remote.event.respondWith).not.toHaveBeenCalled();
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
});
