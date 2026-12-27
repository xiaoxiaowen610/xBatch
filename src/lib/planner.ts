import type { Draft, Publication } from '../types';

export interface Slot {
  at: string;
  draftId: string | null;
}

export interface Plan {
  timeZone: string;
  times: string[];
  minimum: number;
  target: number;
  slots: Slot[];
  testing?: string[];
}

export function defaultPlan(): Plan {
  return {
    timeZone: 'Asia/Shanghai',
    times: ['08:30', '12:30', '18:00', '21:30'],
    minimum: 3,
    target: 4,
    slots: [],
  };
}

export function isPlan(value: unknown): value is Plan {
  if (!value || typeof value !== 'object') return false;
  const p = value as Plan;
  if (typeof p.timeZone !== 'string' || !p.timeZone) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: p.timeZone }); } catch { return false; }
  if (![p.minimum, p.target].every(Number.isSafeInteger) || p.minimum < 1 || p.target < p.minimum) return false;
  if (!Array.isArray(p.times) || !p.times.length || p.times.some((t) => typeof t !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) || new Set(p.times).size !== p.times.length) return false;
  if (p.testing !== undefined && (!Array.isArray(p.testing) || !p.testing.every((id) => typeof id === 'string' && id))) return false;
  if (!Array.isArray(p.slots)) return false;
  const ids = new Set<string>();
  const dates = new Set<string>();
  for (const slot of p.slots) {
    if (!slot || typeof slot.at !== 'string' || !Number.isFinite(Date.parse(slot.at)) || new Date(slot.at).toISOString() !== slot.at || !slot.at.endsWith(':00.000Z')) return false;
    if (dates.has(slot.at)) return false;
    dates.add(slot.at);
    if (slot.draftId !== null) {
      if (!slot.draftId || typeof slot.draftId !== 'string' || ids.has(slot.draftId)) return false;
      ids.add(slot.draftId);
    }
  }
  return true;
}

// The date belongs to the account, even if a second device uses another time zone.
export function dateKey(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function dayAfter(day: string) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function clock(at: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
}

// Resolve a wall-clock minute to UTC. If DST removes the minute, omit it for that day.
export function slotTime(day: string, time: string, timeZone: string): string | undefined {
  const wall = Date.parse(`${day}T${time}:00Z`);
  let estimate = wall;
  for (let attempt = 0; attempt < 3; attempt++) {
    const date = new Date(estimate);
    const seen = Date.parse(`${dateKey(date, timeZone)}T${clock(date.toISOString(), timeZone)}:00Z`);
    if (seen === wall) return date.toISOString();
    estimate += wall - seen;
  }
}

export function daySlots(plan: Plan, day: string) {
  const rows = new Map<string, Slot | undefined>();
  for (const time of plan.times) {
    const at = slotTime(day, time, plan.timeZone);
    if (at) rows.set(at, undefined);
  }
  // Keep assigned times visible even after editing the daily defaults.
  for (const slot of plan.slots) {
    if (dateKey(new Date(slot.at), plan.timeZone) === day && (slot.draftId || rows.has(slot.at))) rows.set(slot.at, slot);
  }
  return [...rows].sort(([a], [b]) => a.localeCompare(b)).map(([at, slot]) => ({ at, draftId: slot?.draftId }));
}

export function changeSlot(plan: Plan, at: string, draftId?: string | null): Plan {
  const slots = plan.slots.filter((slot) => slot.at !== at);
  if (draftId && slots.some((s) => s.draftId === draftId)) throw new Error('这条稿件已排期，请先撤下原时段。');
  if (draftId !== undefined) slots.push({ at, draftId });
  return { ...plan, slots };
}

export function deadline(expiresAt: string | undefined, timeZone: string) {
  if (!expiresAt) return Infinity;
  if (/^\d{4}-\d\d-\d\d$/.test(expiresAt)) {
    const endOfDay = slotTime(expiresAt, '23:59', timeZone);
    return endOfDay ? Date.parse(endOfDay) + 60_000 : 0;
  }
  return Date.parse(expiresAt) || 0;
}

export function inventoryFor(
  plan: Plan, drafts: Draft[], publications: Publication[], blockReasons: Record<string, string>,
  expiresAt: Record<string, string> = {}, now = new Date(),
) {
  const reserved = new Set([...plan.slots.map((s) => s.draftId), ...publications.map((p) => p.draftId)]);
  const deadlines = new Map(drafts.map((d) => [d.id, deadline(expiresAt[d.id], plan.timeZone)]));
  return drafts
    .filter((d) => d.status === 'ready' && d.body.trim() && !reserved.has(d.id) && !blockReasons[d.id] && deadlines.get(d.id)! > now.getTime())
    .sort((a, b) => deadlines.get(a.id)! - deadlines.get(b.id)!);
}

export function slotProblem(draft: Draft | undefined, at: string, blockReasons: Record<string, string>, expiresAt: Record<string, string>, timeZone: string, now: Date) {
  if (!draft) return '稿件未同步';
  if (blockReasons[draft.id]) return blockReasons[draft.id];
  if (draft.status !== 'ready' || !draft.body.trim()) return '待完善';
  const end = deadline(expiresAt[draft.id], timeZone);
  if (end <= now.getTime()) return '已过期';
  if (end <= Date.parse(at)) return '发布前到期';
  return '';
}

export function tomorrowBatch(
  plan: Plan, inventory: Draft[], selected: string[], expiresAt: Record<string, string>, now: Date,
) {
  const tomorrow = dayAfter(dateKey(now, plan.timeZone));
  const slots = daySlots(plan, tomorrow);
  const open = slots.filter((slot) => slot.draftId === undefined);
  const ids = selected.length ? selected : inventory.map((d) => d.id);
  const available = new Set(inventory.map((d) => d.id));
  const limit = selected.length || Math.max(0, 3 - slots.filter((slot) => slot.draftId).length);
  const additions: Slot[] = [];
  for (const id of ids) {
    if (!open.length || additions.length >= limit) break;
    if (!available.has(id) || deadline(expiresAt[id], plan.timeZone) <= Date.parse(open[0].at)) continue;
    available.delete(id);
    additions.push({ at: open.shift()!.at, draftId: id });
  }
  if (selected.length && additions.length !== selected.length) throw new Error('请检查空位、就绪状态和到期时间，本次未改动排期。');
  return additions;
}
