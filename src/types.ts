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
  materialIds?: string[];
  version: number;
  localRevision: number;
  queuedRevision: number;
  createdAt: string;
  updatedAt: string;
}

export interface Asset {
  id: string;
  draftId: string;
  materialId?: string;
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

export type MaterialCategory = 'idea' | 'tutorial' | 'opensource' | 'benefit' | 'prompt' | 'link';
export type TopicSection = 'viewpoint' | 'hypothesis' | 'evidence' | 'question';

export interface BenefitDetails {
  officialUrl: string;
  regionAccount: string;
  costRenewal: string;
  claimLimit: string;
  verifiedAt: string;
  expiresAt: string;
}

export interface XResearchNote {
  query: string;
  postUrls: string[];
  unansweredQuestions: string;
  personalNote: string;
  updatedAt: string;
}

export interface XPostSample {
  sampledAt: string;
  // A missing counter means the provider did not report it, which differs from zero.
  views?: number;
  likes?: number;
  replies?: number;
  reposts?: number;
  bookmarks?: number;
  quotes?: number;
}

export interface XPost {
  id: string;
  authorName: string;
  handle: string;
  publishedAt?: string;
  media: { type: 'photo' | 'video' | 'gif'; url: string }[];
  samples: XPostSample[];
}

export interface Material {
  id: string;
  discoverId?: string;
  title: string;
  body: string;
  url: string;
  normalizedUrl: string;
  source: string;
  author: string;
  category: MaterialCategory;
  topicTag: string;
  assetIds: string[];
  benefit?: BenefitDetails;
  xResearch?: XResearchNote;
  article?: { markdown: string; fetchedAt: string; url: string; title: string; xPost?: XPost };
  relatedSources?: { source: string; author: string; title: string; url: string }[];
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  synced?: boolean;
  restored?: boolean;
}

export interface Topic {
  id: string;
  title: string;
  summary: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  synced?: boolean;
  restored?: boolean;
}

export interface TopicMaterial {
  id: string;
  topicId: string;
  materialId: string;
  section: TopicSection;
  note: string;
  position: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  synced?: boolean;
  restored?: boolean;
}

export interface MaterialOperation {
  operationId: string;
  entity: 'material';
  queuedAt: string;
  material: Material;
}

export interface TopicOperation {
  operationId: string;
  entity: 'topic';
  queuedAt: string;
  topic: Topic;
}

export interface TopicMaterialOperation {
  operationId: string;
  entity: 'topic_material';
  queuedAt: string;
  topicMaterial: TopicMaterial;
}

export type SyncOperation =
  | DraftOperation
  | AssetOperation
  | PublicationOperation
  | MaterialOperation
  | TopicOperation
  | TopicMaterialOperation;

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

export interface IdeasWorkspaceData {
  materials: Material[];
  topics: Topic[];
  topicMaterials: TopicMaterial[];
}

export interface SessionInfo {
  userId: string;
  email: string;
}
