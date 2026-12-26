import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspace } from './useWorkspace';
import { clearWorkspace, loadWorkspace } from '../lib/db';
import { VersionConflict } from '../lib/cloud';
import { deferred, makeAsset, makeDraft } from '../test/fixtures';
import type { SessionInfo, SyncOperation } from '../types';

const cloud = vi.hoisted(() => ({
  session: null as SessionInfo | null,
  listener: undefined as ((session: SessionInfo | null) => void) | undefined,
  pushOperation: vi.fn(),
  fetchRemoteWorkspace: vi.fn(),
  signOutCloud: vi.fn(),
}));

vi.mock('../lib/cloud', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/cloud')>();
  return {
    ...actual,
    cloudConfigured: true,
    currentSession: () => Promise.resolve(cloud.session),
    onSessionChange: (callback: (session: SessionInfo | null) => void) => {
      cloud.listener = callback;
      return () => { cloud.listener = undefined; };
    },
    pushOperation: cloud.pushOperation,
    fetchRemoteWorkspace: cloud.fetchRemoteWorkspace,
    signOutCloud: cloud.signOutCloud,
  };
});

type Workspace = ReturnType<typeof useWorkspace>;
const account: SessionInfo = { userId: crypto.randomUUID(), email: 'owner@example.com' };
let workspace: Workspace;

function Harness() {
  workspace = useWorkspace();
  return null;
}

function acceptOperation(_session: SessionInfo, operation: SyncOperation) {
  if (operation.entity === 'draft') return { ...operation.draft, version: operation.baseVersion + 1, localRevision: 1, queuedRevision: 1 };
  if (operation.entity === 'publication') return { ...operation.publication, synced: true };
}

beforeEach(async () => {
  await clearWorkspace();
  cloud.session = null;
  cloud.listener = undefined;
  cloud.pushOperation.mockReset();
  cloud.pushOperation.mockImplementation(acceptOperation);
  cloud.fetchRemoteWorkspace.mockReset();
  cloud.fetchRemoteWorkspace.mockResolvedValue({ drafts: [], publications: [], assets: [] });
  cloud.signOutCloud.mockReset();
  cloud.signOutCloud.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

async function renderWorkspace(session: SessionInfo | null = null, initiallyOnline = true) {
  cloud.session = session;
  let online = initiallyOnline;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  render(<Harness />);
  await waitFor(() => expect(workspace.ready).toBe(true));
  await act(async () => { await Promise.resolve(); });
  return {
    setOnline(value: boolean) {
      online = value;
      window.dispatchEvent(new Event(value ? 'online' : 'offline'));
    },
  };
}

async function save(draft: Parameters<Workspace['saveDraft']>[0], additions: Parameters<Workspace['saveDraft']>[1] = []) {
  let saved!: Awaited<ReturnType<Workspace['saveDraft']>>;
  await act(async () => { saved = await workspace.saveDraft(draft, additions); });
  return saved;
}

async function flushTimers() {
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 1000)); });
}

describe('本机保存、离线与恢复', () => {
  it('未登录时正文和图片写入 IndexedDB，不产生网络请求', async () => {
    await renderWorkspace();
    const asset = makeAsset('');
    const draft = makeDraft({ assetIds: [asset.id] });
    asset.draftId = draft.id;
    await save(draft, [asset]);

    const stored = await loadWorkspace();
    expect(stored.drafts[0].body).toBe('原始正文');
    await expect(stored.assets[0].blob.text()).resolves.toBe('original-image');
    expect(workspace.saveState).toBe('local');
    expect(cloud.pushOperation).not.toHaveBeenCalled();
  });

  it('离线修改进入队列，恢复网络后自动同步', async () => {
    const connection = await renderWorkspace(account, false);
    const draft = makeDraft({ body: '地铁里的修改' });
    await save(draft);
    await flushTimers();
    expect(workspace.outbox.some((item) => item.entity === 'draft' && item.draft.body === '地铁里的修改')).toBe(true);
    expect(cloud.pushOperation).not.toHaveBeenCalled();

    await act(async () => {
      connection.setOnline(true);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(workspace.error).toBe(''));
    await vi.waitFor(() => expect(workspace.outbox).toHaveLength(0));
    expect(cloud.pushOperation).toHaveBeenCalledWith(account, expect.objectContaining({ entity: 'draft' }));
    expect(workspace.drafts[0].version).toBe(1);
    expect(workspace.error).toBe('');
  });

  it('同步进行中的新稿件也会在本轮结束后继续提交', async () => {
    await renderWorkspace(account);
       const first = makeDraft({ title: '第一条' });
    const second = makeDraft({ title: '同步期间新增的第二条' });
    const response = deferred<ReturnType<typeof acceptOperation>>();
    cloud.pushOperation.mockImplementationOnce(() => response.promise);
    await save(first);
    await flushTimers();
    expect(cloud.pushOperation).toHaveBeenCalledTimes(1);

    await save(second);
    await flushTimers();
    await act(async () => {
      response.resolve({ ...first, version: 1, localRevision: 1, queuedRevision: 1 });
      await Promise.resolve();
    });

    await vi.waitFor(() => {
      expect(cloud.pushOperation).toHaveBeenCalledWith(account, expect.objectContaining({
        entity: 'draft',
        draft: expect.objectContaining({ id: second.id }),
      }));
    });
    await vi.waitFor(() => expect(workspace.outbox.filter((item) => item.entity === 'draft' && item.draft.id === second.id)).toHaveLength(0));
  });
});

describe('冲突与账号安全', () => {
  async function createConflict() {
    await renderWorkspace(account);
       const local = makeDraft({ body: '本机修改' });
    cloud.pushOperation.mockRejectedValue(new VersionConflict({ ...local, version: 1, body: '云端修改' }));
    await save(local);
    await flushTimers();
    await vi.waitFor(() => expect(workspace.conflicts).toHaveLength(1));
    return local;
  }

  it('保留两份时云端留在原稿，本机另存副本并可继续同步', async () => {
    await createConflict();
    cloud.pushOperation.mockImplementation(acceptOperation);
    await act(async () => { await workspace.resolveConflict(workspace.conflicts[0], 'both'); });
    await act(async () => { await Promise.resolve(); });

    await vi.waitFor(() => expect(workspace.drafts).toHaveLength(2));
    expect(workspace.drafts.find((draft) => draft.body === '云端修改')).toBeDefined();
    expect(workspace.drafts.find((draft) => draft.body === '本机修改')?.title).toContain('本机冲突版');
    expect(workspace.conflicts).toHaveLength(0);
    await vi.waitFor(() => expect(workspace.outbox).toHaveLength(0));
  });

  it('存在未解决冲突时，退出必须警告将丢失本机修改', async () => {
    await createConflict();
    const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await act(async () => { await workspace.logout(); });
    expect(confirmation).toHaveBeenCalledWith(expect.stringContaining('未同步'));
    expect(cloud.signOutCloud).not.toHaveBeenCalled();
    expect(workspace.session).toEqual(account);
    expect((await loadWorkspace()).conflicts).toHaveLength(1);
  });

  it('同步回执晚于退出时不会写回已清空的工作区', async () => {
    await renderWorkspace(account);
       const response = deferred<ReturnType<typeof acceptOperation>>();
    cloud.pushOperation.mockImplementationOnce(() => response.promise);
    const draft = makeDraft({ body: '退出前仍在传输的稿件' });
    await save(draft);
    await flushTimers();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => { await workspace.logout(); });
    await act(async () => {
      response.resolve({ ...draft, version: 1 });
      await Promise.resolve();
    });

    expect(workspace.session).toBeNull();
    expect(await loadWorkspace()).toEqual({ drafts: [], assets: [], publications: [], outbox: [], conflicts: [] });
  });
});

describe('发布快照', () => {
  it('同一意图重复确认保留首次实际正文，修改草稿不影响快照', async () => {
    await renderWorkspace();
    const draft = makeDraft({ body: 'Markdown **原稿**' });
    const intentId = await workspace.getPublishIntent(draft.id);
    const first = await act(async () => workspace.confirmPublication(draft, '实际发出的版本', '', new Date().toISOString(), intentId));
    const second = await act(async () => workspace.confirmPublication({ ...draft, body: '后来修改的草稿' }, '不应覆盖首次快照', '', new Date().toISOString(), intentId));
    expect(second.id).toBe(first.id);
    expect(workspace.publications).toHaveLength(1);
    expect(workspace.publications[0].body).toBe('实际发出的版本');
    expect(workspace.publications[0].synced).toBeUndefined();
  });

  it('另一设备返回规范意图后合并记录，重复确认不再发布', async () => {
    await renderWorkspace(account);
    const draft = makeDraft({ body: '等待跨设备确认的正文' });
    await save(draft);
    await flushTimers();
    await vi.waitFor(() => expect(workspace.outbox).toHaveLength(0));

    const canonicalId = crypto.randomUUID();
    const canonicalIntent = crypto.randomUUID();
    cloud.pushOperation.mockImplementation((session, operation) => {
      if (operation.entity === 'publication') {
        return { ...operation.publication, id: canonicalId, intentId: canonicalIntent, body: '另一设备的首次快照', synced: true };
      }
      return acceptOperation(session, operation);
    });
    const intentId = await workspace.getPublishIntent(draft.id);
    const first = await act(async () => workspace.confirmPublication(draft, draft.body, '', new Date().toISOString(), intentId));
    expect(first.intentId).toBe(intentId);

    await vi.waitFor(() => {
      expect(workspace.publications[0]?.intentId).toBe(canonicalIntent);
      expect(workspace.outbox).toHaveLength(0);
    });
    expect(workspace.publications).toHaveLength(1);
    expect(workspace.publications[0]).toMatchObject({ id: canonicalId, body: '另一设备的首次快照', synced: true });
    const publicationCalls = cloud.pushOperation.mock.calls.filter(([, operation]) => operation.entity === 'publication');
    expect(publicationCalls).toHaveLength(1);

    const repeated = await act(async () => workspace.confirmPublication(draft, '不应再次发布', '', new Date().toISOString(), intentId));
    expect(repeated.id).toBe(canonicalId);
    expect(workspace.publications).toHaveLength(1);
    expect(cloud.pushOperation.mock.calls.filter(([, operation]) => operation.entity === 'publication')).toHaveLength(1);
  });
});
