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
  expect(screen.getAllByRole('slider')).toHaveLength(10);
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
  fireEvent.click(board.getByRole('button', { name: 'X 热门' }));
  expect(board.getByRole('button', { name: /NVIDIA/ })).toBeInTheDocument();
  expect(board.queryByRole('button', { name: /FastAPI/ })).toBeNull();
  fireEvent.click(board.getByRole('button', { name: '综合榜' }));
  expect(board.getByRole('button', { name: /Codex/ })).toBeInTheDocument();
  fireEvent.click(board.getByRole('button', { name: '两小时上升榜' }));
  expect(board.getByRole('button', { name: /FastAPI/ })).toBeInTheDocument();
  expect(board.getByRole('button', { name: /Claude Code/ })).toBeInTheDocument();
  expect(await actions()).toHaveLength(0);
});

it('热榜支持连续翻页，读完后返回同一批、同一位置，起草后还能回到原文', async () => {
  render(<App />);
  await screen.findByText('本次新增 4 条');
  const board = await mobileBoard();
  const panel = screen.getByRole('dialog');
  panel.querySelector('.modal-body')!.scrollTop = 86;
  const titles = board.getAllByRole('button').map(item => item.textContent);
  fireEvent.click(board.getByRole('button', { name: /FastAPI/ }));
  expect(screen.getByRole('button', { name: '上一篇' })).toBeDisabled();
  await click('下一篇');
  expect(within(screen.getByRole('dialog')).queryByRole('heading', { name: /FastAPI/ })).toBeNull();
  await click('上一篇');
  const swipe = (x: number, y: number) => {
    const body = screen.getByRole('dialog').querySelector('.discover-detail-modal')!;
    fireEvent.touchStart(body, { touches: [{ clientX: 160, clientY: 220 }] });
    fireEvent.touchEnd(body, { changedTouches: [{ clientX: x, clientY: y }] });
  };
  swipe(80, 100);
  expect(screen.getByRole('button', { name: '上一篇' })).toBeDisabled();
  swipe(60, 225);
  expect(screen.getByRole('button', { name: '上一篇' })).toBeEnabled();
  swipe(270, 222);
  const detail = screen.getByRole('dialog');
  expect(detail).toHaveTextContent('FastAPI');
  fireEvent.click(within(detail).getByRole('button', { name: '起草' }));
  await screen.findByRole('textbox', { name: '稿件正文' });
  expect(screen.queryByRole('dialog')).toBeNull();
  await click('返回');
  expect(await screen.findByRole('dialog', { name: '选题线索详情' })).toHaveTextContent('FastAPI');
  await click('关闭');
  const again = await screen.findByRole('dialog', { name: '为我推荐 Top 10' });
  expect(within(again).getAllByRole('button').map(item => item.textContent)).toEqual(titles);
  expect(again.querySelector('.modal-body')!.scrollTop).toBe(86);
});
