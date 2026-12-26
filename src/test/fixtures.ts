import { newDraft } from '../lib/drafts';
import type { Asset, Draft, Publication, SyncOperation } from '../types';

export function makeDraft(overrides: Partial<Draft> = {}): Draft {
  return { ...newDraft(), title: '测试稿件', body: '原始正文', ...overrides };
}

export function makeAsset(draftId: string, overrides: Partial<Asset> = {}): Asset {
  return {
    id: crypto.randomUUID(),
    draftId,
    blob: new Blob(['original-image'], { type: 'image/png' }),
    mimeType: 'image/png',
    name: '原图.png',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

export function makePublication(draft: Draft, overrides: Partial<Publication> = {}): Publication {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    intentId: crypto.randomUUID(),
    draftId: draft.id,
    draftVersion: draft.version,
    title: draft.title,
    body: draft.body,
    topic: draft.topic,
    kind: draft.kind,
    assetIds: [...draft.assetIds],
    channel: 'x',
    publishedAt: now,
    postUrl: '',
    createdAt: now,
    ...overrides,
  };
}

export function operationFor(publication: Publication): Extract<SyncOperation, { entity: 'publication' }> {
  return {
    operationId: crypto.randomUUID(),
    entity: 'publication',
    queuedAt: new Date().toISOString(),
    publication,
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
