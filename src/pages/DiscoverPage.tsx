import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  CheckSquare,
  ChevronDown,
  ExternalLink,
  FilePenLine,
  Flame,
  Layers,
  Lightbulb,
  Link2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Rss,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { DiscoverArt } from '../components/DiscoverArt';
import { Modal } from '../components/Modal';
import { XLogo } from '../components/XLogo';
import { cachedAihot } from '../lib/aihot';
import { getMeta, setMeta } from '../lib/db';
import {
  buildHotRankList,
  countByRoute,
  DISCOVER_CHANNELS,
  DISCOVER_ROUTES,
  DISCOVER_TOPICS,
  SEED_DISCOVER_CANDIDATES,
  selectDiscoverCandidates,
  type DiscoverCandidate,
  type DiscoverChannel,
  type DiscoverRouteFilter,
  type DiscoverTopicTag,
} from '../lib/discover';
import { benefitStatusLabel, isBenefitExpired } from '../lib/materials';
import type { Entries } from '../lib/routine';
import {
  aggregateDiscoverEvents,
  applyMultiSampleGrowth,
  DEFAULT_OFFICIAL_RSS_FEEDS,
  defaultSubscriptionSettings,
  fetchSubscriptionSource,
  IGNORE_FEEDBACK_REASONS,
  parseSubscriptionSettings,
  rankForYouCandidates,
  safePublicHttpUrl,
  SUBSCRIPTION_META_KEY,
  type IgnoreFeedbackReason,
  type SignalSampleRecord,
  type SourceRuntimeState,
  type SubscriptionSettings,
  type SubscriptionSourceId,
} from '../lib/subscription';
import type { Draft, Material, Publication } from '../types';

interface DiscoverPageProps {
  signedIn?: boolean;
  materials: Material[];
  drafts?: Draft[];
  publications?: Publication[];
  entries?: Entries;
  mutedIds: string[];
  onToggleMute: (candidateId: string) => Promise<boolean>;
  onCollectCandidate: (candidate: DiscoverCandidate) => Promise<Material>;
  onOpenXResearch: (candidate: DiscoverCandidate, saved?: Material) => void;
  onDraftCandidate: (candidate: DiscoverCandidate, saved?: Material) => Promise<void>;
  onOpenMerge: (candidates: DiscoverCandidate[]) => void;
  onImportLink: () => void;
  onNewDraft: () => void;
  onOpenMaterial: (material: Material) => void;
  onNavigateIdeas: () => void;
  onToast: (message: string) => void;
}

const SOURCE_DEFS: { id: SubscriptionSourceId; label: string; description: string }[] = [
  { id: 'aihot', label: 'AIHOT 热点与精选', description: '公开多源讨论事件与 24h 教程/产品动态' },
  { id: 'github_projects', label: 'GitHub 开源项目', description: '近 30 天高星新建 AI 开源仓库' },
  { id: 'official_releases', label: '工具官方版本', description: 'Claude Code 与 Codex 最新正式版 Release（排除预发布）' },
  {
    id: 'official_rss',
    label: '官方与自定义 RSS',
    description: `已内置 ${DEFAULT_OFFICIAL_RSS_FEEDS.length} 个精选源，按模型与 Agent、AI 视频、独立开发、内容增长四条路线分组`,
  },
];

export function DiscoverPage({
  signedIn = false,
  materials,
  drafts = [],
  publications = [],
  entries = {},
  mutedIds,
  onToggleMute,
  onCollectCandidate,
  onOpenXResearch,
  onDraftCandidate,
  onOpenMerge,
  onImportLink,
  onNewDraft,
  onOpenMaterial,
  onNavigateIdeas,
  onToast,
}: DiscoverPageProps) {
  const [channel, setChannel] = useState<DiscoverChannel>('为你推荐');
  const [route, setRoute] = useState<DiscoverRouteFilter>('all');
  const [topicTag, setTopicTag] = useState<DiscoverTopicTag>('全部');
  const [sourceFilter, setSourceFilter] = useState('');
  const [dayFilter, setDayFilter] = useState('');
  const [keyword, setKeyword] = useState('');
  const [showIgnored, setShowIgnored] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [detailCandidate, setDetailCandidate] = useState<DiscoverCandidate | null>(null);
  const [rankModalOpen, setRankModalOpen] = useState(false);
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [subModalOpen, setSubModalOpen] = useState(false);
  const [settings, setSettings] = useState<SubscriptionSettings>(defaultSubscriptionSettings);
  const [newRssUrl, setNewRssUrl] = useState('');
  const [newBlockedAuthor, setNewBlockedAuthor] = useState('');
  const [subInputError, setSubInputError] = useState('');

  const sampleHistoryRef = useRef(new Map<string, SignalSampleRecord>());
  const initialAihot = cachedAihot();
  const [useSeedView, setUseSeedView] = useState(!initialAihot);
  const [sourceStates, setSourceStates] = useState<Record<SubscriptionSourceId, SourceRuntimeState>>(() => ({
    aihot: {
      ...SOURCE_DEFS[0],
      paused: false,
      lastFetchedAt: initialAihot ? new Date(initialAihot.fetchedAt).toISOString() : undefined,
      candidates: initialAihot?.candidates || [],
    },
    github_projects: { ...SOURCE_DEFS[1], paused: false, candidates: [] },
    official_releases: { ...SOURCE_DEFS[2], paused: false, candidates: [] },
    official_rss: { ...SOURCE_DEFS[3], paused: false, candidates: [] },
  }));
  const [updatingSource, setUpdatingSource] = useState<SubscriptionSourceId | 'all' | null>(null);
  const [feedError, setFeedError] = useState('');

  useEffect(() => {
    void getMeta(SUBSCRIPTION_META_KEY).then((raw) => {
      if (!raw) return;
      const loaded = parseSubscriptionSettings(raw);
      setSettings(loaded);
      setSourceStates((prev) => {
        const next = { ...prev };
        for (const def of SOURCE_DEFS) {
          next[def.id] = { ...next[def.id], paused: loaded.pausedSources.includes(def.id) };
        }
        return next;
      });
    });
  }, []);

  const persistSettings = (updater: (current: SubscriptionSettings) => SubscriptionSettings) => {
    setSettings((current) => {
      const next = updater(current);
      void setMeta(SUBSCRIPTION_META_KEY, JSON.stringify(next));
      return next;
    });
  };

  const resetFiltersOnSwitch = () => {
    setShowIgnored(false);
    setSelectedIds([]);
    setDetailCandidate(null);
    setFeedError('');
    setChannel('为你推荐');
    setRoute('all');
    setTopicTag('全部');
    setDayFilter('');
    setKeyword('');
    setSourceFilter('');
  };

  const refreshSingleSource = async (sourceId: SubscriptionSourceId, quietBanner = false) => {
    setUpdatingSource(sourceId);
    if (!quietBanner) setFeedError('');
    try {
      const res = await fetchSubscriptionSource(sourceId, {
        signedIn,
        customRssUrls: settings.customRssUrls,
      });
      const withGrowth = applyMultiSampleGrowth(res.candidates, sampleHistoryRef.current);
      setSourceStates((prev) => ({
        ...prev,
        [sourceId]: {
          ...prev[sourceId],
          lastFetchedAt: res.fetchedAt,
          lastError: undefined,
          candidates: withGrowth,
        },
      }));
      setUseSeedView(false);
      return true;
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : '信源读取失败，请稍后重试。';
      setSourceStates((prev) => ({
        ...prev,
        [sourceId]: {
          ...prev[sourceId],
          lastError: msg,
        },
      }));
      if (!quietBanner) setFeedError(msg);
      return false;
    } finally {
      setUpdatingSource(null);
    }
  };

  const updateFeed = async () => {
    if (settings.pausedSources.includes('aihot')) {
      setFeedError('AIHOT 信源当前处于暂停状态，可在「信源管理」中恢复。');
      return;
    }
    const ok = await refreshSingleSource('aihot', false);
    if (ok) resetFiltersOnSwitch();
  };

  const refreshAllActiveSources = async () => {
    const activeIds = SOURCE_DEFS
      .map((def) => def.id)
      .filter((id) => !settings.pausedSources.includes(id));
    if (!activeIds.length) {
      setSubInputError('所有订阅源均已暂停，请先启用至少一个来源。');
      return;
    }
    if (!navigator.onLine) {
      setFeedError('当前离线，联网后再更新。');
      return;
    }
    setUpdatingSource('all');
    setFeedError('');
    setSubInputError('');
    let anySucceeded = false;
    const errors: string[] = [];

    for (const id of activeIds) {
      try {
        const res = await fetchSubscriptionSource(id, {
          signedIn,
          customRssUrls: settings.customRssUrls,
        });
        const withGrowth = applyMultiSampleGrowth(res.candidates, sampleHistoryRef.current);
        setSourceStates((prev) => ({
          ...prev,
          [id]: {
            ...prev[id],
            lastFetchedAt: res.fetchedAt,
            lastError: undefined,
            candidates: withGrowth,
          },
        }));
        anySucceeded = true;
      } catch (reason) {
        const msg = reason instanceof Error ? reason.message : '读取失败';
        errors.push(`${SOURCE_DEFS.find((d) => d.id === id)?.label || id}：${msg}`);
        setSourceStates((prev) => ({
          ...prev,
          [id]: {
            ...prev[id],
            lastError: msg,
          },
        }));
      }
    }
    setUpdatingSource(null);
    if (anySucceeded) {
      setUseSeedView(false);
    }
    if (errors.length > 0) {
      setFeedError(errors[0]);
    }
  };

  const livePool = useMemo(() => {
    const list: DiscoverCandidate[] = [];
    for (const def of SOURCE_DEFS) {
      const st = sourceStates[def.id];
      if (!st.paused && st.candidates.length) {
        list.push(...st.candidates);
      }
    }
    return aggregateDiscoverEvents(list);
  }, [sourceStates]);

  const hasLiveSnapshot = !useSeedView && livePool.length > 0;
  const rawCandidates = hasLiveSnapshot ? livePool : SEED_DISCOVER_CANDIDATES;

  const latestFetchTime = useMemo(() => {
    const timestamps = Object.values(sourceStates)
      .filter((st) => !st.paused && st.lastFetchedAt)
      .map((st) => Date.parse(st.lastFetchedAt!))
      .filter(Number.isFinite);
    return timestamps.length ? Math.max(...timestamps) : undefined;
  }, [sourceStates]);

  const activeLiveSourceLabel = useMemo(() => {
    if (!hasLiveSnapshot) return '本地示例';
    const names = SOURCE_DEFS
      .filter((def) => !sourceStates[def.id].paused && sourceStates[def.id].candidates.length > 0)
      .map((def) => (def.id === 'aihot' ? 'AIHOT' : def.id === 'github_projects' ? 'GitHub' : def.id === 'official_releases' ? '官方版本' : 'RSS'));
    return names.join(' + ') || '实时信源';
  }, [hasLiveSnapshot, sourceStates]);

  const mutedSet = useMemo(() => new Set(mutedIds), [mutedIds]);
  const blockedSet = useMemo(
    () => new Set(settings.blockedAuthors.map((item) => item.trim().toLowerCase()).filter(Boolean)),
    [settings.blockedAuthors],
  );

  const unblockedCandidates = useMemo(
    () =>
      rawCandidates.filter(
        (item) =>
          !blockedSet.has(item.author.trim().toLowerCase())
          && !blockedSet.has(item.source.trim().toLowerCase()),
      ),
    [blockedSet, rawCandidates],
  );

  const hotRanks = useMemo(
    () =>
      buildHotRankList(
        unblockedCandidates.filter((item) => {
          if (mutedSet.has(item.id)) return false;
          const saved = materials.find(
            (m) => !m.deletedAt && (m.discoverId === item.id || m.normalizedUrl === item.normalizedUrl),
          );
          return !isBenefitExpired(saved || item);
        }),
      ),
    [materials, mutedSet, unblockedCandidates],
  );

  const mutedCount = unblockedCandidates.filter((item) => mutedSet.has(item.id)).length;

  const findSavedMaterial = (candidate: DiscoverCandidate) =>
    materials.find(
      (item) =>
        !item.deletedAt
        && (item.discoverId === candidate.id || (candidate.normalizedUrl && item.normalizedUrl === candidate.normalizedUrl)),
    );

  const forYouResult = useMemo(
    () =>
      rankForYouCandidates(unblockedCandidates, {
        materials,
        drafts,
        publications,
        entries,
        settings,
        mutedIds: mutedSet,
      }),
    [drafts, entries, materials, mutedSet, publications, settings, unblockedCandidates],
  );

  const routeCounts = useMemo(
    () => countByRoute(unblockedCandidates.filter((item) => !mutedSet.has(item.id) && !isBenefitExpired(item))),
    [mutedSet, unblockedCandidates],
  );

  const visibleCandidates = useMemo(() => {
    if (!showIgnored && channel === '为你推荐' && route === 'all') {
      const kw = keyword.trim().toLowerCase();
      return forYouResult.items.filter((item) => {
        if (topicTag !== '全部' && item.topicTag !== topicTag) return false;
        if (sourceFilter && item.source !== sourceFilter) return false;
        if (dayFilter && item.dayGroup !== dayFilter) return false;
        if (kw) {
          const hay = [item.title, item.shortTitle, item.summary, item.excerpt, item.angle, item.query, item.author, item.topicTag]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      });
    }
    return selectDiscoverCandidates(unblockedCandidates, {
      channel,
      route,
      topicTag,
      source: sourceFilter,
      dayGroup: dayFilter,
      keyword,
      showIgnored,
      mutedIds: mutedSet,
      savedMaterials: materials,
    });
  }, [channel, dayFilter, forYouResult.items, keyword, materials, mutedSet, route, showIgnored, sourceFilter, topicTag, unblockedCandidates]);

  const recentSavedLinks = useMemo(
    () => materials.filter((item) => !item.deletedAt && item.url && !isBenefitExpired(item)).slice(0, 3),
    [materials],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  const selectedCandidates = selectedIds
    .map((id) => unblockedCandidates.find((item) => item.id === id))
    .filter((item): item is DiscoverCandidate => Boolean(item));

  const renderRankList = (closeOnSelect = false) => (
    <>
      <div className="discover-rank-list">
        {!hotRanks.length && <p className="muted small">暂无可见榜单条目</p>}
        {hotRanks.map((entry) => (
          <button
            key={entry.candidateId}
            type="button"
            onClick={() => {
              const found = unblockedCandidates.find((item) => item.id === entry.candidateId);
              if (closeOnSelect) setRankModalOpen(false);
              if (found) setDetailCandidate(found);
            }}
          >
            <em className={entry.rank <= 3 ? `rank-top-${entry.rank}` : ''}>{entry.rank}</em>
            <span>{entry.title}</span>
            <small>{entry.heat}</small>
          </button>
        ))}
      </div>
      <div className="discover-rank-foot between">
        <span>{hasLiveSnapshot ? '讨论信号数' : '示例热度'} · 非 X 曝光</span>
        <a href="https://aihot.news/hot" target="_blank" rel="noopener noreferrer" className="origin-link">
          AIHOT <ExternalLink size={12} />
        </a>
      </div>
    </>
  );

  const hasExtraFilters = Boolean(sourceFilter || dayFilter || keyword);
  const updating = updatingSource !== null;

  return (
    <>
      <header className="page-header discover-header between">
        <div className="row discover-title-row">
          <h1>发现</h1>
          <span className="date-label">{activeLiveSourceLabel}</span>
        </div>
        <div className="row header-actions">
          <button
            type="button"
            className="button discover-mobile-rank-btn"
            onClick={() => setRankModalOpen(true)}
          >
            <Flame size={15} className="flame-icon" />热榜
          </button>
          <button type="button" className="button" onClick={onImportLink}>
            <Link2 size={15} />导入链接
          </button>
          <button type="button" className="button button-primary desktop-action" onClick={onNewDraft}>
            <Plus size={16} />新建创作
          </button>
        </div>
      </header>

      <div className="between wrap-row" style={{ marginBottom: 14, gap: 8 }}>
        <div className="row wrap-row tiny muted" aria-live="polite">
          {hasLiveSnapshot && latestFetchTime
            ? '上次读取 ' + new Date(latestFetchTime).toLocaleString('zh-CN', {
              month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
            })
            : '仅供个人研究'}
          <a className="origin-link" href="https://aihot.news/terms" target="_blank" rel="noopener noreferrer">
            {hasLiveSnapshot ? '使用规则' : 'AIHOT 使用规则'}
          </a>
        </div>
        <div className="row wrap-row">
          {hasLiveSnapshot && (
            <button
              type="button"
              className="text-button"
              disabled={updating}
              onClick={() => {
                setUseSeedView(true);
                resetFiltersOnSwitch();
              }}
            >
              查看示例
            </button>
          )}
          <button
            type="button"
            className="button button-small"
            disabled={updating}
            onClick={() => setSubModalOpen(true)}
          >
            <Rss size={14} />信源管理
          </button>
          <button type="button" className="button button-small" disabled={updating} onClick={() => void updateFeed()}>
            <RefreshCw size={14} className={updating ? 'spin' : ''} />
            {updating ? '读取中…' : '更新热点'}
          </button>
        </div>
      </div>

      {feedError && (
        <p className="benefit-warning-text" role="alert">
          {feedError} 当前显示{hasLiveSnapshot ? '已成功拉取的信源结果' : '本地示例'}，仍可导入链接或
          <a className="origin-link" href="https://aihot.news/hot" target="_blank" rel="noopener noreferrer">查看原站</a>。
        </p>
      )}

      <div className="discover-strip discover-routes" role="tablist" aria-label="内容路线">
        <button
          type="button"
          role="tab"
          aria-selected={route === 'all'}
          className={route === 'all' ? 'is-active' : ''}
          onClick={() => {
            setRoute('all');
            setSelectedIds([]);
          }}
        >
          全部路线
        </button>
        {DISCOVER_ROUTES.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            title={item.hint}
            aria-selected={route === item.id}
            className={route === item.id ? 'is-active' : ''}
            onClick={() => {
              setRoute(item.id);
              setSelectedIds([]);
            }}
          >
            {item.label}
            <em>{routeCounts[item.id]}</em>
          </button>
        ))}
      </div>

      <div className="discover-channel-bar row">
        <div className="discover-strip discover-channels" role="tablist" aria-label="发现频道">
          {DISCOVER_CHANNELS.map((ch) => (
            <button
              key={ch}
              type="button"
              role="tab"
              aria-selected={!showIgnored && channel === ch}
              className={!showIgnored && channel === ch ? 'is-active' : ''}
              onClick={() => {
                setChannel(ch);
                setShowIgnored(false);
              }}
            >
              {ch}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="icon-button discover-channel-more"
          aria-label="全部频道"
          onClick={() => setChannelModalOpen(true)}
        >
          <ChevronDown size={18} />
        </button>
      </div>

      <div className="work-grid discover-columns">
        <section className="discover-stream">
          <div className="between discover-topic-bar">
            <div className="discover-strip discover-topics" role="group" aria-label="主题筛选">
              {DISCOVER_TOPICS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={topicTag === tag}
                  className={topicTag === tag ? 'is-active' : ''}
                  onClick={() => setTopicTag(tag)}
                >
                  {tag}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`button button-small ${hasExtraFilters ? 'is-accent' : ''}`}
              onClick={() => setFilterModalOpen(true)}
            >
              <SlidersHorizontal size={14} />筛选{hasExtraFilters ? ' •' : ''}
            </button>
          </div>

          <div className="between discover-count-bar wrap-row">
            <div className="row wrap-row">
              <span>
                {showIgnored ? '已忽略候选' : route !== 'all' ? `${DISCOVER_ROUTES.find((item) => item.id === route)?.label} · ${channel === '为你推荐' ? '全部更新' : channel}` : channel === '为你推荐' ? '今日精选' : channel} · {visibleCandidates.length} 条
              </span>
              {!showIgnored && channel === '为你推荐' && forYouResult.sampleCount >= 3 && (
                <button
                  type="button"
                  className="text-button tiny"
                  style={{ minHeight: 24 }}
                  onClick={() =>
                    persistSettings((curr) => ({ ...curr, personalizedOrder: !curr.personalizedOrder }))
                  }
                >
                  <Sparkles size={12} />
                  {forYouResult.isPersonalized ? '偏好排序中（点此恢复默认）' : '默认配比（点此按个人偏好排序）'}
                </button>
              )}
            </div>
            <button
              type="button"
              className="discover-ignore-toggle"
              onClick={() => {
                setShowIgnored((curr) => !curr);
                setSelectedIds([]);
              }}
            >
              {showIgnored ? '返回推荐' : `已忽略${mutedCount ? ` (${mutedCount})` : ''}`}
            </button>
          </div>

          {selectedIds.length > 0 && (
            <div className="between discover-select-bar">
              <strong>已选 {selectedIds.length} 条线索</strong>
              <div className="row">
                <button type="button" className="button button-small button-ghost" onClick={() => setSelectedIds([])}>
                  取消
                </button>
                <button
                  type="button"
                  className="button button-small button-primary"
                  disabled={selectedCandidates.length < 2}
                  onClick={() => onOpenMerge(selectedCandidates)}
                >
                  <Layers size={15} />合并研究
                </button>
              </div>
            </div>
          )}

          {visibleCandidates.length > 0 ? (
            visibleCandidates.map((candidate) => {
              const saved = findSavedMaterial(candidate);
              const picked = selectedIds.includes(candidate.id);
              const isBenefit = candidate.category === 'benefit' || Boolean(candidate.benefit);
              const benefitBadge = saved
                ? benefitStatusLabel(saved)
                : isBenefit
                  ? '福利待核实'
                  : '';
              const hasResearch = Boolean(
                saved?.xResearch
                && (saved.xResearch.postUrls.length || saved.xResearch.unansweredQuestions || saved.xResearch.personalNote),
              );
              const feedbackReason = settings.ignoreFeedback[candidate.id]?.reason;

              return (
                <article key={candidate.id} className={`panel discover-card ${picked ? 'is-chosen' : ''}`}>
                  <div className="between discover-card-meta">
                    <div className="row wrap-row">
                      <span className={`tag ${isBenefit ? 'tag-warn' : 'tag-blue'}`}>
                        {benefitBadge || candidate.topicTag}
                      </span>
                      {(candidate.aggregatedCount ?? 1) > 1 && (
                        <button
                          type="button"
                          className="tag tag-green"
                          onClick={() => setDetailCandidate(candidate)}
                          title="查看同一事件的全部报道与一手来源"
                        >
                          同事件 {candidate.aggregatedCount} 源
                        </button>
                      )}
                      {candidate.growthLabel && (
                        <span className="tag tag-blue">{candidate.growthLabel}</span>
                      )}
                      <b className="discover-author">{candidate.author}</b>
                      <span>· {candidate.publishedLabel}</span>
                    </div>
                    <div className="row discover-meta-icons">
                      <button
                        type="button"
                        className={`icon-button compact-icon ${picked ? 'is-picked' : ''}`}
                        aria-label={picked ? `取消选择 ${candidate.title}` : `选择 ${candidate.title}`}
                        onClick={() => toggleSelect(candidate.id)}
                      >
                        {picked ? <CheckSquare size={17} /> : <Square size={17} />}
                      </button>
                      <button
                        type="button"
                        className="icon-button compact-icon"
                        aria-label={showIgnored ? `恢复 ${candidate.title}` : `忽略 ${candidate.title}`}
                        title={showIgnored ? '恢复到推荐' : '忽略这条候选'}
                        onClick={() => {
                          void onToggleMute(candidate.id).then((muted) => {
                            setSelectedIds((curr) => curr.filter((id) => id !== candidate.id));
                            if (!muted) {
                              persistSettings((curr) => {
                                const nextFb = { ...curr.ignoreFeedback };
                                delete nextFb[candidate.id];
                                return { ...curr, ignoreFeedback: nextFb };
                              });
                            }
                            onToast(muted ? '已移入忽略列表，可在「已忽略」中补充原因或恢复' : '已恢复到候选列表');
                          });
                        }}
                      >
                        {showIgnored ? <RotateCcw size={16} /> : <X size={17} />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="discover-card-summary"
                    onClick={() => setDetailCandidate(candidate)}
                  >
                    <div>
                      <strong>{candidate.title}</strong>
                      <p>{candidate.excerpt || candidate.summary}</p>
                    </div>
                    {!candidate.excerpt && <DiscoverArt id={candidate.id} kind={candidate.artKind} />}
                  </button>

                  {candidate.recommendReason && !showIgnored && channel === '为你推荐' && (
                    <p className="discover-reason tiny muted">
                      推荐理由：{candidate.recommendReason}
                    </p>
                  )}

                  <div className="discover-angle">
                    <Lightbulb size={16} />
                    <p>
                      <b>创作角度</b>
                      {candidate.angle}
                    </p>
                  </div>

                  {showIgnored && (
                    <div className="row wrap-row" style={{ marginTop: 10 }}>
                      <span className="muted tiny">忽略反馈：</span>
                      {IGNORE_FEEDBACK_REASONS.map((reason: IgnoreFeedbackReason) => (
                        <button
                          key={reason}
                          type="button"
                          className={`chip-button ${feedbackReason === reason ? 'is-active' : ''}`}
                          onClick={() => {
                            persistSettings((curr) => ({
                              ...curr,
                              ignoreFeedback: {
                                ...curr.ignoreFeedback,
                                [candidate.id]: {
                                  reason,
                                  topicTag: candidate.topicTag,
                                  createdAt: new Date().toISOString(),
                                },
                              },
                            }));
                            onToast(`已记录反馈：${reason}`);
                          }}
                        >
                          {reason}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="between discover-controls">
                    <div className="row">
                      <button
                        type="button"
                        className={`button button-small button-ghost ${saved ? 'is-kept' : ''}`}
                        onClick={() => {
                          if (saved) {
                            onOpenMaterial(saved);
                            return;
                          }
                          void onCollectCandidate(candidate);
                        }}
                      >
                        {saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
                        {saved ? '已收藏' : '收藏'}
                      </button>
                      <a
                        href={candidate.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="row discover-ext-link"
                      >
                        原文 <ExternalLink size={13} />
                      </a>
                    </div>
                    <div className="row">
                      <button
                        type="button"
                        className="button button-small"
                        onClick={() => onOpenXResearch(candidate, saved)}
                      >
                        <XLogo />
                        {hasResearch ? '研究笔记' : '去 X 研究'}
                      </button>
                      <button
                        type="button"
                        className="button button-small button-soft-blue"
                        onClick={() => void onDraftCandidate(candidate, saved)}
                      >
                        <FilePenLine size={14} />起草
                      </button>
                    </div>
                  </div>
                </article>
              );
            })
          ) : (
            <div className="panel empty-state">
              <Lightbulb size={26} />
              <h3>暂无匹配的候选选题</h3>
              <p>已忽略、已过期和重复事件不会自动拿旧内容凑数。可以切换频道、重置筛选或手动导入一条链接。</p>
              <div className="row">
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    setChannel('为你推荐');
                    setRoute('all');
                    setTopicTag('全部');
                    setSourceFilter('');
                    setDayFilter('');
                    setKeyword('');
                    setShowIgnored(false);
                  }}
                >
                  查看全部推荐
                </button>
                <button type="button" className="button button-primary" onClick={onImportLink}>
                  <Link2 size={15} />导入链接
                </button>
              </div>
            </div>
          )}
        </section>

        <aside className="discover-aside">
          <div className="panel discover-rank-panel">
            <div className="between">
              <h2 className="row">
                <Flame size={20} className="flame-icon" />AI 热点榜
              </h2>
              <span className="muted tiny">{hasLiveSnapshot ? 'AIHOT 排名' : '示例榜单'}</span>
            </div>
            {renderRankList(false)}
          </div>

          <div className="panel discover-saved-panel">
            <h2 className="row">
              <Bookmark size={17} />最近收藏
            </h2>
            {recentSavedLinks.length > 0 ? (
              <div className="discover-saved-list">
                {recentSavedLinks.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="discover-saved-row"
                    onClick={() => onOpenMaterial(item)}
                  >
                    <Link2 size={14} />
                    <span>{item.title}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="muted tiny discover-saved-empty">在左侧点「收藏」或「导入链接」，线索会留在这里供晚间核实。</p>
            )}
            <button type="button" className="text-button discover-go-ideas" onClick={onNavigateIdeas}>
              查看灵感库 <ArrowRight size={14} />
            </button>
          </div>
        </aside>
      </div>

      {detailCandidate && (() => {
        const saved = findSavedMaterial(detailCandidate);
        const isBenefit = detailCandidate.category === 'benefit' || Boolean(detailCandidate.benefit);
        return (
          <Modal title="选题线索详情" onClose={() => setDetailCandidate(null)} wide>
            <div className="discover-detail-modal">
              <div className="row wrap-row">
                <span className={`tag ${isBenefit ? 'tag-warn' : 'tag-blue'}`}>{detailCandidate.topicTag}</span>
                <span className="muted small">
                  {detailCandidate.source} · {detailCandidate.author} · {detailCandidate.publishedLabel}
                  {detailCandidate.fetchedAt && ` · 抓取于 ${new Date(detailCandidate.fetchedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`}
                </span>
              </div>
              <h2>{detailCandidate.title}</h2>
              <p className="discover-detail-body">{detailCandidate.excerpt || detailCandidate.summary}</p>

              {detailCandidate.recommendReason && (
                <p className="muted small">推荐理由：{detailCandidate.recommendReason}</p>
              )}

              <div className="discover-angle">
                <Lightbulb size={16} />
                <p>
                  <b>建议创作角度</b>
                  {detailCandidate.angle}
                </p>
              </div>

              {detailCandidate.relatedSources && detailCandidate.relatedSources.length > 0 && (
                <div className="merge-sources-box">
                  <span className="eyebrow">
                    {(detailCandidate.aggregatedCount ?? 1) > 1
                      ? `同事件全部报道与一手来源（共 ${detailCandidate.aggregatedCount} 个信源）`
                      : detailCandidate.excerpt
                        ? '收录信息与事件进展'
                        : '同事件一手出处对照'}
                  </span>
                  <a
                    href={detailCandidate.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="origin-link small"
                  >
                    主来源 · {detailCandidate.source}（{detailCandidate.author}）：{detailCandidate.title} <ExternalLink size={12} />
                  </a>
                  {detailCandidate.relatedSources.map((src) => (
                    <a
                      key={src.url}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="origin-link small"
                    >
                      {src.source} · {src.author}：{src.title} <ExternalLink size={12} />
                    </a>
                  ))}
                </div>
              )}

              {saved?.xResearch && (
                <div className="merge-sources-box">
                  <span className="eyebrow">本机 X 研究记录</span>
                  {saved.xResearch.unansweredQuestions && <p>未答问题：{saved.xResearch.unansweredQuestions}</p>}
                  {saved.xResearch.personalNote && <p>我的补充：{saved.xResearch.personalNote}</p>}
                </div>
              )}

              {isBenefit && (
                <p className="benefit-warning-text">
                  福利资源起草前请核对官方链接、适用地区、续费条件与截止时间，避免转述过期权益。
                </p>
              )}

              <div className="modal-actions between">
                <div className="row">
                  <a
                    href={detailCandidate.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="button button-ghost"
                  >
                    查看原文 <ExternalLink size={14} />
                  </a>
                  <button
                    type="button"
                    className="button button-ghost"
                    onClick={() => {
                      const authorName = detailCandidate.author.trim();
                      if (!authorName) return;
                      persistSettings((curr) => ({
                        ...curr,
                        blockedAuthors: curr.blockedAuthors.includes(authorName)
                          ? curr.blockedAuthors
                          : [...curr.blockedAuthors, authorName],
                      }));
                      setDetailCandidate(null);
                      onToast(`已屏蔽「${authorName}」，可在信源管理中恢复`);
                    }}
                  >
                    屏蔽此来源
                  </button>
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      if (saved) {
                        setDetailCandidate(null);
                        onOpenMaterial(saved);
                        return;
                      }
                      void onCollectCandidate(detailCandidate).then(() => setDetailCandidate(null));
                    }}
                  >
                    {saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
                    {saved ? '编辑已收藏素材' : '收藏到灵感'}
                  </button>
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      const current = detailCandidate;
                      setDetailCandidate(null);
                      onOpenXResearch(current, saved);
                    }}
                  >
                    <XLogo />去 X 研究
                  </button>
                  <button
                    type="button"
                    className="button button-primary"
                    onClick={() => {
                      const current = detailCandidate;
                      setDetailCandidate(null);
                      void onDraftCandidate(current, saved);
                    }}
                  >
                    <FilePenLine size={15} />起草
                  </button>
                </div>
              </div>
            </div>
          </Modal>
        );
      })()}

      {subModalOpen && (
        <Modal title="订阅信源与推荐偏好" onClose={() => setSubModalOpen(false)} wide>
          <div className="capture-form">
            <div className="between wrap-row">
              <p className="muted small">
                独立管理 AIHOT、GitHub 开源、工具官方版本与 RSS。单源失败不会影响其他信源与人工导入，同事件自动折叠。
              </p>
              <button
                type="button"
                className="button button-primary button-small"
                disabled={updating}
                onClick={() => void refreshAllActiveSources()}
              >
                <RefreshCw size={14} className={updatingSource === 'all' ? 'spin' : ''} />
                {updatingSource === 'all' ? '同步中…' : '同步全部启用源'}
              </button>
            </div>

            <div className="subscription-source-list">
              {SOURCE_DEFS.map((def) => {
                const st = sourceStates[def.id];
                const isPaused = settings.pausedSources.includes(def.id);
                return (
                  <div key={def.id} className="subscription-source-card">
                    <div className="between wrap-row">
                      <div>
                        <div className="row wrap-row">
                          <strong>{def.label}</strong>
                          <span className={`tag ${isPaused ? '' : st.lastError ? 'tag-warn' : st.lastFetchedAt ? 'tag-green' : 'tag-blue'}`}>
                            {isPaused ? '已暂停' : st.lastError ? '更新异常' : st.lastFetchedAt ? `${st.candidates.length} 条可用` : '待拉取'}
                          </span>
                        </div>
                        <small className="muted">{def.description}</small>
                        {st.lastFetchedAt && (
                          <div className="muted tiny">
                            最近抓取：{new Date(st.lastFetchedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          </div>
                        )}
                        {st.lastError && <div className="field-error">{st.lastError}</div>}
                      </div>
                      <div className="row">
                        <button
                          type="button"
                          className="button button-small"
                          disabled={updating || isPaused}
                          aria-label={`刷新 ${def.label}`}
                          onClick={() => void refreshSingleSource(def.id, true)}
                        >
                          <RefreshCw size={13} className={updatingSource === def.id ? 'spin' : ''} />刷新
                        </button>
                        <button
                          type="button"
                          className="button button-small button-ghost"
                          aria-label={isPaused ? `启用 ${def.label}` : `暂停 ${def.label}`}
                          onClick={() => {
                            const nextPaused = isPaused
                              ? settings.pausedSources.filter((id) => id !== def.id)
                              : [...settings.pausedSources, def.id];
                            persistSettings((curr) => ({ ...curr, pausedSources: nextPaused }));
                            setSourceStates((prev) => ({
                              ...prev,
                              [def.id]: { ...prev[def.id], paused: !isPaused },
                            }));
                          }}
                        >
                          {isPaused ? <Play size={13} /> : <Pause size={13} />}
                          {isPaused ? '启用' : '暂停'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="form-grid">
              <label className="field">
                <span>每日推荐候选上限（4 ~ 24 条）</span>
                <input
                  type="number"
                  min={4}
                  max={24}
                  aria-label="每日推荐候选上限"
                  value={settings.dailyLimit}
                  onChange={(event) => {
                    const num = Math.min(24, Math.max(4, Number(event.target.value) || 12));
                    persistSettings((curr) => ({ ...curr, dailyLimit: num }));
                  }}
                />
              </label>
              <div className="field">
                <span>为你推荐排序方式（当前历史样本 {forYouResult.sampleCount} 条）</span>
                <button
                  type="button"
                  className="button"
                  onClick={() =>
                    persistSettings((curr) => ({ ...curr, personalizedOrder: !curr.personalizedOrder }))
                  }
                >
                  <Sparkles size={15} />
                  {settings.personalizedOrder ? '已启用个人偏好排序（点击恢复默认）' : '默认配比排序（点击启用个人偏好）'}
                </button>
              </div>
            </div>

            <div className="field">
              <span>已内置精选 RSS / Atom 源（共 {DEFAULT_OFFICIAL_RSS_FEEDS.length} 个，默认启用）</span>
              {[...DISCOVER_ROUTES.map((item) => ({ id: item.id as string, label: item.label })), { id: 'auto', label: '按标题自动归类' }].map((group) => {
                const feeds = DEFAULT_OFFICIAL_RSS_FEEDS.filter((feed) => (feed.route ?? 'auto') === group.id);
                if (!feeds.length) return null;
                return (
                  <div key={group.id} className="row wrap-row" style={{ marginTop: 4 }}>
                    <small className="muted">{group.label}</small>
                    {feeds.map((feed) => (
                      <span key={feed.id} className="tag" title={feed.url}>
                        {feed.name}
                      </span>
                    ))}
                  </div>
                );
              })}
            </div>

            <label className="field">
              <span>追加自定义官方博客或专栏 RSS / Atom 地址</span>
              <div className="row x-search-row">
                <input
                  type="url"
                  aria-label="自定义 RSS 地址"
                  placeholder="https://example.com/feed.xml"
                  value={newRssUrl}
                  onChange={(event) => {
                    setNewRssUrl(event.target.value);
                    setSubInputError('');
                  }}
                />
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    const valid = safePublicHttpUrl(newRssUrl);
                    if (!valid) {
                      setSubInputError('请输入有效的 http:// 或 https:// 订阅地址。');
                      return;
                    }
                    if (!settings.customRssUrls.includes(valid)) {
                      persistSettings((curr) => ({ ...curr, customRssUrls: [...curr.customRssUrls, valid] }));
                    }
                    setNewRssUrl('');
                  }}
                >
                  添加订阅
                </button>
              </div>
              {settings.customRssUrls.length > 0 && (
                <div className="row wrap-row" style={{ marginTop: 6 }}>
                  {settings.customRssUrls.map((url) => (
                    <span key={url} className="tag">
                      {url}
                      <button
                        type="button"
                        aria-label={`移除订阅 ${url}`}
                        onClick={() =>
                          persistSettings((curr) => ({
                            ...curr,
                            customRssUrls: curr.customRssUrls.filter((item) => item !== url),
                          }))
                        }
                      >
                        <Trash2 size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </label>

            <label className="field">
              <span>屏蔽特定作者或来源名（不进入推荐与热榜）</span>
              <div className="row x-search-row">
                <input
                  aria-label="屏蔽来源或作者"
                  placeholder="输入作者名或来源名，例如：某营销号"
                  value={newBlockedAuthor}
                  onChange={(event) => setNewBlockedAuthor(event.target.value)}
                />
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    const trimmed = newBlockedAuthor.trim();
                    if (!trimmed) return;
                    if (!settings.blockedAuthors.includes(trimmed)) {
                      persistSettings((curr) => ({ ...curr, blockedAuthors: [...curr.blockedAuthors, trimmed] }));
                    }
                    setNewBlockedAuthor('');
                  }}
                >
                  添加屏蔽
                </button>
              </div>
              {settings.blockedAuthors.length > 0 && (
                <div className="row wrap-row" style={{ marginTop: 6 }}>
                  {settings.blockedAuthors.map((author) => (
                    <span key={author} className="tag tag-warn">
                      已屏蔽：{author}
                      <button
                        type="button"
                        aria-label={`取消屏蔽 ${author}`}
                        onClick={() =>
                          persistSettings((curr) => ({
                            ...curr,
                            blockedAuthors: curr.blockedAuthors.filter((item) => item !== author),
                          }))
                        }
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </label>

            {subInputError && <p className="form-error" role="alert">{subInputError}</p>}

            <div className="modal-actions">
              <button type="button" className="button button-primary" onClick={() => setSubModalOpen(false)}>
                完成
              </button>
            </div>
          </div>
        </Modal>
      )}

      {rankModalOpen && (
        <Modal title={hasLiveSnapshot ? 'AI 热点榜 · AIHOT' : 'AI 热点榜 · 示例'} onClose={() => setRankModalOpen(false)}>
          {renderRankList(true)}
        </Modal>
      )}

      {channelModalOpen && (
        <Modal title="选择发现频道" onClose={() => setChannelModalOpen(false)}>
          <div className="channel-chooser-grid">
            {DISCOVER_CHANNELS.map((ch) => (
              <button
                key={ch}
                type="button"
                className={`button ${!showIgnored && channel === ch ? 'button-soft-blue' : ''}`}
                onClick={() => {
                  setChannel(ch);
                  setShowIgnored(false);
                  setChannelModalOpen(false);
                }}
              >
                {ch}
              </button>
            ))}
          </div>
        </Modal>
      )}

      {filterModalOpen && (
        <Modal title="筛选候选选题" onClose={() => setFilterModalOpen(false)}>
          <div className="capture-form">
            <label className="field">
              <span>关键词</span>
              <input
                aria-label="发现页关键词"
                placeholder="搜索标题、作者、创作角度"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </label>
            <div className="form-grid">
              <label className="field">
                <span>信息来源</span>
                <select
                  aria-label="信息来源"
                  value={sourceFilter}
                  onChange={(event) => setSourceFilter(event.target.value)}
                >
                  <option value="">全部来源</option>
                  {['AIHOT', 'GitHub', 'X', '官方', 'RSS'].map((src) => (
                    <option key={src} value={src}>{src}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>发布时间</span>
                <select
                  aria-label="发布时间"
                  value={dayFilter}
                  onChange={(event) => setDayFilter(event.target.value)}
                >
                  <option value="">全部时间</option>
                  {['今天', '昨天', '前天'].map((day) => (
                    <option key={day} value={day}>{day}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              <span>主题分类</span>
              <select
                aria-label="主题分类"
                value={topicTag}
                onChange={(event) => setTopicTag(event.target.value as DiscoverTopicTag)}
              >
                {DISCOVER_TOPICS.map((tag) => (
                  <option key={tag} value={tag}>{tag}</option>
                ))}
              </select>
            </label>
            <div className="modal-actions between">
              <button
                type="button"
                className="button button-ghost"
                onClick={() => {
                  setKeyword('');
                  setSourceFilter('');
                  setDayFilter('');
                  setTopicTag('全部');
                }}
              >
                重置
              </button>
              <button type="button" className="button button-primary" onClick={() => setFilterModalOpen(false)}>
                应用筛选
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
