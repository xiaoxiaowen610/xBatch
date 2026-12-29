import { expect, it, vi } from 'vitest';
import { buildAiPrompt } from './aiDrafts';
import { extractArticle } from './article';
import { fetchXPost, validXPost, xPostId } from './fxTwitter';
import { buildTopicComparisonPrompt } from './topicResearch';

const id = '2000000000000000123';
const original = `https://x.com/author/status/${id}`;
const photo = { type: 'photo', url: 'https://pbs.twimg.com/media/img.jpg?name=orig' };
const video = { type: 'video', url: 'https://video.twimg.com/ext_tw_video/clip.mp4' };
const status = {
  id, text: '长帖正文\n' + '示例'.repeat(260), raw_text: { text: '截断内容' }, is_note_tweet: true,
  author: { name: 'Author', screen_name: 'author' }, created_timestamp: 1_700_000_000,
  views: null, replies: 0, reposts: 3, likes: 21, bookmarks: -1, quotes: 1,
  media: { all: [photo, video, { type: 'photo', url: 'https://pbs.twimg.com.fake.org/track' }], photos: [photo] },
};

it('精确匹配分享地址，保留长整数 ID，拒绝用户凭据、伪域名和非帖子地址', () => {
  for (const url of [original, `https://mobile.twitter.com/author/status/${id}/photo/1?s=4`,
    `https://x.com/i/web/status/${id}`, `https://fixupx.com/i/status/${id}/video/1`,
    `https://fxtwitter.com/author/status/${id}#abc`]) expect(xPostId(url)).toBe(id);
  for (const url of ['http://x.com/i/status/1', 'https://x.com.example.org/user/status/1',
    'https://name:secret@x.com/i/status/1', 'https://x.com:8000/i/status/1',
    'https://x.com/search?q=/status/2', 'https://x.com/i/status/123other', 'not a URL']) expect(xPostId(url)).toBeUndefined();
});

it('只向 FxTwitter 发送推文 ID，取完整正文与可信媒体，零和缺失的计数分别保存', async () => {
  const get = vi.fn(async () => Response.json({ code: 200, status }));
  vi.stubGlobal('fetch', get);
  const article = await extractArticle(`https://twitter.com/i/status/${id}?s=42&t=private`);
  expect(get).toHaveBeenCalledWith('https://api.fxtwitter.com/2/status/' + id, expect.objectContaining({
    credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error',
  }));
  expect(article).toMatchObject({
    url: original, markdown: status.text, xPost: {
      id, handle: 'author', authorName: 'Author', publishedAt: '2023-11-14T22:13:20.000Z', media: [photo, video],
      samples: [{ sampledAt: article.fetchedAt, replies: 0, reposts: 3, likes: 21, quotes: 1 }],
    },
  });
  expect(article.xPost!.samples[0]).not.toHaveProperty('views');
  expect(article.xPost!.samples[0]).not.toHaveProperty('bookmarks');
  expect(validXPost(article.xPost!, original)).toBe(true);
  expect(validXPost(article.xPost!, original + '1')).toBe(false);
});

it('榜单使用样本原帖，后续刷新保持相同 ID，起稿和同题研究都引用样本作者和地址', async () => {
  const get = vi.fn(async () => Response.json({ code: 200, status }));
  vi.stubGlobal('fetch', get);
  const url = 'https://x.com/search?q=AI';
  const relatedSources = [{ source: 'X', title: '原帖', author: 'Tech Twitter', url: 'https://x.com/i/status/' + id }];
  await expect(extractArticle(url)).rejects.toThrow('具体的 X 原帖');
  expect(get).not.toHaveBeenCalled();
  const article = await extractArticle(url, { relatedSources });
  await extractArticle(url, { article, relatedSources: [{ ...relatedSources[0], url: 'https://x.com/i/status/22' }] });
  expect(get).toHaveBeenLastCalledWith('https://api.fxtwitter.com/2/status/' + id, expect.anything());
  const item = { key: 'trend', title: 'AI', body: '话题笔记', url, article, source: 'X', author: 'Tech Twitter',
    assetIds: [], topicTag: 'AI', category: 'link' as const };
  const packet = { packetId: 'example', topicTitle: 'AI', items: [item] };
  const ai = (include: boolean) => buildAiPrompt(packet, '', { bannedPhrases: [], preferredTerms: [] }, include);
  for (const prompt of [ai(true), buildTopicComparisonPrompt(packet)]) {
    expect(prompt).toContain(original);
    expect(prompt).toContain('@author');
    expect(prompt).toContain('长帖正文');
  }
  for (const prompt of [ai(false), buildTopicComparisonPrompt({ ...packet, includeArticle: false })]) {
    expect(prompt).toContain(url);
    expect(prompt).not.toContain('长帖正文');
  }
});

it('纯媒体推文保留原帖地址，最近 100 条样本按推文隔离', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 200, status: { ...status, text: '' } })));
  const first = await fetchXPost(id);
  expect(first.markdown).toContain(original);
  const history = Array.from({ length: 100 }, (_, i) => ({ sampledAt: new Date(i).toISOString(), likes: i }));
  const post = { ...first.xPost!, samples: history };
  const refreshed = (await fetchXPost(id, post)).xPost!;
  expect(refreshed.samples).toHaveLength(100);
  expect(refreshed.samples[0]).toEqual(history[1]);
  expect((await fetchXPost(id, { ...post, id: '66' })).xPost?.samples).toHaveLength(1);
});

it('拒绝返回了其他 ID 的响应、受限推文、限流和无正文页面', async () => {
  const get = vi.fn()
    .mockResolvedValueOnce(Response.json({ code: 200, status: { ...status, id: '2' } }))
    .mockResolvedValueOnce(Response.json({ code: 403 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(new Response('<html>retry</html>'))
    .mockRejectedValue(new TypeError('network error'));
  vi.stubGlobal('fetch', get);
  await expect(fetchXPost('../bad')).rejects.toThrow('无效');
  await expect(fetchXPost(id)).rejects.toThrow('FxTwitter');
  await expect(fetchXPost(id)).rejects.toThrow('限制访问');
  await expect(fetchXPost(id)).rejects.toThrow('请求过多');
  await expect(fetchXPost(id)).rejects.toThrow('FxTwitter');
  await expect(fetchXPost(id)).rejects.toThrow('FxTwitter');
  expect(get).toHaveBeenCalledTimes(6);
});

it('FxTwitter 临时故障最多重试一次，限流提示优先，不产生重复采样', async () => {
  const get = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ code: 200, status }))
    .mockResolvedValueOnce(new Response(null, { status: 503, headers: { 'retry-after': '50' } }));
  vi.stubGlobal('fetch', get);
  expect((await fetchXPost(id)).xPost?.samples).toHaveLength(1);
  expect(get).toHaveBeenCalledTimes(2);
  await expect(fetchXPost(id)).rejects.toThrow('503');
  expect(get).toHaveBeenCalledTimes(3);
});

it('切换原文或取消时终止尚未发出的重试', async () => {
  const get = vi.fn(async () => new Response(null, { status: 502 }));
  vi.stubGlobal('fetch', get);
  const controller = new AbortController();
  const read = fetchXPost(id, undefined, controller.signal);
  await Promise.resolve();
  controller.abort();
  await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  await expect(fetchXPost(id, undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(get).toHaveBeenCalledTimes(1);
});
