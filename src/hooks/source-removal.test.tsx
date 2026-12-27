import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import App from '../App';
import { clearWorkspace, loadIdeasWorkspace, loadWorkspace, saveDraftLocal, saveMaterialLocal } from '../lib/db';
import { readiness } from '../lib/routine';
import { makeDraft } from '../test/fixtures';
import type { Material } from '../types';

it('灵感页保留未发布成稿使用的来源，其他素材可以正常移除', async () => {
  await clearWorkspace();
  const now = new Date().toISOString();
  const source: Material = {
    id: crypto.randomUUID(), title: '工具说明', body: '已试用三种格式', url: 'https://example.org/tool',
    normalizedUrl: 'https://example.org/tool', source: '官方', category: 'link', author: '', assetIds: [],
    topicTag: '', createdAt: now, updatedAt: now,
  };
  const draft = makeDraft({ title: '三种格式实测', status: 'ready', materialIds: [source.id] });
  await saveMaterialLocal(source);
  await saveMaterialLocal({ ...source, id: crypto.randomUUID(), title: '无引用素材', url: '', normalizedUrl: '' });
  await saveDraftLocal(draft, []);
  window.history.replaceState(null, '', '/#ideas');
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: '删除 工具说明' }));
  expect(await screen.findByText(/「三种格式实测」.*已保留该素材/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '删除 无引用素材' }));
  expect(await screen.findByText('素材已移除')).toBeInTheDocument();

  const { materials } = await loadIdeasWorkspace();
  const { drafts, assets } = await loadWorkspace();
  expect(materials.map((item) => item.id)).toEqual([source.id]);
  expect(drafts[0].materialIds).toEqual([source.id]);
  expect(readiness(drafts, materials, assets, now.slice(0, 10)).blockReasons[draft.id]).toBeUndefined();
});
