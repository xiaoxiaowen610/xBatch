import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ExternalLink, RefreshCw, Save } from 'lucide-react';
import { extractArticle, readingTarget } from '../lib/article';
import { PasteButton } from './CaptureNote';
import { MarkdownPreview } from './MarkdownPreview';
import { formatDateTime } from '../lib/format';
import { X_METRICS, xMetricKeys, xPostId } from '../lib/fxTwitter';
import type { Material, XPost } from '../types';
import type { MergeableSourceItem } from './MergeResearchModal';
import { Modal } from './Modal';
import { ReadingSteps, type ReadingNavigation } from './ReadingSteps';

type Article = NonNullable<Material['article']>;

interface Props {
  source: MergeableSourceItem;
  preview?: boolean;
  navigation?: ReadingNavigation;
  previews?: Map<string, Article>;
  onNote?: (postUrl?: string) => void;
  onSave: (article: Article) => Promise<Material>;
  onWrite: (material?: Material) => void;
  onClose: () => void;
}

function safeExternalUrl(raw: string) {
  try {
    const url = new URL(raw);
    if (!url.username && !url.password && /^https?:$/.test(url.protocol)) return url.href;
  } catch { /* No valid link to open. */ }
}

// Hide README badges in the reading view. Keep the original Markdown for saving.
function cleanReadme(text: string) {
  return text.replace(/<img\b[^>]*>/gi, '').replace(/<\/?(?:p|a|picture|source|br|div|h[1-6])\b[^>]*>/gi, '')
    .replace(/\[?!\[[^\]\n]*\]\([^\n)]*\)(?:\]\([^\n)]*\))?/g, '').replace(/\n{3,}/g, '\n\n').trim() || text;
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

export function ArticleModal({ source, preview = false, navigation, previews, onNote, onSave, onWrite, onClose }: Props) {
  const [reading, setReading] = useState(preview);
  const [postLink, setPostLink] = useState('');
  const target = readingTarget(source.url, source);
  const isX = target?.kind === 'x';
  const needsPost = isX && !target.id;
  const canFrame = target?.kind === 'web' && target.url.origin !== window.location.origin;
  const showFrame = reading && canFrame;
  const bodyRef = useRef<HTMLDivElement>(null);
  // A short-lived cache is owned by this reading session, never by the
  // material inbox. Going back must not save previews or overwrite edits.
  const cacheKey = source.discoverId || source.key;
  const cached = preview && !source.article ? previews?.get(cacheKey) : undefined;
  const [article, setArticle] = useState<Article>(source.article || cached || {
    title: source.title, markdown: '', url: source.url, fetchedAt: '',
  });
  const [saved, setSaved] = useState<Material>();
  const [changed, setChanged] = useState(!!cached);
  const [busy, setBusy] = useState<'fetch' | 'save' | null>(null);
  const [error, setError] = useState('');
  const started = useRef(false);
  const active = useRef(true);
  const request = useRef<AbortController | null>(null);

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

  async function read(first: boolean, metricsOnly = false, override?: string) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy('fetch');
    setError('');
    try {
      const link = override || (needsPost && article.xPost ? article.url : source.url);
      const result = await extractArticle(link, { article, relatedSources: source.relatedSources }, controller.signal);
      if (!active.current) return;
      let next = result;
      if (metricsOnly) {
        if (!article.xPost || result.xPost?.id !== article.xPost.id) throw new Error('原帖不一致，互动数据未更新。');
        next = { ...article, xPost: { ...article.xPost, samples: result.xPost.samples } };
      }
      if (previews && reading && !first && !metricsOnly) {
        previews.set(cacheKey, next);
        if (previews.size > 5) previews.delete(previews.keys().next().value!);
      }
      setArticle(next);
      setChanged(true);
      if (first || metricsOnly) await store(next);
    } catch (e) {
      if (active.current) setError(e instanceof Error ? e.message : '提取失败，可以手动粘贴摘录。');
    } finally {
      request.current = null;
      if (active.current) setBusy(null);
    }
  }

  useEffect(() => {
    active.current = true;
    if (!source.article && !cached && !showFrame && target && !needsPost && !started.current) {
      started.current = true;
      void read(!preview);
    }
    return () => {
      active.current = false;
      // StrictMode replays this effect synchronously. Cancel only on real unmount.
      queueMicrotask(() => { if (!active.current) request.current?.abort(); });
    };
  }, []);

  const persisted = saved?.article || source.article;
  const post = article.xPost;
  const original = post ? article.url : target?.href || safeExternalUrl(source.url);
  const showPostInput = needsPost && !post && !persisted && !article.markdown;
  const external = original && <a href={original} className="origin-link" target="_blank" rel="noopener noreferrer">
    {showPostInput ? '打开 X 话题' : '打开原文'} <ExternalLink size={14} />
  </a>;
  const saving = busy === 'save';
  const step = (direction: -1 | 1) => {
    if (!navigation || saving) return;
    const index = navigation.index + direction;
    if (index < 0 || index >= navigation.count) return;
    active.current = false;
    request.current?.abort();
    navigation.onStep(direction);
  };
  const close = () => {
    if (saving) return;
    active.current = false;
    request.current?.abort();
    onClose();
  };
  const githubLabel = target?.kind === 'github' ? (target.tag ? '版本说明' : '项目 README') : '';
  const status = busy === 'fetch' ? (isX ? '正在通过 FxTwitter 读取公开推文…' :
    githubLabel ? '正在读取' + githubLabel + '…' : '正在提取公开网页…')
    : saving ? '正在写入本机…' : changed ? (reading ? '仅预览，尚未保存' : '保存后更新本机正文。')
    : persisted ? '已存入灵感，原笔记保留。' : '';
  const next = !changed && persisted
    ? <button className="button button-primary" disabled={!!busy} onClick={() => onWrite(saved)}>
        用正文起稿 <ArrowRight size={15} /></button>
    : <button className="button button-primary" disabled={!!busy || !changed || !article.markdown.trim()}
        onClick={() => void store(article)}><Save size={15} />保存正文</button>;

  function toEditor() {
    setReading(false);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    if (showFrame && !persisted && !changed) void read(true);
  }

  const entry = showPostInput && <div className="post-url-entry">
    <label className="field">
      <span>该链接没有样本原帖。请从 X 复制一条公开帖子链接。</span>
      <input type="url" aria-label="X 原帖链接" placeholder="https://x.com/作者/status/…" value={postLink}
        disabled={!!busy} onChange={event => { setPostLink(event.target.value); setError(''); }} />
    </label>
    <div className="between">
      <PasteButton onPaste={setPostLink} onError={setError} />
      <button type="button" className="button button-small" disabled={!!busy || !postLink.trim()} onClick={() => {
        const id = xPostId(postLink.trim());
        if (!id) return setError('请粘贴带 /status/ 数字编号的公开 X 帖子链接。');
        void read(!reading, false, 'https://x.com/i/status/' + id);
      }}>读取原帖</button>
    </div>
  </div>;

  const alert = error ? <p className="form-error" role="alert">{error}</p>
    : !target && <p className="form-error" role="alert">仅支持公开 HTTPS 地址，请检查原始链接或粘贴摘录。</p>;
  const loading = status && <p className="quiet-note" role="status">{status}</p>;
  const sample = !xPostId(source.url) || !!source.discoverId?.startsWith('trend-X-');
  const detail = post && <PostDetails post={post} sample={sample} />;

  if (reading) return <Modal title={isX ? 'X 原帖' : githubLabel || '原文阅读'}
    headerActions={navigation && <ReadingSteps {...navigation} onStep={step} disabled={saving} />}
    onStep={navigation && !saving ? step : undefined}
    onClose={close} wide bodyRef={bodyRef} footer={
      <div className="reader-actions">
        {external}
        {onNote && <button className="text-button" type="button" onClick={() => onNote(post ? article.url : undefined)} disabled={saving}>记观点</button>}
        {showFrame || !article.markdown
          ? <button type="button" className="button button-primary" disabled={!!busy}
              onClick={toEditor}>{persisted ? '查看正文' : showFrame ? '提取正文' : '手贴摘录'}</button>
          : next}
      </div>
    }>
    {showFrame ? <div className="reader-web">
      <p className="muted tiny"><b>{target.url.hostname}</b> · 若网页空白或提示拒绝连接，请点「打开原文」</p>
      <iframe title="原文网页" src={target.href} sandbox="allow-scripts" referrerPolicy="no-referrer" />
    </div> : <div className="reader-text">
      {entry}
      {alert}
      {loading}
      {post ? <div className="row wrap-row">
        <strong>{post.authorName} @{post.handle}</strong>
        {sample && <span className="tag tag-blue">话题样本原帖</span>}
      </div> : <strong>{article.title}</strong>}
      {article.markdown && <article className="reader-copy">
        {githubLabel ? <MarkdownPreview body={cleanReadme(article.markdown)} /> : article.markdown}
      </article>}
      {detail && <details className="score-details"><summary>互动数据与媒体</summary>{detail}</details>}
      {error && !article.markdown && !showPostInput && <button type="button" className="button" disabled={!!busy}
        onClick={() => void read(false)}>重新读取</button>}
      {article.markdown && <button type="button" className="text-button" disabled={!!busy} onClick={toEditor}>编辑正文</button>}
    </div>}
  </Modal>;

  return <Modal title={isX ? 'X 推文正文' : '网页正文'} onClose={close} wide bodyRef={bodyRef} footer={
    <div className="reader-actions">
      {post && <button className="button button-small" disabled={!!busy || changed} onClick={() => void read(false, true)}>
        <RefreshCw size={15} />刷新互动
      </button>}
      {!showPostInput && target && <button className="button button-ghost" disabled={!!busy || changed} onClick={() => void read(!persisted)}>
        <RefreshCw size={15} />重新提取
      </button>}
      {next}
    </div>
  }>
    <div className="capture-form">
      <div className="between wrap-row">
        <strong style={{ overflowWrap: 'anywhere' }}>{article.title}</strong>
        {external}
        {canFrame && <button className="text-button" disabled={!!busy || changed} onClick={() => setReading(true)}>站内查看</button>}
      </div>
      {entry}
      {detail}
      {loading}
      {alert}
      <div className="field">
        <div className="between">
          <span>正文 Markdown · {article.markdown.length.toLocaleString()} 字符</span>
          {!busy && !article.markdown && !showPostInput && <PasteButton onPaste={value => {
            if (value.length > 100_000) return setError('摘录超过 10 万字符，请缩短后重试。');
            setArticle({ ...article, markdown: value });
            setChanged(true);
            setError('');
          }} onError={setError} />}
        </div>
        <textarea rows={10} aria-label="正文 Markdown" value={article.markdown} disabled={!!busy} maxLength={100000}
          placeholder="无法读取的网页，可粘贴有权使用的原文或摘录。"
          onChange={e => { setArticle({ ...article, markdown: e.target.value }); setChanged(true); setError(''); }} />
      </div>
    </div>
  </Modal>;
}
