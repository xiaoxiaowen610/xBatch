import { isMaterialSurge, type DiscoverCandidate } from './discover';
import { classifyCandidate } from './discoverClassification';
import { xPostId } from './fxTwitter';
import { isBenefitExpired } from './materials';
import { interestGroups as groups, hasTerm, matchInterests, normalizeText, parseProfile } from './recommendationProfile';
import { postKey } from './routine';
import type { PersonalizationContext } from './subscription';
import { similarityIndex, type Vectorizer } from './textSimilarity';

export interface Recommendation {
  score: number;
  content: number;
  behavior: number;
  practical: number;
  momentum: number;
  freshness: number;
  penalty: number;
  focus: string;
  idea: string;
  exploration?: boolean;
}

type Scored = DiscoverCandidate & { recommendation: Recommendation };
const days = 86_400_000;
const cap = (value: number, limit: number) => Math.max(0, Math.min(limit, Math.round(value)));
const clean = (value: string) => normalizeText(value.replace(/https?:\/\/\S+/gi, ' '));

function sampleId(item: DiscoverCandidate) {
  if (item.source !== 'X') return;
  return xPostId(item.url) || item.relatedSources?.map(s => xPostId(s.url)).find(Boolean);
}

// Merge search terms that lead to one X sample only on personal lists. Public ranks stay intact.
function groupSamples(pool: DiscoverCandidate[], muted: ReadonlySet<string>) {
  const events = new Map<string, DiscoverCandidate[]>();
  for (const item of pool) {
    const id = sampleId(item);
    const key = id ? 'x:' + id : item.eventId;
    const list = events.get(key) ?? [];
    list.push(item);
    events.set(key, list);
  }
  return [...events.values()].filter(list => !list.some(item => muted.has(item.id)));
}

function history(ctx: PersonalizationContext, now: number) {
  const signals: {
    text: string; tag: string; value: number; at: number; key: string; kind: string; covered: boolean;
  }[] = [];
  const add = (text: string, tag: string, value: number, date: string, kind: string, key = '', covered = false) => {
    const at = Date.parse(date);
    if (!Number.isFinite(at)) return;
    const decay = 2 ** (-Math.max(0, now - at) / (30 * days));
    if (Math.abs(value) * decay < 0.1) return;
    signals.push({ text: text.slice(0, 1200), tag, value: value * decay, at, kind, key, covered });
  };
  const linked = new Map((ctx.topicMaterials || []).filter(link => !link.deletedAt).map(link => [link.materialId, link.updatedAt]));
  for (const m of ctx.materials) {
    if (m.deletedAt || isBenefitExpired(m, new Date(now))) continue;
    const text = [m.title, m.body.split('\n创作角度')[0], m.article?.markdown?.slice(0, 600)].join(' ');
    const key = m.normalizedUrl;
    const withNote = m.body.startsWith('我的观点：');
    add(text, m.topicTag, withNote ? 8 : 5, withNote ? m.updatedAt : m.createdAt, withNote ? '记观点' : '收藏', key);
    if (m.article) add(text, m.topicTag, 3, m.article.fetchedAt, '提取正文', key);
    const researchAt = m.xResearch?.updatedAt || linked.get(m.id);
    if (researchAt) add(text, m.topicTag, 8, researchAt, '同题研究', key);
  }
  const published = new Set(ctx.publications.map(p => p.draftId));
  for (const draft of ctx.drafts) {
    if (!published.has(draft.id) && draft.body.trim()) {
      add(draft.title + ' ' + draft.body, draft.topic, 10, draft.updatedAt, '起稿', '', true);
    }
  }
  for (const pub of ctx.publications) {
    const entry = ctx.entries[postKey(pub.draftId)]?.value;
    const strong = entry && 'samples' in entry && entry.samples.some(s => (s.bookmarks ?? 0) >= 5 || (s.replies ?? 0) >= 2);
    add(pub.title + ' ' + pub.body, pub.topic, strong ? 20 : 15, pub.publishedAt, strong ? '高互动发帖' : '发布', '', true);
  }
  for (const action of ctx.actions ?? []) {
    if (action.kind === 'research') add(action.title, action.topic, 8, action.at, '同题研究', action.key);
    else add(action.title, action.topic, 1, action.at, '阅读', action.key);
  }
  for (const fb of Object.values(ctx.settings.ignoreFeedback)) {
    if (!fb || typeof fb.createdAt !== 'string' || typeof fb.topicTag !== 'string') continue;
    const tag = fb.reason === '暂不关注该领域' || fb.reason === '不感兴趣' ? fb.topicTag : '';
    add(typeof fb.title === 'string' ? fb.title : tag, tag, fb.reason === '暂不关注该领域' ? -30 : -10,
      fb.createdAt, '忽略反馈');
  }
  // Bound CPU and memory independently of workspace size. Keep the strongest action for each URL + kind.
  const keys = new Set<string>();
  return signals.sort((a, b) => b.at - a.at).filter(s => {
    if (!s.key) return true;
    const key = s.kind + ':' + s.key;
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  }).slice(0, 240).map(s => {
    const text = clean(s.text);
    return { ...s, raw: s.text.toLowerCase(), text, groups: matchInterests(text, s.text) };
  });
}

function creationValue(item: DiscoverCandidate) {
  const { format } = classifyCandidate(item);
  const title = item.title;
  if (format === '教程' || /\/(tutorials?|guides?|quickstart)\b/i.test(item.url)) return { points: 20, reason: '有可复现教程' };
  if (format === '提示词') return { points: 19, reason: '有可直接复用的提示词' };
  if (format === '开源项目') return { points: 18, reason: '有开源项目可试用' };
  if (format === '经验分享' || /\b(using .+ for|demo|case study)\b|案例|演示/i.test(title)) return { points: 18, reason: '有具体实测案例' };
  if (item.source === 'ProductHunt') return { points: 10, reason: 'Product Hunt 新品待实测' };
  if (format === '工具' || item.source === 'HuggingFace') return { points: 16, reason: '可做工具演示' };
  if (format === '新闻' || item.source === '官方' || (item.source === 'AIHOT' && Boolean(item.rank))) {
    return { points: 14, reason: 'AI 热点动态可快速跟进' };
  }
  if ((item.aggregatedCount || 1) > 1) return { points: 12, reason: '有多个出处可交叉核对' };
  if (item.source === 'X' && sampleId(item)) return { points: 10, reason: '含 X 样本原帖' };
  return { points: 4, reason: '待核实的动态' };
}

function momentum(item: DiscoverCandidate) {
  if (isMaterialSurge(item.growthLabel)) return 15;
  if (item.risingScore !== undefined) {
    const speed = Math.max(0, item.risingScore);
    return cap(15 * speed / (speed + 45), 15);
  }
  if (item.rank) return cap(12 - Math.log2(item.rank) * 2, 12);
  if (item.heat) return cap(12 * item.heat / (item.heat + 60), 12);
  return 0;
}

export function rankByInterest(pool: DiscoverCandidate[], ctx: PersonalizationContext,
  eventKey: (item: DiscoverCandidate) => string, encode?: Vectorizer): Scored[] {
  const now = ctx.now ?? new Date();
  const profile = parseProfile(ctx.settings.interests);
  const custom = profile.keywords.map(term => ({ term, word: normalizeText(term) }));
  const banned = profile.blocked.map(normalizeText);
  const signals = history(ctx, now.getTime());
  const documents = groups.map(group => group.words.join(' '));
  const indexed = signals.map(signal => ({ ...signal, index: documents.push(signal.text) - 1 }));
  const active = ctx.materials.filter(m => !m.deletedAt);
  const saved = new Map(active.filter(m => m.normalizedUrl).map(m => [m.normalizedUrl, m]));
  const questions = new Set(active.filter(m => m.xResearch?.unansweredQuestions.trim()).map(m => m.topicTag));
  const candidates = groupSamples(pool, ctx.mutedIds).flatMap(list => {
    if (ctx.onlyUnread && list.some(c => ctx.readKeys?.has(eventKey(c)))) return [];
    const item = list[0];
    const titles = list.map(c => c.title).join(' / ');
    const sample = sampleId(item);
    const source = list.map(c => saved.get(c.normalizedUrl)?.article)
      .find(a => a && (!sample || a.xPost?.id === sample));
    const article = source?.markdown.slice(0, 600) || '';
    // HN summaries and un-enriched X trend boilerplate do not contain article text.
    const rawSummary = item.excerpt || item.summary;
    const isBoilerplateX = item.source === 'X' && rawSummary.startsWith('X 科技圈样本第 ');
    const description = item.source === 'HN' || isBoilerplateX ? '' : rawSummary.slice(0, 450);
    const raw = [titles, description, article].join(' ');
    const text = clean(raw);
    const hits = matchInterests(text, raw);
    if (banned.some(term => hasTerm(text, term)) || hits.some(g => profile.weights[g.id] === 0)) return [];
    const keyword = custom.find(k => hasTerm(text, k.word))?.term;
    return [{ item, list, titles, hits, keyword, index: documents.push(text) - 1 }];
  });
  const similarity = similarityIndex(documents, encode);
  const ranked = candidates.map(({ item, list, titles, hits, keyword, index }) => {
    const reasons: string[] = [];
    const primary = [...hits].sort((a, b) => profile.weights[b.id] - profile.weights[a.id])[0];
    const focus = keyword || primary?.name || classifyCandidate(item).category || '其他动态';
    let affinity = keyword ? 1 : 0;
    groups.forEach((group, i) => {
      const cosine = similarity(index, i);
      const match = hits.includes(group) ? 0.82 + 0.18 * cosine : cosine;
      affinity = Math.max(affinity, match * profile.weights[group.id] / 100);
    });
    if (keyword || primary) reasons.push(`命中${keyword ? '关注词「' + keyword + '」' : focus}`);
    let positive = 0, negative = 0, covered = false, strongest = 0, action = '';
    const short = item.shortTitle.toLowerCase().trim();
    for (const signal of indexed) {
      const self = signal.key && list.some(c => c.normalizedUrl === signal.key);
      const cosine = similarity(index, signal.index);
      if (signal.covered && ((item.normalizedUrl && signal.raw.includes(item.normalizedUrl.toLowerCase()))
        || (short.length >= 6 && signal.raw.includes(short)) || (short.length >= 10 && cosine >= 0.85))) covered = true;
      if (self) continue;
      const common = signal.groups.some(g => hits.includes(g));
      const broad = signal.tag && signal.tag !== '效率工具' && signal.tag === item.topicTag && (!hits.length || !signal.groups.length);
      const overlap = Math.max(cosine, common ? 0.75 : broad ? 0.4 : 0);
      if (overlap < 0.1) continue;
      if (signal.value < 0) {
        negative += Math.abs(signal.value) * overlap;
        continue;
      }
      affinity = Math.max(affinity, cosine * Math.min(1, signal.value / 5));
      positive += signal.value * overlap;
      if (signal.value * overlap > strongest) {
        strongest = signal.value * overlap;
        action = signal.kind;
      }
    }
    const content = cap(40 * affinity, 40);
    const behavior = cap(positive, 20);
    const value = creationValue(item);
    const practical = value.points;
    const heat = momentum(item);
    const freshness = item.dayGroup === '今天' ? 5 : item.dayGroup === '昨天' ? 3 : item.dayGroup === '前天' ? 1 : 0;
    if (behavior) reasons.push(action === '高互动发帖' ? `同类「${item.topicTag}」帖收藏/讨论表现好` : `与你的${action}记录相近`);
    if (questions.has(item.topicTag)) {
      reasons.push('该领域有待答读者问题');
    }
    reasons.push(value.reason);
    if (item.growthLabel || item.velocityLabel) reasons.push(item.growthLabel || item.velocityLabel!);
    const keys = list.map(eventKey);
    const read = keys.some(key => ctx.readKeys?.has(key));
    const seen = Math.max(...keys.map(key => ctx.seenCounts?.[key] || 0));
    const exposure = read ? 18 : heat === 15 ? 0 : Math.min(18, seen * 6);
    const penalty = exposure + (covered ? 18 : 0) + cap(negative, 30);
    if (exposure) reasons.push(read ? '已读' : '近期已展示');
    if (covered) reasons.push('已有相近稿件');
    if (negative >= 0.5) reasons.push('相近选题曾被忽略');
    const score = cap(content + behavior + practical + heat + freshness - penalty, 100);
    const idea = practical >= 16 ? `亲测「${titles.slice(0, 60)}」，记录复现步骤、耗时和踩坑过程`
      : `「${titles.slice(0, 60)}」有什么新变化，值得谁跟进？`;
    return {
      ...item, shortTitle: list.length > 1 ? titles : item.shortTitle,
      recommendReason: reasons.join(' · ') + (list.length > 1 ? ' · 同帖话题 ' + titles : ''),
      recommendation: { score, content, behavior, practical, momentum: heat, freshness, penalty, focus, idea },
    };
  });
  return ranked.sort((a, b) => b.recommendation.score - a.recommendation.score
    || b.recommendation.content - a.recommendation.content);
}

export function pickRecommendations(ranked: Scored[], limit: number): Scored[] {
  const count = Math.min(ranked.length, limit);
  const coreTarget = count - Math.floor(count / 5);
  const maxPh = limit <= 10 ? 1 : 2;
  const core: Scored[] = [];
  const deferredPh: Scored[] = [];
  let phCount = 0;
  for (const item of ranked) {
    if (core.length >= coreTarget) break;
    if (item.source === 'ProductHunt') {
      if (phCount >= maxPh) {
        deferredPh.push(item);
        continue;
      }
      phCount += 1;
    }
    core.push(item);
  }
  if (core.length < coreTarget) {
    core.push(...deferredPh.slice(0, coreTarget - core.length));
  }
  const coreIds = new Set(core.map(c => c.id));
  const pool = ranked.filter(c => !coreIds.has(c.id));
  const focuses = new Set(core.map(item => item.recommendation.focus));
  const extra: Scored[] = [];
  for (const item of pool) {
    if (core.length + extra.length >= count) break;
    const r = item.recommendation;
    if (item.source === 'ProductHunt' && phCount >= maxPh) continue;
    if (focuses.has(r.focus) || r.penalty || (r.practical < 12 && r.momentum < 8)) continue;
    focuses.add(r.focus);
    if (item.source === 'ProductHunt') phCount += 1;
    extra.push({ ...item, recommendation: { ...r, exploration: true } });
  }
  const used = new Set(extra.map(c => c.id));
  const remaining = pool.filter(c => !used.has(c.id));
  const fillNeeded = count - core.length - extra.length;
  const fill: Scored[] = [];
  for (const item of remaining) {
    if (fill.length >= fillNeeded) break;
    if (item.source === 'ProductHunt' && phCount >= maxPh) continue;
    if (item.source === 'ProductHunt') phCount += 1;
    fill.push(item);
  }
  if (fill.length < fillNeeded) {
    const fillIds = new Set(fill.map(c => c.id));
    fill.push(...remaining.filter(c => !fillIds.has(c.id)).slice(0, fillNeeded - fill.length));
  }
  return [...core, ...fill, ...extra];
}
