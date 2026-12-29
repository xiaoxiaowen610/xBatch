import { useState } from 'react';
import { RotateCcw, Sparkles } from 'lucide-react';
import type { DiscoverCandidate } from '../lib/discover';
import { INTERESTS, parseProfile, parseTerms, type RecommendationProfile } from '../lib/recommendationProfile';
import { Modal } from './Modal';

export function RecommendationPanel({ item }: { item: DiscoverCandidate }) {
  const rec = item.recommendation;
  if (!rec) return null;
  const parts = [
    ['内容匹配', rec.content, 40], ['历史偏好', rec.behavior, 20], ['创作价值', rec.practical, 20],
    ['热度增速', rec.momentum, 15], ['时效性', rec.freshness, 5],
  ] as const;
  return <section className="rec-explanation" aria-label="推荐分明细">
    <div className="row wrap-row">
      <span className="rec-score"><Sparkles size={15} />推荐 {rec.score} 分</span>
      <span className="tag tag-blue">{rec.focus}</span>
      {rec.exploration && <span className="tag tag-green">探索</span>}
      {rec.penalty > 0 && <span className="muted tiny">降权 −{rec.penalty} 分</span>}
    </div>
    <details className="score-details">
      <summary>查看评分明细</summary>
      <dl>{parts.map(([label, points, total]) => <div key={label}>
        <dt>{label}</dt><dd>{points}<small> / {total}</small></dd>
        <div className="rec-track"><i style={{ width: (100 * points / total) + '%' }} /></div>
      </div>)}</dl>
    </details>
    <p className="muted small">{item.recommendReason}</p>
    <p className="small"><b>建议选题</b>　{rec.idea}</p>
  </section>;
}

interface ProfileProps {
  profile?: RecommendationProfile;
  actions: number;
  onSave: (profile: RecommendationProfile, clearActions: boolean) => void;
  onClose: () => void;
}

export function InterestSettings({ profile, actions, onSave, onClose }: ProfileProps) {
  const [weights, setWeights] = useState(() => parseProfile(profile).weights);
  const [keywords, setKeywords] = useState(profile?.keywords.join('，') ?? '');
  const [blocked, setBlocked] = useState(profile?.blocked.join('，') ?? '');
  const [clear, setClear] = useState(false);
  const invalid = [keywords, blocked].some(raw => raw.split(/[,，、;\n；]/).filter(t => t.trim()).length > 25
    || raw.split(/[,，、;\n；]/).some(t => t.trim().length > 50));
  return <Modal title="调整推荐偏好" onClose={onClose} wide>
    <div className="capture-form interest-editor">
      <div className="between wrap-row">
        <p className="muted small">数字越大越优先。设为 0 会从个性化推荐中排除该方向。</p>
        <button type="button" className="text-button" onClick={() => setWeights(parseProfile().weights)}>
          <RotateCcw size={14} />恢复默认权重
        </button>
      </div>
      <div className="interest-sliders">
        {INTERESTS.map(({ id, name, terms }) => <label key={id}>
          <span className="between"><b>{name}</b><strong>{weights[id] || '已屏蔽'}</strong></span>
          <input type="range" aria-label={name + '权重'} min={0} max={100} step={1} value={weights[id]}
            onChange={e => setWeights({ ...weights, [id]: Number(e.target.value) })} />
          <small>{terms.split('|').slice(0, 3).join(' · ')}</small>
        </label>)}
      </div>
      <div className="form-grid">
        <label className="field">额外关注词
          <input aria-label="额外关注词" placeholder="例如 LangGraph，独立站" value={keywords} onChange={e => setKeywords(e.target.value)} />
        </label>
        <label className="field">屏蔽词
          <input aria-label="屏蔽词" placeholder="例如 财报，招聘" value={blocked} onChange={e => setBlocked(e.target.value)} />
        </label>
      </div>
      <p className={invalid ? 'form-error' : 'quiet-note'}>用逗号分隔，每栏最多 25 个词，每词限 50 字。屏蔽优先于关注。</p>
      <p className="muted small">依据本机的阅读、收藏、正文提取、同题研究、草稿和发布表现调整推荐。每 30 天，行为的影响减半。每 5 条最多留 1 条探索其他方向。</p>
      {actions > 0 && <label className="inline-check">
        <input type="checkbox" checked={clear} onChange={e => setClear(e.target.checked)} />
        保存时清除 {actions} 条阅读和对比学习记录，保留已读状态和创作资料
      </label>}
      <div className="modal-actions">
        <button type="button" className="button button-ghost" onClick={onClose}>取消</button>
        <button type="button" className="button button-primary" disabled={invalid}
          onClick={() => onSave({ weights, keywords: parseTerms(keywords), blocked: parseTerms(blocked) }, clear)}>
          保存并启用推荐
        </button>
      </div>
    </div>
  </Modal>;
}
