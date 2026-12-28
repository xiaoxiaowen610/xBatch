import { loadTrendSnapshot } from './trendSnapshot';
import { loadAihot } from './aihot';
import { isBenefitTitle } from './discoverClassification';
import { isMaterialSurge, type DiscoverCandidate, type DiscoverRoute, type DiscoverTopicTag, type QuotaBucket } from './discover';
import { plainText } from './drafts';
import { loadGithubFeed } from './githubFeed';
import { isBenefitExpired, normalizeMaterialUrl } from './materials';
import { loadHackerNewsRising, loadHuggingFaceTrending, loadProductHuntDaily } from './risingFeeds';
import { postKey, type Entries } from './routine';
import type { Draft, Material, Publication } from '../types';

export type SubscriptionSourceId =
  | 'aihot'
  | 'trend_snapshot'
  | 'hacker_news'
  | 'huggingface_trending'
  | 'github_projects'
  | 'product_hunt'
  | 'official_releases'
  | 'official_rss';

export const ALL_SUBSCRIPTION_SOURCE_IDS: SubscriptionSourceId[] = [
  'aihot',
  'trend_snapshot',
  'hacker_news',
  'huggingface_trending',
  'github_projects',
  'product_hunt',
  'official_releases',
  'official_rss',
];

export type IgnoreFeedbackReason = '已写过相近主题' | '缺少实测空间' | '暂不关注该领域';

export const IGNORE_FEEDBACK_REASONS: IgnoreFeedbackReason[] = [
  '已写过相近主题',
  '缺少实测空间',
  '暂不关注该领域',
];

export interface RssFeedEndpoint {
  id: string;
  name: string;
  author: string;
  url: string;
  route?: DiscoverRoute;
}

export const DEFAULT_OFFICIAL_RSS_FEEDS: RssFeedEndpoint[] = [
  // 路线 1：模型与 Agent
  { id: 'rss-openai', name: 'OpenAI News', author: 'OpenAI', url: 'https://openai.com/news/rss.xml', route: 'agent' },
  { id: 'rss-claude', name: 'Claude Blog', author: 'Anthropic', url: 'https://claude.com/blog/rss.xml', route: 'agent' },
  { id: 'rss-google-ai', name: 'Google AI Blog', author: 'Google AI', url: 'https://blog.google/innovation-and-ai/technology/ai/rss/', route: 'agent' },
  { id: 'rss-deepmind', name: 'Google DeepMind', author: 'Google DeepMind', url: 'https://deepmind.google/blog/rss.xml' },
  { id: 'rss-simonw', name: 'Simon Willison', author: 'Simon Willison', url: 'https://simonwillison.net/atom/everything/', route: 'agent' },
  { id: 'rss-hamel', name: 'Hamel Husain', author: 'Hamel Husain', url: 'https://hamel.dev/index.xml', route: 'agent' },
  { id: 'rss-github-ai', name: 'GitHub AI & ML', author: 'GitHub', url: 'https://github.blog/ai-and-ml/feed/', route: 'agent' },
  { id: 'rss-huggingface', name: 'Hugging Face Blog', author: 'Hugging Face', url: 'https://huggingface.co/blog/feed.xml', route: 'agent' },
  { id: 'rss-latent-space', name: 'Latent Space', author: 'Latent Space', url: 'https://www.latent.space/feed', route: 'agent' },
  { id: 'rss-ahead-of-ai', name: 'Ahead of AI', author: 'Sebastian Raschka', url: 'https://magazine.sebastianraschka.com/feed', route: 'agent' },
  // 路线 2：AI 视频
  { id: 'rss-comfy', name: 'ComfyUI Blog', author: 'ComfyUI', url: 'https://blog.comfy.org/feed', route: 'video' },
  // 路线 3：独立开发
  { id: 'rss-replit', name: 'Replit Blog', author: 'Replit', url: 'https://blog.replit.com/feed.xml', route: 'indie' },
  { id: 'rss-vercel', name: 'Vercel Blog', author: 'Vercel', url: 'https://vercel.com/atom', route: 'indie' },
  { id: 'rss-cloudflare-ai', name: 'Cloudflare AI', author: 'Cloudflare', url: 'https://blog.cloudflare.com/tag/ai/rss/', route: 'indie' },
  { id: 'rss-levelsio', name: 'levels.io', author: 'Pieter Levels', url: 'https://levels.io/rss/', route: 'indie' },
  { id: 'rss-ruanyifeng', name: '阮一峰的网络日志', author: '阮一峰', url: 'https://www.ruanyifeng.com/blog/atom.xml', route: 'indie' },
  // 路线 4：内容增长
  { id: 'rss-lenny', name: "Lenny's Newsletter", author: 'Lenny Rachitsky', url: 'https://www.lennysnewsletter.com/feed', route: 'growth' },
];

// 订阅方式和发布者身份独立，个人博客和用户新增的源不自动标成官方。
const OFFICIAL_RSS_IDS = new Set([
  'rss-openai', 'rss-claude', 'rss-google-ai', 'rss-deepmind', 'rss-github-ai', 'rss-huggingface',
  'rss-comfy', 'rss-replit', 'rss-vercel', 'rss-cloudflare-ai',
]);

export function isOfficialRssFeed(id: string): boolean {
  return OFFICIAL_RSS_IDS.has(id);
}

export interface SourceRuntimeState {
  id: SubscriptionSourceId;
  label: string;
  description: string;
  paused: boolean;
  lastFetchedAt?: string;
  lastError?: string;
  note?: string;
  candidates: DiscoverCandidate[];
}

export interface SubscriptionSettings {
  pausedSources: SubscriptionSourceId[];
  blockedAuthors: string[];
  dailyLimit: number;
  personalizedOrder: boolean;
  onlyUnread?: boolean;
  customRssUrls: string[];
  ignoreFeedback: Record<string, { reason: IgnoreFeedbackReason; topicTag: string; createdAt: string }>;
}

export const SUBSCRIPTION_META_KEY = 'discoverSubscriptionSettings';

export function defaultSubscriptionSettings(): SubscriptionSettings {
  return {
    pausedSources: [],
    blockedAuthors: [],
    dailyLimit: 12,
    personalizedOrder: true,
    onlyUnread: false,
    customRssUrls: [],
    ignoreFeedback: {},
  };
}

export function parseSubscriptionSettings(raw?: string): SubscriptionSettings {
  if (!raw) return defaultSubscriptionSettings();
  try {
    const parsed = JSON.parse(raw) as Partial<SubscriptionSettings>;
    const validSources = new Set<SubscriptionSourceId>(ALL_SUBSCRIPTION_SOURCE_IDS);
    const dailyLimit = typeof parsed.dailyLimit === 'number' && Number.isSafeInteger(parsed.dailyLimit)
      ? Math.min(24, Math.max(4, parsed.dailyLimit))
      : 12;
    return {
      pausedSources: Array.isArray(parsed.pausedSources)
        ? parsed.pausedSources.filter((id): id is SubscriptionSourceId => validSources.has(id as SubscriptionSourceId))
        : [],
      blockedAuthors: Array.isArray(parsed.blockedAuthors)
        ? parsed.blockedAuthors.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
        : [],
      dailyLimit,
      personalizedOrder: parsed.personalizedOrder !== false,
      onlyUnread: Boolean(parsed.onlyUnread),
      customRssUrls: Array.isArray(parsed.customRssUrls)
        ? parsed.customRssUrls.filter((u): u is string => typeof u === 'string' && Boolean(safePublicHttpUrl(u)))
        : [],
      ignoreFeedback: parsed.ignoreFeedback && typeof parsed.ignoreFeedback === 'object' && !Array.isArray(parsed.ignoreFeedback)
        ? parsed.ignoreFeedback
        : {},
    };
  } catch {
    return defaultSubscriptionSettings();
  }
}

export function safePublicHttpUrl(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  try {
    const url = new URL(raw.trim());
    if (url.username || url.password || !['https:', 'http:'].includes(url.protocol)) return '';
    return url.href;
  } catch {
    return '';
  }
}

const DAY_MS = 86_400_000;

function computeDayMeta(rawDate: string, now: Date) {
  const date = new Date(rawDate);
  const age = now.getTime() - date.getTime();
  // Reject invalid, future (>1h skew), or >30d old items so stale feeds are never disguised as fresh updates
  if (!Number.isFinite(age) || age < -3_600_000 || age > 30 * DAY_MS) return undefined;
  const days = Math.max(
    0,
    (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
      - Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) / DAY_MS,
  );
  const dayGroup: DiscoverCandidate['dayGroup'] = days === 0 ? '今天' : days === 1 ? '昨天' : days === 2 ? '前天' : '其他日期';
  return {
    dayGroup,
    publishedAt: date.toISOString(),
    publishedLabel: date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
  };
}

function inferTopicFromTitle(title: string): Exclude<DiscoverTopicTag, '全部'> {
  if (/视频|分镜|剪辑|\b(video|sora|veo)\b/i.test(title)) return '视频制作';
  if (/图像|生图|海报|绘图|\b(imagen|image generation)\b/i.test(title)) return '绘图';
  if (/建站|搭建网站|\b(website|vps|saas)\b/i.test(title)) return '建站';
  if (/编程|代码|开发工具|\b(claude code|codex|cursor|sdk|api|cli|mcp|coding)\b/i.test(title)) return 'AI 编程';
  if (/模型|推理|\b(llms?|gemini|gpt|claude|deepseek|qwen)\b/i.test(title)) return '模型';
  if (/写作|长文|博客|\bwriting\b/i.test(title)) return '写作';
  return '效率工具';
}

export function parseSyndicationXml(
  xmlText: string,
  endpoint: RssFeedEndpoint,
  now = new Date(),
  excludePrerelease = true,
): DiscoverCandidate[] {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error(`${endpoint.name} XML 格式无法解析。`);
  }

  const rssItems = Array.from(doc.querySelectorAll('item'));
  const atomEntries = rssItems.length ? [] : Array.from(doc.querySelectorAll('entry'));
  const nodes = rssItems.length ? rssItems : atomEntries;
  const candidates: DiscoverCandidate[] = [];

  for (const node of nodes) {
    const title = (node.querySelector('title')?.textContent || '').trim();
    if (!title) continue;
    if (excludePrerelease && /\b(alpha|beta|rc\d*|nightly|canary|prerelease)\b/i.test(title)) continue;

    let rawLink = '';
    const linkElements = Array.from(node.querySelectorAll('link'));
    for (const el of linkElements) {
      const href = el.getAttribute('href');
      const rel = el.getAttribute('rel');
      if (href && (!rel || rel === 'alternate')) {
        rawLink = href;
        break;
      }
      if (!rawLink && el.textContent?.trim()) {
        rawLink = el.textContent.trim();
      }
    }
    const url = safePublicHttpUrl(rawLink);
    const normalizedUrl = normalizeMaterialUrl(url);
    if (!url || !normalizedUrl) continue;

    const rawDate = (
      node.querySelector('pubDate')?.textContent
      || node.querySelector('published')?.textContent
      || node.querySelector('updated')?.textContent
      || ''
    ).trim();
    const dateMeta = computeDayMeta(rawDate, now);
    if (!dateMeta) continue;

    const rawSummary = (
      node.querySelector('description')?.textContent
      || node.querySelector('summary')?.textContent
      || node.querySelector('content')?.textContent
      || ''
    )
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);

    const topicTag = inferTopicFromTitle(title);
    const official = OFFICIAL_RSS_IDS.has(endpoint.id);
    const benefit = isBenefitTitle(title);
    const prompt = /提示词|\bprompts?\b/i.test(title);
    const tutorial = /教程|入门指南|\b(tutorial|how to|step-by-step)\b/i.test(title);
    const channels: DiscoverCandidate['channels'] = [];
    if (official) channels.push('官方更新');
    if (/(^|\.)(x|twitter)\.com$/i.test(new URL(url).hostname)) channels.push('X 社区');
    if (benefit) channels.push('福利资源');
    if (prompt) channels.push('提示词');
    if (tutorial) channels.push('实用教程');
    const id = `rss-${endpoint.id}-${normalizedUrl.slice(-36).replace(/[^a-z0-9]/gi, '-')}`;
    candidates.push({
      id,
      eventId: id,
      bucket: benefit ? 'benefit' : tutorial || prompt ? 'tutorial_prompt' : topicTag === 'AI 编程' ? 'coding_tools' : 'ai_hot',
      channels,
      title,
      shortTitle: title.slice(0, 42),
      summary: rawSummary || `${endpoint.author} · 点击原文核实细节。`,
      excerpt: rawSummary || `${endpoint.author} · ${dateMeta.publishedLabel}`,
      angle: benefit ? '核实领取资格、地区、续费和截止日，附官方条款。'
        : official ? '核对一手官方公告中的关键变更，结合自己的真实场景做一个最小复现实测。'
          : '提炼作者的观点，对照自己的实测补充条件或反例。',
      query: title.slice(0, 70),
      url,
      normalizedUrl,
      source: 'RSS',
      route: endpoint.route,
      author: endpoint.author,
      category: benefit ? 'benefit' : prompt ? 'prompt' : tutorial ? 'tutorial' : 'link',
      benefit: benefit ? { officialUrl: '', regionAccount: '', costRenewal: '', claimLimit: '', verifiedAt: '', expiresAt: '' } : undefined,
      topicTag,
      ...dateMeta,
      fetchedAt: now.toISOString(),
      artKind: benefit ? 'benefit' : 'code',
    });
    if (candidates.length >= 6) break;
  }

  return candidates;
}

export async function loadOfficialRssFeeds(customUrls: string[] = [], now = new Date()): Promise<DiscoverCandidate[]> {
  const builtinUrlSet = new Set(DEFAULT_OFFICIAL_RSS_FEEDS.map((item) => item.url));
  const customEndpoints: RssFeedEndpoint[] = customUrls
    .map((raw, idx) => {
      const valid = safePublicHttpUrl(raw);
      if (!valid || builtinUrlSet.has(valid)) return null;
      const host = new URL(valid).hostname.replace(/^www\./, '');
      return { id: `custom-${idx}`, name: host, author: host, url: valid };
    })
    .filter((item): item is RssFeedEndpoint => Boolean(item));

  const endpoints = [...DEFAULT_OFFICIAL_RSS_FEEDS, ...customEndpoints];
  const preferLocalProxy =
    typeof window !== 'undefined'
    && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  const results = await Promise.allSettled(
    endpoints.map(async (endpoint) => {
      const fetchViaProxy = () =>
        fetch(`/__xbatch_rss?url=${encodeURIComponent(endpoint.url)}`, {
          headers: { 'X-XBatch-Local': '1' },
          signal: AbortSignal.timeout(10000),
        });
      const fetchDirect = () =>
        fetch(endpoint.url, {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'follow',
          signal: AbortSignal.timeout(8000),
        });

      let response: Response;
      if (preferLocalProxy) {
        response = await fetchViaProxy();
        // Only fall back to direct fetch when the local proxy endpoint is absent (404), avoiding browser CORS errors on upstream timeouts
        if (response.status === 404) response = await fetchDirect();
      } else {
        try {
          response = await fetchDirect();
        } catch {
          response = await fetchViaProxy();
        }
      }
      if (!response.ok) throw new Error(`${endpoint.name} 响应 ${response.status}`);
      const xml = await response.text();
      return parseSyndicationXml(xml, endpoint, now);
    }),
  );

  const feedLists = results
    .filter((res): res is PromiseFulfilledResult<DiscoverCandidate[]> => res.status === 'fulfilled')
    .map((res) => res.value);
  const merged: DiscoverCandidate[] = [];
  const maxLen = Math.max(0, ...feedLists.map((list) => list.length));
  for (let i = 0; i < maxLen; i += 1) {
    for (const list of feedLists) {
      if (list[i]) merged.push(list[i]);
    }
  }

  const rejected = results.find((res) => res.status === 'rejected');
  if (!merged.length && rejected) {
    const reason = rejected.reason instanceof Error ? rejected.reason.message : '请求被拒绝或跨域受限';
    throw new Error(`RSS 暂不可读取（${reason}），可稍后重试或手动导入链接。`);
  }
  return merged;
}

export interface SignalSampleRecord {
  value: number;
  rank?: number;
  count: number;
  unit: '信号' | '星标' | '赞' | '飙升';
  lastSeenAt?: string;
}

export function applyMultiSampleGrowth(
  candidates: DiscoverCandidate[],
  history: Map<string, SignalSampleRecord>,
): DiscoverCandidate[] {
  const nowIso = new Date().toISOString();
  return candidates.map((item) => {
    if (item.signalValue === undefined || !item.signalUnit) return item;
    const key = extractCanonicalEventKey(item);
    const prev = history.get(key) || (item.normalizedUrl ? history.get(item.normalizedUrl) : undefined);
    if (!prev) {
      history.set(key, { value: item.signalValue, rank: item.rank, count: 1, unit: item.signalUnit, lastSeenAt: nowIso });
      return { ...item, growthLabel: undefined };
    }
    const nextCount = prev.count + 1;
    const delta = item.signalValue - prev.value;
    const rankGain = prev.rank && item.rank ? prev.rank - item.rank : 0;
    history.set(key, { value: item.signalValue, rank: item.rank, count: nextCount, unit: item.signalUnit, lastSeenAt: nowIso });
    // T05-02: Only display growth speed after >= 2 samples!
    let growthLabel: string | undefined;
    if (nextCount >= 2) {
      if (rankGain > 0 && delta > 0) growthLabel = `排名 ↑${rankGain} · 较上次+${delta} ${item.signalUnit}`;
      else if (rankGain > 0) growthLabel = `排名 ↑${rankGain}`;
      else if (delta !== 0) growthLabel = `较上次${delta > 0 ? `+${delta}` : delta} ${item.signalUnit}`;
      else growthLabel = `${item.signalUnit}持平`;
    }
    const surgeBoost = Math.max(0, rankGain) * 40 + Math.max(0, delta) * 2;
    const risingScore = item.risingScore !== undefined || surgeBoost > 0
      ? (item.risingScore ?? 0) + surgeBoost
      : undefined;
    return { ...item, growthLabel, ...(risingScore !== undefined ? { risingScore } : {}) };
  });
}

export function extractCanonicalEventKey(candidate: DiscoverCandidate): string {
  const urlsToInspect = [
    candidate.normalizedUrl,
    ...(candidate.relatedSources || []).map((src) => normalizeMaterialUrl(src.url)),
  ].filter(Boolean);

  for (const url of urlsToInspect) {
    const ghRelease = url.match(/^https:\/\/github\.com\/[^/]+\/([^/]+)\/releases\/tag\/(?:rust-)?v?(\d+\.\d+(?:\.\d+)?)/i);
    if (ghRelease) return `release:${ghRelease[1].toLowerCase()}@${ghRelease[2]}`;
    const ghRepo = url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)$/i);
    if (ghRepo) return `repo:${ghRepo[1].toLowerCase()}`;
  }

  const productRelease = candidate.title.match(
    /\b(claude\s*code|codex|cursor|gemini|gpt-\d+(?:\.\d+)?|deepseek|qwen|ollama)\b[^0-9]{0,16}\bv?(\d+\.\d+(?:\.\d+)?)\b/i,
  );
  if (productRelease) {
    return `release:${productRelease[1].toLowerCase().replace(/\s+/g, '-')}@${productRelease[2]}`;
  }

  if (candidate.normalizedUrl) return `url:${candidate.normalizedUrl}`;
  return `evt:${candidate.eventId}`;
}

const SOURCE_PRIORITY: Record<DiscoverCandidate['source'], number> = {
  官方: 6,
  GitHub: 5,
  HuggingFace: 4,
  HN: 3,
  ProductHunt: 3,
  RSS: 3,
  AIHOT: 2,
  X: 1,
  Bluesky: 1,
};

export function aggregateDiscoverEvents(candidates: DiscoverCandidate[]): DiscoverCandidate[] {
  const groups = new Map<string, DiscoverCandidate[]>();
  for (const candidate of candidates) {
    const key = extractCanonicalEventKey(candidate);
    const list = groups.get(key) || [];
    list.push(candidate);
    groups.set(key, list);
  }

  const aggregated: DiscoverCandidate[] = [];
  for (const [eventKey, members] of groups.entries()) {
    if (members.length === 1) {
      aggregated.push(members[0]);
      continue;
    }

    const sorted = [...members].sort(
      (a, b) => SOURCE_PRIORITY[b.source] - SOURCE_PRIORITY[a.source] || (b.heat || 0) - (a.heat || 0),
    );
    const primary = sorted[0];
    const rankedMember = members.find((m) => m.rank !== undefined || m.heat !== undefined);
    const growthMember = members.find((m) => m.growthLabel);
    const velocityMember = members.find((m) => m.velocityLabel);
    const maxRising = members.reduce<number | undefined>(
      (best, m) => (m.risingScore === undefined ? best : best === undefined ? m.risingScore : Math.max(best, m.risingScore)),
      undefined,
    );

    const allChannels = [...new Set(members.flatMap((m) => m.channels))];
    const seenUrls = new Set<string>([primary.normalizedUrl]);
    const relatedSources = [...(primary.relatedSources || [])];
    for (const existing of relatedSources) {
      seenUrls.add(normalizeMaterialUrl(existing.url));
    }
    for (const other of sorted.slice(1)) {
      if (other.normalizedUrl && !seenUrls.has(other.normalizedUrl)) {
        seenUrls.add(other.normalizedUrl);
        relatedSources.push({
          source: other.source,
          author: other.author,
          title: other.title,
          url: other.url,
        });
      }
      for (const extra of other.relatedSources || []) {
        const norm = normalizeMaterialUrl(extra.url);
        if (norm && !seenUrls.has(norm)) {
          seenUrls.add(norm);
          relatedSources.push(extra);
        }
      }
    }

    aggregated.push({
      ...primary,
      eventId: eventKey,
      channels: allChannels,
      rank: primary.rank ?? rankedMember?.rank,
      heat: primary.heat ?? rankedMember?.heat,
      growthLabel: primary.growthLabel ?? growthMember?.growthLabel,
      velocityLabel: primary.velocityLabel ?? velocityMember?.velocityLabel,
      risingScore: maxRising,
      relatedSources,
      aggregatedCount: members.length,
    });
  }

  return aggregated;
}

const DEFAULT_QUOTA: Record<QuotaBucket, number> = {
  ai_hot: 3,
  coding_tools: 3,
  github_oss: 2,
  benefit: 2,
  tutorial_prompt: 2,
};

export interface PersonalizationContext {
  materials: Material[];
  drafts: Draft[];
  publications: Publication[];
  entries: Entries;
  settings: SubscriptionSettings;
  mutedIds: ReadonlySet<string>;
  readKeys?: ReadonlySet<string>;
  seenCounts?: Record<string, number>;
  now?: Date;
}

export function rankForYouCandidates(
  allCandidates: DiscoverCandidate[],
  ctx: PersonalizationContext,
): { items: DiscoverCandidate[]; isPersonalized: boolean; sampleCount: number } {
  const now = ctx.now ?? new Date();
  const blocked = new Set(ctx.settings.blockedAuthors.map((a) => a.trim().toLowerCase()).filter(Boolean));
  const savedByUrl = new Map<string, Material>();
  const savedByDiscoverId = new Map<string, Material>();
  for (const mat of ctx.materials) {
    if (mat.deletedAt) continue;
    if (mat.normalizedUrl) savedByUrl.set(mat.normalizedUrl, mat);
    if (mat.discoverId) savedByDiscoverId.set(mat.discoverId, mat);
  }

  const isExpired = (cand: DiscoverCandidate) => {
    const saved = savedByDiscoverId.get(cand.id) || (cand.normalizedUrl ? savedByUrl.get(cand.normalizedUrl) : undefined);
    if (saved && isBenefitExpired(saved, now)) return true;
    return isBenefitExpired({ category: cand.category, benefit: cand.benefit }, now);
  };

  const activeDrafts = ctx.drafts.filter((d) => d.body.trim().length > 0);
  const sampleCount =
    ctx.materials.filter((m) => !m.deletedAt).length
    + activeDrafts.length
    + ctx.publications.length
    + Object.keys(ctx.settings.ignoreFeedback).length;

  const isPersonalized = ctx.settings.personalizedOrder && sampleCount >= 3;

  // Compute topic affinity & unanswered question signals
  const topicScore = new Map<string, number>();
  const topicHasQuestions = new Set<string>();
  const topicHighPerf = new Set<string>();

  for (const mat of ctx.materials) {
    if (mat.deletedAt) continue;
    const tag = mat.topicTag.trim();
    if (!tag) continue;
    topicScore.set(tag, (topicScore.get(tag) || 0) + 2);
    if (mat.xResearch?.unansweredQuestions.trim()) {
      topicScore.set(tag, (topicScore.get(tag) || 0) + 3);
      topicHasQuestions.add(tag);
    }
  }
  for (const draft of activeDrafts) {
    const tag = draft.topic.trim();
    if (tag) topicScore.set(tag, (topicScore.get(tag) || 0) + 2);
  }
  for (const pub of ctx.publications) {
    const tag = pub.topic.trim();
    if (!tag) continue;
    topicScore.set(tag, (topicScore.get(tag) || 0) + 3);
    const entry = ctx.entries[postKey(pub.draftId)];
    const samples = entry && 'samples' in entry.value ? entry.value.samples : [];
    if (samples.some((s) => (s.bookmarks ?? 0) >= 5 || (s.replies ?? 0) >= 2)) {
      topicScore.set(tag, (topicScore.get(tag) || 0) + 4);
      topicHighPerf.add(tag);
    }
  }
  for (const fb of Object.values(ctx.settings.ignoreFeedback)) {
    if (fb.reason === '暂不关注该领域' && fb.topicTag) {
      topicScore.set(fb.topicTag, (topicScore.get(fb.topicTag) || 0) - 4);
    }
  }

  const publishedTextCompact = [
    ...ctx.publications.map((p) => `${p.title} ${p.body}`),
    ...activeDrafts.map((d) => `${d.title} ${d.body}`),
  ].map((s) => plainText(s).toLowerCase());

  const describeDefaultReason = (cand: DiscoverCandidate) => {
    const parts: string[] = [];
    if (cand.growthLabel && /(?:↑|\+)/.test(cand.growthLabel)) parts.push(cand.growthLabel);
    else if (cand.velocityLabel) parts.push(cand.velocityLabel);
    if ((cand.aggregatedCount ?? 1) > 1) parts.push(`已聚合 ${cand.aggregatedCount} 个来源`);
    if (cand.source === '官方' || cand.source === 'GitHub' || cand.source === 'HuggingFace') parts.push('一手官方/开源线索');
    else if (cand.source === 'HN') parts.push('HN 飙升讨论');
    else if (cand.source === 'ProductHunt') parts.push('Product Hunt 每日新品');
    else if (cand.rank && cand.rank <= 5) parts.push(`热点榜 #${cand.rank}`);
    if (cand.category === 'benefit' || cand.benefit) parts.push('限时权益待核验');
    else if (cand.dayGroup === '今天') parts.push('今日新鲜动态');
    return parts.join(' · ') || '初始配比精选候选';
  };

  const isSurging = (cand: DiscoverCandidate) => isMaterialSurge(cand.growthLabel);
  const seenOf = (cand: DiscoverCandidate) => ctx.seenCounts?.[extractCanonicalEventKey(cand)] ?? 0;
  const readOf = (cand: DiscoverCandidate) => Boolean(ctx.readKeys?.has(extractCanonicalEventKey(cand)));
  const hasExposureState = Boolean((ctx.readKeys && ctx.readKeys.size > 0) || (ctx.seenCounts && Object.keys(ctx.seenCounts).length > 0));

  const filteredPool = aggregateDiscoverEvents(allCandidates).filter((cand) => {
    if (blocked.has(cand.author.trim().toLowerCase()) || blocked.has(cand.source.trim().toLowerCase())) return false;
    return true;
  });

  if (!isPersonalized) {
    // When exposure/read history exists, sink read & stale already-seen items behind fresh unseen/surging items while preserving cold-start quota determinism
    const orderedPool = hasExposureState
      ? [...filteredPool]
        .map((item, idx) => ({ item, idx }))
        .sort((a, b) => {
          const readDiff = Number(readOf(a.item)) - Number(readOf(b.item));
          if (readDiff !== 0) return readDiff;
          const seenA = isSurging(a.item) ? 0 : seenOf(a.item);
          const seenB = isSurging(b.item) ? 0 : seenOf(b.item);
          if (seenA !== seenB) return seenA - seenB;
          return a.idx - b.idx;
        })
        .map((entry) => entry.item)
      : filteredPool;

    // T09-04: Sample count insufficient or user chose default order -> preserve initial 3+3+2+2+2 quota without backfilling muted/expired
    const usedEvents = new Set<string>();
    const counts: Record<QuotaBucket, number> = {
      ai_hot: 0,
      coding_tools: 0,
      github_oss: 0,
      benefit: 0,
      tutorial_prompt: 0,
    };
    const slots: DiscoverCandidate[] = [];
    for (const item of orderedPool) {
      if (usedEvents.has(item.eventId)) continue;
      if (counts[item.bucket] >= DEFAULT_QUOTA[item.bucket]) continue;
      if (slots.length >= ctx.settings.dailyLimit) break;
      usedEvents.add(item.eventId);
      counts[item.bucket] += 1;
      slots.push({ ...item, recommendReason: describeDefaultReason(item) });
    }
    return {
      items: slots.filter((item) => !ctx.mutedIds.has(item.id) && !isExpired(item)),
      isPersonalized: false,
      sampleCount,
    };
  }

  // Personalized ranking
  const scored = filteredPool
    .filter((item) => !ctx.mutedIds.has(item.id) && !isExpired(item))
    .map((cand, originalIndex) => {
      let score = 0;
      const reasons: string[] = [];

      const affinity = topicScore.get(cand.topicTag) || 0;
      score += affinity;
      if (topicHighPerf.has(cand.topicTag)) {
        reasons.push(`同类「${cand.topicTag}」帖收藏/讨论表现好`);
      } else if (affinity >= 4) {
        reasons.push(`常关注「${cand.topicTag}」`);
      }
      if (topicHasQuestions.has(cand.topicTag)) {
        reasons.push('该领域有待答读者问题');
      }
      if (isSurging(cand)) {
        score += 5;
        reasons.push(cand.growthLabel!);
      } else if ((cand.risingScore ?? 0) >= 80 && cand.velocityLabel) {
        score += 3;
        reasons.push(`热度飙升（${cand.velocityLabel}）`);
      }
      if ((cand.aggregatedCount ?? 1) > 1) {
        score += 2;
        reasons.push(`同事件聚合 ${cand.aggregatedCount} 源`);
      }
      if (cand.dayGroup === '今天') score += 2;
      else if (cand.dayGroup === '昨天') score += 1;

      if (readOf(cand)) {
        score -= 18;
      } else if (!isSurging(cand) && seenOf(cand) > 0) {
        score -= Math.min(18, seenOf(cand) * 6);
      }

      const shortLower = cand.shortTitle.trim().toLowerCase();
      const alreadyCovered = Boolean(
        (cand.normalizedUrl && publishedTextCompact.some((txt) => txt.includes(cand.normalizedUrl.toLowerCase())))
        || (shortLower.length >= 6 && publishedTextCompact.some((txt) => txt.includes(shortLower))),
      );
      if (alreadyCovered) {
        score -= 6;
        reasons.push('近期已有相近稿件，建议改写反例或边界');
      }

      return {
        candidate: {
          ...cand,
          recommendReason: reasons.join(' · ') || describeDefaultReason(cand),
        },
        score,
        originalIndex,
      };
    })
    .sort((a, b) => b.score - a.score || a.originalIndex - b.originalIndex);

  const seenEvents = new Set<string>();
  const picked: DiscoverCandidate[] = [];
  for (const entry of scored) {
    if (seenEvents.has(entry.candidate.eventId)) continue;
    seenEvents.add(entry.candidate.eventId);
    picked.push(entry.candidate);
    if (picked.length >= ctx.settings.dailyLimit) break;
  }

  return {
    items: picked,
    isPersonalized: true,
    sampleCount,
  };
}

export async function fetchSubscriptionSource(
  sourceId: SubscriptionSourceId,
  options: { signedIn: boolean; customRssUrls?: string[]; now?: Date },
): Promise<{ candidates: DiscoverCandidate[]; fetchedAt: string; warning?: string; note?: string }> {
  if (!navigator.onLine) throw new Error('当前离线，联网后再更新。');
  const now = options.now ?? new Date();
  if (sourceId === 'aihot') {
    const snap = await loadAihot(options.signedIn);
    return { candidates: snap.candidates, fetchedAt: new Date(snap.fetchedAt).toISOString(), warning: snap.warning };
  }
  if (sourceId === 'trend_snapshot') return loadTrendSnapshot(now);
  if (sourceId === 'hacker_news') {
    const candidates = await loadHackerNewsRising(now);
    return { candidates, fetchedAt: now.toISOString() };
  }
  if (sourceId === 'huggingface_trending') {
    const candidates = await loadHuggingFaceTrending(now);
    return { candidates, fetchedAt: now.toISOString() };
  }
  if (sourceId === 'github_projects') {
    const candidates = await loadGithubFeed('projects', now);
    return { candidates, fetchedAt: now.toISOString() };
  }
  if (sourceId === 'product_hunt') {
    const candidates = await loadProductHuntDaily(now);
    return { candidates, fetchedAt: now.toISOString() };
  }
  if (sourceId === 'official_releases') {
    const candidates = await loadGithubFeed('releases', now);
    return { candidates, fetchedAt: now.toISOString() };
  }
  const candidates = await loadOfficialRssFeeds(options.customRssUrls || [], now);
  return { candidates, fetchedAt: now.toISOString() };
}
