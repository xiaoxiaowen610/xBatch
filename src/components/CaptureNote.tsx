import { useState } from 'react';
import { Check, ClipboardPaste } from 'lucide-react';
import { Modal } from './Modal';
import type { DiscoverCandidate } from '../lib/discover';

// Text stays in the current browser tab and is scoped to the workspace.
export function useCaptureText(key: string, initial = '') {
  const [value, setValue] = useState(() => {
    try { return sessionStorage.getItem(key) ?? initial; } catch { return initial; }
  });
  const clear = () => {
    try { sessionStorage.removeItem(key); } catch { /* storage disabled */ }
  };
  function update(text: string) {
    setValue(text);
    if (text === initial) clear();
    else try { sessionStorage.setItem(key, text); } catch { /* keep editing in memory */ }
  }
  return [value, update, clear] as const;
}

export function PasteButton({ onPaste, onError }: { onPaste: (value: string) => void; onError: (message: string) => void }) {
  return <button type="button" className="text-button paste-action" onClick={async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) onPaste(text);
      else onError('剪贴板中没有文字，请直接粘贴。');
    } catch { onError('无法读取剪贴板，请长按输入框粘贴。'); }
  }}><ClipboardPaste size={15} />粘贴</button>;
}

export function CaptureNote({ candidate, owner, onClose, onSave }: {
  candidate: DiscoverCandidate;
  owner: string;
  onClose: () => void;
  onSave: (text: string) => Promise<void>;
}) {
  const [text, update, clear] = useCaptureText(JSON.stringify(['xbatch.point', owner, candidate.normalizedUrl || candidate.id]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (busy || !text.trim()) return;
    setBusy(true);
    try {
      await onSave(text.trim());
      clear();
      onClose();
    } catch {
      setError('观点未保存，请检查本机存储后重试。');
      setBusy(false);
    }
  }

  return <Modal title="记观点" onClose={() => { if (!busy) onClose(); }} footer={
    <div className="modal-actions between">
      <span className="muted tiny">自动关联原文</span>
      <button type="button" className="button button-primary" disabled={busy || !text.trim()} onClick={() => void save()}>
        <Check size={16} />保存观点
      </button>
    </div>
  }>
    <div className="capture-form">
      <p className="note-origin">{candidate.title}</p>
      <textarea data-focus aria-label="我的观点" placeholder="这条信息让你想到了什么？" rows={4} value={text}
        disabled={busy} onChange={e => update(e.target.value)} />
      {error && <p role="alert" className="form-error">{error}</p>}
    </div>
  </Modal>;
}
