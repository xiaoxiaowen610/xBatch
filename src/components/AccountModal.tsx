import { useRef, useState, type ChangeEvent } from 'react';
import { AlertTriangle, Check, CloudCheck, CloudOff, Database, Download, LogOut, Mail, RefreshCw, Upload } from 'lucide-react';
import { Modal } from './Modal';
import type { BackupPreview, RestoreResult, WorkspaceBackup } from '../lib/backup';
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
  onExportBackup?: () => Promise<WorkspaceBackup>;
  onPreviewBackup?: (rawText: string) => Promise<BackupPreview>;
  onRestoreBackup?: (backup: WorkspaceBackup, options?: { copyDuplicateDrafts?: boolean }) => Promise<RestoreResult>;
  onToast: (message: string) => void;
}

export function AccountModal({
  configured,
  session,
  online,
  saveState,
  pendingCount,
  lastSynced,
  onClose,
  onConnect,
  onSync,
  onLogout,
  onExportBackup,
  onPreviewBackup,
  onRestoreBackup,
  onToast,
}: AccountModalProps) {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState('');
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [copyDuplicateDrafts, setCopyDuplicateDrafts] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const connect = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('请输入有效的邮箱地址。');
    setBusy(true);
    try {
      await onConnect(email);
      onToast('登录链接已发送，请在此设备的浏览器中打开邮件链接');
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法发送登录链接');
      setBusy(false);
    }
  };

  const handleExport = async () => {
    if (!onExportBackup) return;
    setBackupBusy(true);
    setBackupError('');
    try {
      const backup = await onExportBackup();
      const json = JSON.stringify(backup, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `x-batch-backup-${backup.exportedAt.slice(0, 10)}.json`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      onToast(`已导出完整备份（${backup.drafts.length} 份稿件 · ${backup.assets.length} 张原图）`);
    } catch (reason) {
      setBackupError(reason instanceof Error ? reason.message : '导出备份失败，请重试。');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !onPreviewBackup) return;
    setBackupBusy(true);
    setBackupError('');
    try {
      const rawText = typeof file.text === 'function'
        ? await file.text()
        : await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(reader.error || new Error('读取备份文件失败'));
          reader.readAsText(file);
        });
      const result = await onPreviewBackup(rawText);
      setPreview(result);
    } catch (reason) {
      setPreview(null);
      setBackupError(reason instanceof Error ? reason.message : '备份文件解析失败。');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestore = async () => {
    if (!preview || !onRestoreBackup) return;
    setBackupBusy(true);
    setBackupError('');
    try {
      const res = await onRestoreBackup(preview.backup, { copyDuplicateDrafts });
      const totalRestored = res.restoredTopics + res.restoredMaterials + res.restoredDrafts + res.restoredPublications + res.restoredAssets + res.restoredEntries;
      onToast(
        totalRestored > 0
          ? `已恢复 ${res.restoredDrafts} 份草稿、${res.restoredMaterials} 条素材、${res.restoredPublications} 条发布记录与 ${res.restoredAssets} 张配图`
          : '备份中的内容均已存在，未覆盖现有数据',
      );
      setPreview(null);
      onClose();
    } catch (reason) {
      setBackupError(reason instanceof Error ? reason.message : '恢复失败，现有内容未受影响。');
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <Modal title="账号与数据管理" onClose={onClose} wide={Boolean(preview)}>
      <div className="account-modal">
        <div className="account-status">
          <span className="account-status-icon">{session ? <CloudCheck size={23} /> : <CloudOff size={23} />}</span>
          <div>
            <h3>{session ? '私人云端工作区' : '本地项目文件工作区'}</h3>
            <p>{session ? session.email : '不依赖 IndexedDB，所有草稿、灵感与原图直接实时保存在项目 data/ 目录中。'}</p>
          </div>
        </div>

        {session ? (
          <>
            <dl className="sync-details">
              <div>
                <dt>连接状态</dt>
                <dd>{online ? saveState === 'error' ? '同步失败，待重试' : saveState === 'pending' ? '有待同步修改' : '已连接' : '离线，修改留在本机'}</dd>
              </div>
              <div>
                <dt>待同步操作</dt>
                <dd>{pendingCount} 项</dd>
              </div>
              <div>
                <dt>最近同步</dt>
                <dd>{lastSynced ? formatDateTime(lastSynced) : '尚未完成'}</dd>
              </div>
            </dl>
            <button
              className="button full-width"
              disabled={!online || busy}
              onClick={() => {
                setBusy(true);
                setSyncError('');
                void onSync()
                  .then(() => onToast('同步检查已完成'))
                  .catch((reason: unknown) => setSyncError(reason instanceof Error ? reason.message : '同步失败，请稍后重试'))
                  .finally(() => setBusy(false));
              }}
            >
              <RefreshCw size={16} className={busy ? 'spin' : ''} />
              {busy ? '正在同步' : '立即同步'}
            </button>
            {syncError && <p className="form-error" role="alert">{syncError}</p>}
            <p className="quiet-note">退出会清除此浏览器中的私人缓存。有未同步修改时，会先要求确认。</p>
            <button
              className="button button-ghost danger"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setSyncError('');
                void onLogout()
                  .then(onClose)
                  .catch((reason: unknown) => setSyncError(reason instanceof Error ? reason.message : '退出失败，请重试'))
                  .finally(() => setBusy(false));
              }}
            >
              <LogOut size={15} />退出并清除本机缓存
            </button>
          </>
        ) : configured ? (
          <>
            <p className="modal-intro">使用邮箱登录同一账号。登录后，本机内容会进入你的私人云端工作区，其他设备才能取稿。</p>
            <label className="field">
              <span>登录邮箱</span>
              <div className="input-with-icon">
                <Mail size={16} />
                <input
                  type="email"
                  autoFocus
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setError('');
                  }}
                  placeholder="you@example.com"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void connect();
                  }}
                />
              </div>
              {error && <span className="field-error" role="alert">{error}</span>}
            </label>
            <button className="button button-primary full-width" disabled={busy || !online} onClick={() => void connect()}>
              {busy ? '正在发送' : '发送登录链接'}
            </button>
            <p className="quiet-note">请在 Supabase 中只允许本人账号，并关闭公开注册。</p>
          </>
        ) : (
          <>
            <div className="setup-note">
              <Database size={19} />
              <div>
                <strong>当前使用本地项目文件模式（无需后端与 Supabase）</strong>
                <p>草稿实时输出为 <code>data/drafts/*.md</code>，已发记录存为 <code>data/published/*.md</code>，灵感汇总在 <code>data/ideas.md</code>，配图原件在 <code>data/assets/</code>，全量状态在 <code>data/workspace.json</code>，换浏览器或清缓存均不会丢失。</p>
              </div>
            </div>
            <ol className="setup-steps">
              <li>复制 <code>.env.example</code> 为 <code>.env.local</code>，填写项目的公开 URL 和 anon key。</li>
              <li>在 Supabase 按文件名顺序执行 <code>supabase/migrations/</code> 中的全部迁移。</li>
              <li>创建本人账号并关闭公开注册，然后重启开发服务。</li>
            </ol>
            <p className="quiet-note">公开配置不包含数据库高权限密钥。私人稿件受行级权限和私有 Storage 保护。</p>
          </>
        )}

        {(onExportBackup || onPreviewBackup) && (
          <section className="backup-section" aria-label="数据备份与恢复演练">
            <div className="between">
              <div>
                <span className="eyebrow">数据安全 · T03-07</span>
                <h3>完整导出与恢复演练</h3>
              </div>
            </div>
            <p className="quiet-note">
              覆盖选题、素材出处、草稿、发布快照、图片原件、排期与复盘指标。自动排除登录凭据与临时热点缓存；任何导入都不会触发发帖。
            </p>
            <div className="backup-actions">
              {onExportBackup && (
                <button type="button" className="button" disabled={backupBusy || busy} onClick={() => void handleExport()}>
                  <Download size={15} />导出完整备份
                </button>
              )}
              {onPreviewBackup && (
                <>
                  <button
                    type="button"
                    className="button"
                    disabled={backupBusy || busy}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={15} />选择备份恢复…
                  </button>
                  <input
                    ref={fileInputRef}
                    className="visually-hidden"
                    type="file"
                    aria-label="选择备份文件"
                    accept="application/json,.json"
                    onChange={(event) => void handleFileChange(event)}
                  />
                </>
              )}
            </div>

            {preview && (
              <div className="backup-preview-box">
                <div className="between wrap-row">
                  <strong>恢复预览 · {formatDateTime(preview.backup.exportedAt)}</strong>
                  <span className="tag tag-blue">不覆盖现有记录</span>
                </div>
                <div className="backup-counts">
                  <span>选题 {preview.newCounts.topics}/{preview.counts.topics}</span>
                  <span>素材 {preview.newCounts.materials}/{preview.counts.materials}</span>
                  <span>草稿 {preview.newCounts.drafts}/{preview.counts.drafts}</span>
                  <span>发布快照 {preview.newCounts.publications}/{preview.counts.publications}</span>
                  <span>原图 {preview.newCounts.assets}/{preview.counts.assets}</span>
                  <span>排期与指标 {preview.newCounts.entries}/{preview.counts.entries}</span>
                </div>

                {preview.duplicates.length > 0 && (
                  <div className="backup-duplicates">
                    <div className="row tiny">
                      <AlertTriangle size={14} />
                      <strong>检测到 {preview.duplicates.length} 项重复内容（默认跳过并保留现有版本）</strong>
                    </div>
                    <ul>
                      {preview.duplicates.slice(0, 8).map((dup) => (
                        <li key={`${dup.kind}-${dup.id}`}>
                          <span className="tag">{dup.kind}</span>
                          <b>{dup.title}</b>
                          <small>{dup.reason}</small>
                        </li>
                      ))}
                      {preview.duplicates.length > 8 && (
                        <li className="muted tiny">其余 {preview.duplicates.length - 8} 项重复内容同样会安全跳过…</li>
                      )}
                    </ul>
                    {preview.duplicates.some((dup) => dup.kind === '草稿') && (
                      <label className="inline-check">
                        <input
                          type="checkbox"
                          checked={copyDuplicateDrafts}
                          onChange={(event) => setCopyDuplicateDrafts(event.target.checked)}
                        />
                        <span>内容不同的重复草稿另存为「（恢复副本）」，不覆盖原稿</span>
                      </label>
                    )}
                  </div>
                )}

                <div className="modal-actions">
                  <button type="button" className="button button-ghost" disabled={backupBusy} onClick={() => setPreview(null)}>
                    取消预览
                  </button>
                  <button type="button" className="button button-primary" disabled={backupBusy} onClick={() => void handleRestore()}>
                    <Check size={15} />
                    {backupBusy ? '正在恢复…' : '确认安全恢复'}
                  </button>
                </div>
              </div>
            )}

            {backupError && <p className="form-error" role="alert">{backupError}</p>}
          </section>
        )}
      </div>
    </Modal>
  );
}
