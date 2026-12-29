import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearWorkspace, getMeta, setMeta } from '../lib/db';
import { DISCOVER_TABS, recommendationSection, SEED_DISCOVER_CANDIDATES } from '../lib/discover';
import { ALL_SUBSCRIPTION_SOURCE_IDS, SUBSCRIPTION_META_KEY } from '../lib/subscription';
import { DiscoverPage } from './DiscoverPage';

beforeEach(async () => {
  await clearWorkspace();
  vi.restoreAllMocks();
});

describe('发现页新版一排主分类、三区推荐、卡片标签与高级筛选', () => {
  it('只保留一排 8 个主分类，今日推荐分三区展示，卡片展示形式与标签并支持直接提取正文', async () => {
    const onExtractArticle = vi.fn();
    render(
      <DiscoverPage
        materials={[]}
        mutedIds={[]}
        onToggleMute={vi.fn(async () => false)}
        onCollectCandidate={vi.fn(async () => ({}) as never)}
        onExtractArticle={onExtractArticle}
        onOpenXResearch={vi.fn()}
        onDraftCandidate={vi.fn(async () => {})}
        onOpenMerge={vi.fn()}
        onImportLink={vi.fn()}
        onNewDraft={vi.fn()}
        onOpenMaterial={vi.fn()}
        onNavigateIdeas={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    // 1. 仅存在一排主分类（8 个），不再并存内容路线或旧主题筛选条
    const tablist = screen.getByRole('tablist', { name: '发现主分类' });
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([...DISCOVER_TABS]);
    expect(screen.queryByRole('tablist', { name: '内容路线' })).toBeNull();
    expect(screen.queryByRole('group', { name: '主题筛选' })).toBeNull();

    // 2. 切换查看示例后，「今日推荐」按 今日热点 / 实用干货 / 深度选题 三区分组并展示使用场景副标题
    fireEvent.click(screen.getByRole('button', { name: '查看示例' }));
    expect(screen.getByRole('heading', { name: /今日热点.*适合快速跟进/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /实用干货.*适合直接分享/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /深度选题.*适合晚间研究/ })).toBeInTheDocument();

    // 3. 卡片头部展示内容形式，底部直接支持「提取正文」，点击标签/形式可筛选
    const ossCard = screen.getByText('把网页转成干净的 Markdown，交给 AI 读').closest('article')!;
    expect(within(ossCard).getByRole('button', { name: '· 开源项目' })).toBeInTheDocument();
    const extractBtn = within(ossCard).getByRole('button', { name: '提取正文' });
    fireEvent.click(extractBtn);
    expect(onExtractArticle).toHaveBeenCalledTimes(1);
    expect(onExtractArticle.mock.calls[0][0].id).toBe('hot-markitdown');

    // 点击卡片上的主分类标签可切换到该分类；点击形式筛选则自动切到「全部」展示交集
    fireEvent.click(within(ossCard).getByRole('button', { name: '· 开源项目' }));
    expect(screen.getByRole('tab', { name: '全部' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: '移除筛选 开源项目' })).toBeInTheDocument();
    expect(screen.getByText('把网页转成干净的 Markdown，交给 AI 读')).toBeInTheDocument();
    expect(screen.queryByText('拆解一张日式旅行海报的提示词')).toBeNull();

    // 切换主分类会自动重置旧筛选避免出现意外空结果
    fireEvent.click(screen.getByRole('tab', { name: 'AI 创作' }));
    expect(screen.queryByRole('button', { name: '移除筛选 开源项目' })).toBeNull();
    expect(screen.getByText('拆解一张日式旅行海报的提示词')).toBeInTheDocument();
  });

  it('高级筛选支持按来源/形式/时间/阅读状态/排序组合筛选，信源管理明确区分官方源与个人专栏', async () => {
    await setMeta(
      SUBSCRIPTION_META_KEY,
      JSON.stringify({ pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS }),
    );
    render(
      <DiscoverPage
        materials={[]}
        mutedIds={[]}
        onToggleMute={vi.fn(async () => false)}
        onCollectCandidate={vi.fn(async () => ({}) as never)}
        onOpenXResearch={vi.fn()}
        onDraftCandidate={vi.fn(async () => {})}
        onOpenMerge={vi.fn()}
        onImportLink={vi.fn()}
        onNewDraft={vi.fn()}
        onOpenMaterial={vi.fn()}
        onNavigateIdeas={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    const subBtn = screen.getByRole('button', { name: '信源管理' });
    await waitFor(() => expect(subBtn).toBeEnabled());
    fireEvent.click(subBtn);
    const subDialog = await screen.findByRole('dialog');
    expect(within(subDialog).getByText('Hacker News 飙升')).toBeInTheDocument();
    expect(within(subDialog).getByText('Hugging Face 飙升')).toBeInTheDocument();
    expect(within(subDialog).getByText('GitHub 7 天黑马')).toBeInTheDocument();
    expect(within(subDialog).getByText('官方博客与产品更新')).toBeInTheDocument();
    expect(within(subDialog).getByText('个人博客与深度专栏（不标官方）')).toBeInTheDocument();
    fireEvent.click(within(subDialog).getByRole('button', { name: '完成' }));

    // 查看示例并打开高级筛选：验证新增 HN/HuggingFace 来源与飙升优先排序
    fireEvent.click(screen.getByRole('button', { name: '查看示例' }));
    fireEvent.click(screen.getByRole('button', { name: '高级筛选' }));
    const filterDialog = await screen.findByRole('dialog');
    expect(within(filterDialog).getByRole('option', { name: 'HN' })).toBeInTheDocument();
    expect(within(filterDialog).getByRole('option', { name: 'HuggingFace' })).toBeInTheDocument();
  expect(within(filterDialog).getByRole('option', { name: 'ProductHunt' })).toBeInTheDocument();
    expect(within(filterDialog).getByRole('option', { name: '飙升优先' })).toBeInTheDocument();
    fireEvent.change(within(filterDialog).getByLabelText('信息来源'), { target: { value: '官方' } });
    fireEvent.change(within(filterDialog).getByLabelText('排序方式'), { target: { value: '热度优先' } });
    fireEvent.click(within(filterDialog).getByRole('button', { name: '应用筛选' }));

    expect(screen.getByRole('tab', { name: '全部' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: '移除筛选 官方' })).toBeInTheDocument();
    expect(screen.getByText('Codex 更新后，哪些开发步骤能省下来？')).toBeInTheDocument();

    // 清空筛选后回到正常状态
    fireEvent.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(screen.queryByRole('button', { name: '移除筛选 官方' })).toBeNull();
  });

  it('今日推荐三区划分将热榜新闻归今日热点、教程开源福利归实用干货、多源/深度复盘归深度选题', () => {
    const hotNews = { ...SEED_DISCOVER_CANDIDATES[0], rank: 1, title: 'OpenAI 发布新模型' };
    const toolGuide = SEED_DISCOVER_CANDIDATES.find((c) => c.id === 'hot-markitdown')!;
    const deepEssay = {
      ...SEED_DISCOVER_CANDIDATES[0],
      id: 'deep-1',
      bucket: 'tutorial_prompt' as const,
      heat: undefined,
      category: 'link' as const,
      title: 'Claude Skills 实战复盘与对比',
      aggregatedCount: 3,
    };
    expect(recommendationSection(hotNews)).toBe('今日热点');
    expect(recommendationSection(toolGuide)).toBe('实用干货');
    expect(recommendationSection(deepEssay)).toBe('深度选题');
  });

  it('只看未读开关会持久化保存，换一批轮换候选，不批量写入曝光和已读', async () => {
    await setMeta(
      SUBSCRIPTION_META_KEY,
      JSON.stringify({ pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS.filter((id) => id !== 'hacker_news'), dailyLimit: 4 }),
    );
    const nowSec = Math.floor(Date.now() / 1000);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('tags=story')) {
        return Response.json({
          hits: Array.from({ length: 8 }, (_, idx) => ({
            objectID: `h-${idx}`,
            title: `AI Agent Story ${idx}`,
            url: `https://example.org/hn-${idx}`,
            author: `author-${idx}`,
            points: 100 - idx * 5,
            num_comments: 20,
            created_at_i: nowSec - (idx + 1) * 3600,
            _tags: ['story'],
          })),
        });
      }
      return Response.json({ hits: [] });
    }));

    const first = render(
      <DiscoverPage
        materials={[]}
        mutedIds={[]}
        onToggleMute={vi.fn(async () => false)}
        onCollectCandidate={vi.fn(async () => ({}) as never)}
        onOpenXResearch={vi.fn()}
        onDraftCandidate={vi.fn(async () => {})}
        onOpenMerge={vi.fn()}
        onImportLink={vi.fn()}
        onNewDraft={vi.fn()}
        onOpenMaterial={vi.fn()}
        onNavigateIdeas={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    const updateBtn = screen.getByRole('button', { name: '更新全部' });
    await waitFor(() => expect(updateBtn).toBeEnabled());
    fireEvent.click(updateBtn);
    const stream = screen.getByRole('tabpanel');
    expect(await within(stream).findByText('AI Agent Story 0')).toBeInTheDocument();

    // 点击「换一批」：仅切换批次，无曝光事件不写入阅读历史
    fireEvent.click(screen.getByRole('button', { name: '换一批' }));
    await waitFor(() => expect(within(stream).queryByText('AI Agent Story 0')).toBeNull());
    expect(within(stream).getByText('AI Agent Story 3')).toBeInTheDocument();
    expect(JSON.parse((await getMeta('discoverSeenCounts')) || '{}')).toEqual({});
    expect(JSON.parse((await getMeta('discoverReadEvents')) || '[]')).toEqual([]);

    // 打开「只看未读」并持久化，重挂组件后自动保持开启状态
    fireEvent.click(screen.getByRole('button', { name: '只看未读' }));
    await waitFor(async () => expect(JSON.parse((await getMeta(SUBSCRIPTION_META_KEY)) || '{}').onlyUnread).toBe(true));
    first.unmount();

    render(
      <DiscoverPage
        materials={[]}
        mutedIds={[]}
        onToggleMute={vi.fn(async () => false)}
        onCollectCandidate={vi.fn(async () => ({}) as never)}
        onOpenXResearch={vi.fn()}
        onDraftCandidate={vi.fn(async () => {})}
        onOpenMerge={vi.fn()}
        onImportLink={vi.fn()}
        onNewDraft={vi.fn()}
        onOpenMaterial={vi.fn()}
        onNavigateIdeas={vi.fn()}
        onToast={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByRole('button', { name: '只看未读' })).toHaveAttribute('aria-pressed', 'true'));
  });
});
