import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { AlertTriangle, BookMarked, Check, Copy, Download, FilePenLine, GitCompareArrows, History, MoreHorizontal, ShieldCheck, Sparkles, Trash2, Upload } from 'lucide-react';
import { draftTitle } from '../lib/drafts';
import {
  defaultPersonalSkillConfig,
  loadPersonalSkillConfig,
  previewImportedSkillMarkdown,
  recordRuleOutcomes,
  runPersonalSkillChecks,
  savePersonalSkillConfig,
  SKILL_STAGES,
  type ImportedSkillPreview,
  type PersonalSkillConfig,
  type PersonalTextRule,
  type RuleScope,
  type SkillCheckStage,
} from '../lib/personalSkill';
import { saveDraftVersion } from '../lib/versions';
import { angles, buildAngle, buildTemplate, templates } from '../lib/writing';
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
  const [tool, setTool] = useState<'模板起稿' | '拆成短帖' | '发布前检查' | '个人 Skill 与错题本'>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [selection, setSelection] = useState('');
  const [skillConfig, setSkillConfig] = useState<PersonalSkillConfig>(defaultPersonalSkillConfig);
  const skillDirtyRef = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = () => setTool(undefined);

  useEffect(() => {
    let active = true;
    void loadPersonalSkillConfig().then((loaded) => {
      if (active && !skillDirtyRef.current) setSkillConfig(loaded);
    });
    return () => { active = false; };
  }, []);

  const prevKindRef = useRef(draft.kind);
  useEffect(() => {
    if (prevKindRef.current !== draft.kind) {
      prevKindRef.current = draft.kind;
      setMenuOpen(false);
    }
  }, [draft.kind]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const updateSkillConfig = (next: PersonalSkillConfig) => {
    skillDirtyRef.current = true;
    setSkillConfig(next);
    void savePersonalSkillConfig(next);
  };

  const runAction = (action: () => void) => {
    setMenuOpen(false);
    action();
  };

  const isLong = draft.kind === 'long';
  const hasBody = Boolean(draft.body.trim());

  return <>
    <div className="writing-tools" ref={menuRef}>
      <button
        type="button"
        className="writing-check-btn"
        aria-label="发布前检查"
        title="发布前检查：扫描漏出处、占位符与 AI 味套话"
        onClick={() => { setMenuOpen(false); setTool('发布前检查'); }}
      >
        <Check size={14} /><span>检查</span>
      </button>
      <button
        type="button"
        className={`writing-more-btn ${menuOpen ? 'is-open' : ''}`}
        aria-label="更多写作工具"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="更多写作辅助与导出工具"
        onClick={() => setMenuOpen((curr) => !curr)}
      >
        <MoreHorizontal size={16} /><span>更多</span>
      </button>

      {menuOpen && (
        <div className="writing-more-menu" role="menu" aria-label="更多写作工具">
          <button type="button" role="menuitem" onClick={() => runAction(() => setTool('模板起稿'))}>
            <FilePenLine size={15} />
            <div>
              <strong>模板起稿</strong>
              <small>插入 9 类常用结构骨架</small>
            </div>
          </button>
          {isLong && onDerive && (
            <button
              type="button"
              role="menuitem"
              disabled={!hasBody}
              onClick={() => runAction(() => { setSelection(getSelection()); setTool('拆成短帖'); })}
            >
              <GitCompareArrows size={15} />
              <div>
                <strong>拆成短帖</strong>
                <small>将长文选段拆成独立短帖</small>
              </div>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            disabled={!hasBody}
            onClick={() => runAction(onMarkdown)}
          >
            <Copy size={15} />
            <div>
              <strong>复制 Markdown</strong>
              <small>保留加粗与链接源码</small>
            </div>
          </button>
          {isLong && onExportBlogMd && (
            <button
              type="button"
              role="menuitem"
              disabled={!hasBody}
              onClick={() => runAction(onExportBlogMd)}
            >
              <Download size={15} />
              <div>
                <strong>导出 .md</strong>
                <small>下载带头信息的博客文件</small>
              </div>
            </button>
          )}
          {onOpenVersions && (
            <button type="button" role="menuitem" onClick={() => runAction(onOpenVersions)}>
              <History size={15} />
              <div>
                <strong>版本对比</strong>
                <small>查看并恢复历史快照</small>
              </div>
            </button>
          )}
          <div className="writing-more-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            onClick={() => runAction(() => { setSelection(getSelection()); setTool('个人 Skill 与错题本'); })}
          >
            <BookMarked size={15} />
            <div>
              <strong>个人规则</strong>
              <small>全局禁用词、错题本与 SKILL</small>
            </div>
          </button>
        </div>
      )}
    </div>
    {tool && <Modal title={tool} onClose={close} wide={tool === '个人 Skill 与错题本'}>
      {tool === '模板起稿' && <TemplateForm draft={draft} onInsert={(block) => {
        if (draft.body.trim()) void saveDraftVersion(draft, '插入模板前');
        const refs = draft.body.indexOf('\n\n参考出处\n');
        const end = refs < 0 ? draft.body.length : refs;
        onChange(draft.body.trim() ? `${draft.body.slice(0, end)}\n\n${block}${draft.body.slice(end)}` : block);
        close();
      }} />}
      {tool === '拆成短帖' && onDerive && <DeriveForm draft={draft} selection={selection} onCreate={onDerive} />}
      {tool === '发布前检查' && (
        <ReviewForm
          draft={draft}
          materials={materials}
          recent={recent}
          skillConfig={skillConfig}
          onRecordOutcomes={(issues, choices) => {
            const updated = recordRuleOutcomes(skillConfig, issues, choices);
            if (updated !== skillConfig) updateSkillConfig(updated);
          }}
          onOpenSkillSettings={() => {
            setSelection(getSelection());
            setTool('个人 Skill 与错题本');
          }}
          onFinish={(body) => {
            if (body !== draft.body) {
              void saveDraftVersion(draft, '应用检查修改前');
              onChange(body);
            }
            close();
          }}
        />
      )}
      {tool === '个人 Skill 与错题本' && (
        <PersonalSkillForm
          selection={selection}
          config={skillConfig}
          onChangeConfig={updateSkillConfig}
          onClose={close}
        />
      )}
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

function ReviewForm({
  draft,
  materials,
  recent,
  skillConfig,
  onRecordOutcomes,
  onOpenSkillSettings,
  onFinish,
}: Pick<WritingToolsProps, 'draft' | 'materials' | 'recent'> & {
  skillConfig: PersonalSkillConfig;
  onRecordOutcomes: (issues: ReturnType<typeof runPersonalSkillChecks>, choices: Record<number, 'accept' | 'ignore' | undefined>) => void;
  onOpenSkillSettings: () => void;
  onFinish: (body: string) => void;
}) {
  const [snapshot] = useState(() => ({
    body: draft.body,
    issues: runPersonalSkillChecks(draft, materials, recent, skillConfig),
  }));
  const [choices, setChoices] = useState<Record<number, 'accept' | 'ignore' | undefined>>({});
  const [edits, setEdits] = useState<Record<number, string>>({});
  if (draft.body !== snapshot.body) return <p role="alert">正文已更新，请关闭后重新检查。</p>;

  let body = snapshot.body;
  snapshot.issues.forEach(({ original, replacement }, index) => {
    if (choices[index] !== 'accept') return;
    const change = edits[index] ?? replacement ?? '';
    body = original ? body.replace(original, () => change) : `${body}\n\n${change}`;
  });

  const activeStages = draft.kind === 'long' ? skillConfig.longStages : skillConfig.shortStages;
  const stageLabels = SKILL_STAGES.filter((s) => activeStages.includes(s.id)).map((s) => s.label).join(' → ');

  return <>
    <div className="between wrap-row" style={{ marginBottom: 10 }}>
      <p className="modal-intro" style={{ marginBottom: 0 }}>
        本机规则检查（{stageLabels || '未启用阶段'}）· 不上传正文。{snapshot.issues.length ? '逐项确认后再写回，关闭窗口保留原稿。' : '未发现明显问题，事实与署名仍需自行确认。'}
      </p>
      <button type="button" className="text-button tiny" onClick={onOpenSkillSettings}>
        配置个人规则
      </button>
    </div>
    {snapshot.issues.map(({ label, original, reason, replacement }, index) => (
      <section className="writing-review" key={`${label}-${index}`}>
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
      <button
        className="button button-primary"
        disabled={body !== draft.body && !body.trim()}
        onClick={() => {
          onRecordOutcomes(snapshot.issues, choices);
          onFinish(body);
        }}
      >
        {body === draft.body ? '返回编辑' : '应用修改'}
      </button>
    </div>
  </>;
}

function PersonalSkillForm({
  selection,
  config,
  onChangeConfig,
  onClose,
}: {
  selection: string;
  config: PersonalSkillConfig;
  onChangeConfig: (next: PersonalSkillConfig) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'mistake' | 'import' | 'pipeline'>('mistake');
  const [pattern, setPattern] = useState(selection);
  const [replacement, setReplacement] = useState('');
  const [reason, setReason] = useState('');
  const [scope, setScope] = useState<RuleScope>('both');
  const [stage, setStage] = useState<SkillCheckStage>('expression');
  const [skillRaw, setSkillRaw] = useState('');
  const [preview, setPreview] = useState<ImportedSkillPreview | null>(null);
  const [bannedInput, setBannedInput] = useState(() => config.bannedPhrases.join('，'));
  const [preferredInput, setPreferredInput] = useState(() => config.preferredTerms.join('，'));
  const [referenceWorks, setReferenceWorks] = useState(config.referenceWorks);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const toggleStage = (kind: 'short' | 'long', stageId: SkillCheckStage) => {
    const field = kind === 'short' ? 'shortStages' : 'longStages';
    const current = config[field];
    const nextList = current.includes(stageId)
      ? current.filter((item) => item !== stageId)
      : [...current, stageId];
    onChangeConfig({ ...config, [field]: nextList });
  };

  const addMistakeRule = () => {
    if (!pattern.trim()) {
      setError('请先填写需要拦截的原句或表达。');
      return;
    }
    const created: PersonalTextRule = {
      id: crypto.randomUUID(),
      source: 'mistake_book',
      skillName: '个人错题本',
      version: '1.0',
      stage,
      scope,
      pattern: pattern.trim(),
      replacement: replacement.trim(),
      reason: reason.trim() || '本人改稿记录沉淀，避免重复手改同一表达。',
      enabled: true,
      adoptedCount: 0,
      ignoredCount: 0,
      createdAt: new Date().toISOString(),
    };
    onChangeConfig({ ...config, rules: [created, ...config.rules] });
    setPattern('');
    setReplacement('');
    setReason('');
    setError('');
  };

  const handleSkillFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const text = typeof file.text === 'function'
      ? await file.text()
      : await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(file);
      });
    setSkillRaw(text);
    try {
      setPreview(previewImportedSkillMarkdown(text));
      setError('');
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : '解析 SKILL.md 失败');
    }
  };

  const handlePreviewText = () => {
    try {
      setPreview(previewImportedSkillMarkdown(skillRaw));
      setError('');
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : '解析 SKILL.md 失败');
    }
  };

  const confirmImportSkill = () => {
    if (!preview || !preview.rules.length) {
      setError('未在 SKILL.md 中识别到可执行的文本替换规则（格式示例：- 原句 -> 建议改法 | 理由）。');
      return;
    }
    const now = new Date().toISOString();
    const created: PersonalTextRule[] = preview.rules.map((rule) => ({
      ...rule,
      id: crypto.randomUUID(),
      adoptedCount: 0,
      ignoredCount: 0,
      createdAt: now,
    }));
    onChangeConfig({ ...config, rules: [...created, ...config.rules] });
    setPreview(null);
    setSkillRaw('');
    setTab('mistake');
  };

  const saveStylePreferences = () => {
    const splitTerms = (val: string) =>
      val.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
    onChangeConfig({
      ...config,
      bannedPhrases: splitTerms(bannedInput),
      preferredTerms: splitTerms(preferredInput),
      referenceWorks: referenceWorks.trim(),
    });
  };

  return (
    <div className="capture-form">
      <div className="ideas-tabs" role="tablist" aria-label="个人写作经验分类">
        <button type="button" role="tab" aria-selected={tab === 'mistake'} className={tab === 'mistake' ? 'is-active' : ''} onClick={() => setTab('mistake')}>
          错题本与已导入规则 ({config.rules.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'import'} className={tab === 'import' ? 'is-active' : ''} onClick={() => setTab('import')}>
          导入 SKILL.md
        </button>
        <button type="button" role="tab" aria-selected={tab === 'pipeline'} className={tab === 'pipeline' ? 'is-active' : ''} onClick={() => setTab('pipeline')}>
          分体裁流程与个人词表
        </button>
      </div>

      {tab === 'mistake' && (
        <>
          <div className="benefit-box">
            <span className="eyebrow">T10-02 · 记录改稿差异加入错题本</span>
            <div className="form-grid">
              <label className="field">
                <span>需要替换或拦截的原句</span>
                <input
                  aria-label="错题原句"
                  placeholder="可先在编辑器选中原句再点「个人规则」自动带入"
                  value={pattern}
                  onChange={(event) => { setPattern(event.target.value); setError(''); }}
                />
              </label>
              <label className="field">
                <span>建议改法（留空代表建议删去）</span>
                <input
                  aria-label="建议改法"
                  placeholder="例如：实测耗时缩短 40%"
                  value={replacement}
                  onChange={(event) => setReplacement(event.target.value)}
                />
              </label>
            </div>
            <div className="form-grid">
              <label className="field">
                <span>适用体裁范围</span>
                <select aria-label="适用体裁范围" value={scope} onChange={(event) => setScope(event.target.value as RuleScope)}>
                  <option value="both">短帖与长文通用</option>
                  <option value="short">仅短帖</option>
                  <option value="long">仅长文</option>
                </select>
              </label>
              <label className="field">
                <span>所属检查阶段</span>
                <select aria-label="所属检查阶段" value={stage} onChange={(event) => setStage(event.target.value as SkillCheckStage)}>
                  {SKILL_STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
            </div>
            <label className="field">
              <span>改稿理由</span>
              <input
                aria-label="改稿理由"
                placeholder="例如：不用夸张形容词，直接写可复现的数字"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="button button-small button-primary" onClick={addMistakeRule}>
                加入个人错题本
              </button>
            </div>
          </div>

          {config.rules.length > 0 ? (
            <div className="subscription-source-list">
              {config.rules.map((rule) => {
                const highFalsePositive = rule.ignoredCount >= 2 && rule.ignoredCount > rule.adoptedCount;
                return (
                  <div key={rule.id} className="subscription-source-card">
                    <div className="between wrap-row">
                      <div>
                        <div className="row wrap-row">
                          <strong>「{rule.pattern}」 → {rule.replacement ? `「${rule.replacement}」` : '删除'}</strong>
                          <span className={`tag ${rule.enabled ? 'tag-blue' : ''}`}>
                            {rule.skillName} · v{rule.version}
                          </span>
                          <span className="tag">
                            {rule.scope === 'both' ? '通用' : rule.scope === 'short' ? '仅短帖' : '仅长文'}
                          </span>
                          {highFalsePositive && <span className="tag tag-warn">误报偏高，建议停用或收紧</span>}
                        </div>
                        <small className="muted">{rule.reason}</small>
                        <div className="muted tiny">
                          采纳 {rule.adoptedCount} 次 · 忽略 {rule.ignoredCount} 次{!rule.enabled ? ' · 当前已停用' : ''}
                        </div>
                      </div>
                      <div className="row">
                        <button
                          type="button"
                          className="button button-small"
                          aria-label={`${rule.enabled ? '停用' : '恢复'}规则 ${rule.pattern}`}
                          onClick={() =>
                            onChangeConfig({
                              ...config,
                              rules: config.rules.map((item) =>
                                item.id === rule.id ? { ...item, enabled: !item.enabled } : item,
                              ),
                            })
                          }
                        >
                          {rule.enabled ? '停用' : '恢复'}
                        </button>
                        <button
                          type="button"
                          className="icon-button compact-icon"
                          aria-label={`删除规则 ${rule.pattern}`}
                          onClick={() =>
                            onChangeConfig({
                              ...config,
                              rules: config.rules.filter((item) => item.id !== rule.id),
                            })
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="muted small">还没有个人规则。可在上方录入改稿错题，或切换到「导入 SKILL.md」加载文本规则。</p>
          )}
        </>
      )}

      {tab === 'import' && (
        <>
          <div className="setup-note">
            <ShieldCheck size={18} />
            <div>
              <strong>安全沙箱：仅执行纯文本检查规则</strong>
              <p>外部脚本代码块、命令行与网络请求默认拦截不执行，也不会读取你的登录凭据。</p>
            </div>
          </div>

          <div className="between wrap-row">
            <span className="muted tiny">支持 YAML 头信息（name / version / description / inputs）与列表规则（`- 原句 -&gt; 改法 | 理由`）</span>
            <button type="button" className="button button-small" onClick={() => fileRef.current?.click()}>
              <Upload size={14} />选择 SKILL.md 文件
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".md,text/markdown,text/plain"
              aria-label="选择 SKILL.md 文件"
              className="visually-hidden"
              onChange={(event) => void handleSkillFile(event)}
            />
          </div>

          <label className="field">
            <span>粘贴或编辑 SKILL.md 内容</span>
            <textarea
              rows={6}
              aria-label="SKILL.md 文本内容"
              placeholder={'---\nname: 个人实测文风\nversion: 1.2.0\ndescription: 去掉夸张词汇，保留具体数字\n---\n- 颠覆行业 -> 缩短排障时间 | 避免夸张结论\n- 禁用：史诗级更新（直接写版本号与变更点）'}
              value={skillRaw}
              onChange={(event) => { setSkillRaw(event.target.value); setError(''); }}
            />
          </label>

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="button button-small" onClick={handlePreviewText}>
              <Sparkles size={14} />预览规则与能力
            </button>
          </div>

          {preview && (
            <div className="backup-preview-box">
              <div className="between wrap-row">
                <strong>{preview.name} · v{preview.version}</strong>
                <span className="tag tag-blue">识别到 {preview.rules.length} 条文本规则</span>
              </div>
              <p className="small">用途：{preview.purpose}</p>
              <p className="muted tiny">所需输入：{preview.inputs}</p>
              {preview.blockedCapabilities.length > 0 && (
                <div className="merge-caution">
                  <AlertTriangle size={15} />
                  <span>已自动禁用非文本能力：{preview.blockedCapabilities.join('；')}</span>
                </div>
              )}
              {preview.rules.length > 0 && (
                <div className="muted tiny">
                  {preview.rules.map((r, idx) => (
                    <div key={idx}>• 「{r.pattern}」 → {r.replacement ? `「${r.replacement}」` : '删除'}（{r.reason}）</div>
                  ))}
                </div>
              )}
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="button button-small button-primary" onClick={confirmImportSkill}>
                  确认导入 {preview.rules.length} 条规则
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {tab === 'pipeline' && (
        <>
          <div className="benefit-box">
            <span className="eyebrow">T10-03 · 分体裁组合「来源核实 → 个人补充 → 表达 → 格式」</span>
            <div className="form-grid">
              <div>
                <strong className="small">短帖启用阶段</strong>
                <div className="row wrap-row" style={{ marginTop: 8 }}>
                  {SKILL_STAGES.map((s) => (
                    <label key={`short-${s.id}`} className="inline-check">
                      <input
                        type="checkbox"
                        checked={config.shortStages.includes(s.id)}
                        onChange={() => toggleStage('short', s.id)}
                      />
                      <span>{s.label}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <strong className="small">长文启用阶段</strong>
                <div className="row wrap-row" style={{ marginTop: 8 }}>
                  {SKILL_STAGES.map((s) => (
                    <label key={`long-${s.id}`} className="inline-check">
                      <input
                        type="checkbox"
                        checked={config.longStages.includes(s.id)}
                        onChange={() => toggleStage('long', s.id)}
                      />
                      <span>{s.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <label className="field">
            <span>自定义禁用表达（用逗号或换行分隔）</span>
            <input
              aria-label="自定义禁用表达"
              placeholder="例如：遥遥领先，炸裂，彻底颠覆"
              value={bannedInput}
              onChange={(event) => setBannedInput(event.target.value)}
            />
          </label>

          <label className="field">
            <span>个人常用语与署名习惯（备忘提示）</span>
            <input
              aria-label="个人常用语"
              placeholder="例如：先给测试环境，再贴复现命令与耗时"
              value={preferredInput}
              onChange={(event) => setPreferredInput(event.target.value)}
            />
          </label>

          <label className="field">
            <span>个人参考代表作摘录（用于对齐语气）</span>
            <textarea
              rows={2}
              aria-label="个人参考作品"
              placeholder="粘贴一段你自己最满意的短帖开头或结构示范…"
              value={referenceWorks}
              onChange={(event) => setReferenceWorks(event.target.value)}
            />
          </label>

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="button button-small button-primary" onClick={saveStylePreferences}>
              保存词表与参考作品
            </button>
          </div>
        </>
      )}

      {error && <p className="form-error" role="alert">{error}</p>}

      <div className="modal-actions">
        <button type="button" className="button" onClick={onClose}>
          完成并返回
        </button>
      </div>
    </div>
  );
}
