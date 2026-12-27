import { describe, expect, it } from 'vitest';
import { defaultPlan } from './planner';
import { dirty, localEntry, mergeEntry, readiness, validValue } from './routine';
import { makeDraft } from '../test/fixtures';
import type { Material } from '../types';

describe('排期和复盘的同步', () => {
  it('保存回执晚于下一次修改时，仅推进版本，不回滚新时段', () => {
    const first = localEntry('plan', defaultPlan());
    const second = localEntry('plan', { ...defaultPlan(), times: ['10:30'] }, first);
    const ack = mergeEntry(second, first, first);
    expect(ack.value).toEqual(second.value);
    expect(ack.base).toBe(first.change_id);
    expect(dirty(ack)).toBe(true);
    expect(mergeEntry(ack, first)).toEqual(ack);
    expect(dirty(mergeEntry(ack, second, ack))).toBe(false);
  });
  it('两端基于同版提交时本机和云端两份都可找回', () => {
    const a = localEntry('plan', defaultPlan());
    const b = localEntry('plan', { ...defaultPlan(), minimum: 2 });
    const result = mergeEntry(a, b, a);
    expect(result.value).toEqual(a.value);
    expect(result.conflict?.value).toEqual(b.value);
    expect(dirty(result)).toBe(true);
  });
  it('未取得可留空，零值保留，蓝 V 必填窗口，禁止无效的统计日期和负数', () => {
    expect(validValue('day:2026-12-28', { replies: 0 })).toBe(true);
    expect(validValue('day:2026-12-28', { blueViews: 25 })).toBe(false);
    expect(validValue('day:2026-12-28', { blueViews: 0, start: '2026-12-01', end: '2026-12-27' })).toBe(true);
    expect(validValue('day:2026-02-30', {})).toBe(false);
    expect(validValue('day:2026-12-28', { replies: -1 })).toBe(false);
    expect(validValue('plan', { ...defaultPlan(), times: ['11:00','11:00'] })).toBe(false);
  });
  it('新稿只检查明确引用的福利；过期、未核实、缺图、未完成的模板不可作备用稿', () => {
    const d = makeDraft({ materialIds: ['offer'] });
    const m = { category: 'benefit', id: 'offer', benefit: { officialUrl: 'https://example.org', verifiedAt: '2026-12-26T16:16:00Z', expiresAt: '2026-12-27' } } as Material;
    const check = (day: string) => readiness([d], [m], [], day);
    expect(check('2026-12-27').blockReasons).toEqual({});
    expect(check('2026-12-28').blockReasons[d.id]).toContain('过期');
    m.benefit!.expiresAt = '';
    expect(check('2026-12-27').blockReasons).toEqual({});
    expect(check('2026-12-28').blockReasons[d.id]).toContain('重新核验');
    m.benefit!.verifiedAt = '';
    expect(check('2026-12-27').blockReasons[d.id]).toContain('核实');
    const other = makeDraft({ body: '[待补]' });
    const image = makeDraft({ assetIds: ['missing'] });
    expect(Object.keys(readiness([other, image], [m], [], '2026-12-27').blockReasons)).toHaveLength(2);
  });
});
