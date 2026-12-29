import { parseTechTwitter, X_URL } from './trendSource';
import type { DiscoverCandidate } from './discover';
import { normalizeMaterialUrl } from './materials';
import { xPostId } from './fxTwitter';
import type { Material } from '../types';
import { dateMeta, inferTopic, safeHttpUrl } from './risingFeeds';

const SOURCES = ['X', 'Bluesky', 'HN'] as const;
export type TrendSource = typeof SOURCES[number];
export interface TrendRow {
  id: string;
  title: string;
  rank: number;
  description?: string;
  volume?: number;
  comments?: number;
  previousRank?: number;
  previousVolume?: number;
  previousComments?: number;
  postId?: string;
  postHandle?: string;
  postAuthorName?: string;
  postArticleTitle?: string;
  postText?: string;
  postLikes?: number;
  postViews?: number;
  postReposts?: number;
  postBookmarks?: number;
  postPublishedAt?: string;
  feedPath?: string;
  url?: string;
  author?: string;
  publishedAt?: string;
}
export interface TrendFeed {
  sampledAt: string;
  previousAt?: string;
  stale?: boolean;
  partial?: boolean;
  previousPartial?: boolean;
  items: TrendRow[];
}
export interface TrendSnapshot {
  version: 1;
  generatedAt: string;
  feeds: Partial<Record<TrendSource, TrendFeed>>;
}

const HOUR = 3_600_000;
const validNumber = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const time = (at: string) => new Date(at).toLocaleString('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});

function compactCount(n: number): string {
  if (n >= 100_000) return `${(n / 10_000).toFixed(0)}万`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1).replace(/\.0$/, '')}万`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

function firstPostHeadline(raw: string): string {
  const cleaned = raw
    .replace(/https?:\/\/t\.co\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const sentence = cleaned.split(/(?:[。！？\n]|(?:\.\s+))/)[0]?.trim() || cleaned;
  return (sentence.length >= 12 ? sentence : cleaned).slice(0, 72);
}

function trendLinks(source: TrendSource, row: TrendRow) {
  const query = encodeURIComponent(row.title);
  const relatedSources: NonNullable<DiscoverCandidate['relatedSources']> = [];
  if (source === 'X') {
    const handle = typeof row.postHandle === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(row.postHandle) ? row.postHandle : '';
    const postAuthor = handle ? `@${handle}` : 'Tech Twitter';
    if (typeof row.postId === 'string' && /^\d{1,20}$/.test(row.postId)) {
      relatedSources.push({
        source,
        author: postAuthor,
        title: row.postArticleTitle ? 'X 原文长文' : handle ? '样本原帖' : '样本中最近的原帖',
        url: `https://x.com/${handle || 'i'}/status/${row.postId}`,
      });
    }
    relatedSources.push({ source, author: 'Tech Twitter', title: '查看科技圈样本榜', url: 'https://www.techtwitter.com/twitter-trending' });
    return { url: 'https://x.com/search?q=' + query, author: postAuthor, relatedSources };
  }
  if (source === 'Bluesky') {
    if (typeof row.feedPath === 'string' && /^\/profile\/[\w.:-]+\/feed\/[\w.-]+$/.test(row.feedPath)) {
      relatedSources.push({ source, author: 'Bluesky', title: '话题动态', url: 'https://bsky.app' + row.feedPath });
    }
    return { url: 'https://bsky.app/search?q=' + query, author: 'Bluesky', relatedSources };
  }
  const thread = 'https://news.ycombinator.com/item?id=' + row.id;
  const url = safeHttpUrl(row.url) || thread;
  const author = typeof row.author === 'string' && row.author.trim() ? row.author : 'Hacker News';
  if (url !== thread) relatedSources.push({ source, author, title: 'HN 讨论区', url: thread });
  return { url, author, relatedSources };
}

function toCandidate(source: TrendSource, feed: TrendFeed, row: TrendRow, now: Date): DiscoverCandidate | undefined {
  if (!row || typeof row.id !== 'string' || !row.id || typeof row.title !== 'string' || !row.title.trim()
    || !validNumber(row.rank) || row.rank < 1 || row.rank > 50
    || (source === 'HN' && !/^\d+$/.test(row.id))
    || (source !== 'Bluesky' && !validNumber(row.volume))) return;
  const effectiveTime = source === 'HN' && row.publishedAt
    ? row.publishedAt
    : source === 'X' && row.postPublishedAt
      ? row.postPublishedAt
      : feed.sampledAt;
  const timing = dateMeta(new Date(effectiveTime), now) ?? dateMeta(new Date(feed.sampledAt), now);
  if (!timing) return;
  const { url, author, relatedSources } = trendLinks(source, row);
  const id = source === 'HN' ? 'hn-' + row.id : 'trend-' + source + '-' + encodeURIComponent(row.id);
  const interval = (Date.parse(feed.sampledAt) - Date.parse(feed.previousAt ?? '')) / HOUR;
  const compare = !feed.stale && interval >= 0.5 && interval <= 6;
  const matched = compare && validNumber(row.previousRank) && row.previousRank > 0;
  const gain = matched ? Number(row.previousRank) - row.rank : 0;
  const delta = matched && validNumber(row.volume) && validNumber(row.previousVolume) ? row.volume - row.previousVolume : 0;
  const comments = matched && validNumber(row.comments) && validNumber(row.previousComments) ? row.comments - row.previousComments : 0;
  const changes: string[] = [];
  if (gain) changes.push(gain > 0 ? `↑${gain} 位` : `↓${-gain} 位`);
  if (delta) changes.push(`${delta > 0 ? '+' : ''}${delta} ${source === 'HN' ? '分' : '帖'}`);
  if (comments) changes.push(`${comments > 0 ? '+' : ''}${comments} 评`);
  const badge = feed.stale ? '上次快照' : !compare ? '首采' : !matched
    ? feed.previousPartial ? '暂无对照' : '新入榜'
    : changes.find(change => /^[↑+]/.test(change)) || changes[0] || '持平';

  const articleTitle = source === 'X' && typeof row.postArticleTitle === 'string' ? row.postArticleTitle.trim() : '';
  const postText = source === 'X' && typeof row.postText === 'string' ? row.postText.trim() : '';
  const hasPostPreview = source === 'X' && Boolean(articleTitle || postText);
  const postLikes = validNumber(row.postLikes) ? row.postLikes : 0;
  const postViews = validNumber(row.postViews) ? row.postViews : 0;
  const postBookmarks = validNumber(row.postBookmarks) ? row.postBookmarks : 0;
  const metrics = [
    postLikes > 0 ? `${compactCount(postLikes)} 赞` : '',
    postViews > 0 ? `${compactCount(postViews)} 浏览` : '',
    postBookmarks > 0 ? `${compactCount(postBookmarks)} 收藏` : '',
  ].filter(Boolean);

  const summary = source === 'X'
    ? (hasPostPreview ? (postText || articleTitle) : `X 科技圈样本第 ${row.rank} · 近 24 小时 ${row.volume} 帖`)
    : source === 'HN' ? `HN 热门第 ${row.rank} · ${row.volume} 分 · ${row.comments ?? 0} 评`
    : `Bluesky 热门列表第 ${row.rank}`;
  const detail = matched ? `对比 ${time(feed.previousAt!)}，${changes.join('，') || '持平'}` : badge;
  // Normalize by actual elapsed time. A first observation only gets a position score.
  const change = matched ? (Math.max(0, gain) * 5 + Math.log2(1 + Math.max(0, delta) + Math.max(0, comments)) * 7) * 2 / interval : 0;
  const postBonus = hasPostPreview
    ? Math.min(25, Math.round(Math.log2(1 + postLikes + postBookmarks * 2) * 2.5)) + (articleTitle ? 12 : 0)
    : 0;
  const risingScore = feed.stale ? 0 : Math.round(51 - row.rank + Math.min(180, change) + (badge === '新入榜' ? 18 : 0) + postBonus);
  const topicTag = inferTopic([row.title, articleTitle, postText].filter(Boolean).join(' '));
  const headline = hasPostPreview ? (articleTitle || firstPostHeadline(postText)) : '';
  const displayTitle = hasPostPreview
    ? (articleTitle ? `${articleTitle}（X 长文 · ${row.title}）` : `${row.title} · ${author}：${headline}`)
    : row.title;
  const shortTitle = hasPostPreview
    ? (articleTitle ? `X 长文 · ${articleTitle}` : `${author}：${headline}`).slice(0, 64)
    : row.title.slice(0, 64);
  const excerpt = hasPostPreview
    ? [
        postText || articleTitle,
        `X 科技圈 #${row.rank}「${row.title}」` + (metrics.length ? ` · ${metrics.join(' · ')}` : ` · 近 24 小时 ${row.volume} 帖`),
        detail !== '首采' ? detail : '',
      ].filter(Boolean).join(' · ')
    : [summary, `采样于 ${time(feed.sampledAt)} · ${detail}`,
        source === 'Bluesky' && typeof row.description === 'string' && row.description,
        source === 'X' && 'Tech Twitter 跟踪账号的滚动样本，不能代表 X 全站热搜或单条推文曝光。'].filter(Boolean).join('。');
  const velocityLabel = hasPostPreview && postLikes > 0 && (badge === '首采' || badge === '持平')
    ? `♥ ${compactCount(postLikes)} 赞`
    : badge === '首采' ? `首采 #${row.rank}` : badge;

  return {
    id, eventId: id, source, title: displayTitle, shortTitle,
    author, summary, url, normalizedUrl: normalizeMaterialUrl(url), relatedSources,
    excerpt,
    bucket: topicTag === 'AI 编程' ? 'coding_tools' : 'ai_hot',
    topicTag, channels: source === 'X' ? ['AI 热点', 'X 社区'] : ['AI 热点'],
    category: 'link', artKind: source === 'X' ? 'x_post' : 'code',
    query: row.title.slice(0, 80), angle: '先核对原始讨论和发布时间，再挑一条最有争议的说法做实测。',
    fetchedAt: feed.sampledAt, publishedAt: timing.publishedAt, dayGroup: timing.dayGroup,
    publishedLabel: source === 'HN' || (source === 'X' && row.postPublishedAt) ? timing.publishedLabel : `${timing.publishedLabel}采样`,
    risingScore, velocityLabel,
  };
}

// A topic URL can outlive many different sample posts. Keep the first saved
// topic intact. If today's post differs, give it a separate material key and
// retain the search link as a reference. No saved content is migrated.
export function separateTrendSamples(items: DiscoverCandidate[], materials: Material[]) {
  const topics = new Map<string, Material>();
  const direct = new Map<string, Material>();
  for (const material of materials) {
    if (material.deletedAt) continue;
    const id = xPostId(material.url);
    if (id) direct.set(id, material);
    else if (material.normalizedUrl) topics.set(material.normalizedUrl, material);
  }
  return items.map(item => {
    if (item.source !== 'X' || !item.id.startsWith('trend-X-')) return item;
    const sample = item.relatedSources?.find(s => s.source === 'X' && xPostId(s.url));
    if (!sample) return item;
    const id = xPostId(sample.url)!;
    const old = topics.get(item.normalizedUrl);
    const previous = old?.article?.xPost?.id || old?.relatedSources?.filter(s => s.source === 'X').map(s => xPostId(s.url)).find(Boolean);
    const saved = direct.get(id);
    if (previous === id || (!old && !saved)) return item;
    const url = saved?.url || sample.url;
    return {
      ...item, id: item.id + '-sample-' + id, url, normalizedUrl: normalizeMaterialUrl(url),
      relatedSources: [...(item.relatedSources || []), { source: 'X', author: item.author, title: '话题搜索', url: item.url }],
    };
  });
}

function usable(feed: TrendFeed | undefined, now: Date): feed is TrendFeed {
  const age = now.getTime() - Date.parse(feed?.sampledAt ?? '');
  return !!feed && Array.isArray(feed.items) && age >= -300_000 && age <= 6 * HOUR;
}

function validateSnapshot(snapshot: TrendSnapshot) {
  if (snapshot?.version !== 1 || !snapshot.feeds || !Number.isFinite(Date.parse(snapshot.generatedAt))) {
    throw new Error('上升榜数据格式异常');
  }
  return snapshot;
}

export function parseTrendSnapshot(snapshot: TrendSnapshot, now = new Date()) {
  validateSnapshot(snapshot);
  const candidates: DiscoverCandidate[] = [];
  const report: string[] = [];
  const warnings: string[] = [];
  for (const source of SOURCES) {
    const feed = snapshot.feeds[source];
    if (!usable(feed, now)) {
      const sampled = snapshot.feeds[source]?.sampledAt;
      const valid = sampled && Number.isFinite(Date.parse(sampled));
      warnings.push(source + (valid ? ' 已过期（上次采样 ' + time(sampled) + '）' : ' 暂不可用'));
      continue;
    }
    if (feed.stale || feed.partial) warnings.push(source + (feed.stale ? ' 沿用上次采样' : ' 部分缺失'));
    const rows = feed.items.slice(0, 50).map(item => toCandidate(source, feed, item, now))
      .filter((item): item is DiscoverCandidate => Boolean(item));
    report.push(source + ' ' + rows.length);
    candidates.push(...rows);
  }
  return {
    candidates: candidates.sort((a, b) => b.risingScore! - a.risingScore!),
    fetchedAt: snapshot.generatedAt, note: report.join(' · '), warning: warnings.join('，') || undefined,
  };
}

export async function loadTrendSnapshot(now: Date) {
  const customUrl = import.meta.env.VITE_TRENDS_URL;
  if (customUrl) return parseTrendSnapshot(await readSnapshot(customUrl), now);

  const raw = 'https://raw.githubusercontent.com/xiaoxiaowen610/xBatch/trend-data/rising.json';
  const api = 'https://api.github.com/repos/xiaoxiaowen610/xBatch/contents/rising.json?ref=trend-data';
  // A cached raw file can return HTTP 200 long after the schedule has advanced.
  let snapshot = await readSnapshot(raw).catch(() => undefined);
  if (snapshot && usable(snapshot.feeds.X, now) && !snapshot.feeds.X.stale) return parseTrendSnapshot(snapshot, now);
  const latest = await readSnapshot(api, { Accept: 'application/vnd.github.raw+json' }).catch(() => undefined);
  if (latest && (!snapshot || Date.parse(latest.generatedAt) > Date.parse(snapshot.generatedAt))) snapshot = latest;

  // A delayed scheduled run affects every copy of the file. Ask the same public
  // X source for a timestamped sample. No baseline means no growth claim.
  const last = snapshot?.feeds.X;
  if (!usable(last, now) || last.stale) {
    const X = await readLiveX(now).catch(() => undefined);
    if (X && (!usable(last, now) || Date.parse(X.sampledAt) > Date.parse(last.sampledAt))) {
      const result = parseTrendSnapshot({
        version: 1, generatedAt: now.toISOString(), feeds: { ...snapshot?.feeds, X },
      }, now);
      result.note += ' · X 补采于 ' + time(X.sampledAt);
      return result;
    }
  }
  if (!snapshot) throw new Error('暂时无法读取上升榜，请检查网络后重试。');
  return parseTrendSnapshot(snapshot, now);
}

async function readLiveX(now: Date) {
  const response = await fetch(X_URL, {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    cache: 'no-store', signal: AbortSignal.timeout(4000),
  });
  if (response.ok) return parseTechTwitter(await response.json(), now.toISOString(), true);
}

async function readSnapshot(url: string, headers?: HeadersInit): Promise<TrendSnapshot> {
  const response = await fetch(url, { headers, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('暂时无法读取上升榜（HTTP ' + response.status + '）');
  return validateSnapshot(await response.json());
}
