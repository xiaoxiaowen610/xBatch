import { useEffect, useRef, useState } from 'react';
import { getMetaValues, setMeta } from '../lib/db';
import type { DiscoverCandidate } from '../lib/discover';
import { ACTIONS_KEY, MAX_ACTIONS, parseActions, type InterestAction } from '../lib/recommendationProfile';
import {
  applyMultiSampleGrowth,
  DEFAULT_OFFICIAL_RSS_FEEDS,
  defaultSubscriptionSettings,
  extractCanonicalEventKey,
  fetchSubscriptionSource,
  parseSubscriptionSettings,
  SUBSCRIPTION_META_KEY,
  type SignalSampleRecord,
  type SourceRuntimeState,
  type SubscriptionSettings,
  type SubscriptionSourceId,
} from '../lib/subscription';

export const SOURCE_DEFS: { id: SubscriptionSourceId; label: string; description: string }[] = [
  { id: 'aihot', label: 'AIHOT 热点与精选', description: '已自动过滤芯片财报等泛行业通稿，仅保留模型、工具、教程与福利线索' },
  { id: 'trend_snapshot', label: '两小时上升榜', description: 'X 科技圈（Tech Twitter 样本）、Bluesky 热门和 HN Top Stories，每两小时采集 AI 与科技话题。X 样本缺失或过期时尝试直接补采。' },
  { id: 'hacker_news', label: 'Hacker News 飙升', description: '近 48h 高热 AI 讨论与 72h Show HN 独立开发新品（按互动流速排名）' },
  { id: 'huggingface_trending', label: 'Hugging Face 飙升', description: '官方 trendingScore 热门开源模型与可直接试玩的 AI Spaces Demo' },
  { id: 'github_projects', label: 'GitHub 7 天黑马', description: '近 7 天新建 AI 开源项目，按每小时涨星速度排序' },
  { id: 'product_hunt', label: 'Product Hunt 每日新品', description: '每日上线的 AI 工具与独立开发新品（适合拆解 MVP、产品定位与变现）' },
  { id: 'official_releases', label: '工具官方版本', description: 'Claude Code 与 Codex 最新正式版 Release（排除预发布）' },
  {
    id: 'official_rss',
    label: '官方与自定义 RSS',
    description: `已内置 ${DEFAULT_OFFICIAL_RSS_FEEDS.length} 个精选订阅源（区分官方发布与个人专栏），支持追加自定义 RSS/Atom`,
  },
];

const AUTO_INTERVAL = 5 * 60_000;
const MAX_EVENTS = 2000;
const MAX_SIGNALS = 400;
const MAX_SEEN = 500;
const KNOWN = 'discoverKnownEvents';
const READ = 'discoverReadEvents';
const SIGNALS = 'discoverSignalHistory';
const SEEN = 'discoverSeenCounts';

function eventKeys(raw?: string): Set<string> {
  try {
    const keys = JSON.parse(raw || '[]');
    return new Set(Array.isArray(keys) ? keys.filter(key => typeof key === 'string').slice(-MAX_EVENTS) : []);
  } catch {
    return new Set();
  }
}

function parseSignalHistory(raw?: string): Map<string, SignalSampleRecord> {
  const map = new Map<string, SignalSampleRecord>();
  try {
    const parsed = JSON.parse(raw || '{}') as Record<string, SignalSampleRecord>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return map;
    for (const [key, rec] of Object.entries(parsed).slice(-MAX_SIGNALS)) {
      if (rec && typeof rec.value === 'number' && typeof rec.count === 'number' && typeof rec.unit === 'string') {
        map.set(key, rec);
      }
    }
  } catch {
    return map;
  }
  return map;
}

function parseSeenCounts(raw?: string): Record<string, number> {
  const out: Record<string, number> = {};
  try {
    const parsed = JSON.parse(raw || '{}') as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
    for (const [key, val] of Object.entries(parsed).slice(-MAX_SEEN)) {
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) out[key] = Math.min(20, Math.round(val));
    }
  } catch {
    return out;
  }
  return out;
}

function emptySources() {
  return Object.fromEntries<SourceRuntimeState>(SOURCE_DEFS.map(def => [def.id, { ...def, paused: false, candidates: [] }])) as Record<SubscriptionSourceId, SourceRuntimeState>;
}

// 候选池跨页面复用。设置、阅读进度、学习记录与增速和曝光快照保存在本机。
export function useDiscoveryFeeds(ready: boolean, signedIn: boolean, onDiscovery: boolean, automatic = true) {
  const [settings, setSettings] = useState<SubscriptionSettings>(defaultSubscriptionSettings);
  const [sourceStates, setSourceStates] = useState(emptySources);
  const [updatingSource, setUpdatingSource] = useState<SubscriptionSourceId | 'all' | null>(null);
  const [refreshError, setRefreshError] = useState('');
  const [storageError, setStorageError] = useState('');
  const [readKeys, setReadKeys] = useState(new Set<string>());
  const [interestActions, setInterestActions] = useState<InterestAction[]>([]);
  const actionsRef = useRef<InterestAction[]>([]);
  const [newKeys, setNewKeys] = useState(new Set<string>());
  const [seenCounts, setSeenCounts] = useState<Record<string, number>>({});
  const known = useRef(new Set<string>());
  const reads = useRef(readKeys);
  const seenRef = useRef<Record<string, number>>({});
  const settingsRef = useRef<SubscriptionSettings>(defaultSubscriptionSettings());
  const history = useRef(new Map<string, SignalSampleRecord>());
  const running = useRef(false);
  const lastAttempt = useRef(0);
  const session = useRef(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!ready) return;
    const current = ++session.current;
    void getMetaValues([SUBSCRIPTION_META_KEY, KNOWN, READ, SIGNALS, SEEN, ACTIONS_KEY]).then(([raw, seenKnown, read, rawSignals, rawSeen, actions]) => {
      if (current !== session.current) return;
      const prefs = parseSubscriptionSettings(raw);
      settingsRef.current = prefs;
      setSettings(prefs);
      const states = emptySources();
      for (const def of SOURCE_DEFS) states[def.id].paused = prefs.pausedSources.includes(def.id);
      setSourceStates(states);
      known.current = eventKeys(seenKnown);
      reads.current = eventKeys(read);
      actionsRef.current = parseActions(actions);
      setInterestActions(actionsRef.current);
      setReadKeys(reads.current);
      setNewKeys(new Set());
      history.current = parseSignalHistory(rawSignals);
      seenRef.current = parseSeenCounts(rawSeen);
      setSeenCounts(seenRef.current);
      running.current = false;
      lastAttempt.current = 0;
      setUpdatingSource(null);
      setLoaded(true);
    }).catch(() => {
      if (current === session.current) setStorageError('读取本机订阅设置失败，已暂停自动刷新。');
    });
    return () => { session.current++; setLoaded(false); };
  }, [ready, signedIn]);

  function save(key: string, value: unknown) {
    const current = session.current;
    void setMeta(key, JSON.stringify(value)).catch(() => {
      if (current === session.current) setStorageError('订阅或阅读进度未能保存，请检查本机目录。');
    });
  }

  function persistSettings(update: (current: SubscriptionSettings) => SubscriptionSettings) {
    const next = update(settingsRef.current);
    settingsRef.current = next;
    setSettings(next);
    setSourceStates((statesPrev) => {
      const states = { ...statesPrev };
      for (const { id } of SOURCE_DEFS) states[id] = { ...states[id], paused: next.pausedSources.includes(id) };
      return states;
    });
    save(SUBSCRIPTION_META_KEY, next);
  }

  function storeActions(actions: InterestAction[]) {
    actionsRef.current = actions;
    setInterestActions(actions);
    save(ACTIONS_KEY, actions);
  }

  // Explicit visits and research only. Batch "mark read" and impressions never train the profile.
  function recordInterest(kind: InterestAction['kind'], items: { normalizedUrl: string; title: string; topicTag: string }[]) {
    if (!settingsRef.current.personalizedOrder || !items.length) return;
    const actions = new Map(actionsRef.current.map(a => [a.key, a]));
    const at = new Date().toISOString();
    for (const item of items) {
      const key = item.normalizedUrl;
      if (!key || (actions.get(key)?.kind === 'research' && kind === 'read')) continue;
      actions.delete(key);
      actions.set(key, { kind, key, title: item.title.slice(0, 200), topic: item.topicTag, at });
    }
    storeActions([...actions.values()].slice(-MAX_ACTIONS));
  }

  function markRead(items: DiscoverCandidate[], read = true) {
    const next = new Set(reads.current);
    for (const item of items) {
      const key = extractCanonicalEventKey(item);
      if (read) next.add(key);
      else next.delete(key);
    }
    if (next.size === reads.current.size) return;
    reads.current = new Set([...next].slice(-MAX_EVENTS));
    setReadKeys(reads.current);
    save(READ, [...reads.current]);
  }

  function recordImpressions(items: DiscoverCandidate[], options: { commitToUi?: boolean } = {}) {
    const { commitToUi = true } = options;
    if (items.length > 0) {
      const next = { ...seenRef.current };
      for (const item of items) {
        const key = extractCanonicalEventKey(item);
        next[key] = Math.min(20, (next[key] || 0) + 1);
      }
      const entries = Object.entries(next);
      const trimmed = entries.length > MAX_SEEN ? Object.fromEntries(entries.slice(-MAX_SEEN)) : next;
      seenRef.current = trimmed;
      save(SEEN, trimmed);
    }
    if (commitToUi) {
      setSeenCounts({ ...seenRef.current });
    }
  }

  async function refresh(target: SubscriptionSourceId | 'all' = 'all'): Promise<{ addedCount: number; totalCount: number } | undefined> {
    if (!loaded || running.current) return undefined;
    const currentSettings = settingsRef.current;
    const active = SOURCE_DEFS.filter(({ id }) => !currentSettings.pausedSources.includes(id) && (target === 'all' || id === target));
    if (!active.length) {
      setRefreshError('所有订阅源均已暂停，请在信源管理中启用。');
      return undefined;
    }
    if (!navigator.onLine) {
      setRefreshError('当前离线，联网后再更新。');
      return undefined;
    }
    const current = session.current;
    if (target === 'all') lastAttempt.current = Date.now();
    running.current = true;
    setUpdatingSource(target);
    setRefreshError('');
    const incoming = new Set<string>();
    let signalUpdated = false;
    await Promise.all(active.map(async ({ id }) => {
      try {
        const res = await fetchSubscriptionSource(id, { signedIn, customRssUrls: currentSettings.customRssUrls });
        if (session.current !== current) return;
        const candidates = applyMultiSampleGrowth(res.candidates, history.current);
        if (candidates.some((item) => item.signalValue !== undefined && item.signalUnit)) signalUpdated = true;
        for (const item of candidates) incoming.add(extractCanonicalEventKey(item));
        setSourceStates(prev => ({
          ...prev,
          [id]: { ...prev[id], lastFetchedAt: res.fetchedAt, lastError: res.warning, note: res.note, candidates },
        }));
      } catch (reason) {
        if (session.current !== current) return;
        const lastError = reason instanceof Error ? reason.message : '信源读取失败';
        setSourceStates(prev => {
          const state = prev[id];
          if (id !== 'trend_snapshot') return { ...prev, [id]: { ...state, lastError } };
          const candidates = state.candidates.filter(item => Date.now() - Date.parse(item.fetchedAt) <= 6 * 3_600_000);
          return { ...prev, [id]: { ...state, lastError, candidates, note: candidates.length ? '上次快照' : undefined } };
        });
      }
    }));
    if (session.current !== current) return undefined;
    const added = [...incoming].filter(key => !known.current.has(key));
    setNewKeys(new Set(added));
    if (added.length) {
      known.current = new Set([...known.current, ...added].slice(-MAX_EVENTS));
      save(KNOWN, [...known.current]);
    }
    if (signalUpdated) {
      const trimmedSignals = Object.fromEntries(Array.from(history.current.entries()).slice(-MAX_SIGNALS));
      save(SIGNALS, trimmedSignals);
    }
    running.current = false;
    setUpdatingSource(null);
    return { addedCount: added.length, totalCount: incoming.size };
  }

  useEffect(() => {
    if (!automatic || !loaded || !ready) return;
    if (!lastAttempt.current || (onDiscovery && Date.now() - lastAttempt.current >= AUTO_INTERVAL)) void refresh();
  }, [automatic, loaded, onDiscovery, ready]);

  const failures = Object.values(sourceStates).filter(source => !source.paused && source.lastError);
  const feedError = storageError || refreshError || (failures.length
    ? `${failures[0].label} · ${failures[0].lastError}${failures.length > 1 ? ` 另有 ${failures.length - 1} 个信源异常。可在信源管理中查看。` : ''}`
    : '');

  return {
    loaded,
    settings,
    persistSettings,
    sourceStates,
    updatingSource,
    refresh,
    feedError,
    readKeys,
    interestActions,
    recordInterest,
    clearInterests: () => storeActions([]),
    markRead,
    newKeys,
    seenCounts,
    recordImpressions,
  };
}
