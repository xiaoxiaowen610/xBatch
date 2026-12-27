import { handleFeed } from './handler.ts';

Deno.test('登录校验和上下游请求隔离', async () => {
  const previous = globalThis.fetch;
  const endpoint = 'https://example.invalid/aihot-feed';
  const calls: string[] = [];
  try {
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const options = init as RequestInit | undefined;
      const auth = new Headers(options?.headers).get('authorization');
      calls.push(url);
      if (url.endsWith('/auth/v1/user')) {
        return auth === 'Bearer dummy-session' ? Response.json({ id: 'owner' }) : new Response(null, { status: 401 });
      }
      if (!url.startsWith('https://aihot.news/api/v1/') || auth || options?.body) throw new Error('Unexpected upstream request');
      return Response.json({ items: [] });
    };
    const preflight = await handleFeed(new Request(endpoint, { method: 'OPTIONS' }));
    if (!preflight.headers.has('Access-Control-Allow-Origin') || calls.length) throw new Error('Unexpected preflight');
    const anonymous = await handleFeed(new Request(endpoint, { method: 'POST' }));
    if (anonymous.status !== 401 || calls.length) throw new Error('Missing login');
    const invoke = (token: string) => handleFeed(new Request(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: 'private-content',
    }));
    if ((await invoke('invalid')).status !== 401) throw new Error('Invalid session accepted');
    const result = await invoke('dummy-session');
    if (result.status !== 200 || calls.filter((url) => url.startsWith('https://aihot.news/api/v1/')).length !== 2) {
      throw new Error('Expected an isolated, authorized request for both feeds');
    }
  } finally {
    globalThis.fetch = previous;
  }
});
