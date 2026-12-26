import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react';
import { ArrowLeft, Bold, Check, Cloud, Copy, FileText, Heading2, ImagePlus, List, Plus, Send, Trash2, X } from 'lucide-react';
import { AssetDownload } from '../components/AssetDownload';
import { AssetImage } from '../components/AssetImage';
import { PageHeader } from '../components/PageHeader';
import { SaveStatus } from '../components/Shell';
import { draftTitle, plainText } from '../lib/drafts';
import type { Asset, Draft, SaveState } from '../types';

interface EditorPageProps {
  draft: Draft;
  assets: Asset[];
  saveState: SaveState;
  online: boolean;
  onSave: (draft: Draft, additions?: Asset[]) => Promise<Draft>;
  onCopy: (draft: Draft) => void;
  onBack: () => void;
  onNew: () => void;
  onConfirm: (draft: Draft) => void;
  onToast: (message: string) => void;
}

function MarkdownPreview({ draft }: { draft: Draft }) {
  return <div className="markdown-preview">{draft.kind === 'long' && draft.title.trim() && <h3># {draft.title.trim()}</h3>}{draft.body.split('\n').map((line, index) => {
    if (/^#{1,6}\s/.test(line)) return <h3 key={index}>{line.replace(/^#{1,6}\s+/, '')}</h3>;
    if (/^-\s/.test(line)) return <div className="preview-list-item" key={index}>• {line.replace(/^-\s+/, '')}</div>;
    return <p key={index}>{plainText(line) || ' '}</p>;
  })}</div>;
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

export function EditorPage({ draft: initialDraft, assets, saveState, online, onSave, onCopy, onBack, onNew, onConfirm, onToast }: EditorPageProps) {
  const [draft, setDraft] = useState(initialDraft);
  const [view, setView] = useState<'write' | 'preview'>('write');
  const baselineRef = useRef(initialDraft);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const draftAssets = assets.filter((asset) => draft.assetIds.includes(asset.id));

  useEffect(() => {
    const baseline = baselineRef.current;
    if (initialDraft.id !== baseline.id) {
      baselineRef.current = initialDraft;
      setDraft(initialDraft);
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

  const update = (next: Draft, additions: Asset[] = []) => {
    setDraft(next);
    void onSave(next, additions).catch(() => undefined);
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
    }
  };

  const format = (prefix: string, suffix = '') => {
    const field = textarea.current;
    if (!field) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const selected = draft.body.slice(start, end) || '在这里输入';
    const body = `${draft.body.slice(0, start)}${prefix}${selected}${suffix}${draft.body.slice(end)}`;
    update({ ...draft, body });
    requestAnimationFrame(() => { field.focus(); field.setSelectionRange(start + prefix.length, start + prefix.length + selected.length); });
  };

  const markReady = async () => {
    if (!draft.body.trim()) return onToast('先写下正文，再标为就绪');
    const next = { ...draft, status: 'ready' as const, title: draft.title.trim() };
    await onSave(next);
    onToast('已加入待发布库存');
    onBack();
  };

  return <><PageHeader title="创作" description={draft.kind === 'long' ? '长文' : '短帖'}><button className="button desktop-action" onClick={onNew}><Plus size={16} />新建</button><button className="button button-primary" disabled={!draft.body.trim()} onClick={() => onConfirm(draft)}><Send size={16} />确认发布</button></PageHeader>
    <div className="editor-layout">
      <section className="panel editor-paper">
        <div className="editor-top between"><button className="text-button" onClick={onBack}><ArrowLeft size={15} />返回</button><SaveStatus state={saveState} online={online} /></div>
        <div className="editor-title-wrap"><input className="editor-title" aria-label="稿件标题" placeholder="给这篇稿件起个标题" value={draft.title} onChange={(event) => update({ ...draft, title: event.target.value })} /><input className="editor-topic" aria-label="所属选题" placeholder="所属选题，例如：X Batch 开发日志" value={draft.topic} onChange={(event) => update({ ...draft, topic: event.target.value })} /></div>
        <div className="editor-toolbar"><div className="kind-switch"><button className={draft.kind === 'short' ? 'selected' : ''} onClick={() => update({ ...draft, kind: 'short' })}>短帖</button><button className={draft.kind === 'long' ? 'selected' : ''} onClick={() => update({ ...draft, kind: 'long' })}>长文</button></div><span className="toolbar-divider" /><button className="icon-button" title="加粗" aria-label="加粗" onClick={() => format('**', '**')}><Bold size={17} /></button><button className="icon-button" title="二级标题" aria-label="二级标题" onClick={() => format('## ')}><Heading2 size={17} /></button><button className="icon-button" title="列表" aria-label="列表" onClick={() => format('- ')}><List size={17} /></button><span className="toolbar-divider" /><button className="icon-button" title="添加图片" aria-label="添加图片" onClick={() => fileInput.current?.click()}><ImagePlus size={18} /></button><input ref={fileInput} className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple onChange={handleFile} /></div>
        <div className="mobile-editor-tabs"><button className={view === 'write' ? 'selected' : ''} onClick={() => setView('write')}>撰写</button><button className={view === 'preview' ? 'selected' : ''} onClick={() => setView('preview')}>预览</button></div>
        <div className={`editor-write-view ${view === 'preview' ? 'mobile-hidden' : ''}`}><textarea ref={textarea} className="editor-body" aria-label="稿件正文" placeholder="写下一个发现，或者直接粘贴截图…" value={draft.body} onChange={(event) => update({ ...draft, body: event.target.value })} onPaste={handlePaste} spellCheck="false" />
          {draftAssets.length > 0 && <div className="editor-assets">{draftAssets.map((asset) => <figure key={asset.id}><AssetImage asset={asset} alt="稿件配图" width={640} height={420} /><button className="asset-remove" aria-label={`移除图片 ${asset.name}`} title="从当前稿件移除，历史发布快照不受影响" onClick={() => update({ ...draft, assetIds: draft.assetIds.filter((id) => id !== asset.id) })}><X size={16} /></button><figcaption><span>{asset.name}</span>{!asset.synced && <Cloud size={13} />}<AssetDownload asset={asset} label="保存" /></figcaption></figure>)}</div>}
        </div>
        <div className="editor-bottom between"><span className="muted small">{draft.body.length} 字 · 支持 Markdown 与粘贴截图</span><div className="row"><button className="button button-small" onClick={() => onCopy(draft)}><Copy size={15} />复制</button>{draft.status === 'ready' ? <span className="tag tag-green"><Check size={13} />已就绪</span> : <button className="button button-primary button-small" onClick={() => void markReady().catch(() => onToast('保存失败，请复制正文备份后重试'))}>标为就绪</button>}</div></div>
      </section>
      <aside className={`panel editor-preview ${view === 'write' ? 'mobile-hidden' : ''}`}><div className="preview-head between"><span className="eyebrow">手机预览</span><FileText size={16} /></div><div className="preview-account"><span className="avatar">XB</span><div><strong>我的 X 稿件</strong><span>发布效果预览</span></div></div><h2>{draftTitle(draft)}</h2><MarkdownPreview draft={draft} />{draftAssets.map((asset) => <AssetImage key={asset.id} asset={asset} alt="发布效果预览" className="preview-image" width={640} height={420} />)}<p className="quiet-note">预览仅用于检查换行与图片，实际样式以 X 为准。</p></aside>
    </div>
    {draft.assetIds.length > 0 && <p className="editor-retention"><Trash2 size={13} />移除配图只影响当前稿件，已发布记录仍保留原图。</p>}
  </>;
}
