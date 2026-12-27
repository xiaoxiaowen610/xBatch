import { useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react';
import { Bookmark, ExternalLink, FilePenLine, ImagePlus, X } from 'lucide-react';
import { AssetImage } from './AssetImage';
import { Modal } from './Modal';
import { XLogo } from './XLogo';
import { parseXResearchUrls } from '../lib/materials';
import type { Asset, BenefitDetails, MaterialCategory, Topic, XResearchNote } from '../types';

export interface XResearchTarget {
  discoverId?: string;
  existingMaterialId?: string;
  title: string;
  body: string;
  url: string;
  source: string;
  author: string;
  category: MaterialCategory;
  topicTag: string;
  defaultQuery: string;
  assetIds: string[];
  benefit?: BenefitDetails;
  xResearch?: XResearchNote;
}

interface XResearchModalProps {
  target: XResearchTarget;
  assets: Asset[];
  topics: Topic[];
  onSaveResearch: (params: {
    target: XResearchTarget;
    note: XResearchNote;
    keptAssetIds: string[];
    newAssets: Asset[];
    topicTitle: string;
    startDraft: boolean;
  }) => Promise<void>;
  onClose: () => void;
}

export function XResearchModal({ target, assets, topics, onSaveResearch, onClose }: XResearchModalProps) {
  const [query, setQuery] = useState(() => target.xResearch?.query || target.defaultQuery || target.title);
  const [rawUrls, setRawUrls] = useState(() => (target.xResearch?.postUrls || []).join('\n'));
  const [unansweredQuestions, setUnansweredQuestions] = useState(() => target.xResearch?.unansweredQuestions || '');
  const [personalNote, setPersonalNote] = useState(() => target.xResearch?.personalNote || '');
  const [topicTitle, setTopicTitle] = useState(() => target.topicTag || '');
  const [keptAssetIds, setKeptAssetIds] = useState<string[]>(() => target.assetIds || []);
  const [newAssets, setNewAssets] = useState<Asset[]>([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const searchHref = `https://x.com/search?q=${encodeURIComponent(query.trim() || target.title)}&src=typed_query`;
  const previewAssets = [
    ...assets.filter((item) => keptAssetIds.includes(item.id)),
    ...newAssets,
  ];

  const attachFiles = (files: File[]) => {
    const allowed = files.filter((file) => /^image\/(png|jpeg|webp|gif)$/.test(file.type));
    if (!allowed.length) return setError('请选择 PNG、JPG、WebP 或 GIF 图片。');
    if (allowed.some((file) => file.size > 10 * 1024 * 1024)) return setError('单张图片请控制在 10 MB 以内。');
    if (keptAssetIds.length + newAssets.length + allowed.length > 4) return setError('每条研究记录最多保留 4 张实测截图。');
    const created = allowed.map((file): Asset => ({
      id: crypto.randomUUID(),
      draftId: '',
      blob: file,
      mimeType: file.type,
      name: file.name || `实测截图-${Date.now()}.png`,
      createdAt: new Date().toISOString(),
      synced: false,
    }));
    setNewAssets((current) => [...current, ...created]);
    setError('');
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    attachFiles(Array.from(event.target.files || []));
    event.target.value = '';
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files);
    if (files.length) {
      event.preventDefault();
      attachFiles(files);
    }
  };

  const submit = async (startDraft: boolean) => {
    const parsed = parseXResearchUrls(rawUrls);
    if (parsed.invalid.length > 0) {
      setError('请检查参考帖子链接：每行填写一条完整的 https://x.com/.../status/数字编号 地址。');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const note: XResearchNote = {
        query: query.trim() || target.defaultQuery || target.title,
        postUrls: parsed.urls,
        unansweredQuestions: unansweredQuestions.trim(),
        personalNote: personalNote.trim(),
        updatedAt: new Date().toISOString(),
      };
      await onSaveResearch({
        target,
        note,
        keptAssetIds,
        newAssets,
        topicTitle: topicTitle.trim(),
        startDraft,
      });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存研究笔记失败，请重试。');
      setSubmitting(false);
    }
  };

  return (
    <Modal title="去 X 研究" onClose={onClose} wide>
      <div className="x-research-form">
        <div className="x-research-head">
          <h3>{target.title}</h3>
          {target.url && (
            <a href={target.url} target="_blank" rel="noopener noreferrer" className="origin-link tiny">
              原文：{target.author || target.source} <ExternalLink size={12} />
            </a>
          )}
        </div>

        <label className="field">
          <span>公开搜索词（可编辑后再跳转 X 搜索）</span>
          <div className="row x-search-row">
            <input
              aria-label="公开搜索词"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <a
              href={searchHref}
              target="_blank"
              rel="noopener noreferrer"
              className="button button-black"
            >
              <XLogo />搜索
            </a>
          </div>
          <small className="muted tiny">只会把上方公开关键词带到 X 搜索，下方笔记与实测截图仅保存在你的私人工作区。</small>
        </label>

        <label className="field">
          <span>相关 X 帖子链接（每行一条，自动剥离分享参数去重）</span>
          <textarea
            rows={3}
            aria-label="相关帖子链接"
            placeholder="https://x.com/username/status/1234567890"
            value={rawUrls}
            onChange={(event) => { setRawUrls(event.target.value); setError(''); }}
          />
        </label>

        <div className="form-grid">
          <label className="field">
            <span>读者还在问什么？（未答问题）</span>
            <textarea
              rows={2}
              aria-label="读者未答问题"
              placeholder="评论区最关心的边界、报错或成本疑问…"
              value={unansweredQuestions}
              onChange={(event) => setUnansweredQuestions(event.target.value)}
            />
          </label>
          <label className="field">
            <span>归入选题（可选）</span>
            <input
              list="xresearch-topic-list"
              aria-label="研究归入选题"
              placeholder="例如：Claude Code 批量任务"
              value={topicTitle}
              onChange={(event) => setTopicTitle(event.target.value)}
            />
            <datalist id="xresearch-topic-list">
              {topics.map((topic) => <option key={topic.id} value={topic.title} />)}
            </datalist>
          </label>
        </div>

        <label className="field">
          <span>我的补充与实测记录（支持直接粘贴截图）</span>
          <textarea
            rows={3}
            aria-label="我的实测补充"
            placeholder="记录你的亲测结果、反例或准备演示的操作步骤…"
            value={personalNote}
            onChange={(event) => setPersonalNote(event.target.value)}
            onPaste={handlePaste}
          />
        </label>

        <div className="between">
          <button type="button" className="text-button" onClick={() => fileInputRef.current?.click()}>
            <ImagePlus size={16} />添加实测截图
          </button>
          <input
            ref={fileInputRef}
            className="visually-hidden"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            onChange={handleFileChange}
          />
          {previewAssets.length > 0 && <span className="muted tiny">已附 {previewAssets.length} 张截图</span>}
        </div>

        {previewAssets.length > 0 && (
          <div className="capture-thumbs">
            {previewAssets.map((asset) => (
              <div key={asset.id} className="capture-thumb">
                <AssetImage asset={asset} alt={asset.name} width={200} height={130} />
                <button
                  type="button"
                  className="asset-remove"
                  aria-label={`移除截图 ${asset.name}`}
                  onClick={() => {
                    setKeptAssetIds((curr) => curr.filter((id) => id !== asset.id));
                    setNewAssets((curr) => curr.filter((item) => item.id !== asset.id));
                  }}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        {error && <p className="form-error" role="alert">{error}</p>}

        <div className="modal-actions between">
          <button type="button" className="button button-ghost" disabled={submitting} onClick={onClose}>
            取消
          </button>
          <div className="row">
            <button
              type="button"
              className="button"
              disabled={submitting}
              onClick={() => void submit(false)}
            >
              <Bookmark size={15} />保存到灵感
            </button>
            <button
              type="button"
              className="button button-primary"
              disabled={submitting}
              onClick={() => void submit(true)}
            >
              <FilePenLine size={15} />保存并起草
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
