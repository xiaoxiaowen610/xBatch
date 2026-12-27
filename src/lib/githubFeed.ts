import type { DiscoverCandidate } from './discover';
import { normalizeMaterialUrl } from './materials';

const RELEASES = [
  { repo: 'openai/codex', name: 'Codex', author: 'OpenAI' },
  { repo: 'anthropics/claude-code', name: 'Claude Code', author: 'Anthropic' },
];
const DAY = 86_400_000;

async function readGithub(path: string): Promise<Record<string, unknown>> {
  const response = await fetch('https://api.github.com/' + path, {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const limited = response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0');
    throw new Error(limited ? 'GitHub 已限流，请稍后重试。' : `GitHub 请求失败（${response.status}）。`);
  }
  const data = await response.json();
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('GitHub 数据格式异常。');
  return data;
}

function dates(value: unknown, now: Date) {
  if (typeof value !== 'string') return;
  const date = new Date(value);
  const age = now.getTime() - date.getTime();
  if (!Number.isFinite(age) || age < -3_600_000 || age > 30 * DAY) return;
  const days = Math.max(
    0,
    (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
      - Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) / DAY,
  );
  const dayGroup: DiscoverCandidate['dayGroup'] = days === 0 ? '今天' : days === 1 ? '昨天' : days === 2 ? '前天' : '其他日期';
  return {
    dayGroup, publishedAt: date.toISOString(), fetchedAt: now.toISOString(),
    publishedLabel: date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
  };
}

async function projects(now: Date): Promise<DiscoverCandidate[]> {
  // Query newly created AI repos from the last 7 days and rank by star velocity (stars/hour)
  const since = new Date(now.getTime() - 7 * DAY).toISOString().slice(0, 10);
  const params = new URLSearchParams({
    q: `topic:ai archived:false created:>=${since}`, sort: 'stars', order: 'desc', per_page: '15',
  });
  const { items } = await readGithub('search/repositories?' + params);
  if (!Array.isArray(items)) throw new Error('GitHub 项目列表格式异常。');
  const candidates: DiscoverCandidate[] = [];
  for (const row of items) {
    const repo = row?.full_name;
    if (typeof repo !== 'string' || !/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(repo)
      || /\/\.{1,2}$/.test(repo) || row.archived || row.private || row.fork) continue;
    const url = 'https://github.com/' + repo;
    const published = dates(row.created_at, now);
    if (row.html_url !== url || !published || !Number.isSafeInteger(row.stargazers_count) || row.stargazers_count < 0) continue;
    const id = 'github-project-' + repo.toLowerCase();
    if (candidates.some((item) => item.id === id)) continue;
    const ageHours = Math.max(1, (now.getTime() - Date.parse(published.publishedAt)) / 3_600_000);
    const starsPerHour = row.stargazers_count / ageHours;
    const velocityLabel = starsPerHour >= 1
      ? `⚡ ${starsPerHour >= 10 ? Math.round(starsPerHour) : starsPerHour.toFixed(1)} ★/h`
      : undefined;
    const risingScore = Math.max(1, Math.round(starsPerHour * 18 + Math.log10(row.stargazers_count + 1) * 15));
    const description = typeof row.description === 'string' ? row.description.trim().slice(0, 180) : '';
    const summary = `GitHub 7天黑马 · ${row.stargazers_count} 星${velocityLabel ? ` · ${velocityLabel}` : ''}`;
    candidates.push({
      id, eventId: id, url, normalizedUrl: normalizeMaterialUrl(url), source: 'GitHub', author: repo.split('/')[0],
      title: repo, shortTitle: repo, query: repo, summary, excerpt: description ? summary + ' · ' + description : summary,
      channels: ['开源项目'], bucket: 'github_oss', category: 'opensource', artKind: 'github',
      topicTag: /\b(code|coding|codex|cli|sdk|mcp|agent)\b|编程|代码|开发工具/i.test(repo + ' ' + description) ? 'AI 编程' : '效率工具',
      signalValue: row.stargazers_count,
      signalUnit: '星标',
      risingScore,
      velocityLabel,
      angle: '选一个日常任务实测，记录安装成本、效果和不适用的场景。',
      ...published,
    });
  }
  return candidates
    .sort((a, b) => (b.risingScore || 0) - (a.risingScore || 0))
    .slice(0, 10);
}

async function latestRelease({ repo, name, author }: typeof RELEASES[number], now: Date): Promise<DiscoverCandidate | undefined> {
  const row = await readGithub(`repos/${repo}/releases/latest`);
  const tag = row.tag_name;
  if (row.draft !== false || row.prerelease !== false || typeof tag !== 'string' || !/^(rust-)?v?\d+\.\d+\.\d+$/.test(tag)) return;
  const published = dates(row.published_at, now);
  const url = `https://github.com/${repo}/releases/tag/${tag}`;
  if (row.html_url !== url || !published) return;
  const id = `github-release-${repo}-${tag}`;
  const title = name + ' ' + tag.replace(/^rust-/, '');
  const excerpt = typeof row.body === 'string' ? row.body.trim().slice(0, 200) : '';
  return {
    id, eventId: id, url, normalizedUrl: normalizeMaterialUrl(url), source: '官方', author,
    title, shortTitle: title, query: title, summary: `${author} 发布了 ${title} 正式版。`, excerpt,
    channels: name === 'Codex' ? ['官方更新', '开源项目'] : ['官方更新'],
    bucket: 'coding_tools', category: 'link', topicTag: 'AI 编程', artKind: 'github',
    angle: '挑一项与你有关的改动，用同一份输入对照升级前后的结果。',
    ...published,
  };
}

export async function loadGithubFeed(source: 'projects' | 'releases', now = new Date()): Promise<DiscoverCandidate[]> {
  if (source === 'projects') return projects(now);
  const results = await Promise.allSettled(RELEASES.map((tool) => latestRelease(tool, now)));
  const candidates = results.flatMap((item) => item.status === 'fulfilled' && item.value ? [item.value] : []);
  const failure = results.find((item) => item.status === 'rejected');
  if (!candidates.length && failure) throw failure.reason;
  return candidates;
}
