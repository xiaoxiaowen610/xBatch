import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EditorPage } from './EditorPage';
import { makeAsset, makeDraft } from '../test/fixtures';
import type { Asset, Draft } from '../types';

function renderEditor(draft = makeDraft(), onSave = vi.fn(async (next: Draft, _additions?: Asset[]) => next)) {
  const onToast = vi.fn();
  const view = render(<EditorPage draft={draft} assets={[]} saveState="local" online onSave={onSave} onCopy={vi.fn()} onBack={vi.fn()} onNew={vi.fn()} onConfirm={vi.fn()} onToast={onToast} />);
  return { draft, onSave, onToast, ...view };
}

describe('编辑器输入与图片', () => {
  it('输入正文并保留换行，标为就绪前等待本机保存', async () => {
    const { draft, onSave, onToast } = renderEditor();
    fireEvent.change(screen.getByLabelText('稿件正文'), { target: { value: '第一行\n第二行' } });
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ body: '第一行\n第二行' }), []));
    fireEvent.click(screen.getByRole('button', { name: '标为就绪' }));
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ id: draft.id, body: '第一行\n第二行', status: 'ready' })));
    expect(onToast).toHaveBeenCalledWith('已加入待发布库存');
  });

  it('拒绝 SVG 和超过 10 MB 的图片', () => {
    const { container, onSave, onToast } = renderEditor();
    const input = container.querySelector('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(['<svg onload=alert(1)>'], 'attack.svg', { type: 'image/svg+xml' })] } });
    expect(onToast).toHaveBeenCalledWith('请选择 PNG、JPG、WebP 或 GIF 图片');
    fireEvent.change(input, { target: { files: [new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })] } });
    expect(onToast).toHaveBeenCalledWith('单张图片请控制在 10 MB 以内');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('每份稿件最多接受四张图片', () => {
    const { container, onSave, onToast } = renderEditor();
    const files = Array.from({ length: 5 }, (_, index) => new File(['image'], `${index}.png`, { type: 'image/png' }));
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files } });
    expect(onToast).toHaveBeenCalledWith('首版每份稿件最多保留 4 张图片');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('从当前稿件移除图片不会删除原图 Blob', async () => {
    const draft = makeDraft();
    const asset = makeAsset(draft.id);
    draft.assetIds = [asset.id];
    const onSave = vi.fn(async (next: Draft) => next);
    render(<EditorPage draft={draft} assets={[asset]} saveState="local" online onSave={onSave} onCopy={vi.fn()} onBack={vi.fn()} onNew={vi.fn()} onConfirm={vi.fn()} onToast={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: `移除图片 ${asset.name}` }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ assetIds: [] }), []));
    expect(asset.blob).toBeDefined();
  });

  it('本机保存失败不会提示已就绪', async () => {
    const onSave = vi.fn(async () => { throw new Error('QuotaExceededError'); });
    const { onToast } = renderEditor(makeDraft(), onSave);
    fireEvent.click(screen.getByRole('button', { name: '标为就绪' }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('保存失败，请复制正文备份后重试'));
    expect(onToast).not.toHaveBeenCalledWith('已加入待发布库存');
  });

  it('无本地未保存改动时自动接收云端新版，连续输入时不被旧回执覆盖', async () => {
    const v1 = makeDraft({ version: 1, title: '初始标题', body: '电脑旧正文' });
    const onSave = vi.fn(async (next: Draft) => next);
    const { rerender } = render(<EditorPage draft={v1} assets={[]} saveState="synced" online onSave={onSave} onCopy={vi.fn()} onBack={vi.fn()} onNew={vi.fn()} onConfirm={vi.fn()} onToast={vi.fn()} />);
    expect(screen.getByLabelText('稿件正文')).toHaveValue('电脑旧正文');

    const v2 = { ...v1, version: 2, body: '手机改后的新正文' };
    rerender(<EditorPage draft={v2} assets={[]} saveState="synced" online onSave={onSave} onCopy={vi.fn()} onBack={vi.fn()} onNew={vi.fn()} onConfirm={vi.fn()} onToast={vi.fn()} />);
    expect(screen.getByLabelText('稿件正文')).toHaveValue('手机改后的新正文');

    fireEvent.change(screen.getByLabelText('稿件标题'), { target: { value: '电脑新标题' } });
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({
      version: 2,
      title: '电脑新标题',
      body: '手机改后的新正文',
    }), []));

    fireEvent.change(screen.getByLabelText('稿件正文'), { target: { value: '正在继续输入的新段落' } });
    rerender(<EditorPage draft={{ ...v2, title: '电脑新标题', version: 3 }} assets={[]} saveState="syncing" online onSave={onSave} onCopy={vi.fn()} onBack={vi.fn()} onNew={vi.fn()} onConfirm={vi.fn()} onToast={vi.fn()} />);
    expect(screen.getByLabelText('稿件正文')).toHaveValue('正在继续输入的新段落');
  });

  it('未填写标题的长文标为就绪时保持空标题，不把首行写死进标题字段', async () => {
    const untitled = makeDraft({ kind: 'long', title: '', body: '长文第一行\n长文第二行' });
    const { onSave } = renderEditor(untitled);
    fireEvent.click(screen.getByRole('button', { name: '标为就绪' }));
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({
      id: untitled.id,
      kind: 'long',
      title: '',
      body: '长文第一行\n长文第二行',
      status: 'ready',
    })));
  });
});

describe('安全渲染', () => {
  it('Markdown 中的 HTML 和脚本只作为文本显示', () => {
    const payload = '<img src=x onerror=alert(1)>\n<script>alert(2)</script>';
    const { container } = renderEditor(makeDraft({ body: payload }));
    fireEvent.click(screen.getByRole('button', { name: '预览', }));
    const preview = container.querySelector('.markdown-preview')!;
    expect(preview.querySelector('img, script')).toBeNull();
    expect(preview).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(preview).toHaveTextContent('<script>alert(2)</script>');
  });
});
