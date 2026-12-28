// Node 24, no npm install or credentials required. Only the named JSON file is read/written.
import { readFile, rename, writeFile } from 'node:fs/promises';
import { isCreatorTopic } from '../src/lib/recommendationProfile.ts';
import type { TrendFeed, TrendRow, TrendSnapshot, TrendSource } from '../src/lib/trendSnapshot.ts';

const X_URL = 'https://www.techtwitter.com/api/trends/now?window=24h&limit=50&sort=volume';
const BSKY_URL = 'https://public.api.bsky.app/xrpc/app.bsky.unspecced.getTrendingTopics?limit=25';
const HN = 'https://hacker-news.firebaseio.com/v0';
const TOPICS = /\b(?:ai|artificial intelligence|machine learning|deep learning|genai|llms?|gpt\d*|chatgpt|openai|xai|anthropic|claude|codex|gemini|grok|deepseek|qwen|llama|mistral|perplexity|ollama|hugging ?face|agentic|aiagents?|mcp|midjourney|sora|comfyui|cursor|copilot|vibe coding|open[ -]?source|github|coding|programming|developer tools?|javascript|typescript|reactjs|python|rustlang|node\.js|linux|postgres(?:ql)?|sqlite|docker|vercel|cloudflare|saas|gpus?|nvidia|chips?|semiconductors?|robotics|apple|microsoft|google|android|iphone|spacex|cybersecurity)\b|人工智能|大模型|智能体|开源|编程|芯片|机器人|深度学习/i;
const clean = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
const relevant = (text: string) => TOPICS.test(text) || isCreatorTopic(text);
const key = (title: string) => title.normalize('NFKC').toLowerCase().replace(/^#/, '');
const count = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const HOUR = 3_600_000;

async function json<T>(url: string, request: typeof fetch): Promise<T> {
  const response = await request(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'xBatch/1.0 (+https://github.com/xiaoxiaowen610/xBatch)' },
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

interface XResponse {
  source: string;
  dataThrough?: string;
  coverage?: { flag: string };
  rows: { entity?: { name?: string }; volume?: number; latest?: { xPostId?: string } }[];
}

async function xFeed(request: typeof fetch, now: string): Promise<TrendFeed> {
  const data = await json<XResponse>(X_URL, request);
  if (data?.source !== 'tracked_graph' || !Array.isArray(data.rows) || data.coverage?.flag === 'suppressed')
    throw new Error('Invalid Tech Twitter response');
  const sampledAt = data.dataThrough || now;
  if (!Number.isFinite(Date.parse(sampledAt)) || Date.parse(sampledAt) > Date.parse(now) + 300_000
    || Date.parse(now) - Date.parse(sampledAt) > 6 * HOUR) throw new Error('Outdated Tech Twitter sample');
  const items: TrendRow[] = [];
  data.rows.slice(0, 50).forEach((row, i) => {
    const title = clean(row?.entity?.name);
    if (!title || !count(row.volume) || !relevant(title)) return;
    const post = row.latest?.xPostId;
    items.push({ id: key(title), title, rank: i + 1, volume: row.volume,
      postId: typeof post === 'string' && /^\d{1,20}$/.test(post) ? post : undefined });
  });
  if (data.rows.length && !data.rows.some(row => clean(row?.entity?.name) && count(row.volume)))
    throw new Error('Missing X entities');
  return { sampledAt, items };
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

function compare(feed: TrendFeed, previous?: TrendFeed): TrendFeed {
  const age = Date.parse(feed.sampledAt) - Date.parse(previous?.sampledAt ?? '');
  if (previous && age < 0) return { ...previous, stale: true };
  // A manual rerun or an unchanged upstream timestamp is not a new comparison.
  if (previous && age >= 0 && age < HOUR / 2 && !previous.partial) return { ...previous, stale: false };
  const comparable = previous && age >= HOUR / 2 && age <= 6 * HOUR;
  const previousItems = new Map(comparable ? previous.items.map(item => [item.id, item]) : []);
  const seen = new Set<string>();
  const items = feed.items.filter(item => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  }).map(item => {
    const last = previousItems.get(item.id);
    return !last ? item : { ...item, previousRank: last.rank, previousVolume: last.volume, previousComments: last.comments };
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
