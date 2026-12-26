import { createClient } from '@supabase/supabase-js';
import type { Asset, Draft, DraftOperation, Publication, PublicationOperation, SessionInfo, SyncOperation } from '../types';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const cloudConfigured = Boolean(url && key);
export const supabase = cloudConfigured ? createClient(url!, key!, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
}) : null;

export class VersionConflict extends Error {
  constructor(public remote: Draft) {
    super('云端已有更新版本');
    this.name = 'VersionConflict';
  }
}

interface DraftRow {
  id: string;
  title: string;
  body: string;
  topic: string;
  kind: 'short' | 'long';
  status: 'draft' | 'ready';
  asset_ids: string[];
  version: number;
  updated_at: string;
  created_at: string;
}

interface PublicationRow {
  id: string;
  intent_id: string;
  draft_id: string;
  draft_version: number;
  title: string;
  body: string;
  topic: string;
  kind: 'short' | 'long';
  asset_ids: string[];
  published_at: string;
  post_url: string;
  created_at: string;
}

interface AssetRow {
  id: string;
  draft_id: string;
  storage_path: string;
  mime_type: string;
  name: string;
  created_at: string;
}

function fromDraftRow(row: DraftRow): Draft {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    topic: row.topic,
    kind: row.kind,
    status: row.status,
    assetIds: row.asset_ids || [],
    version: Number(row.version),
    localRevision: 1,
    queuedRevision: 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function fromPublicationRow(row: PublicationRow): Publication {
  return {
    id: row.id,
    intentId: row.intent_id,
    draftId: row.draft_id,
    draftVersion: Number(row.draft_version),
    title: row.title,
    body: row.body,
    topic: row.topic,
    kind: row.kind,
    assetIds: row.asset_ids,
    channel: 'x',
    publishedAt: row.published_at,
    postUrl: row.post_url || '',
    createdAt: row.created_at,
    synced: true,
  };
}

export async function currentSession(): Promise<SessionInfo | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session?.user ? { userId: data.session.user.id, email: data.session.user.email || '' } : null;
}

export function onSessionChange(callback: (session: SessionInfo | null) => void) {
  if (!supabase) return () => undefined;
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    callback(session?.user ? { userId: session.user.id, email: session.user.email || '' } : null);
  });
  return () => data.subscription.unsubscribe();
}

export async function sendMagicLink(email: string) {
  if (!supabase) throw new Error('尚未配置 Supabase');
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${window.location.origin}${window.location.pathname}` },
  });
  if (error) throw error;
}

export async function signOutCloud() {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

async function pushDraft(session: SessionInfo, operation: DraftOperation) {
  const { draft } = operation;
  const { data, error } = await supabase!.rpc('save_draft', {
    p_operation_id: operation.operationId,
    p_draft_id: draft.id,
    p_base_version: operation.baseVersion,
    p_title: draft.title,
    p_body: draft.body,
    p_topic: draft.topic,
    p_kind: draft.kind,
    p_status: draft.status,
    p_asset_ids: draft.assetIds,
    p_updated_at: draft.updatedAt,
  });
  if (error) {
    if (error.message.includes('VERSION_CONFLICT')) {
      const remote = await fetchDraft(session, draft.id);
      if (remote) throw new VersionConflict(remote);
    }
    throw error;
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new Error('云端没有返回保存结果');
  return fromDraftRow(row as DraftRow);
}

async function pushAsset(session: SessionInfo, asset: Asset) {
  const path = `${session.userId}/${asset.id}`;
  const { error: uploadError } = await supabase!.storage.from('x-batch-assets').upload(path, asset.blob, {
    contentType: asset.mimeType,
    upsert: true,
  });
  if (uploadError) throw uploadError;
  const { error } = await supabase!.from('assets').upsert({
    id: asset.id,
    owner_id: session.userId,
    draft_id: asset.draftId,
    storage_path: path,
    mime_type: asset.mimeType,
    name: asset.name,
    created_at: asset.createdAt,
  }, { onConflict: 'id' });
  if (error) throw error;
}

async function pushPublication(operation: PublicationOperation) {
  const { publication } = operation;
  const { data, error } = await supabase!.rpc('record_publication', {
    p_id: publication.id,
    p_intent_id: publication.intentId,
    p_draft_id: publication.draftId,
    p_draft_version: publication.draftVersion,
    p_title: publication.title,
    p_body: publication.body,
    p_topic: publication.topic,
    p_kind: publication.kind,
    p_asset_ids: publication.assetIds,
    p_published_at: publication.publishedAt,
    p_post_url: publication.postUrl,
    p_created_at: publication.createdAt,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new Error('云端没有返回发布记录');
  return fromPublicationRow(row as PublicationRow);
}

export async function pushOperation(session: SessionInfo, operation: SyncOperation) {
  if (operation.entity === 'draft') return pushDraft(session, operation);
  if (operation.entity === 'asset') return pushAsset(session, operation.asset);
  return pushPublication(operation);
}

export async function fetchDraft(session: SessionInfo, id: string) {
  const { data, error } = await supabase!.from('drafts').select('*').eq('owner_id', session.userId).eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? fromDraftRow(data as DraftRow) : null;
}

export interface RemoteAssetFailure {
  id: string;
  name: string;
  message: string;
}

export async function fetchRemoteWorkspace(session: SessionInfo, knownAssetIds: ReadonlySet<string> = new Set()) {
  const [draftResult, publicationResult, assetResult] = await Promise.all([
    supabase!.from('drafts').select('*').eq('owner_id', session.userId),
    supabase!.from('publications').select('*').eq('owner_id', session.userId),
    supabase!.from('assets').select('*').eq('owner_id', session.userId),
  ]);
  if (draftResult.error) throw draftResult.error;
  if (publicationResult.error) throw publicationResult.error;
  if (assetResult.error) throw assetResult.error;
  const drafts = (draftResult.data as DraftRow[]).map(fromDraftRow);
  const publications = (publicationResult.data as PublicationRow[]).map(fromPublicationRow);
  const missingRows = (assetResult.data as AssetRow[]).filter((row) => !knownAssetIds.has(row.id));
  const assets: Asset[] = [];
  const assetErrors: RemoteAssetFailure[] = [];
  await Promise.all(missingRows.map(async (row) => {
    try {
      const { data, error } = await supabase!.storage.from('x-batch-assets').download(row.storage_path);
      if (error || !data) {
        assetErrors.push({ id: row.id, name: row.name, message: error?.message || '配图下载失败' });
        return;
      }
      assets.push({ id: row.id, draftId: row.draft_id, blob: data, mimeType: row.mime_type, name: row.name, createdAt: row.created_at, synced: true });
    } catch (reason) {
      assetErrors.push({ id: row.id, name: row.name, message: reason instanceof Error ? reason.message : '配图下载失败' });
    }
  }));
  return { drafts, publications, assets, assetErrors };
}

export async function updatePublicationUrl(session: SessionInfo, id: string, postUrl: string) {
  const { error } = await supabase!.from('publications').update({ post_url: postUrl }).eq('owner_id', session.userId).eq('id', id);
  if (error) throw error;
}