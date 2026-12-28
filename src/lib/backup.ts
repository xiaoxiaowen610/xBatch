import {
  changeEntries,
  loadIdeasWorkspace,
  loadWorkspace,
  saveAssetsLocal,
  saveDraftLocal,
  saveMaterialLocal,
  savePublicationLocal,
  saveTopicLocal,
  saveTopicMaterialLocal,
} from './db';
import { draftTitle, newDraft, postIdFromUrl, validatePostUrl } from './drafts';
import { normalizeMaterialUrl } from './materials';
import { validXPost } from './fxTwitter';
import { localEntry, validValue, type Entries, type EntryValue } from './routine';
import { loadPersonalSkillConfig, parsePersonalSkillConfig, savePersonalSkillConfig, type PersonalSkillConfig } from './personalSkill';
import { listDraftVersions, MAX_VERSIONS_PER_DRAFT, restoreDraftVersions, type DraftVersionSnapshot } from './versions';
import type {
  Asset,
  Draft,
  Material,
  MaterialCategory,
  Publication,
  SyncOperation,
  Topic,
  TopicMaterial,
  TopicSection,
} from '../types';

export interface SerializedAsset {
  id: string;
  draftId: string;
  materialId?: string;
  mimeType: string;
  name: string;
  createdAt: string;
  dataBase64: string;
}

export interface WorkspaceBackup {
  format: 'x-batch-backup';
  version: 1;
  exportedAt: string;
  topics: Omit<Topic, 'synced'>[];
  materials: Omit<Material, 'synced'>[];
  topicMaterials: Omit<TopicMaterial, 'synced'>[];
  drafts: Draft[];
  draftVersions?: DraftVersionSnapshot[];
  publications: Omit<Publication, 'synced'>[];
  assets: SerializedAsset[];
  entries: Record<string, EntryValue>;
  personalSkill?: PersonalSkillConfig;
}

export interface BackupDuplicateItem {
  kind: '选题' | '素材' | '草稿' | '发布记录' | '排期与复盘';
  id: string;
  title: string;
  reason: string;
}

export interface BackupPreview {
  backup: WorkspaceBackup;
  counts: {
    topics: number;
    materials: number;
    drafts: number;
    publications: number;
    assets: number;
    entries: number;
  };
  duplicates: BackupDuplicateItem[];
  newCounts: {
    topics: number;
    materials: number;
    drafts: number;
    publications: number;
    assets: number;
    entries: number;
  };
}

export interface RestoreResult {
  restoredTopics: number;
  restoredMaterials: number;
  restoredDrafts: number;
  restoredVersions?: number;
  restoredPublications: number;
  restoredAssets: number;
  restoredEntries: number;
  skippedDuplicates: number;
}

const ALLOWED_IMAGE_MIME = /^image\/(png|jpeg|webp|gif)$/;
const VALID_CATEGORIES = new Set<MaterialCategory>(['idea', 'tutorial', 'opensource', 'benefit', 'prompt', 'link']);
const VALID_SECTIONS = new Set<TopicSection>(['viewpoint', 'hypothesis', 'evidence', 'question']);

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error || new Error('无法读取配图二进制数据'));
    reader.readAsArrayBuffer(blob);
  });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = await readBlobBytes(blob);
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  if (!ALLOWED_IMAGE_MIME.test(mimeType)) {
    throw new Error(`备份中包含不支持的图片格式：${mimeType}`);
  }
  let binary: string;
  try {
    binary = atob(base64.trim());
  } catch {
    throw new Error('备份中的图片数据损坏，无法解码。');
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: mimeType });
}

function checkImageReferences(
  data: Pick<WorkspaceBackup, 'drafts' | 'draftVersions' | 'publications' | 'materials'>,
  available: Set<string>,
) {
  const referencedAssets = new Set<string>();
  const missing = new Set<string>();
  const affected = new Set<string>();
  for (const item of [...data.drafts, ...data.publications, ...data.materials, ...(data.draftVersions ?? [])]) {
    if (!Array.isArray(item.assetIds)) throw new Error('备份中的配图引用无效。');
    for (const id of item.assetIds) {
      if (typeof id !== 'string' || !id) throw new Error('备份中的配图引用无效。');
      referencedAssets.add(id);
      if (!available.has(id)) {
        missing.add(id);
        affected.add(('label' in item && item.label) || item.title || item.id);
      }
    }
  }
  if (missing.size) {
    throw new Error(`缺少 ${missing.size} 张配图（${[...affected].slice(0, 3).join('、')}）。请先补齐图片后重新导出完整备份。`);
  }
  return referencedAssets;
}

export async function buildWorkspaceBackup(currentEntries: Entries): Promise<WorkspaceBackup> {
  const [workspace, ideas, personalSkill] = await Promise.all([
    loadWorkspace(),
    loadIdeasWorkspace(),
    loadPersonalSkillConfig(),
  ]);
  const draftVersions = (await Promise.all(workspace.drafts.map((draft) => listDraftVersions(draft.id)))).flat();
  const referencedAssets = checkImageReferences(
    { drafts: workspace.drafts, publications: workspace.publications, materials: ideas.materials, draftVersions },
    new Set(workspace.assets.filter((asset) => asset.blob?.size > 0).map((asset) => asset.id)),
  );

  const assetsToExport = workspace.assets.filter((asset) => referencedAssets.has(asset.id));
  const serializedAssets: SerializedAsset[] = await Promise.all(
    assetsToExport.map(async (asset) => ({
      id: asset.id,
      draftId: asset.draftId || '',
      ...(asset.materialId ? { materialId: asset.materialId } : {}),
      mimeType: asset.mimeType,
      name: asset.name,
      createdAt: asset.createdAt,
      dataBase64: await blobToBase64(asset.blob),
    })),
  );

  const exportedEntries: Record<string, EntryValue> = {};
  for (const [key, entry] of Object.entries(currentEntries)) {
    if (validValue(key, entry.value)) {
      exportedEntries[key] = entry.value;
    }
  }

  return {
    format: 'x-batch-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    topics: ideas.topics.map(({ synced: _s, ...topic }) => topic),
    materials: ideas.materials.map(({ synced: _s, ...material }) => material),
    topicMaterials: ideas.topicMaterials.map(({ synced: _s, ...rel }) => rel),
    drafts: workspace.drafts.map((draft) => ({ ...draft })),
    draftVersions,
    publications: workspace.publications.map(({ synced: _s, ...pub }) => pub),
    assets: serializedAssets,
    entries: exportedEntries,
    ...(personalSkill.rules.length || personalSkill.bannedPhrases.length || personalSkill.referenceWorks
      ? { personalSkill }
      : {}),
  };
}

function assertRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`备份文件格式无效：${label}不是有效对象。`);
  }
  return value as Record<string, unknown>;
}

function checkBackupContent(backup: WorkspaceBackup) {
  const validLink = (url: unknown) => {
    if (typeof url !== 'string' || !normalizeMaterialUrl(url)) return false;
    const parsed = new URL(url);
    return !parsed.username && !parsed.password;
  };
  for (const { article, relatedSources } of backup.materials) {
    if (article !== undefined && (!article || typeof article.title !== 'string' || !article.title.trim()
      || article.title.length > 500 || typeof article.markdown !== 'string' || !article.markdown.trim()
      || article.markdown.length > 100_000 || !validLink(article.url)
      || typeof article.fetchedAt !== 'string' || !Number.isFinite(Date.parse(article.fetchedAt)))) {
      throw new Error('备份中的网页正文格式无效。');
    }
    if (article?.xPost !== undefined && !validXPost(article.xPost, article.url)) {
      throw new Error('备份中的 X 原帖或互动数据格式无效。');
    }
    if (relatedSources !== undefined && (!Array.isArray(relatedSources)
      || relatedSources.some(s => !s || typeof s.source !== 'string' || typeof s.title !== 'string'
        || typeof s.author !== 'string' || !validLink(s.url)))) {
      throw new Error('备份中的关联出处格式无效。');
    }
  }
  const { draftVersions = [] } = backup;
  if (!Array.isArray(draftVersions)) throw new Error('备份文件中的历史版本列表无效。');
  const draftIds = new Set(backup.drafts.map((draft) => draft.id));
  const byDraft = new Map<string, DraftVersionSnapshot[]>();
  for (const version of draftVersions) {
    const row = assertRecord(version, '历史版本');
    if (
      !draftIds.has(version.draftId)
      || !['id', 'label', 'title', 'body', 'topic', 'createdAt'].every((key) => typeof row[key] === 'string')
      || !version.id || !Number.isFinite(Date.parse(version.createdAt))
      || !['short', 'long'].includes(version.kind)
    ) throw new Error('备份中的历史版本格式无效，或找不到对应草稿。');
    const records = byDraft.get(version.draftId) ?? [];
    if (records.length >= MAX_VERSIONS_PER_DRAFT || records.some((record) => record.id === version.id)) {
      throw new Error('备份中同一草稿的历史版本重复或超出上限。');
    }
    records.push(version);
    byDraft.set(version.draftId, records);
  }
  const images = new Set<string>();
  for (const image of backup.assets) {
    const encoded = image.dataBase64.trim();
    if (images.has(image.id) || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
      throw new Error('备份中的图片附件重复或数据损坏。');
    }
    images.add(image.id);
  }
  checkImageReferences(backup, images);
  return byDraft;
}

export function validateBackupJson(rawText: string): WorkspaceBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('备份文件不是有效的 JSON，请检查选择的文件。');
  }
  const root = assertRecord(parsed, '根节点');
  if (root.format !== 'x-batch-backup' || root.version !== 1) {
    throw new Error('不支持的备份版本或文件来源。请选择 X Batch 导出的 .json 备份。');
  }
  if (
    !Array.isArray(root.topics)
    || !Array.isArray(root.materials)
    || !Array.isArray(root.topicMaterials)
    || !Array.isArray(root.drafts)
    || !Array.isArray(root.publications)
    || !Array.isArray(root.assets)
  ) {
    throw new Error('备份文件缺少必要的选题、素材、稿件或附件列表。');
  }

  for (const item of root.topics) {
    const row = assertRecord(item, '选题');
    if (typeof row.id !== 'string' || !row.id || typeof row.title !== 'string' || !row.title.trim()) {
      throw new Error('备份中存在缺少 ID 或标题的选题记录。');
    }
  }
  for (const item of root.materials) {
    const row = assertRecord(item, '素材');
    if (typeof row.id !== 'string' || !row.id || typeof row.category !== 'string' || !VALID_CATEGORIES.has(row.category as MaterialCategory)) {
      throw new Error('备份中存在格式无效的素材记录。');
    }
  }
  for (const item of root.topicMaterials) {
    const row = assertRecord(item, '选题关联');
    if (
      typeof row.id !== 'string'
      || typeof row.topicId !== 'string'
      || typeof row.materialId !== 'string'
      || typeof row.section !== 'string'
      || !VALID_SECTIONS.has(row.section as TopicSection)
    ) {
      throw new Error('备份中存在格式无效的选题素材关联记录。');
    }
  }
  for (const item of root.drafts) {
    const row = assertRecord(item, '草稿');
    if (
      typeof row.id !== 'string'
      || !row.id
      || typeof row.body !== 'string'
      || !['short', 'long'].includes(String(row.kind))
      || !['draft', 'ready'].includes(String(row.status))
      || !Array.isArray(row.assetIds)
    ) {
      throw new Error('备份中存在格式无效的草稿记录。');
    }
  }
  for (const item of root.publications) {
    const row = assertRecord(item, '发布记录');
    if (
      typeof row.id !== 'string'
      || typeof row.intentId !== 'string'
      || typeof row.draftId !== 'string'
      || typeof row.body !== 'string'
      || typeof row.publishedAt !== 'string'
      || !Number.isFinite(Date.parse(row.publishedAt))
    ) {
      throw new Error('备份中存在格式无效的发布记录。');
    }
    if (typeof row.postUrl === 'string' && row.postUrl.trim() && !validatePostUrl(row.postUrl.trim())) {
      throw new Error(`备份中的发布原帖链接格式无效：${row.postUrl}`);
    }
  }
  for (const item of root.assets) {
    const row = assertRecord(item, '图片附件');
    if (
      typeof row.id !== 'string'
      || !row.id
      || typeof row.mimeType !== 'string'
      || !ALLOWED_IMAGE_MIME.test(row.mimeType)
      || typeof row.dataBase64 !== 'string'
    ) {
      throw new Error('备份中存在格式无效的图片附件。');
    }
  }

  const rawEntries = root.entries ? assertRecord(root.entries, '排期与复盘数据') : {};
  const validatedEntries: Record<string, EntryValue> = {};
  for (const [key, value] of Object.entries(rawEntries)) {
    if (!validValue(key, value)) {
      throw new Error(`备份中的排期或复盘记录格式无效（${key}）。`);
    }
    validatedEntries[key] = value;
  }

  const backup = {
    ...(root as unknown as WorkspaceBackup),
    entries: validatedEntries,
  };
  checkBackupContent(backup);
  return backup;
}

export async function previewWorkspaceBackup(rawText: string, currentEntries: Entries): Promise<BackupPreview> {
  const backup = validateBackupJson(rawText);
  const [workspace, ideas] = await Promise.all([loadWorkspace(), loadIdeasWorkspace()]);
  const duplicates: BackupDuplicateItem[] = [];

  const existingTopicIds = new Set(ideas.topics.map((item) => item.id));
  const existingTopicTitles = new Set(ideas.topics.map((item) => item.title.trim().toLowerCase()));
  let newTopics = 0;
  for (const topic of backup.topics) {
    if (topic.deletedAt) continue;
    if (existingTopicIds.has(topic.id)) {
      duplicates.push({ kind: '选题', id: topic.id, title: topic.title, reason: '相同 ID 选题已存在' });
    } else if (existingTopicTitles.has(topic.title.trim().toLowerCase())) {
      duplicates.push({ kind: '选题', id: topic.id, title: topic.title, reason: '同名选题已存在，将复用现有选题' });
    } else {
      newTopics += 1;
    }
  }

  const existingMaterialIds = new Set(ideas.materials.map((item) => item.id));
  const existingMaterialUrls = new Set(ideas.materials.map((item) => item.normalizedUrl).filter(Boolean));
  let newMaterials = 0;
  for (const material of backup.materials) {
    if (material.deletedAt) continue;
    const norm = normalizeMaterialUrl(material.url) || material.normalizedUrl;
    if (existingMaterialIds.has(material.id)) {
      duplicates.push({ kind: '素材', id: material.id, title: material.title || material.url, reason: '相同 ID 素材已存在，保留本机笔记' });
    } else if (norm && existingMaterialUrls.has(norm)) {
      duplicates.push({ kind: '素材', id: material.id, title: material.title || material.url, reason: '相同规范链接已收录，保留本机笔记' });
    } else {
      newMaterials += 1;
    }
  }

  const existingDraftIds = new Set(workspace.drafts.map((item) => item.id));
  let newDrafts = 0;
  for (const draft of backup.drafts) {
    if (existingDraftIds.has(draft.id)) {
      duplicates.push({ kind: '草稿', id: draft.id, title: draftTitle(draft), reason: '同 ID 草稿已存在' });
    } else {
      newDrafts += 1;
    }
  }

  const existingPubIds = new Set(workspace.publications.map((item) => item.id));
  const existingIntents = new Set(workspace.publications.map((item) => item.intentId));
  const existingPubDraftIds = new Set(workspace.publications.map((item) => item.draftId));
  const existingPostIds = new Set(workspace.publications.map((item) => postIdFromUrl(item.postUrl)).filter(Boolean));
  let newPublications = 0;
  for (const pub of backup.publications) {
    const postId = postIdFromUrl(pub.postUrl);
    if (
      existingPubIds.has(pub.id)
      || existingIntents.has(pub.intentId)
      || existingPubDraftIds.has(pub.draftId)
      || (postId && existingPostIds.has(postId))
    ) {
      duplicates.push({ kind: '发布记录', id: pub.id, title: draftTitle(pub), reason: '该发布快照或原帖链接已存在，不重复计数' });
    } else {
      newPublications += 1;
    }
  }

  const existingAssetIds = new Set(workspace.assets.map((item) => item.id));
  const newAssets = backup.assets.filter((item) => !existingAssetIds.has(item.id)).length;

  let newEntries = 0;
  for (const key of Object.keys(backup.entries)) {
    if (currentEntries[key]) {
      const label = key === 'plan' ? '排期设置与时段' : key.startsWith('day:') ? `${key.slice(4)} 当日复盘` : `单帖指标（${key.slice(5, 13)}）`;
      duplicates.push({ kind: '排期与复盘', id: key, title: label, reason: '本机已有该项记录，默认不覆盖' });
    } else {
      newEntries += 1;
    }
  }

  return {
    backup,
    counts: {
      topics: backup.topics.filter((t) => !t.deletedAt).length,
      materials: backup.materials.filter((m) => !m.deletedAt).length,
      drafts: backup.drafts.length,
      publications: backup.publications.length,
      assets: backup.assets.length,
      entries: Object.keys(backup.entries).length,
    },
    duplicates,
    newCounts: {
      topics: newTopics,
      materials: newMaterials,
      drafts: newDrafts,
      publications: newPublications,
      assets: newAssets,
      entries: newEntries,
    },
  };
}

export async function restoreWorkspaceBackup(
  backup: WorkspaceBackup,
  options: { copyDuplicateDrafts?: boolean; queueForCloud?: boolean } = {},
): Promise<RestoreResult> {
  const { copyDuplicateDrafts = false, queueForCloud = false } = options;
  const versions = checkBackupContent(backup);
  const [workspace, ideas] = await Promise.all([loadWorkspace(), loadIdeasWorkspace()]);

  let restoredTopics = 0;
  let restoredMaterials = 0;
  let restoredDrafts = 0;
  let restoredVersions = 0;
  let restoredPublications = 0;
  let restoredAssets = 0;
  let restoredEntries = 0;
  let skippedDuplicates = 0;

  const topicIdMap = new Map<string, string>();
  const existingTopicsById = new Map(ideas.topics.map((item) => [item.id, item]));
  const existingTopicsByTitle = new Map(ideas.topics.map((item) => [item.title.trim().toLowerCase(), item]));

  for (const rawTopic of backup.topics) {
    if (rawTopic.deletedAt) continue;
    const byId = existingTopicsById.get(rawTopic.id);
    const byTitle = existingTopicsByTitle.get(rawTopic.title.trim().toLowerCase());
    if (byId) {
      topicIdMap.set(rawTopic.id, byId.id);
      skippedDuplicates += 1;
      continue;
    }
    if (byTitle) {
      topicIdMap.set(rawTopic.id, byTitle.id);
      skippedDuplicates += 1;
      continue;
    }
    const topic: Topic = {
      ...rawTopic,
      restored: true,
      title: rawTopic.title.trim(),
      summary: rawTopic.summary || '',
      ...(queueForCloud ? { synced: false } : {}),
    };
    await saveTopicLocal(topic, queueForCloud);
    topicIdMap.set(rawTopic.id, topic.id);
    existingTopicsById.set(topic.id, topic);
    existingTopicsByTitle.set(topic.title.toLowerCase(), topic);
    restoredTopics += 1;
  }

  const materialIdMap = new Map<string, string>();
  const existingMaterialsById = new Map(ideas.materials.map((item) => [item.id, item]));
  const existingMaterialsByUrl = new Map(
    ideas.materials.filter((item) => item.normalizedUrl).map((item) => [item.normalizedUrl, item]),
  );

  const existingAssetIds = new Set(workspace.assets.map((item) => item.id));
  const incomingAssets: Asset[] = [];
  for (const serialized of backup.assets) {
    if (existingAssetIds.has(serialized.id)) continue;
    const blob = base64ToBlob(serialized.dataBase64, serialized.mimeType);
    incomingAssets.push({
      id: serialized.id,
      draftId: serialized.draftId || '',
      ...(serialized.materialId ? { materialId: serialized.materialId } : {}),
      blob,
      mimeType: serialized.mimeType,
      name: serialized.name || `恢复配图-${serialized.id.slice(0, 6)}.png`,
      createdAt: serialized.createdAt || new Date().toISOString(),
      synced: false,
    });
    existingAssetIds.add(serialized.id);
  }
  if (incomingAssets.length > 0) {
    await saveAssetsLocal(incomingAssets);
    restoredAssets = incomingAssets.length;
  }

  for (const rawMaterial of backup.materials) {
    if (rawMaterial.deletedAt) continue;
    const normalizedUrl = normalizeMaterialUrl(rawMaterial.url) || rawMaterial.normalizedUrl || '';
    const byId = existingMaterialsById.get(rawMaterial.id);
    const byUrl = normalizedUrl ? existingMaterialsByUrl.get(normalizedUrl) : undefined;
    if (byId) {
      materialIdMap.set(rawMaterial.id, byId.id);
      skippedDuplicates += 1;
      continue;
    }
    if (byUrl) {
      materialIdMap.set(rawMaterial.id, byUrl.id);
      skippedDuplicates += 1;
      continue;
    }
    const material: Material = {
      ...rawMaterial,
      restored: true,
      normalizedUrl,
      ...(queueForCloud ? { synced: false } : {}),
    };
    await saveMaterialLocal(material, [], queueForCloud);
    materialIdMap.set(rawMaterial.id, material.id);
    existingMaterialsById.set(material.id, material);
    if (normalizedUrl) existingMaterialsByUrl.set(normalizedUrl, material);
    restoredMaterials += 1;
  }

  const existingRelationIds = new Set(ideas.topicMaterials.map((item) => item.id));
  for (const rawRel of backup.topicMaterials) {
    if (rawRel.deletedAt) continue;
    const mappedTopicId = topicIdMap.get(rawRel.topicId) || rawRel.topicId;
    const mappedMaterialId = materialIdMap.get(rawRel.materialId) || rawRel.materialId;
    if (!existingTopicsById.has(mappedTopicId) || !existingMaterialsById.has(mappedMaterialId)) continue;
    const id = `${mappedTopicId}:${mappedMaterialId}`;
    if (existingRelationIds.has(id)) continue;
    const rel: TopicMaterial = {
      ...rawRel,
      restored: true,
      id,
      topicId: mappedTopicId,
      materialId: mappedMaterialId,
      ...(queueForCloud ? { synced: false } : {}),
    };
    await saveTopicMaterialLocal(rel, queueForCloud);
    existingRelationIds.add(id);
  }

  const existingDraftsById = new Map(workspace.drafts.map((item) => [item.id, item]));
  for (const rawDraft of backup.drafts) {
    const existing = existingDraftsById.get(rawDraft.id);
    const mappedMaterialIds = rawDraft.materialIds
      ? [...new Set(rawDraft.materialIds.map((id) => materialIdMap.get(id) || id))]
      : undefined;
    const history = versions.get(rawDraft.id) ?? [];

    if (existing) {
      const localHistory = copyDuplicateDrafts && history.length ? await listDraftVersions(existing.id) : [];
      const newHistory = history.some((item) => !localHistory.some((local) => local.id === item.id));
      if (copyDuplicateDrafts && (existing.body !== rawDraft.body || existing.title !== rawDraft.title || newHistory)) {
        const copy: Draft = {
          ...newDraft(),
          title: `${draftTitle(rawDraft)}（恢复副本）`,
          body: rawDraft.body,
          topic: rawDraft.topic,
          kind: rawDraft.kind,
          status: 'draft',
          assetIds: rawDraft.assetIds,
          ...(mappedMaterialIds?.length ? { materialIds: mappedMaterialIds } : {}),
        };
        await saveDraftLocal(copy, []);
        restoredVersions += await restoreDraftVersions(copy.id, history);
        restoredDrafts += 1;
      } else {
        restoredVersions += await restoreDraftVersions(existing.id, history);
        skippedDuplicates += 1;
      }
      continue;
    }

    const restored: Draft = {
      ...rawDraft,
      ...(mappedMaterialIds?.length ? { materialIds: mappedMaterialIds } : {}),
      version: 0,
      localRevision: 1,
      queuedRevision: 0,
    };
    await saveDraftLocal(restored, []);
    restoredVersions += await restoreDraftVersions(restored.id, history);
    existingDraftsById.set(restored.id, restored);
    restoredDrafts += 1;
  }

  const existingPubIds = new Set(workspace.publications.map((item) => item.id));
  const existingIntents = new Set(workspace.publications.map((item) => item.intentId));
  const existingPubDraftIds = new Set(workspace.publications.map((item) => item.draftId));
  const existingPostIds = new Set(workspace.publications.map((item) => postIdFromUrl(item.postUrl)).filter(Boolean));

  for (const rawPub of backup.publications) {
    const postId = postIdFromUrl(rawPub.postUrl);
    if (
      existingPubIds.has(rawPub.id)
      || existingIntents.has(rawPub.intentId)
      || existingPubDraftIds.has(rawPub.draftId)
      || (postId && existingPostIds.has(postId))
    ) {
      skippedDuplicates += 1;
      continue;
    }
    if (!existingDraftsById.has(rawPub.draftId)) {
      // Ensure FK integrity with drafts store/table if backup exported a publication whose source draft was missing
      const stubDraft: Draft = {
        ...newDraft(),
        id: rawPub.draftId,
        title: rawPub.title,
        body: rawPub.body,
        topic: rawPub.topic,
        kind: rawPub.kind,
        status: 'ready',
        assetIds: rawPub.assetIds,
        createdAt: rawPub.createdAt,
        updatedAt: rawPub.publishedAt,
      };
      await saveDraftLocal(stubDraft, []);
      existingDraftsById.set(stubDraft.id, stubDraft);
    }
    const pub: Publication = {
      ...rawPub,
      channel: 'x',
      ...(queueForCloud ? { synced: false } : {}),
    };
    const op: SyncOperation | undefined = queueForCloud
      ? { operationId: crypto.randomUUID(), entity: 'publication', queuedAt: new Date().toISOString(), publication: pub }
      : undefined;
    await savePublicationLocal(pub, op);
    existingPubIds.add(pub.id);
    existingIntents.add(pub.intentId);
    existingPubDraftIds.add(pub.draftId);
    if (postId) existingPostIds.add(postId);
    restoredPublications += 1;
  }

  if (Object.keys(backup.entries).length > 0) {
    await changeEntries((current) => {
      const next = { ...current };
      for (const [key, value] of Object.entries(backup.entries)) {
        if (next[key]) {
          skippedDuplicates += 1;
          continue;
        }
        next[key] = localEntry(key, value);
        restoredEntries += 1;
      }
      return next;
    });
  }

  if (backup.personalSkill) {
    const incomingSkill = parsePersonalSkillConfig(JSON.stringify(backup.personalSkill));
    const currentSkill = await loadPersonalSkillConfig();
    const existingRuleIds = new Set(currentSkill.rules.map((r) => r.id));
    const mergedRules = [
      ...currentSkill.rules,
      ...incomingSkill.rules.filter((r) => !existingRuleIds.has(r.id)),
    ];
    const mergedBanned = [...new Set([...currentSkill.bannedPhrases, ...incomingSkill.bannedPhrases])];
    const mergedPreferred = [...new Set([...currentSkill.preferredTerms, ...incomingSkill.preferredTerms])];
    await savePersonalSkillConfig({
      ...currentSkill,
      bannedPhrases: mergedBanned,
      preferredTerms: mergedPreferred,
      referenceWorks: currentSkill.referenceWorks || incomingSkill.referenceWorks,
      rules: mergedRules,
    });
  }

  return {
    restoredTopics,
    restoredMaterials,
    restoredDrafts,
    ...(restoredVersions ? { restoredVersions } : {}),
    restoredPublications,
    restoredAssets,
    restoredEntries,
    skippedDuplicates,
  };
}
