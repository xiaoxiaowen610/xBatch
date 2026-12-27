import { describe, expect, it } from 'vitest';
import { SEED_DISCOVER_CANDIDATES, type DiscoverCandidate } from './discover';
import { classifyCandidate, isBenefitTitle, MAIN_CATEGORIES } from './discoverClassification';

function classify(title: string, extra: Partial<DiscoverCandidate> = {}) {
  return classifyCandidate({
    ...SEED_DISCOVER_CANDIDATES[0], title, source: 'RSS', category: 'link', topicTag: '效率工具',
    summary: '', route: 'agent', channels: ['官方更新', 'AI 热点'], ...extra,
  });
}

describe('发现页主分类、内容形式与标签', () => {
  it('个人订阅的路线和旧频道不会压过文章内容，也不将随笔归到模型或官方新闻', () => {
    expect(classify('Sora 视频制作教程')).toMatchObject({ category: 'AI 创作', format: '教程', tags: ['视频'] });
    expect(classify('从零开始搭建 SaaS 产品').category).toBe('独立开发');
    expect(classify('今天读到的随笔', { summary: 'OpenAI · 点击原文核实细节。' }))
      .toEqual({ category: null, format: null, tags: [] });
    expect(classify('Rapid client promptly dispatched securities')).toEqual({ category: null, format: null, tags: [] });
  });

  it('命中多个特征时优先标题中的应用场景，标签去重并最多展示三个', () => {
    expect(classify('Codex MCP Agent 工具', { summary: '用 Agent 帮我做 SEO 和涨粉', topicTag: '绘图' }))
      .toEqual({ category: 'AI 编程', format: '工具', tags: ['MCP', 'Agent', 'Codex'] });
    expect(classify('VPS 建站复盘：我如何从零开始').category).toBe('独立开发');
    expect(classify('让 GPT 帮你写作的提示词')).toMatchObject({ category: 'AI 创作', format: '提示词' });
    expect(classify('X 涨粉复盘：短帖还是长文？', { source: 'X', topicTag: '写作' }))
      .toMatchObject({ category: '内容增长', format: '经验分享' });
    expect(classify('OpenAI 发布 GPT-5')).toMatchObject({ category: 'AI 动态', format: '新闻' });
  });

  it('识别中英文福利资源，免费教程和免费软件仍按实际主题分类', () => {
    for (const title of ['免费额度', '免费领取', '免费 VPS', '免费计划', '赠送 API 额度', '限免福利', 'Free API credits', '免费 Token']) {
      expect(classify(title).category).toBe('福利资源');
    }
    for (const title of ['VPS 免费教程', '免费 AI 绘图软件', 'Free API tutorial', 'Tokens per second']) {
      expect(isBenefitTitle(title)).toBe(false);
    }
  });

  it('标题信息不足时采用真实内容或已有主题，不从平台名称或链接猜测主题', () => {
    expect(classify('demo/render', {
      source: 'GitHub', category: 'opensource', summary: 'GitHub · 近 30 天新建 AI 项目 · 123 星',
      excerpt: 'GitHub · 近 30 天新建 AI 项目 · 123 星 · text-to-video generator',
    })).toMatchObject({ category: 'AI 创作', format: '开源项目', tags: ['视频'] });
    expect(classify('周末计划', { source: 'AIHOT', summary: '线索来源 · OpenAI https://example.org/MCP' }).category).toBeNull();
    expect(classify('实测报告', { topicTag: '建站' }).category).toBe('独立开发');
  });

  it('AIHOT 事件榜可识别行业新闻，明确的教程优先保留原形式', () => {
    expect(classify('HBM4E 进入量产', { source: 'AIHOT', rank: 1 }))
      .toMatchObject({ category: 'AI 动态', format: '新闻', tags: ['硬件'] });
    expect(classify('X 运营指南', { source: 'AIHOT', rank: 2 }))
      .toMatchObject({ category: '内容增长', format: '教程' });
    expect(classify('Claude Code 使用教程').tags).toEqual(['Claude Code']);
  });

  it('内置样例均能归类，福利优先于建站，标签不重复分类与内容形式', () => {
    const rows = SEED_DISCOVER_CANDIDATES.map(classifyCandidate);
    expect(rows.filter(row => row.category === '福利资源').length).toBeGreaterThanOrEqual(2);
    for (const { category, format, tags } of rows) {
      expect(MAIN_CATEGORIES).toContain(category);
      expect(tags).not.toContain(category);
      expect(tags).not.toContain(format);
    }
  });

  it('扩展关键词覆盖 Agent Skills、AI 视频/生图模型、独立开发变现、内容增长串推与深度拆解形式', () => {
    expect(classify('Claude Skills 拆解：稳定复用的 Agent 工程实践')).toMatchObject({
      category: 'AI 编程',
      format: '经验分享',
    });
    expect(classify('Remotion + Luma 自动化短视频工作流')).toMatchObject({
      category: 'AI 创作',
      tags: ['视频'],
    });
    expect(classify('Flux 开源权重生图模型深度评测')).toMatchObject({
      category: 'AI 创作',
      format: '经验分享',
    });
    expect(classify('高转化 X 串推钩子拆解与流量变现心得')).toMatchObject({
      category: '内容增长',
      format: '经验分享',
    });
    expect(classify('New open-weight multimodal benchmark from Mistral')).toMatchObject({
      category: 'AI 动态',
      format: '经验分享',
    });
  });
});
