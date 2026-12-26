import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acknowledgePublication,
  clearWorkspace,
  loadWorkspace,
  mergeDraftFromCloud,
  queueDraftLocal,
  removeOutbox,
  saveAssetsLocal,
  saveConflict,
  saveDraftLocal,
  savePublicationLocal,
  updatePublicationLocal,
} from './db';
import { makeAsset, makeDraft, makePublication, operationFor } from '../test/fixtures';
import type { DraftOperation } from '../types';

beforeEach(async () => {
  await clearWorkspace();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('本机稿件与同步队列', () => {
  it('连续输入后入队读取最新稿件，旧保存回执只推进版本', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const draft = makeDraft({ body: '第一版' });
    await saveDraftLocal(draft, []);
    await queueDraftLocal(draft.id);
    const latest = { ...draft, body: '输入期间的第二版', localRevision: 2 };
    await saveDraftLocal(latest, []);
    await queueDraftLocal(draft.id);

    const queued = await loadWorkspace();
    expect(queued.outbox).toHaveLength(2);
    expect(queued.outbox[1]).toMatchObject({ entity: 'draft', baseVersion: 0 });
    expect(queued.outbox[1].entity === 'draft' && queued.outbox[1].draft.body).toBe('输入期间的第二版');

    const first = queued.outbox[0] as DraftOperation;
    await removeOutbox({ ...first, draft: { ...first.draft, version: 1 } });
    const rebased = await loadWorkspace();
    expect(rebased.drafts[0]).toMatchObject({ body: '输入期间的第二版', version: 1 });
    expect(rebased.outbox).toHaveLength(1);
    expect(rebased.outbox[0]).toMatchObject({ entity: 'draft', baseVersion: 1 });
    expect(rebased.outbox[0].entity === 'draft' && rebased.outbox[0].draft).toMatchObject({ body: '输入期间的第二版', version: 1 });
  });

  it('同一事务保留正文、图片与待同步操作', async () => {
    const asset = makeAsset('');
    const draft = makeDraft({ assetIds: [asset.id] });
    asset.draftId = draft.id;
    await saveDraftLocal(draft, [asset]);
    await queueDraftLocal(draft.id);
    await queueDraftLocal(draft.id);

    const workspace = await loadWorkspace();
    expect(workspace.assets).toHaveLength(1);
    await expect(workspace.assets[0].blob.text()).resolves.toBe('original-image');
    expect(workspace.outbox.filter((item) => item.entity === 'draft')).toHaveLength(1);
    expect(workspace.outbox.filter((item) => item.entity === 'asset')).toHaveLength(1);
  });

  it('无本地修改时接收云端新版本', async () => {
    const local = makeDraft({ version: 1, queuedRevision: 1, body: '本机基线' });
    await saveDraftLocal(local, []);
    await mergeDraftFromCloud({ ...local, version: 2, body: '云端新版', localRevision: 1, queuedRevision: 1 });
    expect((await loadWorkspace()).drafts[0].body).toBe('云端新版');
  });

  it('远端拉取不覆盖未入队输入', async () => {
    const local = makeDraft({ version: 1, queuedRevision: 1, localRevision: 2, body: '尚未入队的输入' });
    await saveDraftLocal(local, []);
    await mergeDraftFromCloud({ ...local, version: 2, body: '云端新版' });
    expect((await loadWorkspace()).drafts[0].body).toBe('尚未入队的输入');
  });

  it('存在未解决冲突时不覆盖本地版本', async () => {
    const local = makeDraft({ version: 1, body: '冲突中的本机版本' });
    const operation: DraftOperation = {
      operationId: crypto.randomUUID(), entity: 'draft', queuedAt: new Date().toISOString(), baseVersion: 1, draft: local,
    };
    await saveDraftLocal(local, []);
    await saveConflict({ id: crypto.randomUUID(), draftId: local.id, local: operation, remote: { ...local, version: 2 }, detectedAt: new Date().toISOString() });
    await mergeDraftFromCloud({ ...local, version: 3, body: '另一个云端版本' });
    expect((await loadWorkspace()).drafts[0].body).toBe('冲突中的本机版本');
  });
});

describe('发布记录与图片快照', () => {
  it('同一发布意图重复保存只保留一条和一条队列', async () => {
    const publication = makePublication(makeDraft(), { body: '实际发出的版本', synced: false });
    const first = await savePublicationLocal(publication, operationFor(publication));
    const second = await savePublicationLocal({ ...publication, body: '重复确认的新正文' }, operationFor(publication));
    const workspace = await loadWorkspace();
    expect(first.id).toBe(publication.id);
    expect(second.body).toBe('实际发出的版本');
    expect(workspace.publications).toHaveLength(1);
    expect(workspace.outbox).toHaveLength(1);
  });

  it('合并链接回填，旧回执不覆盖后来填写的链接', async () => {
    const publication = makePublication(makeDraft(), { synced: false });
    const original = operationFor(publication);
    await savePublicationLocal(publication, original);
    const linked = { ...publication, postUrl: 'https://x.com/example/status/123456' };
    const linkedOperation = operationFor(linked);
    await updatePublicationLocal(linked, linkedOperation);

    await acknowledgePublication(original, { ...publication, synced: true });
    let workspace = await loadWorkspace();
    expect(workspace.publications).toHaveLength(1);
    expect(workspace.publications[0]).toMatchObject({ postUrl: linked.postUrl, synced: false });
    expect(workspace.outbox).toHaveLength(1);

    await acknowledgePublication(linkedOperation, { ...linked, synced: true });
    workspace = await loadWorkspace();
    expect(workspace.publications).toHaveLength(1);
    expect(workspace.publications[0]).toMatchObject({ postUrl: linked.postUrl, synced: true });
    expect(workspace.outbox).toHaveLength(0);
  });

  it('不同设备的发布意图合并为一条记录，不覆盖首次快照', async () => {
    const draft = makeDraft();
    const local = makePublication(draft, { body: '本机实际正文', postUrl: '', synced: false });
    const operation = operationFor(local);
    await savePublicationLocal(local, operation);
    const secondIntent = { ...local, id: crypto.randomUUID(), intentId: crypto.randomUUID(), body: '不应重复创建' };
    const duplicate = await savePublicationLocal(secondIntent, operationFor(secondIntent));
    expect(duplicate.intentId).toBe(local.intentId);

    const remote = { ...local, id: crypto.randomUUID(), intentId: crypto.randomUUID(), body: '云端首次快照', postUrl: 'https://x.com/example/status/111111', synced: true };
    await updatePublicationLocal(remote);
    expect((await loadWorkspace()).publications).toHaveLength(1);
    await acknowledgePublication(operation, remote);

    const workspace = await loadWorkspace();
    expect(workspace.publications).toHaveLength(1);
    expect(workspace.publications[0]).toMatchObject({ id: remote.id, intentId: remote.intentId, body: '云端首次快照', postUrl: remote.postUrl, synced: true });
    expect(workspace.outbox).toHaveLength(0);
  });

  it('另一设备的回执合并意图后仍保留后来补写的链接', async () => {
    const draft = makeDraft();
    const local = makePublication(draft, { postUrl: '', synced: false });
    const original = operationFor(local);
    await savePublicationLocal(local, original);
    const linked = { ...local, postUrl: 'https://x.com/example/status/222222' };
    await updatePublicationLocal(linked, operationFor(linked));
    const remote = { ...local, id: crypto.randomUUID(), intentId: crypto.randomUUID(), body: '另一设备的首次快照', synced: true };

    await acknowledgePublication(original, remote);
    let workspace = await loadWorkspace();
    expect(workspace.publications).toHaveLength(1);
    expect(workspace.publications[0]).toMatchObject({ id: remote.id, intentId: remote.intentId, body: remote.body, postUrl: linked.postUrl, synced: false });
    expect(workspace.outbox).toHaveLength(1);
    expect(workspace.outbox[0].entity === 'publication' && workspace.outbox[0].publication.intentId).toBe(remote.intentId);

    const pending = workspace.outbox[0];
    if (pending.entity !== 'publication') throw new Error('expected publication operation');
    await acknowledgePublication(pending, { ...remote, postUrl: linked.postUrl, synced: true });
    workspace = await loadWorkspace();
    expect(workspace.publications[0]).toMatchObject({ id: remote.id, postUrl: linked.postUrl, synced: true });
    expect(workspace.outbox).toHaveLength(0);
  });

  it('图片 Blob 可独立保留，清空工作区会移除私人数据', async () => {
    const asset = makeAsset(crypto.randomUUID());
    await saveAssetsLocal([asset]);
    await savePublicationLocal(makePublication(makeDraft(), { assetIds: [asset.id] }));
    expect((await loadWorkspace()).assets[0].id).toBe(asset.id);
    await clearWorkspace();
    expect(await loadWorkspace()).toEqual({ drafts: [], assets: [], publications: [], outbox: [], conflicts: [] });
  });
});
