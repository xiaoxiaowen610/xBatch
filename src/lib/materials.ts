import { postIdFromUrl, validatePostUrl } from './drafts';
import { X_HOST, xPostId } from './fxTwitter';
import type { BenefitDetails, Material, MaterialCategory, TopicSection } from '../types';

const TRACKING_PARAM = /^(utm_[a-z0-9_]*|s|t|ref|ref_src|ref_url|spm|from|fbclid|gclid|igshid|si|feature|mkt_tok|mc_cid|mc_eid)$/i;

export const TOPIC_SECTIONS: { id: TopicSection; label: string; hint: string }[] = [
  { id: 'viewpoint', label: '他人观点', hint: '外部文章、社区帖子与不同作者的说法' },
  { id: 'hypothesis', label: '我的假设', hint: '准备验证的判断、切入角度或反例猜想' },
  { id: 'evidence', label: '实测证据', hint: '亲测结果、耗时对比、失败条件或截图' },
  { id: 'question', label: '读者问题', hint: '评论区追问与 X 搜索里尚未答清的疑问' },
];

export const MATERIAL_CATEGORIES: { id: MaterialCategory; label: string }[] = [
  { id: 'idea', label: '想法' },
  { id: 'link', label: '链接' },
  { id: 'tutorial', label: '教程' },
  { id: 'opensource', label: '开源' },
  { id: 'benefit', label: '福利' },
  { id: 'prompt', label: '提示词' },
];

export function normalizeMaterialUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    url.hostname = url.hostname.toLowerCase();
    if (X_HOST.test(url.hostname)) {
      url.hostname = 'x.com';
      const statusMatch = url.pathname.match(/\/status\/(\d+)/);
      if (statusMatch) {
        const userSegment = url.pathname.split('/').filter(Boolean)[0] || 'i';
        url.pathname = `/${userSegment === 'i' ? 'i/web' : userSegment}/status/${statusMatch[1]}`;
      }
    } else if (url.hostname.startsWith('www.')) {
      url.hostname = url.hostname.slice(4);
    }
    const entries = [...url.searchParams.entries()]
      .filter(([key]) => !TRACKING_PARAM.test(key))
      .sort(([a], [b]) => a.localeCompare(b));
    url.search = '';
    for (const [key, value] of entries) url.searchParams.append(key, value);
    url.hash = '';
    const formatted = url.toString();
    return url.pathname === '/' && !url.search ? formatted.replace(/\/$/, '') : formatted.replace(/\/$/, '');
  } catch {
    return '';
  }
}

export function extractUrlsFromText(input: string): { urls: string[]; noteLines: string[] } {
  const matches = input.match(/https?:\/\/[^\s，。；！）)\]"'<>]+/gi) || [];
  const urls = matches.map((item) => item.replace(/[.,;:!?)]+$/, '')).filter(Boolean);
  const stripped = input.replace(/https?:\/\/[^\s，。；！）)\]"'<>]+/gi, '').trim();
  const noteLines = stripped ? stripped.split('\n').map((line) => line.trim()).filter(Boolean) : [];
  return { urls, noteLines };
}

export function inferSourceFromUrl(rawUrl: string): string {
  const normalized = normalizeMaterialUrl(rawUrl);
  if (!normalized) return rawUrl.trim() ? '手动链接' : '随手记';
  try {
    const host = new URL(normalized).hostname;
    if (host === 'x.com') return 'X';
    if (host === 'github.com') return 'GitHub';
    if (host.endsWith('aihot.news')) return 'AIHOT';
    return host;
  } catch {
    return '手动链接';
  }
}

export type BenefitStatus = 'none' | 'expired' | 'unverified' | 'unknown_expiry' | 'expiring_soon' | 'valid';

export function getBenefitStatus(benefit?: BenefitDetails, now = new Date()): BenefitStatus {
  if (!benefit) return 'none';
  if (benefit.expiresAt) {
    const deadline = new Date(`${benefit.expiresAt}T23:59:59`);
    if (!Number.isNaN(deadline.getTime()) && deadline.getTime() < now.getTime()) {
      return 'expired';
    }
  }
  if (!benefit.verifiedAt) return 'unverified';
  if (!benefit.expiresAt) return 'unknown_expiry';
  const deadline = new Date(`${benefit.expiresAt}T23:59:59`);
  if (!Number.isNaN(deadline.getTime()) && deadline.getTime() - now.getTime() <= 3 * 24 * 3600_000) {
    return 'expiring_soon';
  }
  return 'valid';
}

export function isBenefitExpired(material: Pick<Material, 'category' | 'benefit'>, now = new Date()): boolean {
  if (material.category !== 'benefit' && !material.benefit) return false;
  return getBenefitStatus(material.benefit, now) === 'expired';
}

export function benefitStatusLabel(material: Pick<Material, 'category' | 'benefit'>, now = new Date()): string {
  if (material.category !== 'benefit' && !material.benefit) return '';
  const status = getBenefitStatus(material.benefit, now);
  if (status === 'expired') return `已过期 · ${material.benefit?.expiresAt}`;
  if (status === 'unverified') return material.benefit?.expiresAt ? `待核实 · ${material.benefit.expiresAt} 到期` : '待核实 · 到期未知';
  if (status === 'unknown_expiry') return '已核实 · 到期未知（发前复核）';
  if (status === 'expiring_soon') return `临期 · ${material.benefit?.expiresAt} 到期`;
  if (status === 'valid') return `已核实 · ${material.benefit?.expiresAt} 到期`;
  return '';
}

export function findDuplicateMaterial(materials: Material[], rawUrl: string, excludeId?: string): Material | undefined {
  const normalized = normalizeMaterialUrl(rawUrl);
  if (!normalized) return undefined;
  const postId = xPostId(rawUrl);
  return materials.find(item => !item.deletedAt && item.id !== excludeId
    && (item.normalizedUrl === normalized || (postId && xPostId(item.url) === postId)));
}

export function parseXResearchUrls(multiline: string): { urls: string[]; invalid: string[] } {
  const lines = multiline.split(/\s+/).map((line) => line.trim()).filter(Boolean);
  const urls: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (!validatePostUrl(line)) {
      invalid.push(line);
      continue;
    }
    const postId = postIdFromUrl(line);
    const normalized = normalizeMaterialUrl(line);
    const key = postId || normalized;
    if (seen.has(key)) continue;
    seen.add(key);
    urls.push(normalized || line);
  }
  return { urls, invalid };
}

const GENERIC_ANGLE_LINE = /^(?:创作角度|建议角度|建议创作角度)[：:]\s*/;

export function stripGenericAngleLines(text: string): string {
  return text
    .split('\n')
    .filter((line) => !GENERIC_ANGLE_LINE.test(line.trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildDraftFromMaterials(
  items: Material[],
  options: { topicTitle?: string; personalAddition?: string; now?: Date; viewpoint?: { text: string; url: string } } = {},
): { title: string; body: string; topic: string; assetIds: string[] } {
  const now = options.now ?? new Date();
  const primary = items[0];
  const multiple = items.length > 1;
  const title = options.topicTitle?.trim() || (multiple ? '' : '');
  const topic = options.topicTitle?.trim() || primary?.topicTag || '';

  // A quick draft uses the new observation only. The original summary and
  // earlier notes stay in the linked material, outside the post to be shared.
  const point = !multiple && primary ? options.viewpoint : undefined;
  const blocks: string[] = [];
  if (point) {
    blocks.push(point.text);
  } else if (multiple) {
    items.forEach((item, index) => {
      const cleanedBody = stripGenericAngleLines(item.body);
      const lines = [`${index + 1}. ${item.title}`];
      if (cleanedBody) lines.push(cleanedBody);
      if (item.xResearch?.unansweredQuestions.trim()) lines.push(`读者追问：${item.xResearch.unansweredQuestions.trim()}`);
      if (item.xResearch?.personalNote.trim()) lines.push(`研究补充：${item.xResearch.personalNote.trim()}`);
      blocks.push(lines.join('\n'));
    });
  } else if (primary) {
    const cleanedBody = stripGenericAngleLines(primary.body);
    const lines = [cleanedBody || primary.title];
    if (primary.xResearch?.unansweredQuestions.trim()) lines.push(`读者还在问：${primary.xResearch.unansweredQuestions.trim()}`);
    if (primary.xResearch?.personalNote.trim()) lines.push(`我的实测补充：${primary.xResearch.personalNote.trim()}`);
    blocks.push(lines.join('\n\n'));
  }

  if (options.personalAddition?.trim()) {
    blocks.push(options.personalAddition.trim());
  }

  const benefitItems = items.filter((item) => item.category === 'benefit' || item.benefit);
  for (const item of benefitItems) {
    const status = getBenefitStatus(item.benefit, now);
    const details = [
      item.benefit?.regionAccount && `适用范围：${item.benefit.regionAccount}`,
      item.benefit?.costRenewal && `费用与续费：${item.benefit.costRenewal}`,
      item.benefit?.claimLimit && `领取限制：${item.benefit.claimLimit}`,
      item.benefit?.expiresAt ? `截止日期：${item.benefit.expiresAt}` : '截止日期：未知（发布前请复核）',
    ].filter(Boolean);
    if (details.length) blocks.push(details.join('\n'));
    if (status === 'unverified' || status === 'unknown_expiry') {
      blocks.push('[待复核] 发布前请再次核对官方页面条款与最新有效期。');
    }
  }

  if (point?.url && !point.text.includes(point.url)) blocks.push(point.url);
  const sources = new Set<string>();
  for (const item of items) {
    if (!point && item.url) {
      const attribution = item.author || item.source;
      sources.add(attribution ? `${attribution} ${item.url}` : item.url);
    }
    if (item.benefit?.officialUrl && normalizeMaterialUrl(item.benefit.officialUrl) !== item.normalizedUrl) {
      sources.add(`官方条款 ${item.benefit.officialUrl}`);
    }
    if (point) continue;
    for (const refUrl of item.xResearch?.postUrls || []) {
      sources.add(`X 讨论 ${refUrl}`);
    }
  }
  if (sources.size > 0) {
    blocks.push(`参考出处\n${[...sources].map((line) => `- ${line}`).join('\n')}`);
  }

  const assetIds = [...new Set(items.flatMap((item) => item.assetIds))].slice(0, 4);
  return {
    title,
    body: blocks.filter(Boolean).join('\n\n'),
    topic,
    assetIds,
  };
}
