import { entryStore, type Entries } from './routine';
import { normalizeMaterialUrl } from './materials';
import { newDraft, postIdFromUrl, samePostUrl } from './drafts';
import type {
  Asset,
  Draft,
  DraftConflict,
  IdeasWorkspaceData,
  Material,
  Publication,
  SyncOperation,
  Topic,
  TopicMaterial,
  WorkspaceData,
} from '../types';

type StoredAssetMeta = Omit<Asset, 'blob'> & {
  fileName: string;
};

type StoredSyncOperation =
  | Exclude<SyncOperation, { entity: 'asset' }>
  | {
    operationId: string;
    entity: 'asset';
    queuedAt: string;
    asset: Omit<Asset, 'blob'>;
  };

interface DiskStateSnapshot {
  revision: number;
  drafts: Draft[];
  assets: StoredAssetMeta[];
  publications: Publication[];
  materials: Material[];
  topics: Topic[];
  topicMaterials: TopicMaterial[];
  outbox: StoredSyncOperation[];
  conflicts: DraftConflict[];
  meta: Record<string, string>;
}

interface CommitPayload {
  baseRevision: number;
  nextState: Omit<DiskStateSnapshot, 'revision'>;
  addedAssets: { id: string; fileName: string; mimeType: string; dataBase64: string }[];
  deletedAssetIds: string[];
  cleared: boolean;
}

type CommitResponse =
  | { ok: true; revision: number }
  | { ok: false; conflict: true; currentRevision: number };

export interface LocalStoreBridge {
  readState(): Promise<DiskStateSnapshot>;
  readAsset(id: string): Promise<{ bytes: Uint8Array; mimeType: string; fileName: string } | null>;
  commit(payload: CommitPayload): Promise<CommitResponse>;
  flush?(): Promise<void>;
}

declare global {
  // Injected in Vitest setup so unit tests exercise the real Node file store without colliding with fetch mocks
  var __XBATCH_TEST_STORE__: LocalStoreBridge | undefined;
}

const nativeFetch = globalThis.fetch.bind(globalThis);
const LOCAL_HEADERS = { 'X-XBatch-Local': '1' };
const blobCache = new Map<string, Blob>();
let clientMutex: Promise<void> = Promise.resolve();

function withClientLock<T>(work: () => Promise<T>): Promise<T> {
  const run = clientMutex.then(work);
  clientMutex = run.then(() => undefined, () => undefined);
  return run;
}

function safeSlug(input: string, fallback = 'image') {
  const cleaned = input
    .trim()
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return cleaned || fallback;
}

function assetFileName(id: string, name: string, mimeType: string) {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36) || 'asset';
  const dot = name.lastIndexOf('.');
  const rawExt = dot >= 0 ? name.slice(dot).toLowerCase() : '';
  const ext = /^\.(png|jpg|jpeg|webp|gif)$/.test(rawExt)
    ? rawExt
    : mimeType === 'image/jpeg'
      ? '.jpg'
      : mimeType === 'image/webp'
        ? '.webp'
        : mimeType === 'image/gif'
          ? '.gif'
          : '.png';
  const stem = safeSlug(dot >= 0 ? name.slice(0, dot) : name);
  return `${safeId}-${stem}${ext}`;
}

async function blobToBase64Bytes(blob: Blob): Promise<string> {
  const bytes = typeof blob.arrayBuffer === 'function'
    ? new Uint8Array(await blob.arrayBuffer())
    : await new Promise<Uint8Array>((resolveBytes, rejectBytes) => {
      const reader = new FileReader();
      reader.onload = () => resolveBytes(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => rejectBytes(reader.error || new Error('无法读取图片二进制'));
      reader.readAsArrayBuffer(blob);
    });
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

const STATIC_STATE_KEY = 'xbatch.static.state.v1';
const STATIC_ASSET_PREFIX = 'xbatch.static.asset.v1.';

function emptySnapshot(): DiskStateSnapshot {
  return {
    revision: 0,
    drafts: [],
    assets: [],
    publications: [],
    materials: [],
    topics: [],
    topicMaterials: [],
    outbox: [],
    conflicts: [],
    meta: {},
  };
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function createBrowserStorageBridge(storage?: Storage): LocalStoreBridge {
  const memAssets = new Map<string, { bytes: Uint8Array; mimeType: string; fileName: string }>();
  let memState: DiskStateSnapshot | null = null;

  const store = () => {
    if (storage) return storage;
    try { return window.localStorage; } catch { return null; }
  };

  const readCurrent = (): DiskStateSnapshot => {
    const s = store();
    if (s) {
      try {
        const raw = s.getItem(STATIC_STATE_KEY);
        if (raw) return { ...emptySnapshot(), ...(JSON.parse(raw) as Partial<DiskStateSnapshot>) };
      } catch { /* fall back to memory/empty */ }
    }
    return memState ? structuredClone(memState) : emptySnapshot();
  };

  return {
    async readState() {
      return readCurrent();
    },
    async readAsset(id: string) {
      const cached = memAssets.get(id);
      if (cached) return cached;
      const s = store();
      if (!s) return null;
      try {
        const raw = s.getItem(`${STATIC_ASSET_PREFIX}${id}`);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { mimeType: string; fileName: string; dataBase64: string };
        const decoded = {
          bytes: base64ToUint8Array(parsed.dataBase64),
          mimeType: parsed.mimeType || 'image/png',
          fileName: parsed.fileName || id,
        };
        memAssets.set(id, decoded);
        return decoded;
      } catch {
        return null;
      }
    },
    async commit(payload: CommitPayload) {
      const current = readCurrent();
      if (payload.baseRevision !== current.revision) {
        return { ok: false, conflict: true, currentRevision: current.revision };
      }
      const nextRevision = current.revision + 1;
      const nextSnapshot: DiskStateSnapshot = { ...payload.nextState, revision: nextRevision };
      const s = store();

      if (payload.cleared) {
        memAssets.clear();
        if (s) {
          for (let i = s.length - 1; i >= 0; i -= 1) {
            const key = s.key(i);
            if (key && key.startsWith(STATIC_ASSET_PREFIX)) s.removeItem(key);
          }
        }
      }

      for (const deletedId of payload.deletedAssetIds) {
        memAssets.delete(deletedId);
        try { s?.removeItem(`${STATIC_ASSET_PREFIX}${deletedId}`); } catch {}
      }

      for (const asset of payload.addedAssets) {
        memAssets.set(asset.id, {
          bytes: base64ToUint8Array(asset.dataBase64),
          mimeType: asset.mimeType,
          fileName: asset.fileName,
        });
        try {
          s?.setItem(
            `${STATIC_ASSET_PREFIX}${asset.id}`,
            JSON.stringify({ mimeType: asset.mimeType, fileName: asset.fileName, dataBase64: asset.dataBase64 }),
          );
        } catch {
          // Keep asset in memory for current session if localStorage quota is tight
        }
      }

      memState = structuredClone(nextSnapshot);
      try {
        s?.setItem(STATIC_STATE_KEY, JSON.stringify(nextSnapshot));
      } catch {
        // Keep state in memory if browser storage quota is exceeded
      }
      return { ok: true, revision: nextRevision };
    },
  };
}

let browserFallbackBridge: LocalStoreBridge | null = null;
let detectedStaticHost = false;

function isLoopbackHost() {
  if (typeof window === 'undefined') return true;
  return ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
}

function getBrowserFallback(): LocalStoreBridge {
  if (!browserFallbackBridge) browserFallbackBridge = createBrowserStorageBridge();
  return browserFallbackBridge;
}

const httpBridge: LocalStoreBridge = {
  async readState() {
    if (detectedStaticHost || !isLoopbackHost()) {
      detectedStaticHost = true;
      return getBrowserFallback().readState();
    }
    const res = await nativeFetch('/__xbatch_fs/state', { headers: LOCAL_HEADERS, cache: 'no-store' });
    const contentType = res.headers.get('content-type') || '';
    if (res.status === 404 || (res.ok && !contentType.includes('application/json'))) {
      detectedStaticHost = true;
      return getBrowserFallback().readState();
    }
    if (!res.ok) throw new Error(`读取项目 data 目录失败（HTTP ${res.status}）`);
    return (await res.json()) as DiskStateSnapshot;
  },
  async readAsset(id: string) {
    if (detectedStaticHost || !isLoopbackHost()) {
      detectedStaticHost = true;
      return getBrowserFallback().readAsset(id);
    }
    const res = await nativeFetch(`/__xbatch_fs/asset/${encodeURIComponent(id)}`, {
      headers: LOCAL_HEADERS,
      cache: 'no-store',
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`读取本地配图文件失败（HTTP ${res.status}）`);
    const buf = await res.arrayBuffer();
    return {
      bytes: new Uint8Array(buf),
      mimeType: res.headers.get('content-type') || 'image/png',
      fileName: id,
    };
  },
  async commit(payload: CommitPayload) {
    if (detectedStaticHost || !isLoopbackHost()) {
      detectedStaticHost = true;
      return getBrowserFallback().commit(payload);
    }
    const res = await nativeFetch('/__xbatch_fs/commit', {
      method: 'POST',
      headers: { ...LOCAL_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.status !== 200 && res.status !== 409) {
      throw new Error(`写入项目 data 目录失败（HTTP ${res.status}）`);
    }
    return (await res.json()) as CommitResponse;
  },
};

function activeStore(): LocalStoreBridge {
  return globalThis.__XBATCH_TEST_STORE__ ?? httpBridge;
}

async function resolveAssetBlob(id: string, mimeType: string): Promise<Blob> {
  const cached = blobCache.get(id);
  if (cached) return cached;
  const loaded = await activeStore().readAsset(id);
  const blob = new Blob([loaded ? (loaded.bytes as BlobPart) : new Uint8Array()], { type: mimeType });
  if (loaded) blobCache.set(id, blob);
  return blob;
}

interface WorkingState {
  drafts: Map<string, Draft>;
  assets: Map<string, Asset>;
  assetFileNames: Map<string, string>;
  publications: Map<string, Publication>;
  materials: Map<string, Material>;
  topics: Map<string, Topic>;
  topicMaterials: Map<string, TopicMaterial>;
  outbox: Map<string, SyncOperation>;
  conflicts: Map<string, DraftConflict>;
  meta: Map<string, string>;
  addedAssets: Map<string, Asset>;
  deletedAssetIds: Set<string>;
  cleared: boolean;
  dirty: boolean;
}

async function hydrateWorkingState(disk: DiskStateSnapshot): Promise<WorkingState> {
  const assets = new Map<string, Asset>();
  const assetFileNames = new Map<string, string>();
  for (const meta of disk.assets) {
    const { fileName, ...rest } = meta;
    assetFileNames.set(meta.id, fileName);
    const blob = await resolveAssetBlob(meta.id, meta.mimeType);
    assets.set(meta.id, { ...rest, blob });
  }

  const outbox = new Map<string, SyncOperation>();
  for (const op of disk.outbox) {
    if (op.entity === 'asset') {
      const existing = assets.get(op.asset.id);
      const blob = existing?.blob || await resolveAssetBlob(op.asset.id, op.asset.mimeType);
      outbox.set(op.operationId, { ...op, asset: { ...op.asset, blob } });
    } else {
      outbox.set(op.operationId, op);
    }
  }

  return {
    drafts: new Map(disk.drafts.map((item) => [item.id, item])),
    assets,
    assetFileNames,
    publications: new Map(disk.publications.map((item) => [item.id, item])),
    materials: new Map(disk.materials.map((item) => [item.id, item])),
    topics: new Map(disk.topics.map((item) => [item.id, item])),
    topicMaterials: new Map(disk.topicMaterials.map((item) => [item.id, item])),
    outbox,
    conflicts: new Map(disk.conflicts.map((item) => [item.id, item])),
    meta: new Map(Object.entries(disk.meta)),
    addedAssets: new Map(),
    deletedAssetIds: new Set(),
    cleared: false,
    dirty: false,
  };
}

function putAssetInWorkingState(ws: WorkingState, asset: Asset) {
  const existing = ws.assets.get(asset.id);
  const fileName = ws.assetFileNames.get(asset.id) || assetFileName(asset.id, asset.name, asset.mimeType);
  ws.assetFileNames.set(asset.id, fileName);
  if (!existing || existing.blob.size !== asset.blob.size || existing.mimeType !== asset.mimeType) {
    ws.addedAssets.set(asset.id, asset);
  }
  ws.deletedAssetIds.delete(asset.id);
  ws.assets.set(asset.id, asset);
  blobCache.set(asset.id, asset.blob);
  ws.dirty = true;
}

async function runTx<T>(fn: (ws: WorkingState) => Promise<T> | T): Promise<T> {
  return withClientLock(async () => {
    const store = activeStore();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const disk = await store.readState();
      const ws = await hydrateWorkingState(disk);
      const result = await fn(ws);
      if (!ws.dirty) return result;

      const addedAssets = await Promise.all(
        [...ws.addedAssets.values()].map(async (asset) => ({
          id: asset.id,
          fileName: ws.assetFileNames.get(asset.id) || assetFileName(asset.id, asset.name, asset.mimeType),
          mimeType: asset.mimeType,
          dataBase64: await blobToBase64Bytes(asset.blob),
        })),
      );

      const storedAssets: StoredAssetMeta[] = [...ws.assets.values()].map(({ blob: _b, ...rest }) => ({
        ...rest,
        fileName: ws.assetFileNames.get(rest.id) || assetFileName(rest.id, rest.name, rest.mimeType),
      }));

      const storedOutbox: StoredSyncOperation[] = [...ws.outbox.values()].map((op) => {
        if (op.entity !== 'asset') return op;
        const { blob: _b, ...assetMeta } = op.asset;
        return { ...op, asset: assetMeta };
      });

      const commitRes = await store.commit({
        baseRevision: disk.revision,
        nextState: {
          drafts: [...ws.drafts.values()],
          assets: storedAssets,
          publications: [...ws.publications.values()],
          materials: [...ws.materials.values()],
          topics: [...ws.topics.values()],
          topicMaterials: [...ws.topicMaterials.values()],
          outbox: storedOutbox,
          conflicts: [...ws.conflicts.values()],
          meta: Object.fromEntries(ws.meta.entries()),
        },
        addedAssets,
        deletedAssetIds: [...ws.deletedAssetIds],
        cleared: ws.cleared,
      });

      if (commitRes.ok) {
        if (ws.cleared) blobCache.clear();
        for (const deletedId of ws.deletedAssetIds) blobCache.delete(deletedId);
        return result;
      }
    }
    throw new Error('本地项目文件并发写入繁忙，请稍后重试。');
  });
}

export async function loadWorkspace(): Promise<WorkspaceData> {
  return runTx((ws) => {
    const drafts = [...ws.drafts.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const assets = [...ws.assets.values()];
    const publications = [...ws.publications.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    const outbox = [...ws.outbox.values()].sort(
      (a, b) =>
        a.queuedAt.localeCompare(b.queuedAt)
        || (a.entity === 'draft' && b.entity === 'draft' && a.draft.id === b.draft.id
          ? a.draft.localRevision - b.draft.localRevision
          : 0),
    );
    const conflicts = [...ws.conflicts.values()];
    return { drafts, assets, publications, outbox, conflicts };
  });
}

export async function saveAssetsLocal(assets: Asset[]) {
  await runTx((ws) => {
    for (const asset of assets) putAssetInWorkingState(ws, asset);
  });
}

export async function saveDraftLocal(draft: Draft, assets: Asset[], operations: SyncOperation[] = []) {
  await runTx((ws) => {
    ws.drafts.set(draft.id, draft);
    for (const asset of assets) putAssetInWorkingState(ws, asset);
    for (const op of operations) ws.outbox.set(op.operationId, op);
    ws.dirty = true;
  });
}

// Commit the selected drafts and any previously unsaved sources in one local revision.
export async function importShortPosts(
  topic: string,
  posts: { title: string; body: string }[],
  sources: (Omit<Material, 'id' | 'normalizedUrl' | 'createdAt' | 'updatedAt'> & { existingMaterialId?: string })[],
) {
  return runTx((ws) => {
    const key = (body: string) => body.trim().replace(/\s+/g, ' ');
    const known = new Set([...ws.drafts.values(), ...ws.publications.values()].map(item => key(item.body)));
    const added = posts.filter(post => {
      const text = key(post.body);
      if (!text || known.has(text)) return false;
      known.add(text);
      return true;
    });
    if (!added.length) return 0;

    const materialIds = new Set<string>();
    const now = Date.now();
    for (const { existingMaterialId, ...source } of sources) {
      const normalizedUrl = normalizeMaterialUrl(source.url);
      const saved = existingMaterialId ? ws.materials.get(existingMaterialId)
        : [...ws.materials.values()].find(m => !m.deletedAt && (
          (normalizedUrl && m.normalizedUrl === normalizedUrl) || (source.discoverId && source.discoverId === m.discoverId)
        ));
      if (existingMaterialId && (!saved || saved.deletedAt)) throw new Error('来源已移除，请重新选择素材。');
      if (saved) {
        if (existingMaterialId && normalizeMaterialUrl(saved.url) !== normalizedUrl) {
          throw new Error('来源链接已变更，请重新选择素材。');
        }
        materialIds.add(saved.id);
        continue;
      }
      const id = crypto.randomUUID();
      const createdAt = new Date(now).toISOString();
      ws.materials.set(id, { ...source, id, normalizedUrl, createdAt, updatedAt: createdAt });
      materialIds.add(id);
    }
    for (const [index, post] of added.entries()) {
      const draft = newDraft();
      ws.drafts.set(draft.id, {
        ...draft, title: post.title.trim(), body: post.body.trim(), topic,
        updatedAt: new Date(now - index).toISOString(),
        ...(materialIds.size ? { materialIds: [...materialIds] } : {}),
      });
    }
    ws.dirty = true;
    return added.length;
  });
}

export async function markAssetSynced(id: string) {
  await runTx((ws) => {
    const asset = ws.assets.get(id);
    if (asset) {
      ws.assets.set(id, { ...asset, synced: true });
      ws.dirty = true;
    }
  });
}

export async function loadIdeasWorkspace(): Promise<IdeasWorkspaceData> {
  return runTx((ws) => ({
    materials: [...ws.materials.values()]
      .filter((item) => !item.deletedAt)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    topics: [...ws.topics.values()]
      .filter((item) => !item.deletedAt)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    topicMaterials: [...ws.topicMaterials.values()]
      .filter((item) => !item.deletedAt)
      .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt)),
  }));
}

function putMaterial(ws: WorkingState, material: Material, additions: Asset[], queueForCloud: boolean) {
  const nextMat = ws.materials.get(material.id)?.restored ? { ...material, restored: true } : material;
  ws.materials.set(nextMat.id, nextMat);
  for (const asset of additions) putAssetInWorkingState(ws, asset);
  if (queueForCloud) {
    const now = new Date().toISOString();
    const operations = [...ws.outbox.values()];
    const existingOp = operations.find(
      (op): op is Extract<SyncOperation, { entity: 'material' }> =>
        op.entity === 'material' && op.material.id === nextMat.id,
    );
    const opId = existingOp?.operationId || crypto.randomUUID();
    ws.outbox.set(opId, {
      operationId: opId,
      entity: 'material',
      queuedAt: existingOp?.queuedAt || now,
      material: nextMat,
    });
    for (const asset of [...ws.assets.values()].filter((item) => nextMat.assetIds.includes(item.id) && !item.synced)) {
      if ([...ws.outbox.values()].some((op) => op.entity === 'asset' && op.asset.id === asset.id)) continue;
      const assetOpId = crypto.randomUUID();
      ws.outbox.set(assetOpId, {
        operationId: assetOpId,
        entity: 'asset',
        queuedAt: now,
        asset: { ...asset, materialId: asset.materialId || nextMat.id },
      });
    }
  }
  ws.dirty = true;
}

export async function saveMaterialLocal(material: Material, additions: Asset[] = [], queueForCloud = false) {
  await runTx(ws => putMaterial(ws, material, additions, queueForCloud));
}

// A slow fetch may finish after a manual edit, deletion, or a second extraction.
// Read and merge inside the same transaction, never write back the original snapshot.
export async function attachImportedPost(original: Material, article: NonNullable<Material['article']>, queueForCloud: boolean) {
  return runTx(ws => {
    const current = ws.materials.get(original.id);
    if (!current || current.deletedAt || current.article || current.url !== original.url
        || current.createdAt !== original.createdAt || !article.xPost) return false;
    putMaterial(ws, {
      ...current,
      title: current.title === original.url ? article.title : current.title,
      author: current.author || '@' + article.xPost.handle,
      article,
      updatedAt: new Date().toISOString(),
      ...(queueForCloud ? { synced: false } : {}),
    }, [], queueForCloud);
    return true;
  });
}

export async function saveTopicLocal(topic: Topic, queueForCloud = false) {
  await runTx((ws) => {
    const nextTopic = ws.topics.get(topic.id)?.restored ? { ...topic, restored: true } : topic;
    ws.topics.set(nextTopic.id, nextTopic);
    if (queueForCloud) {
      const existingOp = [...ws.outbox.values()].find(
        (op): op is Extract<SyncOperation, { entity: 'topic' }> =>
          op.entity === 'topic' && op.topic.id === nextTopic.id,
      );
      const opId = existingOp?.operationId || crypto.randomUUID();
      ws.outbox.set(opId, {
        operationId: opId,
        entity: 'topic',
        queuedAt: existingOp?.queuedAt || new Date().toISOString(),
        topic: nextTopic,
      });
    }
    ws.dirty = true;
  });
}

export async function saveTopicMaterialLocal(relation: TopicMaterial, queueForCloud = false) {
  await runTx((ws) => {
    const nextRel = ws.topicMaterials.get(relation.id)?.restored ? { ...relation, restored: true } : relation;
    ws.topicMaterials.set(nextRel.id, nextRel);
    if (queueForCloud) {
      const existingOp = [...ws.outbox.values()].find(
        (op): op is Extract<SyncOperation, { entity: 'topic_material' }> =>
          op.entity === 'topic_material' && op.topicMaterial.id === nextRel.id,
      );
      const opId = existingOp?.operationId || crypto.randomUUID();
      ws.outbox.set(opId, {
        operationId: opId,
        entity: 'topic_material',
        queuedAt: existingOp?.queuedAt || new Date().toISOString(),
        topicMaterial: nextRel,
      });
    }
    ws.dirty = true;
  });
}

function sameStructuredPayload(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export async function acknowledgeIdea(operation: Extract<SyncOperation, { entity: 'material' | 'topic' | 'topic_material' }>) {
  await runTx((ws) => {
    const queued = ws.outbox.get(operation.operationId);
    if (!sameStructuredPayload(queued, operation)) return;
    if (operation.entity === 'material') {
      const current = ws.materials.get(operation.material.id);
      if (current && sameStructuredPayload(current, operation.material)) {
        ws.materials.set(current.id, { ...current, synced: true, restored: false });
      }
    } else if (operation.entity === 'topic') {
      const current = ws.topics.get(operation.topic.id);
      if (current && sameStructuredPayload(current, operation.topic)) {
        ws.topics.set(current.id, { ...current, synced: true, restored: false });
      }
    } else {
      const current = ws.topicMaterials.get(operation.topicMaterial.id);
      if (current && sameStructuredPayload(current, operation.topicMaterial)) {
        ws.topicMaterials.set(current.id, { ...current, synced: true, restored: false });
      }
    }
    ws.outbox.delete(operation.operationId);
    ws.dirty = true;
  });
}

export async function mergeMaterialFromCloud(remote: Material) {
  await runTx((ws) => {
    const local = ws.materials.get(remote.id);
    const pending = [...ws.outbox.values()].some((op) => op.entity === 'material' && op.material.id === remote.id);
    if (!pending && (!local || (local.synced !== false && local.updatedAt <= remote.updatedAt))) {
      ws.materials.set(remote.id, { ...remote, synced: true });
      ws.dirty = true;
    }
  });
}

export async function mergeTopicFromCloud(remote: Topic) {
  await runTx((ws) => {
    const local = ws.topics.get(remote.id);
    const pending = [...ws.outbox.values()].some((op) => op.entity === 'topic' && op.topic.id === remote.id);
    if (!pending && (!local || (local.synced !== false && local.updatedAt <= remote.updatedAt))) {
      ws.topics.set(remote.id, { ...remote, synced: true });
      ws.dirty = true;
    }
  });
}

export async function mergeTopicMaterialFromCloud(remote: TopicMaterial) {
  await runTx((ws) => {
    const local = ws.topicMaterials.get(remote.id);
    const pending = [...ws.outbox.values()].some(
      (op) => op.entity === 'topic_material' && op.topicMaterial.id === remote.id,
    );
    if (!pending && (!local || (local.synced !== false && local.updatedAt <= remote.updatedAt))) {
      ws.topicMaterials.set(remote.id, { ...remote, synced: true });
      ws.dirty = true;
    }
  });
}

export async function queuePendingIdeasLocal() {
  await runTx((ws) => {
    const operations = [...ws.outbox.values()];
    const now = new Date().toISOString();
    for (const material of ws.materials.values()) {
      if (material.synced) continue;
      if (operations.some((op) => op.entity === 'material' && op.material.id === material.id)) continue;
      const opId = crypto.randomUUID();
      ws.outbox.set(opId, { operationId: opId, entity: 'material', queuedAt: now, material });
      ws.dirty = true;
    }
    for (const topic of ws.topics.values()) {
      if (topic.synced) continue;
      if (operations.some((op) => op.entity === 'topic' && op.topic.id === topic.id)) continue;
      const opId = crypto.randomUUID();
      ws.outbox.set(opId, { operationId: opId, entity: 'topic', queuedAt: now, topic });
      ws.dirty = true;
    }
    for (const relation of ws.topicMaterials.values()) {
      if (relation.synced) continue;
      if (operations.some((op) => op.entity === 'topic_material' && op.topicMaterial.id === relation.id)) continue;
      const opId = crypto.randomUUID();
      ws.outbox.set(opId, { operationId: opId, entity: 'topic_material', queuedAt: now, topicMaterial: relation });
      ws.dirty = true;
    }
  });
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
  await runTx((ws) => {
    const drafts = [...ws.drafts.values()];
    const publications = [...ws.publications.values()];
    const materials = [...ws.materials.values()];
    const assets = [...ws.assets.values()];
    const operations = [...ws.outbox.values()];
    const pending = unsyncedReferencedAssets({ drafts, publications, materials, assets, outbox: operations });
    if (!pending.length) return;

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
        if (
          referencingDraft
          && (referencingDraft.assetIds.includes(normalizedAsset.id)
            || publications.some((pub) => pub.draftId === referencingDraft.id && pub.assetIds.includes(normalizedAsset.id)))
        ) {
          normalizedAsset = { ...normalizedAsset, draftId: referencingDraft.id };
          ws.assets.set(normalizedAsset.id, normalizedAsset);
        } else if (referencingMaterial) {
          normalizedAsset = { ...normalizedAsset, materialId: referencingMaterial.id };
          ws.assets.set(normalizedAsset.id, normalizedAsset);
        }
      }
      const ownerDraft = normalizedAsset.draftId ? draftsById.get(normalizedAsset.draftId) : undefined;
      if (ownerDraft && ownerDraft.version === 0 && !queuedDraftIds.has(ownerDraft.id)) {
        const queuedDraft = { ...ownerDraft, queuedRevision: ownerDraft.localRevision };
        ws.drafts.set(queuedDraft.id, queuedDraft);
        const draftOpId = crypto.randomUUID();
        ws.outbox.set(draftOpId, {
          operationId: draftOpId,
          entity: 'draft',
          queuedAt: now,
          baseVersion: ownerDraft.version,
          draft: queuedDraft,
        });
        queuedDraftIds.add(ownerDraft.id);
      }
      const assetOpId = crypto.randomUUID();
      ws.outbox.set(assetOpId, {
        operationId: assetOpId,
        entity: 'asset',
        queuedAt: now,
        asset: normalizedAsset,
      });
    }
    ws.dirty = true;
  });
}

export async function reconcileDuplicateMaterialLocal(
  localId: string,
  canonicalRemote: Material,
  sent?: Extract<SyncOperation, { entity: 'material' }>,
) {
  await runTx((ws) => {
    if (sent && !sameStructuredPayload(ws.outbox.get(sent.operationId), sent)) {
      return;
    }
    const local = ws.materials.get(localId);
    if (local?.restored && !local.deletedAt) {
      const content = (m: Material) =>
        JSON.stringify([
          m.title,
          m.body,
          m.url,
          m.source,
          m.author,
          m.category,
          m.topicTag,
          m.assetIds,
          Boolean(m.deletedAt),
          Object.entries(m.benefit || {}).sort(),
          Object.entries(m.xResearch || {}).sort(),
        ]);
      if (content(local) !== content(canonicalRemote)) {
        const { restored: _restored, discoverId: _discoverId, ...note } = local;
        const copyId = crypto.randomUUID();
        ws.materials.set(copyId, {
          ...note,
          id: copyId,
          title: note.title + '（恢复副本）',
          body: [note.body, note.url].filter(Boolean).join('\n\n'),
          url: '',
          normalizedUrl: '',
          updatedAt: new Date().toISOString(),
          synced: false,
        });
      }
    }
    ws.materials.set(canonicalRemote.id, { ...canonicalRemote, synced: true });
    if (sent) ws.outbox.delete(sent.operationId);
    if (localId !== canonicalRemote.id) {
      ws.materials.delete(localId);
      for (const draft of [...ws.drafts.values()]) {
        if (!draft.materialIds?.includes(localId)) continue;
        const remapped = [...new Set(draft.materialIds.map((id) => (id === localId ? canonicalRemote.id : id)))];
        ws.drafts.set(draft.id, { ...draft, materialIds: remapped });
      }
      for (const asset of [...ws.assets.values()]) {
        if (asset.materialId !== localId) continue;
        ws.assets.set(asset.id, { ...asset, materialId: canonicalRemote.id });
      }
      for (const rel of [...ws.topicMaterials.values()]) {
        if (rel.materialId !== localId) continue;
        ws.topicMaterials.delete(rel.id);
        const targetId = `${rel.topicId}:${canonicalRemote.id}`;
        if (!ws.topicMaterials.has(targetId)) {
          ws.topicMaterials.set(targetId, { ...rel, id: targetId, materialId: canonicalRemote.id, synced: false });
        }
      }
      for (const op of [...ws.outbox.values()]) {
        if (op.entity === 'material' && op.material.id === localId) {
          ws.outbox.delete(op.operationId);
        } else if (op.entity === 'asset' && op.asset.materialId === localId) {
          ws.outbox.set(op.operationId, { ...op, asset: { ...op.asset, materialId: canonicalRemote.id } });
        } else if (op.entity === 'topic_material' && op.topicMaterial.materialId === localId) {
          const targetId = `${op.topicMaterial.topicId}:${canonicalRemote.id}`;
          ws.outbox.set(op.operationId, {
            ...op,
            topicMaterial: { ...op.topicMaterial, id: targetId, materialId: canonicalRemote.id },
          });
        } else if (op.entity === 'draft' && op.draft.materialIds?.includes(localId)) {
          const remapped = [...new Set(op.draft.materialIds.map((id) => (id === localId ? canonicalRemote.id : id)))];
          ws.outbox.set(op.operationId, { ...op, draft: { ...op.draft, materialIds: remapped } });
        }
      }
    }
    ws.dirty = true;
  });
}

export async function queueDraftLocal(draftId: string) {
  await runTx((ws) => {
    const draft = ws.drafts.get(draftId);
    if (!draft || draft.queuedRevision >= draft.localRevision) return;
    const queued = { ...draft, queuedRevision: draft.localRevision };
    const now = new Date().toISOString();
    ws.drafts.set(queued.id, queued);
    const draftOpId = crypto.randomUUID();
    ws.outbox.set(draftOpId, {
      operationId: draftOpId,
      entity: 'draft',
      queuedAt: now,
      baseVersion: draft.version,
      draft: queued,
    });
    const operations = [...ws.outbox.values()];
    for (const asset of [...ws.assets.values()].filter((item) => draft.assetIds.includes(item.id) && !item.synced)) {
      if (operations.some((item) => item.entity === 'asset' && item.asset.id === asset.id)) continue;
      const assetOpId = crypto.randomUUID();
      ws.outbox.set(assetOpId, {
        operationId: assetOpId,
        entity: 'asset',
        queuedAt: now,
        asset,
      });
    }
    ws.dirty = true;
  });
}

export async function discardDraftOperations(draftId: string) {
  await runTx((ws) => {
    for (const op of [...ws.outbox.values()]) {
      if (op.entity === 'draft' && op.draft.id === draftId) {
        ws.outbox.delete(op.operationId);
        ws.dirty = true;
      }
    }
  });
}

export async function updatePublicationLocal(publication: Publication, operation?: SyncOperation) {
  await runTx((ws) => {
    const existing = [...ws.publications.values()].find((item) => item.intentId === publication.intentId);
    const targetPostId = postIdFromUrl(publication.postUrl);
    const related = (item: Publication) =>
      item.draftId === publication.draftId
      || item.intentId === publication.intentId
      || Boolean(targetPostId && postIdFromUrl(item.postUrl) === targetPostId);

    if (!operation && publication.synced) {
      const records = [...ws.publications.values()];
      const pending = [...ws.outbox.values()].some((item) => item.entity === 'publication' && related(item.publication));
      if (pending || records.some((item) => related(item) && !item.synced)) return;
      for (const rec of records) {
        if (rec.id !== publication.id && related(rec)) ws.publications.delete(rec.id);
      }
    }
    if (existing && existing.id !== publication.id) ws.publications.delete(existing.id);
    ws.publications.set(publication.id, publication);

    if (operation && operation.entity === 'publication') {
      const pending = [...ws.outbox.values()].filter(
        (item): item is Extract<SyncOperation, { entity: 'publication' }> =>
          item.entity === 'publication' && related(item.publication),
      );
      const retained = pending[0];
      const opId = retained?.operationId || operation.operationId;
      ws.outbox.set(opId, {
        ...operation,
        operationId: opId,
        queuedAt: retained?.queuedAt || operation.queuedAt,
        publication,
      });
      for (const dup of pending.slice(1)) ws.outbox.delete(dup.operationId);
    }
    ws.dirty = true;
  });
}

export async function acknowledgePublication(
  operation: Extract<SyncOperation, { entity: 'publication' }>,
  remote: Publication,
) {
  await runTx((ws) => {
    const records = [...ws.publications.values()];
    const remotePostId = postIdFromUrl(remote.postUrl);
    const opPostId = postIdFromUrl(operation.publication.postUrl);
    const related = (item: Publication) => {
      const itemPostId = postIdFromUrl(item.postUrl);
      return (
        item.draftId === remote.draftId
        || item.intentId === operation.publication.intentId
        || item.intentId === remote.intentId
        || Boolean(itemPostId && (itemPostId === remotePostId || itemPostId === opPostId))
      );
    };
    const existing =
      records.find((item) => item.intentId === operation.publication.intentId)
      || records.find((item) => item.intentId === remote.intentId)
      || records.find((item) => item.draftId === remote.draftId)
      || (remotePostId ? records.find((item) => postIdFromUrl(item.postUrl) === remotePostId) : undefined)
      || (opPostId ? records.find((item) => postIdFromUrl(item.postUrl) === opPostId) : undefined);

    for (const op of [...ws.outbox.values()]) {
      if (op.entity === 'publication' && related(op.publication)) ws.outbox.delete(op.operationId);
    }
    for (const rec of records) {
      if (rec.id !== remote.id && related(rec)) ws.publications.delete(rec.id);
    }

    if (
      existing
      && existing.postUrl !== operation.publication.postUrl
      && existing.postUrl !== remote.postUrl
      && !samePostUrl(existing.postUrl, remote.postUrl)
    ) {
      const latest = { ...remote, postUrl: existing.postUrl, synced: false };
      ws.publications.set(latest.id, latest);
      const opId = crypto.randomUUID();
      ws.outbox.set(opId, {
        operationId: opId,
        entity: 'publication',
        queuedAt: new Date().toISOString(),
        publication: latest,
      });
    } else {
      ws.publications.set(remote.id, { ...remote, synced: true });
    }
    ws.dirty = true;
  });
}

export async function savePublicationLocal(publication: Publication, operation?: SyncOperation) {
  return runTx((ws) => {
    const records = [...ws.publications.values()];
    const postId = postIdFromUrl(publication.postUrl);
    const existing =
      records.find((item) => item.intentId === publication.intentId)
      || records.find((item) => item.draftId === publication.draftId)
      || (postId ? records.find((item) => postIdFromUrl(item.postUrl) === postId) : undefined);
    const saved = existing || publication;
    if (!existing) {
      ws.publications.set(publication.id, publication);
      ws.dirty = true;
    }
    if (operation?.entity === 'publication' && !saved.synced) {
      const savedPostId = postIdFromUrl(saved.postUrl);
      const duplicate = [...ws.outbox.values()].some(
        (item) =>
          item.entity === 'publication'
          && (item.publication.intentId === saved.intentId
            || item.publication.draftId === saved.draftId
            || Boolean(savedPostId && postIdFromUrl(item.publication.postUrl) === savedPostId)),
      );
      if (!duplicate) {
        ws.outbox.set(operation.operationId, { ...operation, publication: saved });
        ws.dirty = true;
      }
    }
    return saved;
  });
}

export async function getOutboxOperation(operationId: string) {
  return runTx((ws) => ws.outbox.get(operationId));
}

export async function removeOutbox(operationOrId: string | Extract<SyncOperation, { entity: 'draft' }>) {
  await runTx((ws) => {
    const operationId = typeof operationOrId === 'string' ? operationOrId : operationOrId.operationId;
    const operation = typeof operationOrId === 'string' ? ws.outbox.get(operationId) : operationOrId;
    if (!operation) return;
    if (operation.entity === 'draft') {
      const draft = ws.drafts.get(operation.draft.id);
      if (draft) {
        ws.drafts.set(draft.id, { ...draft, version: Math.max(draft.version, operation.draft.version) });
      }
      for (const item of [...ws.outbox.values()]) {
        if (
          item.entity === 'draft'
          && item.draft.id === operation.draft.id
          && item.baseVersion === operation.baseVersion
          && item.operationId !== operationId
        ) {
          ws.outbox.set(item.operationId, {
            ...item,
            baseVersion: operation.draft.version,
            draft: { ...item.draft, version: operation.draft.version },
          });
        }
      }
    }
    ws.outbox.delete(operationId);
    ws.dirty = true;
  });
}

export async function saveConflict(conflict: DraftConflict) {
  await runTx((ws) => {
    ws.conflicts.set(conflict.id, conflict);
    ws.outbox.delete(conflict.local.operationId);
    ws.dirty = true;
  });
}

export async function resolveConflictLocal(conflictId: string) {
  await runTx((ws) => {
    if (ws.conflicts.delete(conflictId)) ws.dirty = true;
  });
}

export async function replaceFromCloud(draft: Draft) {
  await runTx((ws) => {
    ws.drafts.set(draft.id, draft);
    for (const op of [...ws.outbox.values()]) {
      if (op.entity === 'draft' && op.draft.id === draft.id) ws.outbox.delete(op.operationId);
    }
    ws.dirty = true;
  });
}

export async function mergeDraftFromCloud(remote: Draft): Promise<boolean> {
  return runTx((ws) => {
    const local = ws.drafts.get(remote.id);
    if (local && local.version >= remote.version) return false;
    const pending = [...ws.outbox.values()].some((op) => op.entity === 'draft' && op.draft.id === remote.id);
    const conflict = [...ws.conflicts.values()].some((item) => item.draftId === remote.id);
    if (!pending && !conflict && (!local || local.queuedRevision >= local.localRevision)) {
      ws.drafts.set(remote.id, remote);
      ws.dirty = true;
      return true;
    }
    return false;
  });
}

export async function deleteAssetLocal(id: string) {
  await runTx((ws) => {
    if (ws.assets.delete(id)) {
      ws.assetFileNames.delete(id);
      ws.addedAssets.delete(id);
      ws.deletedAssetIds.add(id);
      ws.dirty = true;
    }
    for (const op of [...ws.outbox.values()]) {
      if (op.entity === 'asset' && op.asset.id === id) {
        ws.outbox.delete(op.operationId);
        ws.dirty = true;
      }
    }
  });
}

export async function changeEntries(edit: (entries: Entries) => Entries): Promise<Entries> {
  return runTx((ws) => {
    const raw = ws.meta.get(entryStore);
    const entries = edit(JSON.parse(raw || '{}') as Entries);
    ws.meta.set(entryStore, JSON.stringify(entries));
    ws.dirty = true;
    return entries;
  });
}

export async function setMeta(key: string, value: string) {
  await runTx((ws) => {
    ws.meta.set(key, value);
    ws.dirty = true;
  });
}

export async function getMetaValues(keys: string[]) {
  return withClientLock(async () => {
    const { meta } = await activeStore().readState();
    return keys.map(key => meta[key]);
  });
}

export async function getMeta(key: string) {
  return runTx((ws) => ws.meta.get(key));
}

export async function deleteMeta(key: string) {
  await runTx((ws) => {
    if (ws.meta.delete(key)) ws.dirty = true;
  });
}

export async function flushLocalWrites() {
  await withClientLock(async () => {
    await activeStore().flush?.();
  });
}

export async function clearWorkspace(expectedEntries?: Entries) {
  return runTx((ws) => {
    if (expectedEntries) {
      const raw = ws.meta.get(entryStore);
      if ((raw || '{}') !== JSON.stringify(expectedEntries)) {
        return false;
      }
    }
    ws.drafts.clear();
    ws.assets.clear();
    ws.assetFileNames.clear();
    ws.addedAssets.clear();
    ws.deletedAssetIds.clear();
    ws.publications.clear();
    ws.materials.clear();
    ws.topics.clear();
    ws.topicMaterials.clear();
    ws.outbox.clear();
    ws.conflicts.clear();
    ws.meta.clear();
    ws.cleared = true;
    ws.dirty = true;
    return true;
  });
}
