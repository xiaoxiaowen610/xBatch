import { useEffect, useState } from 'react';
import { CalendarDays, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { draftTitle } from '../lib/drafts';
import { changeSlot, clock, dateKey, dayAfter, daySlots, inventoryFor, isPlan, slotProblem, tomorrowBatch, type Plan } from '../lib/planner';
import type { Draft, Publication } from '../types';
import { Modal } from './Modal';
import '../planner.css';

export interface PlannerProps {
  plan: Plan;
  onPlan: (next: Plan) => Promise<void>;
  blockReasons: Record<string, string>;
  expiresAt?: Record<string, string>;
  drafts: Draft[];
  publications: Publication[];
  onNew: () => void;
  onEdit: (id: string) => void;
  onActive: (id: string) => void;
}

type Dialog = { kind: 'pick'; at?: string; assigned?: string | null } | { kind: 'settings' } | { kind: 'batch' };

export function usePlanner(props: PlannerProps, startTomorrow = false) {
  const { plan, drafts, publications, blockReasons, expiresAt = {} } = props;
  const [now, setNow] = useState(() => new Date());
  const [tomorrow, setTomorrow] = useState(startTomorrow);
  const [dialog, setDialog] = useState<Dialog>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const update = () => setNow(new Date());
    const timer = window.setInterval(update, 30_000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  const today = dateKey(now, plan.timeZone);
  const day = tomorrow ? dayAfter(today) : today;
  const inventory = inventoryFor(plan, drafts, publications, blockReasons, expiresAt, now);
  const published = new Set(publications.map((p) => p.draftId));
  const draftById = new Map(drafts.map((d) => [d.id, d]));
  const problem = (id: string, at: string) => slotProblem(draftById.get(id), at, blockReasons, expiresAt, plan.timeZone, now);
  const scheduled = plan.slots.filter((s) => s.draftId && !published.has(s.draftId)).sort((a, b) => a.at.localeCompare(b.at));
  const late = scheduled.filter((s) => dateKey(new Date(s.at), plan.timeZone) < today);
  const nextSlot = scheduled.find((s) => s.draftId && dateKey(new Date(s.at), plan.timeZone) === today && !problem(s.draftId, s.at));
  const open = (next?: Dialog) => { setError(''); setDialog(next); };
  const save = async (next: Plan) => {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      await props.onPlan(next);
      setDialog(undefined);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '排期未保存，请重试。');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { ...props, expiresAt, now, day, today, inventory, published, draftById, scheduled, problem, late, nextSlot,
    tomorrow, setTomorrow, dialog, open, save, busy, error, setError };
}

type Board = ReturnType<typeof usePlanner>;

function Settings({ board }: { board: Board }) {
  const [initial] = useState(board.plan);
  const [settings, setSettings] = useState(initial);
  const { times, timeZone, minimum, target } = settings;
  const valid = isPlan(settings);
  const changed = JSON.stringify(board.plan) !== JSON.stringify(initial);
  return <>
    <div className="plan-settings">
      <label className="field">账号时区
        <input value={timeZone} list="plan-zones" onChange={(e) => setSettings({ ...settings, timeZone: e.target.value.trim() })} />
        <datalist id="plan-zones">{['Asia/Shanghai', 'Asia/Tokyo', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'UTC', Intl.DateTimeFormat().resolvedOptions().timeZone].map((zone, i) => <option key={i} value={zone} />)}</datalist>
      </label>
      <div className="row">
        <label className="field">保底主帖<input type="number" min={1} value={minimum || ''} onChange={(e) => setSettings({ ...settings, minimum: Number(e.target.value) })} /></label>
        <label className="field">每日目标<input type="number" min={minimum} value={target || ''} onChange={(e) => setSettings({ ...settings, target: Number(e.target.value) })} /></label>
      </div>
      <div className="between"><h3>每日时段</h3><button className="text-button" onClick={() => setSettings({ ...settings, times: [...times, ''] })}><Plus size={15} />增加时段</button></div>
      {times.map((time, i) => <div className="row" key={i}>
        <input type="time" aria-label={`第 ${i + 1} 个时段`} value={time} onChange={(e) => setSettings({ ...settings, times: times.map((t, j) => i === j ? e.target.value : t) })} />
        <button className="icon-button" disabled={times.length === 1} aria-label={`移除第 ${i + 1} 个时段`} onClick={() => setSettings({ ...settings, times: times.filter((_, j) => i !== j) })}><Trash2 size={16} /></button>
      </div>)}
      <p className="quiet-note">手动排期只作提醒。修改默认时段或时区后，已安排稿件保留原定时间，可单独撤下重排。</p>
      {changed ? <p role="alert" className="form-error">排期已在别处更新，请重新打开设置。</p> : !valid && <p role="alert" className="form-error">请填写有效时区和不重复的时段，目标须为正整数且不低于保底。</p>}
    </div>
    <div className="modal-actions"><button disabled={board.busy || !valid || changed} className="button button-primary" onClick={() => void board.save({ ...settings, times: [...times].sort() })}>保存设置</button></div>
  </>;
}

function Picker({ board, at, assigned }: { board: Board; at?: string; assigned?: string | null }) {
  const { plan, inventory, draftById, busy, problem, published } = board;
  const changed = at && (plan.slots.find((s) => s.at === at)?.draftId !== assigned || (assigned && published.has(assigned)));
  if (changed) return <p role="alert">排期或发布状态已更新，请重新选稿。</p>;
  const previous = assigned && draftById.get(assigned);
  const choices = inventory.filter((draft) => !at || !problem(draft.id, at));
  return <>
    {at && <p className="modal-intro">{dateKey(new Date(at), plan.timeZone)} · {clock(at, plan.timeZone)}　{plan.timeZone}</p>}
    {previous && <p className="plan-previous">当前稿件 · {draftTitle(previous)}</p>}
    <div className="plan-choices">
      {choices.map((draft) => <button key={draft.id} disabled={busy} onClick={() => {
        if (at) void board.save(changeSlot(plan, at, draft.id));
        else { board.onActive(draft.id); board.open(); }
      }}><span>{draftTitle(draft)}</span><small>{board.expiresAt[draft.id] ? `${board.expiresAt[draft.id].slice(0, 10)} 到期` : draft.topic || '未归入专题'} · {draft.body.length} 字</small></button>)}
      {!choices.length && <p className="quiet-note">暂无适用的未排期稿件。请先补充库存并核对有效期。</p>}
    </div>
    <div className="modal-actions plan-picker-actions">
      {!choices.length && <button className="text-button" onClick={board.onNew}>新建补稿</button>}
      {at && assigned !== undefined && <button className="button" disabled={busy} onClick={() => void board.save(changeSlot(plan, at))}>{assigned ? '撤下稿件' : '恢复时段'}</button>}
      {at && assigned !== null && <button className="button" disabled={busy} onClick={() => void board.save(changeSlot(plan, at, null))}>跳过时段</button>}
    </div>
  </>;
}

function Batch({ board, selected, onApplied }: { board: Board; selected: string[]; onApplied?: () => void }) {
  const { plan, inventory, draftById, expiresAt, now, busy } = board;
  const [initial] = useState(plan);
  if (JSON.stringify(plan) !== JSON.stringify(initial)) return <p role="alert">排期已更新，请重新选择。</p>;
  let additions;
  try { additions = tomorrowBatch(plan, inventory, selected, expiresAt, now); }
  catch (reason) { return <p role="alert" className="form-error">{reason instanceof Error ? reason.message : '当前选择无法排期。'}</p>; }
  if (!additions.length) return <p>明日三稿已备齐，或没有可用库存和空位。可在时段列表里单独调整。</p>;
  return <>
    <p className="modal-intro">{dayAfter(board.today)} · {plan.timeZone}　保留已有安排，{selected.length ? '按勾选顺序填入空位。' : '优先安排即将到期的已核实稿件。'}</p>
    {additions.map((s) => <div className="plan-proposal" key={s.at}><time>{clock(s.at, plan.timeZone)}</time><span>{draftTitle(draftById.get(s.draftId!)!)}</span></div>)}
    <div className="modal-actions">
      <button className="button" onClick={() => board.open()}>取消</button>
      <button className="button button-primary" disabled={busy} onClick={async () => {
        if (await board.save({ ...plan, slots: [...plan.slots, ...additions] })) {
          board.setTomorrow(true);
          onApplied?.();
        }
      }}>确认安排 {additions.length} 条</button>
    </div>
  </>;
}

export function SchedulePanel({ board, selected = [], onApplied }: { board: Board; selected?: string[]; onApplied?: () => void }) {
  const { plan, day, tomorrow, setTomorrow, busy, dialog, error, open, published, late, draftById, problem } = board;
  const rows = daySlots(plan, day);
  const tomorrowRows = daySlots(plan, dayAfter(board.today));
  const prepared = tomorrowRows.filter((r) => r.draftId && !published.has(r.draftId) && !problem(r.draftId, r.at)).length;
  const batch = selected.length ? '将所选排到明天' : '补齐明日三稿';
  return <section className="panel plan-panel" aria-label="手动排期">
    <div className="between"><h2 className="row"><CalendarDays size={18} />发布时段</h2><button className="icon-button" onClick={() => open({ kind: 'settings' })} aria-label="设置时区和时段"><SlidersHorizontal size={17} /></button></div>
    <div className="plan-days"><button aria-pressed={!tomorrow} onClick={() => setTomorrow(false)}>今天</button><button aria-pressed={tomorrow} onClick={() => setTomorrow(true)}>明天 · {prepared} 条</button></div>
    <div className="plan-slots">
      {rows.map(({ at, draftId }) => {
        const posted = draftId && published.has(draftId);
        const item = draftId && draftById.get(draftId);
        const issue = draftId && !posted && problem(draftId, at);
        const skipped = draftId === null;
        const status = posted ? '已发布' : issue ? '换稿' : item ? '调整' : skipped ? '恢复' : '选稿';
        const time = clock(at, plan.timeZone);
        return <button key={at} className={`plan-slot ${issue ? 'invalid' : posted ? 'done' : item ? 'filled' : ''}`}
          aria-label={`${time} ${status} ${item ? draftTitle(item) : ''}`}
          disabled={busy || !!posted} onClick={() => open({ kind: 'pick', at, assigned: draftId })}>
          <time>{time}</time>
          <span><span>{item ? draftTitle(item) : skipped ? '已跳过' : draftId ? '等待同步' : '空位'}</span>{issue && <small>{issue}</small>}</span>
          <b>{status}</b>
        </button>;
      })}
    </div>
    <div className="between plan-zone"><span>{day}</span><span>{plan.timeZone}</span></div>
    {late.length > 0 && <details className="plan-late">
      <summary>往日漏发 · {late.length} 条待处理</summary>
      {late.map((s) => <div key={s.at} className="between">
        <span>{dateKey(new Date(s.at), plan.timeZone).slice(5)} · {draftById.get(s.draftId!)?.title || '未命名稿件'}</span>
        <button className="text-button" disabled={busy} onClick={() => void board.save(changeSlot(plan, s.at))}>解除排期</button>
      </div>)}
    </details>}
    {(prepared < 3 || selected.length > 0) && <button className="button button-small full-width plan-batch" disabled={busy || !board.inventory.length} onClick={() => open({ kind: 'batch' })}>{batch}</button>}
    {error && !dialog && <p role="alert" className="form-error">{error}</p>}
    {dialog && <Modal title={dialog.kind === 'settings' ? '时区、目标与时段' : dialog.kind === 'batch' ? '明日排期预览' : dialog.assigned || !dialog.at ? '换一稿' : '选择稿件'} onClose={() => { if (!busy) open(); }}>
      {dialog.kind === 'settings' ? <Settings board={board} /> : dialog.kind === 'batch' ? <Batch board={board} selected={selected} onApplied={onApplied} /> : <Picker board={board} at={dialog.at} assigned={dialog.assigned} />}
      {error && <p role="alert" className="form-error">{error}</p>}
    </Modal>}
  </section>;
}
