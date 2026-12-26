export type Page = 'today' | 'editor' | 'queue' | 'records' | 'discover' | 'ideas';
export type DraftKind = 'short' | 'long';
export type DraftStatus = 'draft' | 'ready';

export interface Draft {
  id: string;
  title: string;
  body: string;
  topic: string;
  kind: DraftKind;
  status: DraftStatus;
  assetIds: string[];
  version: number;
  localRevision: number;
  queuedRevision: number;
  createdAt: string;
  updatedAt: string;
}

export interface Asset {
  id: string;
  draftId: string;
  blob: Blob;
  mimeType: string;
  name: string;
  createdAt: string;
  synced?: boolean;
}

export interface Publication {
  id: string;
  intentId: string;
  draftId: string;
  draftVersion: number;
  title: string;
  body: string;
  topic: string;
  kind: DraftKind;
  assetIds: string[];
  channel: 'x';
  publishedAt: string;
  postUrl: string;
  createdAt: string;
  synced?: boolean;
}

export interface DraftOperation {
  operationId: string;
  entity: 'draft';
  queuedAt: string;
  baseVersion: number;
  draft: Draft;
}

export interface AssetOperation {
  operationId: string;
  entity: 'asset';
  queuedAt: string;
  asset: Asset;
}

export interface PublicationOperation {
  operationId: string;
  entity: 'publication';
  queuedAt: string;
  publication: Publication;
}

export type SyncOperation = DraftOperation | AssetOperation | PublicationOperation;

export interface DraftConflict {
  id: string;
  draftId: string;
  local: DraftOperation;
  remote: Draft;
  detectedAt: string;
}

export interface WorkspaceData {
  drafts: Draft[];
  assets: Asset[];
  publications: Publication[];
  outbox: SyncOperation[];
  conflicts: DraftConflict[];
}

export type SaveState = 'loading' | 'local' | 'pending' | 'syncing' | 'synced' | 'error';

export interface PublishHold {
  intentId: string;
  draftId: string;
  body: string;
  postUrl: string;
  publishedAt: string;
}

export interface SessionInfo {
  userId: string;
  email: string;
}
