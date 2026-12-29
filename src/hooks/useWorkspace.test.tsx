import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspace } from './useWorkspace';
import { SaveStatus } from '../components/Shell';
import { EditorPage } from '../pages/EditorPage';
import { clearWorkspace, getMeta, loadWorkspace } from '../lib/db';
import { VersionConflict } from '../lib/cloud';
import { deferred, makeAsset, makeDraft } from '../test/fixtures';
import type { Draft, SessionInfo, SyncOperation } from '../types';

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
    // The 900 ms debounce starts a file write, it does not finish the write.
    await waitFor(() => expect(workspace.outbox.some((item) =>
      item.entity === 'draft' && item.draft.body === '地铁里的修改')).toBe(true), { timeout: 3000 });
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
    await waitFor(() => expect(cloud.pushOperation).toHaveBeenCalledTimes(1), { timeout: 3000 });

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

describe('审查复现的跨设备与数据安全回归', () => {
  it('手机更新正文到 v2 后电脑编辑器重新聚焦只改标题，保留 v2 正文；旧基线编辑触发冲突保留两份', async () => {
    const v1 = makeDraft({ version: 1, localRevision: 1, queuedRevision: 1, title: '初始标题', body: '电脑 v1 正文' });
    cloud.fetchRemoteWorkspace.mockResolvedValueOnce({ drafts: [v1], publications: [], assets: [] });

    function EditorHarness() {
      workspace = useWorkspace();
      const current = workspace.drafts[0];
      return current ? (
        <EditorPage
          key={current.id}
          draft={current}
          assets={workspace.assets}
          saveState={workspace.saveState}
          online={workspace.online}
          onSave={workspace.saveDraft}
          onCopy={vi.fn()}
          onBack={vi.fn()}
          onNew={vi.fn()}
          onConfirm={vi.fn()}
          onToast={vi.fn()}
        />
      ) : null;
    }

    cloud.session = account;
    render(<EditorHarness />);
    await waitFor(() => expect(screen.getByLabelText('稿件正文')).toHaveValue('电脑 v1 正文'));

    const v2: Draft = { ...v1, version: 2, body: '手机更新后的 v2 正文', updatedAt: new Date().toISOString() };
    let cloudState = v2;
    cloud.fetchRemoteWorkspace.mockImplementation(async () => ({ drafts: [cloudState], publications: [], assets: [] }));
    cloud.pushOperation.mockImplementation(async (_session: SessionInfo, operation: SyncOperation) => {
      if (operation.entity === 'draft') {
        if (operation.baseVersion !== cloudState.version) throw new VersionConflict(cloudState);
        cloudState = { ...operation.draft, version: cloudState.version + 1, localRevision: 1, queuedRevision: 1 };
        return cloudState;
      }
      return acceptOperation(_session, operation);
    });

    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(screen.getByLabelText('稿件正文')).toHaveValue('手机更新后的 v2 正文'));

    fireEvent.change(screen.getByLabelText('稿件标题'), { target: { value: '电脑只改标题' } });
    await flushTimers();
    await vi.waitFor(() => expect(workspace.outbox).toHaveLength(0));
    expect(cloudState).toMatchObject({ version: 3, title: '电脑只改标题', body: '手机更新后的 v2 正文' });
    expect(workspace.conflicts).toHaveLength(0);

    const remoteV4: Draft = { ...cloudState, version: 4, body: '手机再次改动的 v4 正文' };
    cloudState = remoteV4;
    await act(async () => { await workspace.sync(); });
    await waitFor(() => expect(workspace.drafts[0].version).toBe(4));

    await save({ ...v2, version: 3, title: '持旧基线 v3 的过期修改', body: '旧基线正文' });
    await flushTimers();
    await vi.waitFor(() => expect(workspace.conflicts).toHaveLength(1));
    expect(workspace.conflicts[0].remote.body).toBe('手机再次改动的 v4 正文');
  });

  it('批量拉取 20 篇稿件写入期间退出账号，同步收尾后本机残留为 0', async () => {
    await renderWorkspace(account);
    const twentyDrafts = Array.from({ length: 20 }, (_, index) =>
      makeDraft({ version: 1, localRevision: 1, queuedRevision: 1, title: `远端稿件 ${index + 1}`, body: `内容 ${index + 1}` }),
    );
    cloud.fetchRemoteWorkspace.mockResolvedValueOnce({ drafts: twentyDrafts, publications: [], assets: [] });

    const syncPromise = act(async () => {
      const task = workspace.sync();
      await vi.waitFor(async () => expect((await loadWorkspace()).drafts.length).toBeGreaterThanOrEqual(1));
      await workspace.logout();
      await task.catch(() => undefined);
    });
    await syncPromise;

    expect(workspace.session).toBeNull();
    expect(workspace.drafts).toHaveLength(0);
    expect(await loadWorkspace()).toEqual({ drafts: [], assets: [], publications: [], outbox: [], conflicts: [] });
    expect(await getMeta('workspaceOwner')).toBeUndefined();
    expect(await getMeta('lastSynced')).toBeUndefined();
  });

  it('从草稿移除配图后首次登录同步仍上传发布记录引用的原图，未上传前退出会警告', async () => {
    await renderWorkspace(null);
    const draft = makeDraft({ body: '带图发布的原稿' });
    const asset = makeAsset(draft.id, { synced: false });
    draft.assetIds = [asset.id];
    const savedDraft = await save(draft, [asset]);
    const intentId = await workspace.getPublishIntent(savedDraft.id);
    await act(async () => {
      await workspace.confirmPublication(savedDraft, '发布快照正文', 'https://x.com/example/status/100001', new Date().toISOString(), intentId);
    });
    await save({ ...savedDraft, assetIds: [] });

    const holdSync = deferred<ReturnType<typeof acceptOperation>>();
    cloud.pushOperation.mockImplementationOnce(() => holdSync.promise);
    await act(async () => { cloud.listener?.(account); });
    await vi.waitFor(() => expect(workspace.session).toEqual(account));

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await act(async () => { await workspace.logout(); });
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('未同步'));
    expect((await loadWorkspace()).assets).toHaveLength(1);

    cloud.pushOperation.mockImplementation(acceptOperation);
    await act(async () => {
      holdSync.resolve({ ...savedDraft, assetIds: [], version: 1, localRevision: 1, queuedRevision: 1 });
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(workspace.outbox).toHaveLength(0));

    const assetUploads = cloud.pushOperation.mock.calls.filter(([, op]) => op.entity === 'asset');
    expect(assetUploads).toHaveLength(1);
    expect(assetUploads[0][1].entity === 'asset' && assetUploads[0][1].asset.id).toBe(asset.id);
    expect((await loadWorkspace()).assets[0].synced).toBe(true);
    await waitFor(() => expect(workspace.saveState).toBe('synced'));
  });

  it('登录后离线连续两次修改同一稿件，恢复联网按基线 0、1 依次提交不产生自身冲突', async () => {
    const connection = await renderWorkspace(account, false);
    let serverVersion = 0;
    const submittedBases: number[] = [];
    cloud.pushOperation.mockImplementation(async (_session: SessionInfo, operation: SyncOperation) => {
      if (operation.entity === 'draft') {
        submittedBases.push(operation.baseVersion);
        if (operation.baseVersion !== serverVersion) {
          throw new VersionConflict({ ...operation.draft, version: serverVersion, body: '服务器已有版本' });
        }
        serverVersion += 1;
        return { ...operation.draft, version: serverVersion, localRevision: 1, queuedRevision: 1 };
      }
      return acceptOperation(_session, operation);
    });

    const first = await save(makeDraft({ body: '地铁第一次修改' }));
    await flushTimers();
    await save({ ...first, body: '地铁第二次修改' });
    await flushTimers();
    expect(workspace.outbox.filter((op) => op.entity === 'draft')).toHaveLength(2);

    await act(async () => {
      connection.setOnline(true);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(workspace.outbox).toHaveLength(0));
    expect(submittedBases).toEqual([0, 1]);
    expect(workspace.conflicts).toHaveLength(0);
    expect(workspace.drafts[0]).toMatchObject({ body: '地铁第二次修改', version: 2 });
    expect(workspace.error).toBe('');
  });

  it('单张历史图片下载失败时仍合入新文字稿，且保存状态显示同步失败而非已同步', async () => {
    function StatusHarness() {
      workspace = useWorkspace();
      return <SaveStatus state={workspace.saveState} online={workspace.online} />;
    }
    cloud.session = account;
    const remoteDraft = makeDraft({ version: 1, localRevision: 1, queuedRevision: 1, title: '云端新纯文字稿', body: '已成功拉取的正文' });
    cloud.fetchRemoteWorkspace.mockResolvedValue({
      drafts: [remoteDraft],
      publications: [],
      assets: [],
      assetErrors: [{ id: 'broken-1', name: '旧配图.png', message: '404 Not Found' }],
    });

    render(<StatusHarness />);
    await waitFor(() => expect(workspace.ready).toBe(true));
    await vi.waitFor(() => expect(workspace.drafts).toHaveLength(1));
    expect(workspace.drafts[0].body).toBe('已成功拉取的正文');
    expect(workspace.error).toContain('旧配图.png');
    expect(workspace.saveState).toBe('error');
    expect(screen.getByText('同步失败')).toBeInTheDocument();
  });

  it('同一条 X 帖子带不同分享参数不会重复统计，补链也拦截已被占用的帖子编号', async () => {
    await renderWorkspace();
    const draftA = await save(makeDraft({ title: '稿件 A', body: '正文 A' }));
    const draftB = await save(makeDraft({ title: '稿件 B', body: '正文 B' }));
    const draftC = await save(makeDraft({ title: '稿件 C', body: '正文 C' }));

    const intentA = await workspace.getPublishIntent(draftA.id);
    const intentB = await workspace.getPublishIntent(draftB.id);
    const intentC = await workspace.getPublishIntent(draftC.id);

    const first = await act(async () =>
      workspace.confirmPublication(draftA, '正文 A', 'https://x.com/example/status/888888', new Date().toISOString(), intentA),
    );
    const duplicate = await act(async () =>
      workspace.confirmPublication(draftB, '正文 B', 'https://x.com/example/status/888888?s=46', new Date().toISOString(), intentB),
    );
    expect(duplicate.id).toBe(first.id);
    expect(workspace.publications).toHaveLength(1);

    const unlinked = await act(async () =>
      workspace.confirmPublication(draftC, '正文 C', '', new Date().toISOString(), intentC),
    );
    expect(workspace.publications).toHaveLength(2);
    await expect(
      act(async () => { await workspace.updatePostUrl(unlinked, 'https://www.x.com/example/status/888888?s=20'); }),
    ).rejects.toThrow('已关联到另一条发布记录');
    expect((await loadWorkspace()).publications.filter((item) => item.postUrl.includes('888888'))).toHaveLength(1);
  });
});
