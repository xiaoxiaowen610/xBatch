import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILTERS, SEED_DISCOVER_CANDIDATES, selectDiscoverCandidates,
  type DiscoverCandidate, type DiscoverFilters,
} from './discover';

const now = new Date(2026, 11, 27, 9);
const seeds = SEED_DISCOVER_CANDIDATES.map((item, index) => ({
  ...item, publishedAt: new Date(now.getTime() - index * 60000).toISOString(),
}));

function ids(
  pool: DiscoverCandidate[],
  filters: Partial<DiscoverFilters>,
  overrides: Partial<Parameters<typeof selectDiscoverCandidates>[1]> = {},
) {
  return selectDiscoverCandidates(pool, {
    now, tab: '全部', keyword: '', mutedIds: new Set(), savedMaterials: [], recommended: [],
    ...overrides, filters: { ...DEFAULT_FILTERS, ...filters },
  }).map(item => item.id);
}

describe('发现页高级筛选', () => {
  it('今天按本地零点起算，近 24 小时、3 天和 7 天按实际发布时间滚动，包含边界', () => {
    const pool = [169, 168, 72, 24, 10, 9, 1, -1].map((hours, i) => ({
      ...seeds[i], id: String(hours), publishedAt: new Date(now.getTime() - hours * 3600000).toISOString(),
    }));
    expect(ids(pool, { period: '今天' })).toEqual(['1', '9']);
    expect(ids(pool, { period: '近 24 小时' })).toEqual(['1', '9', '10', '24']);
    expect(ids(pool, { period: '近 3 天' })).toEqual(['1', '9', '10', '24', '72']);
    expect(ids(pool, { period: '近 7 天' })).toEqual(['1', '9', '10', '24', '72', '168']);
  });

  it('同一条聚合线索能按关联出处找到，来源与内容形式、主分类取交集', () => {
    const pool = seeds.filter(item => ['hot-claude-batch', 'hot-markitdown', 'hot-poster-prompt'].includes(item.id));
    expect(ids(pool, { source: 'GitHub', format: '教程' })).toEqual(['hot-claude-batch']);
    expect(ids(pool, { source: 'GitHub', format: '开源项目' })).toEqual(['hot-markitdown']);
    expect(ids(pool, { source: 'AIHOT', format: '提示词' }, { tab: 'AI 创作' })).toEqual(['hot-poster-prompt']);
    expect(ids(pool, { source: 'AIHOT', format: '提示词' }, { tab: 'AI 编程' })).toEqual([]);
  });

  it('区分个人博客和官方 RSS，保留经 AIHOT 找到的 X 原帖', () => {
    const pool: DiscoverCandidate[] = [
      { ...seeds[0], source: 'RSS', channels: [] },
      { ...seeds[1], source: 'RSS', channels: ['官方更新'] },
      { ...seeds[2], source: 'AIHOT', channels: ['X 社区'] },
    ];
    expect(ids(pool, { source: '官方' })).toEqual([pool[1].id]);
    expect(ids(pool, { source: 'RSS' })).toHaveLength(2);
    expect(ids(pool, { source: 'X' })).toEqual([pool[2].id]);
  });

  it('跨源的同一事件或相同规范链接各只显示一次', () => {
    const [a, b, c, d] = seeds;
    expect(ids([a, { ...b, eventId: a.eventId }, { ...c, normalizedUrl: a.normalizedUrl }, d], {})).toEqual([a.id, d.id]);
  });

  it('收藏匹配原线索或规范链接，排除已删素材，忽略的线索仅在已忽略中显示', () => {
    const pool = seeds.slice(0, 4);
    const [a, b, c, d] = pool;
    const stamp = now.toISOString();
    const savedMaterials = pool.map(item => ({
      ...item, id: 'saved-' + item.id, body: '', assetIds: [], createdAt: stamp, updatedAt: stamp,
      ...(item === a && { discoverId: a.id, normalizedUrl: '' }),
      ...(item === c && { deletedAt: stamp }),
    }));
    const state = { savedMaterials, mutedIds: new Set([d.id]) };
    expect(ids(pool, { status: '已收藏' }, state)).toEqual([a.id, b.id]);
    expect(ids(pool, { status: '已忽略' }, state)).toEqual([d.id]);
    expect(ids(pool, {}, state)).not.toContain(d.id);
  });

  it('热度优先按 AIHOT 榜位、讨论信号、GitHub 星标分组，组内按对应指标排序', () => {
    const metrics: Partial<DiscoverCandidate>[] = [
      {}, { signalValue: 20000, signalUnit: '星标' }, { signalValue: 6, signalUnit: '信号' },
      { rank: 2, heat: 40 }, { rank: 1, heat: 2 }, { signalValue: 9, signalUnit: '信号' },
    ];
    const pool = metrics.map((metric, i) => ({ ...seeds[i], id: String(i), heat: undefined, ...metric }));
    expect(ids(pool, { sort: '热度优先' })).toEqual(['4', '3', '5', '2', '1', '0']);
  });

  it('推荐优先在全部中只改变顺序，今日推荐才限制入选范围', () => {
    const [a, b, c, d] = seeds;
    const state = { recommended: [d, b] };
    expect(ids([a, b, c, d], { sort: '推荐优先' }, state)).toEqual([d.id, b.id, a.id, c.id]);
    expect(ids([a, b, c, d], { sort: '推荐优先' }, { ...state, tab: '今日推荐' })).toEqual([d.id, b.id]);
  });
});
