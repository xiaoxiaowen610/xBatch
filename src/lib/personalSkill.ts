import { getMeta, setMeta } from './db';
import { checkDraft, type Suggestion } from './writing';
import type { Draft, Material } from '../types';

export type SkillCheckStage = 'source' | 'addition' | 'expression' | 'format';

export const SKILL_STAGES: { id: SkillCheckStage; label: string }[] = [
  { id: 'source', label: '来源核实' },
  { id: 'addition', label: '个人补充' },
  { id: 'expression', label: '表达' },
  { id: 'format', label: '格式' },
];

export type RuleScope = 'both' | 'short' | 'long';

export interface PersonalTextRule {
  id: string;
  source: 'skill_md' | 'mistake_book';
  skillName: string;
  version: string;
  stage: SkillCheckStage;
  scope: RuleScope;
  pattern: string;
  replacement?: string;
  reason: string;
  enabled: boolean;
  adoptedCount: number;
  ignoredCount: number;
  lastUsedAt?: string;
  createdAt: string;
}

export interface ImportedSkillPreview {
  name: string;
  version: string;
  purpose: string;
  inputs: string;
  rules: Omit<PersonalTextRule, 'id' | 'adoptedCount' | 'ignoredCount' | 'createdAt'>[];
  blockedCapabilities: string[];
}

export interface PersonalSkillConfig {
  shortStages: SkillCheckStage[];
  longStages: SkillCheckStage[];
  bannedPhrases: string[];
  preferredTerms: string[];
  referenceWorks: string;
  rules: PersonalTextRule[];
}

export interface TrackedSuggestion extends Suggestion {
  ruleId?: string;
  ruleVersion?: string;
  stage: SkillCheckStage;
}

export const PERSONAL_SKILL_META_KEY = 'personalSkillConfig';

const ALL_STAGES: SkillCheckStage[] = ['source', 'addition', 'expression', 'format'];

export function defaultPersonalSkillConfig(): PersonalSkillConfig {
  return {
    shortStages: [...ALL_STAGES],
    longStages: [...ALL_STAGES],
    bannedPhrases: [],
    preferredTerms: [],
    referenceWorks: '',
    rules: [],
  };
}

export function parsePersonalSkillConfig(raw?: string): PersonalSkillConfig {
  if (!raw) return defaultPersonalSkillConfig();
  try {
    const parsed = JSON.parse(raw) as Partial<PersonalSkillConfig>;
    const validStages = new Set<SkillCheckStage>(ALL_STAGES);
    const filterStages = (arr: unknown): SkillCheckStage[] =>
      Array.isArray(arr)
        ? arr.filter((s): s is SkillCheckStage => validStages.has(s as SkillCheckStage))
        : [...ALL_STAGES];
    return {
      shortStages: Array.isArray(parsed.shortStages) ? filterStages(parsed.shortStages) : [...ALL_STAGES],
      longStages: Array.isArray(parsed.longStages) ? filterStages(parsed.longStages) : [...ALL_STAGES],
      bannedPhrases: Array.isArray(parsed.bannedPhrases)
        ? parsed.bannedPhrases.filter((p): p is string => typeof p === 'string' && Boolean(p.trim()))
        : [],
      preferredTerms: Array.isArray(parsed.preferredTerms)
        ? parsed.preferredTerms.filter((p): p is string => typeof p === 'string' && Boolean(p.trim()))
        : [],
      referenceWorks: typeof parsed.referenceWorks === 'string' ? parsed.referenceWorks : '',
      rules: Array.isArray(parsed.rules) ? parsed.rules : [],
    };
  } catch {
    return defaultPersonalSkillConfig();
  }
}

export async function loadPersonalSkillConfig(): Promise<PersonalSkillConfig> {
  return parsePersonalSkillConfig(await getMeta(PERSONAL_SKILL_META_KEY));
}

export async function savePersonalSkillConfig(config: PersonalSkillConfig): Promise<void> {
  await setMeta(PERSONAL_SKILL_META_KEY, JSON.stringify(config));
}

function inferStageFromText(text: string): SkillCheckStage {
  if (/出处|来源|链接|引用|数字|核实/.test(text)) return 'source';
  if (/实测|截图|反例|个人|步骤|补充/.test(text)) return 'addition';
  if (/标题|列表|排版|代码|格式|换行/.test(text)) return 'format';
  return 'expression';
}

function inferScopeFromText(text: string): RuleScope {
  if (/仅长文|长文适用|scope:\s*long/i.test(text)) return 'long';
  if (/仅短帖|短帖适用|scope:\s*short/i.test(text)) return 'short';
  return 'both';
}

export function previewImportedSkillMarkdown(rawMarkdown: string): ImportedSkillPreview {
  const text = rawMarkdown.replace(/\r\n/g, '\n').trim();
  if (!text) throw new Error('请先粘贴或选择非空的 SKILL.md 文本。');

  let name = '个人写作规则';
  let version = '1.0.0';
  let purpose = '';
  let inputs = '当前编辑中的草稿正文与同题素材';
  let body = text;

  const frontmatterMatch = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (frontmatterMatch) {
    const fm = frontmatterMatch[1];
    body = frontmatterMatch[2];
    const readKey = (keys: string[]) => {
      for (const k of keys) {
        const hit = fm.match(new RegExp(`^${k}:\\s*["']?([^"'\\n]+)["']?$`, 'mi'));
        if (hit?.[1]?.trim()) return hit[1].trim();
      }
      return '';
    };
    name = readKey(['name', 'title']) || name;
    version = readKey(['version']) || version;
    purpose = readKey(['description', 'purpose']) || purpose;
    inputs = readKey(['inputs', 'input']) || inputs;
  }

  const h1 = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  if (h1 && name === '个人写作规则') name = h1;
  if (!purpose) {
    const firstPara = body
      .replace(/```[\s\S]*?```/g, '')
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('#') && !line.startsWith('-'));
    purpose = firstPara?.slice(0, 120) || '用于发布前定位常见表达与结构问题';
  }

  const blockedCapabilities: string[] = [];
  const codeBlocks = body.match(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g) || [];
  for (const block of codeBlocks) {
    if (/^```(?:bash|sh|zsh|python|py|js|ts|node|shell)/i.test(block)) {
      if (!blockedCapabilities.includes('外部脚本执行块（已默认拦截，不执行代码）')) {
        blockedCapabilities.push('外部脚本执行块（已默认拦截，不执行代码）');
      }
    }
    if (/\b(?:curl|wget|fetch\(|axios|http\.request|Invoke-WebRequest)\b/i.test(block)) {
      if (!blockedCapabilities.includes('网络请求指令（已默认拦截，不发起外网调用）')) {
        blockedCapabilities.push('网络请求指令（已默认拦截，不发起外网调用）');
      }
    }
  }
  if (!blockedCapabilities.length && /\b(?:curl\s+https?:|wget\s+https?:)\b/i.test(body)) {
    blockedCapabilities.push('命令行网络调用（已默认拦截，仅解析纯文本规则）');
  }

  const cleanBody = body.replace(/```[\s\S]*?```/g, '');
  const rules: ImportedSkillPreview['rules'] = [];

  for (const rawLine of cleanBody.split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('-') && !line.startsWith('*')) continue;
    const item = line.replace(/^[-*]\s+/, '').trim();
    // Format A: pattern -> replacement | reason  OR  pattern => replacement（理由：...）
    const arrowMatch = item.match(/^(.+?)\s*(?:->|=>|→)\s*(.*?)(?:\s*[|｜]\s*(.+)|（理由[：:](.+)）)?$/);
    if (arrowMatch) {
      const pattern = arrowMatch[1].replace(/^(?:禁用|避免|原句)[：:\s]*/, '').replace(/^["「`]|["」`]$/g, '').trim();
      const rawRep = (arrowMatch[2] || '').replace(/^["「`]|["」`]$/g, '').trim();
      const replacement = /^(?:删除|删掉|移除|空)$/.test(rawRep) ? '' : rawRep;
      const reason = (arrowMatch[3] || arrowMatch[4] || `来自「${name}」规则建议`).trim();
      if (pattern.length >= 2) {
        rules.push({
          source: 'skill_md',
          skillName: name,
          version,
          stage: inferStageFromText(`${item} ${reason}`),
          scope: inferScopeFromText(item),
          pattern,
          replacement,
          reason,
          enabled: true,
        });
      }
      continue;
    }

    // Format B: 禁用：xxx（理由）
    const banMatch = item.match(/^(?:禁用|避免使用|忌用)[：:\s]+([^（(|｜]+)(?:[（(|｜]([^）)]+)[）)])?$/);
    if (banMatch) {
      const pattern = banMatch[1].replace(/^["「`]|["」`]$/g, '').trim();
      const reason = (banMatch[2] || `避免套话，保持「${name}」约定的个人表达`).trim();
      if (pattern.length >= 2) {
        rules.push({
          source: 'skill_md',
          skillName: name,
          version,
          stage: 'expression',
          scope: inferScopeFromText(item),
          pattern,
          replacement: '',
          reason,
          enabled: true,
        });
      }
    }
  }

  return {
    name,
    version,
    purpose,
    inputs,
    rules,
    blockedCapabilities,
  };
}

function mapBuiltinLabelToStage(label: string): SkillCheckStage {
  if (label === '缺少出处' || label === '核实数字') return 'source';
  if (label === '待补内容' || label === '缺少配图' || label === '步骤' || label === '复述较多') return 'addition';
  if (label === '开头缺少背景') return 'format';
  return 'expression';
}

export function runPersonalSkillChecks(
  draft: Draft,
  materials: Material[],
  recent: Draft[],
  config: PersonalSkillConfig,
): TrackedSuggestion[] {
  const enabledStages = new Set<SkillCheckStage>(
    draft.kind === 'long' ? config.longStages : config.shortStages,
  );
  const stageOrder: Record<SkillCheckStage, number> = {
    source: 0,
    addition: 1,
    expression: 2,
    format: 3,
  };

  const builtIn = checkDraft(draft, materials, recent)
    .map((item): TrackedSuggestion => ({
      ...item,
      stage: mapBuiltinLabelToStage(item.label),
    }))
    .filter((item) => item.label === '正文' || enabledStages.has(item.stage));

  const body = draft.body.trim().split('\n\n参考出处\n')[0];
  if (!body) return builtIn;

  const customSuggestions: TrackedSuggestion[] = [];

  if (enabledStages.has('expression')) {
    for (const phrase of config.bannedPhrases) {
      const target = phrase.trim();
      if (target.length >= 2 && body.includes(target)) {
        customSuggestions.push({
          label: `禁用表达 · ${target}`,
          original: target,
          replacement: '',
          reason: '命中个人禁用表达清单，建议删去或换成具体事实。',
          stage: 'expression',
        });
      }
    }
  }

  for (const rule of config.rules) {
    if (!rule.enabled) continue;
    if (rule.scope !== 'both' && rule.scope !== draft.kind) continue;
    if (!enabledStages.has(rule.stage)) continue;
    if (!rule.pattern || !body.includes(rule.pattern)) continue;
    customSuggestions.push({
      label: `${rule.source === 'mistake_book' ? '错题本' : rule.skillName}（v${rule.version}）`,
      original: rule.pattern,
      replacement: rule.replacement,
      reason: rule.reason,
      ruleId: rule.id,
      ruleVersion: rule.version,
      stage: rule.stage,
    });
  }

  if (
    enabledStages.has('format')
    && draft.kind === 'long'
    && body.length >= 160
    && !/^#{1,3}\s+/m.test(body)
  ) {
    customSuggestions.push({
      label: '长文结构格式',
      original: '',
      reason: '长文篇幅较长但缺少小标题，建议按「结论 → 步骤 → 局限」分段标出二级标题。',
      stage: 'format',
    });
  }

  return [...builtIn, ...customSuggestions].sort((a, b) => stageOrder[a.stage] - stageOrder[b.stage]);
}

export function recordRuleOutcomes(
  config: PersonalSkillConfig,
  issues: TrackedSuggestion[],
  choices: Record<number, 'accept' | 'ignore' | undefined>,
): PersonalSkillConfig {
  const deltas = new Map<string, { adopted: number; ignored: number }>();
  issues.forEach((issue, index) => {
    const decision = choices[index];
    if (!issue.ruleId || !decision) return;
    const prev = deltas.get(issue.ruleId) || { adopted: 0, ignored: 0 };
    if (decision === 'accept') prev.adopted += 1;
    if (decision === 'ignore') prev.ignored += 1;
    deltas.set(issue.ruleId, prev);
  });
  if (!deltas.size) return config;

  const now = new Date().toISOString();
  return {
    ...config,
    rules: config.rules.map((rule) => {
      const delta = deltas.get(rule.id);
      if (!delta) return rule;
      return {
        ...rule,
        adoptedCount: rule.adoptedCount + delta.adopted,
        ignoredCount: rule.ignoredCount + delta.ignored,
        lastUsedAt: now,
      };
    }),
  };
}
