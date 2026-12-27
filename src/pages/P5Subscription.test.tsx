import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearWorkspace } from '../lib/db';
import { loadGithubFeed } from '../lib/githubFeed';
import { localEntry, postKey } from '../lib/routine';
import { DEFAULT_FILTERS, selectDiscoverCandidates, type DiscoverTab } from '../lib/discover';
import {
  aggregateDiscoverEvents,
  applyMultiSampleGrowth,
  DEFAULT_OFFICIAL_RSS_FEEDS,
  defaultSubscriptionSettings,
  loadOfficialRssFeeds,
  parseSyndicationXml,
  rankForYouCandidates,
  type SignalSampleRecord,
} from '../lib/subscription';
import { makeDraft, makePublication } from '../test/fixtures';
import type { Material } from '../types';
import { DiscoverPage } from './DiscoverPage';

beforeEach(async () => {
  await clearWorkspace();
  vi.restoreAllMocks();
});

describe('P5 多信源自动发现、同事件聚合、失败隔离与 T09-04 偏好排序', () => {
  it('GitHub 开源与官方版本拉取过滤私有/归档/预发布与超期旧版本，RSS/Atom 解析排除预发布与过期旧闻', async () => {
    const now = new Date('2026-12-27T04:00:00.000Z');
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('search/repositories')) {
        return Response.json({
          items: [
            {
              full_name: 'acme/agent-cli',
              html_url: 'https://github.com/acme/agent-cli',
              description: 'Fast AI coding agent CLI',
              stargazers_count: 320,
              created_at: '2026-12-26T10:00:00.000Z',
              archived: false,
              private: false,
              fork: false,
            },
            // Fork & >30d stale items must be ignored
            {
              full_name: 'acme/old-fork',
              html_url: 'https://github.com/acme/old-fork',
              stargazers_count: 999,
              created_at: '2026-10-01T00:00:00.000Z',
              archived: false,
              private: false,
              fork: true,
            },
          ],
        });
      }
      if (url.includes('openai/codex/releases/latest')) {
        return Response.json({
          tag_name: 'rust-v0.2.1',
          html_url: 'https://github.com/openai/codex/releases/tag/rust-v0.2.1',
          published_at: '2026-12-27T01:00:00.000Z',
          body: 'Added workspace sandbox isolation',
          draft: false,
          prerelease: false,
        });
      }
      // Prerelease must be excluded
      return Response.json({
        tag_name: 'v1.1.0-beta.1',
        html_url: 'https://github.com/anthropics/claude-code/releases/tag/v1.1.0-beta.1',
        published_at: '2026-12-27T01:00:00.000Z',
        draft: false,
        prerelease: true,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const projects = await loadGithubFeed('projects', now);
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({
      title: 'acme/agent-cli',
      topicTag: 'AI 编程',
      signalValue: 320,
      signalUnit: '星标',
    });

    const releases = await loadGithubFeed('releases', now);
    expect(releases).toHaveLength(1);
    expect(releases[0]?.title).toBe('Codex v0.2.1');

    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <title>OpenAI Codex 0.2.1 正式发布说明</title>
          <link>https://openai.com/news/codex-0-2-1</link>
          <pubDate>Sun, 27 Dec 2026 02:00:00 GMT</pubDate>
          <description>&lt;p&gt;支持更快的沙箱批量执行&lt;/p&gt;</description>
        </item>
        <item>
          <title>Codex 0.3.0-alpha.1 Prerelease</title>
          <link>https://openai.com/news/codex-alpha</link>
          <pubDate>Sun, 27 Dec 2026 02:00:00 GMT</pubDate>
        </item>
        <item>
          <title>去年旧闻不得伪装成今日更新</title>
          <link>https://openai.com/news/old-2025</link>
          <pubDate>Wed, 01 Jan 2025 00:00:00 GMT</pubDate>
        </item>
      </channel></rss>`;

    const rssItems = parseSyndicationXml(
      rssXml,
      { id: 'rss-openai', name: 'OpenAI News', author: 'OpenAI', url: 'https://openai.com/news/rss.xml' },
      now,
    );
    expect(rssItems).toHaveLength(1);
    expect(rssItems[0]?.title).toBe('OpenAI Codex 0.2.1 正式发布说明');
    expect(rssItems[0]?.excerpt).toBe('支持更快的沙箱批量执行');

    // T05-03: Same release reported by Official Release + Official RSS aggregates into 1 event with primary Official Release & unfolded relatedSources!
    const aggregated = aggregateDiscoverEvents([...rssItems, ...releases]);
    expect(aggregated).toHaveLength(1);
    expect(aggregated[0]?.source).toBe('官方');
    expect(aggregated[0]?.aggregatedCount).toBe(2);
    expect(aggregated[0]?.relatedSources?.map((s) => s.url)).toContain('https://openai.com/news/codex-0-2-1');
  });

  it('T05-02 首次采样不显示增长速度，第二次采样才显示真实增量；单源中断不影响其他信源与人工导入', async () => {
    const history = new Map<string, SignalSampleRecord>();
    const firstPass = applyMultiSampleGrowth(
      [
        {
          id: 'github-project-acme/agent-cli',
          eventId: 'github-project-acme/agent-cli',
          bucket: 'github_oss',
          channels: ['开源项目'],
          title: 'acme/agent-cli',
          shortTitle: 'acme/agent-cli',
          summary: 'GitHub 项目',
          angle: '实测',
          query: 'acme/agent-cli',
          url: 'https://github.com/acme/agent-cli',
          normalizedUrl: 'https://github.com/acme/agent-cli',
          source: 'GitHub',
          author: 'acme',
          category: 'opensource',
          topicTag: 'AI 编程',
          publishedLabel: '今天',
          dayGroup: '今天',
          fetchedAt: '2026-12-27T01:00:00.000Z',
          signalValue: 300,
          signalUnit: '星标',
          artKind: 'github',
        },
      ],
      history,
    );
    expect(firstPass[0]?.growthLabel).toBeUndefined();

    const secondPass = applyMultiSampleGrowth(
      [{ ...firstPass[0]!, signalValue: 318 }],
      history,
    );
    expect(secondPass[0]?.growthLabel).toBe('较上次+18 星标');

    // UI test: AIHOT fails (503), Official Releases succeeds -> UI displays Official Release candidate AND keeps manual import working!
    let releaseCalls = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('__xbatch_aihot')) return new Response(null, { status: 503 });
      if (url.includes('openai/codex/releases/latest')) {
        releaseCalls += 1;
        return Response.json({
          tag_name: 'v0.9.0',
          html_url: 'https://github.com/openai/codex/releases/tag/v0.9.0',
          published_at: new Date().toISOString(),
          body: 'CLI release notes',
          draft: false,
          prerelease: false,
        });
      }
      if (url.includes('search/repositories')) {
        return Response.json({
          items: [
            {
              full_name: 'demo/cli-agent',
              html_url: 'https://github.com/demo/cli-agent',
              description: 'Agent coding workflow',
              stargazers_count: 100 + releaseCalls * 15,
              created_at: new Date().toISOString(),
              archived: false,
              private: false,
              fork: false,
            },
          ],
        });
      }
      return new Response(null, { status: 404 });
    }));
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

    const onImport = vi.fn();
    render(
      <DiscoverPage
        materials={[]}
        mutedIds={[]}
        onToggleMute={vi.fn()}
        onCollectCandidate={vi.fn()}
        onOpenXResearch={vi.fn()}
        onDraftCandidate={vi.fn()}
        onOpenMerge={vi.fn()}
        onImportLink={onImport}
        onNewDraft={vi.fn()}
        onOpenMaterial={vi.fn()}
        onNavigateIdeas={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    const manager = screen.getByRole('button', { name: '信源管理' });
    await waitFor(() => expect(manager).toBeEnabled());
    fireEvent.click(manager);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '暂停 官方与自定义 RSS' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '暂停 Hacker News 飙升' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '暂停 Hugging Face 飙升' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '暂停 Product Hunt 每日新品' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '同步全部启用源' }));

    await waitFor(() => expect(within(dialog).getAllByText(/1 条可用/).length).toBeGreaterThanOrEqual(2));
    // Refresh GitHub projects a second time -> multi-sample growth appears!
    fireEvent.click(within(dialog).getByRole('button', { name: '刷新 GitHub 7 天黑马' }));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '刷新 GitHub 7 天黑马' })).toBeEnabled());
    expect(releaseCalls).toBeGreaterThanOrEqual(1);
    fireEvent.click(within(dialog).getByRole('button', { name: '完成' }));

    const stream = screen.getByRole('tabpanel');
    expect(await within(stream).findByText('Codex v0.9.0')).toBeInTheDocument();
    expect(within(stream).getByText('demo/cli-agent')).toBeInTheDocument();
    expect(within(stream).getByText('较上次+15 星标')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('AIHOT');
    fireEvent.click(screen.getByRole('button', { name: '导入链接' }));
    expect(onImport).toHaveBeenCalledOnce();
  });

  it('T09-04 样本满 3 条后结合收藏、待答问题与 24h 高收藏表现重排「为你推荐」，并支持一键恢复默认配比', () => {
    const candidates = [
      {
        id: 'c-general',
        eventId: 'evt-general',
        bucket: 'ai_hot' as const,
        channels: ['AI 热点' as const],
        title: '通用行业快讯',
        shortTitle: '通用行业快讯',
        summary: '普通动态',
        angle: '观察',
        query: '快讯',
        url: 'https://example.com/news-1',
        normalizedUrl: 'https://example.com/news-1',
        source: 'AIHOT' as const,
        author: '媒体',
        category: 'link' as const,
        topicTag: '效率工具' as const,
        publishedLabel: '昨天',
        dayGroup: '昨天' as const,
        fetchedAt: '2026-12-27T01:00:00.000Z',
        artKind: 'code' as const,
      },
      {
        id: 'c-video',
        eventId: 'evt-video',
        bucket: 'tutorial_prompt' as const,
        channels: ['实用教程' as const],
        title: '视频角色一致性新实测方法',
        shortTitle: '视频角色一致性',
        summary: '分镜对照',
        angle: '三帧拼接',
        query: '视频一致性',
        url: 'https://example.com/video-guide',
        normalizedUrl: 'https://example.com/video-guide',
        source: '官方' as const,
        author: '工作室',
        category: 'tutorial' as const,
        topicTag: '视频制作' as const,
        publishedLabel: '今天',
        dayGroup: '今天' as const,
        fetchedAt: '2026-12-27T01:00:00.000Z',
        artKind: 'video_consistency' as const,
      },
    ];

    // Insufficient samples (<3) -> preserves initial order
    const cold = rankForYouCandidates(candidates, {
      materials: [],
      drafts: [],
      publications: [],
      entries: {},
      settings: defaultSubscriptionSettings(),
      mutedIds: new Set(),
    });
    expect(cold.isPersonalized).toBe(false);
    expect(cold.items[0]?.id).toBe('c-general');

    // >=3 samples favoring 视频制作 with unanswered questions & high bookmarks -> promotes c-video to #1 with explicit reason
    const mat: Material = {
      id: crypto.randomUUID(),
      title: '分镜素材',
      body: '记录',
      url: 'https://example.com/m1',
      normalizedUrl: 'https://example.com/m1',
      source: 'X',
      author: '@creator',
      category: 'tutorial',
      topicTag: '视频制作',
      assetIds: [],
      xResearch: {
        query: '视频分镜',
        postUrls: [],
        unansweredQuestions: '多机位切镜怎么不崩脸？',
        personalNote: '',
        updatedAt: '2026-12-26T00:00:00.000Z',
      },
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
    };
    const draft = makeDraft({ topic: '视频制作', body: '分镜第一版测试' });
    const pub = makePublication(draft, { topic: '视频制作' });
    const entries = {
      [postKey(draft.id)]: localEntry(postKey(draft.id), {
        samples: [{ measured: '2026-12-27T00:00:00.000Z', bookmarks: 12, replies: 4 }],
      }),
    };

    const personalized = rankForYouCandidates(candidates, {
      materials: [mat],
      drafts: [draft],
      publications: [pub],
      entries,
      settings: defaultSubscriptionSettings(),
      mutedIds: new Set(),
    });
    expect(personalized.isPersonalized).toBe(true);
    expect(personalized.items[0]?.id).toBe('c-video');
    expect(personalized.items[0]?.recommendReason).toContain('同类「视频制作」帖收藏/讨论表现好');
    expect(personalized.items[0]?.recommendReason).toContain('待答读者问题');

    // Resetting personalizedOrder -> false restores initial default order
    const reset = rankForYouCandidates(candidates, {
      materials: [mat],
      drafts: [draft],
      publications: [pub],
      entries,
      settings: { ...defaultSubscriptionSettings(), personalizedOrder: false },
      mutedIds: new Set(),
    });
    expect(reset.isPersonalized).toBe(false);
    expect(reset.items[0]?.id).toBe('c-general');
  });

  it('内置 17 个精选 RSS/Atom 源，拉取时按各源轮询交错合并避免单一高频站点霸屏', async () => {
    expect(DEFAULT_OFFICIAL_RSS_FEEDS).toHaveLength(17);
    expect(DEFAULT_OFFICIAL_RSS_FEEDS.map((f) => f.id)).toEqual([
      'rss-openai',
      'rss-claude',
      'rss-google-ai',
      'rss-deepmind',
      'rss-simonw',
      'rss-hamel',
      'rss-github-ai',
      'rss-huggingface',
      'rss-latent-space',
      'rss-ahead-of-ai',
      'rss-comfy',
      'rss-replit',
      'rss-vercel',
      'rss-cloudflare-ai',
      'rss-levelsio',
      'rss-ruanyifeng',
      'rss-lenny',
    ]);
    // 四条路线都至少有内置源；DeepMind 不预设路线，按标题关键词自动归类（Veo 归视频）
    for (const route of ['agent', 'video', 'indie', 'growth'] as const) {
      expect(DEFAULT_OFFICIAL_RSS_FEEDS.some((f) => f.route === route)).toBe(true);
    }

    const now = new Date('2026-12-27T08:00:00.000Z');
    vi.stubGlobal('fetch', vi.fn(async (rawUrl: string) => {
      const target = rawUrl.startsWith('/__xbatch_rss?url=')
        ? decodeURIComponent(rawUrl.slice('/__xbatch_rss?url='.length))
        : rawUrl;
      if (target.includes('openai.com')) {
        return new Response(
          `<rss version="2.0"><channel>
            <item><title>OpenAI Update 1</title><link>https://openai.com/news/u1</link><pubDate>Sun, 27 Dec 2026 04:00:00 GMT</pubDate></item>
            <item><title>OpenAI Update 2</title><link>https://openai.com/news/u2</link><pubDate>Sun, 27 Dec 2026 03:00:00 GMT</pubDate></item>
          </channel></rss>`,
          { status: 200 },
        );
      }
      if (target.includes('simonwillison.net')) {
        return new Response(
          `<feed xmlns="http://www.w3.org/2005/Atom">
            <entry><title>Simon Hands-on MCP</title><link href="https://simonwillison.net/2026/Dec/27/mcp/"/><updated>2026-12-27T05:00:00Z</updated></entry>
          </feed>`,
          { status: 200 },
        );
      }
      return new Response('<rss version="2.0"><channel></channel></rss>', { status: 200 });
    }));

    const items = await loadOfficialRssFeeds([], now);
    expect(items.map((item) => item.title)).toEqual([
      'OpenAI Update 1',
      'Simon Hands-on MCP',
      'OpenAI Update 2',
    ]);
  });

  it('按实际内容匹配唯一主分类，手动分类与全部不受推荐配额限制', () => {
    const mk = (id: string, title: string, over: Record<string, unknown> = {}) => ({
      id,
      eventId: id,
      bucket: 'ai_hot' as const,
      channels: ['AI 热点' as const],
      title,
      shortTitle: title,
      summary: '',
      angle: '',
      query: title,
      url: `https://example.com/${id}`,
      normalizedUrl: `https://example.com/${id}`,
      source: 'RSS' as const,
      author: 'a',
      category: 'link' as const,
      topicTag: '效率工具' as const,
      publishedLabel: '今天',
      dayGroup: '今天' as const,
      fetchedAt: '2026-12-27T01:00:00.000Z',
      artKind: 'code' as const,
      ...over,
    });
    const pool = [
      mk('a', 'Claude Code Skills 拆解'),
      mk('b', 'Veo 3 镜头一致性工作流', { route: 'agent' }),
      mk('c', '我的 SaaS 如何三个月做到 MRR 1 万', { route: 'indie' }),
      mk('d', 'How we grew newsletter audience'),
      mk('e', '一篇没有关键词的文章', { topicTag: '视频制作' as const }),
      ...Array.from({ length: 15 }, (_, i) => mk(`x${i}`, `Agent 工具更新 ${i}`, { bucket: 'ai_hot' as const })),
    ];
    const recommended = rankForYouCandidates(pool, {
      settings: defaultSubscriptionSettings(), entries: {}, mutedIds: new Set(), drafts: [], publications: [], materials: [],
    }).items;
    const list = (tab: DiscoverTab, ignored: string[] = []) => selectDiscoverCandidates(pool, {
      tab, filters: { ...DEFAULT_FILTERS, sort: '推荐优先' }, recommended,
      mutedIds: new Set(ignored), savedMaterials: [], keyword: '',
    }).map(item => item.id);
    expect(list('今日推荐')).toHaveLength(3);
    expect(list('全部')).toHaveLength(20);
    expect(list('AI 编程')).toHaveLength(16);
    expect(list('AI 创作')).toEqual(['b', 'e']);
    expect(list('独立开发')).toEqual(['c']);
    expect(list('内容增长')).toEqual(['d']);
    expect(list('AI 创作', ['b'])).toEqual(['e']);
  });
});
