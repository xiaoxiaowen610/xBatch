import { useState } from 'react';
import { ArrowRight, Check, ExternalLink, FilePenLine, FolderGit2, History, Link2, Plus, Send, Unlink } from 'lucide-react';
import { AssetImage } from './AssetImage';
import { Modal } from './Modal';
import { draftTitle } from '../lib/drafts';
import { formatDateTime } from '../lib/format';
import { benefitStatusLabel, isBenefitExpired, TOPIC_SECTIONS } from '../lib/materials';
import type { Asset, Draft, Material, Publication, Topic, TopicMaterial, TopicSection } from '../types';

interface TopicDetailModalProps {
  topic: Topic;
  allTopics: Topic[];
  materials: Material[];
  topicMaterials: TopicMaterial[];
  assets: Asset[];
  drafts: Draft[];
  publications: Publication[];
  onSaveTopic: (input: { id?: string; title: string; summary?: string }) => Promise<Topic>;
  onLinkMaterial: (topicId: string, materialId: string, section: TopicSection) => Promise<TopicMaterial>;
  onUnlinkMaterial: (topicId: string, materialId: string) => Promise<void>;
  onMergeTopic: (sourceTopicId: string, targetTopicId: string) => Promise<void>;
  onCaptureForTopic: (topicTitle: string) => void;
  onEditMaterial: (material: Material) => void;
  onDraftFromTopic: (topic: Topic, items: Material[]) => Promise<void>;
  onOpenLongform?: (topic: Topic) => void;
  onOpenDraft: (draftId: string) => void;
  onNavigateRecords: () => void;
  onClose: () => void;
  onToast: (message: string) => void;
}

export function TopicDetailModal({
  topic,
  allTopics,
  materials,
  topicMaterials,
  assets,
  drafts,
  publications,
  onSaveTopic,
  onLinkMaterial,
  onUnlinkMaterial,
  onMergeTopic,
  onCaptureForTopic,
  onEditMaterial,
  onDraftFromTopic,
  onOpenLongform,
  onOpenDraft,
  onNavigateRecords,
  onClose,
  onToast,
}: TopicDetailModalProps) {
  const [title, setTitle] = useState(topic.title);
  const [summary, setSummary] = useState(topic.summary);
  const [attachMaterialId, setAttachMaterialId] = useState('');
  const [attachSection, setAttachSection] = useState<TopicSection>('viewpoint');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

  const relations = topicMaterials.filter((rel) => rel.topicId === topic.id && !rel.deletedAt);
  const linkedMap = new Map(relations.map((rel) => [rel.materialId, rel]));
  const linkedMaterials = relations
    .map((rel) => ({ relation: rel, material: materials.find((item) => item.id === rel.materialId && !item.deletedAt) }))
    .filter((entry): entry is { relation: TopicMaterial; material: Material } => Boolean(entry.material));

  const unlinkedMaterials = materials.filter((item) => !item.deletedAt && !linkedMap.has(item.id));
  const otherTopics = allTopics.filter((item) => item.id !== topic.id && !item.deletedAt);

  const relatedPublications = publications.filter(
    (pub) => pub.topic.trim().toLowerCase() === topic.title.trim().toLowerCase(),
  );
  const relatedDrafts = drafts.filter(
    (draft) => draft.topic.trim().toLowerCase() === topic.title.trim().toLowerCase(),
  );

  const saveTopicMeta = async () => {
    if (!title.trim()) return onToast('选题名称不能为空');
    setSavingMeta(true);
    try {
      await onSaveTopic({ id: topic.id, title: title.trim(), summary: summary.trim() });
      onToast('选题说明已更新');
    } catch (reason) {
      onToast(reason instanceof Error ? reason.message : '保存选题失败');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleAttachExisting = async () => {
    if (!attachMaterialId) return;
    await onLinkMaterial(topic.id, attachMaterialId, attachSection);
    setAttachMaterialId('');
    onToast('已关联素材到当前选题');
  };

  const handleMerge = async () => {
    if (!mergeTargetId) return;
    const target = otherTopics.find((item) => item.id === mergeTargetId);
    if (!target) return;
    await onMergeTopic(topic.id, target.id);
    onToast(`已合并入选题「${target.title}」`);
    onClose();
  };

  const draftableMaterials = linkedMaterials
    .map((entry) => entry.material)
    .filter((item) => !isBenefitExpired(item));

  return (
    <Modal title="选题详情" onClose={onClose} wide>
      <div className="topic-detail">
        <div className="topic-meta-editor">
          <div className="form-grid">
            <label className="field">
              <span>选题名称</span>
              <input
                aria-label="选题名称"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label className="field">
              <span>核心关注点 / 假设备注</span>
              <input
                aria-label="核心关注点"
                placeholder="例如：本周对比并行批处理与手工改文件的时间差"
                value={summary}
                onChange={(event) => setSummary(event.target.value)}
              />
            </label>
          </div>
          <div className="topic-meta-actions between">
            <span className="muted tiny">
              共 {linkedMaterials.length} 条素材 · {relatedDrafts.length} 份草稿 · {relatedPublications.length} 条已发记录
            </span>
            <div className="row">
              <button
                type="button"
                className="button button-small"
                onClick={() => {
                  onClose();
                  onCaptureForTopic(title.trim() || topic.title);
                }}
              >
                <Plus size={14} />补一条素材
              </button>
              <button
                type="button"
                className="button button-small"
                disabled={savingMeta}
                onClick={() => void saveTopicMeta()}
              >
                <Check size={14} />保存名称
              </button>
            </div>
          </div>
        </div>

        <div className="topic-sections">
          {TOPIC_SECTIONS.map((sec) => {
            const entries = linkedMaterials.filter((entry) => entry.relation.section === sec.id);
            return (
              <section key={sec.id} className="topic-section-card">
                <div className="between topic-section-head">
                  <div>
                    <h3>{sec.label}</h3>
                    <small className="muted">{sec.hint}</small>
                  </div>
                  <span className="tag">{entries.length}</span>
                </div>
                {entries.length > 0 ? (
                  <div className="topic-material-list">
                    {entries.map(({ relation, material }) => {
                      const thumbs = assets.filter((asset) => material.assetIds.includes(asset.id));
                      const benefitFlag = benefitStatusLabel(material);
                      return (
                        <article key={relation.id} className="topic-material-item">
                          <div className="between topic-material-top">
                            <div className="row wrap-row">
                              <span className="tag tag-blue">{material.author || material.source || '随手记'}</span>
                              {material.url && (
                                <a
                                  href={material.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="origin-link tiny"
                                >
                                  查看出处 <ExternalLink size={12} />
                                </a>
                              )}
                              {benefitFlag && <span className="tag tag-warn">{benefitFlag}</span>}
                            </div>
                            <div className="row">
                              <select
                                aria-label={`调整 ${material.title} 的分区`}
                                className="compact-select"
                                value={relation.section}
                                onChange={(event) => {
                                  void onLinkMaterial(topic.id, material.id, event.target.value as TopicSection);
                                }}
                              >
                                {TOPIC_SECTIONS.map((opt) => (
                                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className="icon-button compact-icon"
                                title="编辑或核验素材"
                                aria-label={`编辑 ${material.title}`}
                                onClick={() => {
                                  onClose();
                                  onEditMaterial(material);
                                }}
                              >
                                <FilePenLine size={15} />
                              </button>
                              <button
                                type="button"
                                className="icon-button compact-icon"
                                title="从当前选题移出（保留原素材）"
                                aria-label={`移出 ${material.title}`}
                                onClick={() => void onUnlinkMaterial(topic.id, material.id).then(() => onToast('已从选题移出，素材仍保留在灵感库'))}
                              >
                                <Unlink size={15} />
                              </button>
                            </div>
                          </div>
                          <strong>{material.title}</strong>
                          {material.body && <p>{material.body}</p>}
                          {material.xResearch?.unansweredQuestions && (
                            <p className="topic-subnote">未答问题：{material.xResearch.unansweredQuestions}</p>
                          )}
                          {material.xResearch?.personalNote && (
                            <p className="topic-subnote">研究补充：{material.xResearch.personalNote}</p>
                          )}
                          {thumbs.length > 0 && (
                            <div className="capture-thumbs">
                              {thumbs.map((asset) => (
                                <div key={asset.id} className="capture-thumb">
                                  <AssetImage asset={asset} alt={material.title} width={180} height={110} />
                                </div>
                              ))}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <p className="topic-empty-note">暂无{sec.label}，可从下方关联或点击「补一条素材」录入。</p>
                )}
              </section>
            );
          })}

          <section className="topic-section-card">
            <div className="between topic-section-head">
              <div>
                <h3>已发作品与同题草稿</h3>
                <small className="muted">自动汇总所属选题一致的草稿与历史发布快照</small>
              </div>
              <span className="tag tag-green">{relatedPublications.length + relatedDrafts.length}</span>
            </div>
            {relatedPublications.length > 0 || relatedDrafts.length > 0 ? (
              <div className="topic-works-list">
                {relatedPublications.map((pub) => (
                  <button
                    key={pub.id}
                    type="button"
                    className="topic-work-row"
                    onClick={() => {
                      onClose();
                      onNavigateRecords();
                    }}
                  >
                    <History size={15} />
                    <span>{draftTitle(pub)}</span>
                    <small className="muted">已发布 · {formatDateTime(pub.publishedAt)}</small>
                  </button>
                ))}
                {relatedDrafts.map((draft) => (
                  <button
                    key={draft.id}
                    type="button"
                    className="topic-work-row"
                    onClick={() => {
                      onClose();
                      onOpenDraft(draft.id);
                    }}
                  >
                    <Send size={15} />
                    <span>{draftTitle(draft)}</span>
                    <small className="muted">{draft.status === 'ready' ? '已就绪' : '草稿'} · {draft.body.length} 字</small>
                  </button>
                ))}
              </div>
            ) : (
              <p className="topic-empty-note">还没有同题草稿或已发布作品，可直接在右下角基于当前素材起草。</p>
            )}
          </section>
        </div>

        {(unlinkedMaterials.length > 0 || otherTopics.length > 0) && (
          <div className="topic-link-tools">
            {unlinkedMaterials.length > 0 && (
              <div className="topic-tool-row">
                <Link2 size={15} />
                <select
                  aria-label="选择要关联的已有素材"
                  value={attachMaterialId}
                  onChange={(event) => setAttachMaterialId(event.target.value)}
                >
                  <option value="">关联灵感库中的已有素材（一份素材可归入多个选题）…</option>
                  {unlinkedMaterials.map((item) => (
                    <option key={item.id} value={item.id}>{item.title}</option>
                  ))}
                </select>
                <select
                  aria-label="关联到的分区"
                  className="compact-select"
                  value={attachSection}
                  onChange={(event) => setAttachSection(event.target.value as TopicSection)}
                >
                  {TOPIC_SECTIONS.map((sec) => (
                    <option key={sec.id} value={sec.id}>{sec.label}</option>
                  ))}
                </select>
                <button type="button" className="button button-small" disabled={!attachMaterialId} onClick={() => void handleAttachExisting()}>
                  关联
                </button>
              </div>
            )}
            {otherTopics.length > 0 && (
              <div className="topic-tool-row">
                <FolderGit2 size={15} />
                <select
                  aria-label="合并到另一个选题"
                  value={mergeTargetId}
                  onChange={(event) => setMergeTargetId(event.target.value)}
                >
                  <option value="">将本选题的全部素材合并入另一选题…</option>
                  {otherTopics.map((other) => (
                    <option key={other.id} value={other.id}>{other.title}</option>
                  ))}
                </select>
                <button type="button" className="button button-small" disabled={!mergeTargetId} onClick={() => void handleMerge()}>
                  合并选题
                </button>
              </div>
            )}
          </div>
        )}

        <div className="modal-actions between">
          <button type="button" className="button button-ghost" onClick={onClose}>
            关闭
          </button>
          <div className="row">
            {onOpenLongform && (draftableMaterials.length > 0 || relatedPublications.length > 0 || relatedDrafts.length > 0) && (
              <button
                type="button"
                className="button"
                onClick={() => {
                  onClose();
                  onOpenLongform({ ...topic, title: title.trim() || topic.title, summary: summary.trim() });
                }}
              >
                汇成长文
              </button>
            )}
            <button
              type="button"
              className="button button-primary"
              disabled={!draftableMaterials.length}
              onClick={() => {
                void onDraftFromTopic({ ...topic, title: title.trim() || topic.title }, draftableMaterials);
              }}
            >
              从此选题起草（{draftableMaterials.length} 条素材）
              <ArrowRight size={15} />
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
