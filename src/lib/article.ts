import { publicGet } from './publicGet';
import type { Material } from '../types';
import { fetchXPost, resolveXPostId, X_HOST, xPostId } from './fxTwitter';

type Article = NonNullable<Material['article']>;

function articleUrl(raw: string) {
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && !url.port && !url.username && !url.password
      && /^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/i.test(url.hostname)
      && !/\.(localhost|local|internal|lan|home|arpa|onion|test|invalid)$/i.test(url.hostname)) return url;
  } catch { /* Fall through to the manual input hint. */ }
  throw new Error('请使用公开 HTTPS 网页，或手动粘贴正文。');
}

type SourceInfo = Pick<Material, 'relatedSources' | 'article'>;

function githubRepo(url: URL) {
  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') return;
  const match = url.pathname.match(/^\/([a-z0-9-]{1,39})\/([a-z0-9._-]{1,100})(?:\/releases\/tag\/([a-z0-9][a-z0-9._+-]{0,150}))?\/?$/i);
  if (!match || /^(orgs|users|topics|marketplace|features|settings|collections|sponsors|apps|search)$/i.test(match[1])) return;
  const name = match[2].replace(/\.git$/i, '');
  if (!name || /^\.+$/.test(name)) return;
  return { repo: match[1] + '/' + name, tag: match[3] };
}

// A topic's permalink must remain the material key. Reading and leaving the
// app, however, should lead to the selected post, even if its API request fails.
export function readingTarget(raw: string, source?: SourceInfo) {
  let url: URL;
  try { url = articleUrl(raw); } catch { return; }
  if (X_HOST.test(url.hostname)) {
    let id: string | undefined;
    try { id = resolveXPostId(raw, source); } catch { /* user can supply a post */ }
    const fallback = id && !xPostId(raw) ? 'https://x.com/i/status/' + id : url.href;
    const saved = source?.article?.url;
    return { kind: 'x' as const, url, id, href: id && saved && xPostId(saved) === id ? saved : fallback };
  }
  const github = githubRepo(url);
  if (github) return { kind: 'github' as const, url, href: url.href, ...github };
  return { kind: 'web' as const, url, href: url.href };
}

function escapeText(text: string) {
  return text.replace(/\s+/g, ' ').replace(/[\\`\[\]*_]/g, '\\$&').replace(/</g, '&lt;');
}

function toMarkdown(node: Node, base: URL): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeText(node.textContent || '');
  if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return '';
  const tag = node.nodeName;
  if (tag === 'BR') return '\n';
  if (tag === 'PRE' || tag === 'CODE') {
    const raw = node.textContent || '';
    const fence = '`'.repeat(Math.max(tag === 'PRE' ? 3 : 1, (raw.match(/`+/g) || []).reduce((n, s) => Math.max(n, s.length + 1), 0)));
    if (tag === 'PRE') return `\n\n${fence}\n${raw.trimEnd()}\n${fence}\n\n`;
    return `${fence} ${raw} ${fence}`;
  }
  if (tag === 'UL' || tag === 'OL') {
    const lines = Array.from((node as Element).children).filter((child) => child.tagName === 'LI')
      .map((item, i) => {
        const marker = tag === 'UL' ? '- ' : `${i + 1}. `;
        return marker + toMarkdown(item, base).trim().replace(/\n+/g, '\n' + ' '.repeat(marker.length));
      });
    return '\n\n' + lines.join('\n') + '\n\n';
  }
  const children = Array.from(node.childNodes, (child) => toMarkdown(child, base)).join('');
  const text = children.trim();
  if (!text) return '';
  if (tag === 'A') {
    const href = (node as Element).getAttribute('href')?.trim();
    if (href && !href.startsWith('#')) {
      try {
        const url = new URL(href, base);
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
          return `[${text}](${url.href.replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
        }
      } catch { /* Keep the visible label for invalid links. */ }
    }
    return text;
  }
  if (/^H[1-6]$/.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${text}\n\n`;
  if (tag === 'BLOCKQUOTE') return '\n\n> ' + text.replace(/\n/g, '\n> ') + '\n\n';
  if (tag === 'STRONG' || tag === 'B') return `**${text}**`;
  if (tag === 'EM' || tag === 'I') return `*${text}*`;
  if (tag === 'TD' || tag === 'TH') return text + '  ';
  if (tag === 'TR') return text + '\n';
  if (['P', 'DIV', 'SECTION', 'FIGCAPTION', 'ARTICLE'].includes(tag)) return '\n\n' + text + '\n\n';
  return children;
}

export function parseArticle(html: string, url: string): Article {
  const base = articleUrl(url);
  // An inert template keeps images, scripts and frames out of the live document.
  const template = document.createElement('template');
  template.innerHTML = html;
  const doc = template.content;
  doc.querySelectorAll('script, style, noscript, nav, aside, footer, form, button, svg, img, iframe, object, embed, video, audio, [hidden], [aria-hidden="true"], [role="navigation"], [role="dialog"], .comments, .share-buttons, .related-posts')
    .forEach((node) => node.remove());
  const main = doc.querySelector('main, [role="main"]') || doc;
  const body = main.querySelector('[itemprop="articleBody"], .post-content, .entry-content, .article-content, #js_content')
    || main.querySelector('article') || main;
  const heading = body.querySelector('h1') || main.querySelector('h1');
  const title = (heading?.textContent?.trim() || doc.querySelector('meta[property="og:title"]')?.getAttribute('content')
    || doc.querySelector('title')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 500) || base.hostname;
  heading?.remove();
  doc.querySelectorAll('title, header').forEach((node) => node.remove());
  const markdown = toMarkdown(body, base).trim().replace(/\n(?:[ \t]*\n){2,}/g, '\n\n');
  if (!markdown) throw new Error('没有提取到可读正文，请打开原文后手动粘贴。');
  if (markdown.length > 100_000) throw new Error('正文超过 10 万字符，请手动摘录需要的段落。');
  if (isInterstitial(title, markdown)) throw new Error('原站返回了验证或登录提示，请打开原文后手动摘录。');
  return { title, markdown, url: base.href, fetchedAt: new Date().toISOString() };
}

function isInterstitial(title: string, text: string) {
  return /^(?:just a moment\b|attention required!|access denied\b|sign in to continue|安全验证|环境异常|访问验证|微信公众平台\s*验证)/i.test(title)
    || /(?:当前环境异常|环境异常.{0,15}完成验证|请完成安全验证|verify you are human|enable javascript and cookies to continue)/i.test(text.slice(0, 300));
}

const MAX_BYTES = 3 * 1024 * 1024;

// Bound the decompressed body too. Some cross-origin responses have no length header.
async function publicText(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('网页没有返回内容，请打开原文后摘录。');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      void reader.cancel();
      throw new Error('网页超过 3 MB，请打开原文后摘录需要的段落。');
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

function fetchPublic(url: string, accept: string, signal: AbortSignal) {
  return publicGet(url, {
    mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    headers: { Accept: accept }, signal,
  });
}

async function githubArticle(base: URL, { repo, tag }: { repo: string; tag?: string }, signal: AbortSignal): Promise<Article> {
  if (tag) {
    const response = await fetchPublic('https://api.github.com/repos/' + repo + '/releases/tags/' + encodeURIComponent(tag),
      'application/vnd.github+json', signal);
    if (!response.ok) throw new Error('暂时未读到 GitHub 版本说明，请打开原文查看。');
    const release = JSON.parse(await publicText(response));
    if (release?.tag_name !== tag || typeof release.body !== 'string' || !release.body.trim() || release.body.length > 100_000) {
      throw new Error('该版本没有可提取的说明，请打开原文查看。');
    }
    return { title: repo + ' · ' + tag, url: base.href, markdown: release.body.trim(), fetchedAt: new Date().toISOString() };
  }
  // Use the default branch directly for conventional projects. The repository
  // API also resolves alternative names and README locations.
  let res = await fetchPublic('https://raw.githubusercontent.com/' + repo + '/HEAD/README.md', 'text/plain', signal)
    .catch(() => undefined);
  if (!res?.ok && !signal.aborted) {
    res = await fetchPublic('https://api.github.com/repos/' + repo + '/readme', 'application/vnd.github.raw+json', signal);
  }
  if (!res?.ok) {
    if (res?.status === 403 || res?.status === 429) throw new Error('GitHub 暂时限制了读取，请稍后重试或打开项目。');
    throw new Error('未读到公开的项目 README，请打开项目查看。');
  }
  const markdown = (await publicText(res)).trim();
  if (!markdown || /^<(?:!doctype html|html)\b/i.test(markdown) || markdown.length > 100_000) {
    throw new Error('项目 README 为空、格式异常或超过 10 万字符，请打开项目后摘录。');
  }
  return { title: repo + ' · README', url: base.href, markdown, fetchedAt: new Date().toISOString() };
}

// GitHub Pages has no local Node middleware. Request only the original public
// site or its own content API, never forward the link to a public proxy.
export async function readPublicPage(raw: string, stop?: AbortSignal): Promise<Article> {
  const base = articleUrl(raw);
  base.hash = '';
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (stop?.aborted) abort();
  stop?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 12_000);
  try {
    const github = githubRepo(base);
    if (github) return await githubArticle(base, github, controller.signal);
    const response = await fetchPublic(base.href, 'text/html, application/xhtml+xml, text/markdown, text/plain', controller.signal);
    if (response.status === 429) throw new Error('原站限制了读取频率，请稍后重试或打开原文。');
    if (!response.ok) throw new Error('原站返回 HTTP ' + response.status + '，可打开原文后粘贴摘录。');
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!type || !['text/html', 'application/xhtml+xml', 'text/plain', 'text/markdown'].includes(type)) {
      throw new Error('这个链接没有返回可读的网页或文本，请打开原文查看。');
    }
    const text = await publicText(response);
    if (type === 'text/plain' || type === 'text/markdown') {
      if (!text.trim() || text.length > 100_000 || isInterstitial('', text)) throw new Error('没有读到可保存的正文，请打开原文后摘录。');
      return { title: base.hostname, markdown: text.trim(), url: base.href, fetchedAt: new Date().toISOString() };
    }
    return parseArticle(text, base.href);
  } catch (error) {
    if (controller.signal.aborted) throw new Error('读取已中止或超时，请重试或打开原文。');
    if (error instanceof TypeError) {
      throw new Error(base.hostname === 'mp.weixin.qq.com'
        ? '当前无法直接读取公众号文章，请打开原文复制内容，再回来粘贴摘录。'
        : '原站可能限制跨域读取，或网络暂时不可用。可打开原文后粘贴摘录。');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    stop?.removeEventListener('abort', abort);
  }
}

export async function extractArticle(url: string, source?: SourceInfo, stop?: AbortSignal): Promise<Article> {
  const id = resolveXPostId(url, source);
  if (id) return fetchXPost(id, source?.article?.xPost, stop);
  const base = articleUrl(url);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (githubRepo(base) || (!local && import.meta.env.PROD) || location.hostname.endsWith('.github.io')) {
    return readPublicPage(url, stop);
  }
  const response = await fetch('/__xbatch_article?url=' + encodeURIComponent(base.href), {
    headers: { 'X-XBatch-Local': '1' }, ...(stop ? { signal: stop } : {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || typeof result?.html !== 'string' || typeof result.url !== 'string') {
    throw new Error(typeof result?.error === 'string' ? result.error : '正文读取失败，请重试或手动粘贴。');
  }
  return parseArticle(result.html, result.url);
}
