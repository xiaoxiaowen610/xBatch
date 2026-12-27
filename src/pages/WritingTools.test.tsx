import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import App from '../App';
import { MergeResearchModal, type MergeableSourceItem } from '../components/MergeResearchModal';
import { clearWorkspace, loadWorkspace, saveDraftLocal } from '../lib/db';
import { buildAngle, buildTemplate, checkDraft, templates } from '../lib/writing';
import { makeAsset, makeDraft } from '../test/fixtures';
import type { Draft, Material } from '../types';
import { EditorPage } from './EditorPage';

function editor(draft: Draft, readyBlock = '') {
  const handlers = {
    onSave: vi.fn(async (value: Draft) => value),
    onDerive: vi.fn(async () => undefined),
    onCopy: vi.fn(),
    onBack: vi.fn(),
    onNew: vi.fn(),
    onConfirm: vi.fn(),
    onToast: vi.fn(),
  };
  const page = (value: Draft) => <EditorPage draft={value} readyBlock={readyBlock} assets={[]} saveState="local" online={false} {...handlers} />;
  return { ...render(page(draft)), ...handlers, page };
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

function pickMore(pattern: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: '更多写作工具' }));
  fireEvent.click(screen.getByRole('menuitem', { name: pattern }));
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('P2 备稿', () => {
  it('工作台复制完整 Markdown，另存短帖后本地保留原稿、选题和实测配图', async () => {
    await clearWorkspace();
    const draft = makeDraft({ kind: 'long', title: 'AI 工具', topic: '省时', body: '**实测**\n第二段' });
    const asset = makeAsset(draft.id);
    draft.assetIds = [asset.id];
    await saveDraftLocal(draft, [asset]);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    localStorage.setItem('xbatch.lastDraft', draft.id);
    window.history.replaceState(null, '', '/#editor');
    render(<App />);
    const field = await screen.findByLabelText('稿件正文') as HTMLTextAreaElement;
    pickMore(/^复制 Markdown/);
    expect(writeText).toHaveBeenCalledWith('# AI 工具\n\n**实测**\n第二段');
    field.setSelectionRange(7, 10);
    pickMore(/^拆成短帖/);
    fill('实际测得的结果和对照数据', '减少一步复制');
    click('另存为短帖');
    await waitFor(() => expect(screen.getByLabelText('稿件正文')).toHaveValue('第二段\n\n减少一步复制'));
    const workspace = await loadWorkspace();
    expect(workspace.drafts).toHaveLength(2);
    expect(workspace.drafts.find((item) => item.id === draft.id)).toEqual(draft);
    expect(workspace.drafts.find((item) => item.id !== draft.id)).toMatchObject({
      body: '第二段\n\n减少一步复制', kind: 'short', topic: '省时', assetIds: [asset.id],
    });
  });

  it('九类模板允许跳过空字段，长文大纲保留待补项', () => {
    expect(Object.keys(templates)).toHaveLength(9);
    for (const name of Object.keys(templates) as (keyof typeof templates)[]) {
      expect(buildTemplate('short', name, '地铁上发帖', {}, false)).toBe('地铁上发帖');
      const outline = buildTemplate('long', name, '实测', {}, true);
      expect(outline).toContain('## ' + templates[name][0]);
      expect(outline).toContain('[待补]');
    }
  });

  it('仅填一句话就能起稿，追加模板不覆盖上一段', () => {
    const { onSave } = editor(makeDraft({ body: '' }));
    pickMore(/^模板起稿/);
    fill('一句话说清主题', '怎么在手机上取稿');
    click('插入模板');
    const first = onSave.mock.calls[0][0].body;
    expect(first).toContain('怎么在手机上取稿');
    expect(first).toContain('操作步骤');
    pickMore(/^模板起稿/);
    click('踩坑');
    fill('原因', '没有预取配图');
    fireEvent.click(screen.getByLabelText(/空白项/));
    click('追加到正文');
    expect(screen.getByLabelText('稿件正文')).toHaveValue(first + '\n\n原因\n没有预取配图');
  });

  it('素材稿的模板内容位于参考出处之前，检查时可识别未补内容', () => {
    const original = '个人实测\n\n参考出处\n- https://example.com';
    const { onSave } = editor(makeDraft({ body: original }));
    pickMore(/^模板起稿/);
    click('追加到正文');
    const next = onSave.mock.calls[0][0];
    expect(next.body.endsWith('参考出处\n- https://example.com')).toBe(true);
    expect(checkDraft(next, [], []).map((item) => item.label)).toContain('待补内容');
  });

  it('选段分出独立短帖，保留出处，原文不变', async () => {
    const draft = makeDraft({ kind: 'long', topic: '地铁取稿', body: '简介\n实际体验\n\n参考出处\n- https://example.com' });
    const { onDerive, onSave } = editor(draft);
    const field = screen.getByLabelText('稿件正文') as HTMLTextAreaElement;
    field.setSelectionRange(3, 7);
    pickMore(/^拆成短帖/);
    click('反例');
    fill('一次失败的尝试和原因', '首次断网时没加载脚本');
    click('另存为短帖');
    await waitFor(() => expect(onDerive).toHaveBeenCalledWith(draft,
      '实际体验\n\n首次断网时没加载脚本\n\n参考出处\n- https://example.com', '测试稿件 · 反例'));
    expect(onSave).not.toHaveBeenCalled();
    expect(field).toHaveValue(draft.body);
  });

  it('拆稿没有数据时不捏造实测结果', () => {
    const draft = makeDraft({ body: '## 对比两款模型\n长文其他段落' });
    expect(buildAngle(draft, '', '结果', '')).toBe('对比两款模型\n\n[待补] 实际测得的结果和对照数据');
    expect(buildAngle(draft, '', '适用边界', '')).toContain('什么情况下不建议照搬');
    expect(buildAngle(draft, '', '步骤', '用同样的输入提问')).toBe('对比两款模型\n\n用同样的输入提问');
  });

  it('复制 Markdown 使用独立格式参数，未核实福利不能进就绪库存', () => {
    const draft = makeDraft({ body: '**免费计划**' });
    const { onCopy } = editor(draft, '请核实官方条款');
    pickMore(/^复制 Markdown/);
    expect(onCopy).toHaveBeenCalledWith(draft, true);
    expect(screen.getByText('请核实官方条款')).toBeVisible();
    expect(screen.getByRole('button', { name: '标为就绪' })).toBeDisabled();
  });

  it('工具栏收敛为一排：外露发布前检查，低频工具收进带说明的更多菜单且按短帖与长文动态展示', () => {
    const shortDraft = makeDraft({ kind: 'short', body: '短帖正文' });
    editor(shortDraft);
    expect(screen.getByRole('button', { name: '发布前检查' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '更多写作工具' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem')).toBeNull();

    // 短帖模式隐藏长文专属的「拆成短帖」和「导出 .md」
    click('更多写作工具');
    const shortMenu = screen.getByRole('menu', { name: '更多写作工具' });
    expect(within(shortMenu).getByRole('menuitem', { name: /模板起稿.*插入 9 类常用结构骨架/ })).toBeInTheDocument();
    expect(within(shortMenu).getByRole('menuitem', { name: /个人规则.*全局禁用词、错题本与 SKILL/ })).toBeInTheDocument();
    expect(within(shortMenu).queryByRole('menuitem', { name: /^拆成短帖/ })).toBeNull();
    expect(within(shortMenu).queryByRole('menuitem', { name: /^导出 \.md/ })).toBeNull();

    // 切到长文后露出「拆成短帖」与「导出 .md」
    click('长文');
    click('更多写作工具');
    const longMenu = screen.getByRole('menu', { name: '更多写作工具' });
    expect(within(longMenu).getByRole('menuitem', { name: /^拆成短帖/ })).toBeInTheDocument();
    expect(within(longMenu).getByRole('menuitem', { name: /^导出 \.md/ })).toBeInTheDocument();
  });

  it('手机预览只显示一次长文标题，短帖不展示内部标题', () => {
    const draft = makeDraft({ kind: 'long' });
    const { page, rerender, container } = editor(draft);
    click('预览');
    const preview = () => container.querySelector('.editor-preview')!.textContent;
    expect(preview()?.match(/测试稿件/g)).toHaveLength(1);
    rerender(page({ ...draft, kind: 'short' }));
    expect(preview()).not.toContain('测试稿件');
  });
});

describe('P2 离线规则检查与合并研究', () => {
  it('未接受或撤销全部建议会保留原文，确认修改才写回', () => {
    const draft = makeDraft({ body: '接上次，我们试了三个模型。', topic: '三款模型实测' });
    const { onSave } = editor(draft);
    click('发布前检查');
    click('接受');
    click('撤销');
    click('忽略');
    click('返回编辑');
    expect(onSave).not.toHaveBeenCalled();
    click('发布前检查');
    fill('建议改为', '本次用 $& 标记测试。');
    click('接受');
    click('应用修改');
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ body: '本次用 $& 标记测试。' }), []);
  });

  it('检查窗口打开时正文变化，禁止写回旧建议', () => {
    const draft = makeDraft({ body: '接上次，新体验不错。' });
    const { page, rerender, onSave } = editor(draft);
    click('发布前检查');
    click('接受');
    rerender(page({ ...draft, body: '新版正文', version: 2 }));
    expect(screen.getByText('正文已更新，请关闭后重新检查。')).toBeVisible();
    expect(screen.queryByRole('button', { name: '应用修改' })).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('规则检查指出缺图、缺出处、数字、复述、相似稿和缺步骤', () => {
    const body = '手把手教程，如图，生成视频的速度提高了25%，没有提起样本数量。';
    const draft = makeDraft({ body });
    const material: Material = {
      id: 'ref', title: '教程', url: 'https://example.com', normalizedUrl: 'https://example.com', body,
      category: 'link', author: '作者', source: '官网', topicTag: '', assetIds: [], createdAt: '', updatedAt: '',
    };
    const labels = checkDraft(draft, [material], [draft, makeDraft({ body })]).map((item) => item.label);
    expect(labels).toEqual(expect.arrayContaining(['缺少配图', '缺少出处', '复述较多', '核实数字', '相似稿件', '步骤']));
    expect(checkDraft(draft, [], [draft]).some((item) => item.label === '相似稿件')).toBe(false);
  });

  it('汇总未答问题与待核实数据，合并保留个人判断及证据来源', async () => {
    const source: MergeableSourceItem = {
      key: 'first', author: '作者', body: '提速 35%', category: 'tutorial', source: 'X', title: '批量改代码',
      url: 'https://x.com/test/status/42', topicTag: '编程', assetIds: [],
      xResearch: { query: '代码', postUrls: [], unansweredQuestions: '哪些可以并行？', personalNote: '', updatedAt: '' },
    };
    const onMergeAndDraft = vi.fn(async () => undefined);
    const items = [source, { ...source, key: 'second', url: '', xResearch: undefined }];
    render(<MergeResearchModal items={items} onClose={vi.fn()} onMergeAndDraft={onMergeAndDraft} onSaveAsTopic={vi.fn()} />);
    const table = within(screen.getByRole('table'));
    expect(table.getByText('哪些可以并行？')).toBeVisible();
    expect(table.getByText(/缺原文链接/)).toHaveTextContent('35%');
    expect(screen.getByText(/避免把互相转述/)).toBeVisible();
    fill('共同点', '并行跑独立任务');
    fill('分歧与待核实之处', '核验速度');
    fill('我的补充', '待实测');
    click('合并起草');
    await waitFor(() => expect(onMergeAndDraft).toHaveBeenCalledWith(expect.objectContaining({
      items, personalAddition: '共同点\n并行跑独立任务\n\n分歧与待核实之处\n核验速度\n\n待实测',
    })));
  });
});
