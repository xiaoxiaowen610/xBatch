import type { Material } from '../types';
import { fetchXPost, resolveXPostId } from './fxTwitter';

type Article = NonNullable<Material['article']>;

function articleUrl(raw: string) {
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && !url.port && !url.username && !url.password) return url;
  } catch { /* Fall through to the manual input hint. */ }
  throw new Error('请使用公开 HTTPS 网页，或手动粘贴正文。');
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
  const body = main.querySelector('[itemprop="articleBody"], .post-content, .entry-content, .article-content')
    || main.querySelector('article') || main;
  const heading = body.querySelector('h1') || main.querySelector('h1');
  const title = (heading?.textContent?.trim() || doc.querySelector('meta[property="og:title"]')?.getAttribute('content')
    || doc.querySelector('title')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 500) || base.hostname;
  heading?.remove();
  doc.querySelectorAll('title, header').forEach((node) => node.remove());
  const markdown = toMarkdown(body, base).trim().replace(/\n(?:[ \t]*\n){2,}/g, '\n\n');
  if (!markdown) throw new Error('没有提取到可读正文，请打开原文后手动粘贴。');
  if (markdown.length > 100_000) throw new Error('正文超过 10 万字符，请手动摘录需要的段落。');
  return { title, markdown, url: base.href, fetchedAt: new Date().toISOString() };
}

export async function extractArticle(url: string, source?: Pick<Material, 'relatedSources' | 'article'>): Promise<Article> {
  const id = resolveXPostId(url, source);
  if (id) return fetchXPost(id, source?.article?.xPost);
  const response = await fetch('/__xbatch_article?url=' + encodeURIComponent(articleUrl(url).href), {
    headers: { 'X-XBatch-Local': '1' },
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || typeof result?.html !== 'string' || typeof result.url !== 'string') {
    if (response.status === 404 && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
      throw new Error('静态托管环境暂不支持自动抓网页，请打开原文后使用「手贴摘录」。');
    }
    throw new Error(typeof result?.error === 'string' ? result.error : '正文读取失败，请重试或手动粘贴。');
  }
  return parseArticle(result.html, result.url);
}
