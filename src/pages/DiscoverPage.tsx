import { useMemo, useState } from 'react';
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
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import { DiscoverArt } from '../components/DiscoverArt';
import { Modal } from '../components/Modal';
import { XLogo } from '../components/XLogo';
import { cachedAihot, loadAihot, type AihotSnapshot } from '../lib/aihot';
import {
  buildHotRankList,
  DISCOVER_CHANNELS,
  DISCOVER_TOPICS,
  SEED_DISCOVER_CANDIDATES,
  selectDiscoverCandidates,
  type DiscoverCandidate,
  type DiscoverChannel,
  type DiscoverTopicTag,
} from '../lib/discover';
import { benefitStatusLabel, isBenefitExpired } from '../lib/materials';
import type { Material } from '../types';

interface DiscoverPageProps {
  signedIn?: boolean;
  materials: Material[];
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

export function DiscoverPage({
  signedIn = false,
  materials,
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
  const [snapshot, setSnapshot] = useState<AihotSnapshot | undefined>(cachedAihot);
  const [updating, setUpdating] = useState(false);
  const [feedError, setFeedError] = useState('');
  const candidates = snapshot?.candidates ?? SEED_DISCOVER_CANDIDATES;

  const switchFeed = (next?: AihotSnapshot) => {
    setSnapshot(next);
    setShowIgnored(false);
    setSelectedIds([]);
    setDetailCandidate(null);
    setFeedError('');
    setChannel('为你推荐');
    setTopicTag('全部');
    setDayFilter('');
    setKeyword('');
    setSourceFilter('');
  };

  const updateFeed = async () => {
    setUpdating(true);
    try {
      const feed = await loadAihot(signedIn);
      switchFeed(feed);
    } catch (error) {
      setFeedError(error instanceof Error ? error.message : '热点读取失败，请稍后重试。');
    } finally {
      setUpdating(false);
    }
  };

  const mutedSet = useMemo(() => new Set(mutedIds), [mutedIds]);
  const hotRanks = useMemo(() => buildHotRankList(candidates.filter((item) => {
    if (mutedSet.has(item.id)) return false;
    const saved = materials.find((m) => !m.deletedAt && (m.discoverId === item.id || m.normalizedUrl === item.normalizedUrl));
    return !isBenefitExpired(saved || item);
  })), [candidates, materials, mutedSet]);
  const mutedCount = candidates.filter((item) => mutedSet.has(item.id)).length;

  const findSavedMaterial = (candidate: DiscoverCandidate) =>
    materials.find(
      (item) =>
        !item.deletedAt
        && (item.discoverId === candidate.id || (candidate.normalizedUrl && item.normalizedUrl === candidate.normalizedUrl)),
    );

  const visibleCandidates = useMemo(
    () =>
      selectDiscoverCandidates(candidates, {
        channel,
        topicTag,
        source: sourceFilter,
        dayGroup: dayFilter,
        keyword,
        showIgnored,
        mutedIds: mutedSet,
        savedMaterials: materials,
      }),
    [candidates, channel, dayFilter, keyword, materials, mutedSet, showIgnored, sourceFilter, topicTag],
  );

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
    .map((id) => candidates.find((item) => item.id === id))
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
              const found = candidates.find((item) => item.id === entry.candidateId);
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
        <span>{snapshot ? '讨论信号数' : '示例热度'} · 非 X 曝光</span>
        <a href="https://aihot.news/hot" target="_blank" rel="noopener noreferrer" className="origin-link">
          AIHOT <ExternalLink size={12} />
        </a>
      </div>
    </>
  );

  const hasExtraFilters = Boolean(sourceFilter || dayFilter || keyword);

  return (
    <>
      <header className="page-header discover-header between">
        <div className="row discover-title-row">
          <h1>发现</h1>
          <span className="date-label">{snapshot ? 'AIHOT' : '本地示例'}</span>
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
          {snapshot ? '上次读取 ' + new Date(snapshot.fetchedAt).toLocaleString('zh-CN', {
            month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
          }) : '仅供个人研究'}
          <a className="origin-link" href="https://aihot.news/terms" target="_blank" rel="noopener noreferrer">{snapshot ? '使用规则' : 'AIHOT 使用规则'}</a>
        </div>
        <div className="row">
          {snapshot && <button type="button" className="text-button" disabled={updating} onClick={() => switchFeed()}>查看示例</button>}
          <button type="button" className="button button-small" disabled={updating} onClick={() => void updateFeed()}>
            <RefreshCw size={14} />{updating ? '读取中…' : '更新热点'}
          </button>
        </div>
      </div>
      {feedError && <p className="benefit-warning-text" role="alert">
        {feedError} 当前显示{snapshot ? '上次读取的结果' : '本地示例'}，仍可导入链接或
        <a className="origin-link" href="https://aihot.news/hot" target="_blank" rel="noopener noreferrer">查看原站</a>。
      </p>}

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

          <div className="between discover-count-bar">
            <span>
              {showIgnored ? '已忽略候选' : channel === '为你推荐' ? '今日精选' : channel} · {visibleCandidates.length} 条
            </span>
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
              const hasResearch = Boolean(saved?.xResearch && (saved.xResearch.postUrls.length || saved.xResearch.unansweredQuestions || saved.xResearch.personalNote));

              return (
                <article key={candidate.id} className={`panel discover-card ${picked ? 'is-chosen' : ''}`}>
                  <div className="between discover-card-meta">
                    <div className="row wrap-row">
                      <span className={`tag ${isBenefit ? 'tag-warn' : 'tag-blue'}`}>
                        {benefitBadge || candidate.topicTag}
                      </span>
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
                            onToast(muted ? '已移入忽略列表，不自动补位' : '已恢复到候选列表');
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

                  <div className="discover-angle">
                    <Lightbulb size={16} />
                    <p>
                      <b>创作角度</b>
                      {candidate.angle}
                    </p>
                  </div>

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
              <span className="muted tiny">{snapshot ? 'AIHOT 排名' : '示例榜单'}</span>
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
                </span>
              </div>
              <h2>{detailCandidate.title}</h2>
              <p className="discover-detail-body">{detailCandidate.excerpt || detailCandidate.summary}</p>

              <div className="discover-angle">
                <Lightbulb size={16} />
                <p>
                  <b>建议创作角度</b>
                  {detailCandidate.angle}
                </p>
              </div>

              {detailCandidate.relatedSources && detailCandidate.relatedSources.length > 0 && (
                <div className="merge-sources-box">
                  <span className="eyebrow">{detailCandidate.excerpt ? '收录信息与事件进展' : '同事件一手出处对照'}</span>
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
                <a
                  href={detailCandidate.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="button button-ghost"
                >
                  查看原文 <ExternalLink size={14} />
                </a>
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

      {rankModalOpen && (
        <Modal title={snapshot ? 'AI 热点榜 · AIHOT' : 'AI 热点榜 · 示例'} onClose={() => setRankModalOpen(false)}>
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
