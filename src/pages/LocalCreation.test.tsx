import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { buildWorkspaceBackup, validateBackupJson } from '../lib/backup';
import { clearWorkspace, getMeta, loadIdeasWorkspace, loadWorkspace, saveMaterialLocal, setMeta } from '../lib/db';
import { SUBSCRIPTION_META_KEY } from '../lib/subscription';
import type { Material } from '../types';

const url = 'https://example.org/tool';
const source: Material = {
  id: 'original', title: '本地工具实测', category: 'link', url, normalizedUrl: url,
  author: '开发者', source: '官网', body: '原始个人笔记', assetIds: [], topicTag: '工具横评',
  createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
};
beforeEach(async () => {
  window.history.replaceState(null, '', '/#ideas');
  await clearWorkspace();
  await setMeta(SUBSCRIPTION_META_KEY, JSON.stringify({
    pausedSources: ['aihot', 'github_projects', 'official_releases', 'official_rss'],
  }));
  await saveMaterialLocal(source);
});

const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

it('提取正文单独保存，复制指令，重开后恢复来源，可预览编辑和勾选，确认才写入草稿', async () => {
  const writeText = vi.fn(async (_value: string) => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const get = vi.fn(async () => Response.json({ url, html: '<main><h1>官方教程</h1><p>先记录基准值</p></main>' }));
  vi.stubGlobal('fetch', get);
  const app = render(<StrictMode><App /></StrictMode>);
  await click('提取正文');
  await click('用正文起稿');
  expect(get).toHaveBeenCalledTimes(1);
  expect((await loadIdeasWorkspace()).materials).toMatchObject([{
    id: source.id, body: source.body, article: { title: '官方教程', markdown: '先记录基准值', url },
  }]);
  const prompt = await screen.findByLabelText('Prompt 预览') as HTMLTextAreaElement;
  expect(prompt.value).toContain('先记录基准值');
  expect(prompt.value).toContain(source.body);
  fireEvent.click(screen.getByLabelText(/附上提取的正文/));
  expect(prompt.value).not.toContain('先记录基准值');
  await click('复制 Prompt 包');
  await screen.findByLabelText('粘贴 AI 结果');
  const packetId = writeText.mock.calls[0][0].match(/"packetId":"([^"]+)"/)?.[1];
  expect(packetId).toBeTruthy();
  const savedPacket = await getMeta('aiDraftPackets');
  expect(savedPacket).toContain(packetId);
  expect(savedPacket).not.toMatch(/先记录基准值|原始个人笔记/);
  app.unmount();

  render(<App />);
  await click('回导 AI 结果');
  fireEvent.change(await screen.findByLabelText('粘贴 AI 结果'), { target: { value: JSON.stringify({
    packetId, posts: ['第一条', '第二条', ' 第二条 ', '暂不采用'],
  }) } });
  await click('解析预览');
  expect(await screen.findByText(/关联 1 条素材 · 本地工具实测/)).toBeInTheDocument();
  expect(screen.getByText('与前文重复，跳过')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('短帖 1 正文'), { target: { value: '我的修订' } });
  fireEvent.click(screen.getByRole('checkbox', { name: '短帖 4' }));
  expect((await loadWorkspace()).drafts).toHaveLength(0);
  await click('导入 2 条草稿');
  await waitFor(() => expect(location.hash).toBe('#queue'));
  const workspace = await loadWorkspace();
  expect(workspace.drafts.map(d => d.body).sort()).toEqual(['我的修订', '第二条'].sort());
  for (const draft of workspace.drafts) {
    expect(draft).toMatchObject({ materialIds: ['original'], kind: 'short', status: 'draft', topic: source.title });
  }
  expect(workspace.publications).toHaveLength(0);
  expect(get).toHaveBeenCalledTimes(1);
});

it('网页受限时可手动粘贴摘录，重新打开时直接使用本机正文', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: '网页拒绝访问' }, { status: 403 })));
  const first = render(<App />);
  await click('提取正文');
  expect(await screen.findByText('网页拒绝访问')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('正文 Markdown'), { target: { value: '我的摘录' } });
  await click('保存正文');
  await screen.findByRole('button', { name: '用正文起稿' });
  first.unmount();
  render(<App />);
  await click('查看正文');
  expect(screen.getByLabelText('正文 Markdown')).toHaveValue('我的摘录');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('多条灵感合并起稿，错误 JSON 不落盘，纯文本分隔回导后关联两条来源', async () => {
  await saveMaterialLocal({ ...source, id: 'other', title: '第二篇', body: '有待核查的观点', url: '', normalizedUrl: '' });
  render(<App />);
  await click('选择 本地工具实测');
  await click('选择 第二篇');
  await click('AI 起稿');
  const text = screen.getByLabelText('Prompt 预览') as HTMLTextAreaElement;
  expect(text.value).toContain('有待核查的观点');
  expect(text.value).toContain(source.body);
  await click('2 · 粘贴结果');
  const input = screen.getByLabelText('粘贴 AI 结果');
  fireEvent.change(input, { target: { value: '{"posts":' } });
  await click('解析预览');
  expect(await screen.findByRole('alert')).toHaveTextContent('JSON 格式有误');
  expect((await loadWorkspace()).drafts).toHaveLength(0);
  fireEvent.change(input, { target: { value: '实测一\n---\n实测二' } });
  await click('解析预览');
  await click('导入 2 条草稿');
  await waitFor(() => expect(location.hash).toBe('#queue'));
  const { drafts } = await loadWorkspace();
  expect(drafts).toHaveLength(2);
  for (const draft of drafts) expect(draft.materialIds?.sort()).toEqual(['original', 'other']);
});

it('手动摘录遇到超长素材标题仍可备份，后续编辑个人笔记不丢正文和其他出处', async () => {
  const relatedSources = [{ source: '官网', title: '全文', author: '作者', url: 'https://example.org/story' }];
  await saveMaterialLocal({ ...source, title: '长'.repeat(501), relatedSources });
  render(<App />);
  await click('提取正文');
  const text = await screen.findByLabelText('正文 Markdown');
  await waitFor(() => expect(text).toBeEnabled());
  fireEvent.change(text, { target: { value: '手动摘录' } });
  await click('保存正文');
  await screen.findByRole('button', { name: '用正文起稿' });
  await click('关闭');
  await click('编辑');
  fireEvent.change(screen.getByLabelText('想法和链接'), { target: { value: '修订标题\n修订笔记' } });
  await click('保存修改');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const [material] = (await loadIdeasWorkspace()).materials;
  expect(material).toMatchObject({ title: '修订标题', body: '修订笔记', article: { markdown: '手动摘录' }, relatedSources });
  const data = await buildWorkspaceBackup({});
  expect(() => validateBackupJson(JSON.stringify(data))).not.toThrow();
});
