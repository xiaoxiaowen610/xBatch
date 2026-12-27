import { postKey, type Entries, type PostStats } from './routine';
import type { Publication } from '../types';

export interface ExperimentGroupSummary {
  id: string;
  dimension: '形式' | '实测证据' | '选题';
  label: string;
  postCount: number;
  sampledCount: number;
  maxDelayMinutes: number;
  medianViews?: number;
  medianLikes?: number;
  medianBookmarks?: number;
  medianReplies?: number;
  medianWritingMinutes?: number;
  hint: string;
}

export function medianOf(values: (number | undefined)[]): number | undefined {
  const valid = values
    .filter((item): item is number => typeof item === 'number' && Number.isFinite(item))
    .sort((a, b) => a - b);
  if (!valid.length) return undefined;
  const mid = Math.floor(valid.length / 2);
  if (valid.length % 2 === 1) return valid[mid];
  return Number(((valid[mid - 1] + valid[mid]) / 2).toFixed(1));
}

function representativeSample(publication: Publication, entries: Entries): (PostStats & { delayMinutes: number }) | undefined {
  const entry = entries[postKey(publication.draftId)];
  if (!entry || !('samples' in entry.value) || !Array.isArray(entry.value.samples) || !entry.value.samples.length) {
    return undefined;
  }
  const start = Date.parse(publication.publishedAt) + 24 * 3_600_000;
  const end = Math.min(Date.now(), start + 2 * 3_600_000);
  const sample = entry.value.samples.filter((item) => {
    const measured = Date.parse(item.measured);
    return measured >= start && measured <= end;
  }).sort((a, b) => Date.parse(a.measured) - Date.parse(b.measured))[0];
  if (sample) return { ...sample, delayMinutes: Math.ceil((Date.parse(sample.measured) - start) / 60_000) };
}

function buildGroupRow(
  id: string,
  dimension: ExperimentGroupSummary['dimension'],
  label: string,
  posts: Publication[],
  entries: Entries,
): ExperimentGroupSummary {
  const samples = posts.map((post) => representativeSample(post, entries)).filter((s) => s !== undefined);
  const medianViews = medianOf(samples.map((s) => s.views));
  const medianLikes = medianOf(samples.map((s) => s.likes));
  const medianBookmarks = medianOf(samples.map((s) => s.bookmarks));
  const medianReplies = medianOf(samples.map((s) => s.replies));
  const medianWritingMinutes = medianOf(samples.map((s) => s.writing));

  let hint = '小样本仅作描述参考，先保持固定时段观察';
  if (samples.length >= 2) {
    if ((medianBookmarks ?? 0) >= 5 && (medianBookmarks ?? 0) >= (medianLikes ?? 0) * 0.5) {
      hint = '收藏偏高 · 读者倾向留存复用，适合整理成实测长文或清单';
    } else if ((medianReplies ?? 0) >= 2) {
      hint = '讨论追问较多 · 可挑具体问题补反例或实测续篇';
    } else if ((medianViews ?? 0) >= 300) {
      hint = '普通曝光较高 · 结合主页承接观察，不直接等同单帖增粉';
    } else {
      hint = '可固定开头或配图单一变量，在相同时长窗口下继续对比';
    }
  }

  return {
    id,
    dimension,
    label,
    postCount: posts.length,
    sampledCount: samples.length,
    maxDelayMinutes: Math.max(0, ...samples.map((s) => s.delayMinutes)),
    medianViews,
    medianLikes,
    medianBookmarks,
    medianReplies,
    medianWritingMinutes,
    hint,
  };
}

export function summarizeExperimentGroups(publications: Publication[], entries: Entries): ExperimentGroupSummary[] {
  const confirmed = publications.filter((pub) => pub.synced !== false);
  if (!confirmed.length) return [];

  const rows: ExperimentGroupSummary[] = [];

  const shortPosts = confirmed.filter((pub) => pub.kind === 'short');
  const longPosts = confirmed.filter((pub) => pub.kind === 'long');
  if (shortPosts.length) rows.push(buildGroupRow('kind:short', '形式', '短帖', shortPosts, entries));
  if (longPosts.length) rows.push(buildGroupRow('kind:long', '形式', '长文', longPosts, entries));

  const withImages = confirmed.filter((pub) => pub.assetIds.length > 0);
  const textOnly = confirmed.filter((pub) => pub.assetIds.length === 0);
  if (withImages.length) rows.push(buildGroupRow('asset:yes', '实测证据', '附实测配图', withImages, entries));
  if (textOnly.length) rows.push(buildGroupRow('asset:no', '实测证据', '纯文字', textOnly, entries));

  const byTopic = new Map<string, Publication[]>();
  for (const pub of confirmed) {
    const topicName = pub.topic.trim() || '未归入专题';
    const list = byTopic.get(topicName) || [];
    list.push(pub);
    byTopic.set(topicName, list);
  }
  const topTopics = [...byTopic.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 4);
  for (const [topicName, list] of topTopics) {
    rows.push(buildGroupRow(`topic:${topicName}`, '选题', topicName, list, entries));
  }

  return rows;
}
