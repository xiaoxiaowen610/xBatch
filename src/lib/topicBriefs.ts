import type { Material } from '../types';

export const BRIEF_CATEGORIES = [
  '提示词',
  'Agent',
  '工具拆解',
  '热点解读',
  '深度认知',
  '羊毛福利',
  '长文内容',
] as const;

export type BriefCategory = (typeof BRIEF_CATEGORIES)[number];
export const BRIEF_TABS = ['全部', ...BRIEF_CATEGORIES] as const;
export type BriefTab = (typeof BRIEF_TABS)[number];

export interface BriefSourceItem {
  title: string;
  source: string;
  author?: string;
  url: string;
  metricLabel?: string;
}

export interface BriefMissingAngle {
  angle: string;
  starter: string;
}

export interface TopicBrief {
  id: string;
  category: BriefCategory;
  title: string;
  oneLiner: string;
  recommendReason: string;
  commonViews: string[];
  missingAngles: BriefMissingAngle[];
  suggestedKind: 'short' | 'long';
  outline?: string[];
  sources: BriefSourceItem[];
  heatScore: number;
  updatedAt: string;
}

export interface TopicBriefSnapshot {
  version: 1;
  generatedAt: string;
  model?: string;
  briefs: TopicBrief[];
}

export interface TopicBriefLoadResult {
  status: 'live' | 'local_live' | 'unconfigured' | 'unavailable';
  briefs: TopicBrief[];
  generatedAt?: string;
  model?: string;
  warning?: string;
}

const VALID_CATEGORIES = new Set<string>(BRIEF_CATEGORIES);
const MAX_BRIEFS = 40;
const RAW_BRIEFS_URL = 'https://raw.githubusercontent.com/xiaoxiaowen610/xBatch/trend-data/briefs.json';
const API_BRIEFS_URL = 'https://api.github.com/repos/xiaoxiaowen610/xBatch/contents/briefs.json?ref=trend-data';

function cleanStr(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
}

function cleanMultiline(value: unknown, limit: number): string {
  return typeof value === 'string'
    ? value.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, limit)
    : '';
}

function safeUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.username || parsed.password || !['https:', 'http:'].includes(parsed.protocol)) return '';
    return parsed.href;
  } catch {
    return '';
  }
}

export function normalizeBriefCategory(raw: unknown): BriefCategory | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (VALID_CATEGORIES.has(trimmed)) return trimmed as BriefCategory;
  if (/提示|prompt/i.test(trimmed)) return '提示词';
  if (/agent|智能体|工作流|mcp/i.test(trimmed)) return 'Agent';
  if (/工具|拆解|开源|产品/i.test(trimmed)) return '工具拆解';
  if (/热点|新闻|动态|发布/i.test(trimmed)) return '热点解读';
  if (/认知|深度|思考|复盘|方法论/i.test(trimmed)) return '深度认知';
  if (/羊毛|福利|vps|token|免费/i.test(trimmed)) return '羊毛福利';
  if (/长文|串推|专栏/i.test(trimmed)) return '长文内容';
  return null;
}

export function parseTopicBriefSnapshot(raw: unknown): TopicBriefSnapshot {
  if (!raw || typeof raw !== 'object') throw new Error('选题简报格式异常');
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1 || !Array.isArray(obj.briefs) || typeof obj.generatedAt !== 'string' || !Number.isFinite(Date.parse(obj.generatedAt))) {
    throw new Error('选题简报格式异常');
  }
  const seenIds = new Set<string>();
  const briefs: TopicBrief[] = [];
  for (const entry of obj.briefs.slice(0, MAX_BRIEFS)) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const id = cleanStr(item.id, 80);
    const category = normalizeBriefCategory(item.category);
    const title = cleanStr(item.title, 120);
    const oneLiner = cleanStr(item.oneLiner, 200);
    const recommendReason = cleanStr(item.recommendReason, 400);
    if (!id || seenIds.has(id) || !category || !title || !recommendReason) continue;

    const commonViews = Array.isArray(item.commonViews)
      ? item.commonViews.map(v => cleanStr(v, 180)).filter(Boolean).slice(0, 4)
      : [];
    const missingAngles: BriefMissingAngle[] = Array.isArray(item.missingAngles)
      ? item.missingAngles
        .map(row => {
          if (typeof row === 'string') {
            const angle = cleanStr(row, 180);
            return angle ? { angle, starter: angle } : null;
          }
          if (!row || typeof row !== 'object') return null;
          const r = row as Record<string, unknown>;
          const angle = cleanStr(r.angle, 180);
          const starter = cleanMultiline(r.starter, 400) || angle;
          return angle ? { angle, starter } : null;
        })
        .filter((row): row is BriefMissingAngle => Boolean(row))
        .slice(0, 3)
      : [];
    const sources: BriefSourceItem[] = Array.isArray(item.sources)
      ? item.sources
        .map(src => {
          if (!src || typeof src !== 'object') return null;
          const s = src as Record<string, unknown>;
          const url = safeUrl(s.url);
          const srcTitle = cleanStr(s.title, 160);
          const source = cleanStr(s.source, 32) || '网络';
          if (!url || !srcTitle) return null;
          const author = cleanStr(s.author, 60) || undefined;
          const metricLabel = cleanStr(s.metricLabel, 40) || undefined;
          return { title: srcTitle, source, url, ...(author ? { author } : {}), ...(metricLabel ? { metricLabel } : {}) };
        })
        .filter((s): s is BriefSourceItem => Boolean(s))
        .slice(0, 8)
      : [];
    if (!sources.length) continue;
    const outline = Array.isArray(item.outline)
      ? item.outline.map(line => cleanStr(line, 120)).filter(Boolean).slice(0, 6)
      : undefined;
    const heatScore = typeof item.heatScore === 'number' && Number.isFinite(item.heatScore)
      ? Math.max(1, Math.min(100, Math.round(item.heatScore)))
      : 70;
    const updatedAt = typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))
      ? item.updatedAt
      : obj.generatedAt;
    const suggestedKind = item.suggestedKind === 'long' || category === '长文内容' ? 'long' : 'short';

    seenIds.add(id);
    briefs.push({
      id,
      category,
      title,
      oneLiner: oneLiner || recommendReason.slice(0, 90),
      recommendReason,
      commonViews,
      missingAngles,
      suggestedKind,
      ...(outline?.length ? { outline } : {}),
      sources,
      heatScore,
      updatedAt,
    });
  }

  return {
    version: 1,
    generatedAt: obj.generatedAt,
    model: cleanStr(obj.model, 80) || undefined,
    briefs: briefs.sort((a, b) => b.heatScore - a.heatScore),
  };
}

export const SAMPLE_TOPIC_BRIEFS: TopicBrief[] = [
  {
    id: 'sample-agent-skills',
    category: 'Agent',
    title: 'Claude Skills 与 MCP 结合：把重复工作流收进一个目录',
    oneLiner: '越来越多开发者放弃复杂多 Agent 编排，转向“单 Agent + 可复用 Skill 文件”。',
    recommendReason: 'HN 与 X 科技圈近 48 小时高频讨论，痛点极其具体（多 Agent 难调试、Token 消耗失控），适合用 1 个真实目录结构图直接发干货短帖。',
    commonViews: [
      '把 SOP 写成 Markdown 技能文件比写硬编码胶水脚本更好维护',
      'MCP 负责接工具，Skill 负责定流程边界，两者职责分离后出错率明显下降',
    ],
    missingAngles: [
      {
        angle: '没人给出“什么时候不该写 Skill”的判断标准（上下文膨胀临界点）',
        starter: '最近大家都在吹 Agent Skills，但我实测下来，超过一半场景其实不该写成 Skill：\n\n',
      },
      {
        angle: '缺少普通人 5 分钟能照抄的最小 SKILL.md 模板与失败回滚写法',
        starter: '试了一周 Claude Skills + MCP，把最容易踩坑的地方压成了一份 20 行最小模板：\n\n',
      },
    ],
    suggestedKind: 'short',
    sources: [
      { title: 'FastAPI now supports MCP (powered by FastMCP)', source: 'HN', author: 'tiangolo', url: 'https://news.ycombinator.com/item?id=1', metricLabel: '208 赞' },
      { title: 'Anthropic 官方 Claude Code Skills 文档', source: '官方', author: 'Anthropic', url: 'https://docs.anthropic.com/', metricLabel: '官方文档' },
    ],
    heatScore: 94,
    updatedAt: '2026-12-29T08:00:00.000Z',
  },
  {
    id: 'sample-prompt-system',
    category: '提示词',
    title: '反套话 System Prompt：让大模型不再写出“AI 味”长文',
    oneLiner: '通过“禁用词清单 + 先给结论再补反例”两段式约束，显著降低生成内容的空话率。',
    recommendReason: '提示词类内容在 X 收藏率最高，只要给出前后对比截图和可直接复制的 6 行指令，互动和转发通常很稳。',
    commonViews: [
      '单靠“请写得自然一点”基本无效，必须给明确的负向约束',
      '把自己的 3 篇历史好帖放进 few-shot 比堆形容词管用得多',
    ],
    missingAngles: [
      {
        angle: '现有分享几乎全是英文 Prompt，中文社媒口语节奏和段落呼吸感没做专门适配',
        starter: '英文圈传疯的“去 AI 味”提示词，直接翻成中文其实不好使。\n\n我改成适配中文 X 短帖的 5 条硬约束后，初稿几乎不用大改：\n\n',
      },
    ],
    suggestedKind: 'short',
    sources: [
      { title: 'Prompt Engineering Guide: Anti-slop constraints', source: 'X', author: '@prompt_notes', url: 'https://x.com/search?q=system+prompt', metricLabel: 'X 热门' },
    ],
    heatScore: 90,
    updatedAt: '2026-12-29T08:00:00.000Z',
  },
  {
    id: 'sample-hot-news',
    category: '热点解读',
    title: 'Anthropic 移除 Claude Desktop 隐藏检测模块引发开发者信任争议',
    oneLiner: 'HN 950+ 赞与 X 科技圈多条高赞帖集中质疑“主打安全的实验室为何静默下发客户端检测”。',
    recommendReason: '时效极强、多源爆发（HN + X + AIHOT 同题共振），中文区大多只转述了“已移除”，还没讲清普通开发者怎么自查本机以及这件事对本地 AI 工具信任的影响。',
    commonViews: [
      'Anthropic 已承认并移除了相关检测逻辑',
      '社区核心不满不在防欺诈本身，而在“未经告知的客户端静默行为”',
    ],
    missingAngles: [
      {
        angle: '给出一行自查思路，顺带拆解“本地 Coding Agent 权限边界”该怎么设防',
        starter: 'Anthropic 移除 Claude Desktop 隐藏检测这事，热闹背后最值得开发者警惕的其实不是这一条代码，而是本地 Agent 权限边界：\n\n',
      },
    ],
    suggestedKind: 'short',
    sources: [
      { title: "Check if Claude Desktop's hidden device check ran on your computer", source: 'HN', url: 'https://news.ycombinator.com/', metricLabel: '951 赞' },
      { title: 'Anthropic 回应 Claude Desktop 隐藏检测模块并已移除', source: 'AIHOT', url: 'https://aihot.news/hot', metricLabel: '热榜 #1' },
    ],
    heatScore: 92,
    updatedAt: '2026-12-29T08:00:00.000Z',
  },
  {
    id: 'sample-benefit',
    category: '羊毛福利',
    title: '主流免费 AI API 额度与轻量 VPS 组合清单（核验版）',
    oneLiner: '面向独立开发者跑定时抓取与个人 Bot，整理当前可零成本起步的额度与续费雷区。',
    recommendReason: '羊毛福利帖自带高收藏和精准粉丝，但一定要标清适用地区、绑卡要求和自动续费坑，能明显区别于营销号。',
    commonViews: [
      'GitHub Actions + 静态托管可省掉 90% 个人小工具的服务器费用',
      '多数云商免费试用期满会自动扣费，必须设预算告警',
    ],
    missingAngles: [
      {
        angle: '按“实测能跑通的月成本”拆一份真正不绑卡或零意外扣费的最低配组合',
        starter: '折腾完一圈个人 AI 工具部署，发现 90% 的小项目根本不用先买月付 VPS。\n\n整理一份核对过条款的零成本/低成本跑法（含避坑条件）：\n\n',
      },
    ],
    suggestedKind: 'short',
    sources: [
      { title: 'GitHub Education Pack & Free Tier Benchmarks', source: 'GitHub', url: 'https://education.github.com/pack', metricLabel: '福利核验' },
    ],
    heatScore: 84,
    updatedAt: '2026-12-29T08:00:00.000Z',
  },
  {
    id: 'sample-tool-teardown',
    category: '工具拆解',
    title: '轻量 CLI 工具替代重型 IDE 插件：本地 AI 辅助提速拆解',
    oneLiner: '越来越多独立开发者把高频 AI 动作做成单文件 CLI，启动速度与可控性远胜重插件。',
    recommendReason: '工具拆解帖只要给出“旧痛点 → 3 步最小跑通 → 适用边界”，收藏转发表现很稳。',
    commonViews: [
      'CLI 组合 Unix 管道更容易复现与自动化',
      '少依赖的轻量工具在老机器和远程 SSH 环境里体验更好',
    ],
    missingAngles: [
      {
        angle: '大多数安利只贴 GitHub 链接，缺少和现有工具的真实耗时对比',
        starter: '最近把日常高频的 3 个 AI 动作从重插件换成了轻量 CLI，体感差别比想象大：\n\n',
      },
    ],
    suggestedKind: 'short',
    sources: [
      { title: 'GitHub Trending AI CLI Tools', source: 'GitHub', url: 'https://github.com/trending', metricLabel: 'GitHub 热榜' },
    ],
    heatScore: 86,
    updatedAt: '2026-12-29T08:00:00.000Z',
  },
  {
    id: 'sample-deep-insight',
    category: '深度认知',
    title: '模型能力趋同之后，个人 AI 产品的真正壁垒转向“工作流记忆”',
    oneLiner: '单次对话质量差距在缩小，谁能持续沉淀用户习惯、偏好与历史上下文，谁才留得住人。',
    recommendReason: '认知判断类内容适合承接热点后的冷静复盘，容易吸引同频独立开发者和产品人深度讨论。',
    commonViews: [
      '单纯套壳聊天框已经没有溢价空间',
      '工作流闭环和垂直数据才是长期护城河',
    ],
    missingAngles: [
      {
        angle: '用自己做小工具的真实留存案例，讲清“工作流记忆”具体落在哪 2 个字段上',
        starter: '折腾半年 AI 工具，越来越确定一件事：模型本身正在水电化，真正留住用户的是「工作流记忆」。\n\n拆开看其实就 2 个点：\n\n',
      },
    ],
    suggestedKind: 'short',
    sources: [
      { title: 'AI Workflow Moats Discussion', source: 'HN', url: 'https://news.ycombinator.com/', metricLabel: '社区热议' },
    ],
    heatScore: 85,
    updatedAt: '2026-12-29T08:00:00.000Z',
  },
  {
    id: 'sample-longform',
    category: '长文内容',
    title: '个人开发者打造「每日 AI 选题到发布」半自动流水线全复盘',
    oneLiner: '从多源抓取、聚类过滤、灵感批注到 X 发布与复盘，拆解如何把日均运营压缩到 30 分钟内。',
    recommendReason: '长文/串推最适合做个人主页置顶代表作，读者能直接拿来复刻整套流程。',
    commonViews: [
      '全自动 AI 代发账号很难建立个人信任感',
      'AI 负责信息聚合与初筛、人负责观点与实测是最稳的分工',
    ],
    missingAngles: [
      {
        angle: '公开每一环的真实耗时、踩过的坑和最终保留下来的极简步骤',
        starter: '很多做 AI 内容的朋友每天光刷资讯就花掉 2 小时，真要下笔却大脑空白。\n\n分享我把「选题 → 拆解 → 起稿 → 发布」压缩到每天 30 分钟的完整流程：\n\n',
      },
    ],
    suggestedKind: 'long',
    outline: ['为什么纯刷信息流反而写不出东西', '7 栏目聚类过滤的真实取舍', '从切入角度到成稿发布的 3 步极简动作'],
    sources: [
      { title: 'Creator Workflow Automation Notes', source: 'X', url: 'https://x.com/', metricLabel: '长文范例' },
    ],
    heatScore: 87,
    updatedAt: '2026-12-29T08:00:00.000Z',
  },
];

export function buildBriefDraftContent(brief: TopicBrief, angleIndex?: number): { title: string; topic: string; body: string; kind: 'short' | 'long' } {
  const picked = angleIndex !== undefined ? brief.missingAngles[angleIndex] : brief.missingAngles[0];
  const lines: string[] = [];
  if (picked?.starter) {
    lines.push(picked.starter.trim());
  } else {
    lines.push(`${brief.oneLiner}\n\n[写下你的实测或判断]`);
  }
  if (brief.suggestedKind === 'long' && brief.outline?.length) {
    lines.push(brief.outline.map((step, i) => `## ${i + 1}. ${step}`).join('\n\n'));
  }
  const refs = brief.sources
    .filter(s => s.url)
    .slice(0, 3)
    .map(s => `- ${s.source}${s.author ? ` · ${s.author}` : ''} ${s.url}`);
  if (refs.length) {
    lines.push(`参考出处\n${refs.join('\n')}`);
  }
  return {
    title: brief.suggestedKind === 'long' ? brief.title : '',
    topic: `${brief.category} · ${brief.title.slice(0, 24)}`,
    body: lines.join('\n\n'),
    kind: brief.suggestedKind,
  };
}

export function briefToMaterialInput(brief: TopicBrief): Omit<Material, 'id' | 'normalizedUrl' | 'createdAt' | 'updatedAt'> {
  const primary = brief.sources[0];
  const parts = [
    brief.oneLiner,
    `推荐理由：${brief.recommendReason}`,
    brief.commonViews.length ? `共同观点：\n${brief.commonViews.map(v => `- ${v}`).join('\n')}` : '',
    brief.missingAngles.length ? `切入盲区：\n${brief.missingAngles.map(a => `- ${a.angle}`).join('\n')}` : '',
  ].filter(Boolean);
  return {
    discoverId: brief.id,
    title: brief.title,
    body: parts.join('\n\n'),
    url: primary?.url || '',
    source: primary?.source || 'AI 简报',
    author: primary?.author || '选题简报',
    category: brief.category === '羊毛福利' ? 'benefit' : brief.category === '提示词' ? 'prompt' : 'link',
    topicTag: brief.category,
    assetIds: [],
    relatedSources: brief.sources.map(src => ({
      source: src.source,
      author: src.author || src.source,
      title: src.title,
      url: src.url,
    })),
  };
}

async function fetchBriefJson(url: string, headers?: HeadersInit): Promise<{ status: number; data?: TopicBriefSnapshot }> {
  const res = await fetch(url, {
    headers,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return { status: res.status };
  return { status: 200, data: parseTopicBriefSnapshot(await res.json()) };
}

export async function loadTopicBriefs(): Promise<TopicBriefLoadResult> {
  const customUrl = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_BRIEFS_URL;
  const targets: [string, HeadersInit?][] = customUrl
    ? [[customUrl]]
    : [
        [RAW_BRIEFS_URL],
        [API_BRIEFS_URL, { Accept: 'application/vnd.github.raw+json' }],
      ];

  let saw404 = false;
  for (const [url, headers] of targets) {
    try {
      const res = await fetchBriefJson(url, headers);
      if (res.status === 200 && res.data && res.data.briefs.length > 0) {
        return {
          status: 'live',
          briefs: res.data.briefs,
          generatedAt: res.data.generatedAt,
          model: res.data.model,
        };
      }
      if (res.status === 404) saw404 = true;
    } catch {
      // Try next endpoint or fall through.
    }
  }

  if (saw404) {
    return {
      status: 'unconfigured',
      briefs: SAMPLE_TOPIC_BRIEFS,
      warning: '尚未在 GitHub Secrets 配置 LLM_API_KEY，当前展示示例简报。配好后每 2 小时自动生成最新中文选题拆解。',
    };
  }

  return {
    status: 'unavailable',
    briefs: [],
    warning: '暂时无法读取选题简报，已为你保留原始信源。',
  };
}
