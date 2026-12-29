import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import App from '../App';
import { clearWorkspace, getMeta, loadWorkspace, queuePendingIdeasLocal, saveDraftLocal, savePublicationLocal } from '../lib/db';
import { defaultPlan } from '../lib/planner';
import { useWorkspace } from '../hooks/useWorkspace';
import { entryStore, postKey, type Entries } from '../lib/routine';
import { makeDraft, makePublication } from '../test/fixtures';

beforeEach(async () => {
  await clearWorkspace();
  window.history.replaceState(null, '', '/#records');
});

it('未登录建的带来源素材、选题与关联，在首次同步时一并入队', async () => {
  const { result } = renderHook(useWorkspace);
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => {
    const saved = await result.current.saveMaterial({
      title: 'AI 工具', topicTag: '工具', source: 'GitHub', author: '', url: 'https://example.org/one',
      category: 'opensource', body: '入门说明', assetIds: [],
    }, [], { topicTitle: '工具' });
    await result.current.createDraftFromMaterials([saved.material]);
  });
  await queuePendingIdeasLocal();
  const snapshot = await loadWorkspace();
  expect(snapshot.drafts[0].materialIds).toEqual([result.current.materials[0].id]);
  expect(snapshot.outbox.map((op) => op.entity).sort()).toEqual(['material','topic','topic_material']);
});

it('明日时段刷新后保留，旧标签页写入不可覆盖变更', async () => {
  const a = renderHook(useWorkspace);
  const b = renderHook(useWorkspace);
  await waitFor(() => expect(a.result.current.ready && b.result.current.ready).toBe(true));
  const plan = { ...defaultPlan(), slots: [{ at: '2027-01-01T01:30:00.000Z', draftId: 'draft-one' }] };
  await act(async () => { await a.result.current.saveEntry('plan', plan); });
  await expect(b.result.current.saveEntry('plan', defaultPlan())).rejects.toThrow(/更新/);
  a.unmount();
  const c = renderHook(useWorkspace);
  await waitFor(() => expect(c.result.current.entries.plan?.value).toEqual(plan));
});

it('记录回复、区间曝光和两次单帖快照，追问转新稿不改变主帖数', async () => {
  const draft = makeDraft();
  const publication = makePublication(draft, { publishedAt: '2025-01-01T00:00:00Z', postUrl: 'https://x.com/demo/status/521' });
  await saveDraftLocal(draft, []);
  await savePublicationLocal(publication);
  render(<App />);
  const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(await screen.findByText('记数据'));
  fill('主动回复数','2');
  fill('期末粉丝数','50');
  fill('蓝 V 有效曝光','25');
  fireEvent.click(screen.getByText('保存当日数据'));
  expect(screen.getByText(/请填写蓝 V/)).toBeInTheDocument();
  fill('统计起始日','2025-01-01');
  fill('统计截止日','2025-01-07');
  fireEvent.click(screen.getByText('保存当日数据'));
  await screen.findByText(/2025-01-01 至 2025-01-07/);
  for (const n of ['0', '21']) {
    fireEvent.click(screen.getByRole('button', { name: '单帖复盘' }));
    fill('普通曝光', n);
    fireEvent.click(screen.getByText('追加数据快照'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
  const entries: Entries = JSON.parse((await getMeta(entryStore))!);
  expect(entries[postKey(draft.id)].value).toMatchObject({ samples: [{ views: 0 }, { views: 21 }] });
  fireEvent.click(screen.getByRole('button', { name: '单帖复盘' }));
  fill('读者追问', '如何复现？');
  fireEvent.click(within(screen.getByRole('dialog')).getByText('转成新稿'));
  expect((await screen.findByLabelText<HTMLTextAreaElement>('稿件正文')).value).toContain('如何复现？');
  const state = await loadWorkspace();
  expect(state.publications).toHaveLength(1);
  expect(state.drafts).toHaveLength(2);
});

it('重新核验没有到期日的福利，刷新核验时间并可重新进入库存', async () => {
  const { QuickCaptureModal } = await import('../components/QuickCaptureModal');
  const { saveMaterialLocal, loadIdeasWorkspace } = await import('../lib/db');
  const old = '2025-01-01T00:00:00Z';
  const m = { id: crypto.randomUUID(), title: '额度', category: 'benefit' as const,
    benefit: { officialUrl: 'https://example.org', regionAccount: '新用户', costRenewal: '', claimLimit: '', verifiedAt: old, expiresAt: '' },
    body: '', createdAt: old, updatedAt: old, url: 'https://example.org', normalizedUrl: 'https://example.org',
    author: '', source: '官方', topicTag: '', assetIds: [] };
  await saveMaterialLocal(m);
  const { result } = renderHook(useWorkspace);
  await waitFor(() => expect(result.current.ready).toBe(true));
  render(<QuickCaptureModal owner="local" onExtract={() => {}} initialMaterial={m} assets={[]} topics={[]} onSave={result.current.saveMaterial} onClose={() => {}} onToast={() => {}} />);
  const check = screen.getByLabelText('已亲自核对官方条款');
  fireEvent.click(check);
  fireEvent.click(check);
  fireEvent.click(screen.getByRole('button', { name: /保存修改/ }));
  await waitFor(async () => expect((await loadIdeasWorkspace()).materials[0].updatedAt).not.toBe(old));
  expect((await loadIdeasWorkspace()).materials[0].benefit?.verifiedAt).not.toBe(old);
});

