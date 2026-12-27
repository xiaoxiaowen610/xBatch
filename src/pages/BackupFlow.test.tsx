import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { clearWorkspace, loadIdeasWorkspace, loadWorkspace, saveDraftLocal, saveMaterialLocal } from '../lib/db';
import { newDraft } from '../lib/drafts';

beforeEach(async () => {
  await clearWorkspace();
  window.history.replaceState(null, '', '/#today');
});

describe('账号与数据管理弹窗 · 备份导出与恢复演练 UI', () => {
  it('从设置弹窗预览重复项并恢复缺失的图文与来源记录，不会覆盖本机草稿或触发发布', async () => {
    const existingDraftId = crypto.randomUUID();
    const restoredDraftId = crypto.randomUUID();
    const restoredMatId = crypto.randomUUID();
    const restoredAssetId = crypto.randomUUID();

    await saveDraftLocal({
      ...newDraft(),
      id: existingDraftId,
      title: '本机保留的今日成稿',
      body: '这条本机成稿不会被备份覆盖',
      status: 'ready',
    }, []);

    await saveMaterialLocal({
      id: crypto.randomUUID(),
      title: '已存在的开源链接',
      body: '保留现有笔记',
      url: 'https://github.com/anthropics/claude-code',
      normalizedUrl: 'https://github.com/anthropics/claude-code',
      source: 'GitHub',
      author: 'Anthropic',
      category: 'opensource',
      topicTag: 'AI 编程',
      assetIds: [],
      createdAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
    });

    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-backup');
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    render(<App />);
    expect(await screen.findByRole('heading', { name: '今天' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '账号与同步设置' }));
    expect(await screen.findByRole('heading', { name: '账号与数据管理' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '导出完整备份' }));
    expect(await screen.findByRole('status')).toHaveTextContent('已导出完整备份');

    const backupPayload = {
      format: 'x-batch-backup',
      version: 1,
      exportedAt: '2026-12-27T05:00:00.000Z',
      topics: [
        {
          id: crypto.randomUUID(),
          title: '恢复演练选题',
          summary: '验证完整图文恢复',
          createdAt: '2026-12-26T00:00:00.000Z',
          updatedAt: '2026-12-26T00:00:00.000Z',
        },
      ],
      materials: [
        {
          id: crypto.randomUUID(),
          title: '重复链接素材',
          body: '旧内容',
          url: 'https://github.com/anthropics/claude-code?utm_source=x',
          normalizedUrl: 'https://github.com/anthropics/claude-code',
          source: 'GitHub',
          author: 'Anthropic',
          category: 'opensource',
          topicTag: 'AI 编程',
          assetIds: [],
          createdAt: '2026-12-25T00:00:00.000Z',
          updatedAt: '2026-12-25T00:00:00.000Z',
        },
        {
          id: restoredMatId,
          title: '新恢复的实测来源',
          body: '带配图的实测素材',
          url: 'https://aihot.news/terms',
          normalizedUrl: 'https://aihot.news/terms',
          source: 'AIHOT',
          author: 'AIHOT',
          category: 'tutorial',
          topicTag: '恢复演练选题',
          assetIds: [restoredAssetId],
          createdAt: '2026-12-26T00:00:00.000Z',
          updatedAt: '2026-12-26T00:00:00.000Z',
        },
      ],
      topicMaterials: [],
      drafts: [
        {
          ...newDraft(),
          id: existingDraftId,
          title: '本机保留的今日成稿',
          body: '备份中的旧正文',
          status: 'ready',
        },
        {
          ...newDraft(),
          id: restoredDraftId,
          title: '从备份恢复的带图成稿',
          body: '恢复演练正文，附实测配图与来源',
          topic: '恢复演练选题',
          status: 'ready',
          assetIds: [restoredAssetId],
          materialIds: [restoredMatId],
        },
      ],
      publications: [],
      assets: [
        {
          id: restoredAssetId,
          draftId: restoredDraftId,
          materialId: restoredMatId,
          mimeType: 'image/png',
          name: 'restored-shot.png',
          createdAt: '2026-12-26T00:00:00.000Z',
          dataBase64: btoa('PNGDATA'),
        },
      ],
      entries: {},
    };

    const file = new File([JSON.stringify(backupPayload)], 'x-batch-backup.json', { type: 'application/json' });
    fireEvent.change(screen.getByLabelText('选择备份文件'), { target: { files: [file] } });

    expect(await screen.findByText(/检测到 2 项重复内容/)).toBeInTheDocument();
    expect(screen.getByText('草稿 1/2')).toBeInTheDocument();
    expect(screen.getByText('素材 1/2')).toBeInTheDocument();
    expect(screen.getByText('原图 1/1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '确认安全恢复' }));
    await waitFor(async () => expect((await loadWorkspace()).drafts).toHaveLength(2));

    const ws = await loadWorkspace();
    const ideas = await loadIdeasWorkspace();
    expect(ws.drafts.find((d) => d.id === existingDraftId)?.body).toBe('这条本机成稿不会被备份覆盖');
    expect(ws.drafts.find((d) => d.id === restoredDraftId)?.assetIds).toEqual([restoredAssetId]);
    expect(ws.assets).toHaveLength(1);
    expect(ws.publications).toHaveLength(0);
    expect(ideas.topics[0]?.title).toBe('恢复演练选题');

    createUrlSpy.mockRestore();
    revokeUrlSpy.mockRestore();
  });
});
