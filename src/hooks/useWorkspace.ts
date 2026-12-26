import { useCallback, useEffect, useRef, useState } from 'react';
import { cloudConfigured, currentSession, fetchRemoteWorkspace, onSessionChange, pushOperation, sendMagicLink, signOutCloud, VersionConflict } from '../lib/cloud';
import {
  acknowledgePublication,
  clearWorkspace,
  deleteMeta,
  discardDraftOperations,
  getMeta,
  getOutboxOperation,
  loadWorkspace,
  markAssetSynced,
  mergeDraftFromCloud,
  queueDraftLocal,
  queuePendingAssetsLocal,
  removeOutbox,
  replaceFromCloud,
  resolveConflictLocal,
  saveAssetsLocal,
  saveConflict,
  saveDraftLocal,
  savePublicationLocal,
  setMeta,
  unsyncedReferencedAssets,
  updatePublicationLocal,
} from '../lib/db';
import { draftTitle, newDraft, postIdFromUrl, validatePostUrl } from '../lib/drafts';
import type { Asset, Draft, DraftConflict, Publication, PublishHold, SaveState, SessionInfo, SyncOperation, WorkspaceData } from '../types';

const emptyWorkspace: WorkspaceData = { drafts: [], assets: [], publications: [], outbox: [], conflicts: [] };
const operationPriority = { draft: 0, asset: 1, publication: 2 } as const;

export function useWorkspace() {
  const [data, setData] = useState<WorkspaceData>(emptyWorkspace);
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [lastSynced, setLastSynced] = useState('');
  const [error, setError] = useState('');
  const dataRef = useRef(data);
  const sessionRef = useRef(session);
  const authEpochRef = useRef(0);
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const remoteVersionsRef = useRef(new Map<string, number>());
  const syncingRef = useRef(false);
  const syncRequestedRef = useRef(false);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const clearTimers = useCallback(() => {
    for (const timer of timers.current.values()) clearTimeout(timer);
    timers.current.clear();
  }, []);

  const runGuardedWrite = useCallback(<T,>(epoch: number, task: () => Promise<T>): Promise<T | undefined> => {
    if (authEpochRef.current !== epoch) return Promise.resolve(undefined);
    const next = writeQueueRef.current.then(async () => {
      if (authEpochRef.current !== epoch) return undefined;
      return task();
    });
    writeQueueRef.current = next.then(() => undefined, () => undefined);
    return next;
  }, []);

  const enqueueExclusiveWrite = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = writeQueueRef.current.then(task);
    writeQueueRef.current = next.then(() => undefined, () => undefined);
    return next;
  }, []);

  const commit = useCallback((next: WorkspaceData) => {
    dataRef.current = next;
    setData(next);
  }, []);

  const refresh = useCallback(async (expectedEpoch = authEpochRef.current) => {
    const next = await loadWorkspace();
    if (authEpochRef.current !== expectedEpoch) return dataRef.current;
    commit(next);
    return next;
  }, [commit]);

  useEffect(() => { sessionRef.current = session; }, [session]);

  const queueDraft = useCallback(async (draftId: string, expectedEpoch = authEpochRef.current) => {
    if (!sessionRef.current || authEpochRef.current !== expectedEpoch) return;
    await runGuardedWrite(expectedEpoch, () => queueDraftLocal(draftId));
    await refresh(expectedEpoch);
  }, [refresh, runGuardedWrite]);

  const scheduleQueue = useCallback((draftId: string) => {
    const oldTimer = timers.current.get(draftId);
    if (oldTimer) clearTimeout(oldTimer);
    const epoch = authEpochRef.current;
    timers.current.set(draftId, setTimeout(() => {
      timers.current.delete(draftId);
      if (authEpochRef.current !== epoch) return;
      void queueDraft(draftId, epoch).then(() => {
        if (authEpochRef.current === epoch) window.dispatchEvent(new Event('xbatch:sync'));
      }).catch((reason: unknown) => {
        if (authEpochRef.current === epoch) setError(reason instanceof Error ? reason.message : '无法进入同步队列');
      });
    }, 900));
  }, [queueDraft]);

  const sync = useCallback(async () => {
    const current = sessionRef.current;
    const epoch = authEpochRef.current;
    const isStale = () => authEpochRef.current !== epoch || sessionRef.current?.userId !== current?.userId;
    if (!current || !navigator.onLine) return;
    if (syncingRef.current) {
      syncRequestedRef.current = true;
      return;
    }
    syncingRef.current = true;
    syncRequestedRef.current = false;
    setSyncing(true);
    setError('');
    try {
      let snapshot = await refresh(epoch);
      if (isStale()) return;
      for (const draft of snapshot.drafts) {
        if (isStale()) return;
        if (draft.queuedRevision < draft.localRevision) await queueDraft(draft.id, epoch);
      }
      snapshot = await refresh(epoch);
      if (isStale()) return;
      const pendingPublications = snapshot.publications.filter((publication) => !publication.synced && !snapshot.outbox.some((operation) => operation.entity === 'publication' && operation.publication.intentId === publication.intentId));
      for (const publication of pendingPublications) {
        if (isStale()) return;
        const pending = { ...publication, synced: false };
        await runGuardedWrite(epoch, () => updatePublicationLocal(pending, {
          operationId: crypto.randomUUID(), entity: 'publication', queuedAt: new Date().toISOString(), publication: pending,
        }));
      }
      if (isStale()) return;
      await runGuardedWrite(epoch, () => queuePendingAssetsLocal());
      snapshot = await refresh(epoch);
      if (isStale()) return;
      const operations = [...snapshot.outbox].sort((a, b) => operationPriority[a.entity] - operationPriority[b.entity] || a.queuedAt.localeCompare(b.queuedAt));
      for (const scheduled of operations) {
        if (isStale()) return;
        const operation = await getOutboxOperation(scheduled.operationId);
        if (!operation) continue;
        if (operation.entity === 'draft' && (await loadWorkspace()).conflicts.some((conflict) => conflict.draftId === operation.draft.id)) continue;
        try {
          const result = await pushOperation(current, operation);
          if (isStale()) return;
          if (operation.entity === 'draft' && result && typeof result === 'object' && 'version' in result) {
            remoteVersionsRef.current.delete(operation.draft.id);
            await runGuardedWrite(epoch, () => removeOutbox({ ...operation, draft: { ...operation.draft, version: result.version } }));
          } else if (operation.entity === 'asset') {
            await runGuardedWrite(epoch, async () => {
              await markAssetSynced(operation.asset.id);
              await removeOutbox(operation.operationId);
            });
          } else if (operation.entity === 'publication' && result && typeof result === 'object' && 'intentId' in result) {
            await runGuardedWrite(epoch, () => acknowledgePublication(operation, result));
          }
        } catch (reason) {
          if (isStale()) return;
          if (reason instanceof VersionConflict && operation.entity === 'draft') {
            const latestDraft = (await loadWorkspace()).drafts.find((draft) => draft.id === operation.draft.id);
            const conflict: DraftConflict = {
              id: crypto.randomUUID(),
              draftId: operation.draft.id,
              local: { ...operation, draft: latestDraft || operation.draft },
              remote: reason.remote,
              detectedAt: new Date().toISOString(),
            };
            await runGuardedWrite(epoch, () => saveConflict(conflict));
            break;
          }
          throw reason;
        }
      }
      let latest = await refresh(epoch);
      if (isStale()) return;
      if (!latest.conflicts.length) {
        const knownSyncedAssetIds = new Set(latest.assets.filter((asset) => asset.synced).map((asset) => asset.id));
        const remote = await fetchRemoteWorkspace(current, knownSyncedAssetIds);
        if (isStale()) return;
        for (const draft of remote.drafts) {
          if (isStale()) return;
          const merged = await runGuardedWrite(epoch, () => mergeDraftFromCloud(draft));
          if (merged) remoteVersionsRef.current.set(draft.id, draft.version);
        }
        for (const publication of remote.publications) {
          if (isStale()) return;
          await runGuardedWrite(epoch, () => updatePublicationLocal(publication));
        }
        if (isStale()) return;
        const knownAssets = new Map(latest.assets.map((asset) => [asset.id, asset]));
        const incomingAssets = remote.assets.filter((asset) => !knownAssets.get(asset.id)?.synced);
        if (incomingAssets.length) {
          await runGuardedWrite(epoch, () => saveAssetsLocal(incomingAssets));
        }
        if (isStale()) return;
        latest = await refresh(epoch);
        if (isStale()) return;
        if (remote.assetErrors?.length) {
          const failed = remote.assetErrors[0];
          throw new Error(`配图下载失败（${failed.name || failed.id}）：${failed.message}`);
        }
        const timestamp = new Date().toISOString();
        await runGuardedWrite(epoch, () => setMeta('lastSynced', timestamp));
        if (!isStale()) setLastSynced(timestamp);
      }
    } catch (reason) {
      if (!isStale()) setError(reason instanceof Error ? reason.message : '同步失败，修改仍保存在本机');
      throw reason;
    } finally {
      if (authEpochRef.current === epoch) {
        syncingRef.current = false;
        setSyncing(false);
        await refresh(epoch);
        if (syncRequestedRef.current && !isStale() && navigator.onLine) {
          window.setTimeout(() => { void sync().catch(() => undefined); }, 0);
        }
      }
    }
  }, [queueDraft, refresh, runGuardedWrite]);

  useEffect(() => {
    let active = true;
    const activate = async (current: SessionInfo | null) => {
      if (!active) return;
      if (!current) {
        if (sessionRef.current) authEpochRef.current += 1;
        clearTimers();
        syncRequestedRef.current = false;
        syncingRef.current = false;
        setSyncing(false);
        sessionRef.current = null;
        setSession(null);
        return;
      }
      if (sessionRef.current?.userId !== current.userId) {
        authEpochRef.current += 1;
        clearTimers();
        syncRequestedRef.current = false;
        syncingRef.current = false;
        setSyncing(false);
        sessionRef.current = null;
        setSession(null);
        const storedOwner = await getMeta('workspaceOwner');
        if (storedOwner && storedOwner !== current.userId) {
          const replace = window.confirm('此浏览器保存的是另一个账号的工作区。继续将清除本机缓存，未同步修改也会移除。是否继续？');
          if (replace) {
            remoteVersionsRef.current.clear();
            await enqueueExclusiveWrite(() => clearWorkspace());
            commit(emptyWorkspace);
            setLastSynced('');
          } else {
            await signOutCloud();
            sessionRef.current = null;
            setSession(null);
            setError('已取消账号切换，本机内容未改动');
            return;
          }
        }
      }
      if (!active) return;
      const epoch = authEpochRef.current;
      sessionRef.current = current;
      setSession(current);
      await runGuardedWrite(epoch, () => setMeta('workspaceOwner', current.userId));
    };
    const unsubscribe = onSessionChange((next) => {
      window.setTimeout(() => {
        void activate(next).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '登录状态更新失败'));
      }, 0);
    });
    void (async () => {
      try {
        const [workspace, storedSync] = await Promise.all([loadWorkspace(), getMeta('lastSynced')]);
        if (!active) return;
        commit(workspace);
        setLastSynced(storedSync || '');
        await activate(await currentSession());
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : '无法打开本地工作区');
      } finally {
        if (active) setReady(true);
      }
    })();
    return () => { active = false; unsubscribe(); };
  }, [clearTimers, commit, enqueueExclusiveWrite, runGuardedWrite]);

  useEffect(() => {
    if (!ready || !session || !online) return;
    void sync().catch(() => undefined);
  }, [ready, session, online, sync]);

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    const handleSync = () => { if (ready) void sync().catch(() => undefined); };
    const handleVisibility = () => { if (document.visibilityState === 'visible') handleSync(); };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleSync);
    window.addEventListener('xbatch:sync', handleSync);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleSync);
      window.removeEventListener('xbatch:sync', handleSync);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [ready, sync]);

  const saveDraft = useCallback(async (input: Draft, additions: Asset[] = []) => {
    const previous = dataRef.current.drafts.find((item) => item.id === input.id);
    const remoteVersion = remoteVersionsRef.current.get(input.id) ?? 0;
    const baseVersion = previous && input.version < previous.version && previous.version <= remoteVersion
      ? input.version
      : (previous?.version ?? input.version);
    const next: Draft = {
      ...input,
      version: baseVersion,
      queuedRevision: previous?.queuedRevision ?? input.queuedRevision,
      createdAt: previous?.createdAt || input.createdAt,
      localRevision: (previous?.localRevision || 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    const snapshot = dataRef.current;
    commit({
      ...snapshot,
      drafts: [next, ...snapshot.drafts.filter((item) => item.id !== next.id)],
      assets: [...additions, ...snapshot.assets.filter((asset) => !additions.some((addition) => addition.id === asset.id))],
    });
    try {
      await saveDraftLocal(next, additions);
      await refresh();
      scheduleQueue(next.id);
      return next;
    } catch (reason) {
      setError('本机保存失败，请立即复制正文备份。存储空间或浏览器权限可能不足。');
      throw reason;
    }
  }, [refresh, scheduleQueue]);

  const createDraft = useCallback(async () => {
    const draft = newDraft();
    await saveDraftLocal(draft, []);
    await refresh();
    scheduleQueue(draft.id);
    return draft;
  }, [refresh, scheduleQueue]);

  const copyDraft = useCallback(async (source: Draft) => {
    const draft = { ...newDraft(), title: `${source.title || '未命名稿件'}（副本）`, body: source.body, topic: source.topic, kind: source.kind, assetIds: source.assetIds };
    await saveDraftLocal(draft, []);
    await refresh();
    scheduleQueue(draft.id);
    return draft;
  }, [refresh, scheduleQueue]);

  const confirmPublication = useCallback(async (draft: Draft, body: string, postUrl: string, publishedAt: string, intentId: string) => {
    const trimmedUrl = postUrl.trim();
    const postId = postIdFromUrl(trimmedUrl);
    const existing = dataRef.current.publications.find((item) =>
      item.intentId === intentId
      || item.draftId === draft.id
      || (postId ? postIdFromUrl(item.postUrl) === postId : Boolean(trimmedUrl && item.postUrl === trimmedUrl)),
    );
    if (existing) {
      await deleteMeta(`publishHold:${intentId}`);
      return existing;
    }
    const now = new Date().toISOString();
    const publication: Publication = {
      id: crypto.randomUUID(),
      intentId,
      draftId: draft.id,
      draftVersion: draft.version,
      title: draftTitle(draft),
      body,
      topic: draft.topic,
      kind: draft.kind,
      assetIds: draft.assetIds,
      channel: 'x',
      publishedAt: new Date(publishedAt).toISOString(),
      postUrl: trimmedUrl,
      createdAt: now,
      ...(sessionRef.current ? { synced: false } : {}),
    };
    const operation: SyncOperation | undefined = sessionRef.current ? {
      operationId: crypto.randomUUID(), entity: 'publication', queuedAt: now, publication,
    } : undefined;
    const saved = await savePublicationLocal(publication, operation);
    await deleteMeta(`publishHold:${intentId}`);
    await refresh();
    window.dispatchEvent(new Event('xbatch:sync'));
    return saved;
  }, [refresh]);

  const getPublishIntent = useCallback(async (draftId: string) => {
    const key = `publishIntent:${draftId}`;
    const existing = await getMeta(key);
    if (existing) return existing;
    const intent = crypto.randomUUID();
    await setMeta(key, intent);
    return intent;
  }, []);

  const savePublishHold = useCallback(async (hold: PublishHold) => {
    await setMeta(`publishHold:${hold.intentId}`, JSON.stringify(hold));
  }, []);

  const getPublishHold = useCallback(async (intentId: string): Promise<PublishHold | null> => {
    const raw = await getMeta(`publishHold:${intentId}`);
    if (!raw) return null;
    try { return JSON.parse(raw) as PublishHold; } catch { return null; }
  }, []);

  const updatePostUrl = useCallback(async (publication: Publication, postUrl: string) => {
    const trimmedUrl = postUrl.trim();
    if (!validatePostUrl(trimmedUrl)) throw new Error('请输入有效的 X 原帖链接，需包含 /status/ 数字编号。');
    const postId = postIdFromUrl(trimmedUrl);
    if (postId) {
      const latest = await loadWorkspace();
      const duplicate = [...dataRef.current.publications, ...latest.publications].find(
        (item) => item.id !== publication.id && postIdFromUrl(item.postUrl) === postId,
      );
      if (duplicate) throw new Error('该原帖链接已关联到另一条发布记录，不会重复统计。');
    }
    const next = { ...publication, postUrl: trimmedUrl, ...(sessionRef.current ? { synced: false } : {}) };
    const operation: SyncOperation | undefined = sessionRef.current ? {
      operationId: crypto.randomUUID(), entity: 'publication', queuedAt: new Date().toISOString(), publication: next,
    } : undefined;
    await updatePublicationLocal(next, operation);
    await refresh();
    window.dispatchEvent(new Event('xbatch:sync'));
  }, [refresh]);

  const resolveConflict = useCallback(async (conflict: DraftConflict, choice: 'both' | 'local' | 'remote') => {
    remoteVersionsRef.current.delete(conflict.draftId);
    await discardDraftOperations(conflict.draftId);
    if (choice === 'remote' || choice === 'both') await replaceFromCloud(conflict.remote);
    if (choice === 'both') {
      const now = new Date().toISOString();
      const copy: Draft = {
        ...conflict.local.draft,
        id: crypto.randomUUID(),
        title: `${conflict.local.draft.title || '未命名稿件'}（本机冲突版）`,
        version: 0,
        localRevision: 1,
        queuedRevision: 0,
        createdAt: now,
        updatedAt: now,
      };
      await saveDraftLocal(copy, []);
      await queueDraft(copy.id);
    } else if (choice === 'local') {
      const next = {
        ...conflict.local.draft,
        version: conflict.remote.version,
        localRevision: conflict.local.draft.localRevision + 1,
        updatedAt: new Date().toISOString(),
      };
      await saveDraftLocal(next, []);
      await queueDraft(next.id);
    }
    await resolveConflictLocal(conflict.id);
    await refresh();
    window.dispatchEvent(new Event('xbatch:sync'));
  }, [queueDraft, refresh]);

  const connect = useCallback(async (email: string) => {
    await sendMagicLink(email);
  }, []);

  const countPendingChanges = useCallback((snapshot: WorkspaceData) => {
    const unqueuedPublications = snapshot.publications.filter(
      (publication) => !publication.synced && !snapshot.outbox.some((operation) => operation.entity === 'publication' && operation.publication.intentId === publication.intentId),
    ).length;
    const unqueuedAssets = unsyncedReferencedAssets(snapshot).length;
    return snapshot.outbox.length
      + snapshot.conflicts.length
      + snapshot.drafts.filter((draft) => draft.queuedRevision < draft.localRevision).length
      + unqueuedPublications
      + unqueuedAssets;
  }, []);

  const logout = useCallback(async () => {
    const pendingCount = countPendingChanges(dataRef.current);
    if (pendingCount && !window.confirm(`还有 ${pendingCount} 项修改未同步。退出会清除这些本机修改，确定继续吗？`)) return;
    authEpochRef.current += 1;
    clearTimers();
    syncRequestedRef.current = false;
    syncingRef.current = false;
    setSyncing(false);
    sessionRef.current = null;
    setSession(null);
    remoteVersionsRef.current.clear();
    await signOutCloud();
    await enqueueExclusiveWrite(() => clearWorkspace());
    commit(emptyWorkspace);
    setLastSynced('');
    setError('');
  }, [clearTimers, commit, countPendingChanges, enqueueExclusiveWrite]);

  const pendingCount = countPendingChanges(data);
  const saveState: SaveState = !ready ? 'loading' : syncing ? 'syncing' : error ? 'error' : session && pendingCount > 0 ? 'pending' : session ? 'synced' : 'local';

  return {
    ...data,
    ready,
    session,
    online,
    syncing,
    pendingCount,
    saveState,
    lastSynced,
    error,
    cloudConfigured,
    setError,
    saveDraft,
    createDraft,
    copyDraft,
    confirmPublication,
    getPublishIntent,
    savePublishHold,
    getPublishHold,
    updatePostUrl,
    resolveConflict,
    connect,
    logout,
    sync,
    refresh,
  };
}
