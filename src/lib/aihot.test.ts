import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFeedReader } from '../../supabase/functions/aihot-feed/feed.ts';
import { loadAihot, mapAihotFeed } from './aihot';
import { buildHotRankList } from './discover';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('./cloud', () => ({ supabase: { functions: { invoke } } }));

const now = new Date(2026, 11, 27, 8);
const item = {
  id: 'first', title: '编程助手更新', source: { name: '开发者' },
  links: { aihot: 'https://aihot.news/items/first', original: 'https://x.com/developer/status/12?s=46' },
  summary: '只在发现页展示的短摘要', publishedAt: now.toISOString(),
};
const feed = { hot: [], selected: [item], fetchedAt: now.getTime(), expiresAt: now.getTime() + 60_000 };
afterEach(() => { vi.useRealTimers(); });

describe('AIHOT 接口约定', () => {
  it('尊重榜单排名，按事件与原始链接排重，保存出处时不带推荐摘要', () => {
    const first = { ...item, rank: 1, storyPublicId: 'story', signalCount: 2 };
    const second = { ...item, id: 'second', rank: 2, signalCount: 18, links: { original: 'https://github.com/demo/repo' } };
    const candidates = mapAihotFeed({
      ...feed,
      hot: [first, second],
      selected: [
        { ...item, id: 'duplicate-url', links: { original: 'https://x.com/developer/status/12' } },
        { ...first, id: 'duplicate-story', links: { original: 'https://example.com/post' } },
        { ...item, id: 'invalid', links: { original: 'javascript:alert(0)' } },
      ],
    }, now);
    expect(candidates).toHaveLength(2);
    expect(candidates[0].summary).toContain(item.links.aihot);
    expect(candidates[0].summary).not.toContain(item.summary);
    expect(candidates[0].excerpt).toBe(item.summary);
    expect(candidates[0].channels).toContain('X 社区');
    expect(candidates[0].dayGroup).toBe('今天');
    expect(candidates[1].channels).toContain('开源项目');
    expect(buildHotRankList(candidates).map((entry) => entry.heat)).toEqual([2, 18]);
  });

  it('同时刷新仅取一次，遵守最小间隔、缓存时间与 304 条件请求', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const read = createFeedReader();
    const get = vi.fn(async () => Response.json({ items: [item] }, {
      headers: { ETag: '"v1"', 'Cache-Control': 'max-age=90' },
    }));
    vi.stubGlobal('fetch', get);
    await Promise.all([read(), read()]);
    expect(get).toHaveBeenCalledTimes(2);
    vi.setSystemTime(now.getTime() + 65_000);
    await read();
    expect(get).toHaveBeenCalledTimes(2);
    vi.setSystemTime(now.getTime() + 91_000);
    get.mockImplementation(async () => new Response(null, { status: 304 }));
    expect((await read()).selected).toEqual([item]);
    expect(get).toHaveBeenCalledTimes(4);
    expect(get).toHaveBeenLastCalledWith(expect.stringContaining('items?mode=selected'), expect.objectContaining({
      credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'If-None-Match': '"v1"' },
    }));
  });

  it('返回 429 后不在 Retry-After 到期前重试', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const read = createFeedReader();
    const get = vi.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '120' } }));
    vi.stubGlobal('fetch', get);
    await expect(read()).rejects.toThrow('429');
    vi.setSystemTime(now.getTime() + 110_000);
    await expect(read()).rejects.toThrow('稍后');
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('登录后走云函数，失败明确提示，不会把会话转给 AIHOT', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    invoke.mockResolvedValueOnce({ data: feed, error: null }).mockResolvedValueOnce({ error: new Error() });
    expect((await loadAihot(true)).candidates[0].id).toBe('aihot-first');
    expect(invoke).toHaveBeenCalledWith('aihot-feed', { signal: expect.anything() });
    await expect(loadAihot(true)).rejects.toThrow('云端热点更新失败');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
