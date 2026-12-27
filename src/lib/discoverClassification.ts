import type { DiscoverCandidate } from './discover';

export const MAIN_CATEGORIES = ['AI 动态', 'AI 编程', 'AI 创作', '独立开发', '内容增长', '福利资源'] as const;
export type DiscoverCategory = typeof MAIN_CATEGORIES[number];
export const FORMATS = ['新闻', '教程', '开源项目', '工具', '提示词', '经验分享'] as const;
export type DiscoverFormat = typeof FORMATS[number];

export function isBenefitTitle(title: string): boolean {
  // 免费教程、免费开源软件本身不代表有可领取的资源。
  return /限免|福利|赠送|优惠码|兑换码|学生开发包|免费\s*(?:领取|额度|计划|试用|云?服务器|域名|会员)/.test(title)
    || /免费\s*(?:[\d.万亿千]+\s*)?(?:vps\b|tokens?\b|credits?\b|API\s*(?:额度|积分))/i.test(title)
    || /(?:\b(?:vps|tokens?)\b|域名|云服务器|会员)\s*(?:限时)?免费(?!\s*(?:教程|指南|软件))/i.test(title)
    || /\b(?:free\s+(?:api\s+)?(?:credits?|tokens?|vps|trials?|plans?)|promo code)\b/i.test(title);
}

// 同一条内容可命中多个特征。具体应用场景优先于通用的模型名。
const topics: [DiscoverCategory, string, RegExp][] = [
  ['内容增长', '涨粉', /涨粉|增粉|粉丝增长|冷启动账号|\b(?:followers?|audience growth|creator growth)\b/i],
  ['内容增长', 'SEO', /\bSEO\b|搜索引擎优化/i],
  ['内容增长', '内容运营', /内容(?:增长|分发|运营|营销)|(?:账号|\bX\b|社媒)\s*(?:运营|曝光)|流量(?:增长|变现)|阅读量|发帖|短帖|串推|爆款|钩子|选题|读者|个人\s*IP|\b(?:newsletter|marketing|audience|engagement|content growth|distribution|retention)\b/i],
  ['独立开发', 'VPS', /\bVPS\b|云服务器/i],
  ['独立开发', '建站', /建站|搭建网站|网站部署|域名|\b(?:website builder|web hosting|landing page)\b/i],
  ['独立开发', 'SaaS', /\bSaaS\b/i],
  ['独立开发', '产品开发', /独立开发|创业|产品出海|产品变现|上线产品|部署全栈应用|\b(?:MVP|MRR|indie hacker|side project|solopreneur|bootstrapped|startup|product hunt|paywall)\b/i],
  ['AI 创作', '视频', /视频|分镜|剪辑|可灵|\b(?:video|sora|veo|runway|kling|seedance|luma|pika|remotion)\d*\b/i],
  ['AI 创作', '绘图', /图像生成|生图|绘图|绘画|海报|\b(?:midjourney|comfyui|flux|imagen|ideogram|image generation|text-to-image|stable diffusion)\b/i],
  ['AI 创作', '音频', /配音|语音合成|音乐生成|\b(?:elevenlabs|suno|text-to-speech)\b/i],
  ['AI 创作', '写作', /写作|文案|润色|\b(?:copywriting|AI writing)\b/i],
  ['AI 编程', 'MCP', /\bMCP\b|model context protocol/i],
  ['AI 编程', 'Agent', /智能体|\b(?:agents?|agentic|claude\s+skills?|agent\s+skills?)\b/i],
  ['AI 编程', 'Claude Code', /\bclaude[ -]code\b/i],
  ['AI 编程', 'Codex', /\bcodex\b/i],
  ['AI 编程', '开发工具', /编程|代码|开发框架|开发工具|\b(?:cursor|copilot|antigravity|vibe coding|sdk|cli|coding|developer tools?|framework|llm\s+evals?|evals?)\b/i],
  ['AI 编程', 'API', /\bAPIs?\b/i],
  ['AI 创作', '提示工程', /提示词|\bprompts?\b/i],
  ['AI 动态', '模型', /模型|推理|\b(?:LLMs?|VLMs?|GPT\d*|chatgpt|claude(?![ -]code)|gemini|deepseek|qwen|grok|llama|ollama|mistral|open[- ]weight|multimodal|benchmark)\b/i],
  ['AI 动态', '硬件', /AI\s*芯片|显存|\b(?:GPUs?|TPUs?|HBM\d+[a-z]?)\b/i],
  ['AI 动态', '行业', /人工智能|算力|\b(?:openai|anthropic|xai|nvidia|genai|deepmind)\b/i],
];

function contentFormat(item: DiscoverCandidate, title: string): DiscoverFormat | null {
  if (item.category === 'opensource' || item.source === 'GitHub' || /开源项目|\bopen[ -]source project\b/i.test(title)) return '开源项目';
  if (item.category === 'prompt' || /提示词|\bprompts?\b/i.test(title)) return '提示词';
  if (item.category === 'tutorial' || /教程|指南|入门|手把手|如何|怎样|步骤|\b(?:how to|tutorial|guide|step[ -]by[ -]step)\b/i.test(title)) return '教程';
  if (/实测|复盘|亲测|经验|踩坑|心得|拆解|对比|评测|测评|\b(?:lessons learned|my experience|how (?:I|we)|case study|postmortem|benchmark)\b/i.test(title)) return '经验分享';
  if (/发布|宣布|更新|上线|推出|\b(?:announc\w+|introducing|releases?|launch(?:ed|es)?|unveils?)\b/i.test(title)) return '新闻';
  if (item.source === 'ProductHunt') return '工具';
  if (/工具|插件|助手|\b(?:tools?|plugins?|extension|assistant)\b/i.test(title)) return '工具';
  if (item.category !== 'benefit' && (item.source === '官方' || (item.source === 'AIHOT' && item.rank))) return '新闻';
  return null;
}

export function classifyCandidate(item: DiscoverCandidate) {
  const title = item.title.replaceAll('_', ' ');
  // AIHOT 的 summary 存的是署名及相关链接，GitHub 项目的描述在星标之后。
  const description = item.source === 'AIHOT' ? (item.excerpt || '').replace(/^(收录自 |相关报道与讨论 · ).*/, '')
    : item.source === 'GitHub' ? (item.excerpt || '').replace(item.summary, '')
    : item.source === 'HN' ? ''
    : item.summary.endsWith('点击原文核实细节。') ? '' : item.summary;
  let category: DiscoverCategory | null = item.category === 'benefit' || isBenefitTitle(title) ? '福利资源' : null;
  const tags = new Set<string>();
  if (category === '福利资源' && /\btokens?\b/i.test(title)) tags.add('Token');
  for (const text of [title, description]) {
    for (const [subject, tag, pattern] of topics) {
      if (!pattern.test(text)) continue;
      category ??= subject;
      tags.add(tag);
      if (tags.size === 3) break;
    }
    if (tags.size === 3) break;
  }
  if (!category) {
    if (item.source === 'ProductHunt' || item.topicTag === '建站') category = '独立开发';
    else if (['绘图', '视频制作', '写作'].includes(item.topicTag) || item.category === 'prompt') category = 'AI 创作';
    else if (item.topicTag === 'AI 编程' || item.category === 'opensource') category = 'AI 编程';
    else if (item.topicTag === '模型' || /\bAI\b/i.test(title)) category = 'AI 动态';
  }
  return { category, format: contentFormat(item, title), tags: [...tags] };
}
