import { ReviewPanel, StatsForm, type ReviewProps } from '../components/ReviewPanel';
import { dateKey } from '../lib/planner';
import { useState } from 'react';
import { Check, ChevronRight, Clock3, ExternalLink, FileText, History, Link2 } from 'lucide-react';
import { AssetDownload } from '../components/AssetDownload';
import { AssetImage } from '../components/AssetImage';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { formatDateTime } from '../lib/format';
import { draftTitle, validatePostUrl } from '../lib/drafts';
import type { Asset, Publication, SyncOperation } from '../types';

interface RecordsPageProps extends ReviewProps {
  publications: Publication[];
  assets: Asset[];
  outbox: SyncOperation[];
  onUpdateUrl: (publication: Publication, url: string) => Promise<void>;
  onToast: (message: string) => void;
}

function RecordDetail({ publication, assets, pending, onUpdateUrl, onClose, onToast }: { publication: Publication; assets: Asset[]; pending: boolean; onUpdateUrl: RecordsPageProps['onUpdateUrl']; onClose: () => void; onToast: (message: string) => void }) {
  const [url, setUrl] = useState(publication.postUrl);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const images = assets.filter((asset) => publication.assetIds.includes(asset.id));
  const save = async () => {
    if (!validatePostUrl(url.trim())) return setError('请输入有效的 X 原帖链接，需包含 /status/ 数字编号。');
    setSaving(true);
    try {
      await onUpdateUrl(publication, url.trim());
      onToast('原帖链接已保存');
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败，请重试。');
      setSaving(false);
    }
  };
  return <Modal title="发布记录" onClose={onClose} wide><div className="record-detail"><div className="row"><span className={`tag ${pending ? 'tag-warn' : 'tag-green'}`}>{pending ? <Clock3 size={13} /> : <Check size={13} />}{pending ? '待云端核对' : '已确认主帖'}</span><span className="muted small">X · {formatDateTime(publication.publishedAt)}</span></div><h2>{draftTitle(publication)}</h2><p className="record-body">{publication.body}</p>{images.length > 0 && <div className="record-images">{images.map((asset, index) => <div className="record-asset" key={asset.id}><AssetImage asset={asset} alt="发布时的原始配图" /><AssetDownload asset={asset} label={images.length > 1 ? `保存原图 ${index + 1}` : '保存原图'} /></div>)}</div>}<label className="field"><span>原帖链接</span><div className="input-with-icon"><Link2 size={16} /><input type="url" value={url} onChange={(event) => { setUrl(event.target.value); setError(''); }} placeholder="https://x.com/.../status/..." /></div>{error && <span className="field-error" role="alert">{error}</span>}</label><div className="record-snapshot-note">正文和配图是发布时的独立快照，后续修改草稿不会改变这里。</div><div className="modal-actions between"><button className="button" onClick={onClose}>返回</button><div className="row">{publication.postUrl && <a className="button" href={publication.postUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />查看原帖</a>}<button className="button button-primary" disabled={saving} onClick={() => void save()}>{saving ? '正在保存' : '保存链接'}</button></div></div></div></Modal>;
}

export function RecordsPage({ publications, assets, outbox, onUpdateUrl, onToast, ...review }: RecordsPageProps) {
  const [stats, setStats] = useState<{ day: string; publication?: Publication }>();
  const [selected, setSelected] = useState<Publication | null>(null);
  const isPending = (publication: Publication) => publication.synced === false || outbox.some((operation) => operation.entity === 'publication' && operation.publication.intentId === publication.intentId);
  const confirmed = publications.filter((publication) => !isPending(publication)).length;
  const today = review.day;
  const todayCount = publications.filter((publication) => !isPending(publication) && dateKey(new Date(publication.publishedAt), review.plan.timeZone) === today).length;
  return <><PageHeader title="记录" description="实际发出的版本，都留在这里"><button className="button button-primary" onClick={() => setStats({ day: today })}>记数据</button></PageHeader>
    <section className="record-summary"><div><span className="eyebrow">已确认主帖</span><strong>{confirmed}</strong><small>明确确认后才计数</small></div><div><span className="eyebrow">今日主帖</span><strong>{todayCount}</strong><small>保底目标 {review.plan.minimum} 条</small></div><div><span className="eyebrow">待云端核对</span><strong>{publications.filter(isPending).length}</strong><small>恢复网络后自动重试</small></div></section>
    <ReviewPanel {...review} publications={publications} onPick={(day) => setStats({ day })} />
    {stats && <StatsForm {...review} {...stats} onClose={() => setStats(undefined)} onToast={onToast} />}
    <section className="panel records-panel"><div className="section-head between"><div><span className="eyebrow">发布历史</span><h2>正文、配图和原帖链接</h2></div><History size={18} /></div>{publications.length ? <div className="record-list">{publications.map((publication) => {
      const images = assets.filter((asset) => publication.assetIds.includes(asset.id));
      return <div className="record-row-wrap" key={publication.id}><button className="record-row" onClick={() => setSelected(publication)}>{images[0] ? <AssetImage asset={images[0]} alt="" className="record-thumb" width={112} height={84} /> : <span className="record-file"><FileText size={20} /></span>}<span className="record-row-copy"><strong>{draftTitle(publication)}</strong><span>{formatDateTime(publication.publishedAt)} · X · {publication.kind === 'long' ? '长文' : '短帖'}</span><small>{publication.postUrl ? '已关联原帖' : '待补原帖链接'}</small></span><span className={`tag ${isPending(publication) ? 'tag-warn' : 'tag-green'}`}>{isPending(publication) ? '待核对' : '已确认'}</span><ChevronRight size={17} /></button>
        <button className="button button-small" onClick={() => setStats({ day: today, publication })}>单帖复盘</button></div>;
    })}</div> : <div className="empty-state"><History size={26} /><h3>第一条发布记录，等你确认</h3><p>复制和打开 X 都不会计数。实际发出后，回到「今天」确认。</p></div>}</section>
    {selected && <RecordDetail key={selected.id} publication={publications.find((item) => item.id === selected.id) || selected} assets={assets} pending={isPending(selected)} onUpdateUrl={onUpdateUrl} onClose={() => setSelected(null)} onToast={onToast} />}
  </>;
}
