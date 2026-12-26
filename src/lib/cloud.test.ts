import { beforeEach, describe, expect, it, vi } from 'vitest';

const supabaseMock = vi.hoisted(() => ({
  drafts: [] as unknown[],
  publications: [] as unknown[],
  assets: [] as unknown[],
  download: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: 'drafts' | 'publications' | 'assets') => ({
      select: () => ({
        eq: async () => ({ data: supabaseMock[table], error: null }),
      }),
    }),
    storage: {
      from: () => ({
        download: supabaseMock.download,
      }),
    },
  }),
}));

describe('云端拉取与图片隔离', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key');
    supabaseMock.drafts = [];
    supabaseMock.publications = [];
    supabaseMock.assets = [];
    supabaseMock.download.mockReset();
  });

  it('只下载本机缺失配图，单张旧图失败不阻塞拉取新纯文字稿', async () => {
    const now = new Date().toISOString();
    const cachedAssetId = crypto.randomUUID();
    const brokenAssetId = crypto.randomUUID();
    const okAssetId = crypto.randomUUID();
    const newDraftId = crypto.randomUUID();

    supabaseMock.drafts = [{
      id: newDraftId,
      title: '云端新纯文字稿',
      body: '不应被旧图失败阻塞的正文',
      topic: '通勤',
      kind: 'short',
      status: 'ready',
      asset_ids: [],
      version: 1,
      created_at: now,
      updated_at: now,
    }];
    supabaseMock.assets = [
      { id: cachedAssetId, draft_id: newDraftId, storage_path: `u/${cachedAssetId}`, mime_type: 'image/png', name: '已缓存.png', created_at: now },
      { id: brokenAssetId, draft_id: newDraftId, storage_path: `u/${brokenAssetId}`, mime_type: 'image/png', name: '历史损坏图.png', created_at: now },
      { id: okAssetId, draft_id: newDraftId, storage_path: `u/${okAssetId}`, mime_type: 'image/png', name: '新配图.png', created_at: now },
    ];
    supabaseMock.download.mockImplementation(async (path: string) => {
      if (path.endsWith(brokenAssetId)) return { data: null, error: new Error('Object not found') };
      return { data: new Blob(['ok-image'], { type: 'image/png' }), error: null };
    });

    const { fetchRemoteWorkspace } = await import('./cloud');
    const result = await fetchRemoteWorkspace({ userId: 'u', email: 'owner@example.com' }, new Set([cachedAssetId]));

    expect(result.drafts).toHaveLength(1);
    expect(result.drafts[0].body).toBe('不应被旧图失败阻塞的正文');
    expect(supabaseMock.download).not.toHaveBeenCalledWith(`u/${cachedAssetId}`);
    expect(supabaseMock.download).toHaveBeenCalledTimes(2);
    expect(result.assets.map((item) => item.id)).toEqual([okAssetId]);
    expect(result.assetErrors).toEqual([{ id: brokenAssetId, name: '历史损坏图.png', message: 'Object not found' }]);
  });
});
