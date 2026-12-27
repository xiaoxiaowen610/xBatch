import { useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, ChartNoAxesCombined, FlaskConical } from 'lucide-react';
import type { Publication } from '../types';
import { summarizeExperimentGroups } from '../lib/experiments';
import { dateKey, type Plan } from '../lib/planner';
import { dayKey, postKey, type Daily, type Entries, type EntryValue, type PostStats } from '../lib/routine';
import { dateTimeLocalValue, formatDateTime } from '../lib/format';
import { draftTitle } from '../lib/drafts';
import { Modal } from './Modal';
import '../review.css';

export interface NextWeekExperimentInput {
  topicTitle: string;
  newAngle: string;
  hypothesis: string;
  controlGroup: string;
  sourcePostUrl?: string;
  startDraft: boolean;
}

export interface ReviewProps {
  entries: Entries;
  day: string;
  plan: Plan;
  onSaveEntry: (key: string, value: EntryValue, expected?: string) => Promise<void>;
  onReply: (publication: Publication, question: string) => Promise<void>;
  onStartExperiment?: (input: NextWeekExperimentInput) => Promise<void>;
}

const fields = { views: '普通曝光', likes: '点赞', bookmarks: '收藏', reposts: '转发', replies: '收到回复', writing: '备稿分钟', publishing: '发布分钟' };
function numeric(form: FormData, key: string) {
  const value = form.get(key);
  return value ? Number(value) : undefined;
}

export function ReviewPanel({ entries, day, plan, publications, onPick, onStartExperiment }: Pick<ReviewProps, 'entries' | 'day' | 'plan' | 'onStartExperiment'> & {
  publications: Publication[]; onPick: (day: string) => void;
}) {
  const [experimentPreset, setExperimentPreset] = useState<{ topicTitle: string; sourcePostUrl?: string } | null>(null);
  const [topicTitle, setTopicTitle] = useState('');
  const [newAngle, setNewAngle] = useState('');
  const [hypothesis, setHypothesis] = useState('');
  const [controlGroup, setControlGroup] = useState('固定早/晚相同时段，只改开头先给结论 vs 先提问题，观察 24 小时收藏与回复');
  const [expBusy, setExpBusy] = useState(false);
  const [expError, setExpError] = useState('');

  const rows = Array.from({ length: 14 }, (_, index) => {
    const when = new Date(Date.parse(day) - (13 - index) * 86400000).toISOString().slice(0, 10);
    const values = entries[dayKey(when)]?.value as Daily | undefined;
    const count = publications.filter((p) => p.synced !== false && dateKey(new Date(p.publishedAt), plan.timeZone) === when).length;
    return { when, values, count };
  });
  const current = rows.slice(-7);
  const total = (slice: typeof rows) => slice.reduce((n, item) => n + item.count, 0);
  const followers = rows.flatMap(({ values }) => values?.followers === undefined ? [] : [values.followers]);
  const blue = rows.map(({ values }) => values).reverse().find((d) => d?.blueViews !== undefined);
  const diff = followers.length > 1 ? followers[followers.length - 1] - followers[0] : undefined;

  const groups = useMemo(() => summarizeExperimentGroups(publications, entries), [entries, publications]);

  const openExperiment = (presetTopic = '', sourcePostUrl?: string) => {
    setTopicTitle(presetTopic);
    setNewAngle('');
    setHypothesis('');
    setExpError('');
    setExperimentPreset({ topicTitle: presetTopic, sourcePostUrl });
  };

  const submitExperiment = async (startDraft: boolean) => {
    if (!onStartExperiment) return;
    if (!topicTitle.trim() || !newAngle.trim()) {
      setExpError('请填写下周选题名称与准备尝试的新角度。');
      return;
    }
    setExpBusy(true);
    setExpError('');
    try {
      await onStartExperiment({
        topicTitle: topicTitle.trim(),
        newAngle: newAngle.trim(),
        hypothesis: hypothesis.trim(),
        controlGroup: controlGroup.trim(),
        sourcePostUrl: experimentPreset?.sourcePostUrl,
        startDraft,
      });
      setExperimentPreset(null);
    } catch (reason) {
      setExpError(reason instanceof Error ? reason.message : '创建续篇实验失败，请重试。');
    } finally {
      setExpBusy(false);
    }
  };

  return <>
    <section className="panel fortnight">
      <div className="between"><h2>近 14 天</h2><span className="muted small">达标 {rows.filter((r) => r.count >= plan.minimum).length} 天 · 每日 {plan.minimum} 条</span></div>
      <div className="review-days">{rows.map(({ when, values, count }) =>
        <button key={when} className={when === day ? 'current' : ''} onClick={() => onPick(when)}
          aria-label={when + ' 主帖 ' + count + '，回复 ' + (values?.replies ?? '未录入') + '，编辑复盘'}>
          <strong>{count}</strong><span className="review-bar"><i style={{ height: Math.min(100, count / plan.target * 100) + '%' }} /></span>
          <small>{when.slice(-2)} 日</small>
        </button>)}</div>
      <div className="review-line"><span>近 7 天 <b>{total(current)}</b> 条 · 前 7 天 {total(rows.slice(0, 7))} 条</span>
        <span>今日主动回复 <b>{rows[13].values?.replies ?? '未录入'}</b></span>
        <span>最近粉丝 <b>{followers.at(-1) ?? '未录入'}</b>{diff !== undefined && '（首末差 ' + (diff > 0 ? '+' : '') + diff + '）'}</span>
        {blue && <span>蓝 V 有效曝光 <b>{blue.blueViews}</b> · {blue.start} 至 {blue.end}</span>}
      </div>
      <p className="muted small">点日期补记回复与账号数据。回复单列，滚动区间曝光不相加。</p>
    </section>

    {groups.length > 0 && (
      <section className="panel fortnight experiment-panel" aria-label="分组表现与下周实验">
        <div className="between wrap-row">
          <div>
            <span className="eyebrow">分组对比 · 中位数口径</span>
            <h2>按形式、实测配图与选题决定下周写什么</h2>
          </div>
          {onStartExperiment && (
            <button type="button" className="button button-small" onClick={() => openExperiment(publications[0]?.topic || '')}>
              <FlaskConical size={15} />发起下周续篇实验
            </button>
          )}
        </div>
        <div className="experiment-table-wrap">
          <table className="writing-compare experiment-table">
            <thead>
              <tr>
                <th>分组</th>
                <th>主帖总数 / 24 小时样本</th>
                <th>曝光 / 点赞 / 收藏 / 回复中位数</th>
                <th>复盘判断与下一步</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((row) => (
                <tr key={row.id}>
                  <th scope="row">
                    <span className="muted tiny">{row.dimension}</span>
                    <div>{row.label}</div>
                  </th>
                  <td>
                    {row.postCount} 条 / {row.sampledCount} 条
                    {row.maxDelayMinutes > 0 && <div className="muted tiny">最晚补录 +{row.maxDelayMinutes} 分钟</div>}
                  </td>
                  <td>
                    {[
                      `曝光 ${row.medianViews ?? '未录'}`,
                      `赞 ${row.medianLikes ?? '未录'}`,
                      `藏 ${row.medianBookmarks ?? '未录'}`,
                      `评 ${row.medianReplies ?? '未录'}`,
                      ...(row.medianWritingMinutes !== undefined ? [`备稿 ${row.medianWritingMinutes}m`] : []),
                    ].join(' · ')}
                  </td>
                  <td>
                    <span>{row.hint}</span>
                    {onStartExperiment && row.dimension === '选题' && (
                      <button
                        type="button"
                        className="text-button experiment-inline-btn"
                        onClick={() => openExperiment(row.label === '未归入专题' ? '' : row.label)}
                      >
                        以此立项续篇
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted tiny" style={{ marginTop: 10 }}>
          只取发出后 24～26 小时内的第一条快照，补录延迟从第 24 小时算起。缺失指标留空，账号净增粉不归因到单帖。
        </p>
      </section>
    )}

    {experimentPreset && (
      <Modal title="发起下周续篇实验" onClose={() => setExperimentPreset(null)} wide>
        <div className="capture-form">
          <label className="field">
            <span>续篇选题名称</span>
            <input
              aria-label="续篇选题名称"
              placeholder="例如：Claude Code 批量重构实测（第二轮）"
              value={topicTitle}
              onChange={(event) => setTopicTitle(event.target.value)}
            />
          </label>
          <label className="field">
            <span>新切入角度或要回答的具体问题</span>
            <input
              aria-label="新切入角度"
              placeholder="例如：补一组大仓库失败反例，回答读者关于冲突回滚的追问"
              value={newAngle}
              onChange={(event) => setNewAngle(event.target.value)}
            />
          </label>
          <label className="field">
            <span>待验证假设（可选）</span>
            <textarea
              rows={2}
              aria-label="待验证假设"
              placeholder="例如：首行直接给耗时对比截图，24 小时收藏率是否高于纯文字叙述？"
              value={hypothesis}
              onChange={(event) => setHypothesis(event.target.value)}
            />
          </label>
          <label className="field">
            <span>对照组与观察时间窗口</span>
            <input
              aria-label="对照组与观察时间"
              value={controlGroup}
              onChange={(event) => setControlGroup(event.target.value)}
            />
          </label>
          {expError && <p className="form-error" role="alert">{expError}</p>}
          <div className="modal-actions between">
            <button type="button" className="button button-ghost" disabled={expBusy} onClick={() => setExperimentPreset(null)}>
              取消
            </button>
            <div className="row">
              <button type="button" className="button" disabled={expBusy} onClick={() => void submitExperiment(false)}>
                存入下周选题
              </button>
              <button type="button" className="button button-primary" disabled={expBusy} onClick={() => void submitExperiment(true)}>
                立项并起草续篇 <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </div>
      </Modal>
    )}
  </>;
}

export function StatsForm({ entries, day, onSaveEntry, onReply, publication, onClose, onToast }: Pick<ReviewProps, 'entries' | 'day' | 'onSaveEntry' | 'onReply'> & {
  publication?: Publication; onClose: () => void; onToast: (message: string) => void;
}) {
  const [when, setWhen] = useState(day);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState('');
  const key = publication ? postKey(publication.draftId) : dayKey(when);
  const daily = entries[key]?.value as Daily | undefined;
  const samples = (entries[key]?.value as { samples: PostStats[] } | undefined)?.samples || [];
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '保存失败'); setBusy(false); }
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) || '').trim() || undefined;
    const base = text('revision') || '';
    if (base !== (entries[key]?.change_id || '')) return setError('这条记录已更新，请重新打开。');
    let next: EntryValue;
    if (publication) {
      const measured = new Date(String(form.get('measured')));
      if (measured.getTime() > Date.now() || measured.getTime() + 59999 < Date.parse(publication.publishedAt)) return setError('采集时间需在发帖之后，且不晚于现在。');
      const values = Object.fromEntries(Object.keys(fields).map((name) => [name, numeric(form, name)]));
      if (Object.values(values).every((v) => v === undefined)) return setError('至少填写一个指标，缺失值可留空。');
      next = { samples: [...samples, { measured: measured.toISOString(), ...values }].sort((a, b) => b.measured.localeCompare(a.measured)) };
    } else {
      const blueViews = numeric(form, 'blueViews');
      const start = text('start'), end = text('end');
      if (blueViews !== undefined && (!start || !end || start > end || end > when)) return setError('请填写蓝 V 曝光的实际起止日期，截止日不能晚于记录日。');
      next = { replies: numeric(form, 'replies'), followers: numeric(form, 'followers'), reason: text('reason'),
        ...(blueViews !== undefined ? { blueViews, start, end } : {}) };
    }
    void run(async () => {
      await onSaveEntry(key, next, base || undefined);
      onToast(publication ? '已追加单帖数据' : '当日复盘已保存');
    });
  };
  return <Modal title={publication ? '单帖复盘' : '记录当日数据'} onClose={onClose} wide>
    {publication ? <h3>{draftTitle(publication)}</h3> : <label className="field">记录日期<input type="date" value={when} max={day} onChange={(e) => { if (e.target.value && e.target.value <= day) setWhen(e.target.value); }} /></label>}
    <form key={key} onSubmit={submit} className="stats-form">
      <input type="hidden" name="revision" defaultValue={entries[key]?.change_id || ''} />
      {publication ? <>
        <div className="form-grid">
          <label className="field">采集时间<input type="datetime-local" name="measured" required defaultValue={dateTimeLocalValue()} /></label>
          {Object.entries(fields).map(([name, label]) => <label className="field" key={name}>{label}
            <input name={name} type="number" min="0" step={['writing','publishing'].includes(name) ? '0.1' : '1'} placeholder="未取得" /></label>)}
        </div>
      </> : <>
        <div className="form-grid">
          <label className="field">主动回复数<input type="number" min="0" name="replies" defaultValue={daily?.replies} /></label>
          <label className="field">期末粉丝数<input type="number" min="0" name="followers" defaultValue={daily?.followers} /></label>
        </div>
        <label className="field">蓝 V 有效曝光<input type="number" min="0" name="blueViews" placeholder="未取得时留空" defaultValue={daily?.blueViews} /></label>
        <div className="form-grid">
          <label className="field">统计起始日<input type="date" name="start" max={when} defaultValue={daily?.start} /></label>
          <label className="field">统计截止日<input type="date" name="end" max={when} defaultValue={daily?.end} /></label>
        </div>
        <label className="field">未完成原因或备注<textarea rows={2} name="reason" defaultValue={daily?.reason} /></label>
      </>}
      <button className="button button-primary" disabled={busy} type="submit"><ChartNoAxesCombined size={16} />{publication ? '追加数据快照' : '保存当日数据'}</button>
    </form>
    {publication && <>
      {samples.map((s, i) => <p className="stat-sample" key={i}>{formatDateTime(s.measured)} · {Object.entries(fields).flatMap(([k, label]) => {
        const n = s[k as keyof PostStats]; return n === undefined ? [] : [label + ' ' + n];
      }).join(' · ')}</p>)}
      <label className="field">读者追问<textarea rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="记下问题，另起一条带原帖链接的草稿" /></label>
      <button type="button" className="button reply-action" disabled={busy || !question.trim()} onClick={() => void run(() => onReply(publication, question.trim()))}>转成新稿 <ArrowRight size={15} /></button>
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </Modal>;
}
