import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { clearWorkspace, loadWorkspace } from './lib/db';

beforeEach(async () => {
  await clearWorkspace();
  window.history.replaceState(null, '', '/#today');
});

function mockClipboard(writeText = vi.fn(async () => undefined)) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  return writeText;
}

async function openApp() {
  render(<App />);
  expect(await screen.findByRole('heading', { name: '今天', })).toBeInTheDocument();
}

async function createDraft(body = '一段用于端到端检查的正文') {
  fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: '新建创作' }));
  const field = await screen.findByRole('textbox', { name: '稿件正文' });
  fireEvent.change(field, { target: { value: body } });
  await waitFor(async () => expect((await loadWorkspace()).drafts[0]?.body).toBe(body));
}

describe('剪贴板与路由', () => {
  it('复制成功时发送纯文本并给出反馈', async () => {
    const writeText = mockClipboard();
    await openApp();
    await createDraft('**加粗正文**');
    fireEvent.click(screen.getByRole('button', { name: '复制', }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('加粗正文'));
    expect(screen.getByRole('status')).toHaveTextContent('正文已复制');
  });

  it('自动复制和兼容复制均失败时，可以手动全选', async () => {
    mockClipboard(vi.fn(async () => { throw new DOMException('denied', 'NotAllowedError'); }));
    Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn(() => false) });
    await openApp();
    await createDraft('需要手动复制的正文');
    fireEvent.click(screen.getByRole('button', { name: '复制', }));
    expect(await screen.findByRole('heading', { name: '请全选复制' })).toBeInTheDocument();
    const field = document.querySelector<HTMLTextAreaElement>('.manual-copy')!;
    await waitFor(() => expect(field).toHaveFocus());
    expect(field.selectionEnd).toBe('需要手动复制的正文'.length);
  });

  it('兼容复制成功时不打开手动弹窗', async () => {
    mockClipboard(vi.fn(async () => { throw new Error('clipboard unavailable'); }));
    Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn(() => true) });
    await openApp();
    await createDraft();
    fireEvent.click(screen.getByRole('button', { name: '复制', }));
    expect(await screen.findByRole('status')).toHaveTextContent('正文已复制');
    expect(screen.queryByRole('heading', { name: '请全选复制' })).not.toBeInTheDocument();
  });

  it('未知路由显示可恢复的 404 页面', async () => {
    window.history.replaceState(null, '', '/#unknown');
    render(<App />);
    expect(await screen.findByRole('heading', { name: '这页不在工作台里' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '回到今天' }));
    expect(screen.getByRole('heading', { name: '今天', })).toBeInTheDocument();
  });

  it('浏览器拒绝偏好存储时仍能打开工作区和新建稿件', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    await openApp();
    await createDraft('存储权限受限时仍可编辑');
    expect(screen.getByRole('textbox', { name: '稿件正文' })).toHaveValue('存储权限受限时仍可编辑');
  });
});

describe('完整手动发布流程', () => {
  it('校验链接、确认一次计数、保存实际正文且不会调用 X 发布 API', async () => {
    await openApp();
    await createDraft('**Markdown 草稿**');
    fireEvent.click(screen.getByRole('button', { name: '标为就绪' }));
    expect(await screen.findByRole('heading', { name: '准备好就发这一条' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '标记已发布', }));
    fireEvent.change(await screen.findByLabelText('原帖链接（可稍后补）'), { target: { value: 'https://x.com/example/status/not-a-number' } });
    fireEvent.click(screen.getByRole('button', { name: '确认已发布' }));
    expect(screen.getByRole('alert')).toHaveTextContent('数字编号');
    fireEvent.change(screen.getByLabelText('原帖链接（可稍后补）'), { target: { value: 'https://x.com/example/status/123456' } });
    fireEvent.change(screen.getByLabelText('实际正文'), { target: { value: '实际发出的版本，与草稿不同' } });
    fireEvent.click(screen.getByRole('button', { name: '确认已发布' }));

    expect(await screen.findByRole('heading', { name: '记录', })).toBeInTheDocument();
    expect(document.querySelector('.record-summary strong')).toHaveTextContent('1');
    fireEvent.click(document.querySelector('.record-row')!);
    expect(screen.getByText('实际发出的版本，与草稿不同')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '查看原帖' })).toHaveAttribute('href', 'https://x.com/example/status/123456');
    expect(screen.getByRole('link', { name: '查看原帖' })).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('修改实际正文、链接和时间后暂存核对，不计入发帖数且重开完整回填', async () => {
    await openApp();
    await createDraft('准备发布的原始短帖');
    fireEvent.click(screen.getByRole('button', { name: '标为就绪' }));
    expect(await screen.findByRole('heading', { name: '准备好就发这一条' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '标记已发布' }));
    fireEvent.change(await screen.findByLabelText('实际正文'), { target: { value: '暂存后的实际发出正文' } });
    fireEvent.change(screen.getByLabelText('原帖链接（可稍后补）'), { target: { value: 'https://x.com/example/status/654321' } });
    fireEvent.change(screen.getByLabelText('实际发布时间'), { target: { value: '2026-12-26T08:30' } });
    fireEvent.click(screen.getByRole('button', { name: '暂存核对' }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: '确认发布记录' })).not.toBeInTheDocument());
    expect((await loadWorkspace()).publications).toHaveLength(0);
    expect(screen.getByRole('heading', { name: '准备好就发这一条' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '标记已发布' }));
    expect(await screen.findByLabelText('实际正文')).toHaveValue('暂存后的实际发出正文');
    expect(screen.getByLabelText('原帖链接（可稍后补）')).toHaveValue('https://x.com/example/status/654321');
    expect(screen.getByLabelText('实际发布时间')).toHaveValue('2026-12-26T08:30');
  });

  it('无标题长文标为就绪后复制不重复首行，显式标题长文保留标题', async () => {
    const writeText = mockClipboard();
    await openApp();
    await createDraft('长文第一行摘要\n长文第二行细节');
    fireEvent.click(screen.getByRole('button', { name: '长文' }));
    fireEvent.click(screen.getByRole('button', { name: '标为就绪' }));

    expect(await screen.findByRole('heading', { name: '准备好就发这一条' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '复制正文' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('长文第一行摘要\n长文第二行细节'));

    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]);
    fireEvent.change(await screen.findByLabelText('稿件标题'), { target: { value: '显式长文标题' } });
    fireEvent.click(screen.getByRole('button', { name: '复制' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('显式长文标题\n\n长文第一行摘要\n长文第二行细节'));
  });
});
