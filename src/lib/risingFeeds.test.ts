import { describe, expect, it, vi } from 'vitest';
import { buildHotRankList, DEFAULT_FILTERS, isMaterialSurge, recommendationSection, selectDiscoverCandidates, type DiscoverCandidate } from './discover';
import { loadGithubFeed } from './githubFeed';
import { loadHackerNewsRising, loadHuggingFaceTrending, loadProductHuntDaily } from './risingFeeds';
import {
  applyMultiSampleGrowth,
  defaultSubscriptionSettings,
  extractCanonicalEventKey,
  rankForYouCandidates,
  type SignalSampleRecord,
} from './subscription';

describe('实时上升源（HN 飙升、HuggingFace 飙升、GitHub 7 天黑马）与已曝光自动下沉', () => {
  it('Hacker News 飙升抓取 48h AI 讨论与 72h Show HN，过滤无关噪声并按互动流速排序', async () => {
    const now = new Date('2026-12-27T15:00:00.000Z');
    const nowSec = Math.floor(now.getTime() / 1000);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('tags=story')) {
        return Response.json({
          hits: [
            {
              objectID: '101',
              title: 'New local AI Agent framework cuts coding time in half',
              url: 'https://example.org/agent-framework',
              author: 'alice',
              points: 120,
              num_comments: 45,
              created_at_i: nowSec - 2 * 3600,
              _tags: ['story'],
            },
            {
              objectID: '102',
              title: 'Local bakery wins city bread award',
              url: 'https://example.org/bread',
              author: 'baker',
              points: 300,
              num_comments: 90,
              created_at_i: nowSec - 3600,
              _tags: ['story'],
            },
            {
              objectID: '103',
              title: 'DeepSeek model benchmark notes from 2 days ago',
              url: 'https://example.org/deepseek-old',
              author: 'bob',
              points: 90,
              num_comments: 20,
              created_at_i: nowSec - 36 * 3600,
              _tags: ['story'],
            },
          ],
        });
      }
      return Response.json({
        hits: [
          {
            objectID: '201',
            title: 'Show HN: FastComfy – one-click AI video workflow runner',
            url: 'https://github.com/demo/fastcomfy',
            author: 'indiedev',
            points: 65,
            num_comments: 28,
            created_at_i: nowSec - 3600,
            _tags: ['story', 'show_hn'],
          },
        ],
      });
    }));

    const items = await loadHackerNewsRising(now);
    // Irrelevant bread story is filtered out; fresh high-velocity stories lead older slower ones
    expect(items.map((item) => item.id)).toEqual(['hn-101', 'hn-201', 'hn-103']);
    expect(items[0]).toMatchObject({
      source: 'HN',
      signalUnit: '赞',
      signalValue: 120,
    });
    expect(items[0].velocityLabel).toContain('赞/时');
    expect(items[0].relatedSources?.[0]?.url).toBe('https://news.ycombinator.com/item?id=101');
    expect(items[1].category).toBe('opensource');
  });

  it('Hugging Face 飙升榜解析官方 trendingScore 并交错合并热门模型与可试玩 Spaces', async () => {
    const now = new Date('2026-12-27T15:00:00.000Z');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/api/models')) {
        return Response.json([
          {
            id: 'org/FastVideo-7B',
            likes: 1200,
            downloads: 45000,
            trendingScore: 860,
            private: false,
            pipeline_tag: 'text-to-video',
            createdAt: '2026-12-26T10:00:00.000Z',
          },
          {
            id: 'org/PrivateSecret',
            likes: 9999,
            trendingScore: 999,
            private: true,
          },
        ]);
      }
      return Response.json([
        {
          id: 'studio/Flux-Poster-Demo',
          likes: 540,
          trendingScore: 620,
          private: false,
          sdk: 'gradio',
          tags: ['image-generation', 'flux'],
          createdAt: '2026-12-27T08:00:00.000Z',
        },
      ]);
    }));

    const items = await loadHuggingFaceTrending(now);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      source: 'HuggingFace',
      topicTag: '视频制作',
      signalUnit: '飙升',
      signalValue: 860,
      velocityLabel: '🔥 飙升 860',
    });
    expect(items[0].title).toContain('文生视频模型');
    expect(items[1]).toMatchObject({
      source: 'HuggingFace',
      url: 'https://huggingface.co/spaces/studio/Flux-Poster-Demo',
      velocityLabel: '🔥 飙升 620',
    });
  });

  it('GitHub 7 天黑马按每小时涨星速度排序，刚爆火的新仓库排在总星略高但已放缓的老仓库前面', async () => {
    const now = new Date('2026-12-27T15:00:00.000Z');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      items: [
        {
          full_name: 'slow/older-repo',
          html_url: 'https://github.com/slow/older-repo',
          description: 'Older AI CLI',
          stargazers_count: 360,
          created_at: new Date(now.getTime() - 6 * 86_400_000).toISOString(),
          archived: false,
          private: false,
          fork: false,
        },
        {
          full_name: 'fast/dark-horse-agent',
          html_url: 'https://github.com/fast/dark-horse-agent',
          description: 'Brand new AI coding agent',
          stargazers_count: 240,
          created_at: new Date(now.getTime() - 6 * 3_600_000).toISOString(),
          archived: false,
          private: false,
          fork: false,
        },
      ],
    })));

    const repos = await loadGithubFeed('projects', now);
    expect(repos.map((r) => r.title)).toEqual(['fast/dark-horse-agent', 'slow/older-repo']);
    expect(repos[0].velocityLabel).toBe('⚡ 40 ★/h');
    expect(repos[1].velocityLabel).toBe('⚡ 2.5 ★/h');
  });

  it('落盘对比支持排名上升标记；已曝光且无新暴涨的旧热点自动下沉，飙升优先让新黑马排前排', () => {
    const history = new Map<string, SignalSampleRecord>();
    const makeItem = (id: string, over: Partial<DiscoverCandidate> = {}): DiscoverCandidate => ({
      id,
      eventId: id,
      bucket: 'ai_hot',
      channels: ['AI 热点'],
      title: `热点 ${id}`,
      shortTitle: id,
      summary: '摘要',
      angle: '角度',
      query: id,
      url: `https://example.org/${id}`,
      normalizedUrl: `https://example.org/${id}`,
      source: 'AIHOT',
      author: 'AIHOT',
      category: 'link',
      topicTag: '模型',
      publishedLabel: '今天',
      publishedAt: '2026-12-27T12:00:00.000Z',
      dayGroup: '今天',
      fetchedAt: '2026-12-27T13:00:00.000Z',
      signalValue: 50,
      signalUnit: '信号',
      artKind: 'code',
      ...over,
    });

    const staleTop = makeItem('hynix-stale', { rank: 1, heat: 90, signalValue: 90 });
    const risingClimber = makeItem('climber', { rank: 6, heat: 40, signalValue: 40 });

    // First sample: establish baseline
    applyMultiSampleGrowth([staleTop, risingClimber], history);
    // Second sample: hynix unchanged, climber jumps from rank 6 -> rank 2 (+15 signals)
    const [stale2, climber2] = applyMultiSampleGrowth(
      [
        { ...staleTop, rank: 1, signalValue: 90 },
        { ...risingClimber, rank: 2, signalValue: 55 },
      ],
      history,
    );
    expect(stale2.growthLabel).toBe('信号持平');
    expect(climber2.growthLabel).toBe('排名 ↑4 · 较上次+15 信号');

    const freshDarkHorse = makeItem('fresh-hn', {
      source: 'HN',
      signalValue: 180,
      signalUnit: '赞',
      risingScore: 220,
      velocityLabel: '⚡ 45 赞/时',
    });

    // After hynix was already shown twice with no new surge, both '飙升优先' and '今日推荐' push it behind unseen/surging items!
    const seenCounts = { [extractCanonicalEventKey(stale2)]: 2 };
    const risingOrder = selectDiscoverCandidates([stale2, climber2, freshDarkHorse], {
      tab: '全部',
      filters: { ...DEFAULT_FILTERS, sort: '飙升优先' },
      keyword: '',
      mutedIds: new Set(),
      savedMaterials: [],
      recommended: [],
      seenCounts,
      eventKeyOf: extractCanonicalEventKey,
    });
    expect(risingOrder.map((item) => item.id).indexOf('hynix-stale')).toBe(2);

    const recOrder = rankForYouCandidates([stale2, freshDarkHorse, climber2], {
      materials: [],
      drafts: [],
      publications: [],
      entries: {},
      settings: defaultSubscriptionSettings(),
      mutedIds: new Set(),
      seenCounts,
    });
    expect(recOrder.items[0]?.id).not.toBe('hynix-stale');
    expect(recOrder.items[recOrder.items.length - 1]?.id).toBe('hynix-stale');

    // A tiny +1 signal trickle on an already-seen item must NOT defeat exposure decay, while HN rising stories qualify for 今日热点
    expect(isMaterialSurge('较上次+1 信号')).toBe(false);
    expect(isMaterialSurge('排名 ↑4 · 较上次+15 信号')).toBe(true);
    expect(recommendationSection(freshDarkHorse)).toBe('今日热点');
    const tinyBump = { ...stale2, growthLabel: '较上次+1 信号' };
    const afterTinyBump = rankForYouCandidates([tinyBump, freshDarkHorse], {
      materials: [],
      drafts: [],
      publications: [],
      entries: {},
      settings: defaultSubscriptionSettings(),
      mutedIds: new Set(),
      seenCounts: { [extractCanonicalEventKey(tinyBump)]: 1 },
    });
    expect(afterTinyBump.items[0]?.id).toBe('fresh-hn');
  });

  it('Product Hunt 每日新品支持本地 Atom 解析与跨源全网飙升 Top 10 均衡排序', async () => {
    const now = new Date('2026-12-27T12:00:00Z');
    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <id>tag:www.producthunt.com,2005:Post/1384790</id>
          <published>2026-12-27T08:00:00Z</published>
          <link rel="alternate" type="text/html" href="https://www.producthunt.com/products/blood-browser"/>
          <title>Blood Browser</title>
          <author><name>Yahia Bakour</name></author>
          <content type="html">&lt;p&gt;A 26 MB headless AI browser for coding agents&lt;/p&gt;&lt;p&gt;&lt;a href="https://www.producthunt.com/products/blood-browser"&gt;Discussion&lt;/a&gt; | &lt;a href="https://www.producthunt.com/r/p/1384790"&gt;Link&lt;/a&gt;&lt;/p&gt;</content>
        </entry>
      </feed>`;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('__xbatch_rss') && url.includes('producthunt.com')) {
          return new Response(atomXml, { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
        }
        return new Response(null, { status: 404 });
      }),
    );

    const phItems = await loadProductHuntDaily(now);
    expect(phItems).toHaveLength(1);
    expect(phItems[0]).toMatchObject({
      source: 'ProductHunt',
      author: 'Yahia Bakour',
      velocityLabel: '🚀 PH 今日新品',
    });
    expect(phItems[0].title).toContain('Blood Browser');
    expect(phItems[0].summary).toBe('A 26 MB headless AI browser for coding agents');
    expect(phItems[0].summary).not.toContain('Discussion');

    // Cross-source Top 10 board ranks HN / HF / PH by risingScore with sourceLabel & metricLabel
    const top10 = buildHotRankList([
      ...phItems,
      {
        ...phItems[0],
        id: 'hn-top',
        eventId: 'hn-top',
        source: 'HN',
        shortTitle: 'Gemini Safeguards',
        risingScore: 220,
        velocityLabel: '⚡ 50 赞/时',
      },
      {
        ...phItems[0],
        id: 'hf-top',
        eventId: 'hf-top',
        source: 'HuggingFace',
        shortTitle: 'GLM-5.4',
        risingScore: 845,
        velocityLabel: '🔥 飙升 845',
      },
    ]);
    expect(top10.map((entry) => entry.sourceLabel)).toEqual(['HF', 'HN', 'PH']);
    expect(top10[0].metricLabel).toBe('飙升 845');
    expect(top10[1].metricLabel).toBe('50 赞/时');
    expect(top10[2].metricLabel).toBe('PH 今日新品');
  });
});
