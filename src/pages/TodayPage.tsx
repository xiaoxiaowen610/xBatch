import { ArrowRight, Check, ChevronRight, FileText, Lightbulb, PenLine, Plus, Send, Zap } from 'lucide-react';
import { AssetDownload } from '../components/AssetDownload';
import { AssetImage } from '../components/AssetImage';
import { PageHeader } from '../components/PageHeader';
import { PostActions } from '../components/PostActions';
import { draftTitle, fullText, plainText } from '../lib/drafts';
import { SchedulePanel, usePlanner, type PlannerProps } from '../components/SchedulePanel';
import { clock, dateKey } from '../lib/planner';
import type { Asset, Draft } from '../types';

interface TodayPageProps extends PlannerProps {
  assets: Asset[];
  activeId: string;
  onQuickCapture?: () => void;
  onCopy: (draft: Draft) => void;
  onConfirm: (draft: Draft) => void;
  onOpenX: (draft: Draft) => void;
  onNavigateRecords: () => void;
}

export function TodayPage(props: TodayPageProps) {
  const { drafts, assets, publications, plan, activeId, onActive, onNew, onQuickCapture, onEdit, onCopy, onConfirm, onOpenX, onNavigateRecords } = props;
  const board = usePlanner(props);
  const { inventory: ready, nextSlot, today, now, published } = board;
  const next = nextSlot?.draftId ? board.draftById.get(nextSlot.draftId) : ready.find((draft) => draft.id === activeId) || ready[0];
  const unfinished = drafts.find((d) => d.status === 'draft' && !published.has(d.id));
  const confirmedToday = publications.filter((item) => item.synced !== false && dateKey(new Date(item.publishedAt), plan.timeZone) === today).length;
  const pending = publications.filter((item) => item.synced === false).length;
  const nextAssets = next ? assets.filter((asset) => next.assetIds.includes(asset.id)) : [];
  const percent = Math.min(confirmedToday / plan.target, 1) * 100;
  const dateLabel = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long', timeZone: plan.timeZone }).format(now);
  const pickNext = () => board.open({ kind: 'pick', at: nextSlot?.at, assigned: nextSlot?.draftId });

  return <>
    <PageHeader title="今天" description={dateLabel}>{onQuickCapture && <button className="button desktop-action" onClick={onQuickCapture}><Zap size={15} />记灵感</button>}<button className="button button-primary" onClick={onNew}><Plus size={16} />新建创作</button></PageHeader>
    <div className="work-grid plan-work">
      <div className="plan-main">
      <section className="panel next-panel">
        <div className="section-head between"><div><span className="eyebrow">下一条 {nextSlot && ' · ' + clock(nextSlot.at, plan.timeZone)}</span><h2>{next ? '准备好就发这一条' : '今晚先备下第一条'}</h2></div> {next && ready.length > (nextSlot ? 0 : 1) ? <button className="button button-small" onClick={pickNext}>换一稿</button> : <span className="tag tag-blue">手动发布</span>}</div>
        {next ? <article className="next-post">
          <div className="post-meta"><span className="status-dot" /><span>已就绪 · {next.kind === 'long' ? '长文' : '短帖'} · {next.body.length} 字</span><button className="text-button" onClick={() => onEdit(next.id)}><PenLine size={14} />编辑</button></div>
          {next.title && next.kind === 'short' && <h3 className="post-title">{draftTitle(next)}</h3>}
          <p className="post-body">{plainText(fullText(next))}</p>
          {nextAssets.length > 0 && <div className={`post-images ${nextAssets.length > 1 ? 'multiple' : ''}`}>{nextAssets.map((asset) => <AssetImage key={asset.id} asset={asset} alt={`${draftTitle(next)}的配图`} />)}</div>}<div className="asset-save-row">{nextAssets.map((asset, index) => <AssetDownload key={asset.id} asset={asset} label={nextAssets.length > 1 ? `保存图 ${index + 1}` : '保存图片'} />)}</div>
          <div className="post-footer"><span className="muted small"><FileText size={15} />{next.topic || '未归入专题'}</span><PostActions draft={next} onCopy={onCopy} onConfirm={onConfirm} onOpenX={onOpenX} /></div>
        </article> : <div className="empty-next"><span className="empty-glyph"><Lightbulb size={25} /></span><h3>{board.scheduled.length ? '今天暂时没有可用稿件' : drafts.length ? '还没有就绪的稿件' : '从 50 粉开始，记录你的第一次实测'}</h3><p>{board.scheduled.length ? '已排期的稿件会留在原时段。可查看排期，或新写一条。' : drafts.length ? '把草稿补充完整并标为就绪，就能在这里复制和发布。' : '写下发现、过程和失败条件。先保存到本机，不需要接入 X API。'}</p><button className="button button-primary" onClick={unfinished ? () => onEdit(unfinished.id) : onNew}>{unfinished ? '继续写稿' : '写下第一条'}<ArrowRight size={16} /></button></div>}
      </section>
    <section className="panel inventory-panel"><div className="section-head between"><div><span className="eyebrow">就绪库存</span><h2>下一条不合适，就换一稿</h2></div><span className="muted small">{ready.length} 条可用</span></div>
        {ready.length < 5 && <div className="plan-low between"><span>库存少于 5 条，建议补稿</span><button className="text-button" onClick={onNew}>写一条</button></div>}
        {ready.length ? <div className="inventory-list">{ready.map((draft) => <div className={`inventory-row ${next?.id === draft.id ? 'is-next' : ''}`} key={draft.id}><button className="inventory-main" onClick={() => nextSlot ? onEdit(draft.id) : onActive(draft.id)}><span className="inventory-marker">{next?.id === draft.id ? <Send size={16} /> : <FileText size={16} />}</span><span><strong>{draftTitle(draft)}</strong><small>{draft.kind === 'long' ? '长文' : '短帖'} · {draft.body.length} 字 · {board.expiresAt[draft.id] ? board.expiresAt[draft.id].slice(0, 10) + ' 到期' : draft.topic || '未归入专题'}</small></span></button><button className="button button-small" onClick={() => onEdit(draft.id)}>编辑</button></div>)}</div> : <div className="inline-empty">还没有就绪稿，库存会在稿件标为就绪后出现在这里。</div>}</section>
      </div>
      <aside className="today-stack">
        <SchedulePanel board={board} />
        <section className="panel progress-panel"><div className="between"><div><span className="eyebrow">今日进度</span><h2>{confirmedToday >= plan.target ? '今日目标已完成' : confirmedToday >= plan.minimum ? '保底目标已完成' : `再发 ${Math.max(plan.minimum - confirmedToday, 0)} 条完成保底`}</h2></div><button className="icon-button" onClick={onNavigateRecords} aria-label="查看发布记录"><ChevronRight size={18} /></button></div><div className="progress-layout"><div className="progress-ring"><svg viewBox="0 0 100 100" aria-label={`今日目标完成 ${Math.round(percent)}%`}><circle cx="50" cy="50" r="42" fill="none" stroke="var(--blue-soft)" strokeWidth="8" /><circle cx="50" cy="50" r="42" fill="none" transform="rotate(-90 50 50)" stroke="var(--blue)" strokeWidth="8" strokeDasharray={`${percent * 2.64} 264`} strokeLinecap="round" /></svg><strong>{confirmedToday}<small>/ {plan.target}</small></strong></div><div className="progress-numbers"><div><strong>{ready.length}</strong><span>可用库存</span></div><div><strong>{pending}</strong><span>待核对</span></div></div></div><p className="quiet-note"><Check size={14} />保底 {plan.minimum} 条 · 目标 {plan.target} 条 · 仅计已确认主帖</p></section>
      </aside>
    </div>

  </>;
}
