import { useState } from 'react';
import { Check, Copy, Download, FilePenLine, GitCompareArrows, History } from 'lucide-react';
import { draftTitle } from '../lib/drafts';
import { saveDraftVersion } from '../lib/versions';
import { angles, buildAngle, buildTemplate, checkDraft, templates } from '../lib/writing';
import type { Draft, Material } from '../types';
import { Modal } from './Modal';
import '../writing.css';

interface WritingToolsProps {
  draft: Draft;
  materials: Material[];
  recent: Draft[];
  getSelection: () => string;
  onDerive?: (draft: Draft, body: string, title: string) => Promise<void>;
  onChange: (body: string) => void;
  onMarkdown: () => void;
  onOpenVersions?: () => void;
  onExportBlogMd?: () => void;
}

export function WritingTools({ draft, materials, recent, getSelection, onDerive, onChange, onMarkdown, onOpenVersions, onExportBlogMd }: WritingToolsProps) {
  const [tool, setTool] = useState<'模板起稿' | '拆成短帖' | '发布前检查'>();
  const [selection, setSelection] = useState('');
  const close = () => setTool(undefined);

  return <>
    <div className="writing-tools">
      <button onClick={() => setTool('模板起稿')}><FilePenLine size={15} />模板起稿</button>
      {onDerive && <button onClick={() => { setSelection(getSelection()); setTool('拆成短帖'); }} disabled={!draft.body.trim()}>
        <GitCompareArrows size={15} />拆成短帖
      </button>}
      <button onClick={() => setTool('发布前检查')}><Check size={15} />发布前检查</button>
      {onOpenVersions && <button onClick={onOpenVersions}><History size={15} />版本对比</button>}
      {onExportBlogMd && <button disabled={!draft.body.trim()} onClick={onExportBlogMd}><Download size={15} />导出 .md</button>}
      <button disabled={!draft.body.trim()} onClick={onMarkdown}><Copy size={15} />复制 Markdown</button>
    </div>
    {tool && <Modal title={tool} onClose={close}>
      {tool === '模板起稿' && <TemplateForm draft={draft} onInsert={(block) => {
        if (draft.body.trim()) void saveDraftVersion(draft, '插入模板前');
        const refs = draft.body.indexOf('\n\n参考出处\n');
        const end = refs < 0 ? draft.body.length : refs;
        onChange(draft.body.trim() ? `${draft.body.slice(0, end)}\n\n${block}${draft.body.slice(end)}` : block);
        close();
      }} />}
      {tool === '拆成短帖' && onDerive && <DeriveForm draft={draft} selection={selection} onCreate={onDerive} />}
      {tool === '发布前检查' && <ReviewForm draft={draft} materials={materials} recent={recent} onFinish={(body) => {
        if (body !== draft.body) {
          void saveDraftVersion(draft, '应用检查修改前');
          onChange(body);
        }
        close();
      }} />}
    </Modal>}
  </>;
}

function TemplateForm({ draft, onInsert }: { draft: Draft; onInsert: (block: string) => void }) {
  const [template, setTemplate] = useState<keyof typeof templates>('教程');
  const [lead, setLead] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [keepGaps, setKeepGaps] = useState(true);
  const block = buildTemplate(draft.kind, template, lead, fields, keepGaps);
  const hasContent = Boolean(lead.trim() || draft.body.trim() || templates[template].some((name) => fields[name]?.trim()));

  return <>
    <div className="writing-options">
      {(Object.keys(templates) as (keyof typeof templates)[]).map((name) => <button key={name}
        aria-pressed={template === name} onClick={() => setTemplate(name)}>{name}</button>)}
    </div>
    <label className="field">一句话说清主题
      <input value={lead} onChange={(e) => setLead(e.target.value)} placeholder={draft.body.trim() ? '已有正文，可跳过' : '例如，用同一段提示词对比两个模型'} />
    </label>
    {templates[template].map((label) => <label className="field" key={label}>{label}
      <textarea rows={1} value={fields[label] || ''} placeholder="选填" onChange={(e) => setFields({ ...fields, [label]: e.target.value })} />
    </label>)}
    <label className="writing-check"><input type="checkbox" checked={keepGaps} onChange={(e) => setKeepGaps(e.target.checked)} />空白项保留「待补」提示</label>
    <div className="modal-actions">
      <button className="button button-primary" disabled={!block || !hasContent} onClick={() => onInsert(block)}>
        {draft.body.trim() ? '追加到正文' : '插入模板'}
      </button>
    </div>
  </>;
}

function DeriveForm({ draft, selection, onCreate }: { draft: Draft; selection: string; onCreate: NonNullable<WritingToolsProps['onDerive']> }) {
  const [angle, setAngle] = useState<keyof typeof angles>('结果');
  const [details, setDetails] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const body = buildAngle(draft, selection, angle, details[angle] || '');

  const create = async () => {
    setBusy(true);
    try {
      await onCreate(draft, body, `${draftTitle(draft)} · ${angle}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '创建短帖失败，请重试。');
      setBusy(false);
    }
  };

  return <>
    <p className="modal-intro">{selection ? '已使用选中段落' : '默认使用首行，也可以先在正文中选中一段'}。另存为同题短帖，原稿不变。</p>
    <div className="writing-options angles">
      {(Object.keys(angles) as (keyof typeof angles)[]).map((name) => <button key={name}
        aria-pressed={angle === name} onClick={() => setAngle(name)}>{name}</button>)}
    </div>
    <label className="field">{angles[angle]}
      <textarea rows={3} value={details[angle] || ''} placeholder="可稍后补充" onChange={(e) => setDetails({ ...details, [angle]: e.target.value })} />
    </label>
    <div className="writing-sample">{body}</div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="modal-actions">
      <button className="button button-primary" disabled={busy} onClick={() => void create()}>{busy ? '保存中' : '另存为短帖'}</button>
    </div>
  </>;
}

function ReviewForm({ draft, materials, recent, onFinish }: Pick<WritingToolsProps, 'draft' | 'materials' | 'recent'> & { onFinish: (body: string) => void }) {
  const [snapshot] = useState(() => ({ body: draft.body, issues: checkDraft(draft, materials, recent) }));
  const [choices, setChoices] = useState<Record<number, 'accept' | 'ignore' | undefined>>({});
  const [edits, setEdits] = useState<Record<number, string>>({});
  if (draft.body !== snapshot.body) return <p role="alert">正文已更新，请关闭后重新检查。</p>;

  let body = snapshot.body;
  snapshot.issues.forEach(({ original, replacement }, index) => {
    if (choices[index] !== 'accept') return;
    const change = edits[index] ?? replacement ?? '';
    body = original ? body.replace(original, () => change) : `${body}\n\n${change}`;
  });

  return <>
    <p className="modal-intro">本机规则检查 · 不上传正文。{snapshot.issues.length ? '逐项确认后再写回，关闭窗口保留原稿。' : '未发现明显问题，事实与署名仍需自行确认。'}</p>
    {snapshot.issues.map(({ label, original, reason, replacement }, index) => (
      <section className="writing-review" key={label}>
        <strong>{label}</strong>
        <p>{reason}</p>
        {original && <blockquote>{original}</blockquote>}
        {choices[index] ? <div className="between">
          <span>{choices[index] === 'accept' ? '已接受' : '已忽略'}</span>
          <button className="text-button" onClick={() => setChoices({ ...choices, [index]: undefined })}>撤销</button>
        </div> : <>
          {replacement !== undefined && <label className="field">{original ? '建议改为' : '建议补充'}
            <textarea rows={2} value={edits[index] ?? replacement} placeholder="删除原句" onChange={(e) => setEdits({ ...edits, [index]: e.target.value })} />
          </label>}
          <div className="row">
            <button className="button button-small" onClick={() => setChoices({ ...choices, [index]: 'ignore' })}>忽略</button>
            {replacement !== undefined && <button className="button button-small button-soft-blue" onClick={() => setChoices({ ...choices, [index]: 'accept' })}>接受</button>}
          </div>
        </>}
      </section>
    ))}
    {body !== draft.body && <div className="writing-sample">{body}</div>}
    <div className="modal-actions">
      <button className="button button-primary" disabled={body !== draft.body && !body.trim()} onClick={() => onFinish(body)}>
        {body === draft.body ? '返回编辑' : '应用修改'}
      </button>
    </div>
  </>;
}
