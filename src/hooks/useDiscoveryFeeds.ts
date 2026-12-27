import { useEffect, useRef, useState } from 'react';
import { getMetaValues, setMeta } from '../lib/db';
import type { DiscoverCandidate } from '../lib/discover';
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
  { id: 'aihot', label: 'AIHOT 热点与精选', description: '公开多源讨论事件与 24h 教程/产品动态' },
  { id: 'github_projects', label: 'GitHub 开源项目', description: '近 30 天高星新建 AI 开源仓库' },
  { id: 'official_releases', label: '工具官方版本', description: 'Claude Code 与 Codex 最新正式版 Release（排除预发布）' },
  {
    id: 'official_rss',
    label: '官方与自定义 RSS',
    description: `已内置 ${DEFAULT_OFFICIAL_RSS_FEEDS.length} 个精选订阅源（区分官方发布与个人专栏），支持追加自定义 RSS/Atom`,
  },
];

const AUTO_INTERVAL = 5 * 60_000;
const MAX_EVENTS = 2000;
const KNOWN = 'discoverKnownEvents';
const READ = 'discoverReadEvents';

function eventKeys(raw?: string): Set<string> {
  try {
    const keys = JSON.parse(raw || '[]');
    return new Set(Array.isArray(keys) ? keys.filter(key => typeof key === 'string').slice(-MAX_EVENTS) : []);
  } catch {
    return new Set();
  }
}

function emptySources() {
  return Object.fromEntries<SourceRuntimeState>(SOURCE_DEFS.map(def => [def.id, { ...def, paused: false, candidates: [] }])) as Record<SubscriptionSourceId, SourceRuntimeState>;
}

// App 保持该状态，跨页面复用本次会话的候选。落盘仅保存设置与事件标识。
export function useDiscoveryFeeds(ready: boolean, signedIn: boolean, onDiscovery: boolean, automatic = true) {
  const [settings, setSettings] = useState<SubscriptionSettings>(defaultSubscriptionSettings);
  const [sourceStates, setSourceStates] = useState(emptySources);
  const [updatingSource, setUpdatingSource] = useState<SubscriptionSourceId | 'all' | null>(null);
  const [refreshError, setRefreshError] = useState('');
  const [storageError, setStorageError] = useState('');
  const [readKeys, setReadKeys] = useState(new Set<string>());
  const [newKeys, setNewKeys] = useState(new Set<string>());
  const known = useRef(new Set<string>());
  const reads = useRef(readKeys);
  const history = useRef(new Map<string, SignalSampleRecord>());
  const running = useRef(false);
  const lastAttempt = useRef(0);
  const session = useRef(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!ready) return;
    const current = ++session.current;
    void getMetaValues([SUBSCRIPTION_META_KEY, KNOWN, READ]).then(([raw, seen, read]) => {
      if (current !== session.current) return;
      const prefs = parseSubscriptionSettings(raw);
      setSettings(prefs);
      const states = emptySources();
      for (const def of SOURCE_DEFS) states[def.id].paused = prefs.pausedSources.includes(def.id);
      setSourceStates(states);
      known.current = eventKeys(seen);
      reads.current = eventKeys(read);
      setReadKeys(reads.current);
      setNewKeys(new Set());
      history.current.clear();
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
    const next = update(settings);
    setSettings(next);
    setSourceStates(prev => {
      const states = { ...prev };
      for (const { id } of SOURCE_DEFS) states[id] = { ...states[id], paused: next.pausedSources.includes(id) };
      return states;
    });
    save(SUBSCRIPTION_META_KEY, next);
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

  async function refresh(target: SubscriptionSourceId | 'all' = 'all') {
    if (!loaded || running.current) return;
    const active = SOURCE_DEFS.filter(({ id }) => !settings.pausedSources.includes(id) && (target === 'all' || id === target));
    if (!active.length) return setRefreshError('所有订阅源均已暂停，请在信源管理中启用。');
    if (!navigator.onLine) return setRefreshError('当前离线，联网后再更新。');
    const current = session.current;
    if (target === 'all') lastAttempt.current = Date.now();
    running.current = true;
    setUpdatingSource(target);
    setRefreshError('');
    const incoming = new Set<string>();
    await Promise.all(active.map(async ({ id }) => {
      try {
        const res = await fetchSubscriptionSource(id, { signedIn, customRssUrls: settings.customRssUrls });
        if (session.current !== current) return;
        const candidates = applyMultiSampleGrowth(res.candidates, history.current);
        for (const item of candidates) incoming.add(extractCanonicalEventKey(item));
        setSourceStates(prev => ({
          ...prev,
          [id]: { ...prev[id], lastFetchedAt: res.fetchedAt, lastError: res.warning, candidates },
        }));
      } catch (reason) {
        if (session.current !== current) return;
        const lastError = reason instanceof Error ? reason.message : '信源读取失败';
        setSourceStates(prev => ({ ...prev, [id]: { ...prev[id], lastError } }));
      }
    }));
    if (session.current !== current) return;
    const added = [...incoming].filter(key => !known.current.has(key));
    setNewKeys(new Set(added));
    if (added.length) {
      known.current = new Set([...known.current, ...added].slice(-MAX_EVENTS));
      save(KNOWN, [...known.current]);
    }
    running.current = false;
    setUpdatingSource(null);
  }

  useEffect(() => {
    if (!automatic || !loaded || !ready) return;
    if (!lastAttempt.current || (onDiscovery && Date.now() - lastAttempt.current >= AUTO_INTERVAL)) void refresh();
  }, [automatic, loaded, onDiscovery, ready]);

  const failures = Object.values(sourceStates).filter(source => !source.paused && source.lastError);
  const feedError = storageError || refreshError || (failures.length
    ? `${failures[0].label} · ${failures[0].lastError}${failures.length > 1 ? ` 另有 ${failures.length - 1} 个信源异常。可在信源管理中查看。` : ''}`
    : '');

  return { loaded, settings, persistSettings, sourceStates, updatingSource, refresh, feedError, readKeys, markRead, newKeys };
}
