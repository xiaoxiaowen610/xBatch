import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Copy, Sparkles } from 'lucide-react';
import { buildAiPrompt, parseAiResult, recoverPacket, rememberPacket, type AiDraftContext, type AiPost } from '../lib/aiDrafts';
import { defaultPersonalSkillConfig, loadPersonalSkillConfig } from '../lib/personalSkill';
import type { Material } from '../types';
import { Modal } from './Modal';
import './ai-drafts.css';

interface AiDraftModalProps extends AiDraftContext {
  materials: Material[];
  personalAddition?: string;
  onClose: () => void;
  onImport: (params: AiDraftContext & { posts: AiPost[] }) => Promise<void>;
}

export function AiDraftModal({ items, topicTitle, materials, personalAddition, onClose, onImport }: AiDraftModalProps) {
  const [view, setView] = useState<'prompt' | 'paste' | 'preview'>(items.length ? 'prompt' : 'paste');
  const [packetId] = useState(() => crypto.randomUUID());
  const [topic, setTopic] = useState(topicTitle || items[0]?.topicTag || items[0]?.title || '');
  const [notes, setNotes] = useState(personalAddition || '');
  const [style, setStyle] = useState(defaultPersonalSkillConfig);
  const [withArticle, setWithArticle] = useState(true);
  const [raw, setRaw] = useState('');
  const [context, setContext] = useState<AiDraftContext>({ items, topicTitle });
  const [rows, setRows] = useState<(AiPost & { selected: boolean })[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const preview = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (items.length) void loadPersonalSkillConfig().then(setStyle).catch(() => setMessage('个人用词偏好未载入，仍可复制通用写作要求。'));
  }, [items.length]);

  const packet = { items, topicTitle: topic.trim(), packetId };
  const prompt = buildAiPrompt(packet, notes, style, withArticle);
  const seen = new Set<string>();
  const duplicates = rows.map(({ selected, body }) => {
    if (!selected || !body.trim()) return false;
    const key = body.trim().replace(/\s+/g, ' ');
    const repeated = seen.has(key);
    seen.add(key);
    return repeated;
  });
  const posts = rows.filter((row, i) => row.selected && !duplicates[i])
    .map(({ title, body }) => ({ title: title.trim(), body: body.trim() }));

  function switchView(next: typeof view) {
    setView(next);
    setMessage('');
    setError('');
  }

  async function copy() {
    setBusy(true);
    setError('');
    let copied = false;
    try {
      await navigator.clipboard.writeText(prompt);
      copied = true;
    } catch {
      preview.current?.focus();
      preview.current?.select();
      setError('无法自动复制。已选中 Prompt 包，请手动复制后切换到「粘贴结果」。');
    }
    try {
      await rememberPacket(packet);
      if (copied) {
        setView('paste');
        setMessage('Prompt 包已复制，粘贴给常用 AI 后，把完整回答带回来。');
      }
    } catch {
      setMessage(`${copied ? '已复制。' : ''}来源记录未写入，请在当前窗口粘贴结果。`);
    } finally {
      setBusy(false);
    }
  }

  async function parse() {
    setBusy(true);
    setError('');
    try {
      const result = parseAiResult(raw);
      const original = result.packetId && result.packetId !== packetId
        ? await recoverPacket(result.packetId, materials) : packet;
      setContext({ items: original.items, topicTitle: original.topicTitle || result.posts[0].title });
      setRows(result.posts.map(post => ({ ...post, selected: true })));
      switchView('preview');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '解析失败，请检查粘贴内容。');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      await onImport({ ...context, topicTitle: context.topicTitle.trim(), posts });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存草稿失败，请再试一次。');
      setBusy(false);
    }
  }

  return <Modal title="AI 批量起稿" onClose={() => { if (!busy) onClose(); }} wide>
    <div className="ai-drafts">
      {view !== 'preview' && items.length > 0 && <div className="ideas-tabs">
        <button className={view === 'prompt' ? 'is-active' : ''} aria-pressed={view === 'prompt'} disabled={busy} onClick={() => switchView('prompt')}>1 · 生成指令</button>
        <button className={view === 'paste' ? 'is-active' : ''} aria-pressed={view === 'paste'} disabled={busy} onClick={() => switchView('paste')}>2 · 粘贴结果</button>
      </div>}

      {view === 'prompt' && <>
        <label className="field">选题名称
          <input value={topic} onChange={e => setTopic(e.target.value)} maxLength={160} disabled={busy} />
        </label>
        <label className="field">我的判断、实测与读者追问
          <textarea rows={3} value={notes} onChange={e => setNotes(e.target.value)} disabled={busy} placeholder="例如，我用同一组素材比较了两个工具，想重点讲成本和限制。" />
        </label>
        {items.some(i => i.article?.markdown) && <label className="inline-check">
          <input type="checkbox" checked={withArticle} onChange={e => setWithArticle(e.target.checked)} disabled={busy} />附上提取的正文，较长内容仅取片段
        </label>}
        <label className="field">Prompt 预览 · {items.length} 条素材 · {prompt.length} 字符
          <textarea aria-label="Prompt 预览" ref={preview} rows={8} value={prompt} readOnly />
        </label>
        <p className="quiet-note">请求 3 条独立短帖。仅复制到剪贴板，不自动发送。粘贴给外部 AI 前，请检查私人笔记、用词偏好和原文授权。</p>
      </>}

      {view === 'paste' && <>
        <label className="field">粘贴 AI 结果
          <textarea aria-label="粘贴 AI 结果" rows={9} value={raw} disabled={busy} onChange={e => { setRaw(e.target.value); setError(''); }}
            placeholder={'{"posts":[{"title":"内部标题","body":"完整正文"}]}'} />
        </label>
        <p className="quiet-note">支持 JSON、带代码围栏的 JSON 和用单独一行 --- 分隔的正文，每次最多 10 条。保留 packetId 可匹配本机最近 10 组来源。没有编号时{items.length ? `使用当前选中的 ${items.length} 条素材` : '按无来源草稿导入'}。</p>
      </>}

      {view === 'preview' && <>
        <label className="field">归入选题
          <input value={context.topicTitle} maxLength={160} onChange={e => setContext({ ...context, topicTitle: e.target.value })} disabled={busy} />
        </label>
        <div className="ai-drafts-sources">
          {context.items.length
            ? <>关联 {context.items.length} 条素材 · {context.items.map(i => i.title).join('、')}</>
            : '没有关联素材，请在发布前补充出处。'}
        </div>
        <p className="quiet-note">勾选需要的短帖，可直接修改。只新增草稿，不覆盖原稿，也不会自动发布。请核对事实、引文和链接。</p>
        {rows.map((row, index) => {
          const update = (values: Partial<typeof row>) => setRows(rows.map((r, i) => i === index ? { ...r, ...values } : r));
          return <section key={index} className="merge-sources-box">
            <div className="between wrap-row">
              <label className="inline-check">
                <input type="checkbox" checked={row.selected} disabled={busy} onChange={e => update({ selected: e.target.checked })} />
                短帖 {index + 1}
              </label>
              {duplicates[index] ? <span className="tag tag-warn">与前文重复，跳过</span>
                : <span className="tiny muted">{row.body.length} 字符</span>}
            </div>
            <input aria-label={`短帖 ${index + 1} 标题`} maxLength={120} value={row.title} disabled={busy} onChange={e => update({ title: e.target.value })} />
            <textarea aria-label={`短帖 ${index + 1} 正文`} maxLength={4000} rows={4} value={row.body} disabled={busy} onChange={e => update({ body: e.target.value })} />
          </section>;
        })}
        {posts.some(p => !p.body) && <p className="form-error">请补齐空白正文，或取消勾选该条。</p>}
      </>}

      {message && <p role="status" className="quiet-note">{message}</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="modal-actions wrap-row">
        {view === 'prompt' && <button className="button button-primary" disabled={busy || !topic.trim()} onClick={() => void copy()}>
          <Copy size={15} />复制 Prompt 包</button>}
        {view === 'paste' && <button className="button button-primary" disabled={busy || !raw.trim()} onClick={() => void parse()}>
          解析预览 <ArrowRight size={15} /></button>}
        {view === 'preview' && <>
          <button className="button button-ghost" disabled={busy} onClick={() => switchView('paste')}>重新粘贴</button>
          <button className="button button-primary" disabled={busy || !context.topicTitle.trim() || !posts.length || posts.some(p => !p.body)} onClick={() => void save()}>
            <Sparkles size={15} />{busy ? '正在导入' : `导入 ${posts.length} 条草稿`}
          </button>
        </>}
      </div>
    </div>
  </Modal>;
}
