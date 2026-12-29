import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import App from '../App';
import { clearWorkspace, loadIdeasWorkspace, loadWorkspace } from '../lib/db';

beforeEach(async () => {
  await clearWorkspace();
  window.history.replaceState(null, '', '/#discover');
});

describe('P1 发现页、灵感库与选题合并验收闭环', () => {
  it('收藏工具更新后补充 3 条 X 帖子与 1 张实测截图，多选合并成带出处的草稿', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: '发现' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看示例' }));
    expect(screen.getByText('今日精选 · 12 条')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'AI 热点榜' })).toBeInTheDocument();

    const firstCard = screen.getByText('Claude Code 的 /batch 适合哪些任务？').closest('article')!;
    fireEvent.click(within(firstCard).getByRole('button', { name: '收藏' }));
    await waitFor(async () => expect((await loadIdeasWorkspace()).materials).toHaveLength(1));

    fireEvent.click(within(firstCard).getByRole('button', { name: '去 X 研究' }));
    expect(await screen.findByRole('heading', { name: '去 X 研究' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('相关帖子链接'), {
      target: {
        value: [
          'https://x.com/alice/status/1000001?s=46',
          'https://x.com/bob/status/1000002',
          'https://x.com/carol/status/1000003',
        ].join('\n'),
      },
    });
    fireEvent.change(screen.getByLabelText('读者未答问题'), { target: { value: '跨文件类型依赖会不会冲突？' } });
    fireEvent.change(screen.getByLabelText('我的实测补充'), { target: { value: '实测 14 个组件重命名耗时从 22 分钟降到 4 分钟。' } });

    const dialog = screen.getByRole('dialog');
    const fileInput = dialog.querySelector('input[type="file"]')!;
    fireEvent.change(fileInput, {
      target: { files: [new File(['bench-png'], 'batch-benchmark.png', { type: 'image/png' })] },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存到灵感' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: '去 X 研究' })).not.toBeInTheDocument());

    const secondCard = screen.getByText('Codex 更新后，哪些开发步骤能省下来？').closest('article')!;
    fireEvent.click(within(firstCard).getByRole('button', { name: /选择 Claude Code/ }));
    fireEvent.click(within(secondCard).getByRole('button', { name: /选择 Codex/ }));

    fireEvent.click(screen.getByRole('button', { name: '合并研究' }));
    expect(await screen.findByRole('heading', { name: /合并研究 · 2 条素材/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('合并选题名称'), { target: { value: 'AI 编程工具批处理实测' } });
    fireEvent.change(screen.getByLabelText('我的补充'), { target: { value: '先给无依赖任务并行，公共接口留给主线程。' } });
    fireEvent.click(screen.getByRole('button', { name: '合并起草' }));

    expect(await screen.findByRole('heading', { name: '创作' }, { timeout: 5000 })).toBeInTheDocument();
    const bodyValue = (screen.getByLabelText('稿件正文') as HTMLTextAreaElement).value;
    expect(bodyValue).toContain('跨文件类型依赖会不会冲突？');
    expect(bodyValue).toContain('实测 14 个组件重命名耗时从 22 分钟降到 4 分钟。');
    expect(bodyValue).toContain('https://x.com/alice/status/1000001');
    expect(bodyValue).toContain('https://x.com/bob/status/1000002');
    expect(bodyValue).toContain('https://x.com/carol/status/1000003');
    expect(bodyValue).toContain('https://github.com/openai/codex/releases');
    const refTab = screen.getByRole('tab', { name: /参考素材 \(\d+\)/ });
    expect(refTab).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /素材 \(\d+\)/ })).toBeInTheDocument();
    fireEvent.click(refTab);
    expect(within(refTab.closest('aside')!).getByText('Claude Code 的 /batch 适合哪些任务？')).toBeVisible();
    expect((await loadWorkspace()).drafts[0].assetIds).toHaveLength(1);
  });

  it('重复导入去分享参数后的同一链接会保留原笔记，过期福利自动撤出发现页推荐', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: '发现' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '查看示例' }));
    fireEvent.click(screen.getByRole('button', { name: '导入链接' }));
    fireEvent.change(await screen.findByLabelText('想法和链接'), {
      target: { value: '我的原始深度笔记\n值得长期保留的判断\nhttps://github.com/microsoft/markitdown?utm_source=x' },
    });
    fireEvent.click(screen.getByRole('button', { name: '存入灵感' }));
    await waitFor(async () => expect((await loadIdeasWorkspace()).materials).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: '导入链接' }));
    fireEvent.change(await screen.findByLabelText('想法和链接'), {
      target: { value: '重复导入不应覆盖\nhttps://www.github.com/microsoft/markitdown?s=46&ref=share' },
    });
    fireEvent.click(screen.getByRole('button', { name: '存入灵感' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('已有个人笔记已完整保留');
    const ideas = await loadIdeasWorkspace();
    expect(ideas.materials).toHaveLength(1);
    expect(ideas.materials[0].body).toContain('值得长期保留的判断');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    // 将学生开发包福利标记为已过期，验证发现页自动将其撤出推荐且不拿其他条目凑数
    const benefitCard = screen.getByText('GitHub 学生开发包里，哪些权益适合做 AI 原型？').closest('article')!;
    fireEvent.click(within(benefitCard).getByRole('button', { name: '收藏' }));
    await waitFor(() => expect(within(benefitCard).getByRole('button', { name: '已收藏' })).toBeInTheDocument());
    fireEvent.click(within(benefitCard).getByRole('button', { name: '已收藏' }));

    fireEvent.change(await screen.findByLabelText('到期日期'), { target: { value: '2020-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));

    await waitFor(() => {
      expect(screen.queryByText('GitHub 学生开发包里，哪些权益适合做 AI 原型？')).not.toBeInTheDocument();
    });
    expect(screen.getByText('今日精选 · 11 条')).toBeInTheDocument();
  });

  it('选题详情支持五分区管理、单素材关联多选题与移出不删原素材', async () => {
    window.history.replaceState(null, '', '/#ideas');
    render(<App />);
    expect(await screen.findByRole('heading', { name: '灵感' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '记灵感' }));
    fireEvent.change(await screen.findByLabelText('想法和链接'), {
      target: { value: '无法解析的内部草稿地址 internal://draft-note\n离线手填实验记录' },
    });
    fireEvent.change(screen.getByLabelText('归入选题'), { target: { value: '选题甲' } });
    fireEvent.change(screen.getByLabelText('选题分区'), { target: { value: 'evidence' } });
    fireEvent.click(screen.getByRole('button', { name: '存入灵感' }));

    await waitFor(async () => expect((await loadIdeasWorkspace()).topics).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: '新建选题' }));
    fireEvent.change(await screen.findByLabelText('新选题名称'), { target: { value: '选题乙' } });
    fireEvent.click(screen.getByRole('button', { name: '创建选题' }));

    expect(await screen.findByRole('heading', { name: '选题详情' })).toBeInTheDocument();
    for (const heading of ['他人观点', '我的假设', '实测证据', '读者问题', '已发作品与同题草稿']) {
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
    }

    const attachSelect = screen.getByLabelText('选择要关联的已有素材') as HTMLSelectElement;
    fireEvent.change(attachSelect, { target: { value: attachSelect.options[1].value } });
    fireEvent.click(screen.getByRole('button', { name: '关联' }));

    await waitFor(async () => expect((await loadIdeasWorkspace()).topicMaterials).toHaveLength(2));

    fireEvent.click(await screen.findByRole('button', { name: /移出 无法解析的内部草稿地址/ }));
    await waitFor(async () => {
      const current = await loadIdeasWorkspace();
      expect(current.topicMaterials).toHaveLength(1);
      expect(current.materials).toHaveLength(1);
    });
  });
});
