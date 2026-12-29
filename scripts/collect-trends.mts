// Node 24, no npm install or credentials required. Only the named JSON file is read/written.
import { readFile, rename, writeFile } from 'node:fs/promises';
import { clean, count, key, mergeTechTwitterFeeds, parseTechTwitter, relevant, X_GROWTH_URL, X_URL } from '../src/lib/trendSource.ts';
import { publicGet } from '../src/lib/publicGet.ts';
import type { TrendFeed, TrendRow, TrendSnapshot, TrendSource } from '../src/lib/trendSnapshot.ts';

const BSKY_URL = 'https://public.api.bsky.app/xrpc/app.bsky.unspecced.getTrendingTopics?limit=25';
const HN = 'https://hacker-news.firebaseio.com/v0';
const FXTWITTER_THREAD = 'https://api.fxtwitter.com/2/thread/';
const HANDLE = /^[A-Za-z0-9_]{1,15}$/;
const HOUR = 3_600_000;

async function json<T>(url: string, request: typeof fetch): Promise<T> {
  const init = {
    headers: { Accept: 'application/json', 'User-Agent': 'xBatch/1.0 (+https://github.com/xiaoxiaowen610/xBatch)' },
    redirect: 'error' as const,
    signal: AbortSignal.timeout(8000),
  };
  // Retry the three feed indexes once, never fan out another 50 HN lookups.
  const response = url.includes('/item/') ? await request(url, init)
    : await publicGet(url, init, { request, retryNetwork: true });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

type PostEnrichment = Pick<
  TrendRow,
  'postHandle' | 'postAuthorName' | 'postArticleTitle' | 'postText' | 'postLikes' | 'postViews' | 'postReposts' | 'postBookmarks' | 'postPublishedAt'
>;

function parseFxThread(raw: unknown, postId: string): PostEnrichment | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const status = (raw as { status?: Record<string, unknown> }).status;
  if (!status || typeof status !== 'object' || status.id !== postId) return undefined;
  const author = status.author && typeof status.author === 'object' ? status.author as Record<string, unknown> : undefined;
  const handle = typeof author?.screen_name === 'string' && HANDLE.test(author.screen_name) ? author.screen_name : '';
  if (!handle) return undefined;
  const authorName = clean(author?.name).slice(0, 80) || undefined;
  const article = status.article && typeof status.article === 'object' ? status.article as Record<string, unknown> : undefined;
  const articleTitle = clean(article?.title).slice(0, 160) || undefined;
  const rawBody = typeof article?.preview_text === 'string' && article.preview_text.trim()
    ? article.preview_text
    : typeof status.text === 'string'
      ? status.text
      : '';
  const postText = rawBody.replace(/\s+/g, ' ').trim().slice(0, 320) || undefined;
  if (!articleTitle && !postText) return undefined;
  const ts = count(status.created_timestamp) ? status.created_timestamp * 1000 : Date.parse(String(status.created_at ?? ''));
  const postPublishedAt = Number.isFinite(ts) ? new Date(ts).toISOString() : undefined;
  return {
    postHandle: handle,
    ...(authorName ? { postAuthorName: authorName } : {}),
    ...(articleTitle ? { postArticleTitle: articleTitle } : {}),
    ...(postText ? { postText } : {}),
    ...(count(status.likes) ? { postLikes: status.likes } : {}),
    ...(count(status.views) ? { postViews: status.views } : {}),
    ...(count(status.reposts) ? { postReposts: status.reposts } : {}),
    ...(count(status.bookmarks) ? { postBookmarks: status.bookmarks } : {}),
    ...(postPublishedAt ? { postPublishedAt } : {}),
  };
}

async function enrichXPosts(feed: TrendFeed, request: typeof fetch): Promise<TrendFeed> {
  const uniqueIds = [...new Set(feed.items.map(row => row.postId).filter((id): id is string => Boolean(id)))].slice(0, 30);
  if (!uniqueIds.length) return feed;
  const enriched = new Map<string, PostEnrichment>();
  let next = 0;
  async function worker() {
    while (next < uniqueIds.length) {
      const postId = uniqueIds[next++];
      try {
        const res = await request(FXTWITTER_THREAD + postId, {
          headers: { Accept: 'application/json', 'User-Agent': 'xBatch/1.0 (+https://github.com/xiaoxiaowen610/xBatch)' },
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) continue;
        const parsed = parseFxThread(await res.json(), postId);
        if (parsed) enriched.set(postId, parsed);
      } catch { /* Individual post preview failures never drop the trend row. */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, uniqueIds.length) }, worker));
  if (!enriched.size) return feed;
  return {
    ...feed,
    items: feed.items.map(row => (row.postId && enriched.has(row.postId) ? { ...row, ...enriched.get(row.postId) } : row)),
  };
}

async function xFeed(request: typeof fetch, now: string): Promise<TrendFeed> {
  const [volumeRes, growthRes] = await Promise.allSettled([
    json(X_URL, request).then(raw => parseTechTwitter(raw, now)),
    json(X_GROWTH_URL, request).then(raw => parseTechTwitter(raw, now)),
  ]);
  if (volumeRes.status === 'rejected') throw volumeRes.reason;
  const merged = mergeTechTwitterFeeds(volumeRes.value, growthRes.status === 'fulfilled' ? growthRes.value : undefined);
  return enrichXPosts(merged, request);
}

async function blueskyFeed(request: typeof fetch, sampledAt: string): Promise<TrendFeed> {
  const data = await json<{ topics: { topic?: string; displayName?: string; description?: string; link?: string }[] }>(BSKY_URL, request);
  if (!Array.isArray(data?.topics) || (data.topics.length && !data.topics.some(t => clean(t?.topic) || clean(t?.displayName))))
    throw new Error('Invalid Bluesky topics');
  const items: TrendRow[] = [];
  data.topics.slice(0, 25).forEach((topic, i) => {
    const title = clean(topic?.displayName) || clean(topic?.topic);
    const description = clean(topic?.description);
    if (!title || !relevant(title + ' ' + description)) return;
    items.push({ id: key(clean(topic.topic) || title), title, description, rank: i + 1, feedPath: clean(topic.link) });
  });
  return { sampledAt, items };
}

interface Story {
  id: number; type: string; dead?: boolean; deleted?: boolean;
  title?: string; score?: number; descendants?: number; time?: number; by?: string; url?: string;
}

async function hnFeed(request: typeof fetch, sampledAt: string): Promise<TrendFeed> {
  const top = await json<number[]>(HN + '/topstories.json', request);
  if (!Array.isArray(top) || !top.length || !top.slice(0, 50).every(id => count(id) && id > 0))
    throw new Error('Invalid HN topstories');
  const ids = top.slice(0, 50);
  const items: TrendRow[] = [];
  let failures = 0;
  // Preserve the original positions, including non-tech stories and unavailable items.
  let next = 0;
  async function worker() {
    while (next < ids.length) {
      const index = next++;
      const id = ids[index];
      try {
        const story = await json<Story>(`${HN}/item/${id}.json`, request);
        if (story?.id !== id) { failures++; continue; }
        if (story.deleted || story.dead || story.type !== 'story') continue;
        const title = clean(story.title);
        if (!title || !count(story.score)) { failures++; continue; }
        if (!relevant(title)) continue;
        items.push({ id: String(id), title, rank: index + 1, volume: story.score,
          comments: count(story.descendants) ? story.descendants : 0,
          author: clean(story.by), url: typeof story.url === 'string' && story.url.length <= 2048 ? story.url : undefined,
          publishedAt: count(story.time) ? new Date(story.time * 1000).toISOString() : undefined });
      } catch { failures++; }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  if (failures >= ids.length / 2) throw new Error('HN item responses unavailable');
  return { sampledAt, items: items.sort((a, b) => a.rank - b.rank), partial: failures > 0 || undefined };
}

function preservePostPreview(item: TrendRow, last?: TrendRow): TrendRow {
  if (!last || !item.postId || item.postId !== last.postId || item.postText || item.postArticleTitle) return item;
  return {
    ...item,
    ...(last.postHandle ? { postHandle: last.postHandle } : {}),
    ...(last.postAuthorName ? { postAuthorName: last.postAuthorName } : {}),
    ...(last.postArticleTitle ? { postArticleTitle: last.postArticleTitle } : {}),
    ...(last.postText ? { postText: last.postText } : {}),
    ...(last.postLikes !== undefined ? { postLikes: last.postLikes } : {}),
    ...(last.postViews !== undefined ? { postViews: last.postViews } : {}),
    ...(last.postReposts !== undefined ? { postReposts: last.postReposts } : {}),
    ...(last.postBookmarks !== undefined ? { postBookmarks: last.postBookmarks } : {}),
    ...(last.postPublishedAt ? { postPublishedAt: last.postPublishedAt } : {}),
  };
}

function compare(feed: TrendFeed, previous?: TrendFeed): TrendFeed {
  const age = Date.parse(feed.sampledAt) - Date.parse(previous?.sampledAt ?? '');
  if (previous && age < 0) return { ...previous, stale: true };
  // A manual rerun or an unchanged upstream timestamp is not a new comparison.
  if (previous && age >= 0 && age < HOUR / 2 && !previous.partial) {
    const prevByPost = new Map(previous.items.filter(r => r.postId).map(r => [r.postId!, r]));
    const hasNewEnrichment = feed.items.some(item => (item.postText || item.postArticleTitle) && (!item.postId || !prevByPost.get(item.postId)?.postText));
    if (!hasNewEnrichment) return { ...previous, stale: false };
  }
  const comparable = previous && age >= HOUR / 2 && age <= 6 * HOUR;
  const previousItems = new Map(previous ? previous.items.map(item => [item.id, item]) : []);
  const seen = new Set<string>();
  const items = feed.items.filter(item => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  }).map(item => {
    const last = previousItems.get(item.id);
    const merged = preservePostPreview(item, last);
    if (!comparable || !last) return merged;
    return { ...merged, previousRank: last.rank, previousVolume: last.volume, previousComments: last.comments };
  });
  return { ...feed, items, previousAt: comparable ? previous.sampledAt : undefined,
    previousPartial: comparable && previous.partial ? true : undefined };
}

export async function collectTrends(previous?: TrendSnapshot, request = fetch, now = new Date()): Promise<TrendSnapshot> {
  const generatedAt = now.toISOString();
  const feeds: TrendSnapshot['feeds'] = {};
  const sources = { X: xFeed, Bluesky: blueskyFeed, HN: hnFeed };
  const keys = Object.keys(sources) as TrendSource[];
  const results = await Promise.allSettled(keys.map(source => sources[source](request, generatedAt)));
  if (import.meta.main) results.forEach((result, index) => {
    if (result.status === 'rejected') console.warn(keys[index], '采集失败', result.reason?.message || 'unknown');
  });
  if (results.every(r => r.status === 'rejected')) throw new Error('All trend sources failed. Keeping the last snapshot.');
  results.forEach((result, index) => {
    const source = keys[index];
    const prior = previous?.version === 1 ? previous.feeds?.[source] : undefined;
    // Cached snapshots can predate the current topic filters.
    const last = prior && { ...prior, items: prior.items.filter(row => relevant(row.title + ' ' + (row.description || ''))) };
    if (result.status === 'fulfilled') {
      feeds[source] = compare(result.value, last);
    } else if (last && now.getTime() - Date.parse(last.sampledAt) <= 6 * HOUR) {
      feeds[source] = { ...last, stale: true };
    }
  });
  return { version: 1, generatedAt, feeds };
}

if (import.meta.main) {
  const file = process.argv[2] || 'public/rising.json';
  let previous: TrendSnapshot | undefined;
  try {
    previous = JSON.parse(await readFile(file, 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  const snapshot = await collectTrends(previous);
  for (const source of ['X', 'Bluesky', 'HN'] as const) {
    const feed = snapshot.feeds[source];
    console.log(source, !feed ? 'unavailable' : feed.stale ? 'cached' : feed.partial ? 'partial' : 'ok',
      feed?.items.length ?? 0, feed?.sampledAt ?? '-');
  }
  await writeFile(file + '.tmp', JSON.stringify(snapshot, null, 2) + '\n');
  await rename(file + '.tmp', file);
}
