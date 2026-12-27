import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { changeSlot, dateKey, dayAfter, daySlots, defaultPlan, type Plan } from '../lib/planner';
import { makeDraft, makePublication } from '../test/fixtures';
import { QueuePage } from './QueuePage';
import { TodayPage } from './TodayPage';

const base = defaultPlan();
const today = dateKey(new Date(), base.timeZone);
const rows = daySlots(base, today);
const drafts = ['甲', '乙', '丙', '丁'].map((title) => makeDraft({ title, id: title, status: 'ready', body: title + '的正文' }));
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

function setup(initial: Plan, queue = false, blockReasons = {}, fail = false) {
  const save = vi.fn();
  const combine = vi.fn();
  function Harness() {
    const [plan, setPlan] = useState(initial);
    const props = {
      plan, drafts, publications: [makePublication(drafts[3])], blockReasons,
      onPlan: async (next: Plan) => {
        if (fail) throw new Error('本机写入失败');
        save(next); setPlan(next);
      },
      onActive: vi.fn(), onEdit: vi.fn(), onNew: vi.fn(), onCopy: vi.fn(), onConfirm: vi.fn(),
    };
    return queue
      ? <QueuePage {...props} onCombine={combine} />
      : <TodayPage {...props} assets={[]} activeId="甲" onNavigateRecords={vi.fn()} onOpenX={vi.fn()} />;
  }
  render(<Harness />);
  return { save, combine };
}

describe('明日备稿和通勤取稿', () => {
  it('换掉今日失效稿，保留另两个时段及原稿；已发稿不得再次分配', async () => {
    const plan = { ...base, slots: rows.slice(0, 3).map((s, index) => ({ at: s.at, draftId: ['甲', '乙', '丁'][index] })) };
    const { save } = setup(plan, false, { 甲: '已过期' });
    expect(screen.getByText('乙的正文')).toBeInTheDocument();
    click(/08:30 换稿 甲/);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByText('丁')).toBeNull();
    fireEvent.click(dialog.getByText('丙'));
    expect(await screen.findByText('丙的正文')).toBeInTheDocument();
    expect(save.mock.calls[0][0].slots).toEqual(expect.arrayContaining([plan.slots[1], plan.slots[2], { at: rows[0].at, draftId: '丙' }]));
  });

  it('保留昨日漏发，不推荐已排到明天的下一条，撤排后重新可用', async () => {
    const yesterday = dateKey(new Date(new Date(today + 'T00:00:00Z').getTime() - 86_400_000), 'UTC');
    const early = daySlots(base, yesterday)[0];
    const future = daySlots(base, dayAfter(today))[0];
    const { save } = setup(changeSlot(changeSlot(base, early.at, '乙'), future.at, '甲'));
    expect(screen.getByText('丙的正文')).toBeInTheDocument();
    expect(screen.queryByText('甲的正文')).toBeNull();
    fireEvent.click(screen.getByText('往日漏发 · 1 条待处理'));
    click('解除排期');
    expect(await screen.findByText('乙的正文')).toBeInTheDocument();
    expect(save.mock.calls[0][0].slots).toEqual([{ at: future.at, draftId: '甲' }]);
  });

  it('排期保存失败，保留选稿窗口和错误原因', async () => {
    setup(base, false, {}, true);
    click(/08:30 选稿/);
    fireEvent.click(within(screen.getByRole('dialog')).getByText('乙'));
    expect(await screen.findByRole('alert')).toHaveTextContent('本机写入失败');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('勾选顺序决定合并和明日批次顺序，提交只写一次', async () => {
    const { save, combine } = setup(base, true);
    for (const title of ['乙', '甲', '丙']) fireEvent.click(screen.getByLabelText('选择 ' + title));
    click('合成长文');
    expect(combine).toHaveBeenCalledWith([drafts[1], drafts[0], drafts[2]]);
    click('排到明天');
    expect(save).not.toHaveBeenCalled();
    click('确认安排 3 条');
    expect(await screen.findByText('明天 · 3 条')).toBeInTheDocument();
    expect(save).toHaveBeenCalledTimes(1);
    expect((save.mock.calls[0][0] as Plan).slots.map((s) => s.draftId)).toEqual(['乙', '甲', '丙']);
  });
});

