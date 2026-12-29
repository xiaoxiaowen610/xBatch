import { Check, Copy } from 'lucide-react';
import { XLogo } from './XLogo';
import { fullText, plainText } from '../lib/drafts';
import type { Draft } from '../types';

interface PostActionsProps {
  draft: Draft;
  onCopy: (draft: Draft) => void;
  onConfirm: (draft: Draft) => void;
  onOpenX: (draft: Draft) => void | false;
}

export function composeUrl(draft: Draft) {
  const text = plainText(fullText(draft));
  if (draft.kind !== 'short' || !text.trim() || text.length > 1800) return 'https://x.com/compose/post';
  const query = new URLSearchParams({ text }).toString();
  return query.length <= 1800
    ? 'https://x.com/intent/tweet?' + query
    : 'https://x.com/compose/post';
}

// Follow a real link during the tap. Do not wait for storage or the clipboard,
// which can consume the browser's transient permission to open a new tab.
export function PostLink({ draft, onOpenX, blocked }: Pick<PostActionsProps, 'draft' | 'onOpenX'> & { blocked?: string }) {
  const className = 'button button-black post-link';
  if (blocked || !draft.body.trim()) {
    return <button type="button" className={className} disabled title={blocked || '请先输入正文'}>去 X 发布</button>;
  }
  return <a className={className} href={composeUrl(draft)} target="_blank" rel="noopener noreferrer"
    title="复制正文并打开 X，配图请手动添加" onClick={event => {
      if (onOpenX(draft) === false) event.preventDefault();
    }}><XLogo />去 X 发布</a>;
}

export function PostActions({ draft, onCopy, onConfirm, onOpenX }: PostActionsProps) {
  return <div className="post-actions">
    <button className="button" type="button" onClick={() => onCopy(draft)}><Copy size={16} />复制正文</button>
    <button className="button" type="button" onClick={() => onConfirm(draft)}><Check size={16} />标记已发布</button>
    <PostLink draft={draft} onOpenX={onOpenX} />
  </div>;
}
