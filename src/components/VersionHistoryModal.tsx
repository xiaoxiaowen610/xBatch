import { useEffect, useState } from 'react';
import { BookmarkPlus, History, RotateCcw } from 'lucide-react';
import { Modal } from './Modal';
import { formatDateTime } from '../lib/format';
import { listDraftVersions, saveDraftVersion, summarizeVersionDiff, type DraftVersionSnapshot } from '../lib/versions';
import type { Draft } from '../types';

interface VersionHistoryModalProps {
  draft: Draft;
  onRestore: (snapshot: DraftVersionSnapshot) => Promise<void>;
  onClose: () => void;
  onToast: (message: string) => void;
}

export function VersionHistoryModal({ draft, onRestore, onClose, onToast }: VersionHistoryModalProps) {
  const [versions, setVersions] = useState<DraftVersionSnapshot[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void listDraftVersions(draft.id).then((loaded) => {
      setVersions(loaded);
      if (loaded[0]) setSelectedId(loaded[0].id);
    });
  }, [draft.id]);

  const selected = versions.find((item) => item.id === selectedId) || versions[0] || null;
  const diff = selected ? summarizeVersionDiff(draft.body, selected.body) : null;

  const handleSaveSnapshot = async () => {
    setBusy(true);
    try {
      const updated = await saveDraftVersion(draft, label.trim() || `手动快照 · ${draft.body.length} 字`);
      setVersions(updated);
      if (updated[0]) setSelectedId(updated[0].id);
      setLabel('');
      onToast('已保存当前编辑版本');
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await saveDraftVersion(draft, '恢复前自动备份');
      await onRestore(selected);
      onToast(`已恢复到「${selected.label}」，已发布历史快照不受影响`);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="编辑版本对比与恢复" onClose={onClose} wide>
      <div className="version-modal">
        <div className="row x-search-row">
          <input
            aria-label="版本名称"
            placeholder="给当前版本起个名字，例如：补充实测数据前"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
          <button
            type="button"
            className="button"
            disabled={busy || (!draft.body.trim() && !draft.title.trim())}
            onClick={() => void handleSaveSnapshot()}
          >
            <BookmarkPlus size={15} />保存当前版本
          </button>
        </div>

        {versions.length > 0 ? (
          <>
            <div className="version-chip-list" role="tablist" aria-label="历史版本列表">
              {versions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected?.id === item.id}
                  className={`chip-button ${selected?.id === item.id ? 'is-active' : ''}`}
                  onClick={() => setSelectedId(item.id)}
                >
                  {item.label} · {formatDateTime(item.createdAt)}
                </button>
              ))}
            </div>

            {selected && diff && (
              <>
                <div className="between wrap-row tiny muted">
                  <span>
                    对比「{selected.label}」：当前比历史新增 {diff.addedLines} 行、减少 {diff.removedLines} 行（字数差 {diff.charDelta >= 0 ? `+${diff.charDelta}` : diff.charDelta}）
                  </span>
                  <span>恢复会生成新编辑版本，不改写任何已发布记录</span>
                </div>
                <div className="conflict-grid">
                  <section>
                    <span className="eyebrow">当前编辑稿</span>
                    <h3>{draft.title || '未命名稿件'}</h3>
                    <p>{draft.body || '（空正文）'}</p>
                    <small>{draft.body.length} 字 · 当前版本</small>
                  </section>
                  <section>
                    <span className="eyebrow">历史快照 · {formatDateTime(selected.createdAt)}</span>
                    <h3>{selected.title || '未命名稿件'}</h3>
                    <p>{selected.body || '（空正文）'}</p>
                    <small>{selected.body.length} 字 · {selected.label}</small>
                  </section>
                </div>
              </>
            )}
          </>
        ) : (
          <div className="merge-sources-box">
            <div className="row muted small">
              <History size={16} />
              <span>还没有历史快照。应用模板、应用发布前检查建议或点击上方「保存当前版本」时会自动留存。</span>
            </div>
          </div>
        )}

        <div className="modal-actions between">
          <button type="button" className="button button-ghost" onClick={onClose}>
            返回编辑
          </button>
          {selected && (
            <button
              type="button"
              className="button button-primary"
              disabled={busy || (selected.body === draft.body && selected.title === draft.title)}
              onClick={() => void handleRestore()}
            >
              <RotateCcw size={15} />恢复此历史版本
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
