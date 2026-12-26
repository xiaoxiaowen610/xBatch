import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { postIdFromUrl, samePostUrl } from './drafts';
import type { Asset, Draft, DraftConflict, Publication, SyncOperation, WorkspaceData } from '../types';

const DATABASE = 'x-batch.workspace';
const VERSION = 1;

interface WorkspaceSchema extends DBSchema {
  drafts: { key: string; value: Draft };
  assets: { key: string; value: Asset };
  publications: { key: string; value: Publication; indexes: { byIntent: string } };
  outbox: { key: string; value: SyncOperation; indexes: { byQueuedAt: string } };
  conflicts: { key: string; value: DraftConflict; indexes: { byDraft: string } };
  meta: { key: string; value: { key: string; value: string } };
}

let database: Promise<IDBPDatabase<WorkspaceSchema>> | undefined;

function db() {
  database ??= openDB<WorkspaceSchema>(DATABASE, VERSION, {
    upgrade(database) {
      database.createObjectStore('drafts', { keyPath: 'id' });
      database.createObjectStore('assets', { keyPath: 'id' });
      const publications = database.createObjectStore('publications', { keyPath: 'id' });
      publications.createIndex('byIntent', 'intentId', { unique: true });
      const outbox = database.createObjectStore('outbox', { keyPath: 'operationId' });
      outbox.createIndex('byQueuedAt', 'queuedAt');
      const conflicts = database.createObjectStore('conflicts', { keyPath: 'id' });
      conflicts.createIndex('byDraft', 'draftId');
      database.createObjectStore('meta', { keyPath: 'key' });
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

export function unsyncedReferencedAssets(workspace: Pick<WorkspaceData, 'drafts' | 'publications' | 'assets' | 'outbox'>): Asset[] {
  const referenced = new Set<string>();
  for (const draft of workspace.drafts) {
    for (const id of draft.assetIds) referenced.add(id);
  }
  for (const publication of workspace.publications) {
    for (const id of publication.assetIds) referenced.add(id);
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
  const transaction = database.transaction(['drafts', 'publications', 'assets', 'outbox'], 'readwrite');
  const [drafts, publications, assets, operations] = await Promise.all([
    transaction.objectStore('drafts').getAll(),
    transaction.objectStore('publications').getAll(),
    transaction.objectStore('assets').getAll(),
    transaction.objectStore('outbox').getAll(),
  ]);
  const pending = unsyncedReferencedAssets({ drafts, publications, assets, outbox: operations });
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
    const ownerDraft = draftsById.get(asset.draftId);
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
      asset,
    } satisfies SyncOperation);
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

export async function clearWorkspace() {
  const database = await db();
  const stores = ['drafts', 'assets', 'publications', 'outbox', 'conflicts', 'meta'] as const;
  const transaction = database.transaction(stores, 'readwrite');
  await Promise.all(stores.map((store) => transaction.objectStore(store).clear()));
  await transaction.done;
}
