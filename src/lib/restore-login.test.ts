import { it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { buildWorkspaceBackup, previewWorkspaceBackup, restoreWorkspaceBackup } from './backup';
import { clearWorkspace, loadIdeasWorkspace, saveMaterialLocal } from './db';
import { useWorkspace } from '../hooks/useWorkspace';

const fake = vi.hoisted(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://test.invalid');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'stub');
  const id = crypto.randomUUID();
  const remote = new Map<string, Record<string, unknown>>();
  const upsert = vi.fn((row: { id: string }, options: { onConflict: string; ignoreDuplicates: boolean }) => {
    const skip = options.ignoreDuplicates && remote.has(row.id);
    if (!skip) remote.set(row.id, row);
    return { error: null, select: async () => ({ error: null, data: skip ? [] : [{ id: row.id }] }) };
  });
  return {
    id, remote, upsert,
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'owner', email: 'a@example.org' } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          data: table === 'materials' ? [...remote.values()] : [], error: null,
          eq: (_field: string, key: string) => ({ maybeSingle: async () => ({ data: remote.get(key), error: null }) }),
        }),
      }),
      upsert,
    }),
  };
});
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fake }));

beforeEach(async () => {
  await clearWorkspace();
  fake.remote.clear();
  fake.upsert.mockClear();
  const ts = '2026-11-01T04:00:00.000Z';
  await saveMaterialLocal({
    id: fake.id, category: 'idea', title: '草稿选题', body: '旧版笔记', createdAt: ts, updatedAt: ts,
    assetIds: [], source: '随手记', topicTag: '', author: '', url: '', normalizedUrl: '',
  });
  const exported = await buildWorkspaceBackup({});
  await clearWorkspace();
  const preview = await previewWorkspaceBackup(JSON.stringify(exported), {});
  expect(preview.duplicates).toHaveLength(0);
  await restoreWorkspaceBackup(preview.backup);
});

it('空工作区恢复旧备份后首次登录，保护同 ID 的云端新笔记，并保留恢复副本', async () => {
  fake.remote.set(fake.id, {
    id: fake.id, title: '草稿选题', body: '新版笔记', category: 'idea', source: '随手记', url: '',
    normalized_url: '', topic_tag: '', author: '', updated_at: '2026-12-27T06:00:00Z',
    created_at: '2026-11-01T04:00:00.000Z',
  });
  const { result } = renderHook(useWorkspace);
  await waitFor(() => expect(result.current.lastSynced).toBeTruthy());
  expect(fake.remote.get(fake.id)?.body).toBe('新版笔记');
  const { materials } = await loadIdeasWorkspace();
  expect(materials.find(m => m.id === fake.id)?.body).toBe('新版笔记');
  expect(materials.find(m => m.id !== fake.id)?.body).toBe('旧版笔记');
});

it('恢复后若同 ID 不存在，允许补回缺少的素材', async () => {
  const { result } = renderHook(useWorkspace);
  await waitFor(() => expect(result.current.lastSynced).toBeTruthy());
  expect(fake.remote.get(fake.id)?.body).toBe('旧版笔记');
  expect(fake.upsert).toHaveBeenCalledWith(expect.objectContaining({ id: fake.id }), { onConflict: 'id', ignoreDuplicates: true });
  expect((await loadIdeasWorkspace()).materials).toHaveLength(1);
});
