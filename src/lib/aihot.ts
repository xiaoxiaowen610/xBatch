import { createFeedReader } from '../../supabase/functions/aihot-feed/feed.ts';
import { supabase } from './cloud';
import type { DiscoverCandidate } from './discover';
import { isBenefitTitle } from './discoverClassification';
import { normalizeMaterialUrl } from './materials';

const readPublic = createFeedReader();

interface PublicItem {
  id?: string;
  title?: string;
  summary?: string;
  source?: { name?: string };
  links?: { original?: string; aihot?: string; story?: string };
  attribution?: { name?: string; url?: string };
  category?: string;
  publishedAt?: string;
  latestAt?: string;
  rank?: number;
  signalCount?: number;
  storyPublicId?: string;
  sourceNames?: string[];
}

function publicUrl(raw?: string) {
  if (typeof raw !== 'string') return '';
  try {
    const url = new URL(raw);
    if (url.username || url.password || !['https:', 'http:'].includes(url.protocol)) return '';
    return url.href;
  } catch {
    return '';
  }
}

function clean(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function dayGroup(date: Date, now: Date): DiscoverCandidate['dayGroup'] {
  const diff = (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
    - Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) / 86_400_000;
  return diff === 0 ? '今天' : diff === 1 ? '昨天' : diff === 2 ? '前天' : '其他日期';
}

const MACRO_NOISE_RE =
  /海力士|HBM\d|晶圆|光刻机|代工厂?|存储芯片|内存涨价|半导体|营收|财报|净利润|市值|股价|涨停|跌停|上市|IPO|估值|融资\s*\d|领投|收购|反垄断|关税|出口管制|芯片禁令|诉讼|起诉|专利战|裁员|罢工|董事会|人事变动|高管离职|首富|\b(?:HBM4|DRAM|NAND|TSMC|SK\s*Hynix|earnings|quarterly revenue|stock price|market cap|antitrust|lawsuit|layoffs?|tariff|IPO|funding round)\b/i;

const ACTIONABLE_BUILDER_RE =
  /开源|发布新|推出新|上线新|教程|指南|提示词|工作流|智能体|插件|扩展|免费|福利|额度|实测|评测|测评|对比|代码|编程|\b(?:open[- ]?source|github|hugging\s*face|claude\s*code|codex|cursor|mcp|cli|sdk|api|agent|skills?|comfyui|prompt|workflow|tutorial|benchmark|v\d+\.\d+)\b/i;

export function isMacroIndustryNoise(title: string, summary = ''): boolean {
  const combined = `${title} ${summary}`;
  if (!MACRO_NOISE_RE.test(combined)) return false;
  return !ACTIONABLE_BUILDER_RE.test(title);
}

export function mapAihotFeed(feed: Awaited<ReturnType<typeof readPublic>>, now = new Date()) {
  const candidates: DiscoverCandidate[] = [];
  const seen = new Set<string>();
  for (const raw of [...feed.hot.slice(0, 10), ...feed.selected.slice(0, 20)]) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as PublicItem;
    const id = clean(item.id);
    const title = clean(item.title);
    const canonical = publicUrl(item.links?.aihot) || publicUrl(item.attribution?.url);
    const original = publicUrl(item.links?.original);
    const story = publicUrl(item.links?.story);
    const url = original || canonical;
    const normalizedUrl = normalizeMaterialUrl(url);
    const eventId = 'aihot-' + (clean(item.storyPublicId) || id);
    const published = clean(item.publishedAt);
    const date = new Date(published || clean(item.latestAt));
    if (!id || !title || !normalizedUrl || !Number.isFinite(date.getTime())) continue;
    if (isMacroIndustryNoise(title, clean(item.summary))) continue;
    if (seen.has(id) || seen.has(normalizedUrl) || seen.has(eventId)) continue;
    seen.add(id);
    seen.add(eventId);
    seen.add(normalizedUrl);

    const host = new URL(url).hostname;
    const xPost = /(^|\.)(x|twitter)\.com$/i.test(host) || /^X[:：]/i.test(clean(item.source?.name));
    const repo = host === 'github.com';
    const coding = /\b(claude code|codex|cursor|mcp|cli|sdk|coding)\b|编程|代码|开发工具/i.test(title);
    const tutorial = item.category === 'tip' || /教程|入门指南|\b(tutorial|how to|step-by-step)\b/i.test(title);
    const prompt = /提示词|\bprompts?\b/i.test(title);
    const benefit = isBenefitTitle(title);
    const channels: DiscoverCandidate['channels'] = ['AI 热点'];
    if (xPost) channels.push('X 社区');
    if (repo) channels.push('开源项目');
    if (tutorial) channels.push('实用教程');
    if (prompt) channels.push('提示词');
    if (benefit) channels.push('福利资源');
    const author = clean(item.source?.name) || host;
    const publishedLabel = date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const ranked = Number.isInteger(item.rank) && Number(item.rank) > 0;
    const sources = Array.isArray(item.sourceNames) ? item.sourceNames.map(clean).filter(Boolean) : [];
    const context = sources.length
      ? '相关报道与讨论 · ' + sources.slice(0, 3).join('、')
      : '收录自 ' + author + '。打开原文核实完整背景与发布时间。';
    candidates.push({
      id: 'aihot-' + id, eventId, title, shortTitle: title, channels, url, normalizedUrl, source: 'AIHOT', author,
      publishedAt: date.toISOString(), publishedLabel: (published ? '' : '更新 ') + publishedLabel, dayGroup: dayGroup(date, now),
      fetchedAt: new Date(feed.fetchedAt).toISOString(),
      bucket: benefit ? 'benefit' : repo ? 'github_oss' : coding ? 'coding_tools' : tutorial || prompt ? 'tutorial_prompt' : 'ai_hot',
      category: benefit ? 'benefit' : repo ? 'opensource' : prompt ? 'prompt' : tutorial ? 'tutorial' : 'link',
      topicTag: /视频|剪辑|分镜|\b(video|sora|veo)\b/i.test(title) ? '视频制作' : /绘图|图像|生图|海报/.test(title) ? '绘图'
        : /建站|搭建网站|\b(website|vps|saas)\b/i.test(title) ? '建站' : coding ? 'AI 编程'
          : /模型|\b(llms?|gemini|gpt|claude|deepseek|qwen)\b/i.test(title) ? '模型' : /写作|长文/.test(title) ? '写作' : '效率工具',
      artKind: repo ? 'github' : xPost ? 'x_post' : benefit ? 'benefit' : 'code',
      benefit: benefit ? { officialUrl: '', regionAccount: '', costRenewal: '', claimLimit: '', verifiedAt: '', expiresAt: '' } : undefined,
      query: title.slice(0, 80),
      // Keep the machine digest out of the material saved to personal history.
      summary: ['线索来源 · ' + author, canonical && 'AIHOT ' + canonical, story && '事件 ' + story].filter(Boolean).join('\n'),
      excerpt: clean(item.summary) || context,
      angle: benefit ? '核实领取资格、地区、续费和截止日，附官方条款。'
        : repo || coding ? '用自己的项目复现一个任务，记录步骤、耗时和一次失败。'
          : tutorial || prompt ? '把教程压成三步，给出可复用的输入和实际输出。'
            : /模型|API|发布|更新/.test(title) ? '找出一个对日常工作有影响的变化，和上一个版本做对照。'
              : '找出报道中的原始声明，区分已确认事实和仍需验证的说法。',
      rank: ranked ? item.rank : undefined,
      heat: ranked && Number.isFinite(item.signalCount) ? item.signalCount : undefined,
      signalValue: Number.isFinite(item.signalCount) ? Number(item.signalCount) : undefined,
      signalUnit: Number.isFinite(item.signalCount) ? '信号' : undefined,
      relatedSources: [
        ...(canonical ? [{ source: clean(item.attribution?.name) || 'AIHOT', author, title: '收录页', url: canonical }] : []),
        ...(story ? [{ source: 'AIHOT', author, title: '事件时间线', url: story }] : []),
      ],
    });
  }
  return candidates;
}

export interface AihotSnapshot {
  candidates: DiscoverCandidate[];
  fetchedAt: number;
  expiresAt: number;
  warning?: string;
}

let latest: AihotSnapshot | undefined;
export function cachedAihot() {
  return latest && latest.expiresAt > Date.now() ? latest : undefined;
}

export async function loadAihot(signedIn: boolean): Promise<AihotSnapshot> {
  if (!navigator.onLine) throw new Error('当前离线，联网后再更新。');
  let feed: Awaited<ReturnType<typeof readPublic>>;
  if (signedIn) {
    if (!supabase) throw new Error('尚未配置工作台云端。');
    const { data, error } = await supabase.functions.invoke('aihot-feed', { signal: AbortSignal.timeout(17_000) });
    if (error || !data) throw new Error('云端热点更新失败，请检查登录、网络和 aihot-feed 部署。');
    feed = data;
  } else if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    const response = await fetch('/__xbatch_aihot', {
      headers: { 'X-XBatch-Local': '1' }, signal: AbortSignal.timeout(13_000), cache: 'no-store',
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.error || 'AIHOT 暂时无法访问，请稍后重试。');
    feed = data;
  } else {
    feed = await readPublic().catch(() => { throw new Error('AIHOT 暂时无法访问，请稍后重试。'); });
  }
  if (!feed || !Array.isArray(feed.hot) || !Array.isArray(feed.selected) || !Number.isFinite(feed.fetchedAt) || !Number.isFinite(feed.expiresAt)) {
    throw new Error('AIHOT 响应格式异常。');
  }
  const candidates = mapAihotFeed(feed);
  if (!candidates.length && (feed.hot.length || feed.selected.length)) throw new Error('未找到可用的公开来源。');
  latest = { candidates, fetchedAt: feed.fetchedAt, expiresAt: feed.expiresAt, warning: feed.warning };
  return latest;
}
