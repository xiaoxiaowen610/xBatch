import { createClient } from '@supabase/supabase-js';
import type { Entry, EntryRow } from './routine';
import type {
  Asset,
  BenefitDetails,
  Draft,
  DraftOperation,
  Material,
  MaterialCategory,
  MaterialOperation,
  Publication,
  PublicationOperation,
  SessionInfo,
  SyncOperation,
  Topic,
  TopicMaterial,
  TopicMaterialOperation,
  TopicOperation,
  TopicSection,
  XResearchNote,
} from '../types';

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
  material_ids?: string[];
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
  draft_id: string | null;
  material_id?: string | null;
  storage_path: string;
  mime_type: string;
  name: string;
  created_at: string;
}

interface MaterialRow {
  id: string;
  discover_id: string;
  title: string;
  body: string;
  url: string;
  normalized_url: string;
  source: string;
  author: string;
  category: MaterialCategory;
  topic_tag: string;
  asset_ids: string[];
  benefit: BenefitDetails | null;
  x_research: XResearchNote | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface TopicRow {
  id: string;
  title: string;
  summary: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface TopicMaterialRow {
  id: string;
  topic_id: string;
  material_id: string;
  section: TopicSection;
  note: string;
  position: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function fromMaterialRow(row: MaterialRow): Material {
  return {
    id: row.id,
    ...(row.discover_id ? { discoverId: row.discover_id } : {}),
    title: row.title,
    body: row.body,
    url: row.url,
    normalizedUrl: row.normalized_url,
    source: row.source,
    author: row.author,
    category: row.category,
    topicTag: row.topic_tag,
    assetIds: row.asset_ids || [],
    ...(row.benefit ? { benefit: row.benefit } : {}),
    ...(row.x_research ? { xResearch: row.x_research } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.deleted_at ? { deletedAt: row.deleted_at } : {}),
    synced: true,
  };
}

function fromTopicRow(row: TopicRow): Topic {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.deleted_at ? { deletedAt: row.deleted_at } : {}),
    synced: true,
  };
}

function fromTopicMaterialRow(row: TopicMaterialRow): TopicMaterial {
  return {
    id: row.id,
    topicId: row.topic_id,
    materialId: row.material_id,
    section: row.section,
    note: row.note,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.deleted_at ? { deletedAt: row.deleted_at } : {}),
    synced: true,
  };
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
    ...(row.material_ids?.length ? { materialIds: row.material_ids } : {}),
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
  const { data, error } = await supabase!.rpc(draft.materialIds?.length ? 'save_sourced_draft' : 'save_draft', {
    ...(draft.materialIds?.length ? { p_material_ids: draft.materialIds } : {}),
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
  const payload: Record<string, unknown> = {
    id: asset.id,
    owner_id: session.userId,
    draft_id: asset.draftId || null,
    storage_path: path,
    mime_type: asset.mimeType,
    name: asset.name,
    created_at: asset.createdAt,
  };
  if (asset.materialId) payload.material_id = asset.materialId;
  const { error } = await supabase!.from('assets').upsert(payload, { onConflict: 'id' });
  if (error) throw error;
}

async function pushMaterial(session: SessionInfo, operation: MaterialOperation) {
  const { material } = operation;
  const write = supabase!.from('materials').upsert({
    id: material.id,
    owner_id: session.userId,
    discover_id: material.discoverId || '',
    title: material.title,
    body: material.body,
    url: material.url,
    normalized_url: material.normalizedUrl,
    source: material.source,
    author: material.author,
    category: material.category,
    topic_tag: material.topicTag,
    asset_ids: material.assetIds,
    benefit: material.benefit || null,
    x_research: material.xResearch || null,
    created_at: material.createdAt,
    updated_at: material.updatedAt,
    deleted_at: material.deletedAt || null,
  }, { onConflict: 'id', ignoreDuplicates: material.restored === true });
  // Restores may precede the first sign-in. Never upsert over an existing cloud note.
  const { data: inserted, error } = await (material.restored ? write.select('id') : write);
  if (material.restored && !error && !inserted?.length) {
    const { data, error: readError } = await supabase!.from('materials').select('*')
      .eq('owner_id', session.userId).eq('id', material.id).maybeSingle();
    if (readError || !data) throw new Error('恢复素材与云端记录冲突，已保留本机版本，请重试');
    return { deduplicatedMaterial: fromMaterialRow(data as MaterialRow) };
  }
  if (error) {
    const isUrlDuplicate = material.normalizedUrl
      && !material.deletedAt
      && (error.code === '23505' || Boolean(error.message?.includes('materials_owner_normalized_url_idx')));
    if (isUrlDuplicate) {
      const { data, error: lookupError } = await supabase!
        .from('materials')
        .select('*')
        .eq('owner_id', session.userId)
        .eq('normalized_url', material.normalizedUrl)
        .is('deleted_at', null)
        .maybeSingle();
      if (!lookupError && data) {
        return { deduplicatedMaterial: fromMaterialRow(data as MaterialRow) };
      }
    }
    throw error;
  }
}

async function pushTopic(session: SessionInfo, operation: TopicOperation) {
  const { topic } = operation;
  const { error } = await supabase!.from('topics').upsert({
    id: topic.id,
    owner_id: session.userId,
    title: topic.title,
    summary: topic.summary,
    created_at: topic.createdAt,
    updated_at: topic.updatedAt,
    deleted_at: topic.deletedAt || null,
  }, { onConflict: 'id', ignoreDuplicates: topic.restored === true });
  if (error) throw error;
}

async function pushTopicMaterial(session: SessionInfo, operation: TopicMaterialOperation) {
  const { topicMaterial } = operation;
  const { error } = await supabase!.from('topic_materials').upsert({
    id: topicMaterial.id,
    owner_id: session.userId,
    topic_id: topicMaterial.topicId,
    material_id: topicMaterial.materialId,
    section: topicMaterial.section,
    note: topicMaterial.note,
    position: topicMaterial.position,
    created_at: topicMaterial.createdAt,
    updated_at: topicMaterial.updatedAt,
    deleted_at: topicMaterial.deletedAt || null,
  }, { onConflict: 'id', ignoreDuplicates: topicMaterial.restored === true });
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
  if (operation.entity === 'material') return pushMaterial(session, operation);
  if (operation.entity === 'topic') return pushTopic(session, operation);
  if (operation.entity === 'topic_material') return pushTopicMaterial(session, operation);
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

function isMissingTable(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return error.code === '42P01' || error.code === 'PGRST205' || Boolean(error.message?.includes('does not exist'));
}

export async function pushEntry(entry: Entry): Promise<EntryRow> {
  const { data, error } = await supabase!.rpc('save_creator_entry', {
    p_key: entry.entry_key, p_base: entry.base, p_change: entry.change_id, p_value: entry.value,
  });
  if (error) throw new Error('排期或复盘上传失败，已保存到本机。请检查 P3 迁移。' + error.message);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || row.entry_key !== entry.entry_key) throw new Error('排期或复盘未收到保存回执。');
  return row as EntryRow;
}

export async function fetchRemoteWorkspace(session: SessionInfo, knownAssetIds: ReadonlySet<string> = new Set()) {
  const [draftResult, publicationResult, assetResult, materialResult, topicResult, topicMaterialResult, entryResult] = await Promise.all([
    supabase!.from('drafts').select('*').eq('owner_id', session.userId),
    supabase!.from('publications').select('*').eq('owner_id', session.userId),
    supabase!.from('assets').select('*').eq('owner_id', session.userId),
    supabase!.from('materials').select('*').eq('owner_id', session.userId),
    supabase!.from('topics').select('*').eq('owner_id', session.userId),
    supabase!.from('topic_materials').select('*').eq('owner_id', session.userId),
    supabase!.from('creator_entries').select('entry_key,change_id,value').eq('owner_id', session.userId),
  ]);
  if (entryResult.error && !isMissingTable(entryResult.error)) throw entryResult.error;
  if (draftResult.error) throw draftResult.error;
  if (publicationResult.error) throw publicationResult.error;
  if (assetResult.error) throw assetResult.error;
  if (materialResult.error && !isMissingTable(materialResult.error)) throw materialResult.error;
  if (topicResult.error && !isMissingTable(topicResult.error)) throw topicResult.error;
  if (topicMaterialResult.error && !isMissingTable(topicMaterialResult.error)) throw topicMaterialResult.error;

  const drafts = (draftResult.data as DraftRow[]).map(fromDraftRow);
  const publications = (publicationResult.data as PublicationRow[]).map(fromPublicationRow);
  const materials = ((materialResult.data || []) as MaterialRow[]).map(fromMaterialRow);
  const topics = ((topicResult.data || []) as TopicRow[]).map(fromTopicRow);
  const topicMaterials = ((topicMaterialResult.data || []) as TopicMaterialRow[]).map(fromTopicMaterialRow);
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
      assets.push({
        id: row.id,
        draftId: row.draft_id || '',
        ...(row.material_id ? { materialId: row.material_id } : {}),
        blob: data,
        mimeType: row.mime_type,
        name: row.name,
        createdAt: row.created_at,
        synced: true,
      });
    } catch (reason) {
      assetErrors.push({ id: row.id, name: row.name, message: reason instanceof Error ? reason.message : '配图下载失败' });
    }
  }));
  return { drafts, publications, assets, assetErrors, materials, topics, topicMaterials, entries: (entryResult.data || []) as EntryRow[] };
}

export async function updatePublicationUrl(session: SessionInfo, id: string, postUrl: string) {
  const { error } = await supabase!.from('publications').update({ post_url: postUrl }).eq('owner_id', session.userId).eq('id', id);
  if (error) throw error;
}