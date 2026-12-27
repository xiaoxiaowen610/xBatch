import { describe, expect, it } from 'vitest';
import { makeDraft, makePublication } from '../test/fixtures';
import { changeSlot, clock, dateKey, dayAfter, daySlots, defaultPlan, inventoryFor, isPlan, slotTime, tomorrowBatch } from './planner';

const now = new Date('2026-12-31T15:54:00Z');
const day = '2027-01-01';
const plan = defaultPlan();
const ready = (id: string) => makeDraft({ id, status: 'ready' });

describe('账号时区和时段', () => {
  it('跨年时按用户时区显示本地日期，排期以 UTC 保存', () => {
    expect(dayAfter(dateKey(now, plan.timeZone))).toBe(day);
    const at = daySlots(plan, day)[0].at;
    expect(at).toBe('2027-01-01T00:30:00.000Z');
    expect(dateKey(new Date(at), 'America/Los_Angeles')).toBe('2026-12-31');
    expect(clock(at, plan.timeZone)).toBe('08:30');
    expect(dayAfter('2028-02-28')).toBe('2028-02-29');
  });

  it('夏令时切换跳过不存在的时间，仍保留其他时段', () => {
    expect(slotTime('2027-03-14', '02:30', 'America/New_York')).toBeUndefined();
    expect(slotTime('2027-03-14', '08:30', 'America/New_York')).toBe('2027-03-14T12:30:00.000Z');
    const fall = slotTime('2027-11-07', '01:30', 'America/New_York');
    expect(clock(fall!, 'America/New_York')).toBe('01:30');
  });

  it('验证恢复数据和默认设置，防止重复排稿', () => {
    const rows = daySlots(plan, day);
    const next = changeSlot(plan, rows[0].at, 'foo');
    expect(isPlan(next)).toBe(true);
    expect(() => changeSlot(next, rows[1].at, 'foo')).toThrow('已排期');
    expect(daySlots({ ...next, times: ['09:00'] }, day).map((s) => s.draftId)).toEqual(['foo', undefined]);
    for (const invalid of [
      { timeZone: 'Not_A_Zone' }, { minimum: 5 }, { target: 0 }, { times: ['25:60'] },
      { times: ['09:00', '09:00'] }, { times: [] }, { slots: [next.slots[0], next.slots[0]] },
      { slots: [...next.slots, { at: rows[1].at, draftId: 'foo' }] }, { slots: [{ at: 'wrong', draftId: null }] },
    ]) expect(isPlan({ ...next, ...invalid })).toBe(false);
  });
});

describe('有效库存与批量排期', () => {
  it('排除已排、已发、待核对、过期、待复核和空稿，临期优先', () => {
    const reserved = changeSlot(plan, daySlots(plan, day)[0].at, 'reserved');
    const drafts = ['a', 'reserved', 'published', 'pending', 'expired', 'blocked', 'soon'].map(ready);
    drafts.push(makeDraft(), makeDraft({ status: 'ready', body: ' ' }));
    const stock = inventoryFor(reserved, drafts, [makePublication(drafts[2]), makePublication(drafts[3], { synced: false })], { blocked: '未复核' }, { expired: '2026-12-30', soon: day }, now);
    expect(stock.map((d) => d.id)).toEqual(['soon', 'a']);
  });

  it('自动补足三稿保留已有排期，手动按勾选顺序跳过占位、跳过及过期稿', () => {
    const rows = daySlots(plan, day);
    const reserved = changeSlot(changeSlot(plan, rows[0].at, 'reserved'), rows[2].at, null);
    const stock = ['expire', 'a', 'b', 'c'].map(ready);
    const dates = { expire: '2027-01-01T01:00:00Z' };
    expect(tomorrowBatch(reserved, stock, [], dates, now).map((s) => s.draftId)).toEqual(['a', 'b']);
    expect(tomorrowBatch(reserved, stock, ['b', 'a'], dates, now)).toEqual([
      { at: rows[1].at, draftId: 'b' }, { at: rows[3].at, draftId: 'a' },
    ]);
    expect(() => tomorrowBatch(reserved, stock, ['a', 'b', 'c'], dates, now)).toThrow();
    expect(() => tomorrowBatch(reserved, stock, ['expire', 'b'], dates, now)).toThrow();
    expect(reserved.slots).toHaveLength(2);
  });
});

