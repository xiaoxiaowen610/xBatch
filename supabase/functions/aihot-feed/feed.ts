// Shared by the anonymous browser reader and authenticated Edge Function.
// Only public feed responses live in this process. No prompts, drafts or tokens.
const paths = {
  hot: 'hot-topics',
  selected: 'items?mode=selected&window=24h&limit=20',
};

interface FeedCache {
  items?: unknown[];
  etag?: string;
  nextRead: number;
  pending?: Promise<unknown[]>;
  fetchedAt?: number;
}

export function createFeedReader(local = false) {
  const cache: Record<keyof typeof paths, FeedCache> = {
    hot: { nextRead: 0 },
    selected: { nextRead: 0 },
  };

  async function load(key: keyof typeof paths, state: FeedCache) {
    const previous = state.items;
    state.nextRead = Date.now() + 60_000;
    const response = await fetch('https://aihot.news/api/v1/' + paths[key], {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      headers: {
        ...(local ? { 'Accept-Encoding': 'gzip, br', Accept: 'application/json', 'User-Agent': 'XBatch/0.5 (personal local feed reader)' } : {}),
        ...(state.etag ? { 'If-None-Match': state.etag } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    });
    const retry = response.headers.get('Retry-After');
    const seconds = Number(response.headers.get('Cache-Control')?.match(/\bmax-age=(\d+)/i)?.[1] || 0);
    const retryAt = !retry ? 0 : /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
    state.nextRead = Math.max(state.nextRead, Date.now() + seconds * 1000, retryAt || 0);
    if (response.status === 566 || response.status === 567) {
      state.nextRead = Math.max(state.nextRead, Date.now() + 3_600_000);
    }
    if (response.status === 304 && previous) {
      state.fetchedAt = Date.now();
      return previous;
    }
    if (!response.ok) throw new Error('AIHOT HTTP ' + response.status);
    const body = await response.json();
    if (!Array.isArray(body?.items)) throw new Error('AIHOT 数据格式异常');
    state.etag = response.headers.get('ETag') || undefined;
    state.fetchedAt = Date.now();
    return body.items as unknown[];
  }

  async function read(key: keyof typeof paths) {
    const state = cache[key];
    if (state.pending) return state.pending;
    if (state.nextRead > Date.now()) {
      if (state.items) return state.items;
      throw new Error('请稍后重试');
    }
    state.pending = load(key, state).then((items) => {
      state.items = items;
      return items;
    }).catch((error) => {
      state.items = undefined;
      state.etag = undefined;
      throw error;
    }).finally(() => { state.pending = undefined; });
    return state.pending;
  }

  return async () => {
    const [hot, selected] = await Promise.allSettled([read('hot'), read('selected')]);
    if (hot.status === 'rejected' && selected.status === 'rejected') throw hot.reason;
    const warning = hot.status === 'rejected' ? '热榜' : selected.status === 'rejected' ? '精选' : '';
    return {
      hot: hot.status === 'fulfilled' ? hot.value : [],
      selected: selected.status === 'fulfilled' ? selected.value : [],
      ...(warning ? { warning: 'AIHOT ' + warning + '暂不可用，仅展示成功读取的内容。' } : {}),
      fetchedAt: Math.min(hot.status === 'fulfilled' ? cache.hot.fetchedAt! : Infinity,
        selected.status === 'fulfilled' ? cache.selected.fetchedAt! : Infinity),
      expiresAt: Math.min(cache.hot.nextRead, cache.selected.nextRead),
    };
  };
}
