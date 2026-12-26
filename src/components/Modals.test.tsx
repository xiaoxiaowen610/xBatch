import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountModal } from './AccountModal';
import { ConflictModal } from './ConflictModal';
import { ManualCopyModal } from './ManualCopyModal';
import { PublishModal } from './PublishModal';
import { dateTimeLocalValue } from '../lib/format';
import { makeDraft, makePublication } from '../test/fixtures';
import type { DraftConflict, Publication } from '../types';

function renderPublish() {
  const draft = makeDraft({ body: '**实际正文**' });
  const onConfirm = vi.fn(async (): Promise<Publication> => makePublication(draft));
  const onClose = vi.fn();
  const onHold = vi.fn(async () => undefined);
  render(<PublishModal draft={draft} assets={[]} intentId={crypto.randomUUID()} onClose={onClose} onHold={onHold} onConfirm={onConfirm} />);
  return { draft, onConfirm, onClose, onHold };
}

describe('发布确认', () => {
  it('展示纯文本正文，取消和暂存都不创建发布记录', async () => {
    const { onConfirm, onClose, onHold } = renderPublish();
    expect(screen.getByLabelText('实际正文')).toHaveValue('实际正文');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '暂存核对' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
    expect(onHold).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('拒绝空正文', () => {
    const { onConfirm } = renderPublish();
    fireEvent.change(screen.getByLabelText('实际正文'), { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: '确认已发布' }));
    expect(screen.getByRole('alert')).toHaveTextContent('实际正文不能为空');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('拒绝伪造的 X 链接', () => {
    const { onConfirm } = renderPublish();
    fireEvent.change(screen.getByLabelText('原帖链接（可稍后补）'), { target: { value: 'https://x.com.evil.example/a/status/123' } });
    fireEvent.click(screen.getByRole('button', { name: '确认已发布' }));
    expect(screen.getByRole('alert')).toHaveTextContent('数字编号');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('拒绝明显晚于当前时间的发布记录', () => {
    const { onConfirm } = renderPublish();
    fireEvent.change(screen.getByLabelText('实际发布时间'), { target: { value: dateTimeLocalValue(new Date(Date.now() + 10 * 60_000)) } });
    fireEvent.click(screen.getByRole('button', { name: '确认已发布' }));
    expect(screen.getByRole('alert')).toHaveTextContent('晚于当前时间');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('保存有效正文、链接和发布时间', async () => {
    const { draft, onConfirm } = renderPublish();
    const url = 'https://x.com/example/status/123456';
    fireEvent.change(screen.getByLabelText('实际正文'), { target: { value: '  实际发出的版本  ' } });
    fireEvent.change(screen.getByLabelText('原帖链接（可稍后补）'), { target: { value: url } });
    fireEvent.click(screen.getByRole('button', { name: '确认已发布' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm).toHaveBeenCalledWith(draft, '实际发出的版本', url, expect.any(String), expect.any(String));
  });
});

describe('失败降级', () => {
  it('手动复制弹窗自动全选正文', async () => {
    render(<ManualCopyModal text="手动复制的完整正文" onClose={vi.fn()} />);
    const field = screen.getByDisplayValue('手动复制的完整正文') as HTMLTextAreaElement;
    await waitFor(() => expect(field).toHaveFocus());
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe('手动复制的完整正文'.length);
  });

  it('冲突处理失败时保留弹窗并显示原因，不产生未处理 Promise', async () => {
    const local = makeDraft({ body: '本机内容' });
    const conflict: DraftConflict = {
      id: crypto.randomUUID(), draftId: local.id, detectedAt: new Date().toISOString(),
      local: { operationId: crypto.randomUUID(), entity: 'draft', queuedAt: new Date().toISOString(), baseVersion: 1, draft: local },
      remote: { ...local, version: 2, body: '云端内容' },
    };
    const onResolve = vi.fn(async (_conflict: DraftConflict, _choice: 'both' | 'local' | 'remote') => { throw new Error('本机存储空间不足'); });
    render(<ConflictModal conflict={conflict} onResolve={onResolve} />);
    fireEvent.click(screen.getByRole('button', { name: '使用本机版本' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('本机存储空间不足');
    expect(screen.getByRole('heading', { name: '发现两个修改版本' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '使用本机版本' })).toBeEnabled();
  });

  it('登录失败保留邮箱并显示服务端错误', async () => {
    const onConnect = vi.fn(async () => { throw new Error('邮件服务暂不可用'); });
    render(<AccountModal configured session={null} online saveState="local" pendingCount={0} lastSynced="" onClose={vi.fn()} onConnect={onConnect} onSync={vi.fn()} onLogout={vi.fn()} onToast={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('登录邮箱'), { target: { value: 'owner@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: '发送登录链接' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('邮件服务暂不可用');
    expect(screen.getByPlaceholderText('you@example.com')).toHaveValue('owner@example.com');
    expect(screen.getByRole('button', { name: '发送登录链接' })).toBeEnabled();
  });
});
