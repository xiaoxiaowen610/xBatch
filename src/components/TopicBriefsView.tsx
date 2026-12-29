import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  FilePenLine,
  Layers,
  Lightbulb,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import {
  BRIEF_TABS,
  type BriefTab,
  type TopicBrief,
  type TopicBriefLoadResult,
} from '../lib/topicBriefs';
import type { Material } from '../types';
import './topic-briefs.css';

interface TopicBriefsViewProps {
  state: TopicBriefLoadResult;
  loading: boolean;
  materials: Material[];
  onRefresh: () => void;
  onDraftBrief: (brief: TopicBrief, angleIndex?: number) => Promise<void> | void;
  onCollectBrief: (brief: TopicBrief) => Promise<void> | void;
  onOpenMaterial: (material: Material) => void;
  onOpenRawFeeds: () => void;
}

export function TopicBriefsView({
  state,
  loading,
  materials,
  onRefresh,
  onDraftBrief,
  onCollectBrief,
  onOpenMaterial,
  onOpenRawFeeds,
}: TopicBriefsViewProps) {
  const [activeTab, setActiveTab] = useState<BriefTab>('全部');

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    map.set('全部', state.briefs.length);
    for (const brief of state.briefs) {
      map.set(brief.category, (map.get(brief.category) || 0) + 1);
    }
    return map;
  }, [state.briefs]);

  const visibleBriefs = useMemo(
    () => (activeTab === '全部' ? state.briefs : state.briefs.filter(b => b.category === activeTab)),
    [activeTab, state.briefs],
  );

  const findSaved = (brief: TopicBrief) =>
    materials.find(m => !m.deletedAt && m.discoverId === brief.id);

  const updatedLabel = state.generatedAt
    ? new Date(state.generatedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    : '';

  return (
    <section className="briefs-shell" aria-label="中文选题简报">
      <div className="briefs-meta-bar between wrap-row">
        <div className="row wrap-row muted tiny">
          <Sparkles size={14} className="briefs-spark" />
          {state.status === 'live' ? (
            <span>
              AI 定时聚合并拆解 · 共 {state.briefs.length} 条
              {updatedLabel ? ` · ${updatedLabel} 更新` : ''}
              {state.model ? ` · ${state.model}` : ''}
            </span>
          ) : state.status === 'local_live' ? (
            <span>
              实时多源自动归类 · 共 {state.briefs.length} 条
              {updatedLabel ? ` · ${updatedLabel} 更新` : ''}
            </span>
          ) : (
            <span>正在拉取实时信源 · 当前展示 7 栏目示例</span>
          )}
        </div>
        <div className="row">
          <button type="button" className="button button-small" disabled={loading} onClick={onRefresh}>
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            {loading ? '刷新中…' : '刷新简报'}
          </button>
          <button type="button" className="text-button tiny" onClick={onOpenRawFeeds}>
            查看原始信源
          </button>
        </div>
      </div>

      {state.status === 'local_live' && (
        <details className="briefs-setup-compact">
          <summary>
            <Lightbulb size={14} />
            <span>想把英文原帖也自动翻译并由 AI 深度提炼共同观点/盲区？查看 1 分钟配置方式</span>
          </summary>
          <p>
            在 GitHub 仓库 <code>Settings → Secrets → Actions</code> 添加 <code>LLM_API_KEY</code>（默认支持 DeepSeek，也可在 Variables 配 <code>LLM_PROVIDER=gemini</code> / <code>LLM_MODEL</code>），随后手动点一次 <code>Refresh rising topics</code> 工作流即可自动生成 AI 深度中文选题包。
          </p>
        </details>
      )}

      {state.status === 'unconfigured' && (
        <div className="briefs-setup-banner" role="note">
          <Lightbulb size={16} />
          <div>
            <strong>开启 AI 自动深度拆解只需一步</strong>
            <p>
              实时信源拉取后会先自动归类到下方 7 个栏目；在 GitHub 仓库 <code>Settings → Secrets → Actions</code> 添加 <code>LLM_API_KEY</code> 后，每 2 小时会自动用大模型翻译并提炼更深度的中文选题包。
            </p>
          </div>
        </div>
      )}

      <div className="briefs-tabs" role="tablist" aria-label="选题栏目">
        {BRIEF_TABS.map(tabName => {
          const count = counts.get(tabName) || 0;
          const active = activeTab === tabName;
          return (
            <button
              key={tabName}
              type="button"
              role="tab"
              aria-selected={active}
              className={`briefs-tab ${active ? 'is-active' : ''}`}
              onClick={() => setActiveTab(tabName)}
            >
              <span>{tabName}</span>
              {count > 0 && <small>{count}</small>}
            </button>
          );
        })}
      </div>

      {visibleBriefs.length > 0 ? (
        <div className="briefs-list">
          {visibleBriefs.map(brief => {
            const saved = findSaved(brief);
            const uniqueSources = [...new Set(brief.sources.map(s => s.source))];
            return (
              <article key={brief.id} className="panel brief-card">
                <div className="brief-card-head between wrap-row">
                  <div className="row wrap-row">
                    <span className="tag tag-blue">{brief.category}</span>
                    <span className="tag">{brief.suggestedKind === 'long' ? '建议长文' : '建议短帖'}</span>
                    {uniqueSources.length > 0 && (
                      <span className="muted tiny brief-sources-pill">
                        <Layers size={12} />
                        {uniqueSources.join(' · ')}（{brief.sources.length} 篇）
                      </span>
                    )}
                  </div>
                  <span className="brief-heat">热度 {brief.heatScore}</span>
                </div>

                <h2 className="brief-title">{brief.title}</h2>
                <p className="brief-oneliner">{brief.oneLiner}</p>

                <div className="brief-block brief-reason">
                  <span className="brief-block-label">为什么值得写</span>
                  <p>{brief.recommendReason}</p>
                </div>

                {brief.commonViews.length > 0 && (
                  <div className="brief-block">
                    <span className="brief-block-label">大家共同在说（避免重复写）</span>
                    <ul className="brief-bullets">
                      {brief.commonViews.map((view, idx) => (
                        <li key={idx}>{view}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {brief.missingAngles.length > 0 && (
                  <div className="brief-block brief-missing">
                    <span className="brief-block-label">还没说透的切入点（点一下直接开写）</span>
                    <div className="brief-angle-list">
                      {brief.missingAngles.map((item, idx) => (
                        <div key={idx} className="brief-angle-row">
                          <p>{item.angle}</p>
                          <button
                            type="button"
                            className="button button-small button-soft-blue"
                            onClick={() => void onDraftBrief(brief, idx)}
                          >
                            用此角度写 <ArrowRight size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {brief.sources.length > 0 && (
                  <details className="brief-sources-details">
                    <summary>查看关联原文（{brief.sources.length} 篇）</summary>
                    <ul className="brief-source-links">
                      {brief.sources.map((src, idx) => (
                        <li key={`${src.url}-${idx}`}>
                          <a href={src.url} target="_blank" rel="noopener noreferrer">
                            <span className="brief-src-badge">{src.source}</span>
                            <span className="brief-src-title">{src.title}</span>
                            {src.metricLabel && <small>{src.metricLabel}</small>}
                            <ExternalLink size={12} />
                          </a>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                <div className="brief-actions between">
                  <button
                    type="button"
                    className={`button button-small button-ghost ${saved ? 'is-kept' : ''}`}
                    onClick={() => (saved ? onOpenMaterial(saved) : void onCollectBrief(brief))}
                  >
                    {saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
                    {saved ? '已存灵感' : '存为灵感'}
                  </button>
                  <button
                    type="button"
                    className="button button-small button-primary"
                    onClick={() => void onDraftBrief(brief)}
                  >
                    <FilePenLine size={14} />直接起稿
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="panel empty-state briefs-empty">
          <Lightbulb size={24} />
          <h3>「{activeTab}」本批次暂无匹配选题</h3>
          <p>可以切换「全部」查看本轮其余栏目，或者去「原始信源」里手动挑题。</p>
          <div className="row">
            <button type="button" className="button" onClick={() => setActiveTab('全部')}>看全部简报</button>
            <button type="button" className="button button-ghost" onClick={onOpenRawFeeds}>看原始信源</button>
          </div>
        </div>
      )}
    </section>
  );
}
