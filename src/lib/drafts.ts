import type { Draft } from '../types';

export function newDraft(): Draft {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: '',
    body: '',
    topic: '',
    kind: 'short',
    status: 'draft',
    assetIds: [],
    version: 0,
    localRevision: 1,
    queuedRevision: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function draftTitle(draft: Pick<Draft, 'title' | 'body'>) {
  return draft.title.trim() || draft.body.trim().split('\n')[0].slice(0, 38) || '未命名草稿';
}

export function plainText(markdown: string) {
  return markdown
    .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 $2');
}

export function fullText(draft: Pick<Draft, 'title' | 'body' | 'kind'>) {
  return draft.kind === 'long' && draft.title.trim() ? `# ${draft.title.trim()}\n\n${draft.body}` : draft.body;
}

export function validatePostUrl(value: string) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /(^|\.)x\.com$/.test(url.hostname) && /\/status\/\d+(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

export function postIdFromUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed || !validatePostUrl(trimmed)) return '';
  return new URL(trimmed).pathname.match(/\/status\/(\d+)(?:\/|$)/)?.[1] || '';
}

export function samePostUrl(a: string, b: string) {
  const first = postIdFromUrl(a);
  const second = postIdFromUrl(b);
  return Boolean(first && second && first === second);
}
