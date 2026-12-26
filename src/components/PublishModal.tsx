import { useState } from 'react';
import { Check, Clock3 } from 'lucide-react';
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
  onHold: (hold: PublishHold) => Promise<void>;
  onConfirm: (draft: Draft, body: string, url: string, publishedAt: string, intentId: string) => Promise<Publication>;
}

export function PublishModal({ draft, assets, intentId, initialHold, onClose, onHold, onConfirm }: PublishModalProps) {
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

  return <Modal title="确认发布记录" onClose={onClose} wide><div className="publish-form"><p className="modal-intro">请核对实际发出的内容。这里只保存记录，不会调用 X API 或再次发帖。</p><label className="field"><span>实际正文</span><textarea rows={8} value={body} onChange={(event) => setBody(event.target.value)} /></label>{images.length > 0 && <div><span className="field-label">将随记录保存的配图 · {images.length}</span><div className="publish-assets">{images.map((asset) => <AssetImage key={asset.id} asset={asset} alt="待确认发布配图" width={240} height={160} />)}</div></div>}<div className="form-grid"><label className="field"><span>原帖链接（可稍后补）</span><input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://x.com/.../status/..." /></label><label className="field"><span>实际发布时间</span><input type="datetime-local" value={publishedAt} onChange={(event) => setPublishedAt(event.target.value)} /></label></div>{error && <p className="form-error" role="alert">{error}</p>}<div className="modal-actions between"><button className="button button-ghost" disabled={submitting} onClick={onClose}>取消</button><div className="row"><button className="button" disabled={submitting} onClick={() => { setSubmitting(true); void onHold({ intentId, draftId: draft.id, body, postUrl: url.trim(), publishedAt }).then(onClose).catch((reason: unknown) => { setError(reason instanceof Error ? reason.message : '暂存失败'); setSubmitting(false); }); }}><Clock3 size={15} />暂存核对</button><button className="button button-primary" disabled={submitting} onClick={() => void submit()}><Check size={16} />{submitting ? '正在保存' : '确认已发布'}</button></div></div></div></Modal>;
}
