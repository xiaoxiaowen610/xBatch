import { describe, expect, it, vi } from 'vitest';
import { collectTrends } from '../../scripts/collect-trends.mts';
import { buildHotRankList } from './discover';
import { applyMultiSampleGrowth } from './subscription';
import { loadTrendSnapshot, parseTrendSnapshot, type TrendSnapshot } from './trendSnapshot';

const t0 = new Date('2026-12-28T02:00:00Z');
const later = (hours: number) => new Date(t0.getTime() + hours * 3600_000);
const xEntry = (name: string, volume: number) => ({ entity: { name }, volume, latest: { xPostId: '123' } });
function outlets(next = false, unavailable = '') {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (unavailable && url.includes(unavailable)) return new Response(null, { status: 503 });
    if (url.includes('techtwitter.com')) {
      return Response.json({ source: 'tracked_graph', rows: next
        ? [xEntry('OpenAI', 8), xEntry('Codex', 5)]
        : [xEntry('Baseball', 20), xEntry('OpenAI', 4), xEntry('openai', 1), xEntry('Travel fair', 1)] });
    }
    if (url.includes('bsky.app')) {
      const topic = { topic: 'Release news', description: 'Claude Code now supports MCP', link: '/profile/did:plc:abc/feed/q1' };
      return Response.json({ topics: next ? [topic] : [{ topic: 'Cuba' }, { topic: 'Cup final' }, topic] });
    }
    if (url.endsWith('/topstories.json')) return Response.json(next ? [1, 2, 3] : [2, 1, 3]);
    const id = Number(url.match(/item\/(\d+)/)?.[1]);
    return Response.json({
      id, title: id === 1 ? 'Build an open source AI compiler' : 'Final game results',
      type: 'story', score: next ? 150 : 125, descendants: next ? 50 : 20, by: 'tester', url: 'javascript:alert(1)',
    });
  });
}

describe('两小时趋势采集', () => {
  it('多义词需要技术语境，同一时段复用旧快照时也排除误匹配', async () => {
    const prior: TrendSnapshot = { version: 1, generatedAt: t0.toISOString(), feeds: { Bluesky: {
      sampledAt: t0.toISOString(), items: [
        { id: 'a', rank: 1, title: 'An interview', description: 'Foreign agents planned protests' },
        { id: 'b', rank: 2, title: 'Tools for autonomous coding agents' },
      ],
    } } };
    const fresh = await collectTrends(undefined, async () => Response.json({ topics: [
      { topic: 'Fans react to the final' }, { topic: 'Foreign agents' }, { topic: 'Browser agents' },
      { topic: 'React Native document picker' }, { topic: 'Education funding' },
    ] }), t0);
    expect(fresh.feeds.Bluesky?.items.map(t => t.rank)).toEqual([3, 4]);
    const same = await collectTrends(prior, outlets(), later(0.1));
    expect(same.feeds.Bluesky?.items.map(t => t.id)).toEqual(['b']);
  });
  it('保留技术主题的同义词和开发工具，过滤同名非技术话题，不改动原榜位置', async () => {
    const feed = outlets();
    const snapshot = await collectTrends(undefined, async url => String(url).includes('techtwitter.com')
      ? Response.json({ source: 'tracked_graph', rows: ['World Cup video', 'LangGraph', 'Model Context Protocol', 'n8n', 'Storage Wars']
        .map(name => xEntry(name, 9)) }) : feed(url), t0);
    expect(snapshot.feeds.X?.items.map(row => row.rank)).toEqual([2, 3, 4]);
  });
  it('保留过滤前的位置、按词去重、描述可命中；首采不虚构增长，链接限于安全地址', async () => {
    const first = await collectTrends(undefined, outlets(), t0);
    const { candidates, note } = parseTrendSnapshot(first, t0);
    expect(note).toBe('X 1 · Bluesky 1 · HN 1');
    expect(candidates.map(item => item.velocityLabel)).toEqual(['首采 #2', '首采 #2', '首采 #3']);
    expect(candidates[0].relatedSources?.[0].url).toBe('https://x.com/i/status/123');
    expect(candidates[1].url).toBe('https://news.ycombinator.com/item?id=1');
    expect(candidates[2].relatedSources?.[0].url).toBe('https://bsky.app/profile/did:plc:abc/feed/q1');
    expect(first.feeds.Bluesky?.items[0].volume).toBeUndefined();
  });

  it('相邻快照比较排名、帖子、分数和评论；刷新同一快照不会二次放大', async () => {
    const first = await collectTrends(undefined, outlets(), t0);
    const second = await collectTrends(first, outlets(true), later(2));
    const { candidates } = parseTrendSnapshot(second, later(2));
    expect(candidates[0].source).toBe('HN');
    expect(candidates[0].excerpt).toContain('↑1 位，+25 分，+30 评');
    expect(candidates.find(item => item.title === 'OpenAI')?.excerpt).toContain('↑1 位，+4 帖');
    expect(candidates.find(item => item.source === 'Bluesky')?.velocityLabel).toBe('↑2 位');
    expect(candidates.find(item => item.title === 'Codex')?.velocityLabel).toBe('新入榜');
    expect(applyMultiSampleGrowth(candidates, new Map())).toEqual(candidates);
    const repeat = await collectTrends(second, outlets(true), later(2.1));
    expect(repeat.feeds.X?.sampledAt).toBe(second.feeds.X?.sampledAt);
    const gap = await collectTrends(second, outlets(true), later(10));
    expect(gap.feeds.X?.previousAt).toBeUndefined();
  });

  it('区分空榜、单源降级、过期和全部失败，不把旧快照说成新增长', async () => {
    const first = await collectTrends(undefined, outlets(), t0);
    const partial = await collectTrends(first, outlets(true, 'techtwitter'), later(2));
    const parsed = parseTrendSnapshot(partial, later(2));
    expect(parsed.warning).toContain('X 沿用上次采样');
    expect(parsed.candidates.find(item => item.source === 'X')).toMatchObject({ velocityLabel: '上次快照', risingScore: 0 });
    expect(parseTrendSnapshot(partial, later(7)).candidates.some(item => item.source === 'X')).toBe(false);
    const empty = await collectTrends(first, async () => Response.json({ topics: [] }), later(2));
    expect(empty.feeds.Bluesky?.items).toEqual([]);
    await expect(collectTrends(first, outlets(false, 'https:'), later(2))).rejects.toThrow('All trend sources failed');
  });

  it('HN 个别详情失败仍保留其余结果，下一轮补回的条目不报新入榜', async () => {
    const first = await collectTrends(undefined, outlets(false, '/item/1.json'), t0);
    expect(first.feeds.HN?.partial).toBe(true);
    const second = await collectTrends(first, outlets(true), later(2));
    expect(parseTrendSnapshot(second, later(2)).candidates.find(item => item.source === 'HN')?.velocityLabel).toBe('暂无对照');
  });

  it('只有一个源时仍能填满十个位置，缺失来源单独提示', async () => {
    const payload: TrendSnapshot = { version: 1, generatedAt: t0.toISOString(), feeds: {
      X: { sampledAt: t0.toISOString(), items: Array.from({ length: 14 }, (_, i) => ({
        id: 'gpt-' + i, title: 'GPT ' + i, rank: i + 1, volume: 16 - i, postId: 'bad',
      })) },
    } };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(payload)));
    const result = await loadTrendSnapshot(t0);
    expect(result.warning).toContain('Bluesky');
    expect(result.candidates[0].relatedSources).toHaveLength(1);
    expect(buildHotRankList(result.candidates)).toHaveLength(10);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('rising.json'), expect.objectContaining({ cache: 'no-store' }));
  });
});

it('过期的 200 快照会回源检查，读到新的 X 样本就停止', async () => {
  const old = await collectTrends(undefined, outlets(), t0);
  const current = await collectTrends(old, outlets(true), later(7));
  const get = vi.fn().mockResolvedValueOnce(Response.json(old)).mockResolvedValueOnce(Response.json(current));
  vi.stubGlobal('fetch', get);
  const result = await loadTrendSnapshot(later(7));
  expect(result.candidates.find(item => item.title === 'Codex')?.fetchedAt).toBe(later(7).toISOString());
  expect(result.warning).toBeUndefined();
  expect(get).toHaveBeenCalledTimes(2);
});

it('定时采样延迟时直接补读新鲜 X 样本，保留有效 HN 数据，不推算增长', async () => {
  const snapshot = await collectTrends(undefined, outlets(), t0);
  snapshot.feeds.HN!.sampledAt = later(6).toISOString();
  const get = vi.fn(async (url: string) => Response.json(url.includes('techtwitter.com') ? {
    source: 'tracked_graph', dataThrough: later(6).toISOString(), rows: [xEntry('Baseball', 12), xEntry('Codex', 7)],
  } : snapshot));
  vi.stubGlobal('fetch', get);
  const result = await loadTrendSnapshot(later(7));
  expect(result.candidates.map(item => item.source).sort()).toEqual(['HN', 'X']);
  expect(result.candidates.find(item => item.source === 'X')).toMatchObject({ title: 'Codex', velocityLabel: '首采 #2' });
  expect(result.note).toContain('X 补采');
  expect(get).toHaveBeenLastCalledWith(expect.stringContaining('techtwitter.com'), expect.objectContaining({ credentials: 'omit' }));
});

it('过期、缺时间或跨域失败的补采都不会伪造实时信号', async () => {
  const old = await collectTrends(undefined, outlets(), t0);
  for (const timestamp of [undefined, t0.toISOString(), 'blocked']) {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (!url.includes('techtwitter.com')) return Response.json(old);
      if (timestamp === 'blocked') throw new TypeError('CORS');
      return Response.json({ source: 'tracked_graph', dataThrough: timestamp, rows: [xEntry('Codex', 5)] });
    }));
    const result = await loadTrendSnapshot(later(7));
    expect(result.candidates).toHaveLength(0);
    expect(result.warning).toContain('X 已过期（上次采样');
  }
});

it('采集脚本合并飙升榜并用 FxTwitter 补全 X 原帖正文、长文标题与互动数', async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('sort=volume')) {
      return Response.json({
        source: 'tracked_graph',
        rows: [
          { entity: { name: 'Anthropic' }, volume: 26, latest: { xPostId: '2137809568381927756' } },
        ],
      });
    }
    if (url.includes('sort=growth')) {
      return Response.json({
        source: 'tracked_graph',
        rows: [
          { entity: { name: 'Claude Desktop' }, volume: 12, latest: { xPostId: '2137809568381929999' } },
        ],
      });
    }
    if (url.includes('api.fxtwitter.com/2/thread/2137809568381927756')) {
      return Response.json({
        status: {
          id: '2137809568381927756',
          text: 'Anthropic shipped a silent client check and removed it after developer backlash.',
          author: { screen_name: 'GergelyOrosz', name: 'Gergely Orosz' },
          likes: 1850,
          views: 125000,
          bookmarks: 420,
          created_timestamp: Math.floor(t0.getTime() / 1000) - 1800,
        },
      });
    }
    if (url.includes('api.fxtwitter.com/2/thread/2137809568381929999')) {
      return Response.json({
        status: {
          id: '2137809568381929999',
          text: 'https://x.com/i/article/1',
          article: {
            title: 'Claude Skills 实战：如何拆解复杂 Agent 工作流',
            preview_text: '实测 14 个真实任务后，总结出最稳的 SKILL.md 目录结构与提示词边界。',
          },
          author: { screen_name: 'ai_builder', name: 'AI Builder' },
          likes: 640,
          views: 42000,
          created_timestamp: Math.floor(t0.getTime() / 1000) - 900,
        },
      });
    }
    if (url.includes('bsky.app')) return Response.json({ topics: [] });
    if (url.endsWith('/topstories.json')) return Response.json([1]);
    return Response.json({ id: 1, title: 'AI compiler', type: 'story', score: 100, descendants: 10, by: 'a' });
  });

  const snapshot = await collectTrends(undefined, fetcher, t0);
  expect(snapshot.feeds.X?.items).toHaveLength(2);
  expect(snapshot.feeds.X?.items[0]).toMatchObject({
    title: 'Anthropic',
    postHandle: 'GergelyOrosz',
    postLikes: 1850,
    postViews: 125000,
  });
  expect(snapshot.feeds.X?.items[1]).toMatchObject({
    title: 'Claude Desktop',
    postHandle: 'ai_builder',
    postArticleTitle: 'Claude Skills 实战：如何拆解复杂 Agent 工作流',
  });

  const parsed = parseTrendSnapshot(snapshot, t0);
  const regular = parsed.candidates.find(c => c.author === '@GergelyOrosz')!;
  const article = parsed.candidates.find(c => c.author === '@ai_builder')!;
  expect(regular.title).toContain('@GergelyOrosz');
  expect(regular.title).toContain('Anthropic shipped a silent client check');
  expect(regular.excerpt).toContain('1.9K 赞');
  expect(regular.relatedSources?.[0]?.url).toBe('https://x.com/GergelyOrosz/status/2137809568381927756');
  expect(article.title).toBe('Claude Skills 实战：如何拆解复杂 Agent 工作流（X 长文 · Claude Desktop）');
  expect(article.shortTitle).toContain('X 长文');
  expect(article.excerpt).toContain('SKILL.md');
});
