import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useWorkspace } from './useWorkspace';
import { changeEntries, clearWorkspace, getMeta, loadIdeasWorkspace, loadWorkspace, saveMaterialLocal, saveTopicLocal, saveTopicMaterialLocal } from '../lib/db';
import { entryStore, localEntry } from '../lib/routine';
import { defaultPlan } from '../lib/planner';
import { deferred } from '../test/fixtures';
import type { Material, SessionInfo, SyncOperation } from '../types';

const cloud = vi.hoisted(() => ({
  pushOperation: vi.fn(),
  fetchRemoteWorkspace: vi.fn(),
  pushEntry: vi.fn(),
  currentSession: vi.fn(),
  signOutCloud: vi.fn(),
}));

vi.mock('../lib/cloud', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/cloud')>(),
  ...cloud,
  cloudConfigured: true,
  onSessionChange: () => () => undefined,
}));

beforeEach(async () => {
  await clearWorkspace();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  cloud.currentSession.mockReset().mockResolvedValue({ userId: 'owner', email: 'owner@example.com' });
  cloud.signOutCloud.mockReset().mockResolvedValue(undefined);
  cloud.pushOperation.mockReset();
  cloud.pushEntry.mockReset();
  cloud.fetchRemoteWorkspace.mockReset().mockResolvedValue({ drafts: [], publications: [], assets: [] });
});

it('同一素材上传时再编辑，首版回执不能丢弃未上传的第二版', async () => {
  const { result } = renderHook(useWorkspace);
  await waitFor(() => expect(result.current.lastSynced).toBeTruthy());
  const pending = deferred<void>();
  let remote: Material | undefined;
  cloud.pushOperation.mockImplementation(async (_s: SessionInfo, op: SyncOperation) => {
    if (op.entity !== 'material') throw Error(op.entity);
    if (!remote) await pending.promise;
    remote = { ...op.material, synced: true };
  });
  cloud.fetchRemoteWorkspace.mockImplementation(async () => ({
    drafts: [], assets: [], publications: [], materials: remote ? [remote] : [],
  }));
  const input = { title: '素材', url: '', source: '随手记', category: 'idea' as const, author: '', assetIds: [], topicTag: '', body: 'initial' };
  await act(async () => { await result.current.saveMaterial(input); });
  await waitFor(() => expect(cloud.pushOperation).toHaveBeenCalledTimes(1));
  const id = result.current.materials[0].id;
  await act(async () => { await result.current.saveMaterial({ ...input, id, body: 'second' }); });
  const queue = (await loadWorkspace()).outbox;
  expect(queue.some((op) => op.entity === 'material' && op.material.body === 'second')).toBe(true);
  await act(async () => { pending.resolve(); });
  await waitFor(() => expect(remote?.body).toBe('second'));
  await waitFor(() => expect(result.current.saveState).toBe('synced'));
  expect((await loadIdeasWorkspace()).materials[0].body).toBe('second');
  expect((await loadWorkspace()).outbox).toHaveLength(0);
  await act(async () => { await result.current.logout(); });
  expect(remote?.body).toBe('second');
});

it('A 窗口新排期上传失败，B 窗口同步后退出应保护未同步排期', async () => {
  cloud.pushEntry.mockRejectedValue(new Error('模拟排期上传超时'));
  const a = renderHook(useWorkspace);
  await waitFor(() => expect(a.result.current.lastSynced).toBeTruthy());
  const b = renderHook(useWorkspace);
  await waitFor(() => expect(b.result.current.lastSynced).toBeTruthy());
  await act(async () => { await a.result.current.saveEntry('plan', { ...defaultPlan(), times: ['09:00'] }); });
  await waitFor(() => expect(a.result.current.error).toBe('模拟排期上传超时'));
  await waitFor(() => expect(b.result.current.syncing).toBe(false));
  expect(a.result.current.pendingCount).toBe(1);
  expect(await getMeta(entryStore)).toContain('09:00');
  a.unmount();
  await act(async () => { await b.result.current.sync().catch(() => undefined); });
  expect(b.result.current.pendingCount).toBe(1);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await act(async () => { await b.result.current.logout(); });
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('未同步'));
  expect(cloud.signOutCloud).not.toHaveBeenCalled();
  expect((await getMeta(entryStore)) || '').toContain('09:00');
});

it('另一窗口只在共享存储写入的排期，未经手动同步直接退出也要检查', async () => {
  const { result } = renderHook(useWorkspace);
  await waitFor(() => expect(result.current.lastSynced).toBeTruthy());
  await changeEntries(() => ({ plan: localEntry('plan', defaultPlan()) }));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await act(async () => { await result.current.logout(); });
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('未同步'));
  expect(cloud.signOutCloud).not.toHaveBeenCalled();
  expect(await getMeta(entryStore)).toBeTruthy();
});

it('注销请求等待期间另一窗口刚写入的排期应留在本机', async () => {
  const { result } = renderHook(useWorkspace);
  await waitFor(() => expect(result.current.lastSynced).toBeTruthy());
  cloud.signOutCloud.mockImplementationOnce(() => changeEntries(() => ({ plan: localEntry('plan', defaultPlan()) })));
  await act(async () => { await result.current.logout(); });
  expect(await getMeta(entryStore)).toContain('plan');
  expect(result.current.error).toContain('保留');
});

it('本机模式重新聚焦可看到共享排期，旧窗口保存不能覆盖修改', async () => {
  cloud.currentSession.mockResolvedValue(null);
  const { result } = renderHook(useWorkspace);
  await waitFor(() => expect(result.current.ready).toBe(true));
  const stale = result.current.saveEntry;
  const plan = { ...defaultPlan(), times: ['10:10'] };
  await changeEntries(() => ({ plan: localEntry('plan', plan) }));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await waitFor(() => expect(result.current.entries.plan?.value).toEqual(plan));
  await expect(stale('plan', defaultPlan())).rejects.toThrow('另一端已更新');
  expect(await getMeta(entryStore)).toContain('10:10');
});

it('本机导出和恢复预览都以共享存储内最新排期为准', async () => {
  cloud.currentSession.mockResolvedValue(null);
  const { result } = renderHook(useWorkspace);
  await waitFor(() => expect(result.current.ready).toBe(true));
  const plan = { ...defaultPlan(), times: ['12:34'] };
  await changeEntries(() => ({ plan: localEntry('plan', plan) }));
  const backup = await act(async () => result.current.exportBackup());
  expect(backup.entries.plan).toEqual(plan);
  const preview = await act(async () => result.current.previewBackup(JSON.stringify(backup)));
  expect(preview.duplicates.some(item => item.id === 'plan')).toBe(true);
});

it('同毫秒内再改选题和关联，旧回执不能确认更新后的队列', async () => {
  const { result } = renderHook(useWorkspace);
  await waitFor(() => expect(result.current.lastSynced).toBeTruthy());
  const now = new Date().toISOString();
  const topic = { id: crypto.randomUUID(), title: '主题', summary: '初稿', createdAt: now, updatedAt: now, synced: false };
  const materialId = crypto.randomUUID();
  const relation = {
    id: topic.id + ':' + materialId, topicId: topic.id, materialId, note: '初稿', section: 'viewpoint' as const,
    position: 0, createdAt: now, updatedAt: now, synced: false,
  };
  await saveTopicLocal({ ...topic, restored: true }, true);
  await saveTopicMaterialLocal({ ...relation, restored: true }, true);
  cloud.pushOperation.mockImplementation(async (_s: SessionInfo, op: SyncOperation) => {
    if (op.entity === 'topic') await saveTopicLocal({ ...topic, summary: '二稿' }, true);
    if (op.entity === 'topic_material') await saveTopicMaterialLocal({ ...relation, note: '二稿' }, true);
  });
  await act(async () => { await result.current.sync(); });
  expect((await loadWorkspace()).outbox).toHaveLength(2);
  const ideas = await loadIdeasWorkspace();
  expect(ideas.topics[0]).toMatchObject({ synced: false, restored: true });
  expect(ideas.topicMaterials[0]).toMatchObject({ synced: false, restored: true });
  cloud.pushOperation.mockResolvedValue(undefined);
  await act(async () => { await result.current.sync(); });
  expect((await loadWorkspace()).outbox).toHaveLength(0);
  expect(result.current.topics[0]).toMatchObject({ summary: '二稿', synced: true, restored: false });
  expect(result.current.topicMaterials[0]).toMatchObject({ note: '二稿', synced: true, restored: false });
});

it('旧的同链接合并回执不能删掉新编辑，再次核对内容一致时不生成重复副本', async () => {
  const { result } = renderHook(useWorkspace);
  await waitFor(() => expect(result.current.lastSynced).toBeTruthy());
  const now = new Date().toISOString();
  const material: Material = {
    id: crypto.randomUUID(), title: '教程', url: 'https://example.org/tool', normalizedUrl: 'https://example.org/tool',
    source: '官网', category: 'tutorial', author: '', assetIds: [], topicTag: '', body: '二稿', createdAt: now, updatedAt: now,
  };
  await saveMaterialLocal({ ...material, body: '初稿', restored: true }, [], true);
  cloud.pushOperation.mockImplementationOnce(async () => {
    await saveMaterialLocal(material, [], true);
    return { deduplicatedMaterial: { ...material, id: crypto.randomUUID(), body: '旧笔记' } };
  });
  await act(async () => { await result.current.sync(); });
  expect(result.current.materials).toMatchObject([{ id: material.id, body: '二稿', restored: true }]);
  expect(result.current.outbox).toHaveLength(1);
  cloud.pushOperation.mockResolvedValue({ deduplicatedMaterial: material });
  await act(async () => { await result.current.sync(); });
  expect(result.current.materials).toMatchObject([{ id: material.id, body: '二稿', synced: true }]);
  expect(result.current.outbox).toHaveLength(0);
});
