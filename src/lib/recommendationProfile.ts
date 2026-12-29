export const INTERESTS = [
  { id: 'coding', name: 'AI 编程', weight: 100, terms: 'Claude Code|Codex|Vibe Coding|Cursor|Copilot|编程助手|AI 编程|代码生成|coding agent' },
  { id: 'agents', name: 'Agent 与自动化', weight: 100, terms: 'Agent|MCP|Claude Skills|Agent Skills|SKILL.md|Subagent|Computer Use|LangGraph|LangChain|n8n|工作流|自动化|工具调用|RAG|智能体|OpenClaw' },
  { id: 'prompts', name: '提示词与工程', weight: 95, terms: '提示词|提示工程|Prompt|Prompt Engineering|System Prompt|CLAUDE.md|Few-shot|CoT|指令模板' },
  { id: 'news', name: 'AI 热点新闻', weight: 88, terms: 'OpenAI|Anthropic|Gemini|Claude|ChatGPT|DeepSeek|Grok|Qwen|GPT|LLM|大模型|人工智能|AI 行业|AI 热点|模型发布|开源模型' },
  { id: 'tools', name: '工具实测与效率', weight: 78, terms: 'AI 工具|工具实测|效率工具|提效|生产力|productivity|AI tools|工具对比|实测教程' },
  { id: 'indie', name: '独立开发与变现', weight: 75, terms: '独立开发|出海|变现|建站|SaaS|MRR|MVP|indie hacker|side project|solopreneur|bootstrapped' },
  { id: 'creation', name: 'AI 视频与图像', weight: 80, terms: '视频|分镜|视频制作|剪辑|生图|绘图|图像生成|配音|ComfyUI|Seedance|Midjourney|Sora|Veo|Runway|可灵|Remotion' },
  { id: 'growth', name: '自媒体与增长', weight: 75, terms: '自媒体|涨粉|内容增长|内容运营|短视频运营|选题策略|爆款|SEO|newsletter|audience growth|content growth|creator economy' },
  { id: 'web', name: '前端与全栈', weight: 70, terms: '前端|全栈|React|Vue|TypeScript|JavaScript|Next.js|Node.js|Vite|WebGL|CSS|Vercel|FastAPI|frontend|full stack|web development' },
  { id: 'business', name: '芯片、融资与人事', weight: 15, terms: '芯片|显卡|半导体|英伟达|融资|收购|裁员|离职|高管|芯片制造|GPU|NVIDIA|chip|funding|acquisition|layoff|resigns' },
] as const;

export type InterestId = typeof INTERESTS[number]['id'];
export type RecommendationProfile = {
  weights: Record<InterestId, number>;
  keywords: string[];
  blocked: string[];
};

export function parseTerms(raw: string) {
  return [...new Set(raw.split(/[,，、;\n；]/).map(t => t.trim().slice(0, 50)).filter(Boolean))].slice(0, 25);
}

export function parseProfile(raw?: Partial<RecommendationProfile>): RecommendationProfile {
  const weights = {} as RecommendationProfile['weights'];
  for (const { id, weight } of INTERESTS) {
    const value = raw?.weights?.[id];
    weights[id] = typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.min(100, Math.round(value))) : weight;
  }
  const list = (v: unknown) => Array.isArray(v)
    ? parseTerms(v.filter(term => typeof term === 'string').join('\n')) : [];
  return { weights, keywords: list(raw?.keywords), blocked: list(raw?.blocked) };
}

// Normalize common bilingual aliases before matching and vectorizing.
const aliases: [RegExp, string][] = [
  [/\bclaude[\s_-]*code\b/g, 'claudecode'], [/\bvibe[\s_-]*coding\b|氛围编程/g, 'vibecoding'],
  [/\bmodel context protocol\b|模型上下文协议/g, 'mcp'], [/\bagents?\b|\bagentic\b|智能体/g, 'agent'],
  [/\bprompts?\b/g, 'prompt'],
  [/\bworkflows?\b/g, '工作流'], [/\bautomation\b/g, '自动化'], [/\btool calling\b/g, '工具调用'],
  [/\b(?:image generation|text[ .]to[ .]image)\b/g, '图像生成'], [/\bvideos?\b/g, '视频'],
  [/\bai\s*编程/g, 'ai 编程'], [/\bai\s*工具/g, 'ai 工具'],
  [/\b(node|next)[. ]?js\b/g, '$1js'], [/\b(vue|react)[. ]?js\b/g, '$1'],
  [/\bgpus?\b/g, 'gpu'], [/\bchips?\b/g, 'chip'], [/\bllms?\b/g, 'llm'],
];

export function normalizeText(text: string) {
  let value = text.normalize('NFKC').toLowerCase().replace(/[_-]/g, ' ');
  for (const [pattern, term] of aliases) value = value.replace(pattern, ' ' + term + ' ');
  return value.replace(/\s+/g, ' ').trim();
}

// Match whole Latin terms (e.g. RAG should not match "storage") and Chinese phrases.
export function hasTerm(normalized: string, part: string) {
  if (!part) return false;
  let index = normalized.indexOf(part);
  while (index !== -1) {
    if ((!/^[a-z0-9]/.test(part) || !/[a-z0-9]/.test(normalized[index - 1] || ''))
      && (!/[a-z0-9]$/.test(part) || !/[a-z0-9]/.test(normalized[index + part.length] || ''))) return true;
    index = normalized.indexOf(part, index + 1);
  }
  return false;
}

export const interestGroups = INTERESTS.map(item => ({
  ...item, words: [...new Set(item.terms.split('|').map(normalizeText))],
}));

// These words also have common meanings in general news. Require evidence of the
// technical sense before using them as a default interest or admitting a public topic.
function matchesTopic(text: string, term: string, raw: string) {
  if (!hasTerm(text, term)) return false;
  if (term === 'agent') return raw.includes('智能体') || text === 'agent'
    || /\b(ai|llm|mcp|coding|software|autonomous|sdk|tool|tools|runtime|browser|python|langchain|rag|claude|codex|gpt|agentic|skill|skills)\b|工作流|自动化|编程|开发|模型|工具调用|框架/.test(text);
  if (term === 'prompt') return raw.includes('提示词') || raw.includes('提示工程') || text === 'prompt'
    || /\b(ai|llm|gpt|claude|codex|gemini|deepseek|system|engineering|template|templates|chain|agent|coding|mcp|skill|skills|few shot|cot|chat|model|midjourney|sora|veo)\b|提示|模型|生成|模板|指令|编程|写作|绘图|视频/.test(text);
  if (term === 'react') return text === 'react' || /\breact(?:js|\s+(?:native|hooks?|router|components?|\d+))\b|\b(?:js|jsx|javascript|typescript|frontend|nextjs|vite|vue|css)\b|前端|组件|渲染|框架/.test(text)
    || /\bReact(?:\.js)?\b/.test(raw);
  return true;
}

export function matchInterests(text: string, raw = text) {
  const matches = interestGroups.filter(group => group.words.some(term => matchesTopic(text, term, raw)));
  return matches.length > 1 ? matches.filter(g => g.id !== 'news') : matches;
}

// Shared public vocabulary only. No personal weights or custom words go to the collector.
export function isCreatorTopic(raw: string) {
  const text = normalizeText(raw);
  return interestGroups.some(g => g.id !== 'business' && g.words.some(term => matchesTopic(text, term, raw))
    && (g.id !== 'creation' || /\b(?:ai|veo|sora|comfyui|seedance|midjourney|remotion)\b|生图|图像生成|可灵/i.test(text)));
}

export type InterestAction = { key: string; title: string; topic: string; at: string; kind: 'read' | 'research' };
export const ACTIONS_KEY = 'discoverInterestActions';
export const MAX_ACTIONS = 160;

export function parseActions(raw?: string): InterestAction[] {
  try {
    const data = JSON.parse(raw || '[]');
    if (!Array.isArray(data)) return [];
    return data.slice(-MAX_ACTIONS).filter(a => a && (a.kind === 'read' || a.kind === 'research')
      && typeof a.key === 'string' && typeof a.title === 'string' && typeof a.topic === 'string'
      && typeof a.at === 'string' && Number.isFinite(Date.parse(a.at)));
  } catch { return []; }
}
