import type { DiscoverCandidate, DiscoverTopicTag } from './discover';
import { isBenefitTitle } from './discoverClassification';
import { normalizeMaterialUrl } from './materials';
import { isCreatorTopic } from './recommendationProfile';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const AI_OR_INDIE_SIGNAL =
  /\b(ai|llm|llms|gpt|claude|codex|cursor|mcp|agent|agentic|openai|anthropic|gemini|deepseek|qwen|llama|mistral|ollama|diffusion|sora|veo|comfyui|flux|video|rag|embedding|evals?|inference|gpu|vllm|saas|indie|startup|mrr|show hn|open[ -]?source|cli|sdk|copilot|coding|prompt|workflow)\b|模型|开源|编程|视频|独立开发/i;

const HF_PIPELINE_ZH: Record<string, string> = {
  'text-to-video': '文生视频模型',
  'image-to-video': '图生视频模型',
  'text-to-image': '文生图模型',
  'image-to-image': '图生图模型',
  'image-text-to-text': '视觉多模态模型',
  'text-generation': '文本大模型',
  'text-to-speech': '语音合成模型',
  'automatic-speech-recognition': '语音识别模型',
  'any-to-any': '全模态模型',
  'feature-extraction': '向量嵌入模型',
};

export function dateMeta(date: Date, now: Date) {
  const age = now.getTime() - date.getTime();
  if (!Number.isFinite(age) || age < -HOUR_MS || age > 30 * DAY_MS) return undefined;
  const days = Math.max(
    0,
    (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
      - Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) / DAY_MS,
  );
  const dayGroup: DiscoverCandidate['dayGroup'] =
    days === 0 ? '今天' : days === 1 ? '昨天' : days === 2 ? '前天' : '其他日期';
  const hours = Math.floor(Math.max(0, age) / HOUR_MS);
  const mins = Math.max(1, Math.floor(Math.max(0, age) / 60_000));
  const publishedLabel =
    hours < 1
      ? `${mins} 分钟前`
      : hours < 24
        ? `${hours} 小时前`
        : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return {
    dayGroup,
    publishedAt: date.toISOString(),
    fetchedAt: now.toISOString(),
    publishedLabel,
    ageHours: Math.max(0.5, age / HOUR_MS),
  };
}

export function safeHttpUrl(raw?: unknown): string {
  if (typeof raw !== 'string') return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.username || parsed.password || !['https:', 'http:'].includes(parsed.protocol)) return '';
    return parsed.href;
  } catch {
    return '';
  }
}

export function inferTopic(text: string): Exclude<DiscoverTopicTag, '全部'> {
  if (/video|sora|veo|kling|runway|luma|comfyui|视频|分镜/i.test(text)) return '视频制作';
  if (/image|flux|diffusion|imagen|生图|绘图/i.test(text)) return '绘图';
  if (/saas|vps|landing|show hn|indie|startup|建站|独立开发/i.test(text)) return '建站';
  if (/claude code|codex|cursor|mcp|agent|cli|sdk|coding|编程|代码/i.test(text)) return 'AI 编程';
  if (/llm|gpt|claude|gemini|deepseek|qwen|llama|mistral|model|模型|vlm|gguf/i.test(text)) return '模型';
  if (/writing|newsletter|blog|写作/i.test(text)) return '写作';
  return '效率工具';
}

interface HnHit {
  objectID?: string;
  title?: string;
  url?: string;
  author?: string;
  points?: number;
  num_comments?: number;
  created_at?: string;
  created_at_i?: number;
  _tags?: string[];
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function loadHackerNewsRising(now = new Date()): Promise<DiscoverCandidate[]> {
  const nowSec = Math.floor(now.getTime() / 1000);
  const since48h = nowSec - 48 * 3600;
  const since72h = nowSec - 72 * 3600;

  const endpoints = [
    `https://hn.algolia.com/api/v1/search_by_date?tags=story&numericFilters=points>=25,created_at_i>=${since48h}&hitsPerPage=25`,
    `https://hn.algolia.com/api/v1/search_by_date?tags=show_hn&numericFilters=points>=10,created_at_i>=${since72h}&hitsPerPage=20`,
  ];

  const settled = await Promise.allSettled(endpoints.map((url) => fetchJson(url)));
  const rawHits: HnHit[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled' && res.value && typeof res.value === 'object') {
      const hits = (res.value as { hits?: unknown }).hits;
      if (Array.isArray(hits)) rawHits.push(...(hits as HnHit[]));
    }
  }
  const failed = settled.find((res) => res.status === 'rejected');
  if (!rawHits.length && failed) {
    const reason = failed.reason instanceof Error ? failed.reason.message : '请求失败';
    throw new Error(`Hacker News 飙升拉取失败（${reason}）。`);
  }

  const seenUrls = new Set<string>();
  const seenIds = new Set<string>();
  const candidates: DiscoverCandidate[] = [];

  for (const hit of rawHits) {
    const objectId = typeof hit.objectID === 'string' ? hit.objectID.trim() : '';
    const title = typeof hit.title === 'string' ? hit.title.trim() : '';
    const points = typeof hit.points === 'number' && Number.isFinite(hit.points) ? hit.points : 0;
    const comments = typeof hit.num_comments === 'number' && Number.isFinite(hit.num_comments) ? hit.num_comments : 0;
    if (!objectId || !title || seenIds.has(objectId)) continue;

    const isShowHn = Boolean(hit._tags?.includes('show_hn')) || /^Show HN:/i.test(title);
    // Keep high-signal AI / coding / indie items plus popular Show HN launches
    if (!AI_OR_INDIE_SIGNAL.test(title) && !isCreatorTopic(title) && !(isShowHn && points >= 15)) continue;

    const hnUrl = `https://news.ycombinator.com/item?id=${objectId}`;
    const targetUrl = safeHttpUrl(hit.url) || hnUrl;
    const normalizedUrl = normalizeMaterialUrl(targetUrl);
    if (!normalizedUrl || seenUrls.has(normalizedUrl)) continue;

    const createdMs = typeof hit.created_at_i === 'number'
      ? hit.created_at_i * 1000
      : typeof hit.created_at === 'string'
        ? Date.parse(hit.created_at)
        : NaN;
    const timing = dateMeta(new Date(createdMs), now);
    if (!timing) continue;

    seenIds.add(objectId);
    seenUrls.add(normalizedUrl);

    const interaction = points + comments * 1.4;
    const velocity = interaction / Math.pow(timing.ageHours + 2, 1.35);
    const risingScore = Math.max(1, Math.round(velocity * 22));
    const pointsPerHour = points / timing.ageHours;
    const velocityLabel = pointsPerHour >= 8
      ? `⚡ ${Math.round(pointsPerHour)} 赞/时`
      : `⚡ ${points} 赞 · ${comments} 评`;

    const isGithub = /^https:\/\/github\.com\//i.test(targetUrl);
    const benefit = isBenefitTitle(title);
    const topicTag = inferTopic(title);
    const author = typeof hit.author === 'string' && hit.author.trim() ? hit.author.trim() : 'Hacker News';

    candidates.push({
      id: `hn-${objectId}`,
      eventId: `hn-${objectId}`,
      bucket: benefit ? 'benefit' : isGithub ? 'github_oss' : isShowHn ? 'coding_tools' : 'ai_hot',
      channels: isGithub ? ['AI 热点', '开源项目'] : ['AI 热点'],
      title,
      shortTitle: title.slice(0, 48),
      summary: `HN 飙升讨论 · ${points} 赞 / ${comments} 评论${isShowHn ? ' · Show HN 独立作品' : ''}`,
      excerpt: `Hacker News ${points} 赞 · ${comments} 条讨论（发布于 ${timing.publishedLabel}），点击原文或进入 HN 评论区查看一线争议与实测反馈。`,
      angle: isShowHn
        ? '试用这款刚发布的 Show HN 作品，对比现有替代品并整理 HN 评论区最尖锐的 2 个质疑。'
        : '提炼文章核心观点，结合 HN 评论区的高赞反例写出自己的工程判断。',
      query: title.slice(0, 70),
      url: targetUrl,
      normalizedUrl,
      source: 'HN',
      author,
      category: benefit ? 'benefit' : isGithub ? 'opensource' : 'link',
      benefit: benefit ? { officialUrl: '', regionAccount: '', costRenewal: '', claimLimit: '', verifiedAt: '', expiresAt: '' } : undefined,
      topicTag,
      publishedAt: timing.publishedAt,
      publishedLabel: timing.publishedLabel,
      dayGroup: timing.dayGroup,
      fetchedAt: timing.fetchedAt,
      signalValue: points,
      signalUnit: '赞',
      risingScore,
      velocityLabel,
      artKind: isGithub ? 'github' : 'code',
      relatedSources: targetUrl !== hnUrl
        ? [{ source: 'HN', author, title: `HN 讨论区（${comments} 评）`, url: hnUrl }]
        : [],
    });
  }

  return candidates
    .sort((a, b) => (b.risingScore || 0) - (a.risingScore || 0))
    .slice(0, 12);
}

interface HfItem {
  id?: string;
  likes?: number;
  downloads?: number;
  trendingScore?: number;
  private?: boolean;
  pipeline_tag?: string;
  sdk?: string;
  tags?: string[];
  createdAt?: string;
  lastModified?: string;
}

function mapHfEntry(
  raw: HfItem,
  kind: 'model' | 'space',
  now: Date,
): DiscoverCandidate | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const trendingScore = typeof raw.trendingScore === 'number' && Number.isFinite(raw.trendingScore) ? raw.trendingScore : 0;
  const likes = typeof raw.likes === 'number' && Number.isFinite(raw.likes) ? raw.likes : 0;
  if (!id || raw.private || trendingScore <= 0 || !id.includes('/')) return null;

  const url = kind === 'space' ? `https://huggingface.co/spaces/${id}` : `https://huggingface.co/${id}`;
  const normalizedUrl = normalizeMaterialUrl(url);
  if (!normalizedUrl) return null;

  const owner = id.split('/')[0] || 'HuggingFace';
  const pipelineTag = typeof raw.pipeline_tag === 'string' ? raw.pipeline_tag : '';
  const pipelineZh = HF_PIPELINE_ZH[pipelineTag] || '';
  const tagsText = Array.isArray(raw.tags) ? raw.tags.slice(0, 6).join(' ') : '';
  const combinedText = `${id} ${pipelineTag} ${tagsText}`;

  const rawDate = raw.lastModified || raw.createdAt || now.toISOString();
  const parsed = new Date(rawDate);
  const validDate = Number.isFinite(parsed.getTime()) ? parsed : now;
  const diffDays = Math.max(
    0,
    (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
      - Date.UTC(validDate.getFullYear(), validDate.getMonth(), validDate.getDate())) / DAY_MS,
  );
  const dayGroup: DiscoverCandidate['dayGroup'] =
    diffDays === 0 ? '今天' : diffDays === 1 ? '昨天' : diffDays === 2 ? '前天' : '其他日期';

  const isVideoOrImage = /video|image|flux|diffusion|sora|veo|wan|kling|audio|speech|tts|music/i.test(combinedText);
  const topicTag = inferTopic(combinedText);
  const titlePrefix = kind === 'space' ? 'HF 热门 Demo' : pipelineZh || '开源模型';
  const title = `${id}（${titlePrefix}）`;
  const downloads = typeof raw.downloads === 'number' && raw.downloads > 0
    ? ` · ${raw.downloads.toLocaleString('en-US')} 次下载`
    : '';
  const sdkHint = kind === 'space' && raw.sdk ? ` · ${raw.sdk} 在线试玩` : '';

  return {
    id: `hf-${kind}-${id.toLowerCase()}`,
    eventId: `hf-${kind}-${id.toLowerCase()}`,
    bucket: kind === 'space' && isVideoOrImage ? 'tutorial_prompt' : 'github_oss',
    channels: ['开源项目', 'AI 热点'],
    title,
    shortTitle: id,
    summary: `Hugging Face ${kind === 'space' ? 'Spaces 飙升榜' : '模型飙升榜'} · 飙升分 ${Math.round(trendingScore)} · ${likes} 赞${downloads}${sdkHint}`,
    excerpt: `${kind === 'space' ? '可直接在线试玩的 AI Space 应用' : `开源 ${pipelineZh || 'AI 模型'}`}，当前官方飙升分 ${Math.round(trendingScore)}（${likes} 赞${downloads}）。`,
    angle: kind === 'space'
      ? '直接在线跑一组自己的真实素材，截出前后效果对比图写实测短帖。'
      : '查看模型参数规模、协议与端侧显存门槛，对比同尺寸竞品写快速测评。',
    query: id,
    url,
    normalizedUrl,
    source: 'HuggingFace',
    author: owner,
    category: 'opensource',
    topicTag: kind === 'model' && topicTag === '效率工具' ? '模型' : topicTag,
    publishedAt: validDate.toISOString(),
    publishedLabel: `${likes.toLocaleString('en-US')} 赞`,
    dayGroup,
    fetchedAt: now.toISOString(),
    signalValue: Math.round(trendingScore),
    signalUnit: '飙升',
    risingScore: Math.round(trendingScore),
    velocityLabel: `🔥 飙升 ${Math.round(trendingScore)}`,
    artKind: isVideoOrImage ? 'video_consistency' : 'github',
  };
}

export async function loadHuggingFaceTrending(now = new Date()): Promise<DiscoverCandidate[]> {
  const endpoints: [kind: 'model' | 'space', url: string][] = [
    ['model', 'https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit=10'],
    ['space', 'https://huggingface.co/api/spaces?sort=trendingScore&direction=-1&limit=10'],
  ];

  const settled = await Promise.allSettled(
    endpoints.map(async ([kind, url]) => {
      const payload = await fetchJson(url);
      if (!Array.isArray(payload)) throw new Error('Hugging Face 响应格式异常');
      return (payload as HfItem[])
        .map((item) => mapHfEntry(item, kind, now))
        .filter((item): item is DiscoverCandidate => Boolean(item));
    }),
  );

  const lists = settled
    .filter((res): res is PromiseFulfilledResult<DiscoverCandidate[]> => res.status === 'fulfilled')
    .map((res) => res.value);

  const failed = settled.find((res) => res.status === 'rejected');
  const total = lists.reduce((sum, list) => sum + list.length, 0);
  if (!total && failed) {
    const reason = failed.reason instanceof Error ? failed.reason.message : '请求失败';
    throw new Error(`Hugging Face 飙升榜拉取失败（${reason}）。`);
  }

  // Interleave models and spaces fairly while preserving trending order
  const merged: DiscoverCandidate[] = [];
  const maxLen = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < maxLen; i += 1) {
    for (const list of lists) {
      if (list[i]) merged.push(list[i]);
    }
  }
  return merged.slice(0, 12);
}

const PRODUCT_HUNT_FEED_URL = 'https://www.producthunt.com/feed';
const PRODUCT_HUNT_RSS2JSON_URL =
  'https://api.rss2json.com/v1/api.json?rss_url=https%3A%2F%2Fwww.producthunt.com%2Ffeed';

interface RawPhEntry {
  id: string;
  title: string;
  tagline: string;
  url: string;
  author: string;
  publishedRaw: string;
}

function cleanProductHuntTagline(rawHtml: string): string {
  const withoutLinks = rawHtml.replace(/<p>\s*<a\b[\s\S]*?<\/p>/gi, ' ');
  return withoutLinks
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\bDiscussion\s*\|\s*Link\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

function parseProductHuntAtom(xmlText: string): RawPhEntry[] {
  if (typeof DOMParser === 'undefined') return [];
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  if (doc.querySelector('parsererror')) return [];
  const entries = Array.from(doc.querySelectorAll('entry'));
  return entries.map((node) => {
    const id = node.querySelector('id')?.textContent?.trim() || '';
    const title = node.querySelector('title')?.textContent?.trim() || '';
    const link =
      node.querySelector('link[rel="alternate"]')?.getAttribute('href')?.trim()
      || node.querySelector('link')?.getAttribute('href')?.trim()
      || '';
    const author = node.querySelector('author > name')?.textContent?.trim() || 'Product Hunt Maker';
    const publishedRaw =
      node.querySelector('published')?.textContent?.trim()
      || node.querySelector('updated')?.textContent?.trim()
      || '';
    const rawContent =
      node.querySelector('content')?.textContent
      || node.querySelector('summary')?.textContent
      || '';
    return {
      id,
      title,
      tagline: cleanProductHuntTagline(rawContent),
      url: link,
      author,
      publishedRaw,
    };
  });
}

function parseProductHuntJson(payload: unknown): RawPhEntry[] {
  if (!payload || typeof payload !== 'object') return [];
  const items = (payload as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items.map((row) => {
    const item = row as Record<string, unknown>;
    const rawDate = typeof item.pubDate === 'string' ? item.pubDate.trim() : '';
    const isoLike = rawDate && !rawDate.includes('T') ? rawDate.replace(' ', 'T') + 'Z' : rawDate;
    return {
      id: typeof item.guid === 'string' ? item.guid.trim() : '',
      title: typeof item.title === 'string' ? item.title.trim() : '',
      tagline: cleanProductHuntTagline(
        typeof item.description === 'string'
          ? item.description
          : typeof item.content === 'string'
            ? item.content
            : '',
      ),
      url: typeof item.link === 'string' ? item.link.trim() : '',
      author: typeof item.author === 'string' && item.author.trim() ? item.author.trim() : 'Product Hunt Maker',
      publishedRaw: isoLike,
    };
  });
}

export async function loadProductHuntDaily(now = new Date()): Promise<DiscoverCandidate[]> {
  const preferLocalProxy =
    typeof window !== 'undefined'
    && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  let rawEntries: RawPhEntry[] = [];
  if (preferLocalProxy) {
    const res = await fetch(`/__xbatch_rss?url=${encodeURIComponent(PRODUCT_HUNT_FEED_URL)}`, {
      headers: { 'X-XBatch-Local': '1' },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      rawEntries = parseProductHuntAtom(await res.text());
    } else if (res.status === 404) {
      rawEntries = parseProductHuntJson(await fetchJson(PRODUCT_HUNT_RSS2JSON_URL));
    } else {
      throw new Error(`Product Hunt 新品拉取失败（HTTP ${res.status}）。`);
    }
  } else {
    rawEntries = parseProductHuntJson(await fetchJson(PRODUCT_HUNT_RSS2JSON_URL));
  }

  const seenUrls = new Set<string>();
  const candidates: DiscoverCandidate[] = [];

  for (let index = 0; index < rawEntries.length; index += 1) {
    const entry = rawEntries[index];
    const url = safeHttpUrl(entry.url);
    const normalizedUrl = normalizeMaterialUrl(url);
    if (!entry.title || !url || !normalizedUrl || seenUrls.has(normalizedUrl)) continue;
    const parsedDate = new Date(entry.publishedRaw);
    const meta = Number.isFinite(parsedDate.getTime()) ? dateMeta(parsedDate, now) : undefined;
    if (!meta || meta.ageHours > 7 * 24) continue;
    seenUrls.add(normalizedUrl);

    const combined = `${entry.title} ${entry.tagline}`;
    const isAiOrDev = AI_OR_INDIE_SIGNAL.test(combined);
    const isVideoOrImage = /\b(video|image|flux|sora|veo|comfyui|diffusion|audio|voice|podcast|editor|design)\b/i.test(combined);
    const benefit = isBenefitTitle(entry.title);
    const topicTag = inferTopic(combined);
    const displayTitle = entry.tagline ? `${entry.title}：${entry.tagline}` : entry.title;
    const shortTitle = entry.title.slice(0, 42);
    const slug = (entry.id || normalizedUrl).slice(-32).replace(/[^a-z0-9]/gi, '-');
    const risingScore = Math.max(
      40,
      Math.round((meta.dayGroup === '今天' ? 92 : 72) + (isAiOrDev ? 16 : 0) - index * 3),
    );
    const channels: DiscoverCandidate['channels'] = ['实用教程'];
    if (benefit) channels.push('福利资源');

    candidates.push({
      id: `ph-${slug}`,
      eventId: `ph-${slug}`,
      bucket: benefit ? 'benefit' : isAiOrDev ? 'coding_tools' : 'tutorial_prompt',
      channels,
      route: isVideoOrImage ? 'video' : 'indie',
      title: displayTitle,
      shortTitle,
      summary: entry.tagline || 'Product Hunt 每日上线新品，适合拆解产品定位、定价与 MVP 实现。',
      excerpt: `${entry.tagline || entry.title}（Maker：${entry.author} · ${meta.publishedLabel}）`,
      angle: '实测上手核心功能，拆解它解决了什么痛点、定价策略如何，以及用 AI 复刻最小版本需要多久。',
      query: `${entry.title} Product Hunt`,
      url,
      normalizedUrl,
      source: 'ProductHunt',
      author: entry.author,
      category: benefit ? 'benefit' : 'link',
      benefit: benefit ? { officialUrl: '', regionAccount: '', costRenewal: '', claimLimit: '', verifiedAt: '', expiresAt: '' } : undefined,
      topicTag: isVideoOrImage ? topicTag : isAiOrDev ? topicTag : '建站',
      publishedLabel: meta.publishedLabel,
      publishedAt: meta.publishedAt,
      dayGroup: meta.dayGroup,
      fetchedAt: meta.fetchedAt,
      signalValue: risingScore,
      signalUnit: '飙升',
      risingScore,
      velocityLabel: meta.dayGroup === '今天' ? '🚀 PH 今日新品' : '🚀 PH 近期新品',
      artKind: isVideoOrImage ? 'video_consistency' : 'code',
    });

    if (candidates.length >= 12) break;
  }

  return candidates;
}
