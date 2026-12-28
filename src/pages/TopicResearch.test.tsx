import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { clearWorkspace, getMeta, loadIdeasWorkspace, loadWorkspace, setMeta } from '../lib/db';
import { ALL_SUBSCRIPTION_SOURCE_IDS, SUBSCRIPTION_META_KEY } from '../lib/subscription';

beforeEach(async () => {
  window.history.replaceState(null, '', '/#discover');
  await clearWorkspace();
  await setMeta(
    SUBSCRIPTION_META_KEY,
    JSON.stringify({
      pausedSources: ALL_SUBSCRIPTION_SOURCE_IDS,
    }),
  );
});

const sampleReportJson = (packetId: string) =>
  [
    '```json',
    JSON.stringify({
      packetId,
      topicSummary: '大家都在吹 Computer Use 演示，但没人给真实长链路失败率与费用。',
      consensus: ['来源 1 和来源 2 都认可短任务演示效果已经足够直观'],
      disagreements: ['来源 1 主张纯视觉端到端，来源 2 强调必须配合 DOM 选择器降错'],
      blindSpots: ['缺少复杂后台连跑 15 步的真实美元账单与中途报错恢复实测'],
      experiments: [
        {
          title: '15 步表单录入：纯视觉 vs 混合定位实测',
          hypothesis: '混合定位的完成率显著高于纯视觉，且单次账单低于 $0.30',
          steps: '在同一后台分别用两种模式执行 5 次 15 步录入，记录耗时、token 与失败节点',
          evidenceToShow: '账单截图 + 失败步骤对照表',
        },
      ],
    }),
    '```',
  ].join('\n');

it('supports full topic research flow: search, batch extract with fallback excerpt, compare report, and draft with experiment results', async () => {
  const writeText = vi.fn(async (_value: string) => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('hn.algolia.com')) {
        return Response.json({
          hits: [
            {
              objectID: '9001',
              title: 'Computer Use Latency & Cost Breakdown',
              url: 'https://bench.example.org/computer-use',
              author: 'bench_dev',
              points: 310,
              num_comments: 120,
              created_at: '2026-12-27T04:00:00.000Z',
            },
            {
              objectID: '9002',
              title: 'Paywalled GUI Agent Deep Dive',
              url: 'https://paywall.example.org/gui-agent',
              author: 'locked_author',
              points: 140,
              num_comments: 45,
              created_at: '2026-12-27T03:00:00.000Z',
            },
          ],
        });
      }
      if (url.includes('api.github.com')) {
        return Response.json({ items: [] });
      }
      if (url.includes('/__xbatch_article') && url.includes('bench.example.org')) {
        return Response.json({
          url: 'https://bench.example.org/computer-use',
          html: `<main><h1>Computer Use Breakdown</h1><p>我们做了对照组实测对比，延迟 320ms，单次费用 $0.24，节省 55%。但在弹窗场景下存在局限与踩坑。</p><pre><code>npx gui-bench --runs 5</code></pre><p>${'详细日志数据。'.repeat(120)}</p></main>`,
        });
      }
      if (url.includes('/__xbatch_article') && url.includes('paywall.example.org')) {
        return Response.json({ error: '网页返回 403，需登录后查看' }, { status: 403 });
      }
      return new Response(null, { status: 503 });
    }),
  );

  render(<App />);

  fireEvent.click(await screen.findByRole('button', { name: '同题研究' }));
  fireEvent.change(await screen.findByLabelText('研究话题'), { target: { value: 'Computer Use' } });
  fireEvent.click(screen.getByRole('button', { name: '搜全网与本机' }));

  expect(await screen.findByText('Computer Use Latency & Cost Breakdown')).toBeInTheDocument();
  expect(screen.getByText('Paywalled GUI Agent Deep Dive')).toBeInTheDocument();

  // Batch extract both selected articles (1 succeeds with high substance signal, 1 fails 403)
  fireEvent.click(screen.getByRole('button', { name: /批量提取所选正文 \(2 篇\)/ }));

  expect(await screen.findByText('干货高')).toBeInTheDocument();
  expect(await screen.findByText(/网页返回 403，需登录后查看/)).toBeInTheDocument();

  // Save manual excerpt for the paywalled article
  const manualButtons = screen.getAllByRole('button', { name: '手贴摘录' });
  fireEvent.click(manualButtons[0]);
  fireEvent.change(screen.getByLabelText('手动摘录 Paywalled GUI Agent Deep Dive'), {
    target: { value: '作者实测认为必须结合 DOM 树才能避免误点，失败率降低 40%。' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存摘录' }));

  expect(await screen.findByText(/已手动摘录/)).toBeInTheDocument();
  await waitFor(async () => {
    const mats = (await loadIdeasWorkspace()).materials;
    expect(mats).toHaveLength(2);
  });

  // Step 2: Copy comparison Prompt & paste JSON report
  fireEvent.click(screen.getByRole('button', { name: /下一步：对比观点 \(2 篇\)/ }));
  const promptArea = (await screen.findByLabelText('同题拆解 Prompt 预览')) as HTMLTextAreaElement;
  expect(promptArea.value).toContain('延迟 320ms');
  expect(promptArea.value).toContain('结合 DOM 树才能避免误点');

  fireEvent.click(screen.getByRole('button', { name: '复制拆解 Prompt 包' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const copiedPrompt = writeText.mock.calls[0][0];
  const packetId = copiedPrompt.match(/"packetId":\s*"([^"]+)"/)?.[1];
  expect(packetId).toBeTruthy();
  await waitFor(async () => {
    expect(await getMeta('topicResearchPackets')).toContain(packetId!);
  });

  fireEvent.change(screen.getByLabelText('粘贴对比 JSON'), {
    target: { value: sampleReportJson(packetId!) },
  });
  fireEvent.click(screen.getByRole('button', { name: '解析对比面板' }));

  // Step 3: Verify 4 structured sections
  expect(await screen.findByText('已有共识')).toBeInTheDocument();
  expect(screen.getByText('核心分歧')).toBeInTheDocument();
  expect(screen.getByText('全网没讲透的空白观点')).toBeInTheDocument();
  expect(screen.getByText(/1\. 15 步表单录入：纯视觉 vs 混合定位实测/)).toBeInTheDocument();

  // Fill personal test findings and jump straight to editor
  fireEvent.change(screen.getByLabelText('实测结果 1'), {
    target: { value: '在我自己的后台连跑 5 次，混合模式 5/5 成功，单次账单 $0.18。' },
  });
  fireEvent.click(screen.getByRole('button', { name: '带着实测去起草' }));

  await waitFor(() => expect(window.location.hash).toBe('#editor'));
  const { drafts } = await loadWorkspace();
  expect(drafts).toHaveLength(1);
  expect(drafts[0].body).toContain('实测选题：15 步表单录入：纯视觉 vs 混合定位实测');
  expect(drafts[0].body).toContain('混合模式 5/5 成功，单次账单 $0.18');
  expect(drafts[0].body).toContain('https://bench.example.org/computer-use');
  // Ensure handoff note is not duplicated twice inside the draft body
  expect(drafts[0].body.match(/实测选题：15 步表单录入/g)).toHaveLength(1);
});

it('archives comparison report into a topic folder and supports handing off an experiment to AI 3-post modal', async () => {
  window.history.replaceState(null, '', '/#ideas');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('hn.algolia.com')) {
        return Response.json({
          hits: [
            {
              objectID: '9100',
              title: 'Agent Skills Architecture Notes',
              url: 'https://skills.example.org/arch',
              author: 'arch_writer',
              points: 190,
              num_comments: 64,
            },
          ],
        });
      }
      if (url.includes('api.github.com')) return Response.json({ items: [] });
      return new Response(null, { status: 503 });
    }),
  );

  render(<App />);

  fireEvent.click(await screen.findByRole('button', { name: '同题研究' }));
  fireEvent.change(await screen.findByLabelText('研究话题'), { target: { value: 'Agent Skills' } });
  fireEvent.click(screen.getByRole('button', { name: '搜全网与本机' }));
  expect(await screen.findByText('Agent Skills Architecture Notes')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /下一步：对比观点/ }));
  fireEvent.change(await screen.findByLabelText('粘贴对比 JSON'), {
    target: { value: sampleReportJson('pkt-archive-test') },
  });
  fireEvent.click(screen.getByRole('button', { name: '解析对比面板' }));

  // First verify handing off an experiment into AI 3-post modal
  fireEvent.click(await screen.findByRole('button', { name: '转 AI 出 3 帖' }));
  const aiPrompt = (await screen.findByLabelText('Prompt 预览')) as HTMLTextAreaElement;
  expect(aiPrompt.value).toContain('15 步表单录入：纯视觉 vs 混合定位实测');
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));

  // Re-open & archive to topic folder
  fireEvent.click(await screen.findByRole('button', { name: '同题研究' }));
  fireEvent.change(await screen.findByLabelText('研究话题'), { target: { value: 'Agent Skills' } });
  fireEvent.click(screen.getByRole('tab', { name: '2 · 拆解指令' }));
  fireEvent.change(await screen.findByLabelText('粘贴对比 JSON'), {
    target: { value: sampleReportJson('pkt-archive-2') },
  });
  fireEvent.click(screen.getByRole('button', { name: '解析对比面板' }));
  fireEvent.click(await screen.findByRole('button', { name: '归档到选题工作夹' }));
  await screen.findByText('已将「Agent Skills」的对比结论与实测方案归档到选题工作夹');

  await waitFor(async () => {
    const ideas = await loadIdeasWorkspace();
    expect(ideas.topics.some((t) => t.title === 'Agent Skills')).toBe(true);
    const archived = ideas.topics.find((t) => t.title === 'Agent Skills');
    expect(archived?.summary).toContain('【已有共识】');
    expect(archived?.summary).toContain('【核心分歧】');
    expect(archived?.summary).toContain('【空白观点 / 切入机会】');
    expect(archived?.summary).toContain('【推荐实测方案】');
  });
});
