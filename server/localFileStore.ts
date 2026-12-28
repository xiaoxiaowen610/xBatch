import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, extname, join, resolve, sep } from 'node:path';
import { X_METRICS, xMetricKeys } from '../src/lib/fxTwitter.ts';
import type {
  Asset,
  Draft,
  DraftConflict,
  Material,
  Publication,
  SyncOperation,
  Topic,
  TopicMaterial,
} from '../src/types';

export type StoredAssetMeta = Omit<Asset, 'blob'> & {
  fileName: string;
};

export type StoredSyncOperation =
  | Exclude<SyncOperation, { entity: 'asset' }>
  | {
    operationId: string;
    entity: 'asset';
    queuedAt: string;
    asset: Omit<Asset, 'blob'>;
  };

export interface DiskWorkspaceState {
  format: 'x-batch-local-files';
  version: 1;
  revision: number;
  updatedAt: string;
  drafts: Draft[];
  assets: StoredAssetMeta[];
  publications: Publication[];
  materials: Material[];
  topics: Topic[];
  topicMaterials: TopicMaterial[];
  outbox: StoredSyncOperation[];
  conflicts: DraftConflict[];
  meta: Record<string, string>;
}

export interface CommitPayload {
  baseRevision: number;
  nextState: Omit<DiskWorkspaceState, 'format' | 'version' | 'revision' | 'updatedAt'>;
  addedAssets: { id: string; fileName: string; mimeType: string; dataBase64: string }[];
  deletedAssetIds: string[];
  cleared: boolean;
}

export type CommitResponse =
  | { ok: true; revision: number }
  | { ok: false; conflict: true; currentRevision: number };

export interface LocalFileStore {
  dataDir: string;
  readState(): Promise<DiskWorkspaceState>;
  readAsset(id: string): Promise<{ bytes: Uint8Array; mimeType: string; fileName: string } | null>;
  commit(payload: CommitPayload): Promise<CommitResponse>;
  flush(): Promise<void>;
}

function emptyDiskState(revision = 0): DiskWorkspaceState {
  return {
    format: 'x-batch-local-files',
    version: 1,
    revision,
    updatedAt: new Date().toISOString(),
    drafts: [],
    assets: [],
    publications: [],
    materials: [],
    topics: [],
    topicMaterials: [],
    outbox: [],
    conflicts: [],
    meta: {},
  };
}

function safeSlug(input: string, fallback = 'untitled') {
  const cleaned = input
    .trim()
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return cleaned || fallback;
}

function extForMime(mimeType: string, originalName: string) {
  const rawExt = extname(basename(originalName || '')).toLowerCase();
  if (/^\.(png|jpg|jpeg|webp|gif)$/.test(rawExt)) return rawExt;
  if (mimeType === 'image/jpeg') return '.jpg';
  if (mimeType === 'image/webp') return '.webp';
  if (mimeType === 'image/gif') return '.gif';
  return '.png';
}

export function buildAssetFileName(id: string, name: string, mimeType: string) {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36) || 'asset';
  const ext = extForMime(mimeType, name);
  const stem = safeSlug(basename(name || 'image', extname(name || '')), 'image').slice(0, 28);
  return `${safeId}-${stem}${ext}`;
}

function ensureInsideDir(parentDir: string, targetFile: string) {
  if (!targetFile || targetFile !== basename(targetFile) || targetFile === '.' || targetFile === '..') {
    throw new Error('非法本地文件路径');
  }
  const resolvedParent = resolve(parentDir);
  const resolvedTarget = resolve(resolvedParent, targetFile);
  if (!resolvedTarget.startsWith(`${resolvedParent}${sep}`)) {
    throw new Error('非法本地文件路径');
  }
  return resolvedTarget;
}

function articleFileName(id: string) {
  const stem = /^[a-zA-Z0-9_-]{1,80}$/.test(id) ? id : createHash('sha256').update(id).digest('hex');
  return `${stem}.md`;
}

function articleMarkdown(article: NonNullable<Material['article']>) {
  const title = article.title.replace(/\s+/g, ' ').replace(/</g, '&lt;').replace(/[\\\[\]]/g, '\\$&');
  const lines = [`# ${title}`, '', `原文：${article.url}`, '', `保存时间：${article.fetchedAt}`, ''];
  const post = article.xPost;
  if (post) {
    lines.push(`作者：@${post.handle}`, '');
    if (post.publishedAt) lines.push(`发布时间：${post.publishedAt}`, '');
    const latest = post.samples.at(-1);
    if (latest) lines.push(`采样时间：${latest.sampledAt}`, '',
      xMetricKeys.map(key => `${X_METRICS[key]} ${latest[key] ?? '—'}`).join(' · '), '');
    for (const media of post.media) lines.push(`- <${media.url}>`);
    if (post.media.length) lines.push('');
    // External post text may contain Markdown embeds or inline HTML. Keep it literal.
    lines.push(article.markdown.split('\n').map(line => '    ' + line).join('\n'));
  } else lines.push(article.markdown);
  return [...lines, ''].join('\n');
}

async function syncReadableMarkdownMirrors(
  dataDir: string,
  prev: DiskWorkspaceState,
  next: DiskWorkspaceState,
) {
  const draftsDir = join(dataDir, 'drafts');
  const publishedDir = join(dataDir, 'published');
  const assetById = new Map(next.assets.map((a) => [a.id, a]));

  if (JSON.stringify(prev.drafts) !== JSON.stringify(next.drafts) || prev.revision === 0) {
    await mkdir(draftsDir, { recursive: true });
    const existingFiles = new Set(await readdir(draftsDir).catch(() => [] as string[]));
    const desiredFiles = new Set<string>();

    for (const draft of next.drafts) {
      const title = draft.title.trim() || draft.body.trim().split('\n')[0]?.slice(0, 36) || '未命名草稿';
      const date = (draft.updatedAt || draft.createdAt || '').slice(0, 10) || 'draft';
      const shortId = draft.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'item';
      const fileName = `${date}-${safeSlug(title)}-${shortId}.md`;
      desiredFiles.add(fileName);
      const images = draft.assetIds
        .map((id) => assetById.get(id))
        .filter((a): a is StoredAssetMeta => Boolean(a));
      const md = [
        '---',
        `id: "${draft.id}"`,
        `title: "${title.replace(/"/g, '\\"')}"`,
        `topic: "${draft.topic.replace(/"/g, '\\"')}"`,
        `kind: "${draft.kind}"`,
        `status: "${draft.status}"`,
        `updatedAt: "${draft.updatedAt}"`,
        ...(images.length ? [`images: [${images.map((img) => `"../assets/${img.fileName}"`).join(', ')}]`] : []),
        '---',
        '',
        ...(draft.title.trim() ? [`# ${draft.title.trim()}`, ''] : []),
        draft.body,
        ...(images.length
          ? ['', '## 本地配图文件', ...images.map((img) => `- ![${img.name}](../assets/${img.fileName})`)]
          : []),
        '',
      ].join('\n');
      await writeFile(join(draftsDir, fileName), md, 'utf8');
    }

    for (const oldFile of existingFiles) {
      if (oldFile.endsWith('.md') && !desiredFiles.has(oldFile)) {
        await unlink(join(draftsDir, oldFile)).catch(() => undefined);
      }
    }
  }

  if (JSON.stringify(prev.publications) !== JSON.stringify(next.publications) || prev.revision === 0) {
    await mkdir(publishedDir, { recursive: true });
    const existingFiles = new Set(await readdir(publishedDir).catch(() => [] as string[]));
    const desiredFiles = new Set<string>();

    for (const pub of next.publications) {
      const title = pub.title.trim() || pub.body.trim().split('\n')[0]?.slice(0, 36) || '已发布记录';
      const date = (pub.publishedAt || pub.createdAt || '').slice(0, 10) || 'published';
      const shortId = pub.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'pub';
      const fileName = `${date}-${safeSlug(title)}-${shortId}.md`;
      desiredFiles.add(fileName);
      const images = pub.assetIds
        .map((id) => assetById.get(id))
        .filter((a): a is StoredAssetMeta => Boolean(a));
      const md = [
        '---',
        `id: "${pub.id}"`,
        `title: "${title.replace(/"/g, '\\"')}"`,
        `topic: "${pub.topic.replace(/"/g, '\\"')}"`,
        `kind: "${pub.kind}"`,
        `publishedAt: "${pub.publishedAt}"`,
        ...(pub.postUrl ? [`postUrl: "${pub.postUrl}"`] : []),
        '---',
        '',
        `# ${title}`,
        '',
        pub.body,
        ...(pub.postUrl ? ['', `原帖链接：${pub.postUrl}`] : []),
        ...(images.length
          ? ['', '## 发布配图快照', ...images.map((img) => `- ![${img.name}](../assets/${img.fileName})`)]
          : []),
        '',
      ].join('\n');
      await writeFile(join(publishedDir, fileName), md, 'utf8');
    }

    for (const oldFile of existingFiles) {
      if (oldFile.endsWith('.md') && !desiredFiles.has(oldFile)) {
        await unlink(join(publishedDir, oldFile)).catch(() => undefined);
      }
    }
  }

  if (
    JSON.stringify(prev.materials) !== JSON.stringify(next.materials)
    || JSON.stringify(prev.topics) !== JSON.stringify(next.topics)
  ) {
    const activeMaterials = next.materials.filter((m) => !m.deletedAt);
    const activeTopics = next.topics.filter((t) => !t.deletedAt);
    const articlesDir = join(dataDir, 'articles');
    const previousArticles = new Map(prev.materials.filter((m) => m.article && !m.deletedAt).map((m) => [m.id, m.article!]));
    if (activeMaterials.some((m) => m.article)) await mkdir(articlesDir, { recursive: true });
    const lines: string[] = [
      '# X Batch 本地灵感与选题汇总',
      '',
      `> 自动同步生成 · 共 ${activeTopics.length} 个选题、${activeMaterials.length} 条灵感素材`,
      '',
    ];
    if (activeTopics.length > 0) {
      lines.push('## 选题列表', '');
      for (const topic of activeTopics) {
        lines.push(`### ${topic.title}`);
        if (topic.summary) lines.push(topic.summary);
        lines.push('');
      }
    }
    if (activeMaterials.length > 0) {
      lines.push('## 灵感与参考素材', '');
      for (const mat of activeMaterials) {
        lines.push(`### ${mat.title}`);
        lines.push(`- 分类：${mat.category} · 来源：${mat.author || mat.source || '随手记'}${mat.topicTag ? ` · 选题：${mat.topicTag}` : ''}`);
        if (mat.url) lines.push(`- 链接：${mat.url}`);
        if (mat.article) {
          const file = articleFileName(mat.id);
          const path = join(articlesDir, file);
          if (JSON.stringify(previousArticles.get(mat.id)) !== JSON.stringify(mat.article) || !existsSync(path)) {
            await writeFile(path, articleMarkdown(mat.article), 'utf8');
          }
          previousArticles.delete(mat.id);
          lines.push(`- [查看本地正文](articles/${file})`);
        }
        if (mat.body) lines.push('', mat.body);
        lines.push('');
      }
    }
    // Remove only unchanged mirrors of previously stored articles, never arbitrary Markdown.
    for (const [id, article] of previousArticles) {
      const path = join(articlesDir, articleFileName(id));
      if (await readFile(path, 'utf8').catch(() => null) === articleMarkdown(article)) await unlink(path);
    }
    await writeFile(join(dataDir, 'ideas.md'), lines.join('\n'), 'utf8');
  }
}

export function createLocalFileStore(rawDataDir: string): LocalFileStore {
  const dataDir = resolve(rawDataDir);
  const assetsDir = join(dataDir, 'assets');
  const statePath = join(dataDir, 'workspace.json');
  let mutex: Promise<void> = Promise.resolve();
  let cachedState: DiskWorkspaceState | null = null;
  let cachedSignature = '';
  let tmpSeq = 0;

  async function withLock<T>(work: () => Promise<T>): Promise<T> {
    const run = mutex.then(work);
    mutex = run.then(() => undefined, () => undefined);
    return run;
  }

  async function loadDiskUnlocked(): Promise<DiskWorkspaceState> {
    await mkdir(assetsDir, { recursive: true });
    if (!existsSync(statePath)) {
      cachedState = emptyDiskState(0);
      cachedSignature = 'missing';
      return cachedState;
    }
    try {
      const info = await stat(statePath);
      const signature = `${info.mtimeMs}:${info.size}`;
      if (cachedState && cachedSignature === signature) return cachedState;
      const raw = await readFile(statePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DiskWorkspaceState>;
      cachedState = {
        format: 'x-batch-local-files',
        version: 1,
        revision: typeof parsed.revision === 'number' ? parsed.revision : 1,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
        drafts: Array.isArray(parsed.drafts) ? parsed.drafts : [],
        assets: Array.isArray(parsed.assets) ? parsed.assets : [],
        publications: Array.isArray(parsed.publications) ? parsed.publications : [],
        materials: Array.isArray(parsed.materials) ? parsed.materials : [],
        topics: Array.isArray(parsed.topics) ? parsed.topics : [],
        topicMaterials: Array.isArray(parsed.topicMaterials) ? parsed.topicMaterials : [],
        outbox: Array.isArray(parsed.outbox) ? parsed.outbox : [],
        conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : [],
        meta: parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : {},
      };
      cachedSignature = signature;
      return cachedState;
    } catch {
      cachedState = emptyDiskState(0);
      cachedSignature = 'missing';
      return cachedState;
    }
  }

  async function writeDiskUnlocked(prev: DiskWorkspaceState, next: DiskWorkspaceState) {
    await mkdir(assetsDir, { recursive: true });
    const tmpPath = `${statePath}.${process.pid}.${++tmpSeq}.tmp`;
    await writeFile(tmpPath, JSON.stringify(next, null, 2), 'utf8');
    await rename(tmpPath, statePath);
    const info = await stat(statePath);
    cachedState = next;
    cachedSignature = `${info.mtimeMs}:${info.size}`;
    await syncReadableMarkdownMirrors(dataDir, prev, next);
  }

  return {
    dataDir,

    async readState() {
      return withLock(async () => structuredClone(await loadDiskUnlocked()));
    },

    async readAsset(id: string) {
      return withLock(async () => {
        const state = await loadDiskUnlocked();
        const found = state.assets.find((item) => item.id === id);
        if (!found) return null;
        const filePath = ensureInsideDir(assetsDir, found.fileName);
        try {
          const buf = await readFile(filePath);
          return { bytes: new Uint8Array(buf), mimeType: found.mimeType, fileName: found.fileName };
        } catch {
          return null;
        }
      });
    },

    async commit(payload: CommitPayload): Promise<CommitResponse> {
      return withLock(async () => {
        const current = await loadDiskUnlocked();
        if (current.revision !== payload.baseRevision) {
          return { ok: false, conflict: true, currentRevision: current.revision };
        }

        if (payload.cleared) {
          await rm(assetsDir, { recursive: true, force: true }).catch(() => undefined);
          await rm(join(dataDir, 'drafts'), { recursive: true, force: true }).catch(() => undefined);
          await rm(join(dataDir, 'published'), { recursive: true, force: true }).catch(() => undefined);
          await unlink(join(dataDir, 'ideas.md')).catch(() => undefined);
          await mkdir(assetsDir, { recursive: true });
        }

        for (const removedId of payload.deletedAssetIds) {
          const oldMeta = current.assets.find((a) => a.id === removedId);
          if (oldMeta) {
            const target = ensureInsideDir(assetsDir, oldMeta.fileName);
            await unlink(target).catch(() => undefined);
          }
        }

        await mkdir(assetsDir, { recursive: true });
        for (const added of payload.addedAssets) {
          const target = ensureInsideDir(assetsDir, added.fileName);
          const bytes = Buffer.from(added.dataBase64, 'base64');
          await writeFile(target, bytes);
        }

        const nextRevision = current.revision + 1;
        const next: DiskWorkspaceState = {
          format: 'x-batch-local-files',
          version: 1,
          revision: nextRevision,
          updatedAt: new Date().toISOString(),
          drafts: payload.nextState.drafts,
          assets: payload.nextState.assets,
          publications: payload.nextState.publications,
          materials: payload.nextState.materials,
          topics: payload.nextState.topics,
          topicMaterials: payload.nextState.topicMaterials,
          outbox: payload.nextState.outbox,
          conflicts: payload.nextState.conflicts,
          meta: payload.nextState.meta,
        };

        await writeDiskUnlocked(current, next);
        return { ok: true, revision: nextRevision };
      });
    },

    async flush() {
      await withLock(async () => undefined);
    },
  };
}
