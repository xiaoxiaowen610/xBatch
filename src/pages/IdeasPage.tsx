import { useMemo, useState } from 'react';
import {
  BookOpen,
  Box,
  CheckSquare,
  ExternalLink,
  FilePenLine,
  FolderOpen,
  Gift,
  Layers,
  Lightbulb,
  Link2,
  Plus,
  Scale,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
} from 'lucide-react';
import { AssetImage } from '../components/AssetImage';
import { PageHeader } from '../components/PageHeader';
import { XLogo } from '../components/XLogo';
import { draftTitle } from '../lib/drafts';
import { formatDateTime } from '../lib/format';
import { benefitStatusLabel, getBenefitStatus, TOPIC_SECTIONS } from '../lib/materials';
import type { Asset, Draft, Material, MaterialCategory, Publication, Topic, TopicMaterial } from '../types';

type IdeasTab = 'all' | 'inbox' | 'idea' | 'link' | 'benefit' | 'topics';

interface IdeasPageProps {
  materials: Material[];
  topics: Topic[];
  topicMaterials: TopicMaterial[];
  assets: Asset[];
  drafts: Draft[];
  publications: Publication[];
  onQuickCapture: (topicTitle?: string) => void;
  onEditMaterial: (material: Material) => void;
  onDeleteMaterial: (materialId: string) => Promise<void>;
  onOpenTopic: (topic: Topic) => void;
  onCreateTopic: () => void;
  onOpenXResearch: (material: Material) => void;
  onDraftFromMaterial: (material: Material) => Promise<void>;
  onDraftFromTopic: (topic: Topic, items: Material[]) => Promise<void>;
  onOpenLongform?: (topic: Topic) => void;
  onOpenMerge: (items: Material[]) => void;
  onOpenTopicResearch?: (params: { topicTitle: string; items: Material[] }) => void;
  onOpenAi?: (items: Material[]) => void;
  onExtractArticle?: (material: Material, preview?: boolean) => void;
  onToast: (message: string) => void;
}

const TABS: { id: IdeasTab; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'inbox', label: '收件箱' },
  { id: 'idea', label: '想法' },
  { id: 'link', label: '链接' },
  { id: 'benefit', label: '福利' },
  { id: 'topics', label: '选题' },
];

function categoryStyle(category: MaterialCategory) {
  switch (category) {
    case 'opensource':
      return { label: '开源', tone: 'token-blue', Icon: Box };
    case 'benefit':
      return { label: '福利', tone: 'token-orange', Icon: Gift };
    case 'tutorial':
      return { label: '教程', tone: 'token-green', Icon: BookOpen };
    case 'prompt':
      return { label: '提示词', tone: 'token-violet', Icon: Sparkles };
    case 'link':
      return { label: '链接', tone: 'token-blue', Icon: Link2 };
    default:
      return { label: '想法', tone: 'token-violet', Icon: Lightbulb };
  }
}

export function IdeasPage({
  materials,
  topics,
  topicMaterials,
  assets,
  drafts,
  publications,
  onQuickCapture,
  onEditMaterial,
  onDeleteMaterial,
  onOpenTopic,
  onCreateTopic,
  onOpenXResearch,
  onDraftFromMaterial,
  onDraftFromTopic,
  onOpenLongform,
  onOpenMerge,
  onOpenTopicResearch,
  onOpenAi,
  onExtractArticle,
  onToast,
}: IdeasPageProps) {
  const [tab, setTab] = useState<IdeasTab>('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [benefitFilter, setBenefitFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const activeRelations = useMemo(
    () => topicMaterials.filter((rel) => !rel.deletedAt),
    [topicMaterials],
  );

  const topicsByMaterial = useMemo(() => {
    const map = new Map<string, Topic[]>();
    const topicById = new Map(topics.map((item) => [item.id, item]));
    for (const rel of activeRelations) {
      const topic = topicById.get(rel.topicId);
      if (!topic || topic.deletedAt) continue;
      const list = map.get(rel.materialId) || [];
      list.push(topic);
      map.set(rel.materialId, list);
    }
    return map;
  }, [activeRelations, topics]);

  const sources = useMemo(
    () => [...new Set(materials.map((item) => item.source).filter(Boolean))],
    [materials],
  );

  const filteredMaterials = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return materials.filter((item) => {
      const linkedTopics = topicsByMaterial.get(item.id) || [];
      if (tab === 'inbox' && (linkedTopics.length > 0 || item.topicTag.trim())) return false;
      if (tab === 'idea' && item.category !== 'idea') return false;
      if (tab === 'link' && !item.url) return false;
      if (tab === 'benefit' && item.category !== 'benefit' && !item.benefit) return false;
      if (sourceFilter && item.source !== sourceFilter) return false;
      if (benefitFilter) {
        const status = getBenefitStatus(item.benefit);
        if (benefitFilter === 'unverified' && status !== 'unverified' && status !== 'unknown_expiry') return false;
        if (benefitFilter === 'expiring' && status !== 'expiring_soon') return false;
        if (benefitFilter === 'expired' && status !== 'expired') return false;
      }
      if (q) {
        const post = item.article?.xPost;
        const haystack = [item.title, item.body, item.topicTag, item.author, item.source, item.url,
          post?.authorName, post && '@' + post.handle, post && item.article?.markdown]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [benefitFilter, keyword, materials, sourceFilter, tab, topicsByMaterial]);

  const filteredTopics = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return topics.filter((topic) => !q || `${topic.title} ${topic.summary}`.toLowerCase().includes(q));
  }, [keyword, topics]);

  const toggleSelect = (id: string) => {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  const selectedMaterials = selectedIds
    .map((id) => materials.find((item) => item.id === id))
    .filter((item): item is Material => Boolean(item));

  const inboxCount = materials.filter(
    (item) => !(topicsByMaterial.get(item.id)?.length) && !item.topicTag.trim(),
  ).length;

  return (
    <>
      <PageHeader
        title="灵感"
        description={`${materials.length} 条素材 · ${topics.length} 个选题 · 收件箱 ${inboxCount} 条`}
      >
        <button type="button" className="button desktop-action" onClick={onCreateTopic}>
          <FolderOpen size={16} />新建选题
        </button>
        <button type="button" className="button button-primary" onClick={() => onQuickCapture()}>
          <Plus size={16} />记灵感
        </button>
      </PageHeader>

      <section className="ideas-wrap">
        <div className="ideas-toolbar between">
          <div className="ideas-tabs" role="tablist" aria-label="灵感分类">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={tab === item.id ? 'is-active' : ''}
                onClick={() => setTab(item.id)}
              >
                {item.label}
                {item.id === 'topics' && topics.length > 0 ? ` (${topics.length})` : ''}
              </button>
            ))}
          </div>
          <div className="row">
            <button
              type="button"
              className={`button button-small ${filterOpen || keyword || sourceFilter || benefitFilter ? 'is-accent' : ''}`}
              onClick={() => setFilterOpen((open) => !open)}
            >
              <SlidersHorizontal size={15} />
              筛选{keyword || sourceFilter || benefitFilter ? ' ·' : ''}
            </button>
          </div>
        </div>

        {filterOpen && (
          <div className="ideas-filters panel">
            <input
              aria-label="搜索灵感内容"
              placeholder="搜索标题、笔记、作者或链接…"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
            <select
              aria-label="按来源筛选"
              value={sourceFilter}
              onChange={(event) => setSourceFilter(event.target.value)}
            >
              <option value="">全部来源</option>
              {sources.map((src) => (
                <option key={src} value={src}>{src}</option>
              ))}
            </select>
            <select
              aria-label="按福利状态筛选"
              value={benefitFilter}
              onChange={(event) => setBenefitFilter(event.target.value)}
            >
              <option value="">全部核验状态</option>
              <option value="unverified">福利待核实 / 到期未知</option>
              <option value="expiring">临期（3 天内到期）</option>
              <option value="expired">已过期</option>
            </select>
            {(keyword || sourceFilter || benefitFilter) && (
              <button
                type="button"
                className="button button-small"
                onClick={() => {
                  setKeyword('');
                  setSourceFilter('');
                  setBenefitFilter('');
                }}
              >
                重置
              </button>
            )}
          </div>
        )}

        {tab !== 'topics' && (
          <div className={`ideas-summary between wrap-row ${selectedIds.length ? 'is-picked' : ''}`}>
            <span>
              {selectedIds.length
                ? `已勾选 ${selectedIds.length} 条素材`
                : `${TABS.find((item) => item.id === tab)?.label || '灵感'} · ${filteredMaterials.length} 条`}
            </span>
            <div className="row wrap-row">
              {selectedIds.length > 0 && (
                <button type="button" className="button button-small button-ghost" onClick={() => setSelectedIds([])}>
                  取消选择
                </button>
              )}
              <button
                type="button"
                className={`button button-small ${selectedMaterials.length >= 2 ? 'button-primary' : ''}`}
                onClick={() => {
                  if (selectedMaterials.length < 2) {
                    onToast('请先勾选至少 2 条素材再进入合并研究');
                    return;
                  }
                  onOpenMerge(selectedMaterials);
                }}
              >
                <Layers size={15} />合并研究
              </button>
              {onOpenTopicResearch && (
                <button
                  type="button"
                  className="button button-small"
                  onClick={() =>
                    onOpenTopicResearch({
                      topicTitle: selectedMaterials[0]?.topicTag || keyword.trim(),
                      items: selectedMaterials,
                    })
                  }
                >
                  <Scale size={15} />同题研究
                </button>
              )}
              {onOpenAi && (
                <button type="button" className="button button-small" onClick={() => onOpenAi(selectedMaterials)}>
                  <Sparkles size={15} />{selectedMaterials.length ? 'AI 起稿' : '回导 AI 结果'}
                </button>
              )}
            </div>
          </div>
        )}

        {tab === 'topics' ? (
          filteredTopics.length > 0 ? (
            <div className="ideas-grid">
              {filteredTopics.map((topic) => {
                const rels = activeRelations.filter((rel) => rel.topicId === topic.id);
                const topicItems = rels
                  .map((rel) => materials.find((item) => item.id === rel.materialId))
                  .filter((item): item is Material => Boolean(item));
                const worksCount = drafts.filter((d) => d.topic.trim().toLowerCase() === topic.title.trim().toLowerCase()).length
                  + publications.filter((p) => p.topic.trim().toLowerCase() === topic.title.trim().toLowerCase()).length;

                return (
                  <article key={topic.id} className="panel topic-card">
                    <div className="between">
                      <span className="material-token token-blue">
                        <FolderOpen size={14} />选题工作夹
                      </span>
                      <span className="muted tiny">{formatDateTime(topic.updatedAt)}</span>
                    </div>
                    <button type="button" className="material-open" onClick={() => onOpenTopic(topic)}>
                      <strong>{topic.title}</strong>
                      <span>{topic.summary || '点击查看他人观点、我的假设、实测证据、读者问题与同题作品'}</span>
                    </button>
                    <div className="topic-partition-pills">
                      {TOPIC_SECTIONS.map((sec) => {
                        const count = rels.filter((rel) => rel.section === sec.id).length;
                        return (
                          <span key={sec.id} className="tag">
                            {sec.label} {count}
                          </span>
                        );
                      })}
                      <span className="tag tag-green">作品 {worksCount}</span>
                    </div>
                    <div className="material-card-actions">
                      <button type="button" className="button button-small button-ghost" onClick={() => onQuickCapture(topic.title)}>
                        <Plus size={14} />补素材
                      </button>
                      <button type="button" className="button button-small" onClick={() => onOpenTopic(topic)}>
                        查看分区
                      </button>
                      {onOpenTopicResearch && (
                        <button
                          type="button"
                          className="button button-small"
                          onClick={() => onOpenTopicResearch({ topicTitle: topic.title, items: topicItems })}
                        >
                          同题研究
                        </button>
                      )}
                      {onOpenLongform && (topicItems.length > 0 || worksCount > 0) && (
                        <button
                          type="button"
                          className="button button-small"
                          onClick={() => onOpenLongform(topic)}
                        >
                          汇成长文
                        </button>
                      )}
                      <button
                        type="button"
                        className="button button-small button-primary"
                        disabled={!topicItems.length}
                        onClick={() => void onDraftFromTopic(topic, topicItems)}
                      >
                        <SquarePen size={14} />起草
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="panel empty-state">
              <FolderOpen size={28} />
              <h3>还没有建立选题</h3>
              <p>勾选多条灵感点击「合并研究」，或者新建选题，把他人观点、实测截图和读者追问归到一起。</p>
              <button type="button" className="button button-primary" onClick={onCreateTopic}>
                新建第一个选题
              </button>
            </div>
          )
        ) : filteredMaterials.length > 0 ? (
          <div className="ideas-grid">
            {filteredMaterials.map((material) => {
              const selected = selectedIds.includes(material.id);
              const { label, tone, Icon } = categoryStyle(material.category);
              const linkedTopics = topicsByMaterial.get(material.id) || [];
              const benefitFlag = benefitStatusLabel(material);
              const benefitStatus = getBenefitStatus(material.benefit);
              const thumbs = assets.filter((asset) => material.assetIds.includes(asset.id));
              const xCount = material.xResearch?.postUrls.length || 0;
              const post = material.article?.xPost;
              const last = post?.samples.at(-1);

              return (
                <article key={material.id} className={`panel material-card ${selected ? 'is-selected' : ''}`}>
                  <button
                    type="button"
                    className="material-check"
                    aria-pressed={selected}
                    aria-label={`选择 ${material.title}`}
                    onClick={() => toggleSelect(material.id)}
                  >
                    {selected ? <CheckSquare size={19} /> : <Square size={19} />}
                  </button>

                  <div className="material-meta">
                    <span className={`material-token ${tone}`}>
                      <Icon size={13} />{label}
                    </span>
                    {material.url && onExtractArticle ? (
                      <button className="origin-link" type="button" onClick={() => onExtractArticle(material, true)}>
                        {material.author || material.source || '查看原文'} <BookOpen size={12} />
                      </button>
                    ) : material.url ? (
                      <a
                        href={material.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="origin-link"
                      >
                        {material.author || material.source}
                        <ExternalLink size={12} />
                      </a>
                    ) : (
                      <span>{material.source || '随手记'}</span>
                    )}
                    <span className="muted">{formatDateTime(material.updatedAt)}</span>
                    {benefitFlag && (
                      <span className={`tag ${benefitStatus === 'valid' ? 'tag-green' : 'tag-warn'}`}>
                        {benefitFlag}
                      </span>
                    )}
                  </div>

                  <button type="button" className="material-open" onClick={() => onEditMaterial(material)}>
                    <strong>{material.title}</strong>
                    <span>{material.body || (post && material.article?.markdown) || material.url || '点击补充个人判断、实测结果或出处'}</span>
                  </button>

                  {post && (
                    <div className="row wrap-row muted tiny">
                      {material.author !== '@' + post.handle && <span>原帖 @{post.handle}</span>}
                      <span>浏览 {last?.views?.toLocaleString('zh-CN') ?? '—'}</span>
                      <span>点赞 {last?.likes?.toLocaleString('zh-CN') ?? '—'}</span>
                      <span>{post.samples.length} 次采样</span>
                    </div>
                  )}

                  {(linkedTopics.length > 0 || material.topicTag || xCount > 0) && (
                    <div className="material-tags-row">
                      {linkedTopics.map((topic) => (
                        <button
                          key={topic.id}
                          type="button"
                          className="topic-link-pill"
                          onClick={() => onOpenTopic(topic)}
                        >
                          # {topic.title}
                        </button>
                      ))}
                      {!linkedTopics.length && material.topicTag && (
                        <span className="tag"># {material.topicTag}</span>
                      )}
                      {xCount > 0 && <span className="tag tag-blue">X 研究 · {xCount} 帖</span>}
                    </div>
                  )}

                  {thumbs.length > 0 && (
                    <div className="material-thumbs">
                      {thumbs.slice(0, 2).map((asset) => (
                        <AssetImage key={asset.id} asset={asset} alt={material.title} className="material-thumb-img" width={260} height={150} />
                      ))}
                    </div>
                  )}

                  <div className="material-card-actions">
                    <button
                      type="button"
                      className="icon-button compact-icon"
                      title="删除这条素材"
                      aria-label={`删除 ${material.title}`}
                      onClick={() => {
                        const affected = drafts.filter((draft) => draft.materialIds?.includes(material.id)
                          && !publications.some((pub) => pub.draftId === draft.id));
                        if (affected.length) {
                          const titles = affected.slice(0, 3).map((draft) => `「${draftTitle(draft)}」`).join('、');
                          onToast(`${titles}${affected.length > 3 ? '等' : ''}共 ${affected.length} 篇未发稿仍在引用，已保留该素材。`);
                          return;
                        }
                        void onDeleteMaterial(material.id).then(() => {
                          setSelectedIds((curr) => curr.filter((id) => id !== material.id));
                          onToast('素材已移除');
                        });
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                    {onExtractArticle && /^https?:\/\//i.test(material.url) && (
                      <button type="button" className="button button-small button-ghost" onClick={() => onExtractArticle(material)}>
                        <BookOpen size={14} />{material.article ? '查看正文' : '提取正文'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button-small button-ghost"
                      onClick={() => onOpenXResearch(material)}
                    >
                      <XLogo />
                      {xCount > 0 ? '研究笔记' : '去 X 研究'}
                    </button>
                    <button
                      type="button"
                      className="button button-small button-ghost"
                      onClick={() => onEditMaterial(material)}
                    >
                      <FilePenLine size={14} />
                      {benefitStatus === 'unverified' || benefitStatus === 'expired' ? '核实' : '编辑'}
                    </button>
                    <button
                      type="button"
                      className="button button-small"
                      onClick={() => void onDraftFromMaterial(material)}
                    >
                      <SquarePen size={14} />起草
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="panel empty-state">
            <Lightbulb size={28} />
            <h3>{materials.length ? '没有符合筛选条件的素材' : '随手收下第一条灵感'}</h3>
            <p>
              {materials.length
                ? '可以重置筛选条件，或切换到「全部」查看已有记录。'
                : '看到有意思的链接、读者追问或一张实测截图，随时记进收件箱；晚上备稿时再合并成稿。'}
            </p>
            {materials.length ? (
              <button
                type="button"
                className="button"
                onClick={() => {
                  setTab('all');
                  setKeyword('');
                  setSourceFilter('');
                  setBenefitFilter('');
                }}
              >
                查看全部素材
              </button>
            ) : (
              <button type="button" className="button button-primary" onClick={() => onQuickCapture()}>
                <Plus size={16} />记下第一条灵感
              </button>
            )}
          </div>
        )}
      </section>
    </>
  );
}
