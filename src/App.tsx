import { Activity, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, Compass } from 'lucide-react';
import { AiDraftModal } from './components/AiDraftModal';
import { ArticleModal } from './components/ArticleModal';
import { importShortPosts } from './lib/db';
import { readingTarget } from './lib/article';
import { separateTrendSamples } from './lib/trendSnapshot';
import { xPostId } from './lib/fxTwitter';
import type { AiDraftContext } from './lib/aiDrafts';
import { AccountModal } from './components/AccountModal';
import { ConflictModal } from './components/ConflictModal';
import { ManualCopyModal } from './components/ManualCopyModal';
import { MergeResearchModal, type MergeableSourceItem } from './components/MergeResearchModal';
import { Modal } from './components/Modal';
import { PublishModal } from './components/PublishModal';
import { CaptureNote } from './components/CaptureNote';
import { usePostImports } from './hooks/usePostImports';
import { usePublishReturn, type PublishReview } from './hooks/usePublishReturn';
import { QuickCaptureModal } from './components/QuickCaptureModal';
import { Shell } from './components/Shell';
import { TopicDetailModal } from './components/TopicDetailModal';
import { TopicLongformModal } from './components/TopicLongformModal';
import { TopicResearchModal } from './components/TopicResearchModal';
import { XResearchModal, type XResearchTarget } from './components/XResearchModal';
import { useDiscoveryFeeds } from './hooks/useDiscoveryFeeds';
import { useWorkspace } from './hooks/useWorkspace';
import type { DiscoverCandidate } from './lib/discover';
import { dateKey, defaultPlan, inventoryFor, type Plan } from './lib/planner';
import { readiness } from './lib/routine';
import { EntryConflict } from './components/EntryConflict';
import { draftTitle, newDraft, fullText, plainText } from './lib/drafts';
import { findDuplicateMaterial, isBenefitExpired, normalizeMaterialUrl } from './lib/materials';
import { briefToMaterialInput, buildBriefDraftContent, type TopicBrief } from './lib/topicBriefs';
import { formatResearchArchiveSummary } from './lib/topicResearch';
import { DiscoverPage, type ArticleSequence } from './pages/DiscoverPage';
import { EditorPage } from './pages/EditorPage';
import { IdeasPage } from './pages/IdeasPage';
import { QueuePage } from './pages/QueuePage';
import { RecordsPage } from './pages/RecordsPage';
import { TodayPage } from './pages/TodayPage';
import type { Draft, Material, Page, PublishHold, Topic, TopicSection } from './types';

const pages: Page[] = ['today', 'discover', 'ideas', 'editor', 'queue', 'records'];

function readPreference(key: string) {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}

function writePreference(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch {}
}

function routeFromHash(): Page | 'not-found' {
  const route = window.location.hash.slice(1);
  return !route ? 'today' : pages.includes(route as Page) ? route as Page : 'not-found';
}

const materialFrom = (candidate: DiscoverCandidate) => ({
  discoverId: candidate.id,
  title: candidate.title,
  body: candidate.summary,
  url: candidate.url,
  source: candidate.source,
  author: candidate.author,
  category: candidate.category,
  topicTag: candidate.topicTag,
  assetIds: [],
  benefit: candidate.benefit,
  relatedSources: candidate.relatedSources,
});

function candidateToMergeItem(candidate: DiscoverCandidate, saved?: Material): MergeableSourceItem {
  return {
    key: saved?.id || candidate.id,
    discoverId: candidate.id,
    existingMaterialId: saved?.id,
    title: saved?.title || candidate.title,
    body: saved?.body || candidate.summary,
    url: saved?.url || candidate.url,
    source: saved?.source || candidate.source,
    author: saved?.author || candidate.author,
    category: saved?.category || candidate.category,
    topicTag: saved?.topicTag || candidate.topicTag,
    assetIds: saved?.assetIds || [],
    benefit: saved?.benefit || candidate.benefit,
    xResearch: saved?.xResearch,
    article: saved?.article,
    relatedSources: saved?.article?.xPost || (saved?.relatedSources?.some(s => xPostId(s.url))
        && !candidate.relatedSources?.some(s => xPostId(s.url)))
      ? saved.relatedSources : candidate.relatedSources || saved?.relatedSources,
  };
}

function materialToMergeItem(material: Material): MergeableSourceItem {
  return {
    key: material.id,
    discoverId: material.discoverId,
    existingMaterialId: material.id,
    title: material.title,
    body: material.body,
    url: material.url,
    source: material.source,
    author: material.author,
    category: material.category,
    topicTag: material.topicTag,
    assetIds: material.assetIds,
    benefit: material.benefit,
    xResearch: material.xResearch,
    article: material.article,
    relatedSources: material.relatedSources,
  };
}

export default function App() {
  const workspace = useWorkspace();
  const [page, setPage] = useState<Page | 'not-found'>(routeFromHash);
  const feeds = useDiscoveryFeeds(workspace.ready, Boolean(workspace.session), page === 'discover');
  const sourceStates = useMemo(() => {
    const trend = feeds.sourceStates.trend_snapshot;
    if (!trend.candidates.length || !workspace.materials.length) return feeds.sourceStates;
    const candidates = separateTrendSamples(trend.candidates, workspace.materials);
    return { ...feeds.sourceStates, trend_snapshot: { ...trend, candidates } };
  }, [feeds.sourceStates, workspace.materials]);
  const discovery = { ...feeds, sourceStates };
  const [selectedId, setSelectedId] = useState(() => readPreference('xbatch.lastDraft'));
  const [activeId, setActiveIdState] = useState(() => readPreference('xbatch.nextDraft'));
  const [accountOpen, setAccountOpen] = useState(false);
  const [manualCopy, setManualCopy] = useState('');
  const [publishing, setPublishing] = useState<(PublishReview & { fromX?: boolean }) | null>(null);
  const [captureState, setCaptureState] = useState<{ mode: 'capture' | 'import'; material?: Material | null; topicTitle?: string } | null>(null);
  const [note, setNote] = useState<{ candidate: DiscoverCandidate; postUrl?: string } | null>(null);
  const [activeTopicId, setActiveTopicId] = useState<string | null>(null);
  const [longformTopic, setLongformTopic] = useState<Topic | null>(null);
  const [creatingTopic, setCreatingTopic] = useState(false);
  const [newTopicTitle, setNewTopicTitle] = useState('');
  const [newTopicSummary, setNewTopicSummary] = useState('');
  const [xResearchTarget, setXResearchTarget] = useState<XResearchTarget | null>(null);
  const [reading, setReading] = useState<{
    item: MergeableSourceItem;
    preview?: boolean;
    candidate?: DiscoverCandidate;
    sequence?: ArticleSequence;
  } | null>(null);
  const articleSource = reading?.item;
  const sequence = reading?.sequence;
  const articleIndex = sequence?.items.findIndex(item => item.id === reading?.candidate?.id) ?? -1;
  const materialFor = (candidate: DiscoverCandidate) =>
    workspace.materials.find(m => m.discoverId === candidate.id && !m.deletedAt)
    || findDuplicateMaterial(workspace.materials, candidate.url);
  const stepArticle = (direction: -1 | 1) => {
    const candidate = sequence?.items[articleIndex + direction];
    if (articleIndex < 0 || !sequence || !candidate) return;
    sequence.visit(candidate);
    setReading({ item: candidateToMergeItem(candidate, materialFor(candidate)), preview: true, candidate, sequence });
  };
  const [aiContext, setAiContext] = useState<(AiDraftContext & { personalAddition?: string }) | null>(null);
  const [mergeItems, setMergeItems] = useState<MergeableSourceItem[] | null>(null);
  const [topicResearchState, setTopicResearchState] = useState<{
    topicTitle: string;
    items: MergeableSourceItem[];
  } | null>(null);
  const [toast, setToast] = useState('');

  const liveDiscoverCandidates = useMemo(() => {
    const all: DiscoverCandidate[] = [];
    for (const st of Object.values(discovery.sourceStates)) {
      if (!st.paused && st.candidates.length) all.push(...st.candidates);
    }
    return all;
  }, [discovery.sourceStates]);

  const plan = useMemo(() => (workspace.entries.plan?.value as Plan | undefined) || defaultPlan(), [workspace.entries.plan]);
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setClock(new Date());
    const interval = window.setInterval(tick, 30_000);
    window.addEventListener('focus', tick);
    return () => { window.clearInterval(interval); window.removeEventListener('focus', tick); };
  }, []);
  const day = dateKey(clock, plan.timeZone);
  const { blockReasons, expiresAt } = useMemo(() =>
    readiness(workspace.drafts, workspace.materials, workspace.assets, day, plan.timeZone),
  [workspace.drafts, workspace.materials, workspace.assets, day, plan.timeZone]);
  const pendingEntry = Object.values(workspace.entries).find((entry) => entry.conflict);
  const planner = {
    plan, blockReasons, expiresAt, now: clock,
    onPlan: (next: Plan) => workspace.saveEntry('plan', next),
  };

  const selected = workspace.drafts.find((draft) => draft.id === selectedId);
  const activeTopic = activeTopicId ? workspace.topics.find((item) => item.id === activeTopicId) || null : null;

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((current) => current === message ? '' : current), 2800);
  }, []);

  const owner = workspace.session?.userId || 'local';
  const imports = usePostImports(owner, workspace.applyImportedPost, showToast);

  // Keep the originating feed (including filters, modal and scroll) while editing.
  const previousPage = useRef(page);
  const origin = useRef<{ page: Page; y: number }>({ page: 'today', y: 0 });
  useLayoutEffect(() => {
    if (previousPage.current === 'editor' && page === origin.current.page) {
      window.scrollTo({ top: origin.current.y, behavior: 'instant' });
    }
    previousPage.current = page;
  }, [page]);
  const navigate = useCallback((next: Page) => {
    const from = previousPage.current;
    if (next === 'editor' && from !== 'editor' && from !== 'not-found') {
      origin.current = { page: from, y: window.scrollY };
    }
    setPage(next);
    if (window.location.hash !== `#${next}`) window.location.hash = next;
    if (from !== 'editor' || next !== origin.current.page) window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  useEffect(() => {
    const change = () => setPage(routeFromHash());
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);

  const openDraftInEditor = useCallback((draftId: string) => {
    setSelectedId(draftId);
    writePreference('xbatch.lastDraft', draftId);
    navigate('editor');
  }, [navigate]);

  const handleNew = useCallback(async () => {
    try {
      const draft = await workspace.createDraft();
      openDraftInEditor(draft.id);
    } catch {
      workspace.setError('无法创建本机稿件，请检查浏览器存储权限和可用空间');
    }
  }, [workspace.createDraft, workspace.setError, openDraftInEditor]);

  const handleNavigate = useCallback((next: Page) => {
    if (next === 'editor' && !selectedId) {
      const latest = workspace.drafts[0];
      if (latest) openDraftInEditor(latest.id);
      else void handleNew();
      return;
    }
    navigate(next);
  }, [selectedId, workspace.drafts, handleNew, navigate, openDraftInEditor]);

  const setActive = useCallback((id: string) => {
    setActiveIdState(id);
    writePreference('xbatch.nextDraft', id);
    navigate('today');
    showToast('已设为今天的下一条');
  }, [navigate, showToast]);

  const saveVariant = async (drafts: Draft[], title: string, body: string, kind: Draft['kind']) => {
    const sources = [...new Set(drafts.flatMap((d) => d.materialIds || []))];
    const images = [...new Set(drafts.flatMap((d) => d.assetIds))];
    const saved = await workspace.saveDraft({
      ...newDraft(), title, body, kind, topic: drafts[0].topic, assetIds: images.slice(0, 4),
      ...(sources.length ? { materialIds: sources } : {}),
    });
    openDraftInEditor(saved.id);
    showToast(images.length > 4 ? '已带入前 4 张图，其余保留在原稿中' : '已另存为新稿，原稿保留');
  };

  const copyDraft = useCallback(async (draft: Draft, markdown = false) => {
    const raw = fullText(draft);
    const text = markdown ? raw : plainText(raw);
    if (!text.trim()) return showToast('请先输入正文');
    const lostRichSyntax = !markdown && (/```/.test(raw) || /\[[^\]]+\]\(https?:\/\/[^)]+\)/.test(raw));
    const message = lostRichSyntax
      ? '正文已复制（纯文本已去除代码块与链接标记，完整格式请点复制 Markdown）'
      : '正文已复制';
    try {
      await navigator.clipboard.writeText(text);
      showToast(message);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.append(textarea);
      textarea.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      textarea.remove();
      if (copied) showToast(message);
      else setManualCopy(text);
    }
  }, [showToast]);

  const prepareReview = useCallback(async (draft: Draft): Promise<PublishReview> => {
    const intentId = await workspace.getPublishIntent(draft.id);
    const initialHold = await workspace.getPublishHold(intentId);
    return { draft, intentId, initialHold };
  }, [workspace.getPublishIntent, workspace.getPublishHold]);

  const rememberReturn = usePublishReturn(JSON.stringify([owner, page, selectedId]), review => {
    const { draft } = review;
    const current = workspace.drafts.find(d => d.id === draft.id);
    if (!current || publishing || manualCopy || !workspace.ready || blockReasons[draft.id]
      || workspace.publications.some(p => p.draftId === draft.id)) return;
    if (fullText(current) !== fullText(draft) || current.assetIds.join() !== draft.assetIds.join()) {
      showToast('稿件内容已变动，请手动核对发布记录');
      return;
    }
    setPublishing({ ...review, fromX: true });
  });

  const openX = (draft: Draft): void | false => {
    const reason = readiness([draft], workspace.materials, workspace.assets, day, plan.timeZone).blockReasons[draft.id];
    if (reason || workspace.publications.some(p => p.draftId === draft.id)) {
      showToast(reason || '这篇稿件已发布，请使用新稿');
      return false;
    }
    void copyDraft(draft);
    rememberReturn(prepareReview(draft).catch(() => {
      showToast('无法保存发布意图，请检查本机存储');
      return null;
    }));
  };

  const handleConfirm = useCallback(async (draft: Draft) => {
    if (!draft.body.trim()) return showToast('请先输入正文');
    if (blockReasons[draft.id]) return showToast(blockReasons[draft.id]);
    const existing = workspace.publications.find((publication) => publication.draftId === draft.id);
    if (existing) {
      showToast('这份稿件已有发布记录，不会重复计数');
      navigate('records');
      return;
    }
    rememberReturn();
    try {
      setPublishing(await prepareReview(draft));
    } catch {
      showToast('无法打开发布确认，请检查本机存储后重试');
    }
  }, [blockReasons, workspace.publications, rememberReturn, prepareReview, navigate, showToast]);

  const holdPublication = useCallback(async (hold: PublishHold) => {
    await workspace.savePublishHold(hold);
    showToast('稿件已保留在本机，发布计数未变化');
  }, [workspace.savePublishHold, showToast]);

  const confirmPublication = useCallback(async (draft: Draft, body: string, url: string, publishedAt: string, intentId: string) => {
    const reason = readiness([{ ...draft, body }], workspace.materials, workspace.assets, dateKey(new Date(), plan.timeZone), plan.timeZone).blockReasons[draft.id];
    if (reason) throw new Error(reason);
    const publication = await workspace.confirmPublication(draft, body, url, publishedAt, intentId);
    setPublishing(null);
    showToast(publication.draftId !== draft.id ? '该原帖已有发布记录，未重复计数' : '已记录 1 条主帖，正文和配图快照已留存');
    navigate('records');
    return publication;
  }, [workspace.confirmPublication, workspace.materials, workspace.assets, plan.timeZone, navigate, showToast]);

  const savePoint = async (text: string, draft: boolean) => {
    if (!note) return;
    const { candidate } = note;
    const postUrl = note.postUrl && xPostId(note.postUrl) ? note.postUrl : undefined;
    const target = materialFor(candidate) || materialFrom(candidate);
    const line = '我的观点：' + text;
    const withPoint = (item: Material | ReturnType<typeof materialFrom>) => {
      // An earlier attempt can have saved the note before drafting failed.
      const body = item.body === line || item.body.startsWith(line + '\n\n')
        ? item.body : [line, item.body].filter(Boolean).join('\n\n');
      if (postUrl && !xPostId(item.url)) {
        const sample = { source: 'X', author: candidate.author, title: '阅读的原帖', url: postUrl };
        return { ...item, body, relatedSources: [sample, ...(item.relatedSources || []).filter(s => xPostId(s.url) !== xPostId(postUrl))] };
      }
      return { ...item, body };
    };
    let result = await workspace.saveMaterial(withPoint(target));
    if (result.duplicated) result = await workspace.saveMaterial(withPoint(result.material));
    if (result.duplicated) throw new Error('观点未保存，请重新打开素材后再试。');
    if (!draft) {
      showToast('观点和原文链接已存入灵感');
      return;
    }
    const material = result.material;
    const link = readingTarget(material.url, material);
    const url = postUrl || link?.href || (/^http:\/\//i.test(material.url) ? material.url : '');
    try {
      const created = await workspace.createDraftFromMaterials([material], { viewpoint: { text, url } });
      setReading(null);
      openDraftInEditor(created.id);
      showToast('已用你的观点起稿，原文已关联');
    } catch (reason) {
      throw new Error('观点已保存。' + (reason instanceof Error ? reason.message : '起稿失败，请重试。'));
    }
  };

  const handleCollectCandidate = useCallback(async (candidate: DiscoverCandidate) => {
    const result = await workspace.saveMaterial(materialFrom(candidate));
    showToast(result.duplicated ? '该线索已在灵感库中，已保留原笔记' : '已收藏到灵感收件箱');
    return result.material;
  }, [workspace.saveMaterial, showToast]);

  const handleDraftFromMaterial = useCallback(async (material: Material) => {
    if (isBenefitExpired(material)) {
      showToast('这条福利资源已过期，请先核对更新有效期后再起草');
      return;
    }
    try {
      const draft = await workspace.createDraftFromMaterials([material], { topicTitle: material.topicTag });
      openDraftInEditor(draft.id);
      showToast('已带入出处起草');
    } catch (reason) {
      showToast(reason instanceof Error ? reason.message : '无法创建草稿');
    }
  }, [workspace.createDraftFromMaterials, openDraftInEditor, showToast]);

  const handleDraftCandidate = useCallback(async (candidate: DiscoverCandidate, saved?: Material) => {
    const material = saved || await handleCollectCandidate(candidate);
    await handleDraftFromMaterial(material);
  }, [handleCollectCandidate, handleDraftFromMaterial]);

  const handleCollectBrief = useCallback(async (brief: TopicBrief) => {
    const existing = workspace.materials.find((m) => !m.deletedAt && m.discoverId === brief.id);
    if (existing) {
      showToast('该选题简报已在灵感库中');
      return existing;
    }
    const result = await workspace.saveMaterial(briefToMaterialInput(brief));
    showToast(result.duplicated ? '相关出处已在灵感库中，已保留原笔记' : '已将选题简报存入灵感');
    return result.material;
  }, [workspace.materials, workspace.saveMaterial, showToast]);

  const handleDraftBrief = useCallback(async (brief: TopicBrief, angleIndex?: number) => {
    try {
      const material = await handleCollectBrief(brief);
      const seed = buildBriefDraftContent(brief, angleIndex);
      const draft = await workspace.saveDraft({
        ...newDraft(),
        kind: seed.kind,
        title: seed.title,
        topic: seed.topic,
        body: seed.body,
        materialIds: material ? [material.id] : [],
      });
      openDraftInEditor(draft.id);
      showToast(angleIndex !== undefined ? '已带入该切入角度起草' : '已带着选题简报进入起草');
    } catch (reason) {
      showToast(reason instanceof Error ? reason.message : '无法创建草稿');
    }
  }, [handleCollectBrief, workspace.saveDraft, openDraftInEditor, showToast]);

  const persistMergedMaterials = useCallback(async (params: {
    topicTitle: string;
    personalAddition: string;
    section: TopicSection;
    items: MergeableSourceItem[];
  }) => {
    const topic = await workspace.saveTopic({
      title: params.topicTitle,
      summary: params.personalAddition || undefined,
    });
    const savedMaterials: Material[] = [];
    for (const item of params.items) {
      const normalized = normalizeMaterialUrl(item.url);
      const existing = (item.existingMaterialId
        ? workspace.materials.find((m) => !m.deletedAt && m.id === item.existingMaterialId)
        : undefined)
        || (normalized
          ? workspace.materials.find((m) => !m.deletedAt && m.normalizedUrl === normalized)
          : undefined);
      if (existing) {
        await workspace.linkMaterialToTopic(topic.id, existing.id, params.section);
        savedMaterials.push(existing);
      } else {
        const res = await workspace.saveMaterial(
          {
            discoverId: item.discoverId,
            title: item.title,
            body: item.body,
            url: item.url,
            source: item.source,
            author: item.author,
            category: item.category,
            topicTag: params.topicTitle,
            assetIds: item.assetIds,
            benefit: item.benefit,
            xResearch: item.xResearch,
            article: item.article,
            relatedSources: item.relatedSources,
          },
          [],
          { topicId: topic.id, section: params.section },
        );
        savedMaterials.push(res.material);
      }
    }
    if (params.personalAddition) {
      const hypothesisRes = await workspace.saveMaterial(
        {
          title: `${params.topicTitle} · 个人判断与实测补充`,
          body: params.personalAddition,
          url: '',
          source: '随手记',
          author: '',
          category: 'idea',
          topicTag: params.topicTitle,
          assetIds: [],
        },
        [],
        { topicId: topic.id, section: 'hypothesis' },
      );
      savedMaterials.push(hypothesisRes.material);
    }
    return { topic, savedMaterials };
  }, [workspace.saveTopic, workspace.materials, workspace.linkMaterialToTopic, workspace.saveMaterial]);

  const relatedEditorMaterials = useMemo(() => {
    if (selected?.materialIds?.length) return workspace.materials.filter((item) => selected.materialIds!.includes(item.id));
    if (!selected?.topic.trim()) return [];
    const target = selected.topic.trim().toLowerCase();
    const matchedTopic = workspace.topics.find((t) => t.title.trim().toLowerCase() === target);
    const linkedIds = new Set(
      matchedTopic
        ? workspace.topicMaterials
          .filter((rel) => rel.topicId === matchedTopic.id && !rel.deletedAt)
          .map((rel) => rel.materialId)
        : [],
    );
    return workspace.materials.filter(
      (m) => !m.deletedAt && (linkedIds.has(m.id) || m.topicTag.trim().toLowerCase() === target),
    );
  }, [selected?.materialIds, selected?.topic, workspace.materials, workspace.topicMaterials, workspace.topics]);

  const shellPage = page === 'not-found' ? 'today' : page;
  const background = page === 'editor'
    ? (['discover', 'ideas', 'queue'].includes(origin.current.page) ? origin.current.page : null)
    : page;
  const queueCount = inventoryFor(plan, workspace.drafts, workspace.publications, blockReasons, expiresAt, clock).length;

  return <>
    <Shell
      page={shellPage}
      ideaCount={workspace.materials.length}
      queueCount={queueCount}
      recordCount={workspace.publications.length}
      saveState={workspace.saveState}
      online={workspace.online}
      session={workspace.session}
      onNavigate={handleNavigate}
      onNew={() => void handleNew()}
      onQuickCapture={() => setCaptureState({ mode: 'capture' })}
      onAccount={() => setAccountOpen(true)}
    >
      <Activity mode={workspace.ready && page === 'editor' ? 'hidden' : 'visible'}>
        {!workspace.ready ? (
          <div className="loading-workspace"><span className="loading-mark" /><h1>正在打开你的工作区</h1><p>读取本机稿件与灵感…</p></div>
        ) : background === 'not-found' ? (
          <div className="empty-state not-found"><Compass size={30} /><h1>这页不在工作台里</h1><p>链接可能已经变化，回到今天继续备稿。</p><button className="button button-primary" onClick={() => navigate('today')}><ArrowLeft size={16} />回到今天</button></div>
        ) : background === 'today' ? (
          <TodayPage
            {...planner}
            drafts={workspace.drafts}
            assets={workspace.assets}
            publications={workspace.publications}
            activeId={activeId}
            onActive={setActive}
            onNew={() => void handleNew()}
            onQuickCapture={() => setCaptureState({ mode: 'capture' })}
            onEdit={openDraftInEditor}
            onCopy={(draft) => void copyDraft(draft)}
            onConfirm={(draft) => void handleConfirm(draft)}
            onOpenX={openX}
            onNavigateRecords={() => navigate('records')}
          />
        ) : background === 'discover' ? (
          <DiscoverPage
            discovery={discovery}
            signedIn={Boolean(workspace.session)}
            materials={workspace.materials}
            topicMaterials={workspace.topicMaterials}
            drafts={workspace.drafts}
            publications={workspace.publications}
            entries={workspace.entries}
            mutedIds={workspace.mutedDiscoverIds}
            onToggleMute={workspace.toggleMuteDiscover}
            onCollectCandidate={handleCollectCandidate}
            onCollectBrief={handleCollectBrief}
            onNote={candidate => setNote({ candidate })}
            onExtractArticle={(candidate, saved, preview, sequence) => setReading({
              item: candidateToMergeItem(candidate, saved), preview, candidate, sequence,
            })}
            onOpenXResearch={(candidate, saved) =>
              setXResearchTarget({
                discoverId: candidate.id,
                existingMaterialId: saved?.id,
                title: saved?.title || candidate.title,
                body: saved?.body || candidate.summary,
                url: saved?.url || candidate.url,
                source: saved?.source || candidate.source,
                author: saved?.author || candidate.author,
                category: saved?.category || candidate.category,
                topicTag: saved?.topicTag || candidate.topicTag,
                defaultQuery: candidate.query,
                assetIds: saved?.assetIds || [],
                benefit: saved?.benefit || candidate.benefit,
                xResearch: saved?.xResearch,
              })
            }
            onDraftCandidate={handleDraftCandidate}
            onDraftBrief={handleDraftBrief}
            onOpenMerge={(candidates) =>
              setMergeItems(
                candidates.map((cand) => {
                  const saved = workspace.materials.find(
                    (m) => m.discoverId === cand.id || (cand.normalizedUrl && m.normalizedUrl === cand.normalizedUrl),
                  );
                  return candidateToMergeItem(cand, saved);
                }),
              )
            }
            onOpenTopicResearch={({ topicTitle, candidates }) =>
              setTopicResearchState({
                topicTitle,
                items: candidates.map((cand) => {
                  const saved = workspace.materials.find(
                    (m) => m.discoverId === cand.id || (cand.normalizedUrl && m.normalizedUrl === cand.normalizedUrl),
                  );
                  return candidateToMergeItem(cand, saved);
                }),
              })
            }
            onAccount={() => setAccountOpen(true)}
            onImportLink={() => setCaptureState({ mode: 'import' })}
            onNewDraft={() => void handleNew()}
            onOpenMaterial={(material) => setCaptureState({ mode: 'capture', material })}
            onNavigateIdeas={() => navigate('ideas')}
            onToast={showToast}
          />
        ) : background === 'ideas' ? (
          <IdeasPage
            materials={workspace.materials}
            topics={workspace.topics}
            topicMaterials={workspace.topicMaterials}
            assets={workspace.assets}
            drafts={workspace.drafts}
            publications={workspace.publications}
            onQuickCapture={(topicTitle) => setCaptureState({ mode: 'capture', topicTitle })}
            onExtractArticle={(material, preview) => setReading({ item: materialToMergeItem(material), preview })}
            onOpenAi={items => setAiContext({ items: items.map(materialToMergeItem), topicTitle: items[0]?.topicTag || '' })}
            onEditMaterial={(material) => setCaptureState({ mode: 'capture', material })}
            onDeleteMaterial={workspace.deleteMaterial}
            onOpenTopic={(topic) => setActiveTopicId(topic.id)}
            onCreateTopic={() => {
              setNewTopicTitle('');
              setNewTopicSummary('');
              setCreatingTopic(true);
            }}
            onOpenXResearch={(material) =>
              setXResearchTarget({
                discoverId: material.discoverId,
                existingMaterialId: material.id,
                title: material.title,
                body: material.body,
                url: material.url,
                source: material.source,
                author: material.author,
                category: material.category,
                topicTag: material.topicTag,
                defaultQuery: material.topicTag || material.title,
                assetIds: material.assetIds,
                benefit: material.benefit,
                xResearch: material.xResearch,
              })
            }
            onDraftFromMaterial={handleDraftFromMaterial}
            onDraftFromTopic={async (topic, items) => {
              const draft = await workspace.createDraftFromMaterials(items, {
                topicTitle: topic.title,
                personalAddition: topic.summary,
              });
              openDraftInEditor(draft.id);
              showToast('已整合选题素材起草');
            }}
            onOpenLongform={(topic) => setLongformTopic(topic)}
            onOpenMerge={(items) => setMergeItems(items.map(materialToMergeItem))}
            onOpenTopicResearch={({ topicTitle, items }) =>
              setTopicResearchState({
                topicTitle,
                items: items.map(materialToMergeItem),
              })
            }
            onToast={showToast}
          />
        ) : background === 'queue' ? (
          <QueuePage {...planner} onOpenX={openX}
            onCombine={(drafts) => saveVariant(drafts, drafts[0].topic || draftTitle(drafts[0]) + ' · 合集',
              drafts.map((d) => d.title.trim() ? '## ' + d.title.trim() + '\n\n' + d.body : d.body).join('\n\n---\n\n'), 'long')}
            drafts={workspace.drafts} publications={workspace.publications} onNew={() => void handleNew()} onEdit={openDraftInEditor} onCopy={(draft) => void copyDraft(draft)} onConfirm={(draft) => void handleConfirm(draft)} onActive={setActive} />
        ) : background === 'records' && (
          <RecordsPage plan={plan} day={day} entries={workspace.entries} onSaveEntry={workspace.saveEntry}
            onReply={async (publication, question) => {
              const source = workspace.drafts.find((item) => item.id === publication.draftId);
              const next = await workspace.saveDraft({
                ...newDraft(), topic: publication.topic, materialIds: source?.materialIds,
                body: '有读者问，' + question + '\n\n[待补] 我的做法和结果' + (publication.postUrl ? '\n\n原帖 ' + publication.postUrl : ''),
              });
              openDraftInEditor(next.id);
            }}
            onStartExperiment={async ({ topicTitle, newAngle, hypothesis, controlGroup, sourcePostUrl, startDraft }) => {
              const summaryLines = [
                `新角度：${newAngle}`,
                hypothesis && `待验证假设：${hypothesis}`,
                controlGroup && `对照组与观察窗口：${controlGroup}`,
              ].filter(Boolean);
              const topic = await workspace.saveTopic({
                title: topicTitle,
                summary: summaryLines.join('\n'),
              });
              const matRes = await workspace.saveMaterial(
                {
                  title: `${topic.title} · 下一轮实验计划`,
                  body: summaryLines.join('\n'),
                  url: sourcePostUrl || '',
                  source: '复盘立项',
                  author: '',
                  category: 'idea',
                  topicTag: topic.title,
                  assetIds: [],
                },
                [],
                { topicId: topic.id, section: 'hypothesis' },
              );
              if (startDraft) {
                const draft = await workspace.saveDraft({
                  ...newDraft(),
                  title: `${topic.title} · ${newAngle}`,
                  topic: topic.title,
                  materialIds: [matRes.material.id],
                  body: `${newAngle}\n\n[待补] 对照实测结果与观察数据${hypothesis ? `\n\n待验证假设：${hypothesis}` : ''}${sourcePostUrl ? `\n\n前序原帖 ${sourcePostUrl}` : ''}`,
                });
                openDraftInEditor(draft.id);
                showToast('已立项下周实验并新建续篇草稿');
              } else {
                navigate('ideas');
                setActiveTopicId(topic.id);
                showToast(`已生成下周实验选题「${topic.title}」`);
              }
            }}
            publications={workspace.publications} assets={workspace.assets} outbox={workspace.outbox} onUpdateUrl={workspace.updatePostUrl} onToast={showToast} />
        )}
      </Activity>
      {workspace.ready && page === 'editor' && (
        selected ? (
          <EditorPage
            key={selected.id}
            draft={selected}
            assets={workspace.assets}
            relatedMaterials={relatedEditorMaterials}
            onSaveMaterialArticle={async (material, article) => {
              const result = await workspace.saveMaterial({ ...material, article });
              return result.material;
            }}
            saveState={workspace.saveState}
            online={workspace.online}
            onSave={workspace.saveDraft}
            readyBlock={blockReasons[selected.id]}
            recentDrafts={workspace.drafts}
            onDerive={(draft, body, title) => saveVariant([draft], title, body, 'short')}
            onCopy={(draft, markdown) => void copyDraft(draft, markdown)}
            onBack={() => {
              // A completed save must not undo a navigation made while it was pending.
              if (previousPage.current === 'editor') navigate(origin.current.page);
            }}
            onOpenX={openX}
            onNew={() => void handleNew()}
            onConfirm={(draft) => void handleConfirm(draft)}
            onToast={showToast}
          />
        ) : (
          <div className="empty-state not-found"><h1>从一条实测开始</h1><p>新建一份短帖或长文，输入会自动保存。</p><button className="button" onClick={() => navigate(origin.current.page)}>返回</button><button className="button button-primary" onClick={() => void handleNew()}>新建创作</button></div>
        )
      )}
    </Shell>

    {workspace.error && <div className="error-banner" role="alert"><AlertCircle size={17} /><span>{workspace.error}</span><button onClick={() => workspace.setError('')}>关闭</button></div>}
    {accountOpen && (
      <AccountModal
        configured={workspace.cloudConfigured}
        session={workspace.session}
        online={workspace.online}
        saveState={workspace.saveState}
        pendingCount={workspace.pendingCount}
        lastSynced={workspace.lastSynced}
        onClose={() => setAccountOpen(false)}
        onConnect={workspace.connect}
        onSync={workspace.sync}
        onLogout={workspace.logout}
        onExportBackup={workspace.exportBackup}
        onPreviewBackup={workspace.previewBackup}
        onRestoreBackup={workspace.restoreBackup}
        onToast={showToast}
      />
    )}
    {publishing && <PublishModal draft={publishing.draft} assets={workspace.assets} intentId={publishing.intentId}
      initialHold={publishing.initialHold} onClose={() => setPublishing(null)}
      onEdit={publishing.fromX ? () => {
        setPublishing(null);
        openDraftInEditor(publishing.draft.id);
      } : undefined}
      onHold={holdPublication} onConfirm={confirmPublication} />}
    {note && <CaptureNote key={owner + note.candidate.id} candidate={note.candidate} owner={owner} onSave={savePoint} onClose={() => setNote(null)} />}
    {captureState && (
      <QuickCaptureModal
        key={owner + (captureState.material?.id || captureState.mode)}
        owner={owner}
        mode={captureState.mode}
        onExtract={imports.enqueue}
        onWrite={!captureState.material && captureState.mode === 'capture' && !captureState.topicTitle ? async (body, images, topic) => {
          const draft = { ...newDraft(), body, topic, assetIds: images.map(image => image.id) };
          await workspace.saveDraft(draft, images.map(image => ({ ...image, draftId: draft.id })));
          openDraftInEditor(draft.id);
        } : undefined}
        initialMaterial={captureState.material}
        defaultTopicTitle={captureState.topicTitle}
        assets={workspace.assets}
        topics={workspace.topics}
        onSave={workspace.saveMaterial}
        onOpenExisting={(existing) => setCaptureState({ mode: 'capture', material: existing })}
        onClose={() => setCaptureState(null)}
        onToast={showToast}
      />
    )}
    {creatingTopic && (
      <Modal title="新建选题" onClose={() => setCreatingTopic(false)}>
        <div className="capture-form">
          <label className="field">
            <span>选题名称</span>
            <input
              autoFocus
              aria-label="新选题名称"
              placeholder="例如：Claude Code 批量重构实测"
              value={newTopicTitle}
              onChange={(event) => setNewTopicTitle(event.target.value)}
            />
          </label>
          <label className="field">
            <span>我的初始假设或实测计划（可选）</span>
            <textarea
              rows={3}
              aria-label="新选题假设"
              placeholder="准备对比什么、验证哪一个读者疑问…"
              value={newTopicSummary}
              onChange={(event) => setNewTopicSummary(event.target.value)}
            />
          </label>
          <div className="modal-actions">
            <button type="button" className="button button-ghost" onClick={() => setCreatingTopic(false)}>
              取消
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                if (!newTopicTitle.trim()) {
                  showToast('请先输入选题名称');
                  return;
                }
                void workspace.saveTopic({ title: newTopicTitle, summary: newTopicSummary }).then((created) => {
                  setCreatingTopic(false);
                  setActiveTopicId(created.id);
                  showToast('选题已建立');
                });
              }}
            >
              创建选题
            </button>
          </div>
        </div>
      </Modal>
    )}
    {activeTopic && (
      <TopicDetailModal
        topic={activeTopic}
        allTopics={workspace.topics}
        materials={workspace.materials}
        topicMaterials={workspace.topicMaterials}
        assets={workspace.assets}
        drafts={workspace.drafts}
        publications={workspace.publications}
        onSaveTopic={workspace.saveTopic}
        onLinkMaterial={workspace.linkMaterialToTopic}
        onUnlinkMaterial={workspace.unlinkMaterialFromTopic}
        onMergeTopic={workspace.mergeTopics}
        onCaptureForTopic={(topicTitle) => setCaptureState({ mode: 'capture', topicTitle })}
        onEditMaterial={(material) => setCaptureState({ mode: 'capture', material })}
        onDraftFromTopic={async (topic, items) => {
          const draft = await workspace.createDraftFromMaterials(items, {
            topicTitle: topic.title,
            personalAddition: topic.summary,
          });
          setActiveTopicId(null);
          openDraftInEditor(draft.id);
          showToast('已整合选题素材起草');
        }}
        onOpenLongform={(topic) => setLongformTopic(topic)}
        onOpenDraft={openDraftInEditor}
        onNavigateRecords={() => navigate('records')}
        onClose={() => setActiveTopicId(null)}
        onToast={showToast}
      />
    )}
    {xResearchTarget && (
      <XResearchModal
        target={xResearchTarget}
        assets={workspace.assets}
        topics={workspace.topics}
        onSaveResearch={async ({ target, note, keptAssetIds, newAssets, topicTitle, startDraft }) => {
          const normalizedTargetUrl = normalizeMaterialUrl(target.url);
          const existingMatch = target.existingMaterialId
            ? workspace.materials.find((m) => m.id === target.existingMaterialId)
            : workspace.materials.find(
                (m) =>
                  !m.deletedAt
                  && ((target.discoverId && m.discoverId === target.discoverId)
                    || Boolean(normalizedTargetUrl && m.normalizedUrl === normalizedTargetUrl)),
              );
          const mergedAssetIds = [...new Set([...(existingMatch?.assetIds || []), ...keptAssetIds, ...newAssets.map((a) => a.id)])].slice(0, 4);
          const section: TopicSection = mergedAssetIds.length || note.personalNote
            ? 'evidence'
            : note.unansweredQuestions
              ? 'question'
              : 'viewpoint';
          const res = await workspace.saveMaterial(
            {
              id: existingMatch?.id,
              discoverId: target.discoverId || existingMatch?.discoverId,
              title: existingMatch?.title || target.title,
              body: existingMatch?.body || target.body,
              url: existingMatch?.url || target.url,
              source: existingMatch?.source || target.source,
              author: existingMatch?.author || target.author,
              category: existingMatch?.category || target.category,
              topicTag: topicTitle || existingMatch?.topicTag || target.topicTag,
              assetIds: mergedAssetIds,
              benefit: existingMatch?.benefit || target.benefit,
              xResearch: note,
              createdAt: existingMatch?.createdAt,
            },
            newAssets,
            { topicTitle, section },
          );
          if (startDraft) {
            const draft = await workspace.createDraftFromMaterials([res.material], {
              topicTitle: topicTitle || res.material.topicTag,
            });
            openDraftInEditor(draft.id);
            showToast('研究笔记已存盘并带出处起草');
          } else {
            showToast('X 研究笔记与出处已存到灵感');
          }
        }}
        onClose={() => setXResearchTarget(null)}
      />
    )}
    {articleSource && (
      <ArticleModal
        key={reading.candidate?.id || articleSource.key}
        source={articleSource}
        previews={sequence?.previews}
        navigation={sequence && articleIndex >= 0 && sequence.items.length > 1
          ? { index: articleIndex, count: sequence.items.length, onStep: stepArticle } : undefined}
        preview={reading.preview}
        onNote={reading.candidate ? postUrl => setNote({ candidate: reading.candidate!, postUrl }) : undefined}
        onClose={() => setReading(null)}
        onSave={async article => {
          const { key: _key, existingMaterialId, ...item } = articleSource;
          const existing = existingMaterialId
            ? workspace.materials.find(m => m.id === existingMaterialId && !m.deletedAt)
            : findDuplicateMaterial(workspace.materials, item.url);
          if (existingMaterialId && !existing) throw new Error('来源已移除，请重新选择。');
          const result = await workspace.saveMaterial({
            ...(existing || item), article, relatedSources: item.relatedSources || existing?.relatedSources,
          });
          if (result.duplicated) throw new Error('链接已收藏，请从灵感库打开并重新提取。');
          return result.material;
        }}
        onWrite={material => {
          const current = workspace.materials.find(item => item.id === (material?.id || articleSource.existingMaterialId)) ?? material;
          setAiContext({ items: [current ? materialToMergeItem(current) : articleSource], topicTitle: articleSource.title });
          setReading(null);
        }}
      />
    )}
    {aiContext && (
      <AiDraftModal {...aiContext} materials={workspace.materials} onClose={() => setAiContext(null)}
        onImport={async ({ items, topicTitle, posts }) => {
          const count = await importShortPosts(topicTitle, posts, items.map(({ key: _key, ...item }) => item));
          await workspace.refresh();
          navigate('queue');
          showToast(`已导入 ${count} 条短帖草稿` + (count < posts.length ? `，已跳过 ${posts.length - count} 条重复稿` : ''));
        }}
      />
    )}
    {topicResearchState && (
      <TopicResearchModal
        initialTopic={topicResearchState.topicTitle}
        onCompare={items => discovery.recordInterest('research', items)}
        initialItems={topicResearchState.items}
        localMaterials={workspace.materials}
        liveCandidates={liveDiscoverCandidates}
        onSaveMaterialArticle={async (sourceItem, article) => {
          const { key: _key, existingMaterialId, ...rest } = sourceItem;
          const normalized = normalizeMaterialUrl(rest.url);
          const existing = workspace.materials.find(
            (m) => !m.deletedAt && (
              (existingMaterialId && m.id === existingMaterialId)
              || (normalized && m.normalizedUrl === normalized)
            ),
          );
          const result = await workspace.saveMaterial({
            ...(existing || rest),
            article,
            relatedSources: rest.relatedSources || existing?.relatedSources,
          });
          return result.material;
        }}
        onArchiveTopic={async ({ topicTitle, report, items }) => {
          const { topic } = await persistMergedMaterials({
            topicTitle,
            personalAddition: formatResearchArchiveSummary(report),
            section: 'viewpoint',
            items,
          });
          navigate('ideas');
          setActiveTopicId(topic.id);
          showToast(`已将「${topic.title}」的对比结论与实测方案归档到选题工作夹`);
        }}
        onStartDraft={async ({ topicTitle, personalAddition, items }) => {
          const { topic, savedMaterials } = await persistMergedMaterials({
            topicTitle,
            personalAddition,
            section: 'viewpoint',
            items,
          });
          const draft = await workspace.createDraftFromMaterials(savedMaterials, {
            topicTitle: topic.title,
          });
          openDraftInEditor(draft.id);
          showToast('已带着实测方案与出处进入起草');
        }}
        onOpenAiDraft={({ topicTitle, personalAddition, items }) => {
          setAiContext({ topicTitle, personalAddition, items });
        }}
        onClose={() => setTopicResearchState(null)}
        onToast={showToast}
      />
    )}
    {mergeItems && (
      <MergeResearchModal
        items={mergeItems}
        onOpenAi={setAiContext}
        onSaveAsTopic={async (params) => {
          const { topic } = await persistMergedMaterials(params);
          navigate('ideas');
          setActiveTopicId(topic.id);
          showToast(`已归入选题「${topic.title}」`);
        }}
        onMergeAndDraft={async (params) => {
          const { topic, savedMaterials } = await persistMergedMaterials(params);
          const draft = await workspace.createDraftFromMaterials(savedMaterials, {
            topicTitle: topic.title,
          });
          openDraftInEditor(draft.id);
          showToast('多源素材已合并并带出处起草');
        }}
        onClose={() => setMergeItems(null)}
      />
    )}
    {longformTopic && (
      <TopicLongformModal
        topic={longformTopic}
        publications={workspace.publications}
        drafts={workspace.drafts}
        materials={workspace.materials}
        topicMaterials={workspace.topicMaterials}
        onCreateLongform={async (generated) => {
          const created = await workspace.saveDraft({
            ...newDraft(),
            title: generated.title,
            body: generated.body,
            topic: generated.topic,
            kind: 'long',
            assetIds: generated.assetIds,
            ...(generated.materialIds.length ? { materialIds: generated.materialIds } : {}),
          });
          openDraftInEditor(created.id);
          showToast('已按选题汇成实测长文初稿');
        }}
        onClose={() => setLongformTopic(null)}
      />
    )}
    {manualCopy && <ManualCopyModal text={manualCopy} onClose={() => setManualCopy('')} />}
    {pendingEntry && !workspace.conflicts.length && <EntryConflict key={pendingEntry.change_id} entry={pendingEntry} drafts={workspace.drafts} choose={workspace.chooseEntry} />}
    {workspace.conflicts[0] && <ConflictModal conflict={workspace.conflicts[0]} onResolve={async (conflict, choice) => { await workspace.resolveConflict(conflict, choice); showToast(choice === 'both' ? '两个版本都已保留' : '冲突已处理'); }} />}
    {imports.pending > 0 && <div className="post-import-status" role="status">
      <span>已存链接 · 正在提取 {imports.pending} 条</span>
      <button type="button" className="text-button" aria-label="跳过剩余提取，保留链接" onClick={imports.cancel}>停止提取</button>
    </div>}
    {toast && !imports.pending && <div className="toast" role="status">{toast}</div>}
  </>;
}
