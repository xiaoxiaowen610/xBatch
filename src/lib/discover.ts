import { classifyCandidate, MAIN_CATEGORIES, type DiscoverFormat } from './discoverClassification';
import { isBenefitExpired, normalizeMaterialUrl } from './materials';
import type { BenefitDetails, Material, MaterialCategory } from '../types';
import type { Recommendation } from './recommendations';

export type DiscoverChannel =
  | '为你推荐'
  | 'AI 热点'
  | 'X 社区'
  | '开源项目'
  | '福利资源'
  | '实用教程'
  | '提示词'
  | '官方更新';

export type DiscoverTopicTag =
  | '全部'
  | 'AI 编程'
  | '模型'
  | '视频制作'
  | '绘图'
  | '写作'
  | '建站'
  | '效率工具';

export type QuotaBucket = 'ai_hot' | 'coding_tools' | 'github_oss' | 'benefit' | 'tutorial_prompt';

export type DiscoverRoute = 'agent' | 'video' | 'indie' | 'growth';
export const DISCOVER_TABS = ['今日推荐', '全部', ...MAIN_CATEGORIES] as const;
export type DiscoverTab = typeof DISCOVER_TABS[number];

export const DISCOVER_ROUTES: { id: DiscoverRoute; label: string; hint: string }[] = [
  { id: 'agent', label: '模型与 Agent', hint: '拆解大模型、Agent 与 Skills' },
  { id: 'video', label: 'AI 视频', hint: 'AI 视频与生图工作流' },
  { id: 'indie', label: '独立开发', hint: '用 AI 构建产品、独立开发' },
  { id: 'growth', label: '内容增长', hint: '内容营销、分发与增长复盘' },
];

export interface DiscoverCandidate {
  id: string;
  eventId: string;
  bucket: QuotaBucket;
  channels: Exclude<DiscoverChannel, '为你推荐'>[];
  route?: DiscoverRoute;
  title: string;
  shortTitle: string;
  summary: string;
  angle: string;
  query: string;
  url: string;
  normalizedUrl: string;
  source: 'AIHOT' | 'GitHub' | 'HN' | 'HuggingFace' | 'ProductHunt' | 'X' | 'Bluesky' | '官方' | 'RSS';
  author: string;
  category: MaterialCategory;
  topicTag: Exclude<DiscoverTopicTag, '全部'>;
  publishedLabel: string;
  publishedAt?: string;
  dayGroup: '今天' | '昨天' | '前天' | '其他日期';
  fetchedAt: string;
  heat?: number;
  rank?: number;
  excerpt?: string;
  signalValue?: number;
  signalUnit?: '信号' | '星标' | '赞' | '飙升';
  risingScore?: number;
  velocityLabel?: string;
  growthLabel?: string;
  recommendReason?: string;
  recommendation?: Recommendation;
  aggregatedCount?: number;
  artKind: 'claude_batch' | 'codex_cli' | 'video_consistency' | 'poster_prompt' | 'github' | 'x_post' | 'benefit' | 'code';
  benefit?: BenefitDetails;
  relatedSources?: { source: string; author: string; title: string; url: string }[];
}

export interface HotRankEntry {
  rank: number;
  candidateId: string;
  eventId: string;
  title: string;
  heat: number;
  url: string;
  sourceLabel?: string;
  metricLabel?: string;
}

const SEED_TIME = '2026-12-26T20:00:00.000Z';

function seedCandidate(raw: Omit<DiscoverCandidate, 'normalizedUrl' | 'fetchedAt'>): DiscoverCandidate {
  return {
    ...raw,
    normalizedUrl: normalizeMaterialUrl(raw.url),
    fetchedAt: SEED_TIME,
  };
}

export const SEED_DISCOVER_CANDIDATES: DiscoverCandidate[] = [
  seedCandidate({
    id: 'hot-claude-batch',
    eventId: 'evt-claude-batch',
    bucket: 'ai_hot',
    channels: ['AI 热点', '实用教程'],
    title: 'Claude Code 的 /batch 适合哪些任务？',
    shortTitle: 'Claude Code 批量任务',
    summary: '给一批文件改名和重构一处公共接口，哪一种更适合拆开并行？先看任务之间有没有依赖。',
    angle: '拿一次组件改名做对照，记录耗时和漏改的文件。',
    query: 'Claude Code /batch',
    url: 'https://aihot.news/items/uvcey9dqk2c1m2hjzgsb5t1w2',
    source: 'AIHOT',
    author: 'AIHOT 精选',
    category: 'tutorial',
    topicTag: 'AI 编程',
    publishedLabel: '12 分钟前',
    dayGroup: '今天',
    heat: 98,
    artKind: 'claude_batch',
    relatedSources: [
      { source: 'GitHub', author: 'anthropics/claude-code', title: 'Claude Code Releases', url: 'https://github.com/anthropics/claude-code/releases' },
    ],
  }),
  seedCandidate({
    id: 'hot-codex-cli',
    eventId: 'evt-codex-cli',
    bucket: 'coding_tools',
    channels: ['官方更新', '实用教程'],
    title: 'Codex 更新后，哪些开发步骤能省下来？',
    shortTitle: 'Codex CLI 新版本',
    summary: '从版本记录里挑一项影响日常开发的变化。用昨天的任务再跑一遍，对比修改范围和手动操作次数。',
    angle: '用同一条指令重跑旧任务，贴出两版代码差异。',
    query: 'Codex CLI',
    url: 'https://github.com/openai/codex/releases',
    source: '官方',
    author: 'OpenAI',
    category: 'tutorial',
    topicTag: 'AI 编程',
    publishedLabel: '28 分钟前',
    dayGroup: '今天',
    heat: 94,
    artKind: 'codex_cli',
  }),
  seedCandidate({
    id: 'hot-markitdown',
    eventId: 'evt-markitdown',
    bucket: 'github_oss',
    channels: ['开源项目'],
    title: '把网页转成干净的 Markdown，交给 AI 读',
    shortTitle: 'MarkItDown 文档转换',
    summary: '拿同一份带表格的文档，比较直接粘贴和先转换再提问的差别。',
    angle: '对比表格转换前后的错行和漏列。',
    query: 'MarkItDown',
    url: 'https://github.com/microsoft/markitdown',
    source: 'GitHub',
    author: 'microsoft / markitdown',
    category: 'opensource',
    topicTag: '效率工具',
    publishedLabel: '18 分钟前',
    dayGroup: '今天',
    heat: 91,
    artKind: 'github',
  }),
  seedCandidate({
    id: 'hot-video-consistency',
    eventId: 'evt-video-consistency',
    bucket: 'ai_hot',
    channels: ['AI 热点', '实用教程'],
    title: 'AI 视频换了镜头，怎么让主角不变？',
    shortTitle: 'AI 视频角色一致性',
    summary: '用同一份分镜脚本，分别从文字和参考图生成三段视频。对照第一帧和最后一帧，看看哪些特征更稳定。',
    angle: '把最容易穿帮的三帧拼成一张图，附上分镜提示词。',
    query: 'AI 视频 角色一致性',
    url: 'https://aihot.news/hot',
    source: 'AIHOT',
    author: 'AIHOT 精选',
    category: 'tutorial',
    topicTag: '视频制作',
    publishedLabel: '42 分钟前',
    dayGroup: '今天',
    heat: 86,
    artKind: 'video_consistency',
  }),
  seedCandidate({
    id: 'hot-hunyuan-local',
    eventId: 'evt-hunyuan-local',
    bucket: 'ai_hot',
    channels: ['AI 热点', '开源项目'],
    title: '本地跑一个轻量模型，要留多少内存？',
    shortTitle: '混元模型本地部署',
    summary: '先看项目的部署说明，再测本机的启动时间、内存峰值和首字延迟。',
    angle: '写清机器配置和测试输入，让读者能对照自己的设备。',
    query: 'Hy4.1 flash',
    url: 'https://github.com/Tencent-Hunyuan/Hy4.1-flash',
    source: 'GitHub',
    author: 'Tencent Hunyuan',
    category: 'opensource',
    topicTag: '模型',
    publishedLabel: '1 小时前',
    dayGroup: '今天',
    heat: 82,
    artKind: 'github',
  }),
  seedCandidate({
    id: 'hot-project-docs',
    eventId: 'evt-project-docs',
    bucket: 'coding_tools',
    channels: ['X 社区', '实用教程'],
    title: '给编程助手的项目说明，怎样拆成几份？',
    shortTitle: '项目说明文件怎么写',
    summary: '把产品约束、设计要求和安全检查分开放，再比较编程时实际读到了哪些文件。',
    angle: '公开一份精简目录，解释每个文件能避免哪种返工。',
    query: 'Claude Code project docs',
    url: 'https://x.com/bcherny/status/2135821797371326959',
    source: 'X',
    author: '@bcherny',
    category: 'tutorial',
    topicTag: 'AI 编程',
    publishedLabel: '2 小时前',
    dayGroup: '今天',
    heat: 78,
    artKind: 'x_post',
  }),
  seedCandidate({
    id: 'hot-openrouter-cost',
    eventId: 'evt-openrouter-cost',
    bucket: 'tutorial_prompt',
    channels: ['实用教程'],
    title: '切换模型前，先算一遍任务成本',
    shortTitle: '模型调用成本对比',
    summary: '用真实输入和输出长度估算一次任务的花费，把重试成本也计入。',
    angle: '做一张 100 次调用的对照表，标注估算假设。',
    query: 'OpenRouter pricing',
    url: 'https://aihot.news/items/mjqlt5wvlnw062gh2qn5xq126',
    source: 'AIHOT',
    author: 'OpenRouter',
    category: 'link',
    topicTag: '模型',
    publishedLabel: '3 小时前',
    dayGroup: '今天',
    heat: 74,
    artKind: 'code',
  }),
  seedCandidate({
    id: 'hot-ollama-notes',
    eventId: 'evt-ollama-notes',
    bucket: 'github_oss',
    channels: ['开源项目'],
    title: '用本地模型整理私人的灵感笔记',
    shortTitle: '本地模型整理笔记',
    summary: '从十条日常笔记开始，比较本地模型和手动分组的结果。',
    angle: '十条私人笔记，比较本地和手动分类的用时。',
    query: 'Ollama',
    url: 'https://github.com/ollama/ollama',
    source: 'GitHub',
    author: 'ollama / ollama',
    category: 'opensource',
    topicTag: '模型',
    publishedLabel: '4 小时前',
    dayGroup: '今天',
    heat: 72,
    artKind: 'github',
  }),
  seedCandidate({
    id: 'hot-poster-prompt',
    eventId: 'evt-poster-prompt',
    bucket: 'tutorial_prompt',
    channels: ['提示词'],
    title: '拆解一张日式旅行海报的提示词',
    shortTitle: '旅行海报的提示词',
    summary: '按主体、构图、配色和留白拆分提示词，每次只改一个变量。',
    angle: '给出一张对照图和可替换的提示词模板。',
    query: '旅行海报 提示词',
    url: 'https://aihot.news/prompts',
    source: 'AIHOT',
    author: 'AIHOT 灵感库',
    category: 'prompt',
    topicTag: '绘图',
    publishedLabel: '昨天',
    dayGroup: '昨天',
    heat: 67,
    artKind: 'poster_prompt',
  }),
  seedCandidate({
    id: 'hot-github-edu',
    eventId: 'evt-github-edu',
    bucket: 'benefit',
    channels: ['福利资源'],
    title: 'GitHub 学生开发包里，哪些权益适合做 AI 原型？',
    shortTitle: '学生开发包权益',
    summary: '先确认学生身份与地区限制，再对比域名、部署和开发工具的可用期。',
    angle: '列清申请条件，注明哪些权益需要续费。',
    query: 'GitHub Education',
    url: 'https://education.github.com/pack',
    source: '官方',
    author: 'GitHub Education',
    category: 'benefit',
    topicTag: '建站',
    publishedLabel: '2 小时前',
    dayGroup: '今天',
    heat: 61,
    artKind: 'benefit',
    benefit: {
      officialUrl: 'https://education.github.com/pack',
      regionAccount: '需在读学生邮箱或学籍认证',
      costRenewal: '首年或学籍期内免费，部分第三方权益到期按标准价续费',
      claimLimit: '每个认证账号限领 1 次',
      verifiedAt: '',
      expiresAt: '',
    },
  }),
  seedCandidate({
    id: 'hot-github-changelog',
    eventId: 'evt-github-changelog',
    bucket: 'coding_tools',
    channels: ['官方更新', '实用教程'],
    title: '把零散的更新日志整理成一份中文速读',
    shortTitle: 'GitHub 版本速读',
    summary: '只选一项改变工作方式的更新，给出适用场景和一条注意事项。',
    angle: '找一处更新，配图说明操作前后的变化。',
    query: 'GitHub changelog',
    url: 'https://github.blog/changelog/feed/',
    source: 'RSS',
    author: 'GitHub Changelog',
    category: 'link',
    topicTag: 'AI 编程',
    publishedLabel: '昨天',
    dayGroup: '昨天',
    artKind: 'code',
  }),
  seedCandidate({
    id: 'hot-workers-pricing',
    eventId: 'evt-workers-pricing',
    bucket: 'benefit',
    channels: ['福利资源', '官方更新'],
    title: '部署 AI 小工具前，先看清免费计划的使用边界',
    shortTitle: 'Workers 免费额度',
    summary: '核对请求量、执行时长和超出额度后的处理，再估一笔真实成本。',
    angle: '列出免费额度和第一次付费的触发条件。',
    query: 'Workers pricing',
    url: 'https://developers.cloudflare.com/workers/platform/pricing/',
    source: '官方',
    author: 'Cloudflare Workers',
    category: 'benefit',
    topicTag: '建站',
    publishedLabel: '前天',
    dayGroup: '前天',
    artKind: 'benefit',
    benefit: {
      officialUrl: 'https://developers.cloudflare.com/workers/platform/pricing/',
      regionAccount: '全球注册账号通用，超额能力需绑定支付方式',
      costRenewal: 'Free 档每日 10 万次请求免费，付费档 $5/月起自动续费',
      claimLimit: '单账号共享免费配额，单次请求 CPU 时间受限',
      verifiedAt: '',
      expiresAt: '',
    },
  }),
  seedCandidate({
    id: 'hot-short-to-long',
    eventId: 'evt-short-to-long',
    bucket: 'tutorial_prompt',
    channels: ['X 社区', '实用教程'],
    title: '先发短帖，再把一周的实测拼成长文',
    shortTitle: '短帖怎么整理成长文',
    summary: '选三条自己的实测帖，补齐评论区没回答的问题，试着还原一篇完整教程。',
    angle: '用自己的一周短帖试写一份长文目录。',
    query: '短帖 长文 写作',
    url: 'https://x.com/leaf_sanren/status/2135728087769989421',
    source: 'X',
    author: '@leaf_sanren',
    category: 'tutorial',
    topicTag: '写作',
    publishedLabel: '46 分钟前',
    dayGroup: '今天',
    artKind: 'x_post',
  }),
  seedCandidate({
    id: 'hot-stranger-readable',
    eventId: 'evt-stranger-readable',
    bucket: 'tutorial_prompt',
    channels: ['X 社区', '实用教程'],
    title: '同一个选题，怎样让陌生读者也能看懂？',
    shortTitle: '新读者能看懂的教程',
    summary: '把最近一篇开发日志改写成「遇到的问题、解决办法、实际结果」，再比较阅读反馈。',
    angle: '把同一段话给两位新读者看。',
    query: '写作 读者',
    url: 'https://x.com/_sgarbini/status/2135661813052395989',
    source: 'X',
    author: '@_sgarbini',
    category: 'tutorial',
    topicTag: '写作',
    publishedLabel: '昨天',
    dayGroup: '昨天',
    artKind: 'x_post',
  }),
  seedCandidate({
    id: 'indie-landing', eventId: 'evt-indie-landing', bucket: 'tutorial_prompt',
    channels: ['实用教程'], title: '独立开发复盘：上线 SaaS 前怎样验证需求？',
    shortTitle: '用落地页验证需求', summary: '创建一个落地页，收集愿意参加试用的读者反馈。',
    angle: '对比访谈和试用报名，列出值得优先开发的功能。', query: 'SaaS MVP',
    url: 'https://example.org/saas-mvp', source: 'RSS', author: '独立开发示例',
    category: 'link', topicTag: '建站', publishedLabel: '昨天', dayGroup: '昨天', artKind: 'code',
  }),
];

function compactSourceTag(source: DiscoverCandidate['source']): string {
  if (source === 'HuggingFace') return 'HF';
  if (source === 'ProductHunt') return 'PH';
  return source;
}

export function buildHotRankList(candidates: DiscoverCandidate[]): HotRankEntry[] {
  const seenEvents = new Set<string>();
  const ranked: HotRankEntry[] = [];
  const hasVelocitySignals = candidates.some((item) => typeof item.risingScore === 'number');

  if (hasVelocitySignals) {
    const scoreOf = (item: DiscoverCandidate) => {
      const base =
        item.risingScore
        ?? (item.rank ? Math.max(10, 95 - item.rank * 7) : item.heat ? Math.min(80, item.heat) : 0);
      const surge = isMaterialSurge(item.growthLabel) ? 40 : 0;
      const fresh = item.dayGroup === '今天' ? 18 : item.dayGroup === '昨天' ? 6 : 0;
      return base + surge + fresh;
    };
    const sorted = [...candidates]
      .filter((item) => typeof item.risingScore === 'number' || typeof item.heat === 'number')
      .sort((a, b) => scoreOf(b) - scoreOf(a));

    const sourceCounts = new Map<string, number>();
    const prioritized: DiscoverCandidate[] = [];
    const overflow: DiscoverCandidate[] = [];
    for (const item of sorted) {
      if (seenEvents.has(item.eventId)) continue;
      seenEvents.add(item.eventId);
      const count = sourceCounts.get(item.source) || 0;
      if (count >= 4 && sorted.length > 10) overflow.push(item);
      else prioritized.push(item);
      sourceCounts.set(item.source, count + 1);
    }
    // Fill any remaining slots when only one or two sources have matches.
    for (const item of [...prioritized, ...overflow]) {
      ranked.push({
        rank: ranked.length + 1,
        candidateId: item.id,
        eventId: item.eventId,
        title: item.shortTitle || item.title,
        heat: Math.round(item.risingScore ?? item.heat ?? 0),
        url: item.url,
        sourceLabel: compactSourceTag(item.source),
        metricLabel: item.velocityLabel?.replace(/^[⚡🔥🚀]\s*/u, '') || (item.heat ? `${item.heat} 热度` : undefined),
      });
      if (ranked.length >= 10) break;
    }
    return ranked;
  }

  const sorted = [...candidates]
    .filter((item) => typeof item.heat === 'number')
    .sort((a, b) => a.rank && b.rank ? a.rank - b.rank : (b.heat || 0) - (a.heat || 0));
  for (const item of sorted) {
    if (seenEvents.has(item.eventId)) continue;
    seenEvents.add(item.eventId);
    ranked.push({
      rank: item.rank ?? ranked.length + 1,
      candidateId: item.id,
      eventId: item.eventId,
      title: item.shortTitle || item.title,
      heat: item.heat || 0,
      url: item.url,
    });
    if (ranked.length >= 10) break;
  }
  return ranked;
}

export const DISCOVER_PERIODS = ['今天', '近 24 小时', '近 3 天', '近 7 天'] as const;
export const DISCOVER_SORTS = ['飙升优先', '最新优先', '热度优先', '推荐优先'] as const;
export interface DiscoverFilters {
  source: DiscoverCandidate['source'] | '';
  format: DiscoverFormat | '';
  period: typeof DISCOVER_PERIODS[number] | '';
  status: '未读' | '已读' | '已收藏' | '已忽略' | '';
  sort: typeof DISCOVER_SORTS[number];
}

export const DEFAULT_FILTERS: DiscoverFilters = {
  source: '', format: '', period: '', status: '', sort: '最新优先',
};

interface DiscoverFilterOptions {
  tab: DiscoverTab;
  filters: DiscoverFilters;
  keyword: string;
  mutedIds: ReadonlySet<string>;
  savedMaterials: Material[];
  recommended: DiscoverCandidate[];
  readKeys?: ReadonlySet<string>;
  seenCounts?: Record<string, number>;
  eventKeyOf?: (item: DiscoverCandidate) => string;
  now?: Date;
}

// Real feeds supply ISO timestamps. Demo entries have only relative display labels.
function publicationTime(item: DiscoverCandidate, now: Date) {
  if (item.publishedAt) return Date.parse(item.publishedAt);
  const relative = item.publishedLabel.match(/^(\d+) (分钟|小时)前$/);
  if (relative) return now.getTime() - Number(relative[1]) * (relative[2] === '小时' ? 3600000 : 60000);
  const days = ['今天', '昨天', '前天'].indexOf(item.dayGroup);
  if (days < 0) return NaN;
  const date = new Date(now);
  date.setDate(date.getDate() - days);
  return date.getTime();
}

function matchesSource(item: DiscoverCandidate, source: DiscoverFilters['source']) {
  if (!source || source === item.source) return true;
  if (source === '官方' && item.channels.includes('官方更新')) return true;
  if (source === 'X' && item.channels.includes('X 社区')) return true;
  return item.relatedSources?.some(s => s.source === source);
}

export const RECOMMEND_SECTIONS = [
  { name: '今日热点', subtitle: '适合快速跟进' },
  { name: '实用干货', subtitle: '适合直接分享' },
  { name: '深度选题', subtitle: '适合晚间研究' },
] as const;

export type RecommendSectionName = typeof RECOMMEND_SECTIONS[number]['name'];

export function isMaterialSurge(growthLabel?: string): boolean {
  if (!growthLabel) return false;
  const rankJump = growthLabel.match(/↑(\d+)/);
  if (rankJump && Number(rankJump[1]) >= 3) return true;
  const signalJump = growthLabel.match(/\+(\d+)/);
  if (signalJump && Number(signalJump[1]) >= 15) return true;
  return false;
}

export function recommendationSection(item: DiscoverCandidate): RecommendSectionName {
  const { category, format } = classifyCandidate(item);
  if (
    (item.risingScore ?? 0) >= 60
    || Boolean(item.velocityLabel && item.source === 'HN')
    || item.rank
    || (item.bucket === 'ai_hot' && (item.heat ?? 0) >= 85)
    || format === '新闻'
    || (category === 'AI 动态' && format !== '经验分享' && format !== '开源项目' && (item.heat ?? 0) >= 80)
  ) {
    return '今日热点';
  }
  if ((item.aggregatedCount ?? 1) > 1 || format === '经验分享') return '深度选题';
  if (category === '福利资源' || (format && ['教程', '开源项目', '工具', '提示词'].includes(format))) return '实用干货';
  return '深度选题';
}

export function selectDiscoverCandidates(
  allCandidates: DiscoverCandidate[],
  options: DiscoverFilterOptions,
): DiscoverCandidate[] {
  const now = options.now ?? new Date();
  const savedByUrl = new Map<string, Material>();
  const savedByDiscoverId = new Map<string, Material>();
  for (const material of options.savedMaterials) {
    if (material.deletedAt) continue;
    if (material.normalizedUrl) savedByUrl.set(material.normalizedUrl, material);
    if (material.discoverId) savedByDiscoverId.set(material.discoverId, material);
  }

  const { tab, filters, recommended } = options;
  const keyword = options.keyword.trim().toLowerCase();
  const cutoff = filters.period === '今天'
    ? new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    : now.getTime() - (filters.period === '近 24 小时' ? 1 : filters.period === '近 3 天' ? 3 : 7) * 86400000;
  const seenEvents = new Set<string>();
  const seenUrls = new Set<string>();
  const pool = tab === '今日推荐' ? recommended : allCandidates;
  const matches = pool.filter(item => {
    const saved = savedByDiscoverId.get(item.id) || savedByUrl.get(item.normalizedUrl);
    if (options.mutedIds.has(item.id) !== (filters.status === '已忽略')) return false;
    if (filters.status === '已收藏' && !saved) return false;
    if (isBenefitExpired(item, now) || (saved && isBenefitExpired(saved, now))) return false;
    if (!matchesSource(item, filters.source)) return false;
    if (filters.period) {
      const time = publicationTime(item, now);
      if (!Number.isFinite(time) || time < cutoff || time > now.getTime()) return false;
    }
    const { category, format, tags } = classifyCandidate(item);
    if (tab !== '全部' && tab !== '今日推荐' && tab !== category) return false;
    if (filters.format && format !== filters.format) return false;
    if (keyword) {
      const haystack = [item.title, item.shortTitle, item.summary, item.excerpt, item.angle, item.query,
        item.author, item.source, category, format, ...tags].join(' ').toLowerCase();
      if (!haystack.includes(keyword)) return false;
    }
    if (seenEvents.has(item.eventId) || (item.normalizedUrl && seenUrls.has(item.normalizedUrl))) return false;
    seenEvents.add(item.eventId);
    seenUrls.add(item.normalizedUrl);
    return true;
  });

  const latest = (item: DiscoverCandidate) => publicationTime(item, now) || 0;
  const byTime = (a: DiscoverCandidate, b: DiscoverCandidate) => latest(b) - latest(a);
  const keyOf = options.eventKeyOf ?? ((item: DiscoverCandidate) => item.eventId);
  const isRead = (item: DiscoverCandidate) => Boolean(options.readKeys?.has(keyOf(item)));
  const seenCount = (item: DiscoverCandidate) => options.seenCounts?.[keyOf(item)] ?? 0;
  const unreadFirst = (a: DiscoverCandidate, b: DiscoverCandidate) => Number(isRead(a)) - Number(isRead(b));

  if (filters.sort === '飙升优先') {
    const scoreOf = (item: DiscoverCandidate) => {
      const base =
        item.risingScore
        ?? (item.rank ? Math.max(10, 120 - item.rank * 8) : item.heat ? Math.min(100, item.heat) : item.signalValue ? Math.min(80, item.signalValue) : 20);
      const freshnessBonus = item.dayGroup === '今天' ? 24 : item.dayGroup === '昨天' ? 8 : 0;
      const surgeBonus = isMaterialSurge(item.growthLabel) ? 45 : 0;
      const decay = surgeBonus ? 0 : seenCount(item) * 24;
      return base + freshnessBonus + surgeBonus - decay;
    };
    return matches.sort((a, b) => unreadFirst(a, b) || scoreOf(b) - scoreOf(a) || byTime(a, b));
  }
  if (filters.sort === '最新优先') return matches.sort((a, b) => unreadFirst(a, b) || byTime(a, b));
  if (filters.sort === '热度优先') {
    // Keep AIHOT ranks, discussion signals, HN/HF rising scores and GitHub stars in separate groups.
    const tier = (item: DiscoverCandidate) => item.rank ? 0 : item.heat != null || item.signalUnit === '信号' ? 1
      : item.signalUnit === '飙升' || item.signalUnit === '赞' ? 2
      : item.signalUnit === '星标' ? 3 : 4;
    return matches.sort((a, b) => tier(a) - tier(b) || (a.rank ?? 0) - (b.rank ?? 0)
      || (b.heat ?? b.signalValue ?? 0) - (a.heat ?? a.signalValue ?? 0) || byTime(a, b));
  }
  if (tab === '今日推荐') return matches;
  const order = new Map(recommended.map((item, index) => [item.id, index]));
  return matches.sort((a, b) => unreadFirst(a, b) || (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || byTime(a, b));
}
