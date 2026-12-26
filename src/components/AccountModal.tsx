import { useState } from 'react';
import { CloudCheck, CloudOff, Database, LogOut, Mail, RefreshCw } from 'lucide-react';
import { Modal } from './Modal';
import { formatDateTime } from '../lib/format';
import type { SaveState, SessionInfo } from '../types';

interface AccountModalProps {
  configured: boolean;
  session: SessionInfo | null;
  online: boolean;
  saveState: SaveState;
  pendingCount: number;
  lastSynced: string;
  onClose: () => void;
  onConnect: (email: string) => Promise<void>;
  onSync: () => Promise<void>;
  onLogout: () => Promise<void>;
  onToast: (message: string) => void;
}

export function AccountModal({ configured, session, online, saveState, pendingCount, lastSynced, onClose, onConnect, onSync, onLogout, onToast }: AccountModalProps) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncError, setSyncError] = useState('');
  const connect = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('请输入有效的邮箱地址。');
    setBusy(true);
    try { await onConnect(email); onToast('登录链接已发送，请在此设备的浏览器中打开邮件链接'); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '无法发送登录链接'); setBusy(false); }
  };
  return <Modal title="账号与同步" onClose={onClose}><div className="account-modal"><div className="account-status"><span className="account-status-icon">{session ? <CloudCheck size={23} /> : <CloudOff size={23} />}</span><div><h3>{session ? '私人云端工作区' : '本机工作区'}</h3><p>{session ? session.email : '草稿和图片只保存在当前浏览器。'}</p></div></div>{session ? <><dl className="sync-details"><div><dt>连接状态</dt><dd>{online ? saveState === 'error' ? '同步失败，待重试' : saveState === 'pending' ? '有待同步修改' : '已连接' : '离线，修改留在本机'}</dd></div><div><dt>待同步操作</dt><dd>{pendingCount} 项</dd></div><div><dt>最近同步</dt><dd>{lastSynced ? formatDateTime(lastSynced) : '尚未完成'}</dd></div></dl><button className="button full-width" disabled={!online || busy} onClick={() => { setBusy(true); setSyncError(''); void onSync().then(() => onToast('同步检查已完成')).catch((reason: unknown) => setSyncError(reason instanceof Error ? reason.message : '同步失败，请稍后重试')).finally(() => setBusy(false)); }}><RefreshCw size={16} className={busy ? 'spin' : ''} />{busy ? '正在同步' : '立即同步'}</button>{syncError && <p className="form-error" role="alert">{syncError}</p>}<p className="quiet-note">退出会清除此浏览器中的私人缓存。有未同步修改时，会先要求确认。</p><button className="button button-ghost danger" disabled={busy} onClick={() => { setBusy(true); setSyncError(''); void onLogout().then(onClose).catch((reason: unknown) => setSyncError(reason instanceof Error ? reason.message : '退出失败，请重试')).finally(() => setBusy(false)); }}><LogOut size={15} />退出并清除本机缓存</button></> : configured ? <><p className="modal-intro">使用邮箱登录同一账号。登录后，本机内容会进入你的私人云端工作区，其他设备才能取稿。</p><label className="field"><span>登录邮箱</span><div className="input-with-icon"><Mail size={16} /><input type="email" autoFocus value={email} onChange={(event) => { setEmail(event.target.value); setError(''); }} placeholder="you@example.com" onKeyDown={(event) => { if (event.key === 'Enter') void connect(); }} /></div>{error && <span className="field-error" role="alert">{error}</span>}</label><button className="button button-primary full-width" disabled={busy || !online} onClick={() => void connect()}>{busy ? '正在发送' : '发送登录链接'}</button><p className="quiet-note">请在 Supabase 中只允许本人账号，并关闭公开注册。</p></> : <><div className="setup-note"><Database size={19} /><div><strong>跨设备同步尚未配置</strong><p>本机写稿和发布留存已可使用。配置 Supabase 后，才会启用邮箱登录与私有云同步。</p></div></div><ol className="setup-steps"><li>复制 <code>.env.example</code> 为 <code>.env.local</code>，填写项目的公开 URL 和 anon key。</li><li>在 Supabase 执行 <code>supabase/migrations/202612250001_p0.sql</code>。</li><li>创建本人账号并关闭公开注册，然后重启开发服务。</li></ol><p className="quiet-note">公开配置不包含数据库高权限密钥。私人稿件受行级权限和私有 Storage 保护。</p></>}</div></Modal>;
}
