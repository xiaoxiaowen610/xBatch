import { useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react';
import { AlertTriangle, Check, ExternalLink, Gift, ImagePlus, Link2, X } from 'lucide-react';
import { AssetImage } from './AssetImage';
import { Modal } from './Modal';
import { formatDateTime } from '../lib/format';
import { PasteButton, useCaptureText } from './CaptureNote';
import { xPostId } from '../lib/fxTwitter';
import {
  extractUrlsFromText,
  inferSourceFromUrl,
  MATERIAL_CATEGORIES,
  normalizeMaterialUrl,
  TOPIC_SECTIONS,
} from '../lib/materials';
import type { Asset, BenefitDetails, Material, MaterialCategory, Topic, TopicSection } from '../types';

export interface QuickCaptureSaveInput {
  input: Omit<Material, 'id' | 'normalizedUrl' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: string };
  additions: Asset[];
  options: { topicTitle?: string; section?: TopicSection };
}

interface QuickCaptureModalProps {
  mode?: 'capture' | 'import';
  owner: string;
  onExtract: (items: Material[]) => void;
  onWrite?: (body: string, images: Asset[], topic: string) => Promise<void>;
  initialMaterial?: Material | null;
  defaultTopicTitle?: string;
  assets: Asset[];
  topics: Topic[];
  onSave: (
    input: QuickCaptureSaveInput['input'],
    additions?: Asset[],
    options?: QuickCaptureSaveInput['options'],
  ) => Promise<{ material: Material; duplicated: boolean }>;
  onOpenExisting?: (material: Material) => void;
  onClose: () => void;
  onToast: (message: string) => void;
}

export function QuickCaptureModal({
  mode = 'capture',
  owner, onExtract, onWrite,
  initialMaterial = null,
  defaultTopicTitle = '',
  assets,
  topics,
  onSave,
  onOpenExisting,
  onClose,
  onToast,
}: QuickCaptureModalProps) {
  const editing = Boolean(initialMaterial?.id);
  const key = JSON.stringify(['xbatch.capture', owner, mode, defaultTopicTitle, initialMaterial?.id, initialMaterial?.updatedAt]);
  const [text, setText, clearText] = useCaptureText(key, initialMaterial ? [initialMaterial.title, initialMaterial.body].filter(Boolean).join('\n') : '');
  const [explicitUrl, setExplicitUrl, clearUrl] = useCaptureText(key + '.url', initialMaterial?.url || '');
  const [extraction, setExtraction, clearExtraction] = useCaptureText(key + '.extract', 'yes');
  const extractX = extraction === 'yes';
  const clearDraft = () => { clearText(); clearUrl(); clearExtraction(); };
  const [category, setCategory] = useState<MaterialCategory>(() => initialMaterial?.category || (mode === 'import' ? 'link' : 'idea'));
  const [topicTitle, setTopicTitle] = useState(() => initialMaterial?.topicTag || defaultTopicTitle);
  const [section, setSection] = useState<TopicSection>('viewpoint');
  const [keptAssetIds, setKeptAssetIds] = useState<string[]>(() => initialMaterial?.assetIds || []);
  const [newAssets, setNewAssets] = useState<Asset[]>([]);
  const [isBenefit, setIsBenefit] = useState(() => initialMaterial?.category === 'benefit' || Boolean(initialMaterial?.benefit));
  const [officialUrl, setOfficialUrl] = useState(() => initialMaterial?.benefit?.officialUrl || initialMaterial?.url || '');
  const [regionAccount, setRegionAccount] = useState(() => initialMaterial?.benefit?.regionAccount || '');
  const [costRenewal, setCostRenewal] = useState(() => initialMaterial?.benefit?.costRenewal || '');
  const [claimLimit, setClaimLimit] = useState(() => initialMaterial?.benefit?.claimLimit || '');
  const [expiresAt, setExpiresAt] = useState(() => initialMaterial?.benefit?.expiresAt || '');
  const [reverified, setReverified] = useState(false);
  const [verified, setVerified] = useState(() => Boolean(initialMaterial?.benefit?.verifiedAt));
  const [error, setError] = useState('');
  const [duplicateHit, setDuplicateHit] = useState<Material | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const extracted = extractUrlsFromText(text.trim());
  const urlList = explicitUrl.trim()
    ? [explicitUrl.trim(), ...extracted.urls.filter(u => u !== explicitUrl.trim())]
    : extracted.urls;
  const postIds = editing ? [] : [...new Set(urlList.map(xPostId).filter(id => id !== undefined))];

  const allPreviewAssets = [
    ...assets.filter((item) => keptAssetIds.includes(item.id)),
    ...newAssets,
  ];

  const attachFiles = (files: File[]) => {
    const allowed = files.filter((file) => /^image\/(png|jpeg|webp|gif)$/.test(file.type));
    if (!allowed.length) return setError('请选择 PNG、JPG、WebP 或 GIF 图片。');
    if (allowed.some((file) => file.size > 10 * 1024 * 1024)) return setError('单张图片请控制在 10 MB 以内。');
    if (keptAssetIds.length + newAssets.length + allowed.length > 4) return setError('每条素材最多保留 4 张截图。');
    const created = allowed.map((file): Asset => ({
      id: crypto.randomUUID(),
      draftId: '',
      blob: file,
      mimeType: file.type,
      name: file.name || `灵感截图-${Date.now()}.png`,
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

  const removeAsset = (id: string) => {
    setKeptAssetIds((current) => current.filter((item) => item !== id));
    setNewAssets((current) => current.filter((item) => item.id !== id));
  };

  const buildBenefit = (fallbackUrl: string): BenefitDetails | undefined => {
    if (!isBenefit && category !== 'benefit') return undefined;
    const prevVerifiedAt = initialMaterial?.benefit?.verifiedAt || '';
    return {
      officialUrl: officialUrl.trim() || fallbackUrl.trim(),
      regionAccount: regionAccount.trim(),
      costRenewal: costRenewal.trim(),
      claimLimit: claimLimit.trim(),
      verifiedAt: verified ? (!reverified && prevVerifiedAt || new Date().toISOString()) : '',
      expiresAt: expiresAt.trim(),
    };
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const rawText = text.trim();
    const trimmedUrl = explicitUrl.trim();
    const totalAssetIds = [...keptAssetIds, ...newAssets.map((item) => item.id)];

    if (!rawText && !trimmedUrl && !totalAssetIds.length) {
      return setError('请先输入想法、粘贴链接或添加截图。');
    }

    const effectiveBenefit = isBenefit || category === 'benefit';
    if (effectiveBenefit && verified) {
      const candidateOfficial = officialUrl.trim() || trimmedUrl || extractUrlsFromText(rawText).urls[0] || '';
      if (!normalizeMaterialUrl(candidateOfficial)) {
        return setError('勾选「已核对官方条款」前，请填写有效的 https:// 官方链接。');
      }
      if (!regionAccount.trim() && !costRenewal.trim() && !claimLimit.trim()) {
        return setError('完成核实前，请至少填写适用地区/账号、费用续费或领取限制中的一项。');
      }
    }

    setSubmitting(true);
    setError('');
    setDuplicateHit(null);

    try {
      if (editing && initialMaterial) {
        const lines = rawText ? rawText.split('\n') : [];
        const title = lines[0]?.trim() || trimmedUrl || '图片灵感';
        const body = lines.slice(1).join('\n').trim();
        const finalCategory: MaterialCategory = effectiveBenefit ? 'benefit' : category;
        const result = await onSave(
          {
            id: initialMaterial.id,
            discoverId: initialMaterial.discoverId,
            title,
            body,
            url: trimmedUrl,
            source: initialMaterial.source || inferSourceFromUrl(trimmedUrl),
            author: initialMaterial.author || '',
            category: finalCategory,
            topicTag: topicTitle.trim(),
            assetIds: totalAssetIds,
            benefit: buildBenefit(trimmedUrl),
            xResearch: initialMaterial.xResearch,
            createdAt: initialMaterial.createdAt,
          },
          newAssets,
          { topicTitle: topicTitle.trim(), section },
        );
        if (result.duplicated) {
          setDuplicateHit(result.material);
          setError(`该链接已收录在「${result.material.title}」中，已保留原笔记。`);
          setSubmitting(false);
          return;
        }
        clearDraft();
        onToast('素材修改已保存');
        onClose();
        return;
      }

      const noteLines = extracted.noteLines;
      const targets = urlList.length ? urlList : [''];
      let savedCount = 0;
      const duplicates: Material[] = [];
      const pending: Material[] = [];

      for (let index = 0; index < targets.length; index += 1) {
        const url = targets[index];
        const id = xPostId(url);
        const firstLine = noteLines[0] || '';
        const restBody = noteLines.slice(1).join('\n');
        const title = targets.length > 1
          ? (firstLine ? `${firstLine}（来源 ${index + 1}）` : url)
          : (firstLine || url || '图片灵感');
        const body = targets.length > 1 && firstLine
          ? [firstLine, restBody].filter(Boolean).join('\n')
          : restBody;
        const finalCategory: MaterialCategory = effectiveBenefit
          ? 'benefit'
          : category !== 'idea'
            ? category
            : url
              ? 'link'
              : 'idea';

        const result = await onSave(
          {
            title,
            body,
            url,
            source: inferSourceFromUrl(url),
            author: '',
            category: finalCategory,
            topicTag: topicTitle.trim(),
            assetIds: index === 0 ? totalAssetIds : [],
            benefit: buildBenefit(url),
          },
          index === 0 ? newAssets : [],
          { topicTitle: topicTitle.trim(), section },
        );
        if (result.duplicated) duplicates.push(result.material);
        else {
          savedCount += 1;
          if (id && extractX) pending.push(result.material);
        }
      }

      if (savedCount === 0 && duplicates.length > 0) {
        setDuplicateHit(duplicates[0]);
        setError(`已收录相同链接「${duplicates[0].title}」，已有个人笔记已完整保留。`);
        setSubmitting(false);
        return;
      }

      const suffix = duplicates.length ? `，已跳过 ${duplicates.length} 条重复链接并保留原笔记` : '';
      clearDraft();
      onToast(`已存入 ${savedCount} 条灵感${topicTitle.trim() ? `并归入「${topicTitle.trim()}」` : '（收件箱）'}${suffix}`);
      if (pending.length) onExtract(pending);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败，请检查本机存储后重试。');
      setSubmitting(false);
    }
  };

  return (
    <Modal title={editing ? '编辑与核验素材' : mode === 'import' ? '导入选题链接' : '快速记录灵感'}
      onClose={() => { if (!submitting) onClose(); }} wide footer={
        <>
          {error && (
            <div className="duplicate-alert" role="alert">
              <AlertTriangle size={16} />
              <span>{error}</span>
              {duplicateHit && onOpenExisting && (
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => {
                    onClose();
                    onOpenExisting(duplicateHit);
                  }}
                >
                  <ExternalLink size={14} />查看已有记录
                </button>
              )}
            </div>
          )}
          <div className="modal-actions">
            {!editing && !isBenefit && category !== 'benefit' && onWrite && <button type="button" className="text-button write-now" disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                try {
                  await onWrite(text.trim(), newAssets, topicTitle.trim());
                  clearDraft();
                  onClose();
                } catch { setSubmitting(false); setError('创建草稿失败，内容已保留。'); }
              }}>写草稿</button>}
            <button type="button" className="button button-ghost" disabled={submitting} onClick={() => {
              clearDraft();
              onClose();
            }}>取消</button>
            <button type="button" className="button button-primary" disabled={submitting} onClick={() => void handleSubmit()}>
              <Check size={16} />
              {submitting ? '正在保存' : editing ? '保存修改' : '存入灵感'}
            </button>
          </div>
        </>
      }>
      <div className="capture-form">
        <label className="field">
          <span>{mode === 'import' ? '粘贴一个或多个链接，可附一句个人判断' : '写想法、贴链接或粘贴截图'}</span>
          <textarea
            rows={4}
            data-focus
            aria-label="想法和链接"
            disabled={submitting}
            placeholder={mode === 'import' ? 'https://github.com/... 或每行一条链接，也可在首行写下关注点' : '写下一句话、读者问题，或每行粘贴一个链接…'}
            value={text}
            onChange={(event) => { setText(event.target.value); setError(''); }}
            onPaste={handlePaste}
          />
        </label>

        {editing && (
          <label className="field">
            <span>原始链接（解析失败也会保留原地址）</span>
            <div className="input-with-icon">
              <Link2 size={16} />
              <input
                type="url"
                aria-label="原始链接"
                disabled={submitting}
                placeholder="https://..."
                value={explicitUrl}
                onChange={(event) => { setExplicitUrl(event.target.value); setError(''); }}
              />
            </div>
          </label>
        )}

        {postIds.length > 0 && (
          <label className="inline-check">
            <input type="checkbox" checked={extractX} disabled={submitting} onChange={e => setExtraction(e.target.checked ? 'yes' : 'no')} />
            <span>保存后在后台用 FxTwitter 提取 X 正文和互动数据（仅发送新帖 ID，不发送笔记）</span>
          </label>
        )}

        <div className="capture-attach-bar between">
          <PasteButton onPaste={value => { setText([text.trimEnd(), value].filter(Boolean).join('\n')); setError(''); }} onError={setError} />
          <button type="button" className="text-button" onClick={() => fileInputRef.current?.click()}>
            <ImagePlus size={16} />添加截图（最多 4 张）
          </button>
          <input
            ref={fileInputRef}
            className="visually-hidden"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            onChange={handleFileChange}
          />
        </div>

        {allPreviewAssets.length > 0 && (
          <div className="capture-thumbs">
            {allPreviewAssets.map((asset) => (
              <div key={asset.id} className="capture-thumb">
                <AssetImage asset={asset} alt={asset.name} width={220} height={140} />
                <button
                  type="button"
                  className="asset-remove"
                  aria-label={`移除截图 ${asset.name}`}
                  onClick={() => removeAsset(asset.id)}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        <details className="capture-more" open={editing || !!defaultTopicTitle}>
          <summary>归类与核验（可选）</summary>
          <div className="capture-form">
            <div className="capture-category-pills" role="group" aria-label="素材类型">
              {MATERIAL_CATEGORIES.map((item) => {
                const active = (isBenefit ? 'benefit' : category) === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`chip-button ${active ? 'is-active' : ''}`}
                    onClick={() => {
                      setCategory(item.id);
                      setIsBenefit(item.id === 'benefit');
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <div className="form-grid">
              <label className="field">
                <span>归入选题（留空默认进收件箱）</span>
                <input
                  list="xbatch-topic-options"
                  aria-label="归入选题"
                  placeholder="例如：Claude Code 批量重构实测"
                  value={topicTitle}
                  onChange={(event) => setTopicTitle(event.target.value)}
                />
                <datalist id="xbatch-topic-options">
                  {topics.map((topic) => <option key={topic.id} value={topic.title} />)}
                </datalist>
              </label>
              <label className="field">
                <span>在选题中的分区</span>
                <select
                  aria-label="选题分区"
                  value={section}
                  onChange={(event) => setSection(event.target.value as TopicSection)}
                >
                  {TOPIC_SECTIONS.map((item) => (
                    <option key={item.id} value={item.id}>{item.label}</option>
                  ))}
                </select>
              </label>
            </div>

            <label className="inline-check">
              <input
                type="checkbox"
                checked={isBenefit}
                onChange={(event) => {
                  setIsBenefit(event.target.checked);
                  if (event.target.checked) setCategory('benefit');
                  else if (category === 'benefit') setCategory('link');
                }}
              />
              <Gift size={15} />
              <span>这是一条福利资源（需补充官方条款与到期核验）</span>
            </label>

            {isBenefit && (
              <div className="benefit-box">
                <div className="form-grid">
                  <label className="field">
                    <span>官方链接</span>
                    <input
                      type="url"
                      aria-label="官方链接"
                      placeholder="https://..."
                      value={officialUrl}
                      onChange={(event) => setOfficialUrl(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>到期日期（未知可留空）</span>
                    <input
                      type="date"
                      aria-label="到期日期"
                      value={expiresAt}
                      onChange={(event) => {
                        setExpiresAt(event.target.value);
                      }}
                    />
                  </label>
                </div>
                <div className="form-grid">
                  <label className="field">
                    <span>适用地区与账号要求</span>
                    <input
                      aria-label="适用地区与账号要求"
                      placeholder="如：全球账号 / 需教育邮箱或新注册用户"
                      value={regionAccount}
                      onChange={(event) => setRegionAccount(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>费用或续费条件</span>
                    <input
                      aria-label="费用或续费条件"
                      placeholder="如：首月免费，到期自动按 $20/月续费"
                      value={costRenewal}
                      onChange={(event) => setCostRenewal(event.target.value)}
                    />
                  </label>
                </div>
                <label className="field">
                  <span>领取限制</span>
                  <input
                    aria-label="领取限制"
                    placeholder="如：每账号限领 1 次，需绑定信用卡验证"
                    value={claimLimit}
                    onChange={(event) => setClaimLimit(event.target.value)}
                  />
                </label>
                <div className="between benefit-verify-row">
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={verified}
                      onChange={(event) => { setVerified(event.target.checked); setReverified(event.target.checked); }}
                    />
                    <span>已亲自核对官方条款</span>
                  </label>
                  <span className="muted tiny">
                    {initialMaterial?.benefit?.verifiedAt
                      ? `上次核验：${formatDateTime(initialMaterial.benefit.verifiedAt)}`
                      : !expiresAt
                        ? '到期时间未知时将标注待复核'
                        : '核验后才建议排入发布'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </details>
      </div>
    </Modal>
  );
}
