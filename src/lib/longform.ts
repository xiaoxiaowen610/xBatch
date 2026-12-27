import { draftTitle, plainText } from './drafts';
import { extractUrlsFromText, isBenefitExpired } from './materials';
import type { Asset, Draft, Material, Publication, Topic, TopicMaterial } from '../types';

export interface TopicLongformItem {
  key: string;
  sourceKind: 'publication' | 'draft' | 'material';
  title: string;
  body: string;
  date: string;
  url: string;
  authorOrChannel: string;
  questions: string;
  assetIds: string[];
  materialIds: string[];
  sourceLinks?: string[];
}

export function collectTopicLongformItems(params: {
  topic: Topic;
  publications: Publication[];
  drafts: Draft[];
  materials: Material[];
  topicMaterials: TopicMaterial[];
  startDate?: string;
  endDate?: string;
}): TopicLongformItem[] {
  const { topic, publications, drafts, materials, topicMaterials, startDate = '', endDate = '' } = params;
  const target = topic.title.trim().toLowerCase();
  const inDateWindow = (iso: string) => {
    const day = iso.slice(0, 10);
    if (startDate && day < startDate) return false;
    if (endDate && day > endDate) return false;
    return true;
  };

  const publishedDraftIds = new Set(publications.map((pub) => pub.draftId));
  const items: TopicLongformItem[] = [];
  const inheritedSources = (body: string, ids: string[] = []) => {
    const urls = new Set(extractUrlsFromText(body).urls);
    const linked = materials.filter((mat) => ids.includes(mat.id) || urls.has(mat.url)
      || (mat.benefit?.officialUrl && urls.has(mat.benefit.officialUrl)));
    return {
      materialIds: [...new Set([...ids, ...linked.map((mat) => mat.id)])],
      sourceLinks: linked.flatMap((mat) => [mat.url, mat.benefit?.officialUrl || '']).filter(Boolean),
    };
  };

  for (const pub of publications) {
    if (pub.topic.trim().toLowerCase() !== target) continue;
    if (!inDateWindow(pub.publishedAt)) continue;
    items.push({
      key: `pub:${pub.id}`,
      sourceKind: 'publication',
      title: draftTitle(pub),
      body: pub.body,
      date: pub.publishedAt,
      url: pub.postUrl,
      authorOrChannel: '本人已发短帖',
      questions: '',
      assetIds: pub.assetIds,
      ...inheritedSources(pub.body, drafts.find((draft) => draft.id === pub.draftId)?.materialIds),
    });
  }

  for (const draft of drafts) {
    if (publishedDraftIds.has(draft.id)) continue;
    if (draft.topic.trim().toLowerCase() !== target || !draft.body.trim()) continue;
    if (!inDateWindow(draft.updatedAt)) continue;
    items.push({
      key: `draft:${draft.id}`,
      sourceKind: 'draft',
      title: draftTitle(draft),
      body: draft.body,
      date: draft.updatedAt,
      url: '',
      authorOrChannel: draft.kind === 'long' ? '同题长文草稿' : '同题短帖草稿',
      questions: '',
      assetIds: draft.assetIds,
      ...inheritedSources(draft.body, draft.materialIds),
    });
  }

  const linkedIds = new Set(
    topicMaterials
      .filter((rel) => rel.topicId === topic.id && !rel.deletedAt)
      .map((rel) => rel.materialId),
  );

  for (const mat of materials) {
    if (mat.deletedAt || isBenefitExpired(mat)) continue;
    if (!linkedIds.has(mat.id) && mat.topicTag.trim().toLowerCase() !== target) continue;
    if (!inDateWindow(mat.updatedAt)) continue;
    items.push({
      key: `mat:${mat.id}`,
      sourceKind: 'material',
      title: mat.title,
      body: [mat.body, mat.xResearch?.personalNote && `实测补充：${mat.xResearch.personalNote}`]
        .filter(Boolean)
        .join('\n'),
      date: mat.updatedAt,
      url: mat.url,
      authorOrChannel: mat.author || mat.source || '灵感素材',
      questions: mat.xResearch?.unansweredQuestions || '',
      assetIds: mat.assetIds,
      materialIds: [mat.id],
    });
  }

  return items.sort((a, b) => a.date.localeCompare(b.date));
}

function stripReferenceTail(body: string) {
  return body.split('\n\n参考出处\n')[0].trim();
}

export function synthesizeEmpiricalLongform(params: {
  topicTitle: string;
  conclusionLead?: string;
  extraQuestions?: string;
  items: TopicLongformItem[];
  deduplicate?: boolean;
}) {
  const { topicTitle, conclusionLead = '', extraQuestions = '', items, deduplicate = true } = params;
  if (!items.length) {
    throw new Error('请至少选择一条同题短帖或实测素材。');
  }

  const seenParagraphs = new Set<string>();
  const tocLines: string[] = [];
  const sectionBlocks: string[] = [];
  const questionLines: string[] = [];
  const referenceLines: string[] = [];
  const seenRefs = new Set<string>();
  const assetIds: string[] = [];
  const materialIds: string[] = [];

  items.forEach((item, index) => {
    for (const assetId of item.assetIds) {
      if (!assetIds.includes(assetId) && assetIds.length < 4) assetIds.push(assetId);
    }
    for (const id of item.materialIds) {
      if (!materialIds.includes(id)) materialIds.push(id);
    }
    if (item.questions.trim()) {
      questionLines.push(`- ${item.questions.trim()}（来自：${item.title}）`);
    }
    if (item.url.trim()) {
      const refKey = item.url.trim().toLowerCase();
      if (!seenRefs.has(refKey)) {
        seenRefs.add(refKey);
        const label = item.sourceKind === 'publication'
          ? `- 本人已发原帖（${item.title}）：${item.url.trim()}`
          : `- ${item.authorOrChannel}（${item.title}）：${item.url.trim()}`;
        referenceLines.push(label);
      }
    }

    const inherited = item.body.split('\n\n参考出处\n').slice(1).join('\n').split('\n');
    for (const line of [...inherited, ...(item.sourceLinks || []).map((url) => `- ${url}`)]) {
      const key = (extractUrlsFromText(line).urls[0] || line.trim()).toLowerCase();
      if (!key || seenRefs.has(key)) continue;
      seenRefs.add(key);
      referenceLines.push(line.trim());
    }

    const rawBody = stripReferenceTail(item.body);
    const paragraphs = rawBody
      .split(/\n{2,}/)
      .map((para) => para.trim())
      .filter((para) => {
        if (!para) return false;
        if (!deduplicate) return true;
        const normalized = plainText(para).replace(/\s+/g, '').toLowerCase();
        if (normalized.length >= 12 && seenParagraphs.has(normalized)) return false;
        if (normalized.length >= 12) seenParagraphs.add(normalized);
        return true;
      });

    const heading = `${index + 1}. ${item.title}`;
    const firstLine = plainText(paragraphs[0] || item.title).split('\n')[0].slice(0, 60);
    tocLines.push(`${index + 1}. ${item.title}：${firstLine || '[待补] 核心结论'}`);

    const content = paragraphs.length
      ? paragraphs.join('\n\n')
      : '[待补] 补充这一节的操作步骤、运行指令与实测截图说明';
    sectionBlocks.push(`### ${heading}\n\n${content}`);
  });

  if (extraQuestions.trim()) {
    for (const line of extraQuestions.split('\n').map((item) => item.trim()).filter(Boolean)) {
      questionLines.push(`- ${line}`);
    }
  }

  const lead = conclusionLead.trim() || '[待补] 先写结论：这次实测解决了什么问题，耗时、效果或成本发生了什么可验证的变化。';

  const parts = [
    `## 实测结论先行\n\n${lead}`,
    `## 目录与分节结论\n\n${tocLines.join('\n')}`,
    `## 实测步骤、指令与记录\n\n${sectionBlocks.join('\n\n')}`,
    `## 读者追问与适用局限\n\n${
      questionLines.length
        ? `${questionLines.join('\n')}\n- 适用局限：[待补] 说明哪些环境、数据规模或预算下不适用`
        : '- 读者常问：[待补] 记录评论区高频疑问与复现条件\n- 适用局限：[待补] 说明本次测试失败或不适用的边界'
    }`,
    `## 可复用总结清单\n\n- [ ] 已核对测试环境、输入样本与复现指令\n- [ ] 已补齐关键前后对比截图\n- [ ] 已标注全部外部观点与本人原帖出处`,
  ];

  if (referenceLines.length > 0) {
    parts.push(`参考出处\n${referenceLines.join('\n')}`);
  }

  return {
    title: `${topicTitle} · 实测长文整理`,
    body: parts.join('\n\n'),
    topic: topicTitle,
    assetIds,
    materialIds,
  };
}

export function buildBlogMarkdownExport(draft: Draft, assets: Asset[]) {
  const title = draftTitle(draft).replace(/"/g, '\\"');
  const date = draft.updatedAt.slice(0, 10);
  const topic = draft.topic.trim();
  const bodyWithoutRefs = stripReferenceTail(draft.body);
  const summary = plainText(bodyWithoutRefs)
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean)
    ?.slice(0, 120)
    .replace(/"/g, '\\"') || '';
  const draftAssets = assets.filter((asset) => draft.assetIds.includes(asset.id));

  const frontmatter = [
    '---',
    `title: "${title}"`,
    `date: "${date}"`,
    ...(topic ? [`topic: "${topic.replace(/"/g, '\\"')}"`, `tags: ["${topic.replace(/"/g, '\\"')}"]`] : []),
    `kind: "${draft.kind}"`,
    ...(summary ? [`summary: "${summary}"`] : []),
    ...(draftAssets.length ? [`images: [${draftAssets.map((a) => `"${a.name.replace(/"/g, '\\"')}"`).join(', ')}]`] : []),
    '---',
  ].join('\n');

  const safeSlug = (draft.title.trim() || draft.topic.trim() || 'x-batch-post')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'x-batch-post';

  return {
    filename: `${date}-${safeSlug}.md`,
    content: `${frontmatter}\n\n${draft.title.trim() ? `# ${draft.title.trim()}\n\n` : ''}${draft.body.trim()}\n`,
  };
}
