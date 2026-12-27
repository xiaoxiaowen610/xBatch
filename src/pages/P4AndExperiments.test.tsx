import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import {
  changeEntries,
  clearWorkspace,
  loadIdeasWorkspace,
  loadWorkspace,
  saveDraftLocal,
  saveMaterialLocal,
  savePublicationLocal,
  saveTopicLocal,
  saveTopicMaterialLocal,
} from '../lib/db';
import { medianOf, summarizeExperimentGroups } from '../lib/experiments';
import { buildBlogMarkdownExport, collectTopicLongformItems, synthesizeEmpiricalLongform } from '../lib/longform';
import { postKey, localEntry } from '../lib/routine';
import { makeAsset, makeDraft, makePublication } from '../test/fixtures';
import type { Topic } from '../types';

beforeEach(async () => {
  await clearWorkspace();
  window.history.replaceState(null, '', '/#today');
});

describe('P4 从已发短帖整理实测长文、富文本代码块与版本对比恢复', () => {
  it('T04-01 / T04-03 按选题筛选日期、调整顺序、去重段落，将已发短帖与评论问题汇成实测长文', async () => {
    const topic: Topic = {
      id: crypto.randomUUID(),
      title: '用 AI 降低发帖门槛',
      summary: '一周实测从 22 分钟压到 7 分钟',
      createdAt: '2026-12-20T01:00:00.000Z',
      updatedAt: '2026-12-26T01:00:00.000Z',
    };
    const d1 = makeDraft({ title: '50 粉阶段为什么总缺稿', topic: topic.title, body: '共用结论段落用于去重检验\n\n第一天记录三个碎片时段' });
    const asset1 = makeAsset(d1.id);
    d1.assetIds = [asset1.id];
    const pub1 = makePublication(d1, {
      publishedAt: '2026-12-25T01:00:00.000Z',
      postUrl: 'https://x.com/creator/status/111000111',
    });

    const d2 = makeDraft({ title: '手机发帖最容易卡在哪里', topic: topic.title, body: '共用结论段落用于去重检验\n\n地铁弱网先预取配图再出发' });
    const pub2 = makePublication(d2, {
      publishedAt: '2026-12-26T01:00:00.000Z',
      postUrl: 'https://x.com/creator/status/222000222',
    });

    const oldDraft = makeDraft({ title: '两周前旧短帖', topic: topic.title, body: '不在本周日期窗口内' });
    const oldPub = makePublication(oldDraft, {
      publishedAt: '2026-12-10T01:00:00.000Z',
      postUrl: 'https://x.com/creator/status/333000333',
    });

    const matId = crypto.randomUUID();
    await saveTopicLocal(topic);
    await saveDraftLocal(d1, [asset1]);
    await saveDraftLocal(d2, []);
    await saveDraftLocal(oldDraft, []);
    await savePublicationLocal(pub1);
    await savePublicationLocal(pub2);
    await savePublicationLocal(oldPub);
    await saveMaterialLocal({
      id: matId,
      title: 'Sgarbini 备稿框架对照',
      body: '一题多角度拆解的外部参考',
      url: 'https://x.com/_sgarbini/status/2135661813052395989',
      normalizedUrl: 'https://x.com/_sgarbini/status/2135661813052395989',
      source: 'X',
      author: 'Daniele Sgarbini',
      category: 'tutorial',
      topicTag: topic.title,
      assetIds: [],
      xResearch: {
        query: 'X 备稿',
        postUrls: ['https://x.com/_sgarbini/status/2135661813052395989'],
        unansweredQuestions: '离线修改两次会不会冲突？',
        personalNote: '本机队列按基线顺序重放可解决',
        updatedAt: '2026-12-26T02:00:00.000Z',
      },
      createdAt: '2026-12-26T02:00:00.000Z',
      updatedAt: '2026-12-26T02:00:00.000Z',
    });
    await saveTopicMaterialLocal({
      id: `${topic.id}:${matId}`,
      topicId: topic.id,
      materialId: matId,
      section: 'question',
      note: '',
      position: 0,
      createdAt: '2026-12-26T02:00:00.000Z',
      updatedAt: '2026-12-26T02:00:00.000Z',
    });

    // Unit check on date window & deduplication
    const ws = await loadWorkspace();
    const ideas = await loadIdeasWorkspace();
    const filtered = collectTopicLongformItems({
      topic,
      publications: ws.publications,
      drafts: ws.drafts,
      materials: ideas.materials,
      topicMaterials: ideas.topicMaterials,
      startDate: '2026-12-24',
      endDate: '2026-12-27',
    });
    expect(filtered).toHaveLength(3);
    const built = synthesizeEmpiricalLongform({
      topicTitle: topic.title,
      conclusionLead: '7 天连续实测：单条备稿时间下降 68%',
      items: filtered,
      deduplicate: true,
    });
    const stepsSection = built.body.split('## 实测步骤、指令与记录')[1];
    expect(stepsSection.match(/共用结论段落用于去重检验/g)).toHaveLength(1);
    expect(built.body).toContain('## 实测结论先行');
    expect(built.body).toContain('## 目录与分节结论');
    expect(built.body).toContain('离线修改两次会不会冲突？');
    expect(built.body).toContain('https://x.com/creator/status/111000111');
    expect(built.body).toContain('https://x.com/_sgarbini/status/2135661813052395989');

    // UI flow from IdeasPage -> 选题 -> 汇成长文 -> 调整顺序 -> 生成实测长文草稿
    window.history.replaceState(null, '', '/#ideas');
    render(<App />);
    fireEvent.click(await screen.findByRole('tab', { name: /选题/ }));
    fireEvent.click(await screen.findByRole('button', { name: '汇成长文' }));

    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('长文筛选起始日期'), { target: { value: '2026-12-24' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '上移 手机发帖最容易卡在哪里' }));
    fireEvent.change(within(dialog).getByLabelText('补充评论区读者问题'), { target: { value: '没有 X API 能不能长期坚持？' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '生成实测长文草稿' }));

    const editorField = await screen.findByLabelText<HTMLTextAreaElement>('稿件正文');
    expect(editorField.value).toContain('### 1. 手机发帖最容易卡在哪里');
    expect(editorField.value).toContain('### 2. 50 粉阶段为什么总缺稿');
    expect(editorField.value).toContain('没有 X API 能不能长期坚持？');
    expect((await loadWorkspace()).drafts[0]?.kind).toBe('long');
  });

  it('T04-02 / T04-04 / T08-01 支持代码块与专注模式、纯文本格式丢失提示、版本并排恢复（不改已发快照）及博客 Markdown 导出', async () => {
    const draft = makeDraft({
      title: '离线同步架构复盘',
      topic: 'X Batch 开发日志',
      kind: 'long',
      body: '初版正文：介绍了离线队列和乐观锁。\n\n```bash\nnpm test\n```\n\n详见 [技术方案](https://example.com/spec)',
    });
    const pub = makePublication(draft, { body: '已发布的不可变快照正文' });
    await saveDraftLocal(draft, []);
    await savePublicationLocal(pub);

    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-md');
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    // Check blog markdown export format directly
    const mdExport = buildBlogMarkdownExport(draft, []);
    expect(mdExport.filename).toContain('离线同步架构复盘.md');
    expect(mdExport.content).toContain('title: "离线同步架构复盘"');
    expect(mdExport.content).toContain('tags: ["X Batch 开发日志"]');
    expect(mdExport.content).toContain('```bash\nnpm test\n```');

    localStorage.setItem('xbatch.lastDraft', draft.id);
    window.history.replaceState(null, '', '/#editor');
    const { container } = render(<App />);

    const editorField = await screen.findByLabelText<HTMLTextAreaElement>('稿件正文');
    // Preview renders fenced code block safely
    expect(container.querySelector('.preview-code')).toHaveTextContent('npm test');

    // Focus mode hides preview pane
    fireEvent.click(screen.getByRole('button', { name: '专注模式' }));
    expect(container.querySelector('.editor-preview')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '退出专注模式' }));
    expect(container.querySelector('.editor-preview')).not.toBeNull();

    // Plain-text copy warns about stripped code fences / links
    fireEvent.click(screen.getByRole('button', { name: '复制' }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(screen.getByRole('status')).toHaveTextContent('正文已复制（纯文本已去除代码块与链接标记');

    // Export blog .md via 更多写作工具 menu (long post)
    fireEvent.click(screen.getByRole('button', { name: '更多写作工具' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^导出 \.md/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('已导出带头信息的博客 Markdown');

    // Save named version snapshot, modify draft, compare side-by-side & restore
    fireEvent.click(screen.getByRole('button', { name: '更多写作工具' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^版本对比/ }));
    const verDialog = await screen.findByRole('dialog');
    fireEvent.change(within(verDialog).getByLabelText('版本名称'), { target: { value: '里程碑初稿' } });
    fireEvent.click(within(verDialog).getByRole('button', { name: '保存当前版本' }));
    expect(await within(verDialog).findByRole('tab', { name: /里程碑初稿/ })).toBeInTheDocument();
    fireEvent.click(within(verDialog).getByRole('button', { name: '返回编辑' }));

    fireEvent.change(editorField, { target: { value: '误删后的简短正文' } });
    await waitFor(async () => expect((await loadWorkspace()).drafts[0]?.body).toBe('误删后的简短正文'));

    fireEvent.click(screen.getByRole('button', { name: '更多写作工具' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^版本对比/ }));
    const restoreDialog = await screen.findByRole('dialog');
    expect(await within(restoreDialog).findByRole('tab', { name: /里程碑初稿/ })).toBeInTheDocument();
    fireEvent.click(within(restoreDialog).getByRole('button', { name: '恢复此历史版本' }));

    await waitFor(() => expect(screen.getByLabelText('稿件正文')).toHaveValue(draft.body));
    const afterRestore = await loadWorkspace();
    expect(afterRestore.drafts[0]?.body).toBe(draft.body);
    // Publication snapshot remains untouched
    expect(afterRestore.publications[0]?.body).toBe('已发布的不可变快照正文');

    createUrlSpy.mockRestore();
    revokeUrlSpy.mockRestore();
  });
});

describe('P9 分组表现中位数对比与下周续篇实验立项', () => {
  it('T09-01 / T09-02 / T09-03 缺失值不计零、选取 24h 窗口代表快照计算中位数，并可从记录页立项下周续篇实验', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-27T09:00:00.000Z'));
    expect(medianOf([undefined, 10, 30, 100])).toBe(30);
    expect(medianOf([undefined, undefined])).toBeUndefined();

    const d1 = makeDraft({ id: crypto.randomUUID(), title: '带图实测 A', topic: 'Claude Code 实测', kind: 'short' });
    const a1 = makeAsset(d1.id);
    d1.assetIds = [a1.id];
    const p1 = makePublication(d1, { publishedAt: '2026-12-25T08:00:00.000Z' });

    const d2 = makeDraft({ id: crypto.randomUUID(), title: '带图实测 B', topic: 'Claude Code 实测', kind: 'short' });
    d2.assetIds = [a1.id];
    const p2 = makePublication(d2, { publishedAt: '2026-12-25T12:00:00.000Z' });

    const d3 = makeDraft({ id: crypto.randomUUID(), title: '纯文字福利', topic: 'Token 福利', kind: 'short' });
    const p3 = makePublication(d3, { publishedAt: '2026-12-26T08:00:00.000Z' });

    await saveDraftLocal(d1, [a1]);
    await saveDraftLocal(d2, []);
    await saveDraftLocal(d3, []);
    await savePublicationLocal(p1);
    await savePublicationLocal(p2);
    await savePublicationLocal(p3);

    const entries = await changeEntries(() => ({
      [postKey(d1.id)]: localEntry(postKey(d1.id), {
        samples: [
          { measured: '2026-12-25T09:00:00.000Z', views: 50, likes: 2, bookmarks: 1 },
          // 24h sample should be picked over 1h sample!
          { measured: '2026-12-26T08:05:00.000Z', views: 220, likes: 12, bookmarks: 9, replies: 3, writing: 8 },
        ],
      }),
      [postKey(d2.id)]: localEntry(postKey(d2.id), {
        samples: [
          { measured: '2026-12-26T12:10:00.000Z', views: 180, likes: 10, bookmarks: 7, replies: 1, writing: 10 },
        ],
      }),
      // p3 has NO bookmarks recorded (undefined, NOT 0!)
      [postKey(d3.id)]: localEntry(postKey(d3.id), {
        samples: [
          { measured: '2026-12-27T08:00:00.000Z', views: 420, likes: 6 },
        ],
      }),
    }));

    const groups = summarizeExperimentGroups([p1, p2, p3], entries);
    const topicClaude = groups.find((g) => g.id === 'topic:Claude Code 实测')!;
    expect(topicClaude.medianViews).toBe(200); // median of 220 and 180
    expect(topicClaude.medianBookmarks).toBe(8); // median of 9 and 7
    expect(topicClaude.hint).toContain('收藏偏高');

    const textOnly = groups.find((g) => g.id === 'asset:no')!;
    expect(textOnly.medianBookmarks).toBeUndefined(); // missing stays undefined, never 0

    // UI flow in RecordsPage -> 发起下周续篇实验 -> 立项并起草续篇
    window.history.replaceState(null, '', '/#records');
    render(<App />);
    expect(await screen.findByText('按形式、实测配图与选题决定下周写什么')).toBeInTheDocument();
    expect(screen.getByText(/只取发出后 24～26 小时/)).toBeInTheDocument();
    expect(screen.getAllByText('最晚补录 +10 分钟').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '发起下周续篇实验' }));

    const expModal = await screen.findByRole('dialog');
    fireEvent.change(within(expModal).getByLabelText('续篇选题名称'), { target: { value: 'Claude Code 实测 · 第二周' } });
    fireEvent.change(within(expModal).getByLabelText('新切入角度'), { target: { value: '开头直接放耗时对比图与失败反例' } });
    fireEvent.change(within(expModal).getByLabelText('待验证假设'), { target: { value: '首屏给反例能否提高收藏与有效追问' } });
    fireEvent.click(within(expModal).getByRole('button', { name: /立项并起草续篇/ }));

    const editorField = await screen.findByLabelText<HTMLTextAreaElement>('稿件正文');
    expect(editorField.value).toContain('开头直接放耗时对比图与失败反例');
    expect(editorField.value).toContain('首屏给反例能否提高收藏与有效追问');
    const ideas = await loadIdeasWorkspace();
    expect(ideas.topics.some((t) => t.title === 'Claude Code 实测 · 第二周')).toBe(true);
    expect(ideas.topicMaterials.some((rel) => rel.section === 'hypothesis')).toBe(true);
  });
});
