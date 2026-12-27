import { expect, it, vi } from 'vitest';
import { mapAihotFeed } from './aihot';
import { loadGithubFeed } from './githubFeed';
import { DEFAULT_OFFICIAL_RSS_FEEDS, parseSyndicationXml } from './subscription';

const now = new Date('2026-12-27T12:00:00Z');
const publishedAt = '2026-12-26T10:00:00.000Z';
const updated = now.toISOString();
const atom = (title: string, url = 'https://example.org/post') =>
  `<feed><entry><title>${title}</title><link href="${url}"/>
    <published>${publishedAt}</published><updated>${updated}</updated></entry></feed>`;
const personal = DEFAULT_OFFICIAL_RSS_FEEDS.find(s => s.id === 'rss-simonw')!;
const custom = { id: 'custom-0', author: '其他博客', name: '其他博客', url: 'https://example.org/feed' };

it('个人与自定义源不冒充官方或热点，Atom 优先保留发布时间，避免英文子串误打编程标签', () => {
  for (const source of [personal, custom]) {
    const [item] = parseSyndicationXml(atom('Rapid feedback with clients'), source, now);
    expect(item).toMatchObject({ source: 'RSS', channels: [], publishedAt, fetchedAt: updated });
    expect(item.topicTag).not.toBe('AI 编程');
    expect([item.excerpt, item.summary, item.angle].join(' ')).not.toContain('官方');
  }
  const official = DEFAULT_OFFICIAL_RSS_FEEDS.find(s => s.id === 'rss-openai')!;
  const [news] = parseSyndicationXml(atom('OpenAI 发布模型更新'), official, now);
  expect(news.channels).toContain('官方更新');
  expect(news.source).toBe('RSS');
});

it('RSS 保留原始 X 来源，题材优先于订阅路线，免费教程和可领取的福利分别入库', () => {
  const [guide] = parseSyndicationXml(atom('Sora API 视频制作免费教程', 'https://x.com/demo/status/1'), personal, now);
  expect(guide).toMatchObject({ route: 'agent', topicTag: '视频制作', category: 'tutorial', bucket: 'tutorial_prompt' });
  expect(guide.channels).toContain('X 社区');
  expect(guide.benefit).toBeUndefined();
  const [offer] = parseSyndicationXml(atom('免费 Token 限量领取'), custom, now);
  expect(offer).toMatchObject({ category: 'benefit', bucket: 'benefit', benefit: { verifiedAt: '', expiresAt: '' } });
});

it('AIHOT 有原始发布时间时优先使用，热榜仅提供最新进展时按更新时间标注', () => {
  const [hot, offer] = mapAihotFeed({
    hot: [{ id: 'hot', rank: 1, title: 'Respond promptly', latestAt: updated, links: { original: 'https://example.org/1' } }],
    selected: [{
      id: 'offer', title: 'Free API credits', latestAt: updated, publishedAt,
      links: { original: 'https://twitter.com/demo/status/1' },
    }],
    fetchedAt: now.getTime(), expiresAt: now.getTime() + 60_000,
  }, now);
  expect(hot).toMatchObject({ publishedAt: updated, category: 'link', publishedLabel: expect.stringMatching(/^更新 /) });
  expect(offer).toMatchObject({ publishedAt, category: 'benefit', bucket: 'benefit', benefit: { verifiedAt: '' } });
  expect(offer.channels).toContain('X 社区');
});

it('GitHub 新项目与官方版本分别保留创建时间和实际发布时间', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('search/repositories')) return Response.json({ items: [{
      full_name: 'demo/mcp-cli', html_url: 'https://github.com/demo/mcp-cli', created_at: publishedAt, stargazers_count: 10,
    }] });
    if (url.includes('openai/codex')) return Response.json({
      tag_name: 'rust-v1.0.0', html_url: 'https://github.com/openai/codex/releases/tag/rust-v1.0.0',
      published_at: publishedAt, draft: false, prerelease: false,
    });
    return Response.json({ prerelease: true });
  }));
  const [project] = await loadGithubFeed('projects', now);
  const [release] = await loadGithubFeed('releases', now);
  expect(project).toMatchObject({ source: 'GitHub', topicTag: 'AI 编程', publishedAt, fetchedAt: updated });
  expect(release).toMatchObject({ source: '官方', publishedAt, fetchedAt: updated });
});
