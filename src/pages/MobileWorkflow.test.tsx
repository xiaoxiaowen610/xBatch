import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { composeUrl } from '../components/PostActions';
import { clearWorkspace, loadIdeasWorkspace, loadWorkspace, setMeta } from '../lib/db';
import { ALL_SUBSCRIPTION_SOURCE_IDS, SUBSCRIPTION_META_KEY } from '../lib/subscription';
import { makeDraft } from '../test/fixtures';
import { EditorPage } from './EditorPage';

beforeEach(async () => {
  await clearWorkspace();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/#discover');
  await setMeta(SUBSCRIPTION_META_KEY, JSON.stringify({ pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS }));
});

const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const enter = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

it('快记自动恢复文本，可直接带内容转草稿，返回原筛选并清理暂存', async () => {
  render(<App />);
  await click('查看示例');
  fireEvent.click(screen.getByRole('tab', { name: 'AI 编程' }));
  await click('快记或写草稿');
  enter('想法和链接', '用一个项目实测两个工具');
  await click('关闭');
  await click('快记或写草稿');
  expect(screen.getByLabelText('想法和链接')).toHaveValue('用一个项目实测两个工具');
  await click('写草稿');
  expect(await screen.findByLabelText('稿件正文')).toHaveValue('用一个项目实测两个工具');
  await click('返回');
  expect(await screen.findByRole('tab', { name: 'AI 编程' })).toHaveAttribute('aria-selected', 'true');
  await click('快记或写草稿');
  expect(screen.getByLabelText('想法和链接')).toHaveValue('');
});

it('记观点保留原文和旧笔记，连续记录不会重复创建素材，起草可直接使用', async () => {
  render(<App />);
  await click('查看示例');
  const article = within(screen.getByText('Claude Code 的 /batch 适合哪些任务？').closest('article')!);
  for (const text of ['先用三个文件复现', '再测一组有依赖的任务']) {
    fireEvent.click(article.getByRole('button', { name: '记观点' }));
    enter('我的观点', text);
    await click('保存观点');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
  const { materials } = await loadIdeasWorkspace();
  expect(materials).toHaveLength(1);
  expect(materials[0].body).toContain('先用三个文件复现');
  expect(materials[0].body).toContain('再测一组有依赖的任务');
  expect(materials[0].url).toMatch(/^https:/);
  fireEvent.click(article.getByRole('button', { name: '起草' }));
  const draft = await screen.findByLabelText<HTMLTextAreaElement>('稿件正文');
  expect(draft.value).toContain('再测一组有依赖的任务');
  expect(draft.value).toContain(materials[0].url);
});

it('短帖预填和复制使用同一份纯文本，打开 X 不计为已发布，长文和过长链接回退', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<App />);
  await click('快记或写草稿');
  enter('想法和链接', '**实测 A&B**\n#AI + 1');
  await click('写草稿');
  await screen.findByLabelText('稿件正文');
  const link = screen.getByRole('link', { name: '去 X 发布' });
  const url = new URL(link.getAttribute('href')!);
  expect(url.origin + url.pathname).toBe('https://x.com/intent/tweet');
  expect(url.searchParams.get('text')).toBe('实测 A&B\n#AI + 1');
  link.addEventListener('click', e => e.preventDefault());
  fireEvent.click(link);
  expect(writeText).toHaveBeenCalledWith(url.searchParams.get('text'));
  expect((await loadWorkspace()).publications).toHaveLength(0);
  await click('预览');
  expect(screen.getByRole('link', { name: '去 X 发布' })).toHaveAttribute('href', url.href);
  expect(composeUrl(makeDraft({ body: '长'.repeat(600) }))).toBe('https://x.com/compose/post');
  expect(composeUrl(makeDraft({ kind: 'long', body: '长文' }))).toBe('https://x.com/compose/post');
  await click('标记已发布');
  const modal = await screen.findByRole('dialog', { name: '确认发布记录' });
  expect(within(modal).getByRole('button', { name: '确认已发布' }).closest('footer')).toBeTruthy();
  expect((await loadWorkspace()).publications).toHaveLength(0);
});

it('打开素材抽屉后按失焦前的光标位置插入', () => {
  const draft = makeDraft({ body: '开头结尾' });
  const url = 'https://example.com/article';
  render(<EditorPage draft={draft} assets={[]} relatedMaterials={[{
    id: 'm', title: '来源', body: '摘要', url, normalizedUrl: url, source: 'HN', category: 'idea',
    author: '', topicTag: '', assetIds: [], createdAt: draft.createdAt, updatedAt: draft.updatedAt,
  }]} saveState="local" online onToast={vi.fn()} onBack={vi.fn()} onNew={vi.fn()}
    onCopy={vi.fn()} onConfirm={vi.fn()} onSave={async d => d} />);
  const field = screen.getByLabelText<HTMLTextAreaElement>('稿件正文');
  field.focus();
  field.setSelectionRange(2, 2);
  field.blur();
  fireEvent.click(screen.getByRole('button', { name: '素材 (1)' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /观点拆解/ }));
  expect(field.value).toMatch(/^开头\n\n核心判断：[^]*\n\n结尾$/);
});

it('今天和待发布共用同一条预填链接，粘贴原帖后取消仍不会计数', async () => {
  window.history.replaceState(null, '', '/#today');
  const post = 'https://x.com/example/status/514514';
  const content = '换行、空格和 #Codex\n**都能保留**';
  const readText = vi.fn(async () => post);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
  render(<App />);
  await screen.findByRole('heading', { name: '今天' });
  await click('快记或写草稿');
  enter('想法和链接', content);
  await click('写草稿');
  await click('标为就绪');
  const href = (await screen.findByRole('link', { name: '去 X 发布' })).getAttribute('href')!;
  expect(new URL(href).searchParams.get('text')).toBe(content.replaceAll('**', ''));
  const nav = within(screen.getByRole('navigation', { name: '移动导航' }));
  fireEvent.click(nav.getByRole('link', { name: '待发布' }));
  expect(await screen.findByRole('link', { name: '去 X 发布' })).toHaveAttribute('href', href);
  await click('标记已发布');
  await click('粘贴');
  await waitFor(() => expect(screen.getByLabelText('原帖链接（可稍后补）')).toHaveValue(post));
  await click('取消');
  expect((await loadWorkspace()).publications).toHaveLength(0);
});

it('待补标记不能通过直达 X 的入口发出', async () => {
  render(<App />);
  await screen.findByRole('heading', { name: '发现' });
  await click('快记或写草稿');
  enter('想法和链接', '[待补] 还没测过');
  await click('写草稿');
  expect(await screen.findByRole('button', { name: '去 X 发布' })).toBeDisabled();
  expect(screen.queryByRole('link', { name: '去 X 发布' })).toBeNull();
});

it('从发现页打开原文、记观点并保存正文，关闭后回到原详情，只有一条素材', async () => {
  render(<App />);
  await click('查看示例');
  const title = '把网页转成干净的 Markdown，交给 AI 读';
  const card = screen.getByText(title).closest('button')!;
  fireEvent.click(card);
  const get = vi.fn(async () => new Response('# 项目说明\n\n使用示例'));
  vi.stubGlobal('fetch', get);
  await click('查看原文');
  const preview = within(await screen.findByRole('dialog', { name: '项目 README' }));
  await preview.findByText('使用示例');
  expect((await loadIdeasWorkspace()).materials).toHaveLength(0);
  fireEvent.click(preview.getByRole('button', { name: '记观点' }));
  enter('我的观点', '测试 Markdown 表格转换');
  await click('保存观点');
  await waitFor(() => expect(screen.queryByLabelText('我的观点')).toBeNull());
  fireEvent.click(preview.getByRole('button', { name: '保存正文' }));
  await preview.findByRole('button', { name: '用正文起稿' });
  fireEvent.click(preview.getByRole('button', { name: '关闭' }));
  expect(screen.getByRole('dialog', { name: '选题线索详情' })).toHaveTextContent(title);
  const { materials } = await loadIdeasWorkspace();
  expect(materials).toHaveLength(1);
  expect(materials[0].body).toContain('测试 Markdown 表格转换');
  expect(materials[0].article?.markdown).toContain('使用示例');
  expect(get).toHaveBeenCalledTimes(1);
});

function switchVisibility(hidden: boolean) {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  fireEvent(document, new Event('visibilitychange'));
}

async function handoffToX() {
  const link = await screen.findByRole('link', { name: '去 X 发布' });
  link.addEventListener('click', event => event.preventDefault(), { once: true });
  fireEvent.click(link);
}

it('返回 X 发布核对只弹一次，可回去编辑，明确确认后才生成记录', async () => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => {}) } });
  render(<App />);
  await click('快记或写草稿');
  enter('想法和链接', '测试切回工作台');
  await click('写草稿');
  await click('预览');
  await handoffToX();
  switchVisibility(false);
  expect(screen.queryByRole('dialog')).toBeNull();
  switchVisibility(true);
  switchVisibility(false);
  const review = await screen.findByRole('dialog', { name: '确认发布记录' });
  expect(within(review).getByLabelText('实际正文')).toHaveValue('测试切回工作台');
  expect((await loadWorkspace()).publications).toHaveLength(0);
  await click('继续编辑');
  expect(await screen.findByLabelText('稿件正文')).toHaveValue('测试切回工作台');
  switchVisibility(true);
  switchVisibility(false);
  expect(screen.queryByRole('dialog')).toBeNull();
  await handoffToX();
  switchVisibility(true);
  switchVisibility(false);
  await click('确认已发布');
  await waitFor(async () => expect((await loadWorkspace()).publications).toHaveLength(1));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  switchVisibility(true);
  switchVisibility(false);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('待发布页从 X 切回后可直接转入对应稿件继续编辑', async () => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => {}) } });
  render(<App />);
  await click('快记或写草稿');
  enter('想法和链接', '待发布里选中的那条');
  await click('写草稿');
  await click('标为就绪');
  const nav = within(screen.getByRole('navigation', { name: '移动导航' }));
  fireEvent.click(nav.getByRole('link', { name: '待发布' }));
  await handoffToX();
  switchVisibility(true);
  switchVisibility(false);
  await click('继续编辑');
  expect(await screen.findByLabelText('稿件正文')).toHaveValue('待发布里选中的那条');
  expect((await loadWorkspace()).publications).toHaveLength(0);
});

it('X 在后台打开、用户继续操作工作台时，下一次切换应用不弹无关核对', async () => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => {}) } });
  render(<App />);
  await click('快记或写草稿');
  enter('想法和链接', '不应被计数');
  await click('写草稿');
  await handoffToX();
  fireEvent.pointerDown(screen.getByLabelText('稿件正文'));
  switchVisibility(true);
  switchVisibility(false);
  expect((await loadWorkspace()).publications).toHaveLength(0);
  expect(screen.queryByRole('dialog')).toBeNull();
});
