import { beforeEach, expect, it } from 'vitest';
import { makeAsset, makeDraft, makePublication } from '../test/fixtures';
import { buildWorkspaceBackup, previewWorkspaceBackup, restoreWorkspaceBackup } from './backup';
import { clearWorkspace, loadWorkspace, saveDraftLocal, savePublicationLocal } from './db';
import { listDraftVersions, saveDraftVersion } from './versions';

beforeEach(async () => { await clearWorkspace(); });

it('缺少图片时拒绝导出，明确标出受影响稿件且不丢引用', async () => {
  const draft = makeDraft({ status: 'ready', assetIds: [crypto.randomUUID()] });
  await saveDraftLocal(draft, []);
  await savePublicationLocal(makePublication(draft));

  await expect(buildWorkspaceBackup({})).rejects.toThrow(/缺少 1 张配图.*测试稿件/);
  const local = await loadWorkspace();
  expect(local.drafts[0].assetIds).toEqual(draft.assetIds);
  expect(local.publications[0].assetIds).toEqual(draft.assetIds);
});

it('旧备份中缺少发布配图时，预览与直接恢复均在写入前拒绝', async () => {
  const draft = makeDraft();
  await saveDraftLocal(draft, []);
  await savePublicationLocal(makePublication(draft));
  const backup = await buildWorkspaceBackup({});
  delete backup.draftVersions;
  backup.publications[0].assetIds = [crypto.randomUUID()];
  await clearWorkspace();

  await expect(previewWorkspaceBackup(JSON.stringify(backup), {})).rejects.toThrow('缺少 1 张配图');
  await expect(restoreWorkspaceBackup(backup)).rejects.toThrow('缺少 1 张配图');
  expect((await loadWorkspace()).drafts).toEqual([]);
});

it('命名版本、自动版本与历史独占图片完整恢复，重复导入不新增版本', async () => {
  const draft = makeDraft({ body: '旧版' });
  const image = makeAsset(draft.id);
  draft.assetIds = [image.id];
  await saveDraftLocal(draft, [image]);
  await saveDraftVersion(draft, '初稿带图');
  const updated = { ...draft, body: '新版', assetIds: [] };
  await saveDraftLocal(updated, []);
  const versions = await saveDraftVersion(updated);
  const backup = await buildWorkspaceBackup({});
  expect(backup.assets[0].dataBase64).toBe(btoa('original-image'));
  await clearWorkspace();

  const preview = await previewWorkspaceBackup(JSON.stringify(backup), {});
  const result = await restoreWorkspaceBackup(preview.backup);
  expect(result).toMatchObject({ restoredDrafts: 1, restoredVersions: 2, restoredAssets: 1 });
  expect(await listDraftVersions(draft.id)).toEqual(versions);
  const local = await loadWorkspace();
  expect(local.drafts[0].assetIds).toEqual([]);
  expect(local.assets[0].id).toBe(image.id);
  expect(await local.assets[0].blob.text()).toBe('original-image');

  await restoreWorkspaceBackup(preview.backup, { copyDuplicateDrafts: true });
  expect((await loadWorkspace()).drafts).toHaveLength(1);
  expect(await listDraftVersions(draft.id)).toEqual(versions);
});

it('同正文的不同历史可另存副本，默认保留本机历史', async () => {
  const draft = makeDraft();
  await saveDraftLocal(draft, []);
  const oldHistory = await saveDraftVersion(draft, '备份历史');
  const backup = await buildWorkspaceBackup({});
  await clearWorkspace();
  await saveDraftLocal(draft, []);
  const localHistory = await saveDraftVersion(draft, '本机历史');

  await restoreWorkspaceBackup(backup);
  expect(await listDraftVersions(draft.id)).toEqual(localHistory);
  await restoreWorkspaceBackup(backup, { copyDuplicateDrafts: true });
  const copy = (await loadWorkspace()).drafts.find((d) => d.id !== draft.id)!;
  expect(await listDraftVersions(copy.id)).toEqual([{ ...oldHistory[0], draftId: copy.id }]);
  expect(await listDraftVersions(draft.id)).toEqual(localHistory);
});

it('历史版本没有所属草稿或图片损坏时不允许恢复', async () => {
  const draft = makeDraft();
  const image = makeAsset(draft.id);
  await saveDraftLocal(draft, [image]);
  await saveDraftVersion({ ...draft, assetIds: [image.id] });
  const backup = await buildWorkspaceBackup({});
  const preview = () => previewWorkspaceBackup(JSON.stringify(backup), {});
  backup.draftVersions![0].draftId = crypto.randomUUID();
  await expect(preview()).rejects.toThrow('历史版本');
  backup.draftVersions![0].draftId = draft.id;
  backup.assets[0].dataBase64 = '???';
  await expect(preview()).rejects.toThrow('图片');
});
