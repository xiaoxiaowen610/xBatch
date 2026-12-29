import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { buildWorkspaceBackup, validateBackupJson } from '../lib/backup';
import { clearWorkspace, loadIdeasWorkspace, setMeta } from '../lib/db';
import { ALL_SUBSCRIPTION_SOURCE_IDS, SUBSCRIPTION_META_KEY } from '../lib/subscription';

const url = 'https://x.com/author/status/1234';
const post = (likes = 8) => Response.json({ code: 200, status: {
  id: '1234', text: '这是一条公开推文', likes, views: 100, replies: 0, reposts: 3, bookmarks: 1,
  author: { name: '测试作者', screen_name: 'author' },
  media: { all: [{ type: 'photo', url: 'https://pbs.twimg.com/media/test.png' }] },
} });
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const paste = async (value: string) => {
  fireEvent.change(await screen.findByLabelText('想法和链接'), { target: { value } });
};
const saved = async () => (await loadIdeasWorkspace()).materials;

beforeEach(async () => {
  window.history.replaceState(null, '', '/#discover');
  await clearWorkspace();
  await setMeta(SUBSCRIPTION_META_KEY, JSON.stringify({ pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS }));
});

it('导入后可重开正文、编辑摘录并刷新互动，保留笔记和备份历史，失败时不覆盖旧数据', async () => {
  const get = vi.fn().mockResolvedValueOnce(post()).mockResolvedValueOnce(post(13))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.stubGlobal('fetch', get);
  const first = render(<StrictMode><App /></StrictMode>);
  await click('导入链接');
  await paste('我的标题\n自己的判断\n' + url + '?s=46');
  expect(screen.getByRole('checkbox', { name: /FxTwitter/ })).toBeChecked();
  expect(get).not.toHaveBeenCalled();
  await click('存入灵感');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(async () => expect((await saved())[0]?.article?.xPost?.id).toBe('1234'));
  expect(await saved()).toMatchObject([{ title: '我的标题', body: '自己的判断', author: '@author',
    article: { url, markdown: '这是一条公开推文', xPost: { samples: [{ likes: 8 }] } } }]);
  first.unmount();
  window.history.replaceState(null, '', '/#ideas');
  render(<App />);
  await click('查看正文');
  expect(get).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('link', { name: '图片 1' })).toHaveAttribute('href', 'https://pbs.twimg.com/media/test.png');
  fireEvent.change(screen.getByLabelText('正文 Markdown'), { target: { value: '我修订的摘录' } });
  expect(screen.getByRole('button', { name: '刷新互动' })).toBeDisabled();
  await click('保存正文');
  await screen.findByRole('button', { name: '用正文起稿' });
  await click('刷新互动');
  expect(await screen.findByText('+5')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: '刷新互动' })).toBeEnabled());
  await click('刷新互动');
  expect(await screen.findByRole('alert')).toHaveTextContent('请求过多');
  expect(screen.getByLabelText('正文 Markdown')).toHaveValue('我修订的摘录');
  const backup = validateBackupJson(JSON.stringify(await buildWorkspaceBackup({})));
  expect(backup.materials).toMatchObject([{ body: '自己的判断', article: {
    markdown: '我修订的摘录', xPost: { samples: [{ likes: 8 }, { likes: 13 }] },
  } }]);
  const xPost = backup.materials[0].article!.xPost!;
  xPost.samples[0].likes = -5;
  expect(() => validateBackupJson(JSON.stringify(backup))).toThrow('互动数据');
  xPost.samples[0].likes = 1;
  xPost.media[0].url = 'javascript:alert(1)';
  expect(() => validateBackupJson(JSON.stringify(backup))).toThrow('互动数据');
});

it('批量混合导入时跳过重复帖子，失败仅存链接，关闭自动提取时不联网', async () => {
  const get = vi.fn(async (endpoint: string) => endpoint.endsWith('/1234') ? post() : new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', get);
  render(<App />);
  await click('导入链接');
  await paste([url, 'https://twitter.com/i/status/1234', 'https://x.com/demo/status/22', 'https://example.org/blog'].join('\n'));
  await click('存入灵感');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(get).toHaveBeenCalledTimes(2);
  expect(await saved()).toHaveLength(3);
  await waitFor(async () => expect((await saved()).filter(m => m.article)).toHaveLength(1));
  expect((await saved()).find(m => m.url.endsWith('/22'))).toBeDefined();
  await click('导入链接');
  await paste('https://fixupx.com/author/status/1234');
  await click('存入灵感');
  expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('已收录相同链接');
  await click('取消');
  await click('导入链接');
  await paste('https://x.com/demo/status/56');
  fireEvent.click(screen.getByRole('checkbox', { name: /FxTwitter/ }));
  await click('存入灵感');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await saved()).toHaveLength(4);
  expect(get).toHaveBeenCalledTimes(2);
});

it('可跳过卡住的请求，保存所有链接并停止请求后续推文', async () => {
  const get = vi.fn(async (_endpoint: string, init: RequestInit) => new Promise<Response>((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  vi.stubGlobal('fetch', get);
  render(<App />);
  await click('导入链接');
  await paste([url, 'https://x.com/i/status/2', 'https://x.com/i/status/3'].join('\n'));
  await click('存入灵感');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await saved()).toHaveLength(3);
  await click('跳过剩余提取，保留链接');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await saved()).toHaveLength(3);
  expect(get).toHaveBeenCalledTimes(2);
  expect(get.mock.calls.every(([, init]) => init.signal?.aborted)).toBe(true);
});

it('同题研究批量补提 X 原帖后可编辑正文，保留原帖信息和互动采样', async () => {
  vi.stubGlobal('fetch', vi.fn(async (endpoint: string) =>
    endpoint.includes('fxtwitter.com') ? post() : Response.json({ hits: [], items: [] })));
  render(<App />);
  await click('导入链接');
  await paste('MyDemoTool\n' + url);
  fireEvent.click(screen.getByRole('checkbox', { name: /FxTwitter/ }));
  await click('存入灵感');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await click('同题研究');
  fireEvent.change(await screen.findByLabelText('研究话题'), { target: { value: 'MyDemoTool' } });
  await click('搜全网与本机');
  await click('批量提取所选正文 (1 篇)');
  await click('编辑正文');
  fireEvent.change(screen.getByLabelText('手动摘录 MyDemoTool'), { target: { value: '保留这一段' } });
  await click('保存摘录');
  await screen.findByText(/已手动摘录/);
  expect(await saved()).toMatchObject([{ article: { url, markdown: '保留这一段', xPost: { samples: [{ likes: 8 }] } } }]);
});

it('从两小时上升榜提取样本原帖，清楚区分话题链接和原帖地址', async () => {
  await setMeta(SUBSCRIPTION_META_KEY, JSON.stringify({
    pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS.filter(id => id !== 'trend_snapshot'),
  }));
  const now = new Date().toISOString();
  const get = vi.fn(async (endpoint: string) => endpoint.includes('fxtwitter.com') ? post() : Response.json({
    version: 1, generatedAt: now, feeds: {
      X: { sampledAt: now, items: [{ title: 'OpenAI', id: 'openai', postId: '1234', volume: 8, rank: 1 }] },
      Bluesky: { sampledAt: now, items: [] }, HN: { sampledAt: now, items: [] },
    },
  }));
  vi.stubGlobal('fetch', get);
  render(<StrictMode><App /></StrictMode>);
  await screen.findByText('本次新增 1 条');
  await click('热榜');
  const panel = within(screen.getByRole('dialog'));
  fireEvent.click(panel.getByRole('button', { name: '两小时上升榜' }));
  fireEvent.click(panel.getByRole('button', { name: /OpenAI/ }));
  const detail = await screen.findByRole('dialog', { name: '选题线索详情' });
  fireEvent.click(within(detail).getByRole('button', { name: '提取正文' }));
  await screen.findByRole('button', { name: '用正文起稿' });
  expect(screen.getByText('话题样本原帖')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '打开原文' })).toHaveAttribute('href', url);
  expect(await saved()).toMatchObject([{ url: 'https://x.com/search?q=OpenAI', article: { url, xPost: { id: '1234' } } }]);
  expect(get.mock.calls.filter(([u]) => u.includes('fxtwitter.com'))).toHaveLength(1);
});

it('后台提取完成时合并最新笔记，不能复活已删除素材', async () => {
  const { attachImportedPost, saveMaterialLocal } = await import('../lib/db');
  const { fetchXPost } = await import('../lib/fxTwitter');
  const { deferred } = await import('../test/fixtures');
  const request = deferred<Response>();
  vi.stubGlobal('fetch', vi.fn(() => request.promise));
  render(<App />);
  await click('导入链接');
  await paste(url);
  await click('存入灵感');
  await screen.findByRole('button', { name: '跳过剩余提取，保留链接' });
  const [original] = await saved();
  expect(original.article).toBeUndefined();
  await saveMaterialLocal({ ...original, title: '自己改的标题', body: '编辑中的笔记' });
  request.resolve(post());
  await waitFor(async () => expect((await saved())[0]).toMatchObject({
    title: '自己改的标题', body: '编辑中的笔记', article: { xPost: { id: '1234' } },
  }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /跳过剩余提取/ })).toBeNull());
  await saveMaterialLocal({ ...original, deletedAt: new Date().toISOString() });
  vi.stubGlobal('fetch', vi.fn(async () => post()));
  const article = await fetchXPost('1234');
  expect(article).toBeDefined();
  expect(await attachImportedPost(original, article, false)).toBe(false);
  expect(await saved()).toHaveLength(0);
});
