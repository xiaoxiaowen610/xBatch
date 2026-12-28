import type { DiscoverCandidate } from './discover';
import { normalizeMaterialUrl } from './materials';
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

function trendLinks(source: TrendSource, row: TrendRow) {
  const query = encodeURIComponent(row.title);
  const relatedSources: NonNullable<DiscoverCandidate['relatedSources']> = [];
  if (source === 'X') {
    if (typeof row.postId === 'string' && /^\d{1,20}$/.test(row.postId)) {
      relatedSources.push({ source, author: 'Tech Twitter', title: '样本中最近的原帖', url: 'https://x.com/i/status/' + row.postId });
    }
    relatedSources.push({ source, author: 'Tech Twitter', title: '查看科技圈样本榜', url: 'https://www.techtwitter.com/twitter-trending' });
    return { url: 'https://x.com/search?q=' + query, author: 'Tech Twitter', relatedSources };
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
  const timing = dateMeta(new Date(source === 'HN' && row.publishedAt ? row.publishedAt : feed.sampledAt), now);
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
  const summary = source === 'X' ? `X 科技圈样本第 ${row.rank} · 近 24 小时 ${row.volume} 帖`
    : source === 'HN' ? `HN 热门第 ${row.rank} · ${row.volume} 分 · ${row.comments ?? 0} 评`
    : `Bluesky 热门列表第 ${row.rank}`;
  const detail = matched ? `对比 ${time(feed.previousAt!)}，${changes.join('，') || '持平'}` : badge;
  // Normalize by actual elapsed time. A first observation only gets a position score.
  const change = matched ? (Math.max(0, gain) * 5 + Math.log2(1 + Math.max(0, delta) + Math.max(0, comments)) * 7) * 2 / interval : 0;
  const risingScore = feed.stale ? 0 : Math.round(51 - row.rank + Math.min(180, change) + (badge === '新入榜' ? 18 : 0));
  const topicTag = inferTopic(row.title);
  return {
    id, eventId: id, source, title: row.title, shortTitle: row.title.slice(0, 64),
    author, summary, url, normalizedUrl: normalizeMaterialUrl(url), relatedSources,
    excerpt: [summary, `采样于 ${time(feed.sampledAt)} · ${detail}`,
      source === 'Bluesky' && typeof row.description === 'string' && row.description,
      source === 'X' && 'Tech Twitter 跟踪账号的滚动样本，不能代表 X 全站热搜或单条推文曝光。'].filter(Boolean).join('。'),
    bucket: topicTag === 'AI 编程' ? 'coding_tools' : 'ai_hot',
    topicTag, channels: source === 'X' ? ['AI 热点', 'X 社区'] : ['AI 热点'],
    category: 'link', artKind: source === 'X' ? 'x_post' : 'code',
    query: row.title.slice(0, 80), angle: '先核对原始讨论和发布时间，再挑一条最有争议的说法做实测。',
    fetchedAt: feed.sampledAt, publishedAt: timing.publishedAt, dayGroup: timing.dayGroup,
    publishedLabel: source === 'HN' ? timing.publishedLabel : `${timing.publishedLabel}采样`,
    risingScore, velocityLabel: badge === '首采' ? `首采 #${row.rank}` : badge,
  };
}

export function parseTrendSnapshot(snapshot: TrendSnapshot, now = new Date()) {
  if (snapshot?.version !== 1 || !snapshot.feeds || !Number.isFinite(Date.parse(snapshot.generatedAt))) {
    throw new Error('上升榜数据格式异常');
  }
  const candidates: DiscoverCandidate[] = [];
  const report: string[] = [];
  const warnings: string[] = [];
  for (const source of SOURCES) {
    const feed = snapshot.feeds[source];
    const age = now.getTime() - Date.parse(feed?.sampledAt ?? '');
    if (!feed || !Array.isArray(feed.items) || !Number.isFinite(age) || age < -300_000 || age > 6 * HOUR) {
      warnings.push(source + (feed ? ' 已过期' : ' 暂不可用'));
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
  const url = customUrl || 'https://raw.githubusercontent.com/xiaoxiaowen610/xBatch/trend-data/rising.json';
  try {
    return await readSnapshot(url, now);
  } catch (error) {
    if (customUrl) throw error;
    return readSnapshot('https://api.github.com/repos/xiaoxiaowen610/xBatch/contents/rising.json?ref=trend-data', now,
      { Accept: 'application/vnd.github.raw+json' });
  }
}

async function readSnapshot(url: string, now: Date, headers?: HeadersInit) {
  const response = await fetch(url, { headers, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`暂时无法读取上升榜（HTTP ${response.status}）`);
  return parseTrendSnapshot(await response.json(), now);
}
