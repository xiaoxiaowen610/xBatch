import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, CheckSquare, FileText, Sparkles, Square } from 'lucide-react';
import { Modal } from './Modal';
import { formatDateTime } from '../lib/format';
import { collectTopicLongformItems, synthesizeEmpiricalLongform, type TopicLongformItem } from '../lib/longform';
import type { Draft, Material, Publication, Topic, TopicMaterial } from '../types';

interface TopicLongformModalProps {
  topic: Topic;
  publications: Publication[];
  drafts: Draft[];
  materials: Material[];
  topicMaterials: TopicMaterial[];
  onCreateLongform: (generated: {
    title: string;
    body: string;
    topic: string;
    assetIds: string[];
    materialIds: string[];
  }) => Promise<void>;
  onClose: () => void;
}

export function TopicLongformModal({
  topic,
  publications,
  drafts,
  materials,
  topicMaterials,
  onCreateLongform,
  onClose,
}: TopicLongformModalProps) {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [items, setItems] = useState<TopicLongformItem[]>(() =>
    collectTopicLongformItems({ topic, publications, drafts, materials, topicMaterials }),
  );
  const [selectedKeys, setSelectedKeys] = useState<string[]>(() =>
    collectTopicLongformItems({ topic, publications, drafts, materials, topicMaterials }).map((item) => item.key),
  );
  const [deduplicate, setDeduplicate] = useState(true);
  const [conclusionLead, setConclusionLead] = useState(topic.summary || '');
  const [extraQuestions, setExtraQuestions] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const next = collectTopicLongformItems({
      topic,
      publications,
      drafts,
      materials,
      topicMaterials,
      startDate,
      endDate,
    });
    setItems(next);
    setSelectedKeys((current) => {
      const valid = current.filter((key) => next.some((item) => item.key === key));
      return valid.length ? valid : next.map((item) => item.key);
    });
  }, [drafts, endDate, materials, publications, startDate, topic, topicMaterials]);

  const toggleSelect = (key: string) => {
    setSelectedKeys((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    setItems((current) => {
      const copy = [...current];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const orderedSelected = items.filter((item) => selectedKeys.includes(item.key));

  const preview = orderedSelected.length
    ? synthesizeEmpiricalLongform({
      topicTitle: topic.title,
      conclusionLead,
      extraQuestions,
      items: orderedSelected,
      deduplicate,
    })
    : null;

  const handleSubmit = async () => {
    if (!preview) {
      setError('请至少勾选一条已发短帖或同题素材。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onCreateLongform(preview);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '生成实测长文失败，请重试。');
      setBusy(false);
    }
  };

  return (
    <Modal title={`按选题汇成长文 · ${topic.title}`} onClose={onClose} wide>
      <div className="merge-research">
        <p className="modal-intro">
          汇集本选题下已发布的短帖、实测草稿、证据截图与评论追问，按「结论先行 → 目录 → 实测步骤 → 局限与清单 → 参考出处」生成长文初稿。
        </p>

        <div className="form-grid">
          <label className="field">
            <span>筛选起始日期（可选）</span>
            <input
              type="date"
              aria-label="长文筛选起始日期"
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </label>
          <label className="field">
            <span>筛选截止日期（可选）</span>
            <input
              type="date"
              aria-label="长文筛选截止日期"
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </label>
        </div>

        <div className="between wrap-row">
          <span className="eyebrow">候选短帖与实测记录 · 已选 {orderedSelected.length}/{items.length} 条</span>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={deduplicate}
              onChange={(event) => setDeduplicate(event.target.checked)}
            />
            <span>自动去重重复段落与相同出处链接</span>
          </label>
        </div>

        {items.length > 0 ? (
          <div className="longform-item-list">
            {items.map((item, index) => {
              const checked = selectedKeys.includes(item.key);
              return (
                <div key={item.key} className={`longform-item-row ${checked ? 'is-picked' : ''}`}>
                  <button
                    type="button"
                    className="icon-button compact-icon"
                    aria-label={checked ? `取消勾选 ${item.title}` : `勾选 ${item.title}`}
                    onClick={() => toggleSelect(item.key)}
                  >
                    {checked ? <CheckSquare size={17} /> : <Square size={17} />}
                  </button>
                  <div className="longform-item-copy">
                    <div className="row wrap-row">
                      <span className={`tag ${item.sourceKind === 'publication' ? 'tag-green' : 'tag-blue'}`}>
                        {item.authorOrChannel}
                      </span>
                      <strong>{item.title}</strong>
                      <small className="muted">{formatDateTime(item.date)}</small>
                    </div>
                    <p>{item.body.split('\n').slice(0, 2).join(' ') || '无正文摘要'}</p>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="icon-button compact-icon"
                      disabled={index === 0}
                      aria-label={`上移 ${item.title}`}
                      onClick={() => moveItem(index, -1)}
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button compact-icon"
                      disabled={index === items.length - 1}
                      aria-label={`下移 ${item.title}`}
                      onClick={() => moveItem(index, 1)}
                    >
                      <ArrowDown size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="merge-sources-box">
            <p className="muted small">当前日期范围内没有同题短帖或素材，可清空日期筛选查看全部记录。</p>
          </div>
        )}

        <label className="field">
          <span>一句话核心实测结论（将放在长文开头，留空则保留待补提示）</span>
          <input
            aria-label="核心实测结论"
            placeholder="例如：连续 7 天实测后，单条短帖备稿耗时从 22 分钟降到 7 分钟"
            value={conclusionLead}
            onChange={(event) => setConclusionLead(event.target.value)}
          />
        </label>

        <label className="field">
          <span>补充评论区读者问题（每行一条，自动归入「读者追问与适用局限」）</span>
          <textarea
            rows={2}
            aria-label="补充评论区读者问题"
            placeholder="例如：断网修改两次后联网会不会自己和自己冲突？"
            value={extraQuestions}
            onChange={(event) => setExtraQuestions(event.target.value)}
          />
        </label>

        {preview && (
          <div>
            <span className="eyebrow">实测长文大纲预览 · 自动带入 {preview.assetIds.length} 张配图</span>
            <div className="writing-sample">{preview.body}</div>
          </div>
        )}

        {error && <p className="form-error" role="alert">{error}</p>}

        <div className="modal-actions between">
          <button type="button" className="button button-ghost" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="button button-primary"
            disabled={busy || !orderedSelected.length}
            onClick={() => void handleSubmit()}
          >
            {busy ? <FileText size={15} /> : <Sparkles size={15} />}
            {busy ? '正在生成…' : '生成实测长文草稿'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
