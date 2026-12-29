import { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  Download,
  ExternalLink,
  FileText,
  Link2,
  PencilLine,
  Sparkles,
} from 'lucide-react';
import { extractArticle } from '../lib/article';
import { stripGenericAngleLines } from '../lib/materials';
import { scanArticleSignals } from '../lib/topicResearch';
import type { Material } from '../types';
import './reference-materials.css';

interface ReferenceMaterialsPanelProps {
  materials: Material[];
  draftBody: string;
  onInsertText: (snippet: string, toastMessage?: string) => void;
  onSaveArticle?: (material: Material, article: NonNullable<Material['article']>) => Promise<Material>;
  onToast: (message: string) => void;
}

const ANGLE_SKELETONS = [
  {
    id: 'critique',
    label: '观点拆解',
    desc: '核心判断 + 补充/反例',
    template: '核心判断：\n原文最值得关注的点：\n我的补充 / 反例：',
  },
  {
    id: 'benchmark',
    label: '实测对比',
    desc: '场景 + 数据 + 边界',
    template: '测试场景与输入：\n实测数据（耗时 / 成本 / 效果）：\n踩坑与不适用边界：',
  },
  {
    id: 'tool',
    label: '工具上手',
    desc: '痛点 + 成本 + 适用人群',
    template: '解决的核心痛点：\n上手成本与关键步骤：\n适合 / 不适合的场景：',
  },
] as const;

function buildExcerptSnippet(item: Material): string {
  if (item.article?.markdown) {
    const paragraphs = item.article.markdown
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter((part) => part && !part.startsWith('#'));
    const excerpt = (paragraphs.slice(0, 2).join('\n\n') || item.article.markdown.trim()).slice(0, 320);
    return excerpt;
  }
  const cleaned = stripGenericAngleLines(item.body);
  return cleaned || item.title;
}

export function ReferenceMaterialsPanel({
  materials,
  draftBody,
  onInsertText,
  onSaveArticle,
  onToast,
}: ReferenceMaterialsPanelProps) {
  const [expandedId, setExpandedId] = useState<string | null>(() => (materials.length === 1 ? materials[0].id : null));
  const [fullArticleIds, setFullArticleIds] = useState<Record<string, boolean>>({});
  const [extractState, setExtractState] = useState<Record<string, { state: 'loading' | 'error'; message?: string }>>({});
  const [manualId, setManualId] = useState<string | null>(null);
  const [manualText, setManualText] = useState('');
  const [savingManual, setSavingManual] = useState(false);

  useEffect(() => {
    if (materials.length === 1 && !expandedId) {
      setExpandedId(materials[0].id);
    } else if (expandedId && !materials.some((m) => m.id === expandedId)) {
      setExpandedId(materials.length === 1 ? materials[0].id : null);
    }
  }, [materials, expandedId]);

  const handleExtract = async (item: Material) => {
    if (!item.url || !onSaveArticle) return;
    setExtractState((curr) => ({ ...curr, [item.id]: { state: 'loading' } }));
    try {
      const extracted = await extractArticle(item.url, item);
      await onSaveArticle(item, extracted);
      setExtractState((curr) => {
        const next = { ...curr };
        delete next[item.id];
        return next;
      });
      onToast(`已提取原文正文（${extracted.markdown.length.toLocaleString()} 字）`);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '自动提取失败，可手动粘贴摘录';
      setExtractState((curr) => ({ ...curr, [item.id]: { state: 'error', message } }));
    }
  };

  const handleSaveManual = async (item: Material) => {
    const trimmed = manualText.trim();
    if (!trimmed || !onSaveArticle) return;
    setSavingManual(true);
    try {
      await onSaveArticle(item, {
        title: item.title,
        url: item.url || `https://local.note/${item.id}`,
        ...item.article,
        markdown: trimmed,
        fetchedAt: new Date().toISOString(),
      });
      setManualId(null);
      setManualText('');
      onToast('已保存素材摘录');
    } catch (reason) {
      onToast(reason instanceof Error ? reason.message : '保存摘录失败');
    } finally {
      setSavingManual(false);
    }
  };

  const handleInsertSource = (item: Material) => {
    if (!item.url) {
      onToast('该素材没有原文链接');
      return;
    }
    if (draftBody.includes(item.url)) {
      onToast('该出处链接已在正文中');
      return;
    }
    const attribution = item.author || item.source;
    const line = attribution ? `- ${attribution} ${item.url}` : `- ${item.url}`;
    const snippet = draftBody.includes('参考出处') ? line : `参考出处\n${line}`;
    onInsertText(snippet, '已插入参考出处');
  };

  return (
    <div className="ref-panel">
      <div className="ref-list">
        {materials.map((item) => {
          const expanded = expandedId === item.id;
          const cleanedSummary = stripGenericAngleLines(item.body);
          const status = extractState[item.id];
          const articleText = item.article?.markdown || '';
          const scan = articleText ? scanArticleSignals(articleText) : null;
          const showFull = Boolean(fullArticleIds[item.id]);
          const previewArticle = articleText.length > 480 && !showFull ? `${articleText.slice(0, 480)}…` : articleText;
          const editingManual = manualId === item.id;

          return (
            <article key={item.id} className={`ref-card ${expanded ? 'is-expanded' : ''}`}>
              <button
                type="button"
                className="ref-card-toggle"
                aria-expanded={expanded}
                onClick={() => setExpandedId(expanded ? null : item.id)}
              >
                <div className="ref-card-toggle-main">
                  <div className="ref-card-meta">
                    <span className="tag tag-blue">{item.source || '随手记'}</span>
                    {item.author && item.author !== item.source && <span className="muted tiny">{item.author}</span>}
                    {articleText ? (
                      <span className="tag tag-green">已提正文 · {articleText.length.toLocaleString()} 字</span>
                    ) : item.url ? (
                      <span className="muted tiny">未提正文</span>
                    ) : null}
                  </div>
                  <strong className="ref-card-title">{item.title}</strong>
                  {!expanded && cleanedSummary && <p className="ref-card-snippet">{cleanedSummary}</p>}
                </div>
                <span className="ref-card-chevron" aria-hidden="true">
                  {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </span>
              </button>

              {expanded && (
                <div className="ref-card-detail">
                  {cleanedSummary && <p className="ref-detail-note">{cleanedSummary}</p>}

                  {item.xResearch && (
                    <div className="ref-xresearch-box">
                      {item.xResearch.unansweredQuestions.trim() && (
                        <p><b>读者追问：</b>{item.xResearch.unansweredQuestions.trim()}</p>
                      )}
                      {item.xResearch.personalNote.trim() && (
                        <p><b>实测笔记：</b>{item.xResearch.personalNote.trim()}</p>
                      )}
                      {item.xResearch.postUrls.length > 0 && (
                        <div className="ref-link-list">
                          {item.xResearch.postUrls.map((postUrl) => (
                            <a key={postUrl} href={postUrl} target="_blank" rel="noopener noreferrer" className="origin-link tiny">
                              X 讨论：{postUrl} <ExternalLink size={11} />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {articleText && (
                    <div className="ref-article-box">
                      {scan && (
                        <div className="ref-scan-row">
                          <span className={`tag ${scan.signalLevel === '干货高' ? 'tag-green' : scan.signalLevel === '有参考' ? 'tag-blue' : ''}`}>
                            {scan.signalLevel}
                          </span>
                          <span className="muted tiny">{scan.wordCount.toLocaleString()} 字</span>
                          {scan.codeBlocks > 0 && <span className="muted tiny">· {scan.codeBlocks} 段代码</span>}
                          {scan.hasComparison && <span className="muted tiny">· 含实测对比</span>}
                          {scan.hasLimitations && <span className="muted tiny">· 含局限/踩坑</span>}
                        </div>
                      )}
                      <pre className="ref-article-text">{previewArticle}</pre>
                      {articleText.length > 480 && (
                        <button
                          type="button"
                          className="text-button tiny ref-compact-link"
                          onClick={() => setFullArticleIds((curr) => ({ ...curr, [item.id]: !showFull }))}
                        >
                          {showFull ? '收起全文' : '展开全部正文'}
                        </button>
                      )}
                    </div>
                  )}

                  {status?.state === 'loading' && <p className="muted tiny">正在提取公开网页正文…</p>}
                  {status?.state === 'error' && (
                    <p className="field-error">{status.message}（可点击下方「手贴摘录」补充）</p>
                  )}

                  <div className="ref-tool-row">
                    {item.url && (
                      <a href={item.url} target="_blank" rel="noopener noreferrer" className="origin-link tiny">
                        看原文 <ExternalLink size={12} />
                      </a>
                    )}
                    {item.url && onSaveArticle && (
                      <button
                        type="button"
                        className="text-button tiny ref-compact-link"
                        disabled={status?.state === 'loading'}
                        onClick={() => void handleExtract(item)}
                      >
                        <Download size={12} />
                        {articleText ? '重新提取' : '提取正文'}
                      </button>
                    )}
                    {onSaveArticle && (
                      <button
                        type="button"
                        className="text-button tiny ref-compact-link"
                        onClick={() => {
                          if (editingManual) {
                            setManualId(null);
                          } else {
                            setManualId(item.id);
                            setManualText(articleText);
                          }
                        }}
                      >
                        <PencilLine size={12} />
                        {editingManual ? '收起摘录' : articleText ? '编辑正文' : '手贴摘录'}
                      </button>
                    )}
                  </div>

                  {item.relatedSources && item.relatedSources.length > 0 && (
                    <div className="ref-link-list">
                      {item.relatedSources.map((src) => (
                        <a key={src.url} href={src.url} target="_blank" rel="noopener noreferrer" className="origin-link tiny">
                          {src.source}：{src.title} <ExternalLink size={11} />
                        </a>
                      ))}
                    </div>
                  )}

                  {editingManual && (
                    <div className="ref-manual-box">
                      <textarea
                        rows={4}
                        aria-label={`手动摘录 ${item.title}`}
                        placeholder="粘贴核心数据、观点或结论…"
                        value={manualText}
                        onChange={(event) => setManualText(event.target.value)}
                      />
                      <div className="ref-manual-actions">
                        <button
                          type="button"
                          className="button button-small button-primary"
                          disabled={savingManual || !manualText.trim()}
                          onClick={() => void handleSaveManual(item)}
                        >
                          {savingManual ? '保存中…' : '保存摘录'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="ref-insert-row">
                    <button
                      type="button"
                      className="button button-small"
                      onClick={() => onInsertText(buildExcerptSnippet(item), '已插入素材要点到正文')}
                    >
                      <FileText size={13} />插入要点
                    </button>
                    {item.url && (
                      <button
                        type="button"
                        className="button button-small"
                        onClick={() => handleInsertSource(item)}
                      >
                        <Link2 size={13} />插入出处
                      </button>
                    )}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>

      <section className="ref-skeletons" aria-label="可选切入骨架">
        <div className="ref-skeletons-head">
          <Sparkles size={13} />
          <span>可选切入骨架（点选插入光标处）</span>
        </div>
        <div className="ref-skeleton-grid">
          {ANGLE_SKELETONS.map((skeleton) => (
            <button
              key={skeleton.id}
              type="button"
              className="ref-skeleton-chip"
              onClick={() => onInsertText(skeleton.template, `已插入「${skeleton.label}」写作骨架`)}
            >
              <strong>
                {skeleton.label}
                <CornerDownLeft size={12} />
              </strong>
              <span>{skeleton.desc}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
