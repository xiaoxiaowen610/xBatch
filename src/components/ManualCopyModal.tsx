import { useEffect, useRef } from 'react';
import { Modal } from './Modal';

export function ManualCopyModal({ text, onClose }: { text: string; onClose: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => { ref.current?.focus(); ref.current?.select(); }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  return <Modal title="请全选复制" onClose={onClose}><p className="modal-intro">浏览器没有开放剪贴板权限。正文已选中，也可以手动全选。</p><textarea ref={ref} className="manual-copy" rows={10} value={text} readOnly onFocus={(event) => event.currentTarget.select()} /><div className="modal-actions"><button className="button button-primary" onClick={onClose}>完成</button></div></Modal>;
}
