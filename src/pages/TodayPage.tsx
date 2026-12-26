import { ArrowRight, Check, ChevronRight, CloudOff, FileText, Lightbulb, PenLine, Plus, Send } from 'lucide-react';
import { AssetDownload } from '../components/AssetDownload';
import { AssetImage } from '../components/AssetImage';
import { PageHeader } from '../components/PageHeader';
import { PostActions } from '../components/PostActions';
import { draftTitle, fullText, plainText } from '../lib/drafts';
import { formatDate } from '../lib/format';
import type { Asset, Draft, Publication } from '../types';

interface TodayPageProps {
  drafts: Draft[];
  assets: Asset[];
  publications: Publication[];
  activeId: string;
  onActive: (id: string) => void;
  onNew: () => void;
  onEdit: (id: string) => void;
  onCopy: (draft: Draft) => void;
  onConfirm: (draft: Draft) => void;
  onOpenX: (draft: Draft) => void;
  onNavigateRecords: () => void;
}

export function TodayPage({ drafts, assets, publications, activeId, onActive, onNew, onEdit, onCopy, onConfirm, onOpenX, onNavigateRecords }: TodayPageProps) {
  const publishedIds = new Set(publications.map((item) => item.draftId));
  const ready = drafts.filter((draft) => draft.status === 'ready' && !publishedIds.has(draft.id));
  const next = ready.find((draft) => draft.id === activeId) || ready[0];
  const today = new Date().toDateString();
  const confirmedToday = publications.filter((item) => item.synced !== false && new Date(item.publishedAt).toDateString() === today).length;
  const pending = publications.filter((item) => item.synced === false).length;
  const nextAssets = next ? assets.filter((asset) => next.assetIds.includes(asset.id)) : [];
  const percent = Math.min(confirmedToday / 3, 1) * 100;

  return <>
    <PageHeader title="今天" description={formatDate()}><button className="button button-primary" onClick={onNew}><Plus size={16} />新建创作</button></PageHeader>
    <div className="work-grid">
      <section className="panel next-panel">
        <div className="section-head between"><div><span className="eyebrow">下一条</span><h2>{next ? '准备好就发这一条' : '今晚先备下第一条'}</h2></div><span className="tag tag-blue">手动发布</span></div>
        {next ? <article className="next-post">
          <div className="post-meta"><span className="status-dot" /><span>已就绪 · {next.kind === 'long' ? '长文' : '短帖'} · {next.body.length} 字</span><button className="text-button" onClick={() => onEdit(next.id)}><PenLine size={14} />编辑</button></div>
          <h3 className="post-title">{draftTitle(next)}</h3>
          <p className="post-body">{plainText(fullText(next))}</p>
          {nextAssets.length > 0 && <div className={`post-images ${nextAssets.length > 1 ? 'multiple' : ''}`}>{nextAssets.map((asset) => <AssetImage key={asset.id} asset={asset} alt={`${draftTitle(next)}的配图`} />)}</div>}<div className="asset-save-row">{nextAssets.map((asset, index) => <AssetDownload key={asset.id} asset={asset} label={nextAssets.length > 1 ? `保存图 ${index + 1}` : '保存图片'} />)}</div>
          <div className="post-footer"><span className="muted small"><FileText size={15} />{next.topic || '未归入专题'}</span><PostActions draft={next} onCopy={onCopy} onConfirm={onConfirm} onOpenX={onOpenX} /></div>
        </article> : <div className="empty-next"><span className="empty-glyph"><Lightbulb size={25} /></span><h3>{drafts.length ? '还没有就绪的稿件' : '从 50 粉开始，记录你的第一次实测'}</h3><p>{drafts.length ? '把草稿补充完整并标为就绪，就能在这里复制和发布。' : '写下发现、过程和失败条件。先保存到本机，不需要接入 X API。'}</p><button className="button button-primary" onClick={drafts.length ? () => onEdit(drafts[0].id) : onNew}>{drafts.length ? '继续写稿' : '写下第一条'}<ArrowRight size={16} /></button></div>}
      </section>
      <aside className="today-stack">
        <section className="panel progress-panel"><div className="between"><div><span className="eyebrow">今日进度</span><h2>{confirmedToday >= 3 ? '保底目标已完成' : `再发 ${Math.max(3 - confirmedToday, 0)} 条完成保底`}</h2></div><button className="icon-button" onClick={onNavigateRecords} aria-label="查看发布记录"><ChevronRight size={18} /></button></div><div className="progress-layout"><div className="progress-ring"><svg viewBox="0 0 100 100" aria-label={`今日目标完成 ${Math.round(percent)}%`}><circle cx="50" cy="50" r="42" fill="none" stroke="var(--blue-soft)" strokeWidth="8" /><circle cx="50" cy="50" r="42" fill="none" transform="rotate(-90 50 50)" stroke="var(--blue)" strokeWidth="8" strokeDasharray={`${percent * 2.64} 264`} strokeLinecap="round" /></svg><strong>{confirmedToday}<small>/ 3</small></strong></div><div className="progress-numbers"><div><strong>{ready.length}</strong><span>可用库存</span></div><div><strong>{pending}</strong><span>待核对</span></div></div></div><p className="quiet-note"><Check size={14} />只统计明确确认的主帖，打开 X 不计数。</p></section>
        <section className="panel quick-guide"><span className="eyebrow">通勤取稿</span><h2>手机上三步发完</h2><ol><li><span>1</span>复制正文并保存配图</li><li><span>2</span>打开 X，实际发出</li><li><span>3</span>回来确认，补原帖链接</li></ol><p className="quiet-note"><CloudOff size={14} />已打开的内容断网仍可查看和编辑。</p></section>
      </aside>
    </div>
    <section className="panel inventory-panel"><div className="section-head between"><div><span className="eyebrow">就绪库存</span><h2>下一条不合适，就换一稿</h2></div><span className="muted small">{ready.length} 条可用</span></div>{ready.length ? <div className="inventory-list">{ready.map((draft) => <div className={`inventory-row ${next?.id === draft.id ? 'is-next' : ''}`} key={draft.id}><button className="inventory-main" onClick={() => onActive(draft.id)}><span className="inventory-marker">{next?.id === draft.id ? <Send size={16} /> : <FileText size={16} />}</span><span><strong>{draftTitle(draft)}</strong><small>{draft.kind === 'long' ? '长文' : '短帖'} · {draft.body.length} 字 · {draft.topic || '未归入专题'}</small></span></button><button className="button button-small" onClick={() => onEdit(draft.id)}>编辑</button></div>)}</div> : <div className="inline-empty">还没有就绪稿，库存会在稿件标为就绪后出现在这里。</div>}</section>
  </>;
}
