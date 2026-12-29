import { expect, it } from 'vitest';
import { makeDraft, makePublication } from '../test/fixtures';
import type { Material } from '../types';
import { buildHotRankList, type DiscoverCandidate } from './discover';
import { hasTerm, normalizeText, parseActions, parseProfile } from './recommendationProfile';
import { postKey, localEntry } from './routine';
import { defaultSubscriptionSettings, extractCanonicalEventKey, parseSubscriptionSettings, rankForYouCandidates,
  type PersonalizationContext } from './subscription';
import { similarityIndex } from './textSimilarity';

const now = new Date('2026-12-29T00:00:00Z');
const at = now.toISOString();
function candidate(id: string, title: string, extra?: Partial<DiscoverCandidate>): DiscoverCandidate {
  const url = 'https://example.org/' + id;
  return { id, eventId: id, url, normalizedUrl: url, title, shortTitle: title, summary: '', query: '', angle: '',
    source: 'HN', author: 'author', category: 'link', artKind: 'code', channels: ['AI 热点'], bucket: 'ai_hot',
    fetchedAt: at, publishedLabel: '刚刚', dayGroup: '今天', topicTag: 'AI 编程', ...extra };
}
const rank = (pool: DiscoverCandidate[], options: Partial<PersonalizationContext> = {}) =>
  rankForYouCandidates(pool, {
    mode: 'live', now, materials: [], drafts: [], publications: [], entries: {}, settings: defaultSubscriptionSettings(),
    mutedIds: new Set(), ...options,
  });

it('跨中英文匹配同义词，TF-IDF 使用词频和文档频率，空文档安全，支持替换编码器', () => {
  const compare = similarityIndex(['Agent workflows', '智能体工作流', '无关短语', '', '智能体工具'].map(normalizeText));
  expect(compare(0, 1)).toBeCloseTo(1);
  expect(compare(1, 4)).toBeGreaterThan(compare(1, 2));
  expect(compare(3, 3)).toBe(0);
  expect(hasTerm('storage', 'rag')).toBe(false);
  expect(normalizeText('Vibe-Coding')).toBe(normalizeText('氛围编程'));
  const custom = similarityIndex(['a', 'b'], docs => docs.map(() => new Map([['x', 4]])));
  expect(custom(0, 1)).toBe(1);
});

it('新用户优先看到可复现的 MCP 教程，分值可核对，公共榜仍按热度排序', () => {
  const pool = [candidate('chip', 'NVIDIA GPU financing', { risingScore: 5000 }),
    candidate('tutorial', 'FastAPI Model Context Protocol tutorial', { risingScore: 35 })];
  const { top } = rank(pool);
  expect(top[0].id).toBe('tutorial');
  expect(top[0].recommendReason).toContain('Agent 与自动化');
  const { score, content, behavior, practical, momentum, freshness, penalty } = top[0].recommendation!;
  expect(behavior).toBe(0);
  expect(practical).toBe(20);
  expect(score).toBe(content + behavior + practical + momentum + freshness - penalty);
  expect(buildHotRankList(pool)[0].candidateId).toBe('chip');
  expect(pool[0].recommendation).toBeUndefined();
});

it('新闻中提到 agents 不会直接命中 Agent 方向，智能体与工具调用仍能匹配', () => {
  const { top } = rank([candidate('news', 'International news', {
    source: 'Bluesky', topicTag: '效率工具', excerpt: 'Foreign agents were sent overseas.',
  }), candidate('agent', 'Browser agents'), candidate('cn', '智能体入门')]);
  expect(top.at(-1)?.id).toBe('news');
  expect(top.at(-1)?.recommendation?.content).toBeLessThan(10);
  expect(top.slice(0, 2).every(c => c.recommendation?.focus === 'Agent 与自动化')).toBe(true);
});

it('个人榜按 X 样本 ID 合并话题，同一事件不能通过别名重新出现', () => {
  const pool = ['Claude Code', 'Codex', 'GitHub'].map((title, i) => candidate(String(i), title, {
    source: 'X', url: 'https://x.com/search?q=' + i, relatedSources: [{
      author: 'Tech Twitter', source: 'X', title: '样本', url: 'https://x.com/i/status/123456',
    }],
  }));
  expect(rank(pool).top.map(c => c.shortTitle)).toEqual(['Claude Code / Codex / GitHub']);
  expect(rank(pool, { mutedIds: new Set(['1']) }).top).toHaveLength(0);
  expect(rank(pool, { onlyUnread: true, readKeys: new Set([extractCanonicalEventKey(pool[1])]) }).top).toHaveLength(0);
});

it('额外关注词优先，屏蔽词与零权重连探索位也会排除，旧偏好和损坏记录可安全读取', () => {
  const settings = parseSubscriptionSettings(JSON.stringify({ interests: {
    weights: { coding: -1, agents: 120 }, keywords: ['陶瓷', 123, '融资'], blocked: ['融资'],
  } }));
  expect(settings.interests?.weights).toMatchObject({ coding: 0, agents: 100, indie: 75 });
  const pool = [candidate('code', 'Codex'), candidate('clay', '陶瓷外壳'), candidate('fund', '融资'), candidate('web', 'Vue')];
  expect(rank(pool, { settings }).top.map(c => c.id)).toEqual(['clay', 'web']);
  expect(parseProfile(parseSubscriptionSettings('{}').interests).weights.coding).toBe(100);
  expect(parseActions('[null, {"kind":"read"}]')).toEqual([]);
});

it('同题研究比阅读影响更大，影响随时间递减，同一链接不会给自己加分', () => {
  const item = candidate('guide', 'Codex 教程');
  const activity = { kind: 'research' as const, key: 'other', title: 'Claude Code', topic: 'AI 编程', at };
  const score = (opts: Partial<PersonalizationContext>) => rank([item], opts).top[0].recommendation!;
  const recent = score({ actions: [activity] });
  expect(recent.behavior).toBeGreaterThan(score({ actions: [{ ...activity, kind: 'read' }] }).behavior);
  expect(recent.behavior).toBe(2 * score({ actions: [activity], now: new Date(now.getTime() + 30 * 86400000) }).behavior);
  expect(score({ actions: [{ ...activity, key: item.normalizedUrl }] }).behavior).toBe(0);
  expect(score({ readKeys: new Set([extractCanonicalEventKey(item)]) }).penalty).toBe(18);
});

it('利用已提取正文学习新兴趣，删除素材后不再使用，重复稿件降权并结合发帖表现', () => {
  const material: Material = { id: 'm', title: '笔记', body: '', author: '', topicTag: '', category: 'link', assetIds: [],
    source: 'X', url: 'https://x.com/i/status/1', normalizedUrl: 'https://x.com/i/status/1', createdAt: at, updatedAt: at,
    article: { title: '原帖', markdown: '海岛微缩景观建模', url: 'https://x.com/i/status/1', fetchedAt: at } };
  const item = candidate('scene', '微缩景观建模教程');
  const get = (opts: Partial<PersonalizationContext>) => rank([item], opts).top[0].recommendation!;
  expect(get({ materials: [material] }).behavior).toBeGreaterThan(0);
  expect(get({ materials: [{ ...material, deletedAt: at }] }).behavior).toBe(0);
  const draft = makeDraft({ title: item.title, body: '我的步骤', updatedAt: at });
  const pub = makePublication(draft, { publishedAt: at });
  const key = postKey(draft.id);
  const entries = { [key]: localEntry(key, { samples: [{ measured: at, bookmarks: 10 }] }) };
  expect(get({ drafts: [draft] }).penalty).toBeGreaterThan(0);
  expect(get({ publications: [pub], entries }).behavior).toBeGreaterThan(get({ publications: [pub] }).behavior);
});

it('给有价值的新方向留出两席，去掉屏蔽来源、已忽略与到期福利，负反馈会降权', () => {
  const core = Array.from({ length: 11 }, (_, i) => candidate('core' + i, 'Codex tutorial ' + i, { risingScore: 200 }));
  const pool = [...core, candidate('video', '视频教程'), candidate('web', 'Vue 教程'),
    candidate('mute', 'Agent 工作流'), candidate('block', 'MCP', { author: 'skip' }),
    candidate('old', 'SaaS', { category: 'benefit', benefit: { expiresAt: '2025-01-01', officialUrl: '',
      regionAccount: '', costRenewal: '', claimLimit: '', verifiedAt: '' } })];
  const settings = { ...defaultSubscriptionSettings(), interests: parseProfile(), blockedAuthors: ['skip'], dailyLimit: 24 };
  const { top, items } = rank(pool, { settings, mutedIds: new Set(['mute']) });
  expect(top).toHaveLength(10);
  expect(items).toHaveLength(13);
  expect(top.filter(c => c.recommendation?.exploration).map(c => c.id)).toEqual(['video', 'web']);
  settings.ignoreFeedback.prev = { reason: '不感兴趣', topicTag: 'AI 编程', title: 'Codex CLI', createdAt: at };
  expect(rank(core, { settings }).top[0].recommendation!.score).toBeLessThan(top[0].recommendation!.score);
});

it('Agent、提示词与 AI 热点新闻优先于 Product Hunt，且限制 Product Hunt 不刷屏', () => {
  const phLaunches = Array.from({ length: 8 }, (_, i) => candidate('ph-' + i, `Toolify ${i}：AI productivity SaaS`, {
    source: 'ProductHunt',
    bucket: 'coding_tools',
    risingScore: 48 - i * 2,
    topicTag: '建站',
  }));
  const priorityItems = [
    candidate('agent-item', 'Claude Skills 多 Agent 自动化工作流实战', { source: 'GitHub', category: 'opensource', risingScore: 80 }),
    candidate('prompt-item', 'System Prompt 提示词工程完整模板', { source: 'HN', category: 'prompt', risingScore: 70 }),
    candidate('news-item', 'OpenAI 发布新一代推理大模型', { source: 'AIHOT', rank: 1, heat: 95 }),
    candidate('hn-item', 'DeepSeek 开源模型基准评测', { source: 'HN', risingScore: 90 }),
    candidate('official-item', 'Anthropic 官方更新 Claude Code 子代理能力', { source: '官方', risingScore: 75 }),
    candidate('hf-item', 'Qwen 新开源视觉模型上线 HuggingFace', { source: 'HuggingFace', risingScore: 85 }),
    candidate('gh-item', '开源 MCP Server 调试工具集', { source: 'GitHub', category: 'opensource', risingScore: 65 }),
    candidate('aihot-2', 'Gemini 新多模态接口更新', { source: 'AIHOT', rank: 2, heat: 88 }),
    candidate('aihot-3', 'Claude 长上下文提示词实战指南', { source: 'AIHOT', rank: 3, heat: 84 }),
    candidate('hn-2', 'LangGraph 生产级智能体踩坑复盘', { source: 'HN', risingScore: 60 }),
  ];
  const settings = { ...defaultSubscriptionSettings(), interests: parseProfile(), dailyLimit: 12 };
  const { items, top } = rank([...phLaunches, ...priorityItems], { settings });
  expect(items.slice(0, 5).map(c => c.source)).not.toContain('ProductHunt');
  expect(top.filter(c => c.source === 'ProductHunt').length).toBeLessThanOrEqual(1);
  expect(items.filter(c => c.source === 'ProductHunt').length).toBeLessThanOrEqual(2);
  // Bare English "prompt" in non-tech news must not false-match Prompts interest.
  const generic = rank([candidate('non-tech', 'Storm prompts city response', { source: 'Bluesky', topicTag: '效率工具' })]).top[0];
  expect(generic.recommendation?.focus).not.toBe('提示词与工程');
});
