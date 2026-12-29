// Node 24, no npm install required. Reads rising.json + public AI feeds and asks a configured LLM
// to cluster related stories into Chinese TopicBriefs across 7 creator categories.
import { readFile, rename, writeFile } from 'node:fs/promises';
import {
  BRIEF_CATEGORIES,
  normalizeBriefCategory,
  parseTopicBriefSnapshot,
  type BriefSourceItem,
  type TopicBrief,
  type TopicBriefSnapshot,
} from '../src/lib/topicBriefs.ts';
import type { TrendSnapshot } from '../src/lib/trendSnapshot.ts';

export interface RawFeedItem {
  source: string;
  author?: string;
  title: string;
  summary?: string;
  url: string;
  metricLabel?: string;
}

export interface LlmConfig {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  provider?: string;
}

const UA = 'xBatch/1.0 (+https://github.com/xiaoxiaowen610/xBatch)';

function clean(value: unknown, max = 260): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function safeHttp(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  try {
    const u = new URL(raw.trim());
    if (u.username || u.password || !['https:', 'http:'].includes(u.protocol)) return '';
    return u.href;
  } catch {
    return '';
  }
}

async function fetchJson(url: string, request: typeof fetch, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await request(url, {
    headers: { Accept: 'application/json', 'User-Agent': UA, ...headers },
    redirect: 'follow',
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export function extractItemsFromTrends(snapshot?: TrendSnapshot): RawFeedItem[] {
  if (!snapshot?.feeds) return [];
  const items: RawFeedItem[] = [];
  for (const row of snapshot.feeds.X?.items ?? []) {
    const handle = row.postHandle ? `@${row.postHandle}` : 'Tech Twitter';
    const postUrl = row.postId ? `https://x.com/${row.postHandle || 'i'}/status/${row.postId}` : `https://x.com/search?q=${encodeURIComponent(row.title)}`;
    const title = row.postArticleTitle
      ? `${row.postArticleTitle}（X 长文 · ${row.title}）`
      : row.postText
        ? `${row.title} · ${handle}：${row.postText.slice(0, 90)}`
        : `X 科技圈热词：${row.title}`;
    const metric = row.postLikes ? `${row.postLikes} 赞` : row.volume ? `${row.volume} 帖` : `#${row.rank}`;
    items.push({
      source: 'X',
      author: handle,
      title,
      summary: row.postText || `X 科技圈第 ${row.rank}，24h ${row.volume ?? 0} 帖`,
      url: postUrl,
      metricLabel: metric,
    });
  }
  for (const row of snapshot.feeds.HN?.items ?? []) {
    items.push({
      source: 'HN',
      author: row.author || 'Hacker News',
      title: row.title,
      summary: `HN 第 ${row.rank} · ${row.volume ?? 0} 分 · ${row.comments ?? 0} 评`,
      url: safeHttp(row.url) || `https://news.ycombinator.com/item?id=${row.id}`,
      metricLabel: row.volume ? `${row.volume} 分` : `#${row.rank}`,
    });
  }
  for (const row of snapshot.feeds.Bluesky?.items ?? []) {
    items.push({
      source: 'Bluesky',
      author: 'Bluesky',
      title: row.title,
      summary: row.description || '',
      url: row.feedPath ? `https://bsky.app${row.feedPath}` : `https://bsky.app/search?q=${encodeURIComponent(row.title)}`,
      metricLabel: `#${row.rank}`,
    });
  }
  return items;
}

export async function gatherExtraPublicItems(request: typeof fetch = fetch, now = new Date()): Promise<RawFeedItem[]> {
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
  const settled = await Promise.allSettled([
    fetchJson('https://aihot.news/api/v1/hot-topics', request, { 'Accept-Encoding': 'gzip, br' }),
    fetchJson('https://aihot.news/api/v1/items?mode=selected&window=24h&limit=20', request, { 'Accept-Encoding': 'gzip, br' }),
    fetchJson(`https://api.github.com/search/repositories?q=${encodeURIComponent(`(ai OR llm OR agent OR mcp OR prompt) created:>=${since}`)}&sort=stars&order=desc&per_page=8`, request),
    fetchJson('https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit=6', request),
  ]);

  const items: RawFeedItem[] = [];
  for (const idx of [0, 1]) {
    const r = settled[idx];
    if (r.status !== 'fulfilled' || !r.value || typeof r.value !== 'object') continue;
    const rows = (r.value as { items?: Record<string, unknown>[] }).items;
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const title = clean(row.title, 180);
      const links = row.links && typeof row.links === 'object' ? row.links as Record<string, unknown> : {};
      const url = safeHttp(links.original) || safeHttp(links.aihot);
      if (!title || !url) continue;
      const srcName = clean((row.source as Record<string, unknown> | undefined)?.name, 50);
      const isX = /(?:x|twitter)\.com/i.test(url) || /^X[:：]/i.test(srcName);
      const signals = typeof row.signalCount === 'number' ? `${row.signalCount} 信号` : undefined;
      items.push({
        source: isX ? 'X' : 'AIHOT',
        author: srcName || 'AIHOT',
        title,
        summary: clean(row.summary, 240),
        url,
        metricLabel: typeof row.rank === 'number' ? `热榜 #${row.rank}` : signals,
      });
    }
  }

  const gh = settled[2];
  if (gh.status === 'fulfilled' && gh.value && typeof gh.value === 'object') {
    const repos = (gh.value as { items?: Record<string, unknown>[] }).items;
    if (Array.isArray(repos)) {
      for (const repo of repos) {
        const name = clean(repo.full_name, 100);
        const url = safeHttp(repo.html_url);
        const stars = typeof repo.stargazers_count === 'number' ? repo.stargazers_count : 0;
        if (!name || !url) continue;
        items.push({
          source: 'GitHub',
          author: name.split('/')[0],
          title: `${name}：${clean(repo.description, 140)}`,
          summary: clean(repo.description, 240),
          url,
          metricLabel: `${stars} ★`,
        });
      }
    }
  }

  const hf = settled[3];
  if (hf.status === 'fulfilled' && Array.isArray(hf.value)) {
    for (const model of hf.value as Record<string, unknown>[]) {
      const id = clean(model.id, 100);
      const score = typeof model.trendingScore === 'number' ? Math.round(model.trendingScore) : 0;
      if (!id || !id.includes('/')) continue;
      items.push({
        source: 'HuggingFace',
        author: id.split('/')[0],
        title: `${id}（${clean(model.pipeline_tag, 40) || '开源模型'}）`,
        summary: `HuggingFace 飙升分 ${score}，${typeof model.likes === 'number' ? model.likes : 0} 赞`,
        url: `https://huggingface.co/${id}`,
        metricLabel: `飙升 ${score}`,
      });
    }
  }
  return items;
}

function dedupeRawItems(rawItems: RawFeedItem[], max = 75): RawFeedItem[] {
  const seen = new Set<string>();
  const out: RawFeedItem[] = [];
  for (const item of rawItems) {
    const url = safeHttp(item.url);
    const title = clean(item.title, 180);
    if (!url || !title) continue;
    const key = url.toLowerCase().replace(/[?#].*$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...item, url, title, summary: clean(item.summary, 240) });
    if (out.length >= max) break;
  }
  return out;
}

function buildLlmPrompt(items: RawFeedItem[]): { system: string; user: string } {
  const system = [
    '你是资深中文 AI / 独立开发 X(Twitter) 内容主编。',
    '你的任务是把多信源原始线索（英文/中文）聚类加工成「可直接下笔的中文选题简报」。',
    `严格只使用以下 7 个栏目之一：${BRIEF_CATEGORIES.join('、')}。`,
    '核心要求：',
    '1. 合并同题：聊同一事件或同一工具的多条原始线索必须归并到同一个选题包，通过 sourceIndexes 引用它们的编号，绝不编造链接。',
    '2. 100% 简体中文输出：把英文标题和核心信息自然翻译并提炼成中文 X 读者一眼看懂的选题标题。',
    '3. 拒绝空泛套话：recommendReason 必须讲清“为什么现在值得写、打中什么痛点、热度在哪”；commonViews 列出 2-3 条现有文章都在重复的共同观点；missingAngles 列出 1-2 条现有文章都没讲透的真实盲区/差异化切入点，并给每条配一段可直接放进草稿开头、自然口语化的 starter（不要写“本文将介绍”这种 AI 套话）。',
    '4. 均衡覆盖全部 7 个栏目：优先覆盖 Agent、提示词、热点解读、工具拆解、深度认知、羊毛福利（免费额度/VPS/学生包/Token）和值得写长文的大题；有相关线索的栏目尽量产出 2-4 条，避免集中在单一栏目。',
    '5. 严格返回 JSON 对象，不要输出任何额外解释或 markdown 代码块外文字，结构为：',
    '{"briefs":[{"id":"short-slug","category":"Agent","title":"中文选题标题","oneLiner":"一句话判断","recommendReason":"详细推荐理由","commonViews":["共同观点1","共同观点2"],"missingAngles":[{"angle":"缺失观点或切入盲区","starter":"可直接作为首段的口语化开头\\n\\n"}],"suggestedKind":"short","outline":["可选长文要点1","要点2"],"sourceIndexes":[1,4],"heatScore":88}]}',
  ].join('\n');

  const catalog = items
    .map((item, i) => `[${i + 1}] (${item.source}${item.author ? ` · ${item.author}` : ''}${item.metricLabel ? ` · ${item.metricLabel}` : ''}) ${item.title}${item.summary ? ` | ${item.summary}` : ''}`)
    .join('\n');

  const user = `请从下面 ${items.length} 条最新原始线索中，聚合并加工出 16 到 24 个高质量中文选题包（尽量覆盖全部 7 个栏目，有相关线索的栏目至少产出 2 条）：\n\n${catalog}`;
  return { system, user };
}

function extractJsonText(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) return fenced[1].trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

async function callLlm(
  prompt: { system: string; user: string },
  config: LlmConfig,
  request: typeof fetch,
): Promise<{ content: string; model: string }> {
  const model = (config.model || '').trim() || (config.provider === 'gemini' ? 'gemini-2.5-flash' : 'deepseek-chat');
  const isGemini = config.provider === 'gemini'
    || Boolean(config.baseUrl && config.baseUrl.includes('generativelanguage.googleapis.com'))
    || (!config.baseUrl && /^gemini-/i.test(model));

  if (isGemini) {
    const base = (config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    const endpoint = base.includes(':generateContent') ? base : `${base}/models/${encodeURIComponent(model)}:generateContent`;
    const res = await request(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: prompt.system }] },
        contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.3, maxOutputTokens: 8192 },
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    if (!text.trim()) throw new Error('Gemini returned empty response');
    return { content: text, model };
  }

  const base = (config.baseUrl || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const res = await request(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      max_tokens: 8192,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json() as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content || '';
  if (!text.trim()) throw new Error('LLM returned empty response');
  return { content: text, model };
}

export function mapLlmBriefs(rawJsonText: string, catalog: RawFeedItem[], nowIso: string, model: string): TopicBriefSnapshot {
  const parsed = JSON.parse(extractJsonText(rawJsonText)) as { briefs?: Record<string, unknown>[] };
  if (!Array.isArray(parsed?.briefs)) throw new Error('LLM JSON missing briefs array');

  const mapped: TopicBrief[] = [];
  for (let i = 0; i < parsed.briefs.length; i += 1) {
    const row = parsed.briefs[i];
    if (!row || typeof row !== 'object') continue;
    const category = normalizeBriefCategory(row.category);
    if (!category) continue;
    const indexes = Array.isArray(row.sourceIndexes)
      ? [...new Set(row.sourceIndexes.map(n => Number(n)).filter(n => Number.isInteger(n) && n >= 1 && n <= catalog.length))]
      : [];
    const sources: BriefSourceItem[] = indexes.map(idx => {
      const src = catalog[idx - 1];
      return {
        title: src.title,
        source: src.source,
        url: src.url,
        ...(src.author ? { author: src.author } : {}),
        ...(src.metricLabel ? { metricLabel: src.metricLabel } : {}),
      };
    });
    if (!sources.length) continue;

    mapped.push({
      id: clean(row.id, 60) || `brief-${nowIso.slice(0, 10)}-${i + 1}`,
      category,
      title: clean(row.title, 120),
      oneLiner: clean(row.oneLiner, 200),
      recommendReason: clean(row.recommendReason, 400),
      commonViews: Array.isArray(row.commonViews) ? row.commonViews.map(v => clean(v, 180)).filter(Boolean) : [],
      missingAngles: Array.isArray(row.missingAngles)
        ? row.missingAngles
          .map(a => {
            if (typeof a === 'string') return { angle: clean(a, 180), starter: clean(a, 300) };
            if (!a || typeof a !== 'object') return null;
            const ao = a as Record<string, unknown>;
            const angle = clean(ao.angle, 180);
            const starter = typeof ao.starter === 'string' ? ao.starter.trim().slice(0, 400) : angle;
            return angle ? { angle, starter } : null;
          })
          .filter((a): a is { angle: string; starter: string } => Boolean(a))
        : [],
      suggestedKind: row.suggestedKind === 'long' || category === '长文内容' ? 'long' : 'short',
      outline: Array.isArray(row.outline) ? row.outline.map(o => clean(o, 120)).filter(Boolean) : undefined,
      sources,
      heatScore: typeof row.heatScore === 'number' && Number.isFinite(row.heatScore) ? Math.round(row.heatScore) : 75,
      updatedAt: nowIso,
    });
  }

  return parseTopicBriefSnapshot({
    version: 1,
    generatedAt: nowIso,
    model,
    briefs: mapped,
  });
}

export async function generateBriefs(options: {
  trendSnapshot?: TrendSnapshot;
  extraItems?: RawFeedItem[];
  llm: LlmConfig;
  request?: typeof fetch;
  now?: Date;
}): Promise<TopicBriefSnapshot> {
  const request = options.request ?? fetch;
  const now = options.now ?? new Date();
  const extra = options.extraItems ?? await gatherExtraPublicItems(request, now);
  const combined = dedupeRawItems([...extractItemsFromTrends(options.trendSnapshot), ...extra], 75);
  if (!combined.length) throw new Error('No raw items available to build topic briefs.');
  const prompt = buildLlmPrompt(combined);
  const { content, model } = await callLlm(prompt, options.llm, request);
  const snapshot = mapLlmBriefs(content, combined, now.toISOString(), model);
  if (!snapshot.briefs.length) throw new Error('LLM produced zero valid topic briefs.');
  return snapshot;
}

if (import.meta.main) {
  const [risingPath, outPath] = process.argv.slice(2);
  if (!risingPath || !outPath) {
    console.error('Usage: node scripts/generate-briefs.mts <rising.json> <briefs.json>');
    process.exit(1);
  }
  const apiKey = (process.env.LLM_API_KEY || '').trim();
  if (!apiKey) {
    console.log('LLM_API_KEY not configured; skipping LLM topic briefs generation.');
    process.exit(0);
  }
  const trendSnapshot = await readFile(risingPath, 'utf8')
    .then(text => JSON.parse(text) as TrendSnapshot)
    .catch(() => undefined);
  const snapshot = await generateBriefs({
    trendSnapshot,
    llm: {
      apiKey,
      baseUrl: process.env.LLM_BASE_URL,
      model: process.env.LLM_MODEL,
      provider: process.env.LLM_PROVIDER,
    },
  });
  const tmp = `${outPath}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(snapshot, null, 2) + '\n');
  await rename(tmp, outPath);
  console.log(`briefs ok ${snapshot.briefs.length} (${snapshot.model}) ${snapshot.generatedAt}`);
}
