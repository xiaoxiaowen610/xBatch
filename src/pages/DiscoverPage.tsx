import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  MoreHorizontal,
  Bookmark,
  BookmarkCheck,
  BookOpen,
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
  Scale,
  Search,
  Shuffle,
  RotateCcw,
  Rss,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import './discoverReading.css';
import { useVisibleImpressions } from '../hooks/useVisibleImpressions';
import { DiscoverArt } from '../components/DiscoverArt';
import { Modal } from '../components/Modal';
import { ReadingSteps } from '../components/ReadingSteps';
import { InterestSettings, RecommendationPanel } from '../components/RecommendationPanel';
import { TopicBriefsView } from '../components/TopicBriefsView';
import { XLogo } from '../components/XLogo';
import { SOURCE_DEFS, useDiscoveryFeeds } from '../hooks/useDiscoveryFeeds';
import { buildLocalBriefsFromCandidates } from '../lib/localTopicBriefs';
import {
  loadTopicBriefs,
  SAMPLE_TOPIC_BRIEFS,
  type TopicBrief,
  type TopicBriefLoadResult,
} from '../lib/topicBriefs';
import {
  buildHotRankList,
  DEFAULT_FILTERS,
  DISCOVER_PERIODS,
  DISCOVER_SORTS,
  DISCOVER_TABS,
  RECOMMEND_SECTIONS,
  recommendationSection,
  SEED_DISCOVER_CANDIDATES,
  selectDiscoverCandidates,
  type DiscoverCandidate,
  type DiscoverTab,
  type DiscoverFilters,
} from '../lib/discover';
import { classifyCandidate, FORMATS } from '../lib/discoverClassification';
import { xPostId } from '../lib/fxTwitter';
import { benefitStatusLabel, isBenefitExpired } from '../lib/materials';
import type { Entries } from '../lib/routine';
import {
  aggregateDiscoverEvents,
  extractCanonicalEventKey,
  DEFAULT_OFFICIAL_RSS_FEEDS,
  IGNORE_FEEDBACK_REASONS,
  isOfficialRssFeed,
  rankForYouCandidates,
  safePublicHttpUrl,
  type IgnoreFeedbackReason,
} from '../lib/subscription';
import type { Draft, Material, Publication, TopicMaterial } from '../types';

export interface ArticleSequence {
  items: DiscoverCandidate[];
  previews: Map<string, NonNullable<Material['article']>>;
  visit: (item: DiscoverCandidate) => void;
}

interface DiscoverPageProps {
  discovery?: ReturnType<typeof useDiscoveryFeeds>;
  autoLoadBriefs?: boolean;
  signedIn?: boolean;
  materials: Material[];
  topicMaterials?: TopicMaterial[];
  drafts?: Draft[];
  publications?: Publication[];
  entries?: Entries;
  mutedIds: string[];
  onToggleMute: (candidateId: string) => Promise<boolean>;
  onCollectCandidate: (candidate: DiscoverCandidate) => Promise<Material>;
  onCollectBrief?: (brief: TopicBrief) => Promise<Material | void>;
  onNote?: (candidate: DiscoverCandidate) => void;
  onExtractArticle?: (candidate: DiscoverCandidate, saved?: Material, preview?: boolean, sequence?: ArticleSequence) => void;
  onOpenXResearch: (candidate: DiscoverCandidate, saved?: Material) => void;
  onDraftCandidate: (candidate: DiscoverCandidate, saved?: Material) => Promise<void>;
  onDraftBrief?: (brief: TopicBrief, angleIndex?: number) => Promise<void>;
  onOpenMerge: (candidates: DiscoverCandidate[]) => void;
  onOpenTopicResearch?: (params: { topicTitle: string; candidates: DiscoverCandidate[] }) => void;
  onAccount?: () => void;
  onImportLink: () => void;
  onNewDraft: () => void;
  onOpenMaterial: (material: Material) => void;
  onNavigateIdeas: () => void;
  onToast: (message: string) => void;
}

export function DiscoverPage({
  discovery,
  autoLoadBriefs = import.meta.env.MODE !== 'test',
  signedIn = false,
  materials,
  topicMaterials,
  drafts = [],
  publications = [],
  entries = {},
  mutedIds,
  onToggleMute,
  onCollectCandidate,
  onCollectBrief,
  onNote,
  onExtractArticle,
  onOpenXResearch,
  onDraftCandidate,
  onDraftBrief,
  onOpenMerge,
  onOpenTopicResearch,
  onAccount,
  onImportLink,
  onNewDraft,
  onOpenMaterial,
  onNavigateIdeas,
  onToast,
}: DiscoverPageProps) {
  const [discoverMode, setDiscoverMode] = useState<'briefs' | 'raw'>(autoLoadBriefs ? 'briefs' : 'raw');
  const [briefState, setBriefState] = useState<TopicBriefLoadResult>(() => ({
    status: 'unconfigured',
    briefs: SAMPLE_TOPIC_BRIEFS,
  }));
  const [briefsLoading, setBriefsLoading] = useState(false);
  const briefsFetchedRef = useRef(false);
  const [tab, setTab] = useState<DiscoverTab>('今日推荐');
  const [filters, setFilters] = useState<DiscoverFilters>({ ...DEFAULT_FILTERS, sort: '推荐优先' });
  const [keyword, setKeyword] = useState('');
  const tabStrip = useRef<HTMLDivElement>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [detailCandidate, setDetailCandidate] = useState<DiscoverCandidate | null>(null);
  const [board, setBoard] = useState<'personal' | 'x' | 'hot' | 'trends'>('personal');
  const [profileOpen, setProfileOpen] = useState(false);
  const [rankModalOpen, setRankModalOpen] = useState(false);
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [editFilters, setEditFilters] = useState<DiscoverFilters | null>(null);
  const [subModalOpen, setSubModalOpen] = useState(false);
  const onlyUnread = filters.status === '未读';
  const showIgnored = filters.status === '已忽略';
  const [newRssUrl, setNewRssUrl] = useState('');
  const [newBlockedAuthor, setNewBlockedAuthor] = useState('');
  const [subInputError, setSubInputError] = useState('');

  const refreshBriefs = async (manual = false) => {
    setBriefsLoading(true);
    try {
      const next = await loadTopicBriefs();
      briefsFetchedRef.current = true;
      if (next.status === 'unavailable') {
        setBriefState({
          status: 'unconfigured',
          briefs: SAMPLE_TOPIC_BRIEFS,
          warning: next.warning,
        });
        if (!manual) setDiscoverMode('raw');
        else onToast(next.warning || '暂时无法刷新选题简报');
      } else {
        setBriefState(next);
        if (manual) {
          onToast(next.status === 'live' ? `已刷新 ${next.briefs.length} 条中文选题简报` : '当前为示例简报，配置 LLM_API_KEY 后自动更新');
        }
      }
    } finally {
      setBriefsLoading(false);
    }
  };

  useEffect(() => {
    if (!autoLoadBriefs || briefsFetchedRef.current) return;
    void refreshBriefs(false);
  }, [autoLoadBriefs]);

  const switchDiscoverMode = (next: 'briefs' | 'raw') => {
    setDiscoverMode(next);
    if (next === 'briefs' && !briefsFetchedRef.current) {
      void refreshBriefs(false);
    }
  };

  const standalone = useDiscoveryFeeds(!discovery, signedIn, true, false);
  const {
    settings,
    persistSettings,
    loaded,
    sourceStates,
    refresh,
    updatingSource,
    feedError,
    readKeys,
    markRead,
    interestActions,
    recordInterest,
    clearInterests,
    newKeys,
    seenCounts,
    recordImpressions,
  } = discovery ?? standalone;
  const [useSeedView, setUseSeedView] = useState(false);
  const hydratedUnreadRef = useRef(false);
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const [toolsOpen, setToolsOpen] = useState(false);
  const [locked, setLocked] = useState<DiscoverCandidate[] | null>(null);
  const [reading, setReading] = useState<{
    items: DiscoverCandidate[];
    fromBoard: boolean;
    ranks?: ReturnType<typeof buildHotRankList>;
  } | null>(null);
  const rankBody = useRef<HTMLDivElement>(null);
  const rankScroll = useRef(0);
  const detailBody = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (detailBody.current) detailBody.current.scrollTop = 0;
  }, [detailCandidate?.id]);

  useEffect(() => {
    if (!loaded || hydratedUnreadRef.current) return;
    hydratedUnreadRef.current = true;
    if (settings.onlyUnread) {
      setFilters((curr) => (curr.status ? curr : { ...curr, status: '未读' }));
    }
  }, [loaded, settings.onlyUnread]);

  useEffect(() => {
    const strip = tabStrip.current;
    if (strip && strip.scrollWidth > strip.clientWidth) {
      const active = strip.querySelector<HTMLElement>('[aria-selected="true"]');
      if (active) strip.scrollLeft = active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2;
    }
  }, [tab]);

  function selectTab(next: DiscoverTab, keepUnread = true) {
    setLocked(null);
    setSkipped(new Set());
    setTab(next);
    setFilters({
      ...DEFAULT_FILTERS, sort: next === '今日推荐' ? '推荐优先' : '最新优先',
      status: keepUnread && onlyUnread ? '未读' : '',
    });
    setKeyword('');
    setSelectedIds([]);
    setDetailCandidate(null);
    setChannelModalOpen(false);
  }

  function applyFilters(next: DiscoverFilters, query = keyword) {
    // Search the full inbox instead of the daily shortlist when narrowing by content.
    if (tab === '今日推荐' && (query.trim() || next.source || next.format || next.period
      || (next.status && next.status !== '未读'))) setTab('全部');
    setLocked(null);
    setSkipped(new Set());
    setKeyword(query);
    setFilters(next);
    setSelectedIds([]);
    setEditFilters(null);
  }

  const updateFeed = (source: Parameters<typeof refresh>[0] = 'all') => {
    setLocked(null);
    setSkipped(new Set());
    recordImpressions([], { commitToUi: true });
    if (useSeedView) selectTab('今日推荐', false);
    setUseSeedView(false);
    setSubInputError('');
    void refresh(source).then((res) => {
      if (!res || source !== 'all') return;
      onToast(
        res.addedCount > 0
          ? `更新完成：新增 ${res.addedCount} 条候选（当前共 ${res.totalCount} 条）`
          : '已完成检查：各源暂无新增，可点「换一批」浏览其余候选',
      );
    });
  };

  const livePool = useMemo(() => {
    // Round-robin interleave with real-time rising velocity sources leading ahead of slower macro headlines
    const priorityOrder: (typeof SOURCE_DEFS)[number]['id'][] = [
      'aihot',
      'hacker_news',
      'trend_snapshot',
      'official_releases',
      'github_projects',
      'huggingface_trending',
      'official_rss',
      'product_hunt',
    ];
    const buckets: DiscoverCandidate[][] = [];
    const liveHn = new Set(sourceStates.hacker_news.paused ? [] : sourceStates.hacker_news.candidates.map(item => item.id));
    for (const id of priorityOrder) {
      const st = sourceStates[id];
      if (!st.paused && st.candidates.length) {
        // Algolia and the scheduled HN feed can refer to the same story.
        buckets.push(id === 'trend_snapshot' ? st.candidates.filter(item => !liveHn.has(item.id)) : st.candidates);
      }
    }
    const list: DiscoverCandidate[] = [];
    const maxLen = Math.max(0, ...buckets.map((b) => b.length));
    for (let i = 0; i < maxLen; i += 1) {
      for (const bucket of buckets) {
        if (bucket[i]) list.push(bucket[i]);
      }
    }
    return aggregateDiscoverEvents(list);
  }, [sourceStates]);

  const hasLiveSnapshot = !useSeedView && livePool.length > 0;
  const rawCandidates = useSeedView ? SEED_DISCOVER_CANDIDATES : livePool;

  const latestFetchTime = useMemo(() => {
    const timestamps = Object.values(sourceStates)
      .filter((st) => !st.paused && st.lastFetchedAt)
      .map((st) => Date.parse(st.lastFetchedAt!))
      .filter(Number.isFinite);
    return timestamps.length ? Math.max(...timestamps) : undefined;
  }, [sourceStates]);

  const activeLiveSourceLabel = useMemo(() => {
    if (useSeedView) return '本地示例';
    if (!hasLiveSnapshot) return updatingSource ? '正在拉取' : '暂无实时数据';
    const names = SOURCE_DEFS
      .filter((def) => !sourceStates[def.id].paused && sourceStates[def.id].candidates.length > 0)
      .map(({ id }) => ({
        aihot: 'AIHOT', hacker_news: 'HN', trend_snapshot: '两小时榜', huggingface_trending: 'HuggingFace',
        github_projects: 'GitHub', product_hunt: 'ProductHunt', official_releases: '官方版本', official_rss: 'RSS',
      })[id]);
    return names.join(' + ') || '实时信源';
  }, [hasLiveSnapshot, sourceStates, updatingSource, useSeedView]);

  const mutedSet = useMemo(() => new Set(mutedIds), [mutedIds]);
  const blockedSet = useMemo(
    () => new Set(settings.blockedAuthors.map((item) => item.trim().toLowerCase()).filter(Boolean)),
    [settings.blockedAuthors],
  );

  const localLiveBriefs = useMemo(
    () => (briefState.status === 'live' ? [] : buildLocalBriefsFromCandidates(livePool, mutedSet, blockedSet)),
    [briefState.status, livePool, mutedSet, blockedSet],
  );

  const effectiveBriefState = useMemo<TopicBriefLoadResult>(() => {
    if (briefState.status === 'live' && briefState.briefs.length > 0) return briefState;
    if (localLiveBriefs.length > 0) {
      return {
        status: 'local_live',
        briefs: localLiveBriefs,
        generatedAt: latestFetchTime ? new Date(latestFetchTime).toISOString() : undefined,
      };
    }
    return briefState;
  }, [briefState, localLiveBriefs, latestFetchTime]);

  const trendState = sourceStates.trend_snapshot;
  const canShowTrends = !useSeedView && !trendState.paused;
  const isXBoard = !useSeedView && board === 'x';
  const isTrendBoard = canShowTrends && board === 'trends';
  const isPersonal = !useSeedView && settings.personalizedOrder && board === 'personal';
  const boardTitle = useSeedView ? 'AI 热点榜' : isPersonal ? '为我推荐 Top 10'
    : isXBoard ? 'X 热门原帖' : isTrendBoard ? '两小时上升榜' : '全网飙升 Top 10';
  const visibleBySource = (item: DiscoverCandidate) =>
    !blockedSet.has(item.author.trim().toLowerCase()) && !blockedSet.has(item.source.toLowerCase());
  const unblockedCandidates = useMemo(() => rawCandidates.filter(visibleBySource), [blockedSet, rawCandidates]);
  const xRankItems = useMemo(() => {
    const seenPosts = new Set<string>();
    const list: DiscoverCandidate[] = [];
    const candidates = unblockedCandidates.filter(item => {
      if (item.source !== 'X' && !item.channels.includes('X 社区')) return false;
      if (mutedSet.has(item.id)) return false;
      const saved = materials.find(m => !m.deletedAt && (m.discoverId === item.id || m.normalizedUrl === item.normalizedUrl));
      return !isBenefitExpired(saved || item);
    });
    candidates.sort((a, b) => {
      const aHasPost = Number(a.author.startsWith('@') || a.source !== 'X');
      const bHasPost = Number(b.author.startsWith('@') || b.source !== 'X');
      if (aHasPost !== bHasPost) return bHasPost - aHasPost;
      return (b.risingScore ?? b.heat ?? 0) - (a.risingScore ?? a.heat ?? 0);
    });
    for (const item of candidates) {
      const postId = xPostId(item.url) || item.relatedSources?.map(s => xPostId(s.url)).find(Boolean);
      const dedupeKey = postId ? `x:${postId}` : item.eventId;
      if (seenPosts.has(dedupeKey)) continue;
      seenPosts.add(dedupeKey);
      list.push(item);
      if (list.length >= 15) break;
    }
    return list;
  }, [unblockedCandidates, mutedSet, materials]);
  const rankPool = useMemo(
    () => isXBoard ? xRankItems : isTrendBoard ? trendState.candidates.filter(visibleBySource) : unblockedCandidates,
    [blockedSet, isXBoard, isTrendBoard, trendState.candidates, unblockedCandidates, xRankItems],
  );
  const hotRanks = useMemo(() => buildHotRankList(rankPool.filter(item => {
    if (mutedSet.has(item.id)) return false;
    const saved = materials.find(m => !m.deletedAt && (m.discoverId === item.id || m.normalizedUrl === item.normalizedUrl));
    return !isBenefitExpired(saved || item);
  })), [rankPool, mutedSet, materials]);

  const findSavedMaterial = (candidate: DiscoverCandidate) =>
    materials.find(
      (item) =>
        !item.deletedAt
        && (item.discoverId === candidate.id || (candidate.normalizedUrl && item.normalizedUrl === candidate.normalizedUrl)),
    );

  const visit = (item: DiscoverCandidate) => {
    if (useSeedView) return;
    markRead([item]);
    recordInterest('read', [item]);
  };
  const adjustProfile = () => {
    setSubModalOpen(false);
    setRankModalOpen(false);
    setProfileOpen(true);
  };

  const feedPool = useMemo(() => {
    const status = filters.status;
    if (status !== '未读' && status !== '已读') return unblockedCandidates;
    return unblockedCandidates.filter(item => readKeys.has(extractCanonicalEventKey(item)) === (status === '已读'));
  }, [filters.status, readKeys, unblockedCandidates]);

  // Apply unread filtering after grouping X samples so aliases cannot resurface as unread.
  const rankingPool = !useSeedView && settings.personalizedOrder ? unblockedCandidates : feedPool;
  const forYouResult = useMemo(
    () =>
      rankForYouCandidates(rankingPool, {
        materials,
        onlyUnread, skipped,
        topicMaterials,
        actions: useSeedView ? undefined : interestActions,
        mode: useSeedView ? 'example' : 'live',
        drafts,
        publications,
        entries,
        settings,
        mutedIds: mutedSet,
        readKeys: useSeedView ? undefined : readKeys,
        seenCounts: useSeedView ? undefined : seenCounts,
      }),
    [drafts, entries, rankingPool, onlyUnread, skipped, materials, topicMaterials, interestActions, mutedSet, publications, readKeys, seenCounts, settings, useSeedView],
  );

  const filtered = useMemo(() => selectDiscoverCandidates(feedPool, {
    tab,
    filters,
    keyword,
    mutedIds: mutedSet,
    savedMaterials: materials,
    recommended: forYouResult.items,
    readKeys: useSeedView ? undefined : readKeys,
    seenCounts: useSeedView ? undefined : seenCounts,
    eventKeyOf: extractCanonicalEventKey,
  }), [tab, filters, keyword, mutedSet, materials, forYouResult.items, feedPool, readKeys, seenCounts, useSeedView]);

  // Keep a shortlist steady during reading, even as feedback changes the next ranking.
  const visibleCandidates = locked && tab === '今日推荐'
    ? locked.filter(item => !mutedSet.has(item.id) && visibleBySource(item)
        && (!onlyUnread || !readKeys.has(extractCanonicalEventKey(item))) && !isBenefitExpired(findSavedMaterial(item) || item))
    : filtered;
  const stream = useVisibleImpressions(!useSeedView && tab === '今日推荐' ? visibleCandidates : [], recordImpressions);
  const lockBatch = () => {
    if (!onlyUnread && !useSeedView && tab === '今日推荐') setLocked(visibleCandidates);
  };

  const sections = useMemo(() => {
    if (tab !== '今日推荐' || filters.sort !== '推荐优先') {
      return [{ name: '', subtitle: '', items: visibleCandidates }];
    }
    const groups = RECOMMEND_SECTIONS.map(({ name, subtitle }) => ({
      name,
      subtitle,
      items: [] as DiscoverCandidate[],
    }));
    for (const item of visibleCandidates) {
      const section = recommendationSection(item);
      groups.find(group => group.name === section)!.items.push(item);
    }
    return groups.filter(group => group.items.length);
  }, [tab, filters.sort, visibleCandidates]);

  const recentSavedLinks = useMemo(
    () => materials.filter((item) => !item.deletedAt && item.url && !isBenefitExpired(item)).slice(0, 3),
    [materials],
  );

  const rankedItems = isPersonal ? forYouResult.top : isXBoard ? xRankItems : hotRanks.flatMap(entry =>
    rankPool.find(item => item.id === entry.candidateId) ?? []);
  const openDetail = (item: DiscoverCandidate, origin: 'stream' | 'mobileRank' | 'desktopRank' = 'stream') => {
    lockBatch();
    const fromBoard = origin === 'mobileRank';
    if (fromBoard) {
      rankScroll.current = rankBody.current?.scrollTop || 0;
      setRankModalOpen(false);
      if (!reading?.fromBoard) setReading({ items: rankedItems, fromBoard, ranks: hotRanks });
    } else {
      setReading({ items: origin === 'desktopRank' ? rankedItems : sections.flatMap(group => group.items), fromBoard });
    }
    visit(item);
    setDetailCandidate(item);
  };
  const previewArticle = (item: DiscoverCandidate, saved?: Material, fromDetail = false) => {
    // Keep the visible order fixed while reading, including when a visit
    // removes an item from the unread filter or a note changes its rank.
    const items = fromDetail && reading ? reading.items : sections.flatMap(group => group.items);
    if (!fromDetail) {
      lockBatch();
      visit(item);
    }
    onExtractArticle?.(item, saved, true, {
      items, previews: new Map(),
      visit: next => {
        visit(next);
        if (fromDetail) setDetailCandidate(next);
      },
    });
  };

  const currentIndex = reading?.items.findIndex(item => item.id === detailCandidate?.id) ?? -1;
  const step = (direction: number) => {
    const item = reading?.items[currentIndex + direction];
    if (!item || currentIndex < 0) return;
    visit(item);
    setDetailCandidate(item);
  };
  const closeReading = () => {
    setDetailCandidate(null);
    if (reading?.fromBoard) setRankModalOpen(true);
  };
  useEffect(() => {
    if (rankModalOpen && rankBody.current) rankBody.current.scrollTop = rankScroll.current;
  }, [rankModalOpen]);

  const toggleSelect = (id: string) => {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  const selectedCandidates = selectedIds
    .map((id) => unblockedCandidates.find((item) => item.id === id))
    .filter((item): item is DiscoverCandidate => Boolean(item));

  const renderRankList = (mobile = false) => {
    const snapshot = mobile && reading?.fromBoard ? reading : null;
    const personalRows = snapshot?.items ?? forYouResult.top;
    const xRows = snapshot?.items ?? xRankItems;
    const hotRows = snapshot?.ranks ?? hotRanks;
    const changeBoard = (next: typeof board) => {
      setReading(null);
      setBoard(next);
      if (rankBody.current) rankBody.current.scrollTop = 0;
    };
    return (
      <>
        {!useSeedView && (
          <div className="rank-switch" role="group" aria-label="切换榜单">
            <button type="button" aria-pressed={isPersonal}
              onClick={() => settings.personalizedOrder ? changeBoard('personal') : adjustProfile()}>为我推荐</button>
            <button type="button" aria-pressed={isXBoard} onClick={() => changeBoard('x')}>X 热门</button>
            <button type="button" aria-pressed={!isTrendBoard && !isPersonal && !isXBoard} onClick={() => changeBoard('hot')}>综合榜</button>
            {canShowTrends && <button type="button" aria-pressed={isTrendBoard} onClick={() => changeBoard('trends')}>两小时上升榜</button>}
          </div>
        )}
        {isPersonal && (
          <div className="between rec-options">
            <span className="muted tiny">{forYouResult.sampleCount ? `${forYouResult.sampleCount} 条本机记录` : '按兴趣权重推荐'}</span>
            <button type="button" className="text-button tiny" onClick={adjustProfile}><SlidersHorizontal size={13} />调整偏好</button>
          </div>
        )}
        {isXBoard && (
          <div className="rank-sample-note muted tiny" aria-live="polite">
            <span>汇总 X 科技圈趋势原帖与精选 X 线索（点条目直接站内读全文）</span>
          </div>
        )}
        {isTrendBoard && (
          <div className="rank-sample-note muted tiny" aria-live="polite">
            {trendState.lastFetchedAt && <span>{trendState.note} · {new Date(trendState.lastFetchedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })} 更新</span>}
            {trendState.lastError && <div className="between wrap-row">
              <span className="field-error">{trendState.lastError}</span>
              <button className="text-button" disabled={!!updatingSource}
                onClick={() => { setReading(null); void refresh('trend_snapshot'); }}>
                <RefreshCw size={14} />{updatingSource ? '更新中' : '重试上升榜'}
              </button>
            </div>}
          </div>
        )}
        <div className="discover-rank-list">
          {isPersonal && !personalRows.length && <p className="muted small">
            {updatingSource || !loaded ? '正在更新信源…' : feedPool.length
              ? '暂无符合偏好的选题，可调整屏蔽词或查看综合榜。' : onlyUnread ? '暂无未读选题' : '暂无可推荐的选题'}
          </p>}
          {isPersonal && personalRows.map((item, index) => (
            <button type="button" key={item.id} className="personal-rank-row" onClick={() => {
              openDetail(item, mobile ? 'mobileRank' : 'desktopRank');
            }}>
              <em className={index < 3 ? `rank-top-${index + 1}` : ''}>{index + 1}</em>
              <span className="personal-rank-copy">
                <span>{item.shortTitle || item.title}</span>
                <span className="personal-rank-reason">
                  {item.recommendation?.exploration && <b>探索 · </b>}
                  {item.source} · {item.recommendation?.focus}
                </span>
              </span>
              <small>{item.recommendation?.score} 分</small>
            </button>
          ))}
          {isXBoard && !xRows.length && <p className="muted small">
            {updatingSource || !loaded ? '正在拉取 X 科技圈原帖…' : '暂无 X 热门帖子，可点击「更新全部」刷新或检查两小时上升榜信源。'}
          </p>}
          {isXBoard && xRows.map((item, index) => (
            <button type="button" key={item.id} className="personal-rank-row" onClick={() => {
              openDetail(item, mobile ? 'mobileRank' : 'desktopRank');
            }}>
              <em className={index < 3 ? `rank-top-${index + 1}` : ''}>{index + 1}</em>
              <span className="personal-rank-copy">
                <span>{item.shortTitle || item.title}</span>
                <span className="personal-rank-reason">
                  {item.author} · {item.query || item.topicTag} · {item.publishedLabel}
                </span>
              </span>
              <small>{(item.velocityLabel || '').replace(/^[^\p{L}\p{N}+↑↓-]+/u, '').trim() || (item.heat ? `${item.heat} 信号` : 'X')}</small>
            </button>
          ))}
          {!isPersonal && !isXBoard && !hotRows.length && <p className="muted small">暂无可见榜单条目</p>}
          {!isPersonal && !isXBoard && hotRows.map((entry) => (
            <button
              key={entry.candidateId}
              type="button"
              onClick={() => {
                const found = (snapshot?.items ?? rankPool).find((item) => item.id === entry.candidateId);
                if (found) openDetail(found, mobile ? 'mobileRank' : 'desktopRank');
              }}
            >
              <em className={entry.rank <= 3 ? `rank-top-${entry.rank}` : ''}>{entry.rank}</em>
              <span>
                {entry.sourceLabel && <b className="rank-source-pill">{entry.sourceLabel}</b>}
                {entry.title}
              </span>
              <small>{entry.metricLabel || entry.heat}</small>
            </button>
          ))}
        </div>
        {isPersonal ? <div className="discover-rank-foot">点开看评分明细和建议选题 · 最多 20% 用于探索</div> :
        <div className="discover-rank-foot between">
          <span>{useSeedView ? '示例热度 · 非 X 曝光' : isXBoard ? '科技圈样本原帖 · 点开直读' : isTrendBoard ? 'X 仅统计科技圈样本' : '多源综合流速'}</span>
          {useSeedView ? (
            <a href="https://aihot.news/hot" target="_blank" rel="noopener noreferrer" className="origin-link">
              AIHOT <ExternalLink size={12} />
            </a>
          ) : (
            isTrendBoard || isXBoard
              ? <a href="https://www.techtwitter.com/twitter-trending" target="_blank" rel="noopener noreferrer" className="origin-link">Tech Twitter <ExternalLink size={12} /></a>
              : <span className="muted tiny">非 X 曝光</span>
          )}
        </div>}
      </>
    );
  };

  const activeFilters = (['source', 'format', 'period', 'status'] as const)
    .filter(key => filters[key] && !(key === 'status' && onlyUnread));
  const updating = updatingSource !== null;
  const unreadVisible = visibleCandidates.filter(item => !readKeys.has(extractCanonicalEventKey(item)));
  const newCount = unblockedCandidates.filter(item => newKeys.has(extractCanonicalEventKey(item)) && !mutedSet.has(item.id)).length;

  return (
    <>
      <header className="page-header discover-header between">
        <div className="row discover-title-row">
          <h1>发现</h1>
          <div className="discover-mode-switch" role="tablist" aria-label="发现视图切换">
            <button
              type="button"
              role="tab"
              aria-selected={discoverMode === 'briefs'}
              className={discoverMode === 'briefs' ? 'selected' : ''}
              onClick={() => switchDiscoverMode('briefs')}
            >
              选题简报
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={discoverMode === 'raw'}
              className={discoverMode === 'raw' ? 'selected' : ''}
              onClick={() => switchDiscoverMode('raw')}
            >
              原始信源
            </button>
          </div>
          {discoverMode === 'raw' && (
            <span className="date-label" title={activeLiveSourceLabel}>{activeLiveSourceLabel}</span>
          )}
        </div>
        <div className="row header-actions">
          {discoverMode === 'raw' && (
            <button
              type="button"
              className="button discover-mobile-rank-btn"
              onClick={() => { setReading(null); rankScroll.current = 0; setRankModalOpen(true); }}
            >
              <Flame size={15} className="flame-icon" />热榜
            </button>
          )}
          <button type="button" className="button" onClick={onImportLink}>
            <Link2 size={15} />导入链接
          </button>
          {discoverMode === 'raw' && (
            <>
              <button type="button" className="icon-button phone-only" aria-label="刷新发现" disabled={updating || !loaded}
                onClick={() => updateFeed()}><RefreshCw size={17} className={updating ? 'spin' : ''} /></button>
              <button type="button" className="icon-button phone-only" aria-label="更多发现工具" aria-expanded={toolsOpen}
                onClick={() => setToolsOpen(!toolsOpen)}><MoreHorizontal size={20} /></button>
            </>
          )}
          <button type="button" className="button button-primary desktop-action" onClick={onNewDraft}>
            <Plus size={16} />新建创作
          </button>
        </div>
      </header>

      {discoverMode === 'briefs' ? (
        <TopicBriefsView
          state={effectiveBriefState}
          loading={briefsLoading || updating}
          materials={materials}
          onRefresh={() => {
            void refreshBriefs(true);
            if (briefState.status !== 'live' && loaded) updateFeed('all');
          }}
          onDraftBrief={async (brief, angleIndex) => {
            if (onDraftBrief) {
              await onDraftBrief(brief, angleIndex);
            } else {
              onNewDraft();
            }
          }}
          onCollectBrief={async (brief) => {
            if (onCollectBrief) {
              await onCollectBrief(brief);
            }
          }}
          onOpenMaterial={onOpenMaterial}
          onOpenRawFeeds={() => switchDiscoverMode('raw')}
        />
      ) : (
        <>
      <div className={`between wrap-row discover-sync ${toolsOpen ? 'tools-open' : ''}`}>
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
          {onAccount && <button type="button" className="text-button phone-only" onClick={onAccount}>账号与同步</button>}
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setUseSeedView(!useSeedView);
              selectTab('今日推荐', false);
            }}
          >
            {useSeedView ? '返回实时' : '查看示例'}
          </button>
          {onOpenTopicResearch && (
            <button
              type="button"
              className="button button-small"
              onClick={() => onOpenTopicResearch({ topicTitle: keyword.trim(), candidates: [] })}
            >
              <Scale size={14} />同题研究
            </button>
          )}
          <button
            type="button"
            className="button button-small"
            disabled={!loaded}
            onClick={() => { setLocked(null); setSkipped(new Set()); setSubModalOpen(true); }}
          >
            <Rss size={14} />信源管理
          </button>
          <button type="button" className="button button-small" disabled={updating || !loaded} onClick={() => updateFeed()}>
            <RefreshCw size={14} className={updating ? 'spin' : ''} />
            {updating ? '读取中…' : '更新全部'}
          </button>
        </div>
      </div>

      {!useSeedView && feedError && (
        <p className="benefit-warning-text" role="alert">
          {feedError} {hasLiveSnapshot ? '其他可用条目仍可查阅。' : ''}仍可导入链接或
          <a className="origin-link" href="https://aihot.news/hot" target="_blank" rel="noopener noreferrer">查看原站</a>。
        </p>
      )}

      <div className="discover-channel-bar row">
        <div className="discover-strip discover-channels" role="tablist" aria-label="发现主分类" ref={tabStrip}>
          {DISCOVER_TABS.map((name, index) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              aria-controls="discover-results"
              tabIndex={tab === name ? 0 : -1}
              className={tab === name ? 'is-active' : ''}
              onClick={() => { if (tab !== name) selectTab(name); }}
              onKeyDown={event => {
                const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: DISCOVER_TABS.length - 1 }[event.key];
                if (next === undefined) return;
                event.preventDefault();
                const position = (next + DISCOVER_TABS.length) % DISCOVER_TABS.length;
                selectTab(DISCOVER_TABS[position]);
                tabStrip.current?.querySelectorAll('button')[position].focus();
              }}
            >
              {name === '今日推荐' && <Sparkles size={14} className="discover-tab-icon" />}
              {name}
            </button>
          ))}
        </div>
        <button type="button" className="icon-button discover-channel-more" aria-label="展开全部分类"
          onClick={() => setChannelModalOpen(true)}><ChevronDown size={18} /></button>
      </div>

      <div className="work-grid discover-columns">
        <section ref={stream} className="discover-stream" id="discover-results" role="tabpanel" aria-label={tab}>
          <div className="discover-tools">
            <label className="discover-search">
              <Search size={16} />
              <input type="search" aria-label="发现页关键词" placeholder="搜索标题、作者、标签"
                value={keyword} onChange={e => applyFilters(filters, e.target.value)} />
            </label>
            {!useSeedView && (
              <button
                type="button"
                className={`chip-button discover-unread ${onlyUnread ? 'is-active' : ''}`}
                aria-pressed={onlyUnread}
                onClick={() => {
                  const nextUnread = !onlyUnread;
                  persistSettings((curr) => ({ ...curr, onlyUnread: nextUnread }));
                  applyFilters({ ...filters, status: nextUnread ? '未读' : '' });
                }}
              >
                只看未读
              </button>
            )}
            <label className="discover-order">
              <select aria-label="排序方式" value={filters.sort}
                onChange={e => applyFilters({ ...filters, sort: e.target.value as DiscoverFilters['sort'] })}>
                {DISCOVER_SORTS.map(sort => <option key={sort}>{sort}</option>)}
              </select>
            </label>
            <button type="button" className={`button button-small discover-filter-btn ${activeFilters.length ? 'is-accent' : ''}`}
              aria-label="高级筛选" onClick={() => setEditFilters(filters)}>
              <SlidersHorizontal size={15} />筛选{activeFilters.length > 0 && ` (${activeFilters.length})`}
            </button>
          </div>
          {activeFilters.length > 0 && (
            <div className="row wrap-row discover-applied">
              {activeFilters.map(key => (
                <button key={key} className="tag tag-blue" aria-label={`移除筛选 ${filters[key]}`}
                  onClick={() => applyFilters({ ...filters, [key]: '' })}>
                  {filters[key]} <X size={13} />
                </button>
              ))}
              <button className="text-button" onClick={() => applyFilters({ ...DEFAULT_FILTERS, sort: filters.sort }, '')}>清空筛选</button>
            </div>
          )}
          <div className={`between discover-count-bar wrap-row ${toolsOpen ? 'tools-open' : ''}`}>
            <div className="row wrap-row" aria-live="polite">
              <span>{tab === '今日推荐' ? '今日精选' : tab} · {visibleCandidates.length} 条</span>
              {!useSeedView && <span>{updating ? '正在更新各源…' : `本次新增 ${newCount} 条`}</span>}
            </div>
            {!useSeedView && !showIgnored && (
              <div className="row wrap-row">
                {tab === '今日推荐' && (forYouResult.more || skipped.size > 0 || (locked && !visibleCandidates.length)) && (
                  <button
                    type="button"
                    className="button button-small discover-shuffle-btn"
                    onClick={() => {
                      const next = new Set(skipped);
                      visibleCandidates.forEach(item => next.add(extractCanonicalEventKey(item)));
                      recordImpressions([], { commitToUi: true });
                      setLocked(null);
                      const hasNext = forYouResult.more && visibleCandidates.length > 0;
                      setSkipped(hasNext ? next : new Set());
                      setSelectedIds([]);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                      onToast(hasNext ? '已换一批，未读状态不变' : '已重新推荐');
                    }}
                  >
                    <Shuffle size={13} />换一批
                  </button>
                )}
                <button type="button" className="text-button tiny read-batch" disabled={!unreadVisible.length}
                  onClick={() => { markRead(unreadVisible); onToast(`已将本批 ${unreadVisible.length} 条标为已读`); }}>
                  本批标为已读
                </button>
              </div>
            )}
          </div>

          {selectedIds.length > 0 && (
            <div className="between discover-select-bar">
              <strong>已选 {selectedIds.length} 条线索</strong>
              <div className="row">
                <button type="button" className="button button-small button-ghost" onClick={() => setSelectedIds([])}>
                  取消
                </button>
                {onOpenTopicResearch && (
                  <button
                    type="button"
                    className="button button-small"
                    disabled={selectedCandidates.length < 1}
                    onClick={() => onOpenTopicResearch({
                      topicTitle: selectedCandidates[0]?.topicTag || keyword.trim(),
                      candidates: selectedCandidates,
                    })}
                  >
                    <Scale size={15} />同题对比
                  </button>
                )}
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
            sections.map(section => <Fragment key={section.name}>
              {section.name && (
                <h2 className="discover-group">
                  {section.name === '今日热点' ? <Flame size={17} /> : section.name === '实用干货' ? <Wrench size={16} /> : <BookOpen size={16} />}
                  <span>{section.name}</span>
                  {section.subtitle && <span className="discover-group-sub">{section.subtitle}</span>}
                  <small>{section.items.length}</small>
                </h2>
              )}
              {section.items.map((candidate) => {
              const { category, format, tags } = classifyCandidate(candidate);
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
              const key = extractCanonicalEventKey(candidate);
              const read = readKeys.has(key);
              const feedbackReason = settings.ignoreFeedback[candidate.id]?.reason;

              return (
                <article key={candidate.id} data-event={key} className={`panel discover-card ${picked ? 'is-chosen' : ''}`}>
                  <div className="between discover-card-meta">
                    <div className="row wrap-row">
                      <span className="discover-source">{candidate.source}</span>
                      {candidate.recommendation && <span className="phone-only score-compact">
                        <Sparkles size={12} />{candidate.recommendation.score} 分
                      </span>}
                      {format && (
                        <button
                          type="button"
                          className="discover-format-link"
                          onClick={() => applyFilters({ ...filters, format })}
                          title={`按「${format}」筛选`}
                        >
                          · {format}
                        </button>
                      )}
                      {candidate.source !== candidate.author && <b className="discover-author">· {candidate.author}</b>}
                      <span className="candidate-time">· {candidate.publishedLabel}</span>
                      {benefitBadge && <span className="tag tag-warn">{benefitBadge}</span>}
                      {(candidate.aggregatedCount ?? 1) > 1 && (
                        <button
                          type="button"
                          className="tag tag-green"
                          onClick={() => openDetail(candidate)}
                          title="查看同一事件的全部报道与一手来源"
                        >
                          同事件 {candidate.aggregatedCount} 源
                        </button>
                      )}
                      {candidate.velocityLabel && (
                        <span className="tag tag-rising">{candidate.velocityLabel}</span>
                      )}
                      {candidate.growthLabel && (
                        <span className="tag tag-blue">{candidate.growthLabel}</span>
                      )}
                      {!useSeedView && (
                        <button type="button" className="discover-read-state" aria-pressed={read}
                          aria-label={`${read ? '标为未读' : '标为已读'} ${candidate.title}`}
                          onClick={() => markRead([candidate], !read)}>
                          {read ? '已读' : newKeys.has(key) ? '新增' : '未读'}
                        </button>
                      )}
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
                            onToast(muted ? '已忽略，可在「筛选 → 阅读状态 → 已忽略」恢复' : '已恢复到候选列表');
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
                    onClick={() => openDetail(candidate)}
                  >
                    <div>
                      <strong>{candidate.title}</strong>
                      <p>{candidate.excerpt || candidate.summary}</p>
                    </div>
                    {!candidate.excerpt && <DiscoverArt id={candidate.id} kind={candidate.artKind} />}
                  </button>

                  {(category || tags.length > 0) && (
                    <div className="row wrap-row discover-tags">
                      {category && <button type="button" onClick={() => selectTab(category)}>{category}</button>}
                      {tags.slice(0, 3).map(tag => (
                        <button type="button" key={tag} onClick={() => applyFilters(filters, tag)}>#{tag}</button>
                      ))}
                    </div>
                  )}

                  {candidate.recommendReason && tab === '今日推荐' && filters.sort === '推荐优先' && (
                    <p className="discover-reason tiny muted">
                      {candidate.recommendation && <span className="rec-score">
                        <Sparkles size={13} />{candidate.recommendation.score} 分{candidate.recommendation.exploration && ' · 探索'}
                      </span>}
                      {candidate.recommendReason}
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
                                  title: candidate.title,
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
                    <div className="row discover-controls-left">
                      <button
                        type="button"
                        className={`button button-small button-ghost ${saved ? 'is-kept' : ''}`}
                        onClick={() => {
                          if (saved) {
                            onOpenMaterial(saved);
                            return;
                          }
                          lockBatch();
                          void onCollectCandidate(candidate).catch(() => onToast('收藏失败，请重试'));
                        }}
                      >
                        {saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
                        {saved ? '已收藏' : '收藏'}
                      </button>
                      {onExtractArticle ? (
                        <button type="button" className="row discover-ext-link" onClick={() => previewArticle(candidate, saved)}>原文 <BookOpen size={13} /></button>
                      ) : (
                        <a href={candidate.url} onClick={() => visit(candidate)} target="_blank"
                          rel="noopener noreferrer" className="row discover-ext-link">原文 <ExternalLink size={13} /></a>
                      )}
                      {onExtractArticle && (
                        <button
                          type="button"
                          className="button button-small button-ghost"
                          onClick={() => {
                            if (!useSeedView) markRead([candidate]);
                            onExtractArticle(candidate, saved);
                          }}
                        >
                          <BookOpen size={14} />{saved?.article ? '查看正文' : '提取正文'}
                        </button>
                      )}
                    </div>
                    {onNote && <button className="button button-small note-action" type="button" onClick={() => {
                      lockBatch();
                      onNote(candidate);
                    }}><Lightbulb size={15} />记观点</button>}
                    <div className="row discover-controls-right">
                      <button
                        type="button"
                        className="button button-small"
                        onClick={() => { lockBatch(); if (!useSeedView) markRead([candidate]); onOpenXResearch(candidate, saved); }}
                      >
                        <XLogo />
                        {hasResearch ? '研究笔记' : '去 X 研究'}
                      </button>
                      <button
                        type="button"
                        className="button button-small button-soft-blue"
                        onClick={() => { lockBatch(); if (!useSeedView) markRead([candidate]); void onDraftCandidate(candidate, saved); }}
                      >
                        <FilePenLine size={14} />起草
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
            </Fragment>)
          ) : (
            <div className="panel empty-state">
              <Lightbulb size={26} />
              <h3>{updating && !useSeedView ? '正在读取信源…' : onlyUnread && !showIgnored ? '当前筛选下没有未读选题' : '暂无匹配的候选选题'}</h3>
              <p>可以切换分类、清空筛选或手动导入链接。</p>
              <div className="row">
                <button type="button" className="button" onClick={() => selectTab('全部', false)}>
                  查看全部
                </button>
                <button type="button" className="button button-primary" onClick={onImportLink}>
                  <Link2 size={15} />手动添加链接
                </button>
              </div>
            </div>
          )}
        </section>

        <aside className="discover-aside">
          <div className="panel discover-rank-panel">
            <div className="between">
              <h2 className="row">
                {isPersonal ? <Sparkles size={19} className="rec-icon" /> : isXBoard ? <XLogo /> : <Flame size={20} className="flame-icon" />}{boardTitle}
              </h2>
              <span className="muted tiny">{useSeedView ? '示例榜单' : isPersonal ? '本机评分' : isXBoard ? 'X 科技圈原帖' : isTrendBoard ? '每两小时采集' : '跨源实时流速'}</span>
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
        </>
      )}

      {detailCandidate && (() => {
        const saved = findSavedMaterial(detailCandidate);
        const isBenefit = detailCandidate.category === 'benefit' || Boolean(detailCandidate.benefit);
        return (
          <Modal title="选题线索详情" bodyRef={detailBody} onStep={step} onClose={closeReading} wide footer={
            <div className="reading-footer">
              {reading && <ReadingSteps index={currentIndex} count={reading.items.length} onStep={step} />}
              <div className="reading-actions">
                <button type="button" className="button" aria-label={saved ? '编辑已收藏素材' : '收藏到灵感'}
                  onClick={() => saved ? onOpenMaterial(saved) : void onCollectCandidate(detailCandidate).catch(() => onToast('收藏失败，请重试'))}>
                  {saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}{saved ? '已收藏' : '收藏'}
                </button>
                {onNote && <button type="button" className="button" onClick={() => onNote(detailCandidate)}>
                  <Lightbulb size={15} />记观点
                </button>}
                <button type="button" className="button button-primary" onClick={() => {
                  void onDraftCandidate(detailCandidate, saved);
                }}><FilePenLine size={15} />起草</button>
              </div>
            </div>
          }>
            <div className="discover-detail-modal" key={detailCandidate.id}>
              <div className="row wrap-row">
                <span className={`tag ${isBenefit ? 'tag-warn' : 'tag-blue'}`}>{classifyCandidate(detailCandidate).category || '其他'}</span>
                <span className="muted small">
                  {detailCandidate.source} · {detailCandidate.author} · {detailCandidate.publishedLabel}
                  {detailCandidate.fetchedAt && ` · 抓取于 ${new Date(detailCandidate.fetchedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`}
                </span>
              </div>
              <h2>{detailCandidate.title}</h2>
              <div className="row reader-entries">
                {onExtractArticle ? <>
                  <button type="button" className="button button-small button-soft-blue"
                    onClick={() => previewArticle(detailCandidate, saved, true)}>
                    <BookOpen size={15} />查看原文
                  </button>
                  <button type="button" className="button button-small" onClick={() => onExtractArticle(detailCandidate, saved)}>
                    {saved?.article ? '查看正文' : '提取正文'}
                  </button>
                </> : <a className="button button-small" href={detailCandidate.url} target="_blank" rel="noopener noreferrer">
                  查看原文 <ExternalLink size={14} />
                </a>}
              </div>
              <p className="discover-detail-body">{detailCandidate.excerpt || detailCandidate.summary}</p>

              <RecommendationPanel item={detailCandidate} />
              {!detailCandidate.recommendation && detailCandidate.recommendReason && (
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

              <div className="modal-actions between wrap-row">
                <div className="row wrap-row">
                  {!useSeedView && !mutedSet.has(detailCandidate.id) && (
                    <button type="button" className="button button-ghost" onClick={async () => {
                      if (!await onToggleMute(detailCandidate.id)) return;
                      persistSettings(curr => ({
                        ...curr,
                        ignoreFeedback: { ...curr.ignoreFeedback, [detailCandidate.id]: {
                          reason: '不感兴趣', title: detailCandidate.title, topicTag: detailCandidate.topicTag,
                          createdAt: new Date().toISOString(),
                        } },
                      }));
                      setDetailCandidate(null);
                      onToast('已减少相似推荐，可在「已忽略」中恢复');
                    }}>不感兴趣</button>
                  )}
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
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      onOpenXResearch(detailCandidate, saved);
                    }}
                  >
                    <XLogo />去 X 研究
                  </button>
                </div>
              </div>
            </div>
          </Modal>
        );
      })()}

      {profileOpen && <InterestSettings profile={settings.interests} actions={interestActions.length}
        onClose={() => setProfileOpen(false)}
        onSave={(interests, clear) => {
          setLocked(null);
          setSkipped(new Set());
          if (clear) clearInterests();
          persistSettings(curr => ({ ...curr, personalizedOrder: true, interests }));
          setBoard('personal');
          setProfileOpen(false);
          onToast('推荐偏好已保存，已按新权重重新排序');
        }} />}
      {subModalOpen && (
        <Modal title="订阅信源与推荐偏好" onClose={() => setSubModalOpen(false)} wide>
          <div className="capture-form">
            <div className="between wrap-row">
              <span className="small">个人偏好用于「为我推荐」和「今日推荐」</span>
              <button type="button" className="button button-small" onClick={adjustProfile}>调整推荐偏好</button>
            </div>
            <div className="between wrap-row">
              <p className="muted small">
                可单独刷新或暂停各信源。两小时上升榜独立采集，重复的 HN 文章在信息流中只展示一次。
              </p>
              <button
                type="button"
                className="button button-primary button-small"
                disabled={updating}
                onClick={() => updateFeed()}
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
                        {st.note && <div className="muted tiny">{st.note}</div>}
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
                          onClick={() => updateFeed(def.id)}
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
                <span>今日推荐排序方式（当前历史样本 {forYouResult.sampleCount} 条）</span>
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
              {[
                { id: 'official', label: '官方博客与产品更新', match: (id: string) => isOfficialRssFeed(id) },
                { id: 'personal', label: '个人博客与深度专栏（不标官方）', match: (id: string) => !isOfficialRssFeed(id) },
              ].map((group) => {
                const feeds = DEFAULT_OFFICIAL_RSS_FEEDS.filter((feed) => group.match(feed.id));
                if (!feeds.length) return null;
                return (
                  <div key={group.id} className="row wrap-row" style={{ marginTop: 6 }}>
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
        <Modal bodyRef={rankBody} title={useSeedView ? 'AI 热点榜 · 示例' : boardTitle} onClose={() => setRankModalOpen(false)}>
          {renderRankList(true)}
        </Modal>
      )}

      {channelModalOpen && (
        <Modal title="选择主分类" onClose={() => setChannelModalOpen(false)}>
          <div className="channel-chooser-grid">
            {DISCOVER_TABS.map(name => (
              <button key={name} type="button" aria-pressed={tab === name}
                className={`button ${tab === name ? 'button-soft-blue' : ''}`}
                onClick={() => tab === name ? setChannelModalOpen(false) : selectTab(name)}>
                {name}
              </button>
            ))}
          </div>
        </Modal>
      )}

      {editFilters && (
        <Modal title="高级筛选" onClose={() => setEditFilters(null)}>
          <div className="capture-form">
            <div className="form-grid discover-filter-grid">
              {([
                ['source', '信息来源', ['HN', 'GitHub', 'HuggingFace', 'ProductHunt', 'AIHOT', 'RSS', 'X', 'Bluesky', '官方']],
                ['format', '内容形式', FORMATS],
                ['period', '发布时间', DISCOVER_PERIODS],
                ['status', '阅读状态', useSeedView ? ['已收藏', '已忽略'] : ['未读', '已读', '已收藏', '已忽略']],
                ['sort', '排序方式', DISCOVER_SORTS],
              ] as const).map(([key, label, choices]) => (
                <label key={key} className="field">
                  <span>{label}</span>
                  <select aria-label={label} value={editFilters[key]}
                    onChange={event => setEditFilters({ ...editFilters, [key]: event.target.value })}>
                    {key !== 'sort' && <option value="">不限</option>}
                    {choices.map(choice => <option key={choice}>{choice}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {tab === '今日推荐' && <p className="quiet-note">指定来源、形式、时间或查看已处理的内容时，将从全部选题中查找。</p>}
            {editFilters.sort === '热度优先' && <p className="quiet-note">依次展示 AIHOT 榜单、讨论信号、GitHub 星标，其余按发布时间排序。</p>}
            <div className="modal-actions between">
              <button type="button" className="button button-ghost"
                onClick={() => setEditFilters({ ...DEFAULT_FILTERS, sort: tab === '今日推荐' ? '推荐优先' : '最新优先' })}>重置</button>
              <button type="button" className="button button-primary" onClick={() => applyFilters(editFilters)}>应用筛选</button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
