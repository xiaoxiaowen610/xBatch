import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ArticleModal } from './ArticleModal';
import type { MergeableSourceItem } from './MergeResearchModal';
import type { Material } from '../types';

const original = 'https://example.org/article';
const search = 'https://x.com/search?q=Codex';
const url = 'https://x.com/i/status/852';
const source: MergeableSourceItem = {
  key: 'a', title: '来源标题', body: '保留我的笔记', url: original, source: 'RSS', author: '测试',
  category: 'link', topicTag: '', assetIds: [],
};
const sample = { source: 'X', author: '样本榜', url, title: '样本中最近的原帖' };
const post = () => Response.json({ code: 200, status: {
  id: '852', text: '真实的样本正文', author: { screen_name: 'author' }, likes: 10,
} });

function reader(changes: Partial<MergeableSourceItem> = {}, preview = true) {
  const item = { ...source, ...changes };
  const onSave = vi.fn(async (article: Material['article']) => ({
    ...item, id: 'a', article, normalizedUrl: item.url, createdAt: '', updatedAt: '',
  }));
  const onClose = vi.fn();
  render(<StrictMode><ArticleModal source={item} preview={preview} onSave={onSave} onClose={onClose} onWrite={vi.fn()} /></StrictMode>);
  return { onSave, onClose };
}

const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const external = () => screen.getByRole('link', { name: '打开原文' });

it('预览普通网页使用隔离 iframe，始终有外部入口，点击提取才保存', async () => {
  const get = vi.fn(async () => Response.json({ url: original, html: '<article><p>网页段落</p></article>' }));
  vi.stubGlobal('fetch', get);
  const { onSave } = reader();
  const frame = screen.getByTitle('原文网页');
  expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  expect(frame).toHaveAttribute('src', original);
  expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
  fireEvent.load(frame);
  expect(external()).toHaveAttribute('href', original);
  expect(external()).toHaveAttribute('rel', 'noopener noreferrer');
  expect(get).not.toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();
  await click('提取正文');
  await screen.findByRole('button', { name: '用正文起稿' });
  expect(screen.queryByTitle('原文网页')).toBeNull();
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ markdown: '网页段落' }));
});

it('未授权协议、内网、账号链接不会加载 iframe 或自动提取', () => {
  reader({ url: 'https://secret@example.org/notes' });
  expect(screen.queryByTitle('原文网页')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('X 搜索话题读真实样本，仅预览时不收藏，点保存才写入且只请求一次', async () => {
  const get = vi.fn(async () => post());
  vi.stubGlobal('fetch', get);
  const { onSave } = reader({ url: search, relatedSources: [sample] });
  expect(await screen.findByText('真实的样本正文')).toBeVisible();
  expect(screen.queryByTitle('原文网页')).toBeNull();
  expect(external()).toHaveAttribute('href', 'https://x.com/author/status/852');
  expect(onSave).not.toHaveBeenCalled();
  await click('保存正文');
  await screen.findByRole('button', { name: '用正文起稿' });
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith('https://api.fxtwitter.com/2/status/852', expect.anything());
});

it('FxTwitter 限流时仍然直达具体样本，重试不保存空正文', async () => {
  const get = vi.fn().mockResolvedValueOnce(new Response(null, { status: 429 })).mockResolvedValueOnce(post());
  vi.stubGlobal('fetch', get);
  const { onSave } = reader({ url: search, relatedSources: [sample] });
  expect(await screen.findByRole('alert')).toHaveTextContent('请求过多');
  expect(external()).toHaveAttribute('href', url);
  await click('重新读取');
  await screen.findByText('真实的样本正文');
  expect(onSave).not.toHaveBeenCalled();
});

it('无样本话题允许补一条明确的 X 链接，不转发搜索词、分享参数或笔记', async () => {
  const get = vi.fn(async () => post());
  vi.stubGlobal('fetch', get);
  const { onSave } = reader({ url: search });
  expect(get).not.toHaveBeenCalled();
  const input = screen.getByLabelText('X 原帖链接');
  fireEvent.change(input, { target: { value: original } });
  await click('读取原帖');
  expect(screen.getByRole('alert')).toHaveTextContent('/status/');
  expect(get).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: url + '?s=secret' } });
  await click('读取原帖');
  await screen.findByText('真实的样本正文');
  expect(get).toHaveBeenCalledWith('https://api.fxtwitter.com/2/status/852', expect.anything());
  expect(onSave).not.toHaveBeenCalled();
});

it('公众号提取失败时能一键粘贴摘录再保存，原链仍在', async () => {
  const address = 'https://mp.weixin.qq.com/s/example';
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: '原站未允许自动读取' }, { status: 403 })));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => '我摘录的段落' } });
  const { onSave } = reader({ url: address }, false);
  await screen.findByRole('alert');
  expect(external()).toHaveAttribute('href', address);
  expect(onSave).not.toHaveBeenCalled();
  await click('粘贴');
  await waitFor(() => expect(screen.getByLabelText('正文 Markdown')).toHaveValue('我摘录的段落'));
  await click('保存正文');
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ markdown: '我摘录的段落', url: address }));
});

it('预览 GitHub 项目显示可读的 README，保存保留原始 Markdown', async () => {
  const content = '# 安装指南\n\n<img src="https://example.org/track">\n\n安装 **工具**';
  vi.stubGlobal('fetch', vi.fn(async () => new Response(content)));
  const { onSave } = reader({ url: 'https://github.com/org/sample' });
  expect(await screen.findByRole('heading', { name: '安装指南' })).toBeVisible();
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByTitle('原文网页')).toBeNull();
  await click('保存正文');
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ markdown: content }));
});
