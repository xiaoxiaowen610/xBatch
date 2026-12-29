import type { DiscoverCandidate } from './discover';
import { isBenefitExpired } from './materials';
import {
  BRIEF_CATEGORIES,
  type BriefCategory,
  type BriefMissingAngle,
  type BriefSourceItem,
  type TopicBrief,
} from './topicBriefs';

const MAX_LOCAL_BRIEFS = 36;
const MAX_PER_CATEGORY = 8;
const MAX_PRODUCT_HUNT = 3;

function cleanText(raw: string | undefined, max: number): string {
  return (raw || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function stripLeadingNoise(title: string): string {
  return title
    .replace(/^【[^】]{1,12}】\s*/, '')
    .replace(/^\[[^\]]{1,12}\]\s*/, '')
    .trim();
}

function primaryCategoryFor(c: DiscoverCandidate): BriefCategory {
  const hay = `${c.title} ${c.summary} ${c.excerpt || ''} ${c.topicTag} ${c.query} ${c.channels.join(' ')}`;

  if (
    c.category === 'benefit'
    || Boolean(c.benefit)
    || c.bucket === 'benefit'
    || /羊毛|福利|免费额度|免费\s*api|免费试用|学生包|白嫖|vps|free tier|free credits|promo|coupon|giveaway|openrouter.*free|token\s*福利/i.test(hay)
  ) {
    return '羊毛福利';
  }

  if (
    c.category === 'prompt'
    || c.channels.includes('提示词')
    || /提示词|system\s*prompt|prompt\s*engineering|prompt\s*template|few-shot|claude\.md|skills?\.md|指令模板|去\s*ai\s*味|写作模板/i.test(hay)
  ) {
    return '提示词';
  }

  if (
    /\bagents?\b|智能体|\bmcp\b|claude\s*code|codex|cursor|windsurf|openclaw|cline|aider|subagent|multi-agent|工作流|workflow|tool\s*use|function\s*calling|coding\s*agent/i.test(hay)
  ) {
    return 'Agent';
  }

  const clusterCount = Math.max(c.aggregatedCount ?? 1, (c.relatedSources?.length ?? 0) + 1);
  if (
    clusterCount >= 2
    && (c.summary.length >= 60 || (c.excerpt?.length ?? 0) >= 120 || /深度|指南|复盘|拆解|架构|评测|对比|guide|benchmark|deep\s*dive|report|paper/i.test(hay))
  ) {
    return '长文内容';
  }

  if (
    c.source === 'RSS'
    || /深度|认知|思考|本质|趋势|复盘|方法论|护城河|商业模式|独立开发|变现|为什么|why\s+|lessons|postmortem|essay|future\s+of|economics|opinion/i.test(hay)
  ) {
    return '深度认知';
  }

  if (
    c.source === 'GitHub'
    || c.source === 'HuggingFace'
    || c.source === 'ProductHunt'
    || c.bucket === 'github_oss'
    || c.bucket === 'coding_tools'
    || /开源|github|show\s+hn|\bcli\b|\bsdk\b|框架|插件|工具|开源模型|launch|release/i.test(hay)
  ) {
    return '工具拆解';
  }

  return '热点解读';
}

function secondaryLongformFit(c: DiscoverCandidate): boolean {
  const hay = `${c.title} ${c.summary} ${c.excerpt || ''}`;
  const clusterCount = Math.max(c.aggregatedCount ?? 1, (c.relatedSources?.length ?? 0) + 1);
  return (
    clusterCount >= 2
    || (c.excerpt?.length ?? 0) >= 160
    || /指南|教程|完整|拆解|架构|benchmark|实测|对比|深度|guide|how\s+i|how\s+we|tutorial|report|paper/i.test(hay)
  );
}

function metricLabelFor(c: DiscoverCandidate): string | undefined {
  if (c.velocityLabel) return cleanText(c.velocityLabel, 32);
  if (c.growthLabel) return cleanText(c.growthLabel, 32);
  if (c.signalValue && c.signalUnit) return `${c.signalValue} ${c.signalUnit}`;
  if (c.rank && c.rank <= 20) return `榜 #${c.rank}`;
  if (c.heat && c.heat >= 50) return `热度 ${Math.round(c.heat)}`;
  return undefined;
}

function buildSources(c: DiscoverCandidate): BriefSourceItem[] {
  const seen = new Set<string>();
  const out: BriefSourceItem[] = [];
  const push = (item: BriefSourceItem) => {
    const key = item.url.trim().toLowerCase();
    if (!key || !/^https?:\/\//i.test(key) || seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };

  push({
    title: cleanText(c.title, 150) || c.source,
    source: c.source,
    author: cleanText(c.author, 50) || undefined,
    url: c.url,
    metricLabel: metricLabelFor(c),
  });

  for (const rel of c.relatedSources || []) {
    push({
      title: cleanText(rel.title, 150) || rel.source,
      source: cleanText(rel.source, 32) || '网络',
      author: cleanText(rel.author, 50) || undefined,
      url: rel.url,
    });
  }
  return out.slice(0, 6);
}

function buildReason(c: DiscoverCandidate, category: BriefCategory, sources: BriefSourceItem[]): string {
  const metric = metricLabelFor(c);
  const sourceNames = [...new Set(sources.map(s => s.source))];
  const signalHead = sources.length >= 2
    ? `${sourceNames.join(' + ')} 等 ${sources.length} 处来源同题出现${metric ? `（${metric}）` : ''}`
    : `${c.source}${c.author && c.author !== c.source ? `（${c.author}）` : ''}${metric ? ` · ${metric}` : ''}`;

  const existing = cleanText(c.recommendReason || c.recommendation?.idea, 140);
  const categoryWhy: Record<BriefCategory, string> = {
    提示词: '提示词与模板类帖在 X 上收藏率高，补上中文改写和前后对比效果最容易出互动。',
    Agent: 'Agent 实操与工作流拆解是目前开发者最关心的话题，结合真实跑通步骤或成本账单很有说服力。',
    工具拆解: '工具拆解类内容切忌只念简介，讲清“适合谁、和现有方案差在哪、上手第一个坑是什么”最容易被转发。',
    热点解读: '时效窗口短，先用 3 句话讲清发生了什么，再落到“对普通开发者/创作者的实际影响”。',
    深度认知: '观点类内容适合提炼一个反常识结论，并用自己的亲身案例或数据佐证。',
    羊毛福利: '福利与免费额度帖天然高收藏，核对清地区/绑卡/续费坑能明显和营销号拉开差距。',
    长文内容: '信息密度够高、多源可交叉印证，适合写成结构化长文或 4-6 条串推沉淀代表作。',
  };

  return existing
    ? `${signalHead}；${existing}。${categoryWhy[category]}`
    : `${signalHead}，正处于关注窗口期。${categoryWhy[category]}`;
}

function buildCommonViews(c: DiscoverCandidate, sources: BriefSourceItem[]): string[] {
  const views: string[] = [];
  const mainSummary = cleanText(c.summary, 150);
  if (mainSummary && mainSummary !== cleanText(c.title, 150)) {
    views.push(mainSummary);
  }
  for (const src of sources.slice(1, 3)) {
    const t = cleanText(src.title, 130);
    if (t && !views.some(v => v.includes(t.slice(0, 18)))) {
      views.push(`${src.source} 侧关注点：${t}`);
    }
  }
  if (views.length < 2 && c.excerpt) {
    const excerptLine = cleanText(c.excerpt.split(/\n+/).find(line => line.trim().length > 20), 140);
    if (excerptLine && !views.includes(excerptLine)) {
      views.push(excerptLine);
    }
  }
  if (!views.length) {
    views.push(`目前原帖主要聚焦在「${stripLeadingNoise(c.title).slice(0, 48)}」本身的功能或消息面。`);
  }
  return views.slice(0, 3);
}

function buildMissingAngles(c: DiscoverCandidate, category: BriefCategory): BriefMissingAngle[] {
  const shortTitle = stripLeadingNoise(c.shortTitle || c.title).slice(0, 42);
  const customAngle = cleanText(c.angle, 140);
  const byCategory: Record<BriefCategory, BriefMissingAngle[]> = {
    提示词: [
      {
        angle: '原分享多为通用/英文版本，缺少适配中文语境的精简模板与前后对比',
        starter: `看到「${shortTitle}」的思路挺受启发，但直接照搬到中文场景会有点生硬。\n\n我按自己的工作流改了一版精简提示词，实测最关键的是这 3 条约束：\n\n`,
      },
      {
        angle: '拆出“什么时候这套提示词会失效”的边界条件',
        starter: `很多人转发了「${shortTitle}」，但没说清楚它的边界条件。\n\n我自己试跑了几轮，这 2 种场景最稳，但这 1 种情况反而会变差：\n\n`,
      },
    ],
    Agent: [
      {
        angle: '多数讨论停留在 Demo 演示，缺少真实任务里的成功率、耗时和 Token 成本',
        starter: `关于「${shortTitle}」，看了一圈大家都在发演示，我更关心放到真实项目里到底省不省时间。\n\n拆了下它的核心链路，真正决定能不能上生产的是这 3 个细节：\n\n`,
      },
      {
        angle: '对比现有主流工作流（Claude Code / Cursor / Codex），讲清值不值得迁移',
        starter: `「${shortTitle}」火了之后，很多人在问要不要切过去。\n\n如果你的主力工具已经是 Claude Code / Cursor，我的判断是：\n\n`,
      },
    ],
    工具拆解: [
      {
        angle: '官方/社区介绍偏功能清单，缺少“3 分钟最小上手路径 + 最容易踩的坑”',
        starter: `刷到「${shortTitle}」，先帮你把文档和评论区翻了一遍，省掉踩坑时间。\n\n一句话定位 + 适不适合现在上手：\n\n`,
      },
      {
        angle: '和同类开源/付费工具横向对比，给出“什么时候该用它、什么时候不用”',
        starter: `「${shortTitle}」最近热度很高，但我觉得它只适合解决一类具体问题：\n\n`,
      },
    ],
    热点解读: [
      {
        angle: '中文区大多只转述新闻标题，缺少“对普通开发者/创作者明天工作流有什么影响”',
        starter: `「${shortTitle}」刷屏了，但热闹背后我觉得普通开发者真正要盯紧的其实只有一件事：\n\n`,
      },
      {
        angle: '把情绪化争议剥离出来，用事实时间线讲清后续走向',
        starter: `关于「${shortTitle}」这波讨论，把几处原文对照看完后，有 2 个细节和网传不太一样：\n\n`,
      },
    ],
    深度认知: [
      {
        angle: '提炼出一个可验证的反常识判断，并落到个人可执行的一步动作',
        starter: `看完「${shortTitle}」挺有共鸣，顺着这个逻辑往下想了一层：\n\n真正拉开差距的往往不是工具本身，而是：\n\n`,
      },
    ],
    羊毛福利: [
      {
        angle: '核实适用地区、是否绑卡、免费到期后是否自动扣费等避坑条款',
        starter: `整理了下「${shortTitle}」的实际领取条件，先说结论和避坑点（别盲冲）：\n\n- 适合人群：\n- 限制/扣费提醒：\n- 实测路径：\n\n`,
      },
    ],
    长文内容: [
      {
        angle: '把分散在多篇原帖里的信息串成「背景 → 拆解 → 实操建议」的完整长文',
        starter: `最近「${shortTitle}」在几个社区讨论都很密，但信息很碎。\n\n花时间把几处核心出处和实测反馈理成一篇完整拆解，方便一次看透：\n\n`,
      },
    ],
  };

  const defaults = byCategory[category];
  if (customAngle && !/补充个人|实测/.test(customAngle) && customAngle.length >= 12) {
    return [
      {
        angle: customAngle,
        starter: defaults[0].starter,
      },
      ...defaults.slice(1),
    ];
  }
  return defaults;
}

function scoreCandidateForBrief(c: DiscoverCandidate, category: BriefCategory): number {
  let score = 70;
  if (typeof c.risingScore === 'number' && Number.isFinite(c.risingScore)) {
    score = Math.round(55 + Math.min(42, c.risingScore * 0.45));
  } else if (typeof c.heat === 'number' && Number.isFinite(c.heat)) {
    score = Math.round(58 + Math.min(36, Math.log10(Math.max(1, c.heat)) * 12));
  }
  if ((c.aggregatedCount ?? 1) >= 2) score += 8;
  if (c.source === 'X' || c.source === 'AIHOT' || c.source === 'HN') score += 4;
  if (category === 'Agent' || category === '提示词' || category === '热点解读') score += 3;
  if (c.source === 'ProductHunt') score = Math.min(score, 76);
  return Math.max(40, Math.min(99, score));
}

export function buildLocalBriefsFromCandidates(
  candidates: DiscoverCandidate[],
  mutedIds?: Set<string>,
  blockedAuthors?: Set<string>,
): TopicBrief[] {
  const usable = candidates.filter(c => {
    if (!c.url || !/^https?:\/\//i.test(c.url)) return false;
    if (mutedIds?.has(c.id)) return false;
    if (blockedAuthors?.size && c.author && blockedAuthors.has(c.author.trim().toLowerCase())) return false;
    if (c.benefit && isBenefitExpired({ category: c.category, benefit: c.benefit })) return false;
    return true;
  });

  if (!usable.length) return [];

  const buckets = new Map<BriefCategory, { candidate: DiscoverCandidate; score: number }[]>();
  for (const cat of BRIEF_CATEGORIES) buckets.set(cat, []);

  let phCount = 0;
  for (const c of usable) {
    if (c.source === 'ProductHunt') {
      if (phCount >= MAX_PRODUCT_HUNT) continue;
      phCount += 1;
    }
    const category = primaryCategoryFor(c);
    const score = scoreCandidateForBrief(c, category);
    buckets.get(category)!.push({ candidate: c, score });
  }

  // If 长文内容 has fewer than 2 items, promote top longform-worthy items from the largest buckets
  const longformBucket = buckets.get('长文内容')!;
  if (longformBucket.length < 2) {
    const donorCategories: BriefCategory[] = ['热点解读', '工具拆解', 'Agent', '深度认知'];
    for (const donor of donorCategories) {
      const list = buckets.get(donor)!;
      if (list.length <= 3) continue;
      const idx = list.findIndex(entry => secondaryLongformFit(entry.candidate));
      if (idx >= 0) {
        const [moved] = list.splice(idx, 1);
        longformBucket.push(moved);
        if (longformBucket.length >= 3) break;
      }
    }
  }

  for (const list of buckets.values()) {
    list.sort((a, b) => b.score - a.score);
  }

  // Round-robin pick across categories so every populated category has balanced representation
  const selected: { candidate: DiscoverCandidate; category: BriefCategory; score: number }[] = [];
  const perCatCount = new Map<BriefCategory, number>();
  let progress = true;
  while (selected.length < MAX_LOCAL_BRIEFS && progress) {
    progress = false;
    for (const cat of BRIEF_CATEGORIES) {
      const count = perCatCount.get(cat) || 0;
      if (count >= MAX_PER_CATEGORY) continue;
      const list = buckets.get(cat)!;
      const next = list[count];
      if (!next) continue;
      selected.push({ candidate: next.candidate, category: cat, score: next.score });
      perCatCount.set(cat, count + 1);
      progress = true;
      if (selected.length >= MAX_LOCAL_BRIEFS) break;
    }
  }

  const briefs: TopicBrief[] = selected.map(({ candidate: c, category, score }) => {
    const sources = buildSources(c);
    const suggestedKind: 'short' | 'long' = category === '长文内容' || sources.length >= 3 ? 'long' : 'short';
    const title = cleanText(c.title, 110);
    const oneLiner = cleanText(c.summary || c.excerpt || c.title, 180);
    return {
      id: `local-${c.id}`,
      category,
      title,
      oneLiner,
      recommendReason: buildReason(c, category, sources),
      commonViews: buildCommonViews(c, sources),
      missingAngles: buildMissingAngles(c, category),
      suggestedKind,
      ...(suggestedKind === 'long'
        ? { outline: ['发生了什么与核心信号', '各信源共同关注点 vs 容易被忽略的盲区', '实测结论与可执行建议'] }
        : {}),
      sources,
      heatScore: score,
      updatedAt: c.fetchedAt || new Date().toISOString(),
    };
  });

  return briefs.sort((a, b) => b.heatScore - a.heatScore);
}
