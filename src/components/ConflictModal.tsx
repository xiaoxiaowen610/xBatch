import { useState } from 'react';
import { Copy, GitCompareArrows } from 'lucide-react';
import { Modal } from './Modal';
import { draftTitle } from '../lib/drafts';
import type { DraftConflict } from '../types';

export function ConflictModal({ conflict, onResolve }: { conflict: DraftConflict; onResolve: (conflict: DraftConflict, choice: 'both' | 'local' | 'remote') => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const resolve = (choice: 'both' | 'local' | 'remote') => {
    setBusy(true);
    setError('');
    void onResolve(conflict, choice)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '处理失败，两个版本仍保留，请重试'))
      .finally(() => setBusy(false));
  };
  return <Modal title="发现两个修改版本" onClose={() => undefined} wide><div className="conflict-intro"><GitCompareArrows size={20} /><p>另一台设备先保存了新版本。两个版本都已保留，请选择如何处理，不会静默覆盖。</p></div><div className="conflict-grid"><section><span className="eyebrow">本机版本</span><h3>{draftTitle(conflict.local.draft)}</h3><p>{conflict.local.draft.body || '无正文'}</p><small>基于云端 v{conflict.local.baseVersion} · 本机修订 {conflict.local.draft.localRevision}</small></section><section><span className="eyebrow">云端版本 · v{conflict.remote.version}</span><h3>{draftTitle(conflict.remote)}</h3><p>{conflict.remote.body || '无正文'}</p><small>{new Date(conflict.remote.updatedAt).toLocaleString('zh-CN')}</small></section></div>{error && <p className="form-error" role="alert">{error}</p>}<div className="conflict-actions"><button className="button button-primary" disabled={busy} onClick={() => resolve('both')}><Copy size={16} />保留两份</button><button className="button" disabled={busy} onClick={() => resolve('local')}>使用本机版本</button><button className="button button-ghost" disabled={busy} onClick={() => resolve('remote')}>使用云端版本</button></div><p className="quiet-note">建议保留两份：云端版本留在原稿，本机版本另存为副本。</p></Modal>;
}
