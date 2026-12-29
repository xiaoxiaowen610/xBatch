import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react';
import { ArrowLeft, Bold, BookOpen, Check, Cloud, Code2, Copy, Eye, FileText, Heading2, ImagePlus, Link2, List, Maximize2, Minimize2, Plus, Trash2, X } from 'lucide-react';
import { AssetDownload } from '../components/AssetDownload';
import { AssetImage } from '../components/AssetImage';
import { Modal } from '../components/Modal';
import { PostLink } from '../components/PostActions';
import { PageHeader } from '../components/PageHeader';
import { ReferenceMaterialsPanel } from '../components/ReferenceMaterialsPanel';
import { SaveStatus } from '../components/Shell';
import { VersionHistoryModal } from '../components/VersionHistoryModal';
import { WritingTools } from '../components/WritingTools';
import { MarkdownPreview } from '../components/MarkdownPreview';
import { buildBlogMarkdownExport } from '../lib/longform';
import { saveDraftVersion } from '../lib/versions';
import type { Asset, Draft, Material, SaveState } from '../types';

interface EditorPageProps {
  draft: Draft;
  assets: Asset[];
  relatedMaterials?: Material[];
  onSaveMaterialArticle?: (material: Material, article: NonNullable<Material['article']>) => Promise<Material>;
  recentDrafts?: Draft[];
  readyBlock?: string;
  onDerive?: (draft: Draft, body: string, title: string) => Promise<void>;
  saveState: SaveState;
  online: boolean;
  onSave: (draft: Draft, additions?: Asset[]) => Promise<Draft>;
  onCopy: (draft: Draft, markdown?: boolean) => void;
  onBack: () => void;
  onNew: () => void;
  onOpenX?: (draft: Draft) => void | false;
  onConfirm: (draft: Draft) => void;
  onToast: (message: string) => void;
}

function sameDraftContent(a: Draft, b: Draft) {
  return a.title === b.title
    && a.body === b.body
    && a.topic === b.topic
    && a.kind === b.kind
    && a.status === b.status
    && a.assetIds.length === b.assetIds.length
    && a.assetIds.every((id, index) => id === b.assetIds[index]);
}

export function EditorPage({ draft: initialDraft, assets, relatedMaterials = [], onSaveMaterialArticle, recentDrafts = [], readyBlock, onDerive, saveState, online, onSave, onCopy, onBack, onNew, onConfirm, onOpenX, onToast }: EditorPageProps) {
  const [draft, setDraft] = useState(initialDraft);
  const [view, setView] = useState<'write' | 'preview'>('write');
  const [sideTab, setSideTab] = useState<'preview' | 'refs'>('preview');
  const [refsOpen, setRefsOpen] = useState(false);
  const [metaOpen, setMetaOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(initialDraft.kind === 'long');
  const cursor = useRef<{ start: number; end: number; body: string } | null>(null);
  function rememberCursor(field: HTMLTextAreaElement) {
    cursor.current = { start: field.selectionStart, end: field.selectionEnd, body: field.value };
  }
  const [focusMode, setFocusMode] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const baselineRef = useRef(initialDraft);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const draftAssets = assets.filter((asset) => draft.assetIds.includes(asset.id));

  useEffect(() => {
    const baseline = baselineRef.current;
    if (initialDraft.id !== baseline.id) {
      baselineRef.current = initialDraft;
      setDraft(initialDraft);
      setMetaOpen(false);
      setFormatOpen(initialDraft.kind === 'long');
      return;
    }
    setDraft((current) => {
      if (sameDraftContent(current, baseline) || sameDraftContent(current, initialDraft)) {
        baselineRef.current = initialDraft;
        return initialDraft;
      }
      return current;
    });
  }, [initialDraft]);

  useEffect(() => {
    if (relatedMaterials.length === 0 && sideTab === 'refs') {
      setSideTab('preview');
    }
  }, [relatedMaterials.length, sideTab]);

  const update = (next: Draft, additions: Asset[] = []) => {
    setDraft(next);
    void onSave(next, additions).catch(() => undefined);
  };

  const insertAtCursor = (snippet: string, toastMessage?: string) => {
    const clean = snippet.trim();
    if (!clean) return;
    const field = textarea.current;
    if (field && document.activeElement === field) rememberCursor(field);
    const selection = cursor.current?.body === draft.body ? cursor.current : null;
    const start = selection?.start ?? draft.body.length;
    const end = selection?.end ?? draft.body.length;
    const before = draft.body.slice(0, start);
    const after = draft.body.slice(end);
    const leading = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
    const trailing = after && !after.startsWith('\n') ? '\n\n' : '';
    const body = `${before}${leading}${clean}${trailing}${after}`;
    const nextPos = before.length + leading.length + clean.length;
    setView('write');
    cursor.current = { start: nextPos, end: nextPos, body };
    update({ ...draft, body });
    if (toastMessage) onToast(toastMessage);
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(nextPos, nextPos);
    });
  };

  const addFiles = (files: File[]) => {
    const allowed = files.filter((file) => /^image\/(png|jpeg|webp|gif)$/.test(file.type));
    if (!allowed.length) return onToast('请选择 PNG、JPG、WebP 或 GIF 图片');
    if (allowed.some((file) => file.size > 10 * 1024 * 1024)) return onToast('单张图片请控制在 10 MB 以内');
    if (draft.assetIds.length + allowed.length > 4) return onToast('首版每份稿件最多保留 4 张图片');
    const additions = allowed.map((file): Asset => ({
      id: crypto.randomUUID(), draftId: draft.id, blob: file, mimeType: file.type, name: file.name || `截图-${Date.now()}.png`, createdAt: new Date().toISOString(), synced: false,
    }));
    update({ ...draft, assetIds: [...draft.assetIds, ...additions.map((asset) => asset.id)] }, additions);
  };

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    addFiles(Array.from(event.target.files || []));
    event.target.value = '';
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files);
    if (files.length) {
      event.preventDefault();
      addFiles(files);
      return;
    }
    const pastedText = event.clipboardData.getData('text/plain');
    if (pastedText && /(\r\n|\n{3,}|[ \t]+\n)/.test(pastedText)) {
      event.preventDefault();
      const cleaned = pastedText
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n');
      const field = textarea.current;
      const start = field?.selectionStart ?? draft.body.length;
      const end = field?.selectionEnd ?? draft.body.length;
      const body = `${draft.body.slice(0, start)}${cleaned}${draft.body.slice(end)}`;
      update({ ...draft, body });
      requestAnimationFrame(() => {
        field?.focus();
        field?.setSelectionRange(start + cleaned.length, start + cleaned.length);
      });
    }
  };

  const format = (prefix: string, suffix = '', placeholder = '在这里输入') => {
    const field = textarea.current;
    if (!field) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const selected = draft.body.slice(start, end) || placeholder;
    const body = `${draft.body.slice(0, start)}${prefix}${selected}${suffix}${draft.body.slice(end)}`;
    update({ ...draft, body });
    requestAnimationFrame(() => { field.focus(); field.setSelectionRange(start + prefix.length, start + prefix.length + selected.length); });
  };

  const markReady = async () => {
    if (!draft.body.trim()) return onToast('先写下正文，再标为就绪');
    void saveDraftVersion(draft, '标为就绪前');
    const next = { ...draft, status: 'ready' as const, title: draft.title.trim() };
    await onSave(next);
    onToast('已加入待发布库存');
    onBack();
  };

  const exportBlogMarkdown = () => {
    const { filename, content } = buildBlogMarkdownExport(draft, assets);
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast('已导出带头信息的博客 Markdown');
  };

  const openView = (next: 'write' | 'preview') => {
    setView(next);
    if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  };

  const showingDesktopRefs = sideTab === 'refs' && view !== 'preview' && relatedMaterials.length > 0;

  return <>
    <div className="desktop-editor-head">
      <PageHeader title="创作" description={draft.kind === 'long' ? '长文' : '短帖'}>
        <button className="button desktop-action" onClick={onNew}><Plus size={16} />新建</button>
      </PageHeader>
    </div>
    <div className={`editor-layout ${focusMode ? 'is-focus' : ''}`}>
      <section className={`panel editor-paper ${view === 'preview' ? 'mobile-hidden' : ''}`}>
        <div className="editor-top between">
          <button className="text-button" onClick={onBack}><ArrowLeft size={15} />返回</button>
          <div className="row editor-top-right">
            <SaveStatus state={saveState} online={online} />
            {relatedMaterials.length > 0 && (
              <button type="button" className="button button-small mobile-ref-btn" onClick={() => setRefsOpen(true)}>
                <BookOpen size={14} />素材 ({relatedMaterials.length})
              </button>
            )}
            <button type="button" className="button button-small mobile-preview-btn" onClick={() => openView('preview')}>
              <Eye size={14} />预览
            </button>
          </div>
        </div>
        {draft.kind === 'short' && (
          <button
            type="button"
            className="editor-meta-toggle"
            aria-expanded={metaOpen || Boolean(draft.title.trim() || draft.topic.trim())}
            onClick={() => setMetaOpen(!metaOpen)}
          >
            <span>{metaOpen ? '收起标题和选题' : draft.title || draft.topic || '添加标题或选题（可选）'}</span>
            <b>{metaOpen ? '−' : '+'}</b>
          </button>
        )}
        <div
          className={`editor-title-wrap ${
            draft.kind === 'short' && !metaOpen && !draft.title.trim() && !draft.topic.trim()
              ? 'is-collapsed'
              : draft.kind === 'short' && !metaOpen
                ? 'mobile-hidden'
                : ''
          }`}
        >
          <input className="editor-title" aria-label="稿件标题" placeholder="给这篇稿件起个标题" value={draft.title} onChange={(event) => update({ ...draft, title: event.target.value })} />
          <input className="editor-topic" aria-label="所属选题" placeholder="所属选题，例如：Agent 工作流" value={draft.topic} onChange={(event) => update({ ...draft, topic: event.target.value })} />
        </div>
        <div className="editor-toolbar">
          <div className="kind-switch">
            <button
              className={draft.kind === 'short' ? 'selected' : ''}
              onClick={() => {
                setFormatOpen(false);
                update({ ...draft, kind: 'short' });
              }}
            >
              短帖
            </button>
            <button
              className={draft.kind === 'long' ? 'selected' : ''}
              onClick={() => {
                setFormatOpen(true);
                update({ ...draft, kind: 'long' });
              }}
            >
              长文
            </button>
          </div>
          <span className="toolbar-divider" />
          <div className="editor-format-strip">
            <button className="icon-button" title="添加图片" aria-label="添加图片" onClick={() => fileInput.current?.click()}><ImagePlus size={18} /></button>
            {draft.kind === 'short' && (
              <button
                type="button"
                className={`button button-small editor-format-toggle ${formatOpen ? 'is-open' : ''}`}
                aria-expanded={formatOpen}
                onClick={() => setFormatOpen((open) => !open)}
              >
                格式
              </button>
            )}
            {(draft.kind === 'long' || formatOpen) && (
              <>
                <span className="toolbar-divider" />
                <button className="icon-button" title="加粗" aria-label="加粗" onClick={() => format('**', '**')}><Bold size={17} /></button>
                <button className="icon-button" title="二级标题" aria-label="二级标题" onClick={() => format('## ')}><Heading2 size={17} /></button>
                <button className="icon-button" title="列表" aria-label="列表" onClick={() => format('- ')}><List size={17} /></button>
                <button className="icon-button" title="插入链接" aria-label="插入链接" onClick={() => format('[', '](https://)', '链接说明')}><Link2 size={17} /></button>
                <button className="icon-button" title="代码块" aria-label="代码块" onClick={() => format('\n```\n', '\n```\n', '命令或代码')}><Code2 size={17} /></button>
              </>
            )}
            <button className="icon-button desktop-action" title={focusMode ? '退出专注模式' : '专注模式'} aria-label={focusMode ? '退出专注模式' : '专注模式'} onClick={() => setFocusMode((curr) => !curr)}>
              {focusMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          </div>
          <input ref={fileInput} className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple onChange={handleFile} />
          <WritingTools key={draft.id} draft={draft} materials={relatedMaterials} recent={recentDrafts}
            getSelection={() => {
              const field = textarea.current;
              return field ? draft.body.slice(field.selectionStart, field.selectionEnd).trim() : '';
            }}
            onDerive={onDerive}
            onChange={(body) => { setView('write'); update({ ...draft, body, status: 'draft' }); }}
            onMarkdown={() => onCopy(draft, true)}
            onOpenVersions={() => setVersionsOpen(true)}
            onExportBlogMd={exportBlogMarkdown}
          />
        </div>
        <div className="editor-write-view">
          <textarea ref={textarea} className="editor-body"
            onBlur={event => rememberCursor(event.currentTarget)} onSelect={event => rememberCursor(event.currentTarget)} aria-label="稿件正文" placeholder="直接写下你的观点或实测，支持粘贴截图…" value={draft.body} onChange={(event) => update({ ...draft, body: event.target.value })} onPaste={handlePaste} spellCheck="false" />
          {draftAssets.length > 0 && <div className="editor-assets">{draftAssets.map((asset) => <figure key={asset.id}><AssetImage asset={asset} alt="稿件配图" width={640} height={420} /><button className="asset-remove" aria-label={`移除图片 ${asset.name}`} title="从当前稿件移除，历史发布快照不受影响" onClick={() => update({ ...draft, assetIds: draft.assetIds.filter((id) => id !== asset.id) })}><X size={16} /></button><figcaption><span>{asset.name}</span>{!asset.synced && <Cloud size={13} />}<AssetDownload asset={asset} label="保存" /></figcaption></figure>)}</div>}
        </div>
      </section>
      {!focusMode && (
        <aside className={`panel editor-preview ${view === 'write' ? 'mobile-hidden' : ''}`}>
          {view === 'preview' && (
            <div className="preview-mobile-head between">
              <button type="button" className="text-button" onClick={() => openView('write')}><ArrowLeft size={15} />返回编辑</button>
              <span className="muted small">{draft.body.length} 字</span>
            </div>
          )}
          <div className="preview-head between">
            {relatedMaterials.length > 0 ? (
              <div className="preview-tabs" role="tablist" aria-label="右侧辅助视图">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sideTab === 'preview'}
                  className={sideTab === 'preview' ? 'selected' : ''}
                  onClick={() => setSideTab('preview')}
                >
                  手机预览
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sideTab === 'refs'}
                  className={sideTab === 'refs' ? 'selected' : ''}
                  onClick={() => setSideTab('refs')}
                >
                  参考素材 ({relatedMaterials.length})
                </button>
              </div>
            ) : (
              <>
                <span className="eyebrow">手机预览</span>
                <FileText size={16} />
              </>
            )}
          </div>
          {showingDesktopRefs ? (
            <div className="preview-refs-wrap">
              <ReferenceMaterialsPanel
                materials={relatedMaterials}
                draftBody={draft.body}
                onInsertText={insertAtCursor}
                onSaveArticle={onSaveMaterialArticle}
                onToast={onToast}
              />
            </div>
          ) : (
            <div className="preview-body-wrap">
              <div className="preview-account"><span className="avatar">XB</span><div><strong>我的 X 稿件</strong><span>发布效果预览</span></div></div>
              {draft.kind === 'long' && draft.title.trim() && <h2>{draft.title.trim()}</h2>}
              <MarkdownPreview body={draft.body} />
              {draftAssets.map((asset) => <AssetImage key={asset.id} asset={asset} alt="发布效果预览" className="preview-image" width={640} height={420} />)}
              <p className="quiet-note">预览仅用于检查换行与图片，实际样式以 X 为准。</p>
            </div>
          )}
        </aside>
      )}
    </div>
    {readyBlock && draft.body.trim() && <p className="writing-block">{readyBlock}</p>}
    <div className="editor-bottom between">
      <span className="muted small">{draft.body.length} 字{draft.assetIds.length ? ' · 配图请在 X 添加' : ' · 支持 Markdown 与粘贴截图'}</span>
      <div className="row">
        <button className="button button-small editor-copy" aria-label="复制" onClick={() => onCopy(draft)}><Copy size={15} /><span>复制</span></button>
        {draft.status === 'ready' && !readyBlock ? <span className="tag tag-green"><Check size={13} />已就绪</span> :
          <button className="button button-small" disabled={Boolean(readyBlock) || !draft.body.trim()}
            onClick={() => void markReady().catch(() => onToast('保存失败，请复制正文备份后重试'))}>标为就绪</button>}
        <button className="button button-small" disabled={!draft.body.trim()} onClick={() => onConfirm(draft)}>标记已发布</button>
        {onOpenX && <PostLink draft={draft} blocked={readyBlock} onOpenX={item => {
          if (onOpenX(item) === false) return false;
          setView('write');
        }} />}
      </div>
    </div>
    {draft.assetIds.length > 0 && <p className={`editor-retention ${view === 'preview' ? 'mobile-hidden' : ''}`}><Trash2 size={13} />移除配图只影响当前稿件，已发布记录仍保留原图。</p>}
    {refsOpen && relatedMaterials.length > 0 && (
      <Modal title={`参考素材与出处 · ${relatedMaterials.length} 条`} onClose={() => setRefsOpen(false)} wide>
        <ReferenceMaterialsPanel
          materials={relatedMaterials}
          draftBody={draft.body}
          onInsertText={(snippet, toastMessage) => {
            insertAtCursor(snippet, toastMessage);
            setRefsOpen(false);
          }}
          onSaveArticle={onSaveMaterialArticle}
          onToast={onToast}
        />
      </Modal>
    )}
    {versionsOpen && (
      <VersionHistoryModal
        draft={draft}
        onRestore={async (snapshot) => {
          const restored: Draft = {
            ...draft,
            title: snapshot.title,
            body: snapshot.body,
            topic: snapshot.topic,
            kind: snapshot.kind,
            status: 'draft',
            assetIds: snapshot.assetIds.filter((id) => assets.some((asset) => asset.id === id)),
          };
          setDraft(restored);
          await onSave(restored);
        }}
        onClose={() => setVersionsOpen(false)}
        onToast={onToast}
      />
    )}
  </>;
}
