import { useCallback, useEffect, useRef, useState } from 'react';
import { cloudConfigured, currentSession, fetchRemoteWorkspace, onSessionChange, pushOperation, sendMagicLink, signOutCloud, VersionConflict } from '../lib/cloud';
import {
  acknowledgePublication,
  clearWorkspace,
  discardDraftOperations,
  getMeta,
  loadWorkspace,
  markAssetSynced,
  mergeDraftFromCloud,
  queueDraftLocal,
  removeOutbox,
  replaceFromCloud,
  resolveConflictLocal,
  saveAssetsLocal,
  saveConflict,
  saveDraftLocal,
  savePublicationLocal,
  setMeta,
  updatePublicationLocal,
} from '../lib/db';
import { newDraft } from '../lib/drafts';
import type { Asset, Draft, DraftConflict, Publication, SaveState, SessionInfo, SyncOperation, WorkspaceData } from '../types';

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
  const syncingRef = useRef(false);
  const syncRequestedRef = useRef(false);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const commit = useCallback((next: WorkspaceData) => {
    dataRef.current = next;
    setData(next);
  }, []);

  const refresh = useCallback(async () => {
    const next = await loadWorkspace();
    commit(next);
    return next;
  }, [commit]);

  useEffect(() => { sessionRef.current = session; }, [session]);

  const queueDraft = useCallback(async (draftId: string) => {
    if (!sessionRef.current) return;
    await queueDraftLocal(draftId);
    await refresh();
  }, [refresh]);

  const scheduleQueue = useCallback((draftId: string) => {
    const oldTimer = timers.current.get(draftId);
    if (oldTimer) clearTimeout(oldTimer);
    timers.current.set(draftId, setTimeout(() => {
      timers.current.delete(draftId);
      void queueDraft(draftId).then(() => {
        window.dispatchEvent(new Event('xbatch:sync'));
      }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '无法进入同步队列'));
    }, 900));
  }, [queueDraft]);

  const sync = useCallback(async () => {
    const current = sessionRef.current;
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
      let snapshot = await refresh();
      for (const draft of snapshot.drafts) {
        if (draft.queuedRevision < draft.localRevision) await queueDraft(draft.id);
      }
      snapshot = await refresh();
      const pendingPublications = snapshot.publications.filter((publication) => !publication.synced && !snapshot.outbox.some((operation) => operation.entity === 'publication' && operation.publication.intentId === publication.intentId));
      for (const publication of pendingPublications) {
        const pending = { ...publication, synced: false };
        await updatePublicationLocal(pending, {
          operationId: crypto.randomUUID(), entity: 'publication', queuedAt: new Date().toISOString(), publication: pending,
        });
      }
      snapshot = await refresh();
      const operations = [...snapshot.outbox].sort((a, b) => operationPriority[a.entity] - operationPriority[b.entity] || a.queuedAt.localeCompare(b.queuedAt));
      for (const operation of operations) {
        if (operation.entity === 'draft' && (await loadWorkspace()).conflicts.some((conflict) => conflict.draftId === operation.draft.id)) continue;
        try {
          const result = await pushOperation(current, operation);
          if (sessionRef.current?.userId !== current.userId) return;
          if (operation.entity === 'draft' && result && typeof result === 'object' && 'version' in result) {
            await removeOutbox({ ...operation, draft: { ...operation.draft, version: result.version } });
          } else if (operation.entity === 'asset') {
            await markAssetSynced(operation.asset.id);
            await removeOutbox(operation.operationId);
          } else if (operation.entity === 'publication' && result && typeof result === 'object' && 'intentId' in result) {
            await acknowledgePublication(operation, result);
          }
        } catch (reason) {
          if (sessionRef.current?.userId !== current.userId) return;
          if (reason instanceof VersionConflict && operation.entity === 'draft') {
            const latestDraft = (await loadWorkspace()).drafts.find((draft) => draft.id === operation.draft.id);
            const conflict: DraftConflict = {
              id: crypto.randomUUID(),
              draftId: operation.draft.id,
              local: { ...operation, draft: latestDraft || operation.draft },
              remote: reason.remote,
              detectedAt: new Date().toISOString(),
            };
            await saveConflict(conflict);
            break;
          }
          throw reason;
        }
      }
      let latest = await refresh();
      if (!latest.conflicts.length) {
        const remote = await fetchRemoteWorkspace(current);
        if (sessionRef.current?.userId !== current.userId) return;
        for (const draft of remote.drafts) await mergeDraftFromCloud(draft);
        for (const publication of remote.publications) await updatePublicationLocal(publication);
        const knownAssets = new Map(latest.assets.map((asset) => [asset.id, asset]));
        await saveAssetsLocal(remote.assets.filter((asset) => !knownAssets.get(asset.id)?.synced));
        latest = await refresh();
        const timestamp = new Date().toISOString();
        setLastSynced(timestamp);
        await setMeta('lastSynced', timestamp);
      }
    } catch (reason) {
      if (sessionRef.current?.userId === current.userId) setError(reason instanceof Error ? reason.message : '同步失败，修改仍保存在本机');
      throw reason;
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      await refresh();
      if (syncRequestedRef.current && sessionRef.current?.userId === current.userId && navigator.onLine) {
        window.setTimeout(() => { void sync().catch(() => undefined); }, 0);
      }
    }
  }, [queueDraft, refresh]);

  useEffect(() => {
    let active = true;
    const activate = async (current: SessionInfo | null) => {
      if (!active) return;
      if (!current) {
        sessionRef.current = null;
        setSession(null);
        return;
      }
      if (sessionRef.current?.userId !== current.userId) {
        sessionRef.current = null;
        setSession(null);
        const storedOwner = await getMeta('workspaceOwner');
        if (storedOwner && storedOwner !== current.userId) {
          const replace = window.confirm('此浏览器保存的是另一个账号的工作区。继续将清除本机缓存，未同步修改也会移除。是否继续？');
          if (replace) {
            await clearWorkspace();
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
      sessionRef.current = current;
      setSession(current);
      await setMeta('workspaceOwner', current.userId);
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
  }, [commit]);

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
    const next: Draft = {
      ...input,
      version: previous?.version ?? input.version,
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
    const existing = dataRef.current.publications.find((item) => item.intentId === intentId || item.draftId === draft.id || (postUrl && item.postUrl === postUrl));
    if (existing) return existing;
    const now = new Date().toISOString();
    const publication: Publication = {
      id: crypto.randomUUID(),
      intentId,
      draftId: draft.id,
      draftVersion: draft.version,
      title: draft.title,
      body,
      topic: draft.topic,
      kind: draft.kind,
      assetIds: draft.assetIds,
      channel: 'x',
      publishedAt: new Date(publishedAt).toISOString(),
      postUrl,
      createdAt: now,
      ...(sessionRef.current ? { synced: false } : {}),
    };
    const operation: SyncOperation | undefined = sessionRef.current ? {
      operationId: crypto.randomUUID(), entity: 'publication', queuedAt: now, publication,
    } : undefined;
    const saved = await savePublicationLocal(publication, operation);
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

  const updatePostUrl = useCallback(async (publication: Publication, postUrl: string) => {
    const next = { ...publication, postUrl, ...(sessionRef.current ? { synced: false } : {}) };
    const operation: SyncOperation | undefined = sessionRef.current ? {
      operationId: crypto.randomUUID(), entity: 'publication', queuedAt: new Date().toISOString(), publication: next,
    } : undefined;
    await updatePublicationLocal(next, operation);
    await refresh();
    window.dispatchEvent(new Event('xbatch:sync'));
  }, [refresh]);

  const resolveConflict = useCallback(async (conflict: DraftConflict, choice: 'both' | 'local' | 'remote') => {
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

  const logout = useCallback(async () => {
    const pendingCount = dataRef.current.outbox.length + dataRef.current.conflicts.length + dataRef.current.drafts.filter((draft) => draft.queuedRevision < draft.localRevision).length + dataRef.current.publications.filter((publication) => !publication.synced).length;
    if (pendingCount && !window.confirm(`还有 ${pendingCount} 项修改未同步。退出会清除这些本机修改，确定继续吗？`)) return;
    sessionRef.current = null;
    setSession(null);
    await signOutCloud();
    await clearWorkspace();
    commit(emptyWorkspace);
    setLastSynced('');
  }, [commit]);

  const saveState: SaveState = !ready ? 'loading' : syncing ? 'syncing' : session && (data.outbox.length || data.conflicts.length || data.drafts.some((draft) => draft.queuedRevision < draft.localRevision) || data.publications.some((publication) => !publication.synced)) ? 'pending' : session ? 'synced' : 'local';

  return {
    ...data,
    ready,
    session,
    online,
    syncing,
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
    updatePostUrl,
    resolveConflict,
    connect,
    logout,
    sync,
    refresh,
  };
}
