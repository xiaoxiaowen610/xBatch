import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FilePenLine,
  FlaskConical,
  FolderPlus,
  Lightbulb,
  Scale,
  Search,
  Sparkles,
  Square,
} from 'lucide-react';
import { extractArticle } from '../lib/article';
import type { DiscoverCandidate } from '../lib/discover';
import { normalizeMaterialUrl } from '../lib/materials';
import { defaultPersonalSkillConfig, loadPersonalSkillConfig } from '../lib/personalSkill';
import {
  buildExperimentHandoffNote,
  buildTopicComparisonPrompt,
  parseTopicComparisonResult,
  recoverResearchPacket,
  rememberResearchPacket,
  scanArticleSignals,
  searchTopicArticles,
  type TopicComparisonReport,
  type TopicExperimentPlan,
  type TopicSearchHit,
} from '../lib/topicResearch';
import type { Material } from '../types';
import type { MergeableSourceItem } from './MergeResearchModal';
import { Modal } from './Modal';
import './topic-research.css';

interface TopicResearchModalProps {
  onCompare?: (items: TopicSearchHit[]) => void;
  initialTopic?: string;
  initialItems?: MergeableSourceItem[];
  localMaterials: Material[];
  liveCandidates: DiscoverCandidate[];
  onSaveMaterialArticle: (item: MergeableSourceItem, article: NonNullable<Material['article']>) => Promise<Material>;
  onArchiveTopic: (params: {
    topicTitle: string;
    report: TopicComparisonReport;
    items: MergeableSourceItem[];
  }) => Promise<void>;
  onStartDraft: (params: {
    topicTitle: string;
    personalAddition: string;
    items: MergeableSourceItem[];
  }) => Promise<void>;
  onOpenAiDraft: (params: {
    topicTitle: string;
    personalAddition: string;
    items: MergeableSourceItem[];
  }) => void;
  onClose: () => void;
  onToast: (message: string) => void;
}

function mergeItemToHit(item: MergeableSourceItem): TopicSearchHit {
  return {
    key: item.key,
    discoverId: item.discoverId,
    existingMaterialId: item.existingMaterialId,
    title: item.title,
    body: item.body,
    url: item.url,
    normalizedUrl: normalizeMaterialUrl(item.url),
    source: item.source || '灵感库',
    originLabel: item.existingMaterialId ? '本机灵感' : '发现池',
    author: item.author || item.source || '随手记',
    category: item.category,
    topicTag: item.topicTag,
    statsLabel: item.article ? `已提取 ${item.article.markdown.length} 字` : undefined,
    assetIds: item.assetIds,
    benefit: item.benefit,
    xResearch: item.xResearch,
    article: item.article,
    relatedSources: item.relatedSources,
  };
}

function hitToMergeItem(hit: TopicSearchHit): MergeableSourceItem {
  return {
    key: hit.key,
    discoverId: hit.discoverId,
    existingMaterialId: hit.existingMaterialId,
    title: hit.title,
    body: hit.body,
    url: hit.url,
    source: hit.source,
    author: hit.author,
    category: hit.category,
    topicTag: hit.topicTag,
    assetIds: hit.assetIds,
    benefit: hit.benefit,
    xResearch: hit.xResearch,
    article: hit.article,
    relatedSources: hit.relatedSources,
  };
}

export function TopicResearchModal({
  onCompare,
  initialTopic = '',
  initialItems = [],
  localMaterials,
  liveCandidates,
  onSaveMaterialArticle,
  onArchiveTopic,
  onStartDraft,
  onOpenAiDraft,
  onClose,
  onToast,
}: TopicResearchModalProps) {
  const [step, setStep] = useState<'search' | 'prompt' | 'report'>('search');
  const [topicQuery, setTopicQuery] = useState(
    () => initialTopic.trim() || initialItems[0]?.topicTag || initialItems[0]?.title || '',
  );
  const [englishQuery, setEnglishQuery] = useState('');
  const [hits, setHits] = useState<TopicSearchHit[]>(() => initialItems.map(mergeItemToHit));
  const [selectedKeys, setSelectedKeys] = useState<string[]>(() => initialItems.map((i) => i.key));
  const [searching, setSearching] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);

  // Batch extraction state
  const [extractProgress, setExtractProgress] = useState<{ done: number; total: number } | null>(null);
  const [extractStatus, setExtractStatus] = useState<Record<string, { state: 'loading' | 'ok' | 'error'; message?: string }>>({});
  const [manualKey, setManualKey] = useState<string | null>(null);
  const [manualText, setManualText] = useState('');

  // Step 2: Prompt & JSON paste
  const [packetId] = useState(() => crypto.randomUUID());
  const [focusNote, setFocusNote] = useState('');
  const [includeArticle, setIncludeArticle] = useState(true);
  const [style, setStyle] = useState(defaultPersonalSkillConfig);
  const [rawJson, setRawJson] = useState('');
  const [promptMessage, setPromptMessage] = useState('');
  const [parseError, setParseError] = useState('');
  const promptPreviewRef = useRef<HTMLTextAreaElement>(null);

  // Step 3: Structured report & experiments
  const [report, setReport] = useState<TopicComparisonReport | null>(null);
  const [reportItems, setReportItems] = useState<MergeableSourceItem[]>([]);
  const [experimentNotes, setExperimentNotes] = useState<Record<number, string>>({});
  const [archiving, setArchiving] = useState(false);
  const modalBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void loadPersonalSkillConfig().then(setStyle).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (modalBodyRef.current) modalBodyRef.current.scrollTop = 0;
  }, [step]);

  const selectedHits = useMemo(
    () => hits.filter((hit) => selectedKeys.includes(hit.key)),
    [hits, selectedKeys],
  );
  const selectedMergeItems = useMemo(() => selectedHits.map(hitToMergeItem), [selectedHits]);
  function compareSelected() {
    if (step !== 'prompt') onCompare?.(selectedHits);
    setStep('prompt');
  }

  const unextractedSelected = useMemo(
    () => selectedHits.filter((hit) => hit.url && !hit.article?.markdown),
    [selectedHits],
  );

  const comparisonPrompt = useMemo(
    () =>
      buildTopicComparisonPrompt({
        packetId,
        topicTitle: topicQuery.trim() || '同题研究',
        items: selectedMergeItems,
        focusNote,
        includeArticle,
        style,
      }),
    [focusNote, includeArticle, packetId, selectedMergeItems, style, topicQuery],
  );

  async function runSearch() {
    if (!topicQuery.trim()) return;
    setSearching(true);
    setWarnings([]);
    try {
      const res = await searchTopicArticles({
        query: topicQuery.trim(),
        englishQuery: englishQuery.trim() || undefined,
        localMaterials,
        liveCandidates,
      });
      // Merge with any already-selected items so user never loses manually pre-selected items
      const merged: TopicSearchHit[] = [];
      const seen = new Set<string>();
      for (const prev of selectedHits) {
        seen.add(prev.normalizedUrl || prev.key);
        merged.push(prev);
      }
      for (const hit of res.items) {
        const dedup = hit.normalizedUrl || hit.key;
        if (seen.has(dedup)) continue;
        seen.add(dedup);
        merged.push(hit);
      }
      setHits(merged);
      setWarnings(res.warnings);
      if (selectedKeys.length === 0 && merged.length > 0) {
        setSelectedKeys(merged.slice(0, Math.min(4, merged.length)).map((item) => item.key));
      }
    } finally {
      setSearching(false);
    }
  }

  function toggleKey(key: string) {
    setSelectedKeys((curr) => (curr.includes(key) ? curr.filter((k) => k !== key) : [...curr, key]));
  }

  async function runBatchExtract() {
    const targets = unextractedSelected;
    if (!targets.length) return;
    setExtractProgress({ done: 0, total: targets.length });
    let completed = 0;

    // 2-concurrent extraction to avoid overwhelming local proxy or upstream servers
    const queue = [...targets];
    const worker = async () => {
      while (queue.length > 0) {
        const hit = queue.shift();
        if (!hit) break;
        setExtractStatus((curr) => ({ ...curr, [hit.key]: { state: 'loading' } }));
        try {
          const extracted = await extractArticle(hit.url, hit);
          const savedMat = await onSaveMaterialArticle(hitToMergeItem(hit), extracted);
          setHits((prev) =>
            prev.map((row) =>
              row.key === hit.key
                ? {
                    ...row,
                    existingMaterialId: savedMat.id,
                    article: savedMat.article || extracted,
                    statsLabel: `已提取 ${(savedMat.article || extracted).markdown.length} 字`,
                  }
                : row,
            ),
          );
          setExtractStatus((curr) => ({ ...curr, [hit.key]: { state: 'ok' } }));
        } catch (reason) {
          const msg = reason instanceof Error ? reason.message : '无法自动提取，可手动贴摘录';
          setExtractStatus((curr) => ({ ...curr, [hit.key]: { state: 'error', message: msg } }));
        } finally {
          completed += 1;
          setExtractProgress({ done: completed, total: targets.length });
        }
      }
    };

    await Promise.all([worker(), worker()]);
    setExtractProgress(null);
    onToast(`批量提取完成（共处理 ${targets.length} 篇）`);
  }

  async function saveManualExcerpt(hit: TopicSearchHit) {
    const trimmed = manualText.trim();
    if (!trimmed) return;
    const article = {
      title: hit.title,
      url: hit.url || `https://local.note/${hit.key}`,
      ...hit.article,
      markdown: trimmed,
      fetchedAt: new Date().toISOString(),
    };
    try {
      const savedMat = await onSaveMaterialArticle(hitToMergeItem(hit), article);
      setHits((prev) =>
        prev.map((row) =>
          row.key === hit.key
            ? {
                ...row,
                existingMaterialId: savedMat.id,
                article: savedMat.article || article,
                statsLabel: `已手动摘录 ${trimmed.length} 字`,
              }
            : row,
        ),
      );
      setExtractStatus((curr) => ({ ...curr, [hit.key]: { state: 'ok' } }));
      setManualKey(null);
      setManualText('');
      onToast('已保存手动摘录');
    } catch (reason) {
      onToast(reason instanceof Error ? reason.message : '保存摘录失败');
    }
  }

  async function copyComparisonPrompt() {
    setParseError('');
    try {
      await navigator.clipboard.writeText(comparisonPrompt);
      setPromptMessage('已复制「同题拆解 Prompt 包」，贴给你的 Claude / ChatGPT 后，把返回的 JSON 粘在下方。');
    } catch {
      promptPreviewRef.current?.focus();
      promptPreviewRef.current?.select();
      setPromptMessage('请手动复制已选中的 Prompt 文本，贴给 AI 后把 JSON 粘在下方。');
    }
    await rememberResearchPacket({
      packetId,
      topicTitle: topicQuery.trim() || '同题研究',
      items: selectedMergeItems,
    }).catch(() => undefined);
  }

  async function handleParseReport() {
    setParseError('');
    try {
      const parsed = parseTopicComparisonResult(rawJson);
      let activeItems = selectedMergeItems;
      if (parsed.packetId && parsed.packetId !== packetId) {
        const recovered = await recoverResearchPacket(parsed.packetId, localMaterials);
        if (recovered) {
          if (!topicQuery.trim() && recovered.topicTitle) setTopicQuery(recovered.topicTitle);
          activeItems = recovered.items;
        }
      }
      setReport(parsed);
      setReportItems(activeItems);
      setStep('report');
    } catch (reason) {
      setParseError(reason instanceof Error ? reason.message : '解析失败，请核对 JSON 格式。');
    }
  }

  async function handleArchive() {
    if (!report) return;
    setArchiving(true);
    try {
      await onArchiveTopic({
        topicTitle: topicQuery.trim() || '同题研究',
        report,
        items: reportItems.length ? reportItems : selectedMergeItems,
      });
      onClose();
    } catch (reason) {
      onToast(reason instanceof Error ? reason.message : '归档选题失败，请重试');
      setArchiving(false);
    }
  }

  function handleExperimentAction(exp: TopicExperimentPlan, index: number, mode: 'draft' | 'ai') {
    if (!report) return;
    const note = buildExperimentHandoffNote(report, exp, experimentNotes[index] || '');
    const itemsToPass = reportItems.length ? reportItems : selectedMergeItems;
    const finalTopic = topicQuery.trim() || exp.title;
    if (mode === 'ai') {
      onOpenAiDraft({ topicTitle: finalTopic, personalAddition: note, items: itemsToPass });
      onClose();
    } else {
      void onStartDraft({ topicTitle: finalTopic, personalAddition: note, items: itemsToPass }).then(onClose);
    }
  }

  const modalFooter =
    step === 'search' ? (
      <div className="modal-actions between wrap-row topic-research-foot">
        <button
          type="button"
          className="button"
          disabled={Boolean(extractProgress) || unextractedSelected.length === 0}
          onClick={() => void runBatchExtract()}
        >
          <Download size={15} />
          {extractProgress
            ? `正在批量提取 ${extractProgress.done}/${extractProgress.total}…`
            : unextractedSelected.length > 0
              ? `批量提取所选正文 (${unextractedSelected.length} 篇)`
              : '所选文章已有正文'}
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={selectedHits.length === 0 || Boolean(extractProgress)}
          onClick={compareSelected}
        >
          下一步：对比观点 ({selectedHits.length} 篇) <ArrowRight size={15} />
        </button>
      </div>
    ) : step === 'prompt' ? (
      <div className="modal-actions between topic-research-foot">
        <button type="button" className="button button-ghost" onClick={() => setStep('search')}>
          返回选文章
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={!rawJson.trim()}
          onClick={() => void handleParseReport()}
        >
          <Sparkles size={15} />解析对比面板
        </button>
      </div>
    ) : step === 'report' && report ? (
      <div className="modal-actions between wrap-row topic-research-foot">
        <button type="button" className="button button-ghost" onClick={() => setStep('prompt')}>
          返回粘贴修改
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={archiving}
          onClick={() => void handleArchive()}
        >
          <FolderPlus size={15} />
          {archiving ? '归档中…' : '归档到选题工作夹'}
        </button>
      </div>
    ) : null;

  return (
    <Modal
      title="同题研究 · 搜文对比与找实测点"
      onClose={() => { if (!extractProgress && !archiving) onClose(); }}
      footer={modalFooter}
      bodyRef={modalBodyRef}
      wide
    >
      <div className="topic-research-modal">
        <div className="ideas-tabs topic-research-steps" role="tablist" aria-label="同题研究步骤">
          <button
            type="button"
            role="tab"
            aria-selected={step === 'search'}
            className={step === 'search' ? 'is-active' : ''}
            onClick={() => setStep('search')}
          >
            1 · 选文章{selectedHits.length ? ` (${selectedHits.length})` : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={step === 'prompt'}
            className={step === 'prompt' ? 'is-active' : ''}
            onClick={compareSelected}
          >
            2 · 拆解指令
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={step === 'report'}
            className={step === 'report' ? 'is-active' : ''}
            disabled={!report}
            onClick={() => setStep('report')}
          >
            3 · 对比实测
          </button>
        </div>

        {step === 'search' && (
          <div className="topic-research-pane">
            <form
              className="topic-search-form"
              onSubmit={(event) => {
                event.preventDefault();
                void runSearch();
              }}
            >
              <label className="field">
                <span>研究话题</span>
                <input
                  aria-label="研究话题"
                  placeholder="例如：Computer Use、Claude Skills、AI 视频一致性"
                  value={topicQuery}
                  onChange={(event) => setTopicQuery(event.target.value)}
                />
              </label>
              <label className="field">
                <span>英文补充词（可选，提升 HN / GitHub 召回）</span>
                <input
                  aria-label="英文补充词"
                  placeholder="例如：computer use agent"
                  value={englishQuery}
                  onChange={(event) => setEnglishQuery(event.target.value)}
                />
              </label>
              <button
                type="submit"
                className="button button-primary topic-search-submit"
                disabled={searching || !topicQuery.trim()}
              >
                <Search size={15} />
                {searching ? '搜索中…' : '搜全网与本机'}
              </button>
            </form>

            {warnings.length > 0 && (
              <p className="quiet-note" role="status">
                {warnings.join('；')}，已展示其余可用来源结果。
              </p>
            )}

            {hits.length > 0 ? (
              <>
                <div className="topic-hit-summary between">
                  <span className="muted tiny">共找到 {hits.length} 篇 · 已选 {selectedHits.length} 篇</span>
                  {selectedHits.length > 0 ? (
                    <button type="button" className="text-button tiny" onClick={() => setSelectedKeys([])}>
                      清空已选
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="text-button tiny"
                      onClick={() => setSelectedKeys(hits.slice(0, Math.min(4, hits.length)).map((item) => item.key))}
                    >
                      选前 {Math.min(4, hits.length)} 篇
                    </button>
                  )}
                </div>
                <div className="topic-hit-list">
                {hits.map((hit) => {
                  const picked = selectedKeys.includes(hit.key);
                  const status = extractStatus[hit.key];
                  const scanText = hit.article?.markdown || (hit.body.length >= 80 ? hit.body : '');
                  const scan = scanText ? scanArticleSignals(scanText) : null;
                  const editingManual = manualKey === hit.key;

                  return (
                    <div key={hit.key} className={`topic-hit-card ${picked ? 'is-picked' : ''}`}>
                      <div className="between wrap-row topic-hit-head">
                        <div className="row wrap-row topic-hit-meta">
                          <button
                            type="button"
                            className="icon-button compact-icon topic-hit-check"
                            aria-label={picked ? `取消勾选 ${hit.title}` : `勾选 ${hit.title}`}
                            onClick={() => toggleKey(hit.key)}
                          >
                            {picked ? <CheckSquare size={17} /> : <Square size={17} />}
                          </button>
                          <span className={`tag ${hit.originLabel === '本机灵感' ? 'tag-green' : hit.originLabel === 'HN 搜文' ? 'tag-warn' : 'tag-blue'}`}>
                            {hit.originLabel}
                          </span>
                          <span className="muted tiny">{hit.article?.xPost ? '@' + hit.article.xPost.handle : hit.author}</span>
                          {hit.statsLabel && <span className="muted tiny">· {hit.statsLabel}</span>}
                          {hit.publishedLabel && <span className="muted tiny">· {hit.publishedLabel}</span>}
                        </div>
                        <div className="row topic-hit-links">
                          {hit.url && (
                            <a href={hit.article?.xPost ? hit.article.url : hit.url} target="_blank" rel="noopener noreferrer" className="origin-link tiny">
                              原文 <ExternalLink size={12} />
                            </a>
                          )}
                          <button
                            type="button"
                            className="text-button tiny"
                            onClick={() => {
                              if (editingManual) {
                                setManualKey(null);
                              } else {
                                setManualKey(hit.key);
                                setManualText(hit.article?.markdown || '');
                              }
                            }}
                          >
                            {editingManual ? '收起摘录' : hit.article ? '编辑正文' : '手贴摘录'}
                          </button>
                        </div>
                      </div>

                      <strong className="topic-hit-title">{hit.title}</strong>
                      {hit.body && <p className="topic-hit-body">{hit.body}</p>}

                      {scan && (
                        <div className="row wrap-row topic-scan-row" aria-label="本地干货预扫">
                          <span className={`tag ${scan.signalLevel === '干货高' ? 'tag-green' : scan.signalLevel === '有参考' ? 'tag-blue' : ''}`}>
                            {scan.signalLevel}
                          </span>
                          <span className="muted tiny">{scan.wordCount.toLocaleString()} 字</span>
                          {scan.codeBlocks > 0 && <span className="muted tiny">· {scan.codeBlocks} 段代码/命令</span>}
                          {scan.hasComparison && <span className="muted tiny">· 含实测对比</span>}
                          {scan.hasLimitations && <span className="muted tiny">· 含局限/踩坑</span>}
                          {scan.metrics.length > 0 && <span className="muted tiny">· 数据：{scan.metrics.join(' / ')}</span>}
                        </div>
                      )}

                      {status?.state === 'loading' && <p className="tiny muted">正在提取公开网页正文…</p>}
                      {status?.state === 'error' && (
                        <p className="field-error">
                          {status.message}（可点右侧「手贴摘录」补充关键段落）
                        </p>
                      )}

                      {editingManual && (
                        <div className="topic-manual-box">
                          <textarea
                            rows={4}
                            aria-label={`手动摘录 ${hit.title}`}
                            placeholder="粘贴文章核心段落、数据或实测结论…"
                            value={manualText}
                            onChange={(event) => setManualText(event.target.value)}
                          />
                          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
                            <button type="button" className="button button-small button-primary" onClick={() => void saveManualExcerpt(hit)}>
                              保存摘录
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                </div>
              </>
            ) : (
              <div className="empty-state topic-empty-hint">
                <Scale size={24} />
                <p>输入一个你想深挖的话题，一键并行搜索 Hacker News 高赞文章、GitHub 开源项目与本机灵感库，批量提正文后再对比观点与空白实测点。</p>
              </div>
            )}
          </div>
        )}

        {step === 'prompt' && (
          <div className="topic-research-pane">
            {selectedHits.length > 0 && (
              <>
                <label className="field">
                  <span>我最想重点挖的方向（可选）</span>
                  <input
                    aria-label="重点研究方向"
                    placeholder="例如：优先看真实 token 成本、延迟、以及在复杂项目里的失败边界"
                    value={focusNote}
                    onChange={(event) => setFocusNote(event.target.value)}
                  />
                </label>

                {selectedHits.some((item) => item.article?.markdown) && (
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={includeArticle}
                      onChange={(event) => setIncludeArticle(event.target.checked)}
                    />
                    <span>附上已提取的网页正文 Markdown（共 {selectedHits.filter((i) => i.article?.markdown).length} 篇）</span>
                  </label>
                )}

                <label className="field">
                  <span>同题拆解 Prompt 包 · {selectedHits.length} 篇素材 · {comparisonPrompt.length.toLocaleString()} 字符</span>
                  <textarea
                    ref={promptPreviewRef}
                    aria-label="同题拆解 Prompt 预览"
                    rows={7}
                    value={comparisonPrompt}
                    readOnly
                  />
                </label>

                <div className="between wrap-row">
                  <span className="quiet-note">零 API 费用：复制给你的 Claude / ChatGPT，把返回的 JSON 粘到下方即可生成对比面板。</span>
                  <button type="button" className="button button-primary" onClick={() => void copyComparisonPrompt()}>
                    <Copy size={15} />复制拆解 Prompt 包
                  </button>
                </div>
              </>
            )}

            {promptMessage && <p className="benefit-warning-text" role="status">{promptMessage}</p>}

            <label className="field">
              <span>粘贴 AI 返回的对比 JSON</span>
              <textarea
                aria-label="粘贴对比 JSON"
                rows={7}
                placeholder='{"packetId":"...","topicSummary":"...","consensus":[...],"disagreements":[...],"blindSpots":[...],"experiments":[...]}'
                value={rawJson}
                onChange={(event) => { setRawJson(event.target.value); setParseError(''); }}
              />
            </label>

            {parseError && <p className="form-error" role="alert">{parseError}</p>}
          </div>
        )}

        {step === 'report' && report && (
          <div className="topic-research-pane">
            <div className="topic-report-summary">
              <strong>{topicQuery.trim() || '同题研究结论'}</strong>
              <p>{report.topicSummary}</p>
            </div>

            <div className="topic-report-grid">
              <section className="topic-report-box">
                <h3><Check size={15} />已有共识<span>写这个易撞车</span></h3>
                {report.consensus.length > 0 ? (
                  <ul>{report.consensus.map((item, idx) => <li key={idx}>{item}</li>)}</ul>
                ) : <p className="muted tiny">暂无条目</p>}
              </section>

              <section className="topic-report-box is-warn">
                <h3><AlertTriangle size={15} />核心分歧<span>适合出观点帖</span></h3>
                {report.disagreements.length > 0 ? (
                  <ul>{report.disagreements.map((item, idx) => <li key={idx}>{item}</li>)}</ul>
                ) : <p className="muted tiny">暂无条目</p>}
              </section>
            </div>

            <section className="topic-report-box is-accent">
              <h3><Lightbulb size={15} />全网没讲透的空白观点<span>差异化切入点</span></h3>
              {report.blindSpots.length > 0 ? (
                <ul>{report.blindSpots.map((item, idx) => <li key={idx}>{item}</li>)}</ul>
              ) : <p className="muted tiny">暂无条目</p>}
            </section>

            <section className="topic-experiments-section">
              <div className="between wrap-row">
                <h3 className="row"><FlaskConical size={16} />推荐最小实测方案（选 1 个亲手跑完再写，最容易出爆款）</h3>
              </div>
              <div className="topic-experiment-list">
                {report.experiments.map((exp, idx) => (
                  <article key={idx} className="topic-experiment-card">
                    <strong>{idx + 1}. {exp.title}</strong>
                    {exp.hypothesis && <p><b>待验证假设：</b>{exp.hypothesis}</p>}
                    {exp.steps && <p><b>最小复现步骤：</b>{exp.steps}</p>}
                    {exp.evidenceToShow && <p><b>建议晒出证据：</b>{exp.evidenceToShow}</p>}
                    <label className="field" style={{ marginTop: 8 }}>
                      <span>填上你的亲测结果（可选，将直接带入初稿与 AI 起稿）</span>
                      <textarea
                        rows={2}
                        aria-label={`实测结果 ${idx + 1}`}
                        placeholder="例如：在我的 React 仓库实测 10 分钟，Token 消耗 $0.42，但在跨文件重构时出现 2 次漏改…"
                        value={experimentNotes[idx] || ''}
                        onChange={(event) => setExperimentNotes((curr) => ({ ...curr, [idx]: event.target.value }))}
                      />
                    </label>
                    <div className="row wrap-row topic-exp-actions">
                      <button
                        type="button"
                        className="button button-small"
                        onClick={() => handleExperimentAction(exp, idx, 'ai')}
                      >
                        <Sparkles size={14} />转 AI 出 3 帖
                      </button>
                      <button
                        type="button"
                        className="button button-small button-primary"
                        onClick={() => handleExperimentAction(exp, idx, 'draft')}
                      >
                        <FilePenLine size={14} />带着实测去起草
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </Modal>
  );
}
