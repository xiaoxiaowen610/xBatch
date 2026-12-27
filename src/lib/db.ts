import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { entryStore, type Entries } from './routine';
import { postIdFromUrl, samePostUrl } from './drafts';
import type { Asset, Draft, DraftConflict, IdeasWorkspaceData, Material, Publication, SyncOperation, Topic, TopicMaterial, WorkspaceData } from '../types';

const DATABASE = 'x-batch.workspace';
const VERSION = 2;

interface WorkspaceSchema extends DBSchema {
  drafts: { key: string; value: Draft };
  assets: { key: string; value: Asset };
  publications: { key: string; value: Publication; indexes: { byIntent: string } };
  materials: { key: string; value: Material; indexes: { byNormalizedUrl: string } };
  topics: { key: string; value: Topic };
  topicMaterials: { key: string; value: TopicMaterial; indexes: { byTopic: string; byMaterial: string } };
  outbox: { key: string; value: SyncOperation; indexes: { byQueuedAt: string } };
  conflicts: { key: string; value: DraftConflict; indexes: { byDraft: string } };
  meta: { key: string; value: { key: string; value: string } };
}

let database: Promise<IDBPDatabase<WorkspaceSchema>> | undefined;

function db() {
  database ??= openDB<WorkspaceSchema>(DATABASE, VERSION, {
    upgrade(database, oldVersion) {
      if (oldVersion < 1) {
        database.createObjectStore('drafts', { keyPath: 'id' });
        database.createObjectStore('assets', { keyPath: 'id' });
        const publications = database.createObjectStore('publications', { keyPath: 'id' });
        publications.createIndex('byIntent', 'intentId', { unique: true });
        const outbox = database.createObjectStore('outbox', { keyPath: 'operationId' });
        outbox.createIndex('byQueuedAt', 'queuedAt');
        const conflicts = database.createObjectStore('conflicts', { keyPath: 'id' });
        conflicts.createIndex('byDraft', 'draftId');
        database.createObjectStore('meta', { keyPath: 'key' });
      }
      if (oldVersion < 2) {
        const materials = database.createObjectStore('materials', { keyPath: 'id' });
        materials.createIndex('byNormalizedUrl', 'normalizedUrl');
        database.createObjectStore('topics', { keyPath: 'id' });
        const topicMaterials = database.createObjectStore('topicMaterials', { keyPath: 'id' });
        topicMaterials.createIndex('byTopic', 'topicId');
        topicMaterials.createIndex('byMaterial', 'materialId');
      }
    },
  });
  return database;
}

export async function loadWorkspace(): Promise<WorkspaceData> {
  const database = await db();
  const [drafts, assets, publications, outbox, conflicts] = await Promise.all([
    database.getAll('drafts'),
    database.getAll('assets'),
    database.getAll('publications'),
    database.getAllFromIndex('outbox', 'byQueuedAt'),
    database.getAll('conflicts'),
  ]);
  return {
    drafts: drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    assets,
    publications: publications.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
    outbox: outbox.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt) || (a.entity === 'draft' && b.entity === 'draft' && a.draft.id === b.draft.id ? a.draft.localRevision - b.draft.localRevision : 0)),
    conflicts,
  };
}

export async function saveAssetsLocal(assets: Asset[]) {
  const database = await db();
  const transaction = database.transaction('assets', 'readwrite');
  await Promise.all(assets.map((asset) => transaction.store.put(asset)));
  await transaction.done;
}

export async function saveDraftLocal(draft: Draft, assets: Asset[], operations: SyncOperation[] = []) {
  const database = await db();
  const transaction = database.transaction(['drafts', 'assets', 'outbox'], 'readwrite');
  await transaction.objectStore('drafts').put(draft);
  await Promise.all(assets.map((asset) => transaction.objectStore('assets').put(asset)));
  await Promise.all(operations.map((operation) => transaction.objectStore('outbox').put(operation)));
  await transaction.done;
}

export async function markAssetSynced(id: string) {
  const database = await db();
  const asset = await database.get('assets', id);
  if (asset) await database.put('assets', { ...asset, synced: true });
}

export async function loadIdeasWorkspace(): Promise<IdeasWorkspaceData> {
  const database = await db();
  const [materials, topics, topicMaterials] = await Promise.all([
    database.getAll('materials'),
    database.getAll('topics'),
    database.getAll('topicMaterials'),
  ]);
  return {
    materials: materials.filter((item) => !item.deletedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    topics: topics.filter((item) => !item.deletedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    topicMaterials: topicMaterials.filter((item) => !item.deletedAt).sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt)),
  };
}

export async function saveMaterialLocal(material: Material, additions: Asset[] = [], queueForCloud = false) {
  const database = await db();
  const transaction = database.transaction(['materials', 'assets', 'outbox'], 'readwrite');
  if ((await transaction.objectStore('materials').get(material.id))?.restored) material = { ...material, restored: true };
  await transaction.objectStore('materials').put(material);
  await Promise.all(additions.map((asset) => transaction.objectStore('assets').put(asset)));
  if (queueForCloud) {
    const now = new Date().toISOString();
    const operations = await transaction.objectStore('outbox').getAll();
    const existingOp = operations.find((op): op is Extract<SyncOperation, { entity: 'material' }> => op.entity === 'material' && op.material.id === material.id);
    await transaction.objectStore('outbox').put({
      operationId: existingOp?.operationId || crypto.randomUUID(),
      entity: 'material',
      queuedAt: existingOp?.queuedAt || now,
      material,
    });
    const assets = await transaction.objectStore('assets').getAll();
    for (const asset of assets.filter((item) => material.assetIds.includes(item.id) && !item.synced)) {
      if (operations.some((op) => op.entity === 'asset' && op.asset.id === asset.id)) continue;
      await transaction.objectStore('outbox').put({
        operationId: crypto.randomUUID(),
        entity: 'asset',
        queuedAt: now,
        asset: { ...asset, materialId: asset.materialId || material.id },
      });
    }
  }
  await transaction.done;
}

export async function saveTopicLocal(topic: Topic, queueForCloud = false) {
  const database = await db();
  const transaction = database.transaction(['topics', 'outbox'], 'readwrite');
  if ((await transaction.objectStore('topics').get(topic.id))?.restored) topic = { ...topic, restored: true };
  await transaction.objectStore('topics').put(topic);
  if (queueForCloud) {
    const operations = await transaction.objectStore('outbox').getAll();
    const existingOp = operations.find((op): op is Extract<SyncOperation, { entity: 'topic' }> => op.entity === 'topic' && op.topic.id === topic.id);
    await transaction.objectStore('outbox').put({
      operationId: existingOp?.operationId || crypto.randomUUID(),
      entity: 'topic',
      queuedAt: existingOp?.queuedAt || new Date().toISOString(),
      topic,
    });
  }
  await transaction.done;
}

export async function saveTopicMaterialLocal(relation: TopicMaterial, queueForCloud = false) {
  const database = await db();
  const transaction = database.transaction(['topicMaterials', 'outbox'], 'readwrite');
  if ((await transaction.objectStore('topicMaterials').get(relation.id))?.restored) relation = { ...relation, restored: true };
  await transaction.objectStore('topicMaterials').put(relation);
  if (queueForCloud) {
    const operations = await transaction.objectStore('outbox').getAll();
    const existingOp = operations.find((op): op is Extract<SyncOperation, { entity: 'topic_material' }> => op.entity === 'topic_material' && op.topicMaterial.id === relation.id);
    await transaction.objectStore('outbox').put({
      operationId: existingOp?.operationId || crypto.randomUUID(),
      entity: 'topic_material',
      queuedAt: existingOp?.queuedAt || new Date().toISOString(),
      topicMaterial: relation,
    });
  }
  await transaction.done;
}

export async function acknowledgeIdea(operation: Extract<SyncOperation, { entity: 'material' | 'topic' | 'topic_material' }>) {
  const database = await db();
  const transaction = database.transaction(['materials', 'topics', 'topicMaterials', 'outbox'], 'readwrite');
  const outbox = transaction.objectStore('outbox');
  // 连续修改复用操作 ID，甚至可能落在同一毫秒。只确认实际发出的快照。
  const queued = await outbox.get(operation.operationId);
  if (JSON.stringify(queued) === JSON.stringify(operation)) {
    const store = transaction.objectStore(operation.entity === 'material' ? 'materials' : operation.entity === 'topic' ? 'topics' : 'topicMaterials');
    const sent = operation.entity === 'material' ? operation.material : operation.entity === 'topic' ? operation.topic : operation.topicMaterial;
    const current = await store.get(sent.id);
    if (current && JSON.stringify(current) === JSON.stringify(sent)) {
      await store.put({ ...current, synced: true, restored: false });
    }
    await outbox.delete(operation.operationId);
  }
  await transaction.done;
}

export async function mergeMaterialFromCloud(remote: Material) {
  const database = await db();
  const transaction = database.transaction(['materials', 'outbox'], 'readwrite');
  const local = await transaction.objectStore('materials').get(remote.id);
  const operations = await transaction.objectStore('outbox').getAll();
  const pending = operations.some((op) => op.entity === 'material' && op.material.id === remote.id);
  if (!pending && (!local || (local.synced !== false && local.updatedAt <= remote.updatedAt))) {
    await transaction.objectStore('materials').put({ ...remote, synced: true });
  }
  await transaction.done;
}

export async function mergeTopicFromCloud(remote: Topic) {
  const database = await db();
  const transaction = database.transaction(['topics', 'outbox'], 'readwrite');
  const local = await transaction.objectStore('topics').get(remote.id);
  const operations = await transaction.objectStore('outbox').getAll();
  const pending = operations.some((op) => op.entity === 'topic' && op.topic.id === remote.id);
  if (!pending && (!local || (local.synced !== false && local.updatedAt <= remote.updatedAt))) {
    await transaction.objectStore('topics').put({ ...remote, synced: true });
  }
  await transaction.done;
}

export async function mergeTopicMaterialFromCloud(remote: TopicMaterial) {
  const database = await db();
  const transaction = database.transaction(['topicMaterials', 'outbox'], 'readwrite');
  const local = await transaction.objectStore('topicMaterials').get(remote.id);
  const operations = await transaction.objectStore('outbox').getAll();
  const pending = operations.some((op) => op.entity === 'topic_material' && op.topicMaterial.id === remote.id);
  if (!pending && (!local || (local.synced !== false && local.updatedAt <= remote.updatedAt))) {
    await transaction.objectStore('topicMaterials').put({ ...remote, synced: true });
  }
  await transaction.done;
}

export async function queuePendingIdeasLocal() {
  const database = await db();
  const transaction = database.transaction(['materials', 'topics', 'topicMaterials', 'outbox'], 'readwrite');
  const [materials, topics, topicMaterials, operations] = await Promise.all([
    transaction.objectStore('materials').getAll(),
    transaction.objectStore('topics').getAll(),
    transaction.objectStore('topicMaterials').getAll(),
    transaction.objectStore('outbox').getAll(),
  ]);
  const now = new Date().toISOString();
  for (const material of materials) {
    if (material.synced) continue;
    if (operations.some((op) => op.entity === 'material' && op.material.id === material.id)) continue;
    await transaction.objectStore('outbox').put({ operationId: crypto.randomUUID(), entity: 'material', queuedAt: now, material });
  }
  for (const topic of topics) {
    if (topic.synced) continue;
    if (operations.some((op) => op.entity === 'topic' && op.topic.id === topic.id)) continue;
    await transaction.objectStore('outbox').put({ operationId: crypto.randomUUID(), entity: 'topic', queuedAt: now, topic });
  }
  for (const relation of topicMaterials) {
    if (relation.synced) continue;
    if (operations.some((op) => op.entity === 'topic_material' && op.topicMaterial.id === relation.id)) continue;
    await transaction.objectStore('outbox').put({ operationId: crypto.randomUUID(), entity: 'topic_material', queuedAt: now, topicMaterial: relation });
  }
  await transaction.done;
}

export function unsyncedReferencedAssets(
  workspace: Pick<WorkspaceData, 'drafts' | 'publications' | 'assets' | 'outbox'> & { materials?: Material[] },
): Asset[] {
  const referenced = new Set<string>();
  for (const draft of workspace.drafts) {
    for (const id of draft.assetIds) referenced.add(id);
  }
  for (const publication of workspace.publications) {
    for (const id of publication.assetIds) referenced.add(id);
  }
  for (const material of workspace.materials || []) {
    if (material.deletedAt) continue;
    for (const id of material.assetIds) referenced.add(id);
  }
  const queued = new Set(
    workspace.outbox
      .filter((operation): operation is Extract<SyncOperation, { entity: 'asset' }> => operation.entity === 'asset')
      .map((operation) => operation.asset.id),
  );
  return workspace.assets.filter((asset) => !asset.synced && referenced.has(asset.id) && !queued.has(asset.id));
}

export async function queuePendingAssetsLocal() {
  const database = await db();
  const transaction = database.transaction(['drafts', 'publications', 'materials', 'assets', 'outbox'], 'readwrite');
  const [drafts, publications, materials, assets, operations] = await Promise.all([
    transaction.objectStore('drafts').getAll(),
    transaction.objectStore('publications').getAll(),
    transaction.objectStore('materials').getAll(),
    transaction.objectStore('assets').getAll(),
    transaction.objectStore('outbox').getAll(),
  ]);
  const pending = unsyncedReferencedAssets({ drafts, publications, materials, assets, outbox: operations });
  if (!pending.length) {
    await transaction.done;
    return;
  }
  const now = new Date().toISOString();
  const draftsById = new Map(drafts.map((draft) => [draft.id, draft]));
  const queuedDraftIds = new Set(
    operations
      .filter((operation): operation is Extract<SyncOperation, { entity: 'draft' }> => operation.entity === 'draft')
      .map((operation) => operation.draft.id),
  );
  for (const asset of pending) {
    let normalizedAsset = asset;
    if (!normalizedAsset.draftId && !normalizedAsset.materialId) {
      const referencingDraft = drafts.find((item) => item.assetIds.includes(normalizedAsset.id))
        || publications.map((pub) => draftsById.get(pub.draftId)).find((item) => item !== undefined);
      const referencingMaterial = materials.find((item) => !item.deletedAt && item.assetIds.includes(normalizedAsset.id));
      if (referencingDraft && (referencingDraft.assetIds.includes(normalizedAsset.id) || publications.some((pub) => pub.draftId === referencingDraft.id && pub.assetIds.includes(normalizedAsset.id)))) {
        normalizedAsset = { ...normalizedAsset, draftId: referencingDraft.id };
        await transaction.objectStore('assets').put(normalizedAsset);
      } else if (referencingMaterial) {
        normalizedAsset = { ...normalizedAsset, materialId: referencingMaterial.id };
        await transaction.objectStore('assets').put(normalizedAsset);
      }
    }
    const ownerDraft = normalizedAsset.draftId ? draftsById.get(normalizedAsset.draftId) : undefined;
    if (ownerDraft && ownerDraft.version === 0 && !queuedDraftIds.has(ownerDraft.id)) {
      const queuedDraft = { ...ownerDraft, queuedRevision: ownerDraft.localRevision };
      await transaction.objectStore('drafts').put(queuedDraft);
      await transaction.objectStore('outbox').put({
        operationId: crypto.randomUUID(),
        entity: 'draft',
        queuedAt: now,
        baseVersion: ownerDraft.version,
        draft: queuedDraft,
      } satisfies SyncOperation);
      queuedDraftIds.add(ownerDraft.id);
    }
    await transaction.objectStore('outbox').put({
      operationId: crypto.randomUUID(),
      entity: 'asset',
      queuedAt: now,
      asset: normalizedAsset,
    } satisfies SyncOperation);
  }
  await transaction.done;
}

export async function reconcileDuplicateMaterialLocal(localId: string, canonicalRemote: Material, sent?: Extract<SyncOperation, { entity: 'material' }>) {
  const database = await db();
  const transaction = database.transaction(['materials', 'drafts', 'topicMaterials', 'assets', 'outbox'], 'readwrite');
  if (sent && JSON.stringify(await transaction.objectStore('outbox').get(sent.operationId)) !== JSON.stringify(sent)) {
    await transaction.done;
    return;
  }
  const local = await transaction.objectStore('materials').get(localId);
  if (local?.restored && !local.deletedAt) {
    // JSONB 返回的字段顺序可能不同，只比较用户可见内容。
    const content = (m: Material) => JSON.stringify([
      m.title, m.body, m.url, m.source, m.author, m.category, m.topicTag, m.assetIds, Boolean(m.deletedAt),
      Object.entries(m.benefit || {}).sort(), Object.entries(m.xResearch || {}).sort(),
    ]);
    if (content(local) !== content(canonicalRemote)) {
      const { restored: _restored, discoverId: _discoverId, ...note } = local;
      await transaction.objectStore('materials').put({
        ...note, id: crypto.randomUUID(), title: note.title + '（恢复副本）',
        body: [note.body, note.url].filter(Boolean).join('\n\n'), url: '', normalizedUrl: '',
        updatedAt: new Date().toISOString(), synced: false,
      });
    }
  }
  await transaction.objectStore('materials').put({ ...canonicalRemote, synced: true });
  if (sent) await transaction.objectStore('outbox').delete(sent.operationId);
  if (localId !== canonicalRemote.id) {
    await transaction.objectStore('materials').delete(localId);
    const [drafts, relations, assets, operations] = await Promise.all([
      transaction.objectStore('drafts').getAll(),
      transaction.objectStore('topicMaterials').getAll(),
      transaction.objectStore('assets').getAll(),
      transaction.objectStore('outbox').getAll(),
    ]);
    for (const draft of drafts) {
      if (!draft.materialIds?.includes(localId)) continue;
      const remapped = [...new Set(draft.materialIds.map((id) => (id === localId ? canonicalRemote.id : id)))];
      await transaction.objectStore('drafts').put({ ...draft, materialIds: remapped });
    }
    for (const asset of assets) {
      if (asset.materialId !== localId) continue;
      await transaction.objectStore('assets').put({ ...asset, materialId: canonicalRemote.id });
    }
    for (const rel of relations) {
      if (rel.materialId !== localId) continue;
      await transaction.objectStore('topicMaterials').delete(rel.id);
      const targetId = `${rel.topicId}:${canonicalRemote.id}`;
      const existingTarget = await transaction.objectStore('topicMaterials').get(targetId);
      if (!existingTarget) {
        const remappedRel: TopicMaterial = { ...rel, id: targetId, materialId: canonicalRemote.id, synced: false };
        await transaction.objectStore('topicMaterials').put(remappedRel);
      }
    }
    for (const op of operations) {
      if (op.entity === 'material' && op.material.id === localId) {
        await transaction.objectStore('outbox').delete(op.operationId);
      } else if (op.entity === 'asset' && op.asset.materialId === localId) {
        await transaction.objectStore('outbox').put({ ...op, asset: { ...op.asset, materialId: canonicalRemote.id } });
      } else if (op.entity === 'topic_material' && op.topicMaterial.materialId === localId) {
        const targetId = `${op.topicMaterial.topicId}:${canonicalRemote.id}`;
        await transaction.objectStore('outbox').put({
          ...op,
          topicMaterial: { ...op.topicMaterial, id: targetId, materialId: canonicalRemote.id },
        });
      } else if (op.entity === 'draft' && op.draft.materialIds?.includes(localId)) {
        const remapped = [...new Set(op.draft.materialIds.map((id) => (id === localId ? canonicalRemote.id : id)))];
        await transaction.objectStore('outbox').put({ ...op, draft: { ...op.draft, materialIds: remapped } });
      }
    }
  }
  await transaction.done;
}

export async function queueDraftLocal(draftId: string) {
  const database = await db();
  const transaction = database.transaction(['drafts', 'assets', 'outbox'], 'readwrite');
  const draft = await transaction.objectStore('drafts').get(draftId);
  if (!draft || draft.queuedRevision >= draft.localRevision) {
    await transaction.done;
    return;
  }
  const queued = { ...draft, queuedRevision: draft.localRevision };
  const now = new Date().toISOString();
  await transaction.objectStore('drafts').put(queued);
  await transaction.objectStore('outbox').put({
    operationId: crypto.randomUUID(), entity: 'draft', queuedAt: now,
    baseVersion: draft.version, draft: queued,
  } satisfies SyncOperation);
  const assets = await transaction.objectStore('assets').getAll();
  const operations = await transaction.objectStore('outbox').getAll();
  for (const asset of assets.filter((item) => draft.assetIds.includes(item.id) && !item.synced)) {
    if (operations.some((item) => item.entity === 'asset' && item.asset.id === asset.id)) continue;
    await transaction.objectStore('outbox').put({
      operationId: crypto.randomUUID(), entity: 'asset', queuedAt: now, asset,
    } satisfies SyncOperation);
  }
  await transaction.done;
}

export async function discardDraftOperations(draftId: string) {
  const database = await db();
  const transaction = database.transaction('outbox', 'readwrite');
  const operations = await transaction.store.getAll();
  await Promise.all(operations
    .filter((operation) => operation.entity === 'draft' && operation.draft.id === draftId)
    .map((operation) => transaction.store.delete(operation.operationId)));
  await transaction.done;
}

export async function updatePublicationLocal(publication: Publication, operation?: SyncOperation) {
  const database = await db();
  const transaction = database.transaction(['publications', 'outbox'], 'readwrite');
  const store = transaction.objectStore('publications');
  const existing = await store.index('byIntent').get(publication.intentId);
  const targetPostId = postIdFromUrl(publication.postUrl);
  const related = (item: Publication) => item.draftId === publication.draftId || item.intentId === publication.intentId || Boolean(targetPostId && postIdFromUrl(item.postUrl) === targetPostId);
  if (!operation && publication.synced) {
    const records = await store.getAll();
    const operations = await transaction.objectStore('outbox').getAll();
    const pending = operations.some((item) => item.entity === 'publication' && related(item.publication));
    if (pending || records.some((item) => related(item) && !item.synced)) {
      await transaction.done;
      return;
    }
    await Promise.all(records.filter((item) => item.id !== publication.id && related(item)).map((item) => store.delete(item.id)));
  }
  if (existing && existing.id !== publication.id) await store.delete(existing.id);
  await store.put(publication);
  if (operation && operation.entity === 'publication') {
    const operations = await transaction.objectStore('outbox').getAll();
    const pending = operations.filter((item): item is Extract<SyncOperation, { entity: 'publication' }> => item.entity === 'publication' && related(item.publication));
    const retained = pending[0];
    await transaction.objectStore('outbox').put({
      ...operation,
      operationId: retained?.operationId || operation.operationId,
      queuedAt: retained?.queuedAt || operation.queuedAt,
      publication,
    });
    await Promise.all(pending.slice(1).map((item) => transaction.objectStore('outbox').delete(item.operationId)));
  }
  await transaction.done;
}

export async function acknowledgePublication(operation: Extract<SyncOperation, { entity: 'publication' }>, remote: Publication) {
  const database = await db();
  const transaction = database.transaction(['publications', 'outbox'], 'readwrite');
  const publications = transaction.objectStore('publications');
  const records = await publications.getAll();
  const remotePostId = postIdFromUrl(remote.postUrl);
  const opPostId = postIdFromUrl(operation.publication.postUrl);
  const related = (item: Publication) => {
    const itemPostId = postIdFromUrl(item.postUrl);
    return item.draftId === remote.draftId
      || item.intentId === operation.publication.intentId
      || item.intentId === remote.intentId
      || Boolean(itemPostId && (itemPostId === remotePostId || itemPostId === opPostId));
  };
  const existing = records.find((item) => item.intentId === operation.publication.intentId)
    || records.find((item) => item.intentId === remote.intentId)
    || records.find((item) => item.draftId === remote.draftId)
    || (remotePostId ? records.find((item) => postIdFromUrl(item.postUrl) === remotePostId) : undefined)
    || (opPostId ? records.find((item) => postIdFromUrl(item.postUrl) === opPostId) : undefined);
  const operations = await transaction.objectStore('outbox').getAll();
  const pending = operations.filter((item): item is Extract<SyncOperation, { entity: 'publication' }> => item.entity === 'publication' && related(item.publication));
  await Promise.all(pending.map((item) => transaction.objectStore('outbox').delete(item.operationId)));
  await Promise.all(records.filter((item) => item.id !== remote.id && related(item)).map((item) => publications.delete(item.id)));
  if (existing && existing.postUrl !== operation.publication.postUrl && existing.postUrl !== remote.postUrl && !samePostUrl(existing.postUrl, remote.postUrl)) {
    const latest = { ...remote, postUrl: existing.postUrl, synced: false };
    await publications.put(latest);
    await transaction.objectStore('outbox').put({
      operationId: crypto.randomUUID(), entity: 'publication', queuedAt: new Date().toISOString(), publication: latest,
    });
  } else {
    await publications.put({ ...remote, synced: true });
  }
  await transaction.done;
}

export async function savePublicationLocal(publication: Publication, operation?: SyncOperation) {
  const database = await db();
  const transaction = database.transaction(['publications', 'outbox'], 'readwrite');
  const store = transaction.objectStore('publications');
  const records = await store.getAll();
  const postId = postIdFromUrl(publication.postUrl);
  const existing = records.find((item) => item.intentId === publication.intentId)
    || records.find((item) => item.draftId === publication.draftId)
    || (postId ? records.find((item) => postIdFromUrl(item.postUrl) === postId) : undefined);
  const saved = existing || publication;
  if (!existing) await store.put(publication);
  if (operation?.entity === 'publication' && !saved.synced) {
    const operations = await transaction.objectStore('outbox').getAll();
    const savedPostId = postIdFromUrl(saved.postUrl);
    const duplicate = operations.some((item) => item.entity === 'publication' && (
      item.publication.intentId === saved.intentId
      || item.publication.draftId === saved.draftId
      || Boolean(savedPostId && postIdFromUrl(item.publication.postUrl) === savedPostId)
    ));
    if (!duplicate) await transaction.objectStore('outbox').put({ ...operation, publication: saved });
  }
  await transaction.done;
  return saved;
}

export async function getOutboxOperation(operationId: string) {
  const database = await db();
  return database.get('outbox', operationId);
}

export async function removeOutbox(operationOrId: string | Extract<SyncOperation, { entity: 'draft' }>) {
  const database = await db();
  const operationId = typeof operationOrId === 'string' ? operationOrId : operationOrId.operationId;
  const transaction = database.transaction(['drafts', 'assets', 'publications', 'outbox', 'conflicts'], 'readwrite');
  const operation = typeof operationOrId === 'string' ? await transaction.objectStore('outbox').get(operationId) : operationOrId;
  if (operation) {
    if (operation.entity === 'draft') {
      const draft = await transaction.objectStore('drafts').get(operation.draft.id);
      if (draft) {
        await transaction.objectStore('drafts').put({ ...draft, version: Math.max(draft.version, operation.draft.version) });
      }
      const pending = await transaction.objectStore('outbox').getAll();
      await Promise.all(pending
        .filter((item): item is Extract<SyncOperation, { entity: 'draft' }> => item.entity === 'draft' && item.draft.id === operation.draft.id && item.baseVersion === operation.baseVersion && item.operationId !== operationId)
        .map((item) => transaction.objectStore('outbox').put({
          ...item,
          baseVersion: operation.draft.version,
          draft: { ...item.draft, version: operation.draft.version },
        })));
    }
    await transaction.objectStore('outbox').delete(operationId);
  }
  await transaction.done;
}

export async function saveConflict(conflict: DraftConflict) {
  const database = await db();
  const transaction = database.transaction(['conflicts', 'outbox'], 'readwrite');
  await transaction.objectStore('conflicts').put(conflict);
  await transaction.objectStore('outbox').delete(conflict.local.operationId);
  await transaction.done;
}

export async function resolveConflictLocal(conflictId: string) {
  const database = await db();
  await database.delete('conflicts', conflictId);
}

export async function replaceFromCloud(draft: Draft) {
  const database = await db();
  const transaction = database.transaction(['drafts', 'outbox'], 'readwrite');
  await transaction.objectStore('drafts').put(draft);
  const operations = await transaction.objectStore('outbox').getAll();
  await Promise.all(operations
    .filter((operation) => operation.entity === 'draft' && operation.draft.id === draft.id)
    .map((operation) => transaction.objectStore('outbox').delete(operation.operationId)));
  await transaction.done;
}

export async function mergeDraftFromCloud(remote: Draft): Promise<boolean> {
  const database = await db();
  const transaction = database.transaction(['drafts', 'outbox', 'conflicts'], 'readwrite');
  const local = await transaction.objectStore('drafts').get(remote.id);
  if (local && local.version >= remote.version) {
    await transaction.done;
    return false;
  }
  const operations = await transaction.objectStore('outbox').getAll();
  const pending = operations.some((operation) => operation.entity === 'draft' && operation.draft.id === remote.id);
  const conflict = await transaction.objectStore('conflicts').index('byDraft').get(remote.id);
  let merged = false;
  if (!pending && !conflict && (!local || local.queuedRevision >= local.localRevision)) {
    await transaction.objectStore('drafts').put(remote);
    merged = true;
  }
  await transaction.done;
  return merged;
}

export async function deleteAssetLocal(id: string) {
  const database = await db();
  const transaction = database.transaction(['assets', 'outbox'], 'readwrite');
  await transaction.objectStore('assets').delete(id);
  const operations = await transaction.objectStore('outbox').getAll();
  await Promise.all(operations
    .filter((operation) => operation.entity === 'asset' && operation.asset.id === id)
    .map((operation) => transaction.objectStore('outbox').delete(operation.operationId)));
  await transaction.done;
}

export async function changeEntries(edit: (entries: Entries) => Entries): Promise<Entries> {
  const transaction = (await db()).transaction('meta', 'readwrite');
  const row = await transaction.store.get(entryStore);
  const entries = edit(JSON.parse(row?.value || '{}') as Entries);
  await transaction.store.put({ key: entryStore, value: JSON.stringify(entries) });
  await transaction.done;
  return entries;
}

export async function setMeta(key: string, value: string) {
  const database = await db();
  await database.put('meta', { key, value });
}

export async function getMeta(key: string) {
  const database = await db();
  return (await database.get('meta', key))?.value;
}

export async function deleteMeta(key: string) {
  const database = await db();
  await database.delete('meta', key);
}

export async function clearWorkspace(expectedEntries?: Entries) {
  const database = await db();
  const stores = ['drafts', 'assets', 'publications', 'materials', 'topics', 'topicMaterials', 'outbox', 'conflicts', 'meta'] as const;
  const transaction = database.transaction(stores, 'readwrite');
  if (expectedEntries) {
    const row = await transaction.objectStore('meta').get(entryStore);
    if ((row?.value || '{}') !== JSON.stringify(expectedEntries)) {
      await transaction.done;
      return false;
    }
  }
  await Promise.all(stores.map((store) => transaction.objectStore(store).clear()));
  await transaction.done;
  return true;
}
