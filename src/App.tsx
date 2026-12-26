import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, Compass } from 'lucide-react';
import { AccountModal } from './components/AccountModal';
import { ConflictModal } from './components/ConflictModal';
import { ManualCopyModal } from './components/ManualCopyModal';
import { PublishModal } from './components/PublishModal';
import { Shell } from './components/Shell';
import { useWorkspace } from './hooks/useWorkspace';
import { fullText, plainText } from './lib/drafts';
import { EditorPage } from './pages/EditorPage';
import { QueuePage } from './pages/QueuePage';
import { RecordsPage } from './pages/RecordsPage';
import { TodayPage } from './pages/TodayPage';
import type { Draft, Page, PublishHold } from './types';

const pages: Page[] = ['today', 'editor', 'queue', 'records'];

function readPreference(key: string) {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}

function writePreference(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch {}
}

function routeFromHash(): Page | 'not-found' {
  const route = window.location.hash.slice(1);
  return !route ? 'today' : pages.includes(route as Page) ? route as Page : 'not-found';
}

export default function App() {
  const workspace = useWorkspace();
  const [page, setPage] = useState<Page | 'not-found'>(routeFromHash);
  const [selectedId, setSelectedId] = useState(() => readPreference('xbatch.lastDraft'));
  const [activeId, setActiveIdState] = useState(() => readPreference('xbatch.nextDraft'));
  const [accountOpen, setAccountOpen] = useState(false);
  const [manualCopy, setManualCopy] = useState('');
  const [publishing, setPublishing] = useState<{ draft: Draft; intentId: string; initialHold: PublishHold | null } | null>(null);
  const [toast, setToast] = useState('');
  const selected = workspace.drafts.find((draft) => draft.id === selectedId);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((current) => current === message ? '' : current), 2800);
  }, []);

  const navigate = useCallback((next: Page) => {
    setPage(next);
    if (window.location.hash !== `#${next}`) window.location.hash = next;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  useEffect(() => {
    const change = () => setPage(routeFromHash());
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);

  const handleNew = useCallback(async () => {
    try {
      const draft = await workspace.createDraft();
      setSelectedId(draft.id);
      writePreference('xbatch.lastDraft', draft.id);
      navigate('editor');
    } catch {
      workspace.setError('无法创建本机稿件，请检查浏览器存储权限和可用空间');
    }
  }, [workspace.createDraft, workspace.setError, navigate]);

  const handleNavigate = useCallback((next: Page) => {
    if (next === 'editor' && !selectedId) {
      const latest = workspace.drafts[0];
      if (latest) {
        setSelectedId(latest.id);
        writePreference('xbatch.lastDraft', latest.id);
        navigate('editor');
      } else void handleNew();
      return;
    }
    navigate(next);
  }, [selectedId, workspace.drafts, handleNew, navigate]);

  const handleEdit = useCallback((id: string) => {
    setSelectedId(id);
    writePreference('xbatch.lastDraft', id);
    navigate('editor');
  }, [navigate]);

  const setActive = useCallback((id: string) => {
    setActiveIdState(id);
    writePreference('xbatch.nextDraft', id);
    navigate('today');
    showToast('已设为今天的下一条');
  }, [navigate, showToast]);

  const copyDraft = useCallback(async (draft: Draft) => {
    const text = plainText(fullText(draft));
    if (!text.trim()) return showToast('请先输入正文');
    try {
      await navigator.clipboard.writeText(text);
      showToast('正文已复制');
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.append(textarea);
      textarea.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      textarea.remove();
      if (copied) showToast('正文已复制');
      else setManualCopy(text);
    }
  }, [showToast]);

  const handleConfirm = useCallback(async (draft: Draft) => {
    if (!draft.body.trim()) return showToast('请先输入正文');
    const existing = workspace.publications.find((publication) => publication.draftId === draft.id);
    if (existing) {
      showToast('这份稿件已有发布记录，不会重复计数');
      navigate('records');
      return;
    }
    try {
      const intentId = await workspace.getPublishIntent(draft.id);
      const initialHold = await workspace.getPublishHold(intentId);
      setPublishing({ draft, intentId, initialHold });
    } catch {
      showToast('无法打开发布确认，请检查本机存储后重试');
    }
  }, [workspace.publications, workspace.getPublishIntent, workspace.getPublishHold, navigate, showToast]);

  const holdPublication = useCallback(async (hold: PublishHold) => {
    await workspace.savePublishHold(hold);
    showToast('稿件已保留在本机，发布计数未变化');
  }, [workspace.savePublishHold, showToast]);

  const confirmPublication = useCallback(async (draft: Draft, body: string, url: string, publishedAt: string, intentId: string) => {
    const publication = await workspace.confirmPublication(draft, body, url, publishedAt, intentId);
    setPublishing(null);
    showToast('已记录 1 条主帖，正文和配图快照已留存');
    navigate('records');
    return publication;
  }, [workspace.confirmPublication, navigate, showToast]);

  const shellPage = page === 'not-found' ? 'today' : page;
  const publishedIds = new Set(workspace.publications.map((publication) => publication.draftId));
  const queueCount = workspace.drafts.filter((draft) => draft.status === 'ready' && !publishedIds.has(draft.id)).length;

  return <>
    <Shell page={shellPage} queueCount={queueCount} recordCount={workspace.publications.length} saveState={workspace.saveState} online={workspace.online} session={workspace.session} onNavigate={handleNavigate} onNew={() => void handleNew()} onAccount={() => setAccountOpen(true)}>
      {!workspace.ready ? <div className="loading-workspace"><span className="loading-mark" /><h1>正在打开你的工作区</h1><p>读取本机稿件与图片…</p></div> : page === 'not-found' ? <div className="empty-state not-found"><Compass size={30} /><h1>这页不在工作台里</h1><p>链接可能已经变化，回到今天继续备稿。</p><button className="button button-primary" onClick={() => navigate('today')}><ArrowLeft size={16} />回到今天</button></div> : page === 'today' ? <TodayPage drafts={workspace.drafts} assets={workspace.assets} publications={workspace.publications} activeId={activeId} onActive={setActive} onNew={() => void handleNew()} onEdit={handleEdit} onCopy={(draft) => void copyDraft(draft)} onConfirm={(draft) => void handleConfirm(draft)} onOpenX={(draft) => { void workspace.getPublishIntent(draft.id).catch(() => showToast('无法保存发布意图，请检查本机存储')); }} onNavigateRecords={() => navigate('records')} /> : page === 'editor' ? selected ? <EditorPage key={selected.id} draft={selected} assets={workspace.assets} saveState={workspace.saveState} online={workspace.online} onSave={workspace.saveDraft} onCopy={(draft) => void copyDraft(draft)} onBack={() => navigate('today')} onNew={() => void handleNew()} onConfirm={(draft) => void handleConfirm(draft)} onToast={showToast} /> : <div className="empty-state not-found"><h1>从一条实测开始</h1><p>新建一份短帖或长文，输入会自动保存。</p><button className="button button-primary" onClick={() => void handleNew()}>新建创作</button></div> : page === 'queue' ? <QueuePage drafts={workspace.drafts} publications={workspace.publications} onNew={() => void handleNew()} onEdit={handleEdit} onCopy={(draft) => void copyDraft(draft)} onConfirm={(draft) => void handleConfirm(draft)} onActive={setActive} /> : <RecordsPage publications={workspace.publications} assets={workspace.assets} outbox={workspace.outbox} onUpdateUrl={workspace.updatePostUrl} onToast={showToast} />}
    </Shell>
    {workspace.error && <div className="error-banner" role="alert"><AlertCircle size={17} /><span>{workspace.error}</span><button onClick={() => workspace.setError('')}>关闭</button></div>}
    {accountOpen && <AccountModal configured={workspace.cloudConfigured} session={workspace.session} online={workspace.online} saveState={workspace.saveState} pendingCount={workspace.pendingCount} lastSynced={workspace.lastSynced} onClose={() => setAccountOpen(false)} onConnect={workspace.connect} onSync={workspace.sync} onLogout={workspace.logout} onToast={showToast} />}
    {publishing && <PublishModal draft={publishing.draft} assets={workspace.assets} intentId={publishing.intentId} initialHold={publishing.initialHold} onClose={() => setPublishing(null)} onHold={holdPublication} onConfirm={confirmPublication} />}
    {manualCopy && <ManualCopyModal text={manualCopy} onClose={() => setManualCopy('')} />}
    {workspace.conflicts[0] && <ConflictModal conflict={workspace.conflicts[0]} onResolve={async (conflict, choice) => { await workspace.resolveConflict(conflict, choice); showToast(choice === 'both' ? '两个版本都已保留' : '冲突已处理'); }} />}
    {toast && <div className="toast" role="status">{toast}</div>}
  </>;
}
