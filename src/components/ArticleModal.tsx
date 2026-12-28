import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ExternalLink, RefreshCw, Save } from 'lucide-react';
import { extractArticle } from '../lib/article';
import { formatDateTime } from '../lib/format';
import { X_METRICS, xMetricKeys, xPostId } from '../lib/fxTwitter';
import type { Material, XPost } from '../types';
import type { MergeableSourceItem } from './MergeResearchModal';
import { Modal } from './Modal';

type Article = NonNullable<Material['article']>;

interface Props {
  source: MergeableSourceItem;
  onSave: (article: Article) => Promise<Material>;
  onWrite: (material?: Material) => void;
  onClose: () => void;
}

function PostDetails({ post, sample }: { post: XPost; sample: boolean }) {
  const last = post.samples.at(-1)!;
  const prev = post.samples.at(-2);
  return <section className="x-post-details" aria-label="推文互动数据">
    <div className="row wrap-row">
      {sample && <span className="tag tag-blue">话题样本原帖</span>}
      <strong>{post.authorName} @{post.handle}</strong>
      {post.publishedAt && <span className="muted tiny">{new Date(post.publishedAt).toLocaleString('zh-CN')} 发布</span>}
    </div>
    <dl>
      {xMetricKeys.map(key => {
        const count = last[key];
        const before = prev?.[key];
        const change = count != null && before != null ? count - before : undefined;
        return <div key={key}>
          <dt>{X_METRICS[key]}</dt>
          <dd>{count?.toLocaleString('zh-CN') ?? '—'}
            {!!change && <small>{change > 0 ? '+' : ''}{change.toLocaleString('zh-CN')}</small>}
          </dd>
        </div>;
      })}
    </dl>
    <div className="between wrap-row">
      <span className="muted tiny">FxTwitter · {formatDateTime(last.sampledAt)} · {post.samples.length} 次采样
        {prev && ` · 增减量对比 ${formatDateTime(prev.sampledAt)}`} · — 表示暂无数据</span>
      {post.media.length > 0 && <div className="row wrap-row">
        {post.media.map(({ type, url }, i) => <a key={url} href={url} className="origin-link tiny" target="_blank" rel="noopener noreferrer">
          {type === 'photo' ? '图片' : type === 'gif' ? '动图' : '视频'} {i + 1} <ExternalLink size={12} />
        </a>)}
      </div>}
    </div>
  </section>;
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

  async function read(first: boolean, metricsOnly = false) {
    setBusy('fetch');
    setError('');
    try {
      const result = await extractArticle(source.url, { article, relatedSources: source.relatedSources });
      if (!active.current) return;
      let next = result;
      if (metricsOnly) {
        if (!article.xPost || result.xPost?.id !== article.xPost.id) throw new Error('原帖不一致，互动数据未更新。');
        next = { ...article, xPost: { ...article.xPost, samples: result.xPost.samples } };
      }
      setArticle(next);
      setChanged(true);
      if (first || metricsOnly) await store(next);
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
  const post = article.xPost;
  const isX = post || xPostId(source.url) || source.relatedSources?.some(s => s.source === 'X' && xPostId(s.url));
  return <Modal title={isX ? 'X 推文正文' : '网页正文'} onClose={() => { if (busy !== 'save') onClose(); }} wide>
    <div className="capture-form">
      <div className="between wrap-row">
        <strong style={{ overflowWrap: 'anywhere' }}>{article.title}</strong>
        <a href={post ? article.url : source.url} className="origin-link" target="_blank" rel="noopener noreferrer">打开原文 <ExternalLink size={14} /></a>
      </div>
      {post && <PostDetails post={post} sample={!xPostId(source.url)} />}
      <p className="quiet-note" role="status">{busy === 'fetch' ? (isX ? '正在通过 FxTwitter 读取公开推文…' : '正在提取公开网页…') : busy === 'save' ? '正在写入本机…'
        : changed ? '内容已更改，保存后更新本机正文。' : persisted ? '已存入灵感，原笔记保留。'
        : '可手动粘贴原文摘录。正文只保存在本机。'}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <label className="field">正文 Markdown · {article.markdown.length.toLocaleString()} 字符
        <textarea rows={13} aria-label="正文 Markdown" value={article.markdown} disabled={!!busy} maxLength={100000}
          placeholder="无法读取的网页，可粘贴有权使用的原文或摘录。"
          onChange={e => { setArticle({ ...article, markdown: e.target.value }); setChanged(true); setError(''); }} />
      </label>
      <div className="modal-actions between wrap-row">
        {post && <button className="button" disabled={!!busy || changed} onClick={() => void read(false, true)}>
          <RefreshCw size={15} />刷新互动
        </button>}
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
