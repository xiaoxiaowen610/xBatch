import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { clearWorkspace, getMeta, setMeta } from '../lib/db';
import { ACTIONS_KEY, parseActions } from '../lib/recommendationProfile';
import { ALL_SUBSCRIPTION_SOURCE_IDS, SUBSCRIPTION_META_KEY, parseSubscriptionSettings } from '../lib/subscription';

const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const mobileBoard = async () => {
  await click('热榜');
  return within(await screen.findByRole('dialog'));
};
const actions = async () => parseActions(await getMeta(ACTIONS_KEY));

beforeEach(async () => {
  window.history.replaceState(null, '', '/#discover');
  await clearWorkspace();
  await setMeta(SUBSCRIPTION_META_KEY, JSON.stringify({
    pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS.filter(id => id !== 'trend_snapshot'),
  }));
  const now = new Date().toISOString();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    version: 1, generatedAt: now, feeds: {
      X: { sampledAt: now, items: [
        { title: 'NVIDIA', id: 'gpu', postId: '88', volume: 88, rank: 1 },
        { title: 'Codex', id: 'codex', postId: '99', volume: 7, rank: 14 },
        { title: 'Claude Code', id: 'claude', postId: '99', volume: 3, rank: 19 },
      ] },
      Bluesky: { sampledAt: now, items: [] },
      HN: { sampledAt: now, items: [
        { title: 'FastAPI now supports MCP', id: '10', url: 'https://example.org/tutorial/mcp',
          volume: 60, rank: 8, publishedAt: now },
      ] },
    },
  })));
});

it('手机打开个人榜、查看评分、反馈不感兴趣，阅读与反馈均留在本机', async () => {
  render(<App />);
  await screen.findByText('本次新增 4 条');
  const board = await mobileBoard();
  expect(board.getByRole('button', { name: '为我推荐' })).toHaveAttribute('aria-pressed', 'true');
  expect(board.getByRole('button', { name: /FastAPI/ })).toHaveTextContent(/^1FastAPI/);
  expect(board.getByRole('button', { name: /Codex/ })).toHaveTextContent('Claude Code');
  fireEvent.click(board.getByRole('button', { name: /FastAPI/ }));
  const panel = await screen.findByRole('region', { name: '推荐分明细' });
  for (const field of ['内容匹配', '历史偏好', '创作价值', '热度增速', '时效性', '建议选题']) {
    expect(panel).toHaveTextContent(field);
  }
  expect(panel).toHaveTextContent('Agent 与自动化');
  await waitFor(async () => expect(await actions()).toMatchObject([{ title: 'FastAPI now supports MCP', kind: 'read' }]));
  await click('不感兴趣');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect((await mobileBoard()).queryByRole('button', { name: /FastAPI/ })).toBeNull();
  await waitFor(async () => expect(Object.values(parseSubscriptionSettings(await getMeta(SUBSCRIPTION_META_KEY))
    .ignoreFeedback)[0]?.reason).toBe('不感兴趣'));
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('修改偏好并重开仍生效，综合榜和两小时榜保留原排名，批量已读不改变兴趣', async () => {
  const first = render(<App />);
  await screen.findByText('本次新增 4 条');
  await click('本批标为已读');
  expect(await actions()).toHaveLength(0);
  await click('调整偏好');
  expect(screen.getAllByRole('slider')).toHaveLength(9);
  fireEvent.change(screen.getByLabelText('AI 编程权重'), { target: { value: '0' } });
  fireEvent.change(screen.getByLabelText('额外关注词'), { target: { value: 'NVIDIA' } });
  fireEvent.change(screen.getByLabelText('屏蔽词'), { target: { value: 'FastAPI，广告' } });
  await click('保存并启用推荐');
  await waitFor(async () => expect(parseSubscriptionSettings(await getMeta(SUBSCRIPTION_META_KEY)).interests)
    .toMatchObject({ weights: { coding: 0 }, keywords: ['NVIDIA'], blocked: ['FastAPI', '广告'] }));
  first.unmount();
  render(<App />);
  // The new-count badge also reads 0 before the initial network response.
  await within(await screen.findByRole('tabpanel')).findByText('NVIDIA');
  const board = await mobileBoard();
  expect(board.getByRole('button', { name: /NVIDIA/ })).toHaveTextContent(/^1NVIDIA/);
  expect(board.queryByRole('button', { name: /Codex|FastAPI/ })).toBeNull();
  fireEvent.click(board.getByRole('button', { name: '综合榜' }));
  expect(board.getByRole('button', { name: /Codex/ })).toBeInTheDocument();
  fireEvent.click(board.getByRole('button', { name: '两小时上升榜' }));
  expect(board.getByRole('button', { name: /FastAPI/ })).toBeInTheDocument();
  expect(board.getByRole('button', { name: /Claude Code/ })).toBeInTheDocument();
  expect(await actions()).toHaveLength(0);
});
