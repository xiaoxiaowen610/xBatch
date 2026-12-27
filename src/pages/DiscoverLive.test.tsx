import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { setMeta } from '../lib/db';
import { SUBSCRIPTION_META_KEY } from '../lib/subscription';
import { DiscoverPage } from './DiscoverPage';

it('主动读取后整批替换示例，异常时仍有手工入口和清晰的来源标识', async () => {
  const onImport = vi.fn();
  const raw = {
    id: 'demo', title: '来自公开接口的教程', links: { original: 'https://example.com/demo' },
    source: { name: '原作者' }, category: 'tip', publishedAt: new Date().toISOString(),
  };
  await setMeta(
    SUBSCRIPTION_META_KEY,
    JSON.stringify({ pausedSources: ['hacker_news', 'huggingface_trending', 'github_projects', 'official_releases', 'official_rss'] }),
  );
  const get = vi.fn(async () => Response.json({ hot: [], selected: [raw], fetchedAt: Date.now(), expiresAt: Date.now() + 60_000 }));
  vi.stubGlobal('fetch', get);
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  render(<DiscoverPage materials={[]} mutedIds={[]} onToggleMute={vi.fn()} onCollectCandidate={vi.fn()}
    onOpenXResearch={vi.fn()} onDraftCandidate={vi.fn()} onOpenMerge={vi.fn()} onImportLink={onImport}
    onNewDraft={vi.fn()} onOpenMaterial={vi.fn()} onNavigateIdeas={vi.fn()} onToast={vi.fn()} />);
  expect(get).not.toHaveBeenCalled();
  const update = screen.getByRole('button', { name: '更新全部' });
  await waitFor(() => expect(update).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '查看示例' }));
  expect(screen.getByText('今日精选 · 12 条')).toBeInTheDocument();
  fireEvent.click(update);
  expect(await screen.findByRole('alert')).toHaveTextContent('当前离线');
  fireEvent.click(screen.getByRole('button', { name: '导入链接' }));
  expect(onImport).toHaveBeenCalledOnce();
  online.mockReturnValue(true);
  fireEvent.click(update);
  const card = await screen.findByRole('article');
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith('/__xbatch_aihot', expect.objectContaining({ headers: { 'X-XBatch-Local': '1' } }));
  expect(within(card).getByText(raw.title)).toBeInTheDocument();
  expect(within(card).getByRole('link', { name: '原文' })).toHaveAttribute('href', raw.links.original);
  expect(screen.queryByText('本地示例')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '查看示例' }));
  expect(screen.getByText('今日精选 · 12 条')).toBeInTheDocument();
});
