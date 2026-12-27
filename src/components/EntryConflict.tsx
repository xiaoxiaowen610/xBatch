import { useState } from 'react';
import type { Entry, EntryValue } from '../lib/routine';
import { clock, dateKey } from '../lib/planner';
import { draftTitle } from '../lib/drafts';
import type { Draft } from '../types';
import { Modal } from './Modal';

function describe(value: EntryValue, drafts: Draft[]) {
  if ('slots' in value) {
    const lines = [value.timeZone + ' · ' + value.times.join(' / '), '保底 ' + value.minimum + '，目标 ' + value.target];
    for (const slot of value.slots) {
      const draft = drafts.find((item) => item.id === slot.draftId);
      lines.push(dateKey(new Date(slot.at), value.timeZone) + ' ' + clock(slot.at, value.timeZone) + ' ' +
        (!slot.draftId ? '跳过' : draft ? draftTitle(draft) : '稿件待同步'));
    }
    return lines.join('\n');
  }
  const labels: Record<string, string> = { measured: '统计时间', writing: '备稿分钟', publishing: '发布分钟', views: '曝光', likes: '点赞', bookmarks: '收藏', reposts: '转发', replies: '回复', followers: '粉丝', blueViews: '蓝 V 有效曝光', start: '起始日', end: '截止日', reason: '未完成原因' };
  return ('samples' in value ? value.samples : [value]).map((item) => Object.entries(item)
    .map(([key, field]) => (labels[key] || key) + ' ' + field).join(' · ')).join('\n');
}

export function EntryConflict({ entry, drafts, choose }: {
  entry: Entry; drafts: Draft[]; choose: (key: string, local: boolean) => Promise<void>;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const title = entry.entry_key === 'plan' ? '排期' : entry.entry_key.startsWith('day:') ? entry.entry_key.slice(4) + ' 的复盘' : '单帖数据';
  const resolve = async (local: boolean) => {
    setBusy(true);
    try { await choose(entry.entry_key, local); }
    catch { setBusy(false); setError('保存失败，两个版本仍保留在本机。'); }
  };
  return <Modal title={title + '有两个版本'} onClose={() => setError('请选择保留的版本。')} wide>
    <p className="modal-intro">另一台设备也修改了这项内容。选中的版本将同步到两端，另一份会被替换。</p>
    <div className="form-grid">
      {[entry, entry.conflict!].map((item, index) => <div key={item.change_id}>
        <p className="record-body">{describe(item.value, drafts)}</p>
        <button className="button" disabled={busy} onClick={() => void resolve(index === 0)}>保留{index === 0 ? '本机' : '云端'}版本</button>
      </div>)}
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}
  </Modal>;
}
