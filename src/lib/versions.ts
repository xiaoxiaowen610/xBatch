import { getMeta, setMeta } from './db';
import type { Draft } from '../types';

export interface DraftVersionSnapshot {
  id: string;
  draftId: string;
  label: string;
  title: string;
  body: string;
  topic: string;
  kind: Draft['kind'];
  assetIds: string[];
  createdAt: string;
}

export const MAX_VERSIONS_PER_DRAFT = 20;

function versionKey(draftId: string) {
  return `draftVersions:${draftId}`;
}

export async function listDraftVersions(draftId: string): Promise<DraftVersionSnapshot[]> {
  const raw = await getMeta(versionKey(draftId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DraftVersionSnapshot[]) : [];
  } catch {
    return [];
  }
}

export async function restoreDraftVersions(draftId: string, versions: DraftVersionSnapshot[]) {
  if (!versions.length || (await listDraftVersions(draftId)).length) return 0;
  await setMeta(versionKey(draftId), JSON.stringify(versions.map((version) => ({ ...version, draftId }))));
  return versions.length;
}

export async function saveDraftVersion(draft: Draft, customLabel = ''): Promise<DraftVersionSnapshot[]> {
  if (!draft.body.trim() && !draft.title.trim()) {
    return listDraftVersions(draft.id);
  }
  const existing = await listDraftVersions(draft.id);
  const trimmedLabel = customLabel.trim();
  const latest = existing[0];
  if (
    latest
    && !trimmedLabel
    && latest.title === draft.title
    && latest.body === draft.body
    && latest.kind === draft.kind
  ) {
    return existing;
  }

  const snapshot: DraftVersionSnapshot = {
    id: crypto.randomUUID(),
    draftId: draft.id,
    label: trimmedLabel || `版本快照 · ${draft.body.length} 字`,
    title: draft.title,
    body: draft.body,
    topic: draft.topic,
    kind: draft.kind,
    assetIds: [...draft.assetIds],
    createdAt: new Date().toISOString(),
  };

  const next = [snapshot, ...existing].slice(0, MAX_VERSIONS_PER_DRAFT);
  await setMeta(versionKey(draft.id), JSON.stringify(next));
  return next;
}

export function summarizeVersionDiff(currentBody: string, snapshotBody: string) {
  const currentLines = currentBody.split('\n').map((line) => line.trim()).filter(Boolean);
  const snapshotLines = snapshotBody.split('\n').map((line) => line.trim()).filter(Boolean);
  const currentSet = new Set(currentLines);
  const snapshotSet = new Set(snapshotLines);
  const addedLines = currentLines.filter((line) => !snapshotSet.has(line)).length;
  const removedLines = snapshotLines.filter((line) => !currentSet.has(line)).length;
  return {
    addedLines,
    removedLines,
    charDelta: currentBody.length - snapshotBody.length,
  };
}
