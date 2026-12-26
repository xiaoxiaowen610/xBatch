import { Check, Copy } from 'lucide-react';
import { XLogo } from './XLogo';
import type { Draft } from '../types';

interface PostActionsProps {
  draft: Draft;
  onCopy: (draft: Draft) => void;
  onConfirm: (draft: Draft) => void;
  onOpenX: (draft: Draft) => void;
}

export function PostActions({ draft, onCopy, onConfirm, onOpenX }: PostActionsProps) {
  return <div className="post-actions"><button className="button" type="button" onClick={() => onCopy(draft)}><Copy size={16} />复制正文</button><a className="button button-black" href="https://x.com/compose/post" target="_blank" rel="noopener noreferrer" onClick={() => onOpenX(draft)}><XLogo />打开 X</a><button className="button button-primary" type="button" onClick={() => onConfirm(draft)}><Check size={16} />确认发布</button></div>;
}
