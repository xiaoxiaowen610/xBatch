import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ExternalLink, RefreshCw, Save } from 'lucide-react';
import { extractArticle } from '../lib/article';
import type { Material } from '../types';
import type { MergeableSourceItem } from './MergeResearchModal';
import { Modal } from './Modal';

type Article = NonNullable<Material['article']>;

interface Props {
  source: MergeableSourceItem;
  onSave: (article: Article) => Promise<Material>;
  onWrite: (material?: Material) => void;
  onClose: () => void;
}

export function ArticleModal({ source, onSave, onWrite, onClose }: Props) {
  const [article, setArticle] = useState<Article>(source.article || {
    title: source.title, markdown: '', url: source.url, fetchedAt: '',
  });
  const [saved, setSaved] = useState<Material>();
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState<'fetch' | 'save' | null>(null);
  const [error, setError] = useState('');
  const started = useRef(false);
  const active = useRef(true);

  async function store(next: Article) {
    setBusy('save');
    setError('');
    try {
      const link = new URL(next.url);
      if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password) {
        throw new Error('请先将素材链接改成不含账户和密码的网页地址。');
      }
      const material = await onSave({
        ...next, title: next.title.trim().slice(0, 500) || link.hostname,
        markdown: next.markdown.trim(), fetchedAt: new Date().toISOString(),
      });
      setSaved(material);
      setChanged(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : '写入失败，请复制正文后再试。');
    } finally { setBusy(null); }
  }

  async function read(first: boolean) {
    setBusy('fetch');
    setError('');
    try {
      const next = await extractArticle(source.url);
      if (!active.current) return;
      setArticle(next);
      setChanged(true);
      if (first) await store(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : '提取失败，可以手动粘贴摘录。');
    } finally { if (active.current) setBusy(null); }
  }

  useEffect(() => {
    active.current = true;
    if (!source.article && !started.current) {
      started.current = true;
      void read(true);
    }
    return () => { active.current = false; };
  }, []);

  const persisted = saved?.article || source.article;
  return <Modal title="网页正文" onClose={() => { if (busy !== 'save') onClose(); }} wide>
    <div className="capture-form">
      <div className="between wrap-row">
        <strong style={{ overflowWrap: 'anywhere' }}>{article.title}</strong>
        <a href={source.url} className="origin-link" target="_blank" rel="noopener noreferrer">打开原文 <ExternalLink size={14} /></a>
      </div>
      <p className="quiet-note" role="status">{busy === 'fetch' ? '正在提取公开网页…' : busy === 'save' ? '正在写入本机…'
        : changed ? '内容已更改，保存后更新本机正文。' : persisted ? '已保存在灵感与 data/articles/，原笔记保留。'
        : '可手动粘贴原文摘录。正文只保存在本机。'}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <label className="field">正文 Markdown · {article.markdown.length.toLocaleString()} 字符
        <textarea rows={13} aria-label="正文 Markdown" value={article.markdown} disabled={!!busy} maxLength={100000}
          placeholder="无法读取的网页，可粘贴有权使用的原文或摘录。"
          onChange={e => { setArticle({ ...article, markdown: e.target.value }); setChanged(true); setError(''); }} />
      </label>
      <div className="modal-actions between wrap-row">
        <button className="button button-ghost" disabled={!!busy || changed} onClick={() => void read(!persisted)}>
          <RefreshCw size={15} />重新提取
        </button>
        {!changed && (saved || source.article)
          ? <button className="button button-primary" disabled={!!busy}
              onClick={() => onWrite(saved)}>
              用正文起稿 <ArrowRight size={15} /></button>
          : <button className="button button-primary" disabled={!!busy || !changed || !article.markdown.trim()}
              onClick={() => void store(article)}><Save size={15} />保存正文</button>}
      </div>
    </div>
  </Modal>;
}
