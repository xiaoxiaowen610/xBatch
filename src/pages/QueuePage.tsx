import { useState } from 'react';
import { ArrowUpRight, Check, Copy, FilePenLine, FileText, Plus } from 'lucide-react';
import { PostLink } from '../components/PostActions';
import { PageHeader } from '../components/PageHeader';
import { SchedulePanel, usePlanner, type PlannerProps } from '../components/SchedulePanel';
import { draftTitle } from '../lib/drafts';
import { clock, dateKey } from '../lib/planner';
import type { Draft } from '../types';

const filters = ['全部', '已就绪', '已排期', '待实测', '待完善', '已发布'] as const;

interface QueuePageProps extends PlannerProps {
  onOpenX?: (draft: Draft) => void | false;
  onCopy: (draft: Draft) => void;
  onConfirm: (draft: Draft) => void;
  onCombine: (drafts: Draft[]) => Promise<void>;
}

export function QueuePage(props: QueuePageProps) {
  const { plan, drafts, onNew, onEdit, onConfirm, onCopy, onOpenX, onActive, onCombine } = props;
  const [filter, setFilter] = useState<typeof filters[number]>('全部');
  const [selected, setSelected] = useState<string[]>([]);
  const [combining, setCombining] = useState(false);
  const board = usePlanner(props, true);
  const { inventory, published, problem, now, scheduled, busy, save } = board;
  const slots = new Map(scheduled.map((s) => [s.draftId, s]));
  const available = new Set(inventory.map((d) => d.id));
  const testing = new Set(plan.testing || []);
  const status = (draft: Draft) => published.has(draft.id) ? '已发布' : slots.has(draft.id) ? '已排期'
    : available.has(draft.id) ? '已就绪' : testing.has(draft.id) ? '待实测' : '待完善';
  const rows = drafts.filter((draft) => filter === '全部' || status(draft) === filter);
  const chosen = selected.map((id) => board.draftById.get(id)).filter((d): d is Draft => !!d);

  const combine = async () => {
    setCombining(true);
    board.setError('');
    try { await onCombine(chosen); }
    catch (reason) { board.setError(reason instanceof Error ? reason.message : '未能合成长文，请重试。'); }
    finally { setCombining(false); }
  };

  return <>
    <PageHeader title="待发布" description={`${inventory.length} 条可用`}><button className="button button-primary" onClick={onNew}><Plus size={16} />新建创作</button></PageHeader>
    <div className="work-grid plan-queue">
      <section className="panel queue-panel">
        <div className="queue-toolbar"><div className="tab-bar" role="tablist" aria-label="稿件状态">
          {filters.map((label) => <button key={label} role="tab" aria-selected={filter === label} className={filter === label ? 'selected' : ''} onClick={() => setFilter(label)}>{label}</button>)}
        </div></div>
        {selected.length ? <div className="plan-selected">
          <button className="text-button" onClick={() => setSelected([])}>取消选择 · {selected.length}</button>
          <button className="button button-small" disabled={combining || chosen.length < 2 || chosen.length !== selected.length || chosen.some((d) => d.kind !== 'short' || !d.body.trim())} onClick={() => void combine()}>合成长文</button>
          <button className="button button-small button-primary" disabled={busy || selected.some((id) => !available.has(id))} onClick={() => board.open({ kind: 'batch' })}>排到明天</button>
        </div> : <p className="plan-hint">按顺序勾选就绪稿可批量排期，选择两条以上短帖可合成长文。</p>}
        <div className="queue-list">{rows.map((draft) => {
          const id = draft.id;
          const posted = published.has(id);
          const slot = slots.get(id);
          const ready = available.has(id);
          const issue = !posted && draft.status === 'ready' && problem(id, slot?.at || now.toISOString());
          const order = selected.indexOf(id);
          return <article className="queue-row" key={id}>
            <label className="plan-check">
              <input type="checkbox" aria-label={`选择 ${draftTitle(draft)}`} checked={order >= 0}
                onChange={() => setSelected(order >= 0 ? selected.filter((v) => v !== id) : [...selected, id])} />
              {order >= 0 && <span>{order + 1}</span>}
            </label>
            <div className="queue-copy">
              <button className="queue-title" onClick={() => onEdit(id)}>{draftTitle(draft)}</button>
              <p>{draft.body.trim().split('\n').slice(0, 2).join(' ') || '还没有正文'}</p>
              <div className="row">
                <span className={`tag ${posted ? 'tag-green' : ready || slot ? 'tag-blue' : ''}`}>{posted && <Check size={13} />}{status(draft)}</span>
                {slot && <span className="muted tiny">{dateKey(new Date(slot.at), plan.timeZone).slice(5)} · {clock(slot.at, plan.timeZone)}</span>}
                <span className="muted tiny">{draft.kind === 'long' ? '长文' : '短帖'} · {draft.body.length} 字</span>
                {issue ? <span className="tag tag-warn">{issue}</span> : !posted && board.expiresAt[id] && <span className="tag tag-warn">{board.expiresAt[id].slice(0, 10)} 到期</span>}
                {draft.queuedRevision < draft.localRevision && <span className="muted tiny">本机有修改</span>}
              </div>
            </div>
            <div className="queue-actions">
              {ready && !board.nextSlot && <button className="button button-small" title="设为今天下一条" onClick={() => onActive(id)}><ArrowUpRight size={15} />下一条</button>}
              {!posted && !slot && !ready && <button className="text-button" disabled={busy} onClick={() => {
                if (testing.has(id)) testing.delete(id);
                else testing.add(id);
                void save({ ...plan, testing: [...testing] });
              }}>{testing.has(id) ? '移到待完善' : '标为待实测'}</button>}
              {slot && <button className="text-button" onClick={() => board.open({ kind: 'pick', at: slot.at, assigned: id })}>调整排期</button>}
              <button className="icon-button" title="复制正文" aria-label={`复制 ${draftTitle(draft)}`} onClick={() => onCopy(draft)}><Copy size={17} /></button>
              <button className="icon-button" title="继续编辑" aria-label={`编辑 ${draftTitle(draft)}`} onClick={() => onEdit(id)}><FilePenLine size={17} /></button>
              {!posted && draft.status === 'ready' && !issue && <>
                <button className="button button-small" onClick={() => onConfirm(draft)}>标记已发布</button>
                {onOpenX && <PostLink draft={draft} onOpenX={onOpenX} />}
              </>}
            </div>
          </article>;
        })}</div>
        {!rows.length && <div className="empty-state"><FileText size={25} /><h3>这里还没有稿件</h3><p>切换状态查看，或者写下一条新的实测。</p><button className="button" onClick={onNew}>新建创作</button></div>}
      </section>
      <SchedulePanel board={board} selected={selected} onApplied={() => setSelected([])} />
    </div>
  </>;
}

