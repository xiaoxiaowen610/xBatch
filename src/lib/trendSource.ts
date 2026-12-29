import { isCreatorTopic } from './recommendationProfile.ts';
import type { TrendFeed, TrendRow } from './trendSnapshot.ts';

export const X_URL = 'https://www.techtwitter.com/api/trends/now?window=24h&limit=50&sort=volume';
export const X_GROWTH_URL = 'https://www.techtwitter.com/api/trends/now?window=24h&limit=50&sort=growth';
const TOPICS = /\b(?:ai|artificial intelligence|machine learning|deep learning|genai|llms?|gpt\d*|chatgpt|openai|xai|anthropic|claude|codex|gemini|grok|deepseek|qwen|llama|mistral|perplexity|ollama|hugging ?face|agentic|aiagents?|mcp|midjourney|sora|comfyui|cursor|copilot|vibe coding|open[ -]?source|github|coding|programming|developer tools?|javascript|typescript|reactjs|python|rustlang|node\.js|linux|postgres(?:ql)?|sqlite|docker|vercel|cloudflare|saas|gpus?|nvidia|chips?|semiconductors?|robotics|apple|microsoft|google|android|iphone|spacex|cybersecurity)\b|人工智能|大模型|智能体|开源|编程|芯片|机器人|深度学习/i;
export const clean = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
export const relevant = (text: string) => TOPICS.test(text) || isCreatorTopic(text);
export const key = (title: string) => title.normalize('NFKC').toLowerCase().replace(/^#/, '');
export const count = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const HOUR = 3_600_000;

interface XResponse {
  source: string;
  dataThrough?: string;
  coverage?: { flag: string };
  rows: { entity?: { name?: string }; volume?: number; latest?: { xPostId?: string } }[];
}

export function parseTechTwitter(raw: unknown, now: string, requireTimestamp = false): TrendFeed {
  const data = raw as XResponse;
  if (data?.source !== 'tracked_graph' || !Array.isArray(data.rows) || data.coverage?.flag === 'suppressed')
    throw new Error('Invalid Tech Twitter response');
  if (requireTimestamp && !data.dataThrough) throw new Error('Missing Tech Twitter timestamp');
  const sampledAt = data.dataThrough || now;
  if (!Number.isFinite(Date.parse(sampledAt)) || Date.parse(sampledAt) > Date.parse(now) + 300_000
    || Date.parse(now) - Date.parse(sampledAt) > 6 * HOUR) throw new Error('Outdated Tech Twitter sample');
  const items: TrendRow[] = [];
  const seen = new Set<string>();
  data.rows.slice(0, 50).forEach((row, i) => {
    const title = clean(row?.entity?.name);
    if (!title || !count(row.volume) || !relevant(title)) return;
    const id = key(title);
    if (seen.has(id)) return;
    seen.add(id);
    const post = row.latest?.xPostId;
    items.push({ id, title, rank: i + 1, volume: row.volume,
      postId: typeof post === 'string' && /^\d{1,20}$/.test(post) ? post : undefined });
  });
  if (data.rows.length && !data.rows.some(row => clean(row?.entity?.name) && count(row.volume)))
    throw new Error('Missing X entities');
  return { sampledAt, items };
}

export function mergeTechTwitterFeeds(volumeFeed: TrendFeed, growthFeed?: TrendFeed): TrendFeed {
  if (!growthFeed?.items.length) return volumeFeed;
  const seenIds = new Set(volumeFeed.items.map(item => item.id));
  const seenPosts = new Set(volumeFeed.items.map(item => item.postId).filter(Boolean));
  const extras: TrendRow[] = [];
  for (const row of growthFeed.items) {
    if (extras.length >= 12) break;
    if (seenIds.has(row.id)) continue;
    if (row.postId && seenPosts.has(row.postId)) continue;
    seenIds.add(row.id);
    if (row.postId) seenPosts.add(row.postId);
    extras.push(row);
  }
  return extras.length ? { ...volumeFeed, items: [...volumeFeed.items, ...extras] } : volumeFeed;
}
