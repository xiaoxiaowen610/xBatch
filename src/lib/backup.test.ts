import { beforeEach, describe, expect, it } from 'vitest';
import {
  base64ToBlob,
  blobToBase64,
  buildWorkspaceBackup,
  previewWorkspaceBackup,
  restoreWorkspaceBackup,
  validateBackupJson,
} from './backup';
import {
  changeEntries,
  clearWorkspace,
  loadIdeasWorkspace,
  loadWorkspace,
  queuePendingAssetsLocal,
  reconcileDuplicateMaterialLocal,
  saveAssetsLocal,
  saveDraftLocal,
  saveMaterialLocal,
  savePublicationLocal,
  saveTopicLocal,
  saveTopicMaterialLocal,
  setMeta,
} from './db';
import { newDraft } from './drafts';
import { defaultPlan } from './planner';
import { dayKey, localEntry, postKey, readiness } from './routine';
import type { Asset, Draft, Material, Publication, Topic, TopicMaterial } from '../types';

beforeEach(async () => {
  await clearWorkspace();
});

function createSamplePngAsset(id: string, overrides: Partial<Asset> = {}): Asset {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  return {
    id,
    draftId: '',
    blob: new Blob([bytes], { type: 'image/png' }),
    mimeType: 'image/png',
    name: 'proof.png',
    createdAt: '2026-12-27T01:00:00.000Z',
    synced: false,
    ...overrides,
  };
}

describe('T03-07 数据导出、恢复预览与非覆盖恢复', () => {
  it('损坏的网页正文和无效出处在恢复前就会拦截', async () => {
    const backup = await buildWorkspaceBackup({});
    const material = { id: 'm', category: 'link' };
    const bad = (fields: object) => JSON.stringify({ ...backup, materials: [{ ...material, ...fields }] });
    expect(() => validateBackupJson(bad({ article: { markdown: 123 } }))).toThrow('网页正文');
    expect(() => validateBackupJson(bad({ relatedSources: [
      { title: '来源', source: '网页', author: '', url: 'javascript:alert(1)' },
    ] }))).toThrow('关联出处');
    expect((await loadIdeasWorkspace()).materials).toHaveLength(0);
  });

  it('完整导出并恢复选题、来源、草稿、发布快照、原图二进制和复盘指标，且不包含凭据', async () => {
    const topicId = crypto.randomUUID();
    const materialId = crypto.randomUUID();
    const assetId = crypto.randomUUID();
    const draftId = crypto.randomUUID();
    const pubId = crypto.randomUUID();
    const intentId = crypto.randomUUID();

    const topic: Topic = {
      id: topicId,
      title: 'Claude Code 批量重构实测',
      summary: '比较批处理与手工改文件耗时',
      createdAt: '2026-12-27T01:00:00.000Z',
      updatedAt: '2026-12-27T01:10:00.000Z',
    };
    const asset = createSamplePngAsset(assetId, { draftId, materialId });
    const material: Material = {
      id: materialId,
      title: 'Anthropic CLI 更新说明',
      body: '记录了批处理超时重试参数',
      article: { title: '版本更新', markdown: '## 新功能', url: 'https://example.org/news', fetchedAt: topic.createdAt },
      relatedSources: [{ title: '发布帖', author: 'Anthropic', source: 'X', url: 'https://x.com/anthropic/status/1' }],
      url: 'https://github.com/anthropics/claude-code/releases/tag/v1.0.0',
      normalizedUrl: 'https://github.com/anthropics/claude-code/releases/tag/v1.0.0',
      source: 'GitHub',
      author: 'Anthropic',
      category: 'opensource',
      topicTag: topic.title,
      assetIds: [assetId],
      createdAt: '2026-12-27T01:00:00.000Z',
      updatedAt: '2026-12-27T01:05:00.000Z',
    };
    const relation: TopicMaterial = {
      id: `${topicId}:${materialId}`,
      topicId,
      materialId,
      section: 'evidence',
      note: '实测截图',
      position: 0,
      createdAt: '2026-12-27T01:05:00.000Z',
      updatedAt: '2026-12-27T01:05:00.000Z',
    };
    const draft: Draft = {
      ...newDraft(),
      id: draftId,
      title: '50 粉创作者备稿实测',
      body: '实测耗时从 25 分钟降到 8 分钟\n\n参考出处\n- Anthropic：https://github.com/anthropics/claude-code/releases/tag/v1.0.0',
      topic: topic.title,
      kind: 'short',
      status: 'ready',
      assetIds: [assetId],
      materialIds: [materialId],
    };
    const publication: Publication = {
      id: pubId,
      intentId,
      draftId,
      draftVersion: 1,
      title: draft.title,
      body: draft.body,
      topic: draft.topic,
      kind: 'short',
      assetIds: [assetId],
      channel: 'x',
      publishedAt: '2026-12-27T02:00:00.000Z',
      postUrl: 'https://x.com/creator/status/1899999999999999999',
      createdAt: '2026-12-27T02:00:00.000Z',
    };

    await setMeta('workspaceOwner', 'secret-owner-uuid-must-not-export');
    await saveTopicLocal(topic);
    await saveMaterialLocal(material, [asset]);
    await saveTopicMaterialLocal(relation);
    await saveDraftLocal(draft, []);
    await savePublicationLocal(publication);
    const entries = await changeEntries(() => ({
      plan: localEntry('plan', defaultPlan()),
      [dayKey('2026-12-27')]: localEntry(dayKey('2026-12-27'), {
        replies: 6,
        followers: 58,
        blueViews: 120,
        start: '2026-12-21',
        end: '2026-12-27',
      }),
      [postKey(draftId)]: localEntry(postKey(draftId), {
        samples: [{ measured: '2026-12-27T03:00:00.000Z', writing: 8, publishing: 2, views: 340, likes: 12, bookmarks: 9 }],
      }),
    }));

    const backup = await buildWorkspaceBackup(entries);
    const rawJson = JSON.stringify(backup);
    expect(rawJson).not.toContain('secret-owner-uuid-must-not-export');
    expect(backup.assets).toHaveLength(1);

    await clearWorkspace();
    expect((await loadWorkspace()).drafts).toHaveLength(0);

    const preview = await previewWorkspaceBackup(rawJson, {});
    expect(preview.duplicates).toHaveLength(0);
    expect(preview.newCounts).toEqual({
      topics: 1,
      materials: 1,
      drafts: 1,
      publications: 1,
      assets: 1,
      entries: 3,
    });

    const result = await restoreWorkspaceBackup(preview.backup);
    expect(result).toEqual({
      restoredTopics: 1,
      restoredMaterials: 1,
      restoredDrafts: 1,
      restoredPublications: 1,
      restoredAssets: 1,
      restoredEntries: 3,
      skippedDuplicates: 0,
    });

    const restoredWorkspace = await loadWorkspace();
    const restoredIdeas = await loadIdeasWorkspace();
    expect(restoredIdeas.topics[0]?.title).toBe('Claude Code 批量重构实测');
    expect(restoredIdeas.materials[0]?.author).toBe('Anthropic');
    expect(restoredIdeas.materials[0]).toMatchObject({
      article: material.article, body: material.body, relatedSources: material.relatedSources,
    });
    expect(restoredIdeas.topicMaterials[0]?.section).toBe('evidence');
    expect(restoredWorkspace.drafts[0]?.materialIds).toEqual([materialId]);
    expect(restoredWorkspace.publications[0]?.postUrl).toBe('https://x.com/creator/status/1899999999999999999');
    expect(restoredWorkspace.assets).toHaveLength(1);
    const restoredBase64 = await blobToBase64(restoredWorkspace.assets[0].blob);
    expect(restoredBase64).toBe(backup.assets[0].dataBase64);
  });

  it('恢复预览列出重复项，跳过同链接素材与带分享参数的同一原帖，可选将冲突草稿另存为恢复副本', async () => {
    const localMatId = crypto.randomUUID();
    const backupMatId = crypto.randomUUID();
    const sharedDraftId = crypto.randomUUID();
    const newBackupDraftId = crypto.randomUUID();

    await saveMaterialLocal({
      id: localMatId,
      title: '本机已补充实测的素材',
      body: '这是我本机写的详细实测笔记，不能被备份覆盖',
      url: 'https://github.com/openai/codex',
      normalizedUrl: 'https://github.com/openai/codex',
      source: 'GitHub',
      author: 'OpenAI',
      category: 'opensource',
      topicTag: 'AI 编程',
      assetIds: [],
      createdAt: '2026-12-27T01:00:00.000Z',
      updatedAt: '2026-12-27T02:00:00.000Z',
    });

    const existingDraft: Draft = {
      ...newDraft(),
      id: sharedDraftId,
      title: '本机最新草稿',
      body: '本机正在编辑的正文',
      topic: 'AI 编程',
      status: 'ready',
    };
    await saveDraftLocal(existingDraft, []);
    await savePublicationLocal({
      id: crypto.randomUUID(),
      intentId: crypto.randomUUID(),
      draftId: existingDraft.id,
      draftVersion: 1,
      title: existingDraft.title,
      body: existingDraft.body,
      topic: existingDraft.topic,
      kind: 'short',
      assetIds: [],
      channel: 'x',
      publishedAt: '2026-12-27T02:00:00.000Z',
      postUrl: 'https://x.com/demo/status/777888999?s=20',
      createdAt: '2026-12-27T02:00:00.000Z',
    });

    const incomingJson = JSON.stringify({
      format: 'x-batch-backup',
      version: 1,
      exportedAt: '2026-12-27T04:00:00.000Z',
      topics: [],
      materials: [
        {
          id: backupMatId,
          title: '旧备份里的同链接素材',
          body: '旧笔记',
          url: 'https://github.com/openai/codex?utm_source=x',
          normalizedUrl: 'https://github.com/openai/codex',
          source: 'GitHub',
          author: 'OpenAI',
          category: 'opensource',
          topicTag: 'AI 编程',
          assetIds: [],
          createdAt: '2026-12-26T01:00:00.000Z',
          updatedAt: '2026-12-26T01:00:00.000Z',
        },
      ],
      topicMaterials: [],
      drafts: [
        {
          ...existingDraft,
          title: '备份里的旧版本标题',
          body: '备份里的另一版正文',
        },
        {
          ...newDraft(),
          id: newBackupDraftId,
          title: '引用同链接素材的新恢复草稿',
          body: '引用了 codex 仓库的实测',
          topic: 'AI 编程',
          status: 'ready',
          materialIds: [backupMatId],
        },
      ],
      publications: [
        {
          id: crypto.randomUUID(),
          intentId: crypto.randomUUID(),
          draftId: newBackupDraftId,
          draftVersion: 1,
          title: '带不同分享参数的同一条推文',
          body: '实际正文',
          topic: 'AI 编程',
          kind: 'short',
          assetIds: [],
          channel: 'x',
          publishedAt: '2026-12-27T02:10:00.000Z',
          postUrl: 'https://x.com/demo/status/777888999?s=46&t=abc',
          createdAt: '2026-12-27T02:10:00.000Z',
        },
      ],
      assets: [],
      entries: {},
    });

    const preview = await previewWorkspaceBackup(incomingJson, {});
    expect(preview.duplicates.map((d) => d.kind)).toEqual(['素材', '草稿', '发布记录']);

    const res = await restoreWorkspaceBackup(preview.backup, { copyDuplicateDrafts: true });
    expect(res.restoredMaterials).toBe(0);
    expect(res.restoredPublications).toBe(0);
    expect(res.restoredDrafts).toBe(2); // 1 brand new draft + 1 duplicate saved as (恢复副本)

    const ws = await loadWorkspace();
    const ideas = await loadIdeasWorkspace();
    expect(ideas.materials).toHaveLength(1);
    expect(ideas.materials[0].body).toContain('不能被备份覆盖');
    expect(ws.publications).toHaveLength(1);
    expect(ws.drafts.find((d) => d.id === sharedDraftId)?.body).toBe('本机正在编辑的正文');
    expect(ws.drafts.some((d) => d.title.includes('（恢复副本）') && d.body === '备份里的另一版正文')).toBe(true);
    // Verify materialIds on restored draft remapped from backupMatId -> localMatId!
    const remappedDraft = ws.drafts.find((d) => d.id === newBackupDraftId)!;
    expect(remappedDraft.materialIds).toEqual([localMatId]);
    expect(readiness([remappedDraft], ideas.materials, ws.assets, '2026-12-27').blockReasons[newBackupDraftId]).toBeUndefined();
  });

  it('拦截损坏 JSON、SVG 注入图片 MIME 与非法发布链接', () => {
    expect(() => validateBackupJson('{bad')).toThrow('有效的 JSON');
    expect(() => base64ToBlob('PHN2Zz48L3N2Zz4=', 'image/svg+xml')).toThrow('不支持的图片格式');
    expect(() =>
      validateBackupJson(
        JSON.stringify({
          format: 'x-batch-backup',
          version: 1,
          exportedAt: '2026-12-27T00:00:00.000Z',
          topics: [],
          materials: [],
          topicMaterials: [],
          drafts: [],
          publications: [
            {
              id: crypto.randomUUID(),
              intentId: crypto.randomUUID(),
              draftId: crypto.randomUUID(),
              draftVersion: 1,
              title: 't',
              body: 'b',
              topic: '',
              kind: 'short',
              assetIds: [],
              channel: 'x',
              publishedAt: '2026-12-27T00:00:00.000Z',
              postUrl: 'https://evil.example/status/123',
              createdAt: '2026-12-27T00:00:00.000Z',
            },
          ],
          assets: [],
        }),
      ),
    ).toThrow('原帖链接格式无效');
  });
});

describe('跨设备同步边界修复回归', () => {
  it('reconcileDuplicateMaterialLocal 在云端同链接归并时重映射草稿、选题关联、附件与待同步队列', async () => {
    const localMatId = crypto.randomUUID();
    const remoteMatId = crypto.randomUUID();
    const topicId = crypto.randomUUID();
    const assetId = crypto.randomUUID();
    const draftId = crypto.randomUUID();

    const asset = createSamplePngAsset(assetId, { materialId: localMatId });
    await saveTopicLocal({
      id: topicId,
      title: '多端同链接归并',
      summary: '',
      createdAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
    }, true);
    await saveMaterialLocal({
      id: localMatId,
      title: '设备 B 采集同链接',
      body: 'B 端记录',
      url: 'https://aihot.news/hot',
      normalizedUrl: 'https://aihot.news/hot',
      source: 'AIHOT',
      author: 'AIHOT',
      category: 'link',
      topicTag: '多端同链接归并',
      assetIds: [assetId],
      createdAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
      synced: false,
    }, [asset], true);
    await saveTopicMaterialLocal({
      id: `${topicId}:${localMatId}`,
      topicId,
      materialId: localMatId,
      section: 'viewpoint',
      note: '',
      position: 0,
      createdAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
      synced: false,
    }, true);
    await saveDraftLocal({
      ...newDraft(),
      id: draftId,
      body: '引用了该素材的草稿',
      materialIds: [localMatId],
    }, []);

    await reconcileDuplicateMaterialLocal(localMatId, {
      id: remoteMatId,
      title: '设备 A 已先同步的同链接素材',
      body: 'A 端记录',
      url: 'https://aihot.news/hot',
      normalizedUrl: 'https://aihot.news/hot',
      source: 'AIHOT',
      author: 'AIHOT',
      category: 'link',
      topicTag: '多端同链接归并',
      assetIds: [],
      createdAt: '2026-12-26T23:00:00.000Z',
      updatedAt: '2026-12-26T23:30:00.000Z',
      synced: true,
    });

    const ws = await loadWorkspace();
    const ideas = await loadIdeasWorkspace();
    expect(ideas.materials.map((m) => m.id)).toEqual([remoteMatId]);
    expect(ideas.topicMaterials[0]?.id).toBe(`${topicId}:${remoteMatId}`);
    expect(ideas.topicMaterials[0]?.materialId).toBe(remoteMatId);
    expect(ws.drafts[0]?.materialIds).toEqual([remoteMatId]);
    expect(ws.assets[0]?.materialId).toBe(remoteMatId);
    expect(ws.outbox.some((op) => op.entity === 'material' && op.material.id === localMatId)).toBe(false);
    expect(ws.outbox.find((op) => op.entity === 'asset')?.asset.materialId).toBe(remoteMatId);
  });

  it('queuePendingAssetsLocal 自动补齐缺失归属字段的被引用附件以满足 RLS', async () => {
    const matId = crypto.randomUUID();
    const assetId = crypto.randomUUID();
    await saveAssetsLocal([createSamplePngAsset(assetId, { draftId: '', materialId: undefined })]);
    await saveMaterialLocal({
      id: matId,
      title: '恢复带图素材',
      body: '',
      url: '',
      normalizedUrl: '',
      source: '随手记',
      author: '',
      category: 'idea',
      topicTag: '',
      assetIds: [assetId],
      createdAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
    });

    await queuePendingAssetsLocal();
    const ws = await loadWorkspace();
    expect(ws.assets[0]?.materialId).toBe(matId);
    const queuedAsset = ws.outbox.find((op) => op.entity === 'asset');
    expect(queuedAsset?.entity === 'asset' && queuedAsset.asset.materialId).toBe(matId);
  });
});
