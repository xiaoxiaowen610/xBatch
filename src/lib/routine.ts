import { dateKey, isPlan, type Plan } from './planner';
import type { Asset, Draft, Material } from '../types';

export interface Daily {
  replies?: number;
  followers?: number;
  blueViews?: number;
  start?: string;
  end?: string;
  reason?: string;
}
export interface PostStats {
  measured: string;
  writing?: number;
  publishing?: number;
  views?: number;
  likes?: number;
  bookmarks?: number;
  reposts?: number;
  replies?: number;
}
export type EntryValue = Plan | Daily | { samples: PostStats[] };
export interface EntryRow { entry_key: string; change_id: string; value: EntryValue }
export interface Entry extends EntryRow {
  // base is the last acknowledged server revision, null for a new entry.
  base: string | null;
  conflict?: EntryRow;
}
export type Entries = Record<string, Entry>;
export const entryStore = 'creatorEntries';
export const dirty = (e: Entry) => e.change_id !== e.base;
export const dayKey = (day: string) => 'day:' + day;
export const postKey = (draftId: string) => 'post:' + draftId;

export function isDay(day: unknown): day is string {
  return typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day)
    && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
}
function count(value: unknown) {
  return value === undefined || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
}
export function validValue(key: string, data: unknown): data is EntryValue {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (key === 'plan') return isPlan(data);
  if (key.startsWith('day:') && isDay(key.slice(4))) {
    const d = data as Daily;
    return [d.followers, d.replies, d.blueViews].every(count)
      && (d.reason === undefined || typeof d.reason === 'string')
      && (d.start === undefined && d.end === undefined && d.blueViews === undefined
        || isDay(d.start) && isDay(d.end) && d.start <= d.end);
  }
  if (!/^post:[a-f0-9-]{36}$/.test(key) || !('samples' in data) || !Array.isArray(data.samples)) return false;
  return data.samples.every((s: PostStats) => s && typeof s.measured === 'string' && Number.isFinite(Date.parse(s.measured))
    && [s.views, s.likes, s.replies, s.bookmarks, s.reposts].every(count)
    && [s.writing, s.publishing].every((n) => n === undefined || (Number.isFinite(n) && n >= 0)));
}

export function localEntry(key: string, value: EntryValue, previous?: Entry): Entry {
  if (!validValue(key, value)) throw new Error('数据格式无效，请检查时段、日期区间和数值。');
  return { entry_key: key, change_id: crypto.randomUUID(), base: previous?.base ?? null, value };
}

// A reply may arrive after another edit. Only advance its baseline in that case.
export function mergeEntry(local: Entry | undefined, row: EntryRow, sent?: Entry): Entry {
  if (!validValue(row.entry_key, row.value)) throw new Error('云端排期或复盘格式有误，本机版本已保留。');
  if (!local || row.change_id === local.change_id || (!dirty(local) && !sent)) return { ...row, base: row.change_id };
  if (sent && row.change_id === sent.change_id && local.base === sent.base) return { ...local, base: row.change_id };
  if (row.change_id === local.base || (sent && local.base !== sent.base)) return local;
  return { ...local, conflict: row };
}

export function readiness(drafts: Draft[], materials: Material[], assets: Asset[], day: string, timeZone = 'Asia/Shanghai') {
  const blockReasons: Record<string, string> = {};
  const expiresAt: Record<string, string> = {};
  const sources = new Map(materials.map((m) => [m.id, m]));
  const images = new Set(assets.map((a) => a.id));
  for (const draft of drafts) {
    const id = draft.id;
    if (!draft.body.trim()) blockReasons[id] = '正文为空';
    if (/\[待补\]|\[待复核\]/.test(draft.body)) blockReasons[id] = '请补充或核对正文中的待办标记';
    if (draft.assetIds.some((key) => !images.has(key))) blockReasons[id] = '配图未下载，请先同步';
    const related = draft.materialIds
      ? draft.materialIds.map((key) => sources.get(key))
      : materials.filter((m) => m.category === 'benefit' && m.url && draft.body.includes(m.url));
    for (const material of related) {
      if (!material || material.deletedAt) {
        blockReasons[id] = '来源缺失，请检查灵感或重新同步';
        continue;
      }
      if (material.category !== 'benefit' && !material.benefit) continue;
      const benefit = material.benefit;
      if (!benefit?.verifiedAt || !benefit.officialUrl) blockReasons[id] = '请在灵感中核实福利和官方链接';
      if (benefit?.expiresAt) {
        if (!expiresAt[id] || benefit.expiresAt < expiresAt[id]) expiresAt[id] = benefit.expiresAt;
        if (!isDay(benefit.expiresAt) || benefit.expiresAt < day) blockReasons[id] = '福利已过期，请更换或重新核对';
      } else if (benefit?.verifiedAt && (!Number.isFinite(Date.parse(benefit.verifiedAt)) || dateKey(new Date(benefit.verifiedAt), timeZone) !== day)) {
        blockReasons[id] = '福利到期日未知，请今天重新核验';
      }
    }
  }
  return { blockReasons, expiresAt };
}
