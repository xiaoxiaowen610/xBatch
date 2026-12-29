import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { clearWorkspace, loadIdeasWorkspace, loadWorkspace, setMeta } from '../lib/db';
import { ALL_SUBSCRIPTION_SOURCE_IDS, SUBSCRIPTION_META_KEY } from '../lib/subscription';

function snapshot(at = new Date().toISOString()) {
  return Response.json({ version: 1, generatedAt: at, feeds: {
    X: { sampledAt: at, items: [
      { title: 'Codex', id: 'codex', rank: 1, postId: '111', volume: 32 },
      { title: 'Claude Code', id: 'claude', rank: 3, postId: '222', volume: 29 },
    ] },
    Bluesky: { sampledAt: at, items: [] },
    HN: { sampledAt: at, items: [
      { id: '987', title: 'FastAPI MCP 指南', rank: 2, volume: 30, url: 'https://example.org/fastapi' },
    ] },
  } });
}

function post(id: string) {
  return Response.json({ code: 200, status: {
    id, text: '作者的原文 ' + id, author: { screen_name: 'dev' + id },
  } });
}

beforeEach(async () => {
  await clearWorkspace();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/#discover');
  await setMeta(SUBSCRIPTION_META_KEY, JSON.stringify({
    pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS.filter(id => id !== 'trend_snapshot'),
  }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    url.includes('fxtwitter.com') ? post(url.split('/').at(-1)!) : snapshot()));
});

const dialog = (name: string) => within(screen.getByRole('dialog', { name }));
const tap = (scope: ReturnType<typeof within>, name: string | RegExp) =>
  fireEvent.click(scope.getByRole('button', { name }));
const showBoard = () => {
  tap(screen, '热榜');
  tap(dialog('为我推荐 Top 10'), '两小时上升榜');
  return dialog('两小时上升榜');
};

async function openReader() {
  render(<StrictMode><App /></StrictMode>);
  await screen.findByText('本次新增 3 条');
  tap(showBoard(), /Codex/);
  tap(dialog('选题线索详情'), '查看原文');
  return dialog('X 原帖');
}

it('上升榜原文按固定顺序跨来源翻页，纵滑、点按和边界不误翻，关闭回到对应详情', async () => {
  const first = await openReader();
  const text = await first.findByText('作者的原文 111');
  expect(first.getByText('1/3')).toBeVisible();
  expect(first.getByRole('button', { name: '上一篇' })).toBeDisabled();
  const swipe = (x: number, y: number) => {
    fireEvent.touchStart(text, { touches: [{ clientX: 200, clientY: 200 }] });
    fireEvent.touchEnd(text, { changedTouches: [{ clientX: x, clientY: y }] });
  };
  swipe(70, 90);
  swipe(175, 195);
  swipe(310, 200);
  expect(first.getByText('1/3')).toBeVisible();
  swipe(65, 210);
  tap(dialog('原文阅读'), '上一篇');
  const back = dialog('X 原帖');
  expect(back.getByText('作者的原文 111')).toBeVisible();
  expect(back.getByRole('button', { name: '保存正文' })).toBeEnabled();
  expect((await loadIdeasWorkspace()).materials).toHaveLength(0);
  tap(back, '下一篇');
  const second = dialog('原文阅读');
  expect(second.getByTitle('原文网页')).toHaveAttribute('src', 'https://example.org/fastapi');
  expect(second.getByText('2/3')).toBeVisible();
  tap(second, '下一篇');
  const last = dialog('X 原帖');
  await last.findByText('作者的原文 222');
  expect(last.getByRole('button', { name: '下一篇' })).toBeDisabled();
  tap(last, '保存正文');
  await last.findByText('用正文起稿');
  tap(last, '上一篇');
  tap(dialog('原文阅读'), '下一篇');
  expect(dialog('X 原帖').getByText('作者的原文 222')).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(3);
  tap(dialog('X 原帖'), '关闭');
  expect(dialog('选题线索详情').getByRole('heading', { name: 'Claude Code' })).toBeVisible();
  tap(dialog('选题线索详情'), '关闭');
  expect(dialog('两小时上升榜').getByRole('button', { name: /Claude Code/ })).toBeVisible();
  expect((await loadIdeasWorkspace()).materials).toMatchObject([{ title: 'Claude Code', article: { xPost: { id: '222' } } }]);
});

it('加载中翻页立即取消旧请求，未收藏内容不落盘', async () => {
  let signal: AbortSignal | undefined;
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    if (!url.includes('fxtwitter')) return snapshot();
    signal = options.signal!;
    return new Promise<Response>((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)));
  }));
  const first = await openReader();
  expect(signal?.aborted).toBe(false);
  tap(first, '下一篇');
  expect(signal?.aborted).toBe(true);
  expect(dialog('原文阅读').getByText('2/3')).toBeVisible();
  expect((await loadIdeasWorkspace()).materials).toHaveLength(0);
});

it('从原文记观点并起稿，只带个人新观点和那条原帖，旧笔记与正文在素材中保留', async () => {
  const first = await openReader();
  await first.findByText('作者的原文 111');
  tap(first, '保存正文');
  await first.findByText('用正文起稿');
  tap(first, '记观点');
  const field = () => screen.getByLabelText('我的观点');
  fireEvent.change(field(), { target: { value: '私人备忘' } });
  tap(dialog('记观点'), '保存观点');
  await waitFor(() => expect(screen.queryByLabelText('我的观点')).toBeNull());
  tap(first, '记观点');
  expect(dialog('记观点').getByRole('button', { name: '保存并起稿' })).toBeDisabled();
  const point = '手机上写代码，最慢的环节可能是验收。';
  fireEvent.change(field(), { target: { value: point } });
  tap(dialog('记观点'), '保存并起稿');
  const editor = await screen.findByLabelText('稿件正文');
  expect(editor).toHaveValue(point + '\n\nhttps://x.com/dev111/status/111');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.body.style.overflow).not.toBe('hidden');
  const { materials } = await loadIdeasWorkspace();
  expect(materials).toHaveLength(1);
  expect(materials[0].body).toContain('私人备忘');
  expect(materials[0].article?.markdown).toBe('作者的原文 111');
  const { drafts, publications } = await loadWorkspace();
  expect(drafts).toMatchObject([{ materialIds: [materials[0].id], status: 'draft' }]);
  expect(publications).toHaveLength(0);
  tap(screen, '返回');
  expect(await screen.findByRole('dialog', { name: '选题线索详情' })).toHaveTextContent('Codex');
  tap(dialog('选题线索详情'), '记观点');
  expect(field()).toHaveValue('');
});

it('旧快照提示直接重试，只刷新上升榜', async () => {
  const get = vi.fn(async (url: string) => url.includes('techtwitter.com') ? new Response(null, { status: 403 })
    : snapshot(new Date(Date.now() - 8 * 3600_000).toISOString()));
  vi.stubGlobal('fetch', get);
  render(<App />);
  await screen.findByText(/两小时上升榜 · X 已过期/);
  const board = showBoard();
  expect(board.queryByRole('button', { name: /Codex/ })).toBeNull();
  get.mockResolvedValueOnce(snapshot());
  tap(board, '重试上升榜');
  expect(await board.findByRole('button', { name: /Codex/ })).toBeVisible();
  expect(board.queryByRole('button', { name: '重试上升榜' })).toBeNull();
  expect(get).toHaveBeenCalledTimes(4);
});

it('同一话题更换样本后展示当前原帖，收藏和起稿都不会覆盖上一轮的笔记和正文', async () => {
  const previous = render(<App />);
  await screen.findByText('本次新增 3 条');
  tap(showBoard(), /Codex/);
  tap(dialog('选题线索详情'), '查看原文');
  const original = dialog('X 原帖');
  await original.findByText('作者的原文 111');
  tap(original, '记观点');
  fireEvent.change(screen.getByLabelText('我的观点'), { target: { value: '上次的批注' } });
  tap(dialog('记观点'), '保存观点');
  await waitFor(() => expect(screen.queryByLabelText('我的观点')).toBeNull());
  tap(original, '保存正文');
  await original.findByText('用正文起稿');
  previous.unmount();

  const next = await snapshot().json();
  next.feeds.X.items[0].postId = '333';
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    url.includes('fxtwitter.com') ? post(url.split('/').at(-1)!) : Response.json(next)));
  render(<App />);
  await screen.findByRole('heading', { name: '发现' });
  const board = showBoard();
  fireEvent.click(await board.findByRole('button', { name: /Codex/ }));
  const detail = dialog('选题线索详情');
  expect(detail.getByRole('button', { name: '提取正文' })).toBeEnabled();
  tap(detail, '查看原文');
  const latest = dialog('X 原帖');
  await latest.findByText('作者的原文 333');
  expect(latest.getByRole('link', { name: '打开原文' })).toHaveAttribute('href', 'https://x.com/dev333/status/333');
  tap(latest, '保存正文');
  await latest.findByText('用正文起稿');
  tap(latest, '记观点');
  fireEvent.change(screen.getByLabelText('我的观点'), { target: { value: '本次的判断' } });
  tap(dialog('记观点'), '保存并起稿');
  expect(await screen.findByLabelText('稿件正文')).toHaveValue('本次的判断\n\nhttps://x.com/dev333/status/333');
  const { materials } = await loadIdeasWorkspace();
  expect(materials).toHaveLength(2);
  const old = materials.find(m => m.article?.xPost?.id === '111')!;
  const fresh = materials.find(m => m.article?.xPost?.id === '333')!;
  expect(old.body).toContain('上次的批注');
  expect(old.body).not.toContain('本次的判断');
  expect(fresh.body).toContain('本次的判断');
  expect(fresh.relatedSources?.some(s => s.url === old.url)).toBe(true);
  expect((await loadWorkspace()).drafts[0].materialIds).toEqual([fresh.id]);
});
