import { publicGet } from './publicGet.ts';
import type { Material, XPost, XPostSample } from '../types';

const MAX_SAMPLES = 100;
const POST_ID = /^\d{1,20}$/;
const HANDLE = /^[A-Za-z0-9_]{1,15}$/;
const MEDIA_HOSTS = new Set(['pbs.twimg.com', 'video.twimg.com']);
export const X_HOST = /^(?:(?:www|mobile|m)\.)?(?:x|twitter|fxtwitter|fixupx)\.com$/;
export const X_METRICS = {
  views: '浏览', likes: '点赞', replies: '评论', reposts: '转发', bookmarks: '收藏', quotes: '引用',
} as const;
export const xMetricKeys = Object.keys(X_METRICS) as (keyof typeof X_METRICS)[];

function publicUrl(raw: string) {
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url;
  } catch { /* Plain notes and incomplete links have no post ID. */ }
}

function statusId(url: URL) {
  return url.pathname.match(/^\/(?:\w{1,15}|i\/web)\/status\/(\d{1,20})(?:\/(?:photo|video)\/\d+)?\/?$/)?.[1];
}

export function xPostId(raw: string): string | undefined {
  const url = publicUrl(raw);
  if (url && X_HOST.test(url.hostname)) return statusId(url);
}

// A trend's own URL opens search. Only its explicit X sample can supply a post.
export function resolveXPostId(raw: string, source?: Pick<Material, 'relatedSources' | 'article'>) {
  const url = publicUrl(raw);
  if (!url || !X_HOST.test(url.hostname)) return;
  const id = statusId(url);
  if (id) return id;
  if (/^\/search\/?$/.test(url.pathname)) {
    // A later trend snapshot may point at a different post. Refresh the one we saved.
    if (source?.article?.xPost) return source.article.xPost.id;
    const sample = source?.relatedSources?.find(link => link.source === 'X' && xPostId(link.url));
    if (sample) return xPostId(sample.url);
  }
  throw new Error('需要具体的 X 原帖链接。请打开话题，复制含 /status/ 的链接，或手动粘贴摘录。');
}

function isMediaUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 4096) return false;
  const url = publicUrl(raw);
  return !!url && MEDIA_HOSTS.has(url.hostname);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function parseMedia(value: unknown): XPost['media'] {
  const media = record(value);
  const result: XPost['media'] = [];
  for (const group of [media.all, media.photos, media.videos]) {
    if (!Array.isArray(group)) continue;
    for (const entry of group) {
      const { type, url } = record(entry);
      if (type !== 'photo' && type !== 'video' && type !== 'gif') continue;
      if (!isMediaUrl(url) || result.some(item => item.url === url)) continue;
      result.push({ type, url });
      if (result.length === 4) return result;
    }
  }
  return result;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validTime(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export function validXPost(post: XPost, url: string) {
  return !!post && typeof post.id === 'string' && post.id === xPostId(url)
    && typeof post.handle === 'string' && HANDLE.test(post.handle)
    && typeof post.authorName === 'string' && post.authorName.length <= 120
    && (post.publishedAt === undefined || validTime(post.publishedAt))
    && Array.isArray(post.media) && post.media.length <= 4
    && post.media.every(m => m && ['photo', 'video', 'gif'].includes(m.type) && isMediaUrl(m.url))
    && Array.isArray(post.samples) && post.samples.length > 0 && post.samples.length <= MAX_SAMPLES
    && post.samples.every(s => s && validTime(s.sampledAt)
      && xMetricKeys.every(key => s[key] === undefined || isCount(s[key])));
}

function readError(code: number) {
  if (code === 408 || code === 504) return new Error('FxTwitter 读取超时，请重试或打开原帖。');
  if (code >= 500 && code < 600) return new Error('FxTwitter 服务暂时不可用（HTTP ' + code + '），请稍后重试或打开原帖。');
  if (code === 429) return new Error('FxTwitter 请求过多，请稍后重试或手动粘贴摘录。');
  if ([401, 403, 404].includes(code)) return new Error('无法读取这条 X 推文，可能已删除或限制访问。可手动粘贴摘录。');
  return new Error('FxTwitter 暂时无法读取原帖，请稍后重试或手动粘贴摘录。');
}

export async function fetchXPost(id: string, previous?: XPost, stop?: AbortSignal): Promise<NonNullable<Material['article']>> {
  if (!POST_ID.test(id)) throw new Error('无效的 X 推文 ID。');
  // Send only the numeric ID. Never forward the pasted URL, query, cookies or notes.
  stop?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  stop?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 18_000);
  let data: Record<string, unknown>;
  try {
    const response = await publicGet('https://api.fxtwitter.com/2/status/' + id, {
      signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error',
    }, { retryNetwork: true });
    if (!response.ok) throw readError(response.status);
    data = record(await response.json());
  } catch (error) {
    if (stop?.aborted) throw error;
    if (controller.signal.aborted) throw readError(408);
    if (error instanceof TypeError) throw new Error('无法连接 FxTwitter，请检查网络后重试，或打开原帖。');
    if (error instanceof SyntaxError) throw new Error('FxTwitter 没有返回可读的推文数据，请稍后重试。');
    throw error;
  } finally {
    clearTimeout(timer);
    stop?.removeEventListener('abort', abort);
  }
  if (data.code !== 200) throw readError(Number(data.code));
  const status = record(data.status);
  const author = record(status.author ?? data.author);
  const handle = author.screen_name;
  if (status.id !== id || typeof handle !== 'string' || !HANDLE.test(handle)) throw readError(0);
  const authorName = typeof author.name === 'string' ? author.name.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  const url = `https://x.com/${handle}/status/${id}`;
  const media = parseMedia(status.media);
  // v2's text contains the full note. raw_text may only contain a truncated preview.
  const text = typeof status.text === 'string' ? status.text.trim() : '';
  const markdown = text || (media.length ? `[媒体推文] ${url}` : '');
  if (!markdown) throw new Error('未读取到推文正文或媒体，请打开原帖核对。');
  if (markdown.length > 100_000) throw new Error('推文超过 10 万字符，请手动摘录需要的段落。');
  const time = isCount(status.created_timestamp) ? status.created_timestamp * 1000 : Date.parse(String(status.created_at));
  const publishedAt = Number.isFinite(new Date(time).getTime()) ? new Date(time).toISOString() : undefined;
  const fetchedAt = new Date().toISOString();
  const sample: XPostSample = { sampledAt: fetchedAt };
  for (const key of xMetricKeys) {
    const count = status[key];
    if (isCount(count)) sample[key] = count;
  }
  const history = previous?.id === id ? previous.samples.filter(s => s.sampledAt !== fetchedAt) : [];
  return {
    title: `@${handle} · ${text.replace(/\s+/g, ' ').slice(0, 80) || '媒体推文'}`, url, markdown, fetchedAt,
    xPost: { id, authorName, handle, publishedAt, media, samples: [...history, sample].slice(-MAX_SAMPLES) },
  };
}
