import { useState } from 'react';
import { ArrowUpRight, Check, Copy, FilePenLine, FileText, Plus, Send } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { draftTitle } from '../lib/drafts';
import type { Draft, Publication } from '../types';

type Filter = 'all' | 'ready' | 'draft' | 'published';

interface QueuePageProps {
  drafts: Draft[];
  publications: Publication[];
  onNew: () => void;
  onEdit: (id: string) => void;
  onCopy: (draft: Draft) => void;
  onConfirm: (draft: Draft) => void;
  onActive: (id: string) => void;
}

export function QueuePage({ drafts, publications, onNew, onEdit, onCopy, onConfirm, onActive }: QueuePageProps) {
  const [filter, setFilter] = useState<Filter>('all');
  const publicationFor = (id: string) => publications.find((item) => item.draftId === id);
  const rows = drafts.filter((draft) => filter === 'all' || filter === 'published' && publicationFor(draft.id) || filter !== 'published' && draft.status === filter && !publicationFor(draft.id));

  return <><PageHeader title="待发布" description={`${drafts.filter((draft) => draft.status === 'ready' && !publicationFor(draft.id)).length} 条就绪`}><button className="button button-primary" onClick={onNew}><Plus size={16} />新建创作</button></PageHeader>
    <section className="panel queue-panel"><div className="queue-toolbar between"><div className="tab-bar" role="tablist" aria-label="稿件状态">{([['all', '全部'], ['ready', '已就绪'], ['draft', '草稿'], ['published', '已发布']] as const).map(([id, label]) => <button key={id} role="tab" aria-selected={filter === id} className={filter === id ? 'selected' : ''} onClick={() => setFilter(id)}>{label}</button>)}</div><span className="muted small">{rows.length} 份稿件</span></div>
      <div className="queue-list">{rows.map((draft) => {
        const publication = publicationFor(draft.id);
        return <article className="queue-row" key={draft.id}><span className={`draft-icon ${draft.status === 'ready' ? 'ready' : ''}`}>{publication ? <Check size={19} /> : draft.status === 'ready' ? <Send size={19} /> : <FileText size={19} />}</span><div className="queue-copy"><button className="queue-title" onClick={() => onEdit(draft.id)}>{draftTitle(draft)}</button><p>{draft.body.trim().split('\n').slice(0, 2).join(' ') || '还没有正文'}</p><div className="row"><span className={`tag ${publication ? 'tag-green' : draft.status === 'ready' ? 'tag-blue' : ''}`}>{publication ? '已发布' : draft.status === 'ready' ? '已就绪' : '草稿'}</span><span className="muted tiny">{draft.kind === 'long' ? '长文' : '短帖'} · {draft.body.length} 字</span>{draft.queuedRevision < draft.localRevision && <span className="muted tiny">本机有修改</span>}</div></div><div className="queue-actions">{!publication && draft.status === 'ready' && <button className="button button-small" title="设为今天下一条" onClick={() => onActive(draft.id)}><ArrowUpRight size={15} />下一条</button>}<button className="icon-button" title="复制正文" aria-label={`复制 ${draftTitle(draft)}`} onClick={() => onCopy(draft)}><Copy size={17} /></button><button className="icon-button" title="继续编辑" aria-label={`编辑 ${draftTitle(draft)}`} onClick={() => onEdit(draft.id)}><FilePenLine size={17} /></button>{!publication && draft.status === 'ready' && <button className="button button-primary button-small" onClick={() => onConfirm(draft)}>确认发布</button>}</div></article>;
      })}</div>{!rows.length && <div className="empty-state"><FileText size={25} /><h3>这里还没有稿件</h3><p>切换状态查看，或者写下一条新的实测。</p><button className="button" onClick={onNew}>新建创作</button></div>}
    </section>
  </>;
}
