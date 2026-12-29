import { useState } from 'react';
import { Check, Clock3 } from 'lucide-react';
import { PasteButton } from './CaptureNote';
import { Modal } from './Modal';
import { AssetImage } from './AssetImage';
import { dateTimeLocalValue } from '../lib/format';
import { fullText, plainText, validatePostUrl } from '../lib/drafts';
import type { Asset, Draft, Publication, PublishHold } from '../types';

interface PublishModalProps {
  draft: Draft;
  assets: Asset[];
  intentId: string;
  initialHold?: PublishHold | null;
  onClose: () => void;
  onEdit?: () => void;
  onHold: (hold: PublishHold) => Promise<void>;
  onConfirm: (draft: Draft, body: string, url: string, publishedAt: string, intentId: string) => Promise<Publication>;
}

export function PublishModal({ draft, assets, intentId, initialHold, onClose, onEdit, onHold, onConfirm }: PublishModalProps) {
  const [body, setBody] = useState(() => initialHold?.body ?? plainText(fullText(draft)));
  const [url, setUrl] = useState(() => initialHold?.postUrl ?? '');
  const [publishedAt, setPublishedAt] = useState(() => initialHold?.publishedAt || dateTimeLocalValue());
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const images = assets.filter((asset) => draft.assetIds.includes(asset.id));

  const submit = async () => {
    if (!body.trim()) return setError('实际正文不能为空。');
    if (!publishedAt || Number.isNaN(new Date(publishedAt).getTime())) return setError('请填写有效的发布时间。');
    if (new Date(publishedAt).getTime() > Date.now() + 5 * 60_000) return setError('发布时间晚于当前时间，请确认是否已经发出。');
    if (!validatePostUrl(url.trim())) return setError('原帖链接需包含 /status/ 数字编号，也可以留空稍后补。');
    setSubmitting(true);
    setError('');
    try { await onConfirm(draft, body.trim(), url.trim(), publishedAt, intentId); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '保存发布记录失败，请重试。'); setSubmitting(false); }
  };

  const hold = async () => {
    setSubmitting(true);
    try {
      await onHold({ intentId, draftId: draft.id, body, postUrl: url.trim(), publishedAt });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '暂存失败');
      setSubmitting(false);
    }
  };

  return <Modal title="确认发布记录" onClose={() => { if (!submitting) onClose(); }} wide footer={
    <>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions between publish-actions">
        <button className="button button-ghost" disabled={submitting} onClick={onEdit || onClose}>{onEdit ? '继续编辑' : '取消'}</button>
        <div className="row">
          <button className="button" disabled={submitting} onClick={() => void hold()}><Clock3 size={15} />暂存核对</button>
          <button className="button button-primary" disabled={submitting} onClick={() => void submit()}>
            <Check size={16} />{submitting ? '正在保存' : '确认已发布'}
          </button>
        </div>
      </div>
    </>
  }>
    <div className="publish-form">
      <p className="modal-intro">{onEdit ? '这条在 X 发出了吗？发出后再确认，没发可以继续编辑。' : '请在 X 发出后确认。这里只保存记录，不会再次发帖。'}</p>
      <div className="form-grid">
        <div className="field">
          <div className="between">
            <label htmlFor="publication-url">原帖链接（可稍后补）</label>
            <PasteButton onPaste={value => { setUrl(value); setError(''); }} onError={setError} />
          </div>
          <input id="publication-url" type="url" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://x.com/.../status/..." />
        </div>
        <label className="field"><span>实际发布时间</span>
          <input type="datetime-local" value={publishedAt} onChange={event => setPublishedAt(event.target.value)} />
        </label>
      </div>
      <label className="field"><span>实际正文</span>
        <textarea rows={3} value={body} onChange={event => setBody(event.target.value)} />
      </label>
      {images.length > 0 && <div>
        <span className="field-label">将随记录保存的配图 · {images.length}</span>
        <div className="publish-assets">{images.map(asset => <AssetImage key={asset.id} asset={asset} alt="待确认发布配图" width={240} height={160} />)}</div>
      </div>}
    </div>
  </Modal>;
}
