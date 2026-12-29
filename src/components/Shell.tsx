import { useState, type ReactNode } from 'react';
import { AlertCircle, CalendarDays, CloudCheck, CloudOff, Compass, FilePenLine, History, Lightbulb, LoaderCircle, PanelLeft, Plus, RefreshCw, Send, Settings, WifiOff, Zap } from 'lucide-react';
import type { Page, SaveState, SessionInfo } from '../types';

const navigation: { id: Page; label: string; icon: typeof CalendarDays }[] = [
  { id: 'today', label: '今天', icon: CalendarDays },
  { id: 'discover', label: '发现', icon: Compass },
  { id: 'ideas', label: '灵感', icon: Lightbulb },
  { id: 'editor', label: '创作', icon: FilePenLine },
  { id: 'queue', label: '待发布', icon: Send },
  { id: 'records', label: '记录', icon: History },
];

const mobileLeftNav = navigation.filter((item) => item.id === 'today' || item.id === 'discover');
const mobileRightNav = navigation.filter((item) => item.id === 'ideas' || item.id === 'queue');

export function Logo() {
  return <svg className="brand-mark" width="31" height="31" viewBox="0 0 36 36" fill="none" aria-hidden="true"><path d="M1 5h9.5L18 16.5l-5.2 7.1z" fill="currentColor" /><path d="m34 31-9.5-.1L18 21l5.3-7.6L35 31z" fill="currentColor" /><path d="M23.2 4H34L12.8 32H2z" fill="#305ff5" /></svg>;
}

function StatusIcon({ state, online }: { state: SaveState; online: boolean }) {
  if (!online) return <WifiOff size={15} />;
  if (state === 'syncing') return <LoaderCircle size={15} className="spin" />;
  if (state === 'pending') return <RefreshCw size={15} />;
  if (state === 'local') return <CloudOff size={15} />;
  if (state === 'error') return <AlertCircle size={15} />;
  return <CloudCheck size={15} />;
}

export function SaveStatus({ state, online, compact = false }: { state: SaveState; online: boolean; compact?: boolean }) {
  const label = !online ? '离线可用' : state === 'syncing' ? '同步中' : state === 'error' ? '同步失败' : state === 'pending' ? '待同步' : state === 'synced' ? '已同步' : state === 'loading' ? '正在打开' : '已保存到本机';
  return <span className={`save-status ${state === 'pending' ? 'is-pending' : ''} ${state === 'error' ? 'is-error' : ''}`.trim()} title={label}><StatusIcon state={state} online={online} />{compact ? '' : label}</span>;
}

interface ShellProps {
  children: ReactNode;
  page: Page;
  ideaCount?: number;
  queueCount: number;
  recordCount: number;
  saveState: SaveState;
  online: boolean;
  session: SessionInfo | null;
  onNavigate: (page: Page) => void;
  onNew: () => void;
  onQuickCapture?: () => void;
  onAccount: () => void;
}

export function Shell({ children, page, ideaCount = 0, queueCount, recordCount, saveState, online, session, onNavigate, onNew, onQuickCapture, onAccount }: ShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const navLink = (item: typeof navigation[number], mobile = false) => {
    const Icon = item.icon;
    const count = item.id === 'ideas' ? ideaCount : item.id === 'queue' ? queueCount : item.id === 'records' ? recordCount : 0;
    return <a key={`${mobile}-${item.id}`} href={`#${item.id}`} className={`${mobile ? 'mobile-nav-link' : 'nav-item'} ${page === item.id ? 'current' : ''}`} aria-current={page === item.id ? 'page' : undefined} onClick={(event) => { event.preventDefault(); onNavigate(item.id); }}><Icon size={mobile ? 20 : 18} /><span>{item.label}</span>{!mobile && count > 0 && <span className="nav-count">{count}</span>}</a>;
  };

  return <div className={`app-shell page-${page} ${collapsed ? 'is-collapsed' : ''}`}>
    <a className="skip-link" href="#main-content">跳到主要内容</a>
    <aside className="sidebar">
      <div className="brand-row"><a className="brand" href="#today" onClick={(event) => { event.preventDefault(); onNavigate('today'); }}><Logo /><strong>X Batch</strong></a><button className="icon-button collapse-button" aria-label={collapsed ? '展开侧栏' : '收起侧栏'} onClick={() => setCollapsed(!collapsed)}><PanelLeft size={16} /></button></div>
      <button className="new-draft-button" onClick={onNew}><Plus size={17} /><span>新建创作</span></button>
      <span className="side-caption">工作空间</span>
      <nav aria-label="主导航">{navigation.map((item) => navLink(item))}</nav>
      <div className="sidebar-note"><span className="eyebrow">二八核心闭环 · P0–P5 / P10</span><p>多源挑题，随手存灵感。<br />个人规则审稿，通勤发布。</p></div>
      <div className="sidebar-footer"><button className="account-button" onClick={onAccount}><span className="avatar">{session?.email?.slice(0, 1).toUpperCase() || 'XB'}</span><span className="account-copy"><strong>{session?.email || '私人工作区'}</strong><SaveStatus state={saveState} online={online} /></span><Settings size={16} /></button></div>
    </aside>
    <header className="phone-header"><a className="brand" href="#today" onClick={(event) => { event.preventDefault(); onNavigate('today'); }}><Logo /><strong>X Batch</strong></a><div className="row"><SaveStatus state={saveState} online={online} compact />{onQuickCapture && <button className="icon-button" onClick={onQuickCapture} aria-label="快速记录灵感" title="快速记录灵感"><Zap size={18} /></button>}<button className="icon-button" onClick={onAccount} aria-label="账号与同步设置"><Settings size={19} /></button></div></header>
    <main id="main-content" className="main"><div className="page-container">{children}</div></main>
    <nav className="mobile-nav" aria-label="移动导航">{mobileLeftNav.map((item) => navLink(item, true))}<button className="mobile-create" onClick={onQuickCapture || onNew} aria-label="快记或写草稿"><Plus size={24} /></button>{mobileRightNav.map((item) => navLink(item, true))}</nav>
  </div>;
}
