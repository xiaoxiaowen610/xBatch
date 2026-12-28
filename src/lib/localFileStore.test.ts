import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildAssetFileName, createLocalFileStore } from '../../server/localFileStore';
import {
  clearWorkspace,
  createBrowserStorageBridge,
  deleteAssetLocal,
  loadIdeasWorkspace,
  loadWorkspace,
  saveDraftLocal,
  saveMaterialLocal,
  savePublicationLocal,
  saveTopicLocal,
} from './db';
import type { Asset, Draft, Material, Publication, Topic } from '../types';

describe('项目内 data/ 本地文件存储引擎（无 IndexedDB）', () => {
  let tempDir = '';
  let previousStore: typeof globalThis.__XBATCH_TEST_STORE__;

  beforeEach(() => {
    previousStore = globalThis.__XBATCH_TEST_STORE__;
    tempDir = mkdtempSync(join(tmpdir(), 'xbatch-fs-suite-'));
    globalThis.__XBATCH_TEST_STORE__ = createLocalFileStore(tempDir);
  });

  afterEach(async () => {
    await clearWorkspace();
    globalThis.__XBATCH_TEST_STORE__ = previousStore;
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  it('保存草稿、灵感、选题、发布快照与配图时，直接写入项目 data/ 目录下的真实 JSON、Markdown 与图片文件', async () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const asset: Asset = {
      id: 'asset-local-1',
      draftId: 'draft-local-1',
      name: '架构示意图.png',
      mimeType: 'image/png',
      createdAt: '2026-12-27T07:00:00.000Z',
      synced: false,
      blob: new Blob([pngBytes], { type: 'image/png' }),
    };

    const draft: Draft = {
      id: 'draft-local-1',
      title: '本地文件工作台实测',
      body: '所有稿件直接落盘到项目 data 目录，不再存浏览器 IndexedDB。',
      topic: 'AI 编程',
      kind: 'long',
      status: 'ready',
      createdAt: '2026-12-27T07:00:00.000Z',
      updatedAt: '2026-12-27T07:05:00.000Z',
      assetIds: [asset.id],
      version: 0,
      localRevision: 1,
      queuedRevision: 0,
    };

    const topic: Topic = {
      id: 'topic-local-1',
      title: '本地优先创作流',
      summary: '无需后端与 OAuth 的最快闭环',
      createdAt: '2026-12-27T07:00:00.000Z',
      updatedAt: '2026-12-27T07:02:00.000Z',
    };

    const material: Material = {
      id: 'mat-local-1',
      title: 'OpenAI RSS 官方订阅地址',
      body: '可以直接在发现页通过 RSS 自动拉取更新。',
      url: 'https://openai.com/news/rss.xml',
      normalizedUrl: 'https://openai.com/news/rss.xml',
      source: 'RSS',
      author: 'OpenAI',
      category: 'link',
      topicTag: 'AI 编程',
      assetIds: [],
      createdAt: '2026-12-27T07:01:00.000Z',
      updatedAt: '2026-12-27T07:03:00.000Z',
    };

    const publication: Publication = {
      id: 'pub-local-1',
      intentId: 'intent-local-1',
      draftId: draft.id,
      draftVersion: draft.version,
      title: draft.title,
      body: draft.body,
      topic: draft.topic,
      kind: draft.kind,
      assetIds: [asset.id],
      channel: 'x',
      postUrl: 'https://x.com/demo/status/1900000000000000001',
      publishedAt: '2026-12-27T07:10:00.000Z',
      createdAt: '2026-12-27T07:10:00.000Z',
      synced: false,
    };

    await saveTopicLocal(topic);
    await saveMaterialLocal(material);
    await saveDraftLocal(draft, [asset]);
    await savePublicationLocal(publication);

    // 1. workspace.json 已原子写入
    const workspaceJsonPath = join(tempDir, 'workspace.json');
    expect(existsSync(workspaceJsonPath)).toBe(true);
    const parsedJson = JSON.parse(readFileSync(workspaceJsonPath, 'utf8'));
    expect(parsedJson.format).toBe('x-batch-local-files');
    expect(parsedJson.drafts).toHaveLength(1);
    expect(parsedJson.assets).toHaveLength(1);

    // 2. 配图原件已写入 data/assets/
    const expectedAssetFile = buildAssetFileName(asset.id, asset.name, asset.mimeType);
    const assetDiskPath = join(tempDir, 'assets', expectedAssetFile);
    expect(existsSync(assetDiskPath)).toBe(true);
    expect(new Uint8Array(readFileSync(assetDiskPath))).toEqual(pngBytes);

    // 3. 可读草稿 Markdown 已镜像到 data/drafts/*.md
    const draftMdFiles = readdirSync(join(tempDir, 'drafts')).filter((f) => f.endsWith('.md'));
    expect(draftMdFiles).toHaveLength(1);
    const draftMdContent = readFileSync(join(tempDir, 'drafts', draftMdFiles[0]), 'utf8');
    expect(draftMdContent).toContain('# 本地文件工作台实测');
    expect(draftMdContent).toContain('所有稿件直接落盘到项目 data 目录');
    expect(draftMdContent).toContain(`../assets/${expectedAssetFile}`);

    // 4. 已发布快照 Markdown 已镜像到 data/published/*.md
    const pubMdFiles = readdirSync(join(tempDir, 'published')).filter((f) => f.endsWith('.md'));
    expect(pubMdFiles).toHaveLength(1);
    const pubMdContent = readFileSync(join(tempDir, 'published', pubMdFiles[0]), 'utf8');
    expect(pubMdContent).toContain('https://x.com/demo/status/1900000000000000001');

    // 5. 灵感与选题汇总已输出到 data/ideas.md
    const ideasMdContent = readFileSync(join(tempDir, 'ideas.md'), 'utf8');
    expect(ideasMdContent).toContain('本地优先创作流');
    expect(ideasMdContent).toContain('OpenAI RSS 官方订阅地址');

    // 6. 重新实例化全新的磁盘 store（模拟重启浏览器或换浏览器访问同一项目），完整读回数据与图片二进制
    globalThis.__XBATCH_TEST_STORE__ = createLocalFileStore(tempDir);
    const reloaded = await loadWorkspace();
    const reloadedIdeas = await loadIdeasWorkspace();
    expect(reloaded.drafts[0]?.title).toBe('本地文件工作台实测');
    expect(reloaded.publications[0]?.postUrl).toBe('https://x.com/demo/status/1900000000000000001');
    expect(new Uint8Array(await reloaded.assets[0].blob.arrayBuffer())).toEqual(pngBytes);
    expect(reloadedIdeas.topics).toHaveLength(1);
    expect(reloadedIdeas.materials).toHaveLength(1);

    // 7. 删除配图后磁盘原文件同步清理
    await deleteAssetLocal(asset.id);
    expect(existsSync(assetDiskPath)).toBe(false);
  });

  it('正文与个人笔记分别落盘，更新时只改对应文件，删除素材时保留无关的 Markdown', async () => {
    const now = new Date().toISOString();
    const url = 'https://example.org/tutorial';
    const mat: Material = {
      id: 'material-123', title: '我的标题', body: '自己的判断', url, normalizedUrl: url,
      source: '博客', author: '作者', category: 'tutorial', topicTag: '', assetIds: [],
      createdAt: now, updatedAt: now, article: { url, fetchedAt: now, markdown: '## 步骤\n\n先执行命令', title: '教程原文' },
    };
    await saveMaterialLocal(mat);
    const dir = join(tempDir, 'articles');
    const mirror = join(dir, 'material-123.md');
    const text = readFileSync(mirror, 'utf8');
    expect(text).toContain('# 教程原文');
    expect(text).toContain(url);
    expect(text).toContain('## 步骤\n\n先执行命令');
    expect(text).not.toContain('自己的判断');
    const notes = readFileSync(join(tempDir, 'ideas.md'), 'utf8');
    expect(notes).toContain('自己的判断');
    expect(notes).toContain('articles/material-123.md');
    const stored = await createLocalFileStore(tempDir).readState();
    expect(stored.materials[0].article).toEqual(mat.article);
    const updated = { ...mat, article: { ...mat.article!, markdown: '修改后的正文' } };
    await saveMaterialLocal(updated);
    expect(readFileSync(mirror, 'utf8')).toContain('修改后的正文');
    writeFileSync(join(dir, 'manual.md'), '私人笔记');
    await saveMaterialLocal({ ...updated, deletedAt: now });
    expect(readdirSync(dir)).toEqual(['manual.md']);
    await saveMaterialLocal({ ...mat, id: '../manual' });
    expect(existsSync(join(tempDir, 'manual.md'))).toBe(false);
    expect(readFileSync(join(dir, 'manual.md'), 'utf8')).toBe('私人笔记');
  });

  it('X 推文 Markdown 展示最新采样并按纯文本保存原帖，JSON 保留全部样本', async () => {
    const now = new Date().toISOString();
    const url = 'https://x.com/author/status/123';
    const samples = [{ sampledAt: '2026-01-01T00:00:00.000Z', likes: 1 }, { sampledAt: now, likes: 7, views: 0 }];
    await saveMaterialLocal({
      id: 'tweet', title: '素材', body: '我的笔记', url, normalizedUrl: url,
      source: 'X', author: '@author', category: 'link', topicTag: '', assetIds: [],
      createdAt: now, updatedAt: now, article: { url, fetchedAt: now, markdown: '<img src="test">', title: '原帖',
        xPost: { id: '123', handle: 'author', authorName: 'Author', samples,
          media: [{ type: 'video', url: 'https://video.twimg.com/test.mp4' }] } },
    });
    const text = readFileSync(join(tempDir, 'articles', 'tweet.md'), 'utf8');
    expect(text).toContain('作者：@author');
    expect(text).toContain('浏览 0 · 点赞 7 · 评论 —');
    expect(text).toContain('https://video.twimg.com/test.mp4');
    expect(text).toContain('\n    <img');
    expect(text).not.toContain('我的笔记');
    expect((await createLocalFileStore(tempDir).readState()).materials[0].article?.xPost?.samples).toEqual(samples);
  });

  it('乐观 revision 版本校验在旧 revision 提交时返回 conflict，并拒绝路径穿越文件名', async () => {
    const store = createLocalFileStore(tempDir);
    const initial = await store.readState();
    expect(initial.revision).toBe(0);

    const firstCommit = await store.commit({
      baseRevision: 0,
      nextState: {
        drafts: [],
        assets: [],
        publications: [],
        materials: [],
        topics: [],
        topicMaterials: [],
        outbox: [],
        conflicts: [],
        meta: { first: 'ok' },
      },
      addedAssets: [],
      deletedAssetIds: [],
      cleared: false,
    });
    expect(firstCommit).toEqual({ ok: true, revision: 1 });

    // Stale baseRevision = 0 is rejected without overwriting revision 1
    const staleCommit = await store.commit({
      baseRevision: 0,
      nextState: {
        drafts: [],
        assets: [],
        publications: [],
        materials: [],
        topics: [],
        topicMaterials: [],
        outbox: [],
        conflicts: [],
        meta: { first: 'stale-overwrite' },
      },
      addedAssets: [],
      deletedAssetIds: [],
      cleared: false,
    });
    expect(staleCommit).toEqual({ ok: false, conflict: true, currentRevision: 1 });
    expect((await store.readState()).meta.first).toBe('ok');

    // Path traversal filename in addedAssets is rejected
    await expect(
      store.commit({
        baseRevision: 1,
        nextState: {
          drafts: [],
          assets: [],
          publications: [],
          materials: [],
          topics: [],
          topicMaterials: [],
          outbox: [],
          conflicts: [],
          meta: {},
        },
        addedAssets: [
          {
            id: 'bad',
            fileName: '../escape.png',
            mimeType: 'image/png',
            dataBase64: Buffer.from('test').toString('base64'),
          },
        ],
        deletedAssetIds: [],
        cleared: false,
      }),
    ).rejects.toThrow('非法本地文件路径');
  });

  it('静态托管回退存储支持状态落盘、配图二进制往返、乐观版本号冲突检测与清空', async () => {
    const bridge = createBrowserStorageBridge(localStorage);
    const initial = await bridge.readState();
    expect(initial.revision).toBe(0);

    const payloadBytes = new Uint8Array([1, 2, 3, 4]);
    const commit1 = await bridge.commit({
      baseRevision: 0,
      nextState: {
        drafts: [],
        assets: [],
        publications: [],
        materials: [],
        topics: [],
        topicMaterials: [],
        outbox: [],
        conflicts: [],
        meta: { mode: 'static-pages' },
      },
      addedAssets: [
        {
          id: 'static-asset-1',
          fileName: 'static-asset-1.png',
          mimeType: 'image/png',
          dataBase64: Buffer.from(payloadBytes).toString('base64'),
        },
      ],
      deletedAssetIds: [],
      cleared: false,
    });
    expect(commit1).toEqual({ ok: true, revision: 1 });

    // Re-instantiating simulates page reload on GitHub Pages
    const reloaded = createBrowserStorageBridge(localStorage);
    expect((await reloaded.readState()).meta.mode).toBe('static-pages');
    const restoredAsset = await reloaded.readAsset('static-asset-1');
    expect(restoredAsset?.bytes).toEqual(payloadBytes);

    // Stale baseRevision triggers optimistic conflict
    const stale = await reloaded.commit({
      baseRevision: 0,
      nextState: {
        drafts: [],
        assets: [],
        publications: [],
        materials: [],
        topics: [],
        topicMaterials: [],
        outbox: [],
        conflicts: [],
        meta: { mode: 'stale' },
      },
      addedAssets: [],
      deletedAssetIds: [],
      cleared: false,
    });
    expect(stale).toEqual({ ok: false, conflict: true, currentRevision: 1 });
  });
});
