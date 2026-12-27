import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFeedReader } from '../../supabase/functions/aihot-feed/feed.ts';
import { isMacroIndustryNoise, loadAihot, mapAihotFeed } from './aihot';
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

  it('过滤半导体芯片与财报等泛行业通稿，保留可实测的开源模型与工具发布', () => {
    expect(isMacroIndustryNoise('SK 海力士完成 HBM4E 研发并进入量产', '存储芯片供应链消息')).toBe(true);
    expect(isMacroIndustryNoise('某芯片厂 Q4 财报营收大涨 40% 创市值新高')).toBe(true);
    expect(isMacroIndustryNoise('英伟达开源新一代视频生成模型并发布免费权重')).toBe(false);

    const mapped = mapAihotFeed({
      ...feed,
      hot: [
        {
          ...item,
          id: 'noise-hynix',
          rank: 1,
          title: 'SK 海力士完成 HBM4E 研发并进入量产',
          links: { original: 'https://news.example.com/hynix' },
        },
        {
          ...item,
          id: 'keep-tool',
          rank: 2,
          title: 'Claude Code 新增工作流 Skills 插件教程',
          links: { original: 'https://news.example.com/claude-skills' },
        },
      ],
      selected: [],
    }, now);
    expect(mapped.map((c) => c.title)).toEqual(['Claude Code 新增工作流 Skills 插件教程']);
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

  it('本机只向固定的热榜与精选接口请求压缩 JSON，不转发凭据', async () => {
    const get = vi.fn(async () => Response.json({ items: [item] }));
    vi.stubGlobal('fetch', get);
    await createFeedReader(true)();
    expect(get).toHaveBeenCalledTimes(2);
    for (const path of ['hot-topics', 'items?mode=selected&window=24h&limit=20']) {
      expect(get).toHaveBeenCalledWith('https://aihot.news/api/v1/' + path, expect.objectContaining({
        credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        headers: { 'Accept-Encoding': 'gzip, br', Accept: 'application/json', 'User-Agent': expect.stringContaining('XBatch') },
      }));
    }
  });

  it('热榜返回 567 时仍更新精选，一小时后才重试热榜', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const read = createFeedReader(true);
    const get = vi.fn(async (url: string) => url.endsWith('hot-topics')
      ? new Response(null, { status: 567 }) : Response.json({ items: [item] }));
    vi.stubGlobal('fetch', get);
    expect(await read()).toMatchObject({
      hot: [], selected: [item], warning: expect.stringContaining('热榜'), fetchedAt: now.getTime(),
    });
    vi.setSystemTime(now.getTime() + 3_599_000);
    expect((await read()).selected).toEqual([item]);
    expect(get).toHaveBeenCalledTimes(3);
    expect(get.mock.calls[2][0]).toContain('items?mode=selected');
    vi.setSystemTime(now.getTime() + 3_600_000);
    get.mockImplementation(async () => Response.json({ items: [item] }));
    const result = await read();
    expect(get).toHaveBeenCalledTimes(4);
    expect(get.mock.calls[3][0]).toContain('hot-topics');
    expect(result.hot).toEqual([item]);
    expect(result.warning).toBeUndefined();
  });

  it('本机页面通过同源接口读取，精选失败时保留热榜候选和提示', async () => {
    const read = createFeedReader(true);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('hot-topics')
      ? Response.json({ items: [item] }) : new Response(null, { status: 503 })));
    const partial = await read();
    const local = vi.fn(async () => Response.json(partial));
    vi.stubGlobal('fetch', local);
    const result = await loadAihot(false);
    expect(local).toHaveBeenCalledTimes(1);
    expect(local).toHaveBeenCalledWith('/__xbatch_aihot', expect.objectContaining({
      headers: { 'X-XBatch-Local': '1' }, cache: 'no-store',
    }));
    expect(result.candidates.map(candidate => candidate.id)).toEqual(['aihot-first']);
    expect(result.warning).toContain('精选');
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
