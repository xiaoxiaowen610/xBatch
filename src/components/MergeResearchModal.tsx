import { useState } from 'react';
import { AlertTriangle, ArrowRight, ExternalLink, FolderPlus, Sparkles } from 'lucide-react';
import { Modal } from './Modal';
import { benefitStatusLabel, TOPIC_SECTIONS } from '../lib/materials';
import type { BenefitDetails, Material, MaterialCategory, TopicSection, XResearchNote } from '../types';

export interface MergeableSourceItem {
  key: string;
  discoverId?: string;
  existingMaterialId?: string;
  title: string;
  body: string;
  url: string;
  source: string;
  author: string;
  category: MaterialCategory;
  topicTag: string;
  assetIds: string[];
  benefit?: BenefitDetails;
  xResearch?: XResearchNote;
  article?: Material['article'];
  relatedSources?: Material['relatedSources'];
}

interface MergeResearchModalProps {
  items: MergeableSourceItem[];
  onOpenAi?: (params: { items: MergeableSourceItem[]; topicTitle: string; personalAddition: string }) => void;
  onSaveAsTopic: (params: {
    topicTitle: string;
    personalAddition: string;
    section: TopicSection;
    items: MergeableSourceItem[];
  }) => Promise<void>;
  onMergeAndDraft: (params: {
    topicTitle: string;
    personalAddition: string;
    section: TopicSection;
    items: MergeableSourceItem[];
  }) => Promise<void>;
  onClose: () => void;
}

export function MergeResearchModal({ items, onSaveAsTopic, onMergeAndDraft, onOpenAi, onClose }: MergeResearchModalProps) {
  const [topicTitle, setTopicTitle] = useState(() => items[0]?.topicTag || items[0]?.title || '');
  const [personalAddition, setPersonalAddition] = useState('');
  const [common, setCommon] = useState('');
  const [difference, setDifference] = useState('');
  const [section, setSection] = useState<TopicSection>('viewpoint');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const distinctSources = new Set(items.map((item) => (item.author || item.source || '随手记').toLowerCase()));
  const singleSourceWarning = items.length >= 2 && distinctSources.size < items.length;
  const sharedTag = items[0]?.topicTag && items.every((item) => item.topicTag === items[0].topicTag) ? items[0].topicTag : '';

  const submit = async (mode: 'topic' | 'draft' | 'ai') => {
    if (!topicTitle.trim()) {
      setError('请先填写合并后的选题名称。');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const payload = {
        topicTitle: topicTitle.trim(),
        personalAddition: [
          common.trim() && `共同点\n${common.trim()}`,
          difference.trim() && `分歧与待核实之处\n${difference.trim()}`,
          personalAddition.trim(),
        ].filter(Boolean).join('\n\n'),
        section,
        items,
      };
      if (mode === 'ai') onOpenAi?.(payload);
      else if (mode === 'topic') await onSaveAsTopic(payload);
      else await onMergeAndDraft(payload);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '合并保存失败，请重试。');
      setSubmitting(false);
    }
  };

  return (
    <Modal title={`合并研究 · ${items.length} 条素材`} onClose={onClose} wide>
      <div className="merge-research">
        <div className="form-grid">
          <label className="field">
            <span>合并入选题</span>
            <input
              aria-label="合并选题名称"
              placeholder="给这组素材定一个选题名称"
              value={topicTitle}
              onChange={(event) => { setTopicTitle(event.target.value); setError(''); }}
            />
          </label>
          <label className="field">
            <span>默认归入分区</span>
            <select
              aria-label="默认归入分区"
              value={section}
              onChange={(event) => setSection(event.target.value as TopicSection)}
            >
              {TOPIC_SECTIONS.map((sec) => (
                <option key={sec.id} value={sec.id}>{sec.label}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="merge-sources-box">
          <span className="eyebrow">同题多源并列核对 · {distinctSources.size} 个署名或来源</span>
          {items.map((item) => (
            <div key={item.key} className="merge-source-item">
              <div className="between">
                <strong>{item.title}</strong>
                <span className="tag">{item.author || item.source || '随手记'}</span>
              </div>
              {item.body && <p>{item.body}</p>}
              {item.url && (
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="origin-link tiny">
                  {item.url} <ExternalLink size={12} />
                </a>
              )}
            </div>
          ))}
        </div>

        <table className="writing-compare">
          <caption>{sharedTag ? `共同主题 · ${sharedTag}` : '逐条对照'} · 需手动核对结论</caption>
          <thead><tr><th>来源</th><th>未答问题</th><th>缺失信息与待核实事实</th></tr></thead>
          <tbody>{items.map((item, index) => {
            const checks = [
              !item.url && !item.xResearch?.postUrls.length && '缺原文链接',
              !item.assetIds.length && !item.xResearch?.personalNote.trim() && '待补个人实测',
              item.body.match(/\d+(?:\.\d+)?\s*(?:%|％|倍|秒|分钟|美元|元|条)/)?.[0],
              benefitStatusLabel(item),
            ].filter(Boolean);
            return <tr key={item.key}>
              <th scope="row">{index + 1} · {item.author || item.source || '随手记'}</th>
              <td>{item.xResearch?.unansweredQuestions.trim() || '未记录'}</td>
              <td>{checks.join(' · ') || '核对原文与实测'}</td>
            </tr>;
          })}</tbody>
        </table>
        <div className="form-grid">
          <label className="field">共同点<textarea rows={2} value={common} onChange={(e) => setCommon(e.target.value)} placeholder="不同来源都确认了什么？" /></label>
          <label className="field">分歧与待核实之处<textarea rows={2} value={difference} onChange={(e) => setDifference(e.target.value)} placeholder="哪些条件不同，如何验证？" /></label>
        </div>

        {singleSourceWarning && (
          <div className="merge-caution">
            <AlertTriangle size={15} />
            <span>部分素材来自同一来源或作者，起草前请核对一手官方出处，避免把互相转述当作多方验证。</span>
          </div>
        )}

        <label className="field">
          <span>我的假设、实测结论或待答问题（将一并带入选题与初稿）</span>
          <textarea
            rows={3}
            aria-label="我的补充"
            placeholder="补充你自己的实测数据、失败条件、或者准备重点回答的读者问题…"
            value={personalAddition}
            onChange={(event) => setPersonalAddition(event.target.value)}
          />
        </label>

        {error && <p className="form-error" role="alert">{error}</p>}

        <div className="modal-actions between">
          <button type="button" className="button button-ghost" disabled={submitting} onClick={onClose}>
            取消
          </button>
          <div className="row">
            {onOpenAi && (
              <button type="button" className="button" disabled={submitting} onClick={() => void submit('ai')}>
                <Sparkles size={15} />AI 起稿
              </button>
            )}
            <button
              type="button"
              className="button"
              disabled={submitting}
              onClick={() => void submit('topic')}
            >
              <FolderPlus size={15} />存为选题
            </button>
            <button
              type="button"
              className="button button-primary"
              disabled={submitting}
              onClick={() => void submit('draft')}
            >
              合并起草
              <ArrowRight size={15} />
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
