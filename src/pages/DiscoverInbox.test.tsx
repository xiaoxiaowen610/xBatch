import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { clearWorkspace, getMeta, setMeta } from '../lib/db';
import { ALL_SUBSCRIPTION_SOURCE_IDS, DEFAULT_OFFICIAL_RSS_FEEDS, SUBSCRIPTION_META_KEY } from '../lib/subscription';

beforeEach(async () => {
  await clearWorkspace();
  window.history.replaceState(null, '', '/#today');
});

function projects(names: string[]) {
  return Response.json({ items: names.map(name => ({
    full_name: 'demo/' + name, html_url: 'https://github.com/demo/' + name,
    stargazers_count: 10, created_at: new Date(Date.now() - 60_000).toISOString(),
  })) });
}

it('打开工作台并行读取已启用信源，切回发现时复用结果，暂时失败的来源仍可重试', async () => {
  const requests = vi.fn(async (url: string) => {
    if (url.includes('search/repositories')) return projects(['p0']);
    return new Response(null, { status: 503 });
  });
  vi.stubGlobal('fetch', requests);
  render(<StrictMode><App /></StrictMode>);
  await screen.findByRole('heading', { name: '今天' });
  await waitFor(() => expect(requests.mock.calls.filter(([url]) => url.includes('/releases/'))).toHaveLength(2));
  expect(requests.mock.calls.filter(([url]) => url.includes('search/repositories'))).toHaveLength(1);
  expect(requests.mock.calls.filter(([url]) => url.includes('__xbatch_rss'))).toHaveLength(DEFAULT_OFFICIAL_RSS_FEEDS.length + 1);
  expect(requests.mock.calls.filter(([url]) => url.includes('producthunt.com'))).toHaveLength(1);
  expect(requests.mock.calls.filter(([url]) => url.includes('__xbatch_aihot'))).toHaveLength(1);
  expect(requests.mock.calls.filter(([url]) => url.includes('hn.algolia.com'))).toHaveLength(2);
  expect(requests.mock.calls.filter(([url]) => url.includes('huggingface.co/api/'))).toHaveLength(2);
  fireEvent.click(screen.getAllByRole('link', { name: '发现' })[0]);
  const stream = await screen.findByRole('tabpanel');
  expect(await within(stream).findByText('demo/p0')).toBeInTheDocument();
  expect(requests.mock.calls.filter(([url]) => url.includes('search/repositories'))).toHaveLength(1);
  expect(screen.getByRole('alert')).toHaveTextContent('AIHOT');
  expect(screen.queryByText('本地示例')).not.toBeInTheDocument();
});

it('已暂停的源不会请求，已读、未读和新增按事件区分，重新打开保留阅读状态', async () => {
  window.history.replaceState(null, '', '/#discover');
  await setMeta(
    SUBSCRIPTION_META_KEY,
    JSON.stringify({ pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS.filter((id) => id !== 'github_projects') }),
  );
  const get = vi.fn(async () => projects(['one']));
  vi.stubGlobal('fetch', get);
  const first = render(<App />);
  expect(await screen.findByText('本次新增 1 条')).toBeInTheDocument();
  expect(get).toHaveBeenCalledTimes(1);
  const stream1 = screen.getByRole('tabpanel');
  const card = within(stream1).getByText('demo/one').closest('article')!;
  fireEvent.click(within(card).getByRole('button', { name: '标为已读 demo/one' }));
  await waitFor(async () => expect(JSON.parse((await getMeta('discoverReadEvents'))!)).toHaveLength(1));
  fireEvent.click(screen.getByRole('button', { name: '只看未读' }));
  expect(within(stream1).queryByText('demo/one')).not.toBeInTheDocument();
  get.mockImplementation(async () => projects(['one', 'two']));
  fireEvent.click(screen.getByRole('button', { name: '更新全部' }));
  expect(await within(stream1).findByText('demo/two')).toBeInTheDocument();
  expect(await screen.findByText('本次新增 1 条')).toBeInTheDocument();
  expect(within(stream1).queryByText('demo/one')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '本批标为已读' }));
  await waitFor(async () => expect(JSON.parse((await getMeta('discoverReadEvents'))!)).toHaveLength(2));
  first.unmount();
  render(<App />);
  // 「只看未读」偏好已持久化，重开后已读条目保持隐藏；取消「只看未读」即可找回已读项并改回未读
  await waitFor(() => expect(screen.getByRole('button', { name: '只看未读' })).toHaveAttribute('aria-pressed', 'true'));
  const stream2 = screen.getByRole('tabpanel');
  expect(screen.getByText('本次新增 0 条')).toBeInTheDocument();
  expect(within(stream2).queryByText('demo/one')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '只看未读' }));
  const unread = await within(stream2).findByRole('button', { name: '标为未读 demo/one' });
  fireEvent.click(unread);
  fireEvent.click(screen.getByRole('button', { name: '只看未读' }));
  expect(within(stream2).getByText('demo/one')).toBeInTheDocument();
  expect(within(stream2).queryByText('demo/two')).not.toBeInTheDocument();
});

it('已暂停全部订阅时不对外请求，示例需手动查看，示例不写入阅读进度', async () => {
  window.history.replaceState(null, '', '/#discover');
  await setMeta(SUBSCRIPTION_META_KEY, JSON.stringify({ pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS }));
  render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('所有订阅源均已暂停');
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByRole('article')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '查看示例' }));
  expect(screen.getByText('今日精选 · 12 条')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '只看未读' })).not.toBeInTheDocument();
  expect(await getMeta('discoverReadEvents')).toBeUndefined();
});


it('超过五分钟再进入发现会刷新，失败保留上次内容并支持手动恢复', async () => {
  window.history.replaceState(null, '', '/#discover');
  await setMeta(
    SUBSCRIPTION_META_KEY,
    JSON.stringify({ pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS.filter((id) => id !== 'github_projects') }),
  );
  const requests = vi.fn(async () => projects(['initial']));
  vi.stubGlobal('fetch', requests);
  render(<App />);
  await screen.findByText('本次新增 1 条');
  fireEvent.click(screen.getAllByRole('link', { name: '今天' })[0]);
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 301_000);
  requests.mockImplementationOnce(async () => new Response(null, { status: 503 }));
  fireEvent.click(screen.getAllByRole('link', { name: '发现' })[0]);
  expect(await screen.findByRole('alert')).toHaveTextContent('503');
  expect(requests).toHaveBeenCalledTimes(2);
  const stream3 = screen.getByRole('tabpanel');
  expect(within(stream3).getByText('demo/initial')).toBeInTheDocument();
  clock.mockRestore();
  requests.mockImplementationOnce(async () => projects(['recovered']));
  fireEvent.click(screen.getByRole('button', { name: '更新全部' }));
  expect(await within(stream3).findByText('demo/recovered')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('手机热榜可切换两小时榜并回到原帖，信息流中的重复 HN 文章只展示一次', async () => {
  window.history.replaceState(null, '', '/#discover');
  await setMeta(SUBSCRIPTION_META_KEY, JSON.stringify({
    pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS.filter(id => !['hacker_news', 'trend_snapshot'].includes(id)),
  }));
  const now = new Date().toISOString();
  const title = 'Show HN: Open source AI compiler';
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('hn.algolia.com')) return Response.json({ hits: [
      { objectID: '44', title, url: 'https://example.org/compiler', points: 52, created_at: now },
    ] });
    return Response.json({
      version: 1, generatedAt: now, feeds: {
        X: { sampledAt: now, items: [{ title: 'OpenAI', id: 'openai', postId: '1234', volume: 8, rank: 1 }] },
        Bluesky: { sampledAt: now, items: [] },
        HN: { sampledAt: now, items: [{ title, id: '44', url: 'https://example.org/compiler', volume: 49, rank: 4 }] },
      },
    });
  }));
  render(<App />);
  expect(await screen.findByText('本次新增 2 条')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: '全部' }));
  expect(within(screen.getByRole('tabpanel')).getAllByText(title)).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '热榜' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: '两小时上升榜' }));
  expect(within(dialog).getByText(/X 1 · Bluesky 0 · HN 1/)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: /OpenAI/ }));
  const detail = await screen.findByRole('dialog', { name: '选题线索详情' });
  expect(within(detail).getByRole('link', { name: /最近的原帖/ })).toHaveAttribute('href', 'https://x.com/i/status/1234');
  expect(within(detail).getByText(/不能代表 X 全站热搜/)).toBeInTheDocument();
});
