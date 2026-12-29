import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BRIEF_CATEGORIES,
  briefToMaterialInput,
  buildBriefDraftContent,
  loadTopicBriefs,
  normalizeBriefCategory,
  parseTopicBriefSnapshot,
  SAMPLE_TOPIC_BRIEFS,
} from './topicBriefs';
import { buildLocalBriefsFromCandidates } from './localTopicBriefs';
import { SEED_DISCOVER_CANDIDATES } from './discover';
import { mapLlmBriefs, generateBriefs, type RawFeedItem } from '../../scripts/generate-briefs.mts';
import { DiscoverPage } from '../pages/DiscoverPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('topicBriefs 数据模型与工具函数', () => {
  it('涵盖用户指定的 7 个核心栏目并支持关键词归一', () => {
    expect([...BRIEF_CATEGORIES]).toEqual([
      '提示词',
      'Agent',
      '工具拆解',
      '热点解读',
      '深度认知',
      '羊毛福利',
      '长文内容',
    ]);
    expect(normalizeBriefCategory('提示词')).toBe('提示词');
    expect(normalizeBriefCategory('AI Agent 工作流')).toBe('Agent');
    expect(normalizeBriefCategory('VPS / Token 福利')).toBe('羊毛福利');
    expect(normalizeBriefCategory('长文专栏')).toBe('长文内容');
    expect(normalizeBriefCategory('未知分类')).toBeNull();
  });

  it('过滤非法链接并保留合规的中文选题简报结构', () => {
    const parsed = parseTopicBriefSnapshot({
      version: 1,
      generatedAt: '2026-12-29T09:00:00.000Z',
      model: 'deepseek-chat',
      briefs: [
        {
          id: 'b-1',
          category: 'Agent',
          title: 'MCP Server 权限边界拆解',
          oneLiner: '多源讨论指向同一痛点：本地 Tool 权限过大。',
          recommendReason: 'X 与 HN 同题爆发，适合写实操 checklist。',
          commonViews: ['最小权限原则是刚需'],
          missingAngles: [{ angle: '缺少中文权限配置模板', starter: '跑本地 MCP 最容易踩的坑：\n\n' }],
          suggestedKind: 'short',
          sources: [
            { title: 'MCP Security Thread', source: 'X', author: '@dev', url: 'https://x.com/dev/status/123456' },
            { title: 'Bad Link', source: 'X', url: 'javascript:alert(1)' },
          ],
          heatScore: 95,
          updatedAt: '2026-12-29T09:00:00.000Z',
        },
        {
          id: 'b-invalid',
          category: 'Agent',
          title: '没有合法出处会被丢弃',
          oneLiner: '无来源',
          recommendReason: '无来源',
          sources: [{ title: 'bad', source: 'X', url: 'ftp://example.com' }],
        },
      ],
    });

    expect(parsed.model).toBe('deepseek-chat');
    expect(parsed.briefs).toHaveLength(1);
    expect(parsed.briefs[0].sources).toHaveLength(1);
    expect(parsed.briefs[0].sources[0].url).toBe('https://x.com/dev/status/123456');

    const draftSeed = buildBriefDraftContent(parsed.briefs[0], 0);
    expect(draftSeed.kind).toBe('short');
    expect(draftSeed.body).toContain('跑本地 MCP 最容易踩的坑');
    expect(draftSeed.body).toContain('https://x.com/dev/status/123456');

    const mat = briefToMaterialInput(parsed.briefs[0]);
    expect(mat.discoverId).toBe('b-1');
    expect(mat.topicTag).toBe('Agent');
    expect(mat.relatedSources).toHaveLength(1);
  });

  it('远端 briefs.json 404 时降级为示例简报并覆盖全部 7 个栏目', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not Found', { status: 404 })));
    const result = await loadTopicBriefs();
    expect(result.status).toBe('unconfigured');
    expect(result.briefs.length).toBe(SAMPLE_TOPIC_BRIEFS.length);
    expect(new Set(result.briefs.map(b => b.category)).size).toBe(7);
  });

  it('未配 LLM Key 时可从实时多源候选自动合成多栏目中文简报并限制 ProductHunt 占比', () => {
    const phExtra = Array.from({ length: 6 }, (_, i) => ({
      ...SEED_DISCOVER_CANDIDATES[0],
      id: `ph-${i}`,
      eventId: `ph-ev-${i}`,
      source: 'ProductHunt' as const,
      title: `Random PH Launch #${i}`,
      url: `https://www.producthunt.com/posts/demo-${i}`,
      normalizedUrl: `https://www.producthunt.com/posts/demo-${i}`,
    }));
    const briefs = buildLocalBriefsFromCandidates([...SEED_DISCOVER_CANDIDATES, ...phExtra]);
    expect(briefs.length).toBeGreaterThanOrEqual(8);
    expect(briefs.filter(b => b.sources[0]?.source === 'ProductHunt').length).toBeLessThanOrEqual(3);
    expect(new Set(briefs.map(b => b.category)).size).toBeGreaterThanOrEqual(4);
    for (const brief of briefs) {
      expect(brief.recommendReason.length).toBeGreaterThan(10);
      expect(brief.missingAngles.length).toBeGreaterThanOrEqual(1);
      expect(brief.sources.length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('generate-briefs 脚本映射与双协议支持', () => {
  const sampleItems: RawFeedItem[] = [
    {
      source: 'X',
      author: '@alice',
      title: 'How I cut Agent token spend by 70%',
      summary: 'Split planner and executor models with strict prompt cache.',
      url: 'https://x.com/alice/status/2001',
      metricLabel: '420 赞',
    },
    {
      source: 'HN',
      title: 'Show HN: Prompt caching benchmarks for coding agents',
      summary: 'Real latency and cost measurements across 3 providers.',
      url: 'https://news.ycombinator.com/item?id=999',
      metricLabel: '310 赞',
    },
  ];

  it('仅回填真实 sourceIndexes 对应 URL，忽略越界索引', () => {
    const rawJson = JSON.stringify({
      briefs: [
        {
          category: 'Agent',
          title: '把 Coding Agent 成本压低 70% 的双模型分工法',
          oneLiner: '规划与执行拆模型 + Prompt Cache 是目前最稳的降本方案。',
          recommendReason: 'X 与 HN 同时出现高赞实测，适合结合自己账单写避坑帖。',
          commonViews: ['全流程用旗舰模型成本太高', '命中 Prompt Cache 能砍掉大半重复输入'],
          missingAngles: [
            { angle: '没人给出一份按任务长度划分的模型路由表', starter: '同样跑一天 Coding Agent，有人花 30 刀有人只花 6 刀：\n\n' },
          ],
          suggestedKind: 'short',
          sourceIndexes: [1, 2, 99],
          heatScore: 93,
        },
      ],
    });
    const snapshot = mapLlmBriefs(rawJson, sampleItems, '2026-12-29T10:00:00.000Z', 'deepseek-chat');

    expect(snapshot.briefs).toHaveLength(1);
    expect(snapshot.briefs[0].sources.map((s) => s.url)).toEqual([
      'https://x.com/alice/status/2001',
      'https://news.ycombinator.com/item?id=999',
    ]);
  });

  it('支持 Gemini 原生接口并返回解析后的快照', async () => {
    const mockFetch = vi.fn(async (url: RequestInfo | URL) => {
      expect(String(url)).toContain('generativelanguage.googleapis.com');
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      briefs: [
                        {
                          category: '提示词',
                          title: 'Coding Agent 降本提示词模板',
                          oneLiner: '把长上下文静态指令固定在系统提示头部，稳定命中缓存。',
                          recommendReason: '可复制、好验证，收藏率高。',
                          commonViews: ['固定前缀才能命中缓存'],
                          missingAngles: [{ angle: '补充中文任务拆分模板', starter: '写提示词前先改这 1 个顺序：\n\n' }],
                          suggestedKind: 'short',
                          sourceIndexes: [1],
                          heatScore: 88,
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const snapshot = await generateBriefs({
      extraItems: sampleItems,
      llm: { apiKey: 'test-key', model: 'gemini-2.5-flash', provider: 'gemini' },
      request: mockFetch as unknown as typeof fetch,
      now: new Date('2026-12-29T10:00:00.000Z'),
    });
    expect(snapshot.model).toBe('gemini-2.5-flash');
    expect(snapshot.briefs).toHaveLength(1);
    expect(snapshot.briefs[0].category).toBe('提示词');
    expect(snapshot.briefs[0].sources[0].url).toBe('https://x.com/alice/status/2001');
  });
});

describe('DiscoverPage 默认中文选题简报与原始信源切换', () => {
  it('开启 autoLoadBriefs 时默认展示 7 栏目中文简报，可按切入角度起草并切换到原始信源', async () => {
    const liveSnapshot = {
      version: 1,
      generatedAt: '2026-12-29T10:00:00.000Z',
      model: 'deepseek-chat',
      briefs: SAMPLE_TOPIC_BRIEFS,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('briefs.json')) {
          return new Response(JSON.stringify(liveSnapshot), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );

    const onDraftBrief = vi.fn(async () => undefined);
    const onCollectBrief = vi.fn(async () => undefined);

    render(
      <DiscoverPage
        autoLoadBriefs
        materials={[]}
        mutedIds={[]}
        onToggleMute={async () => true}
        onCollectCandidate={async () => {
          throw new Error('unused');
        }}
        onCollectBrief={onCollectBrief}
        onOpenXResearch={() => undefined}
        onDraftCandidate={async () => undefined}
        onDraftBrief={onDraftBrief}
        onOpenMerge={() => undefined}
        onImportLink={() => undefined}
        onNewDraft={() => undefined}
        onOpenMaterial={() => undefined}
        onNavigateIdeas={() => undefined}
        onToast={() => undefined}
      />,
    );

    // 默认在中文选题简报视图，加载完成后展示 live 标识和 7 个栏目
    await waitFor(() => expect(screen.getByText(/AI 定时聚合并拆解/)).toBeInTheDocument());
    expect(screen.getByRole('tab', { name: /提示词/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Agent/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /羊毛福利/ })).toBeInTheDocument();

    // 按栏目筛选
    fireEvent.click(screen.getByRole('tab', { name: /提示词/ }));
    expect(screen.getByText(/反套话 System Prompt/)).toBeInTheDocument();

    // 点击「用此角度写」触发 onDraftBrief
    fireEvent.click(screen.getByRole('button', { name: /用此角度写/ }));
    await waitFor(() => expect(onDraftBrief).toHaveBeenCalledTimes(1));

    // 切换到「原始信源」副入口
    fireEvent.click(screen.getByRole('tab', { name: '原始信源' }));
    expect(screen.getByRole('tablist', { name: '发现主分类' })).toBeInTheDocument();
  });
});
