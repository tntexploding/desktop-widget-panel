import { useEffect, useId, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import type {
  AssistantAction,
  AssistantActionPriority,
  AssistantActionSnapshot,
  CreateAssistantActionRequest,
  UpdateAssistantActionRequest,
} from '../../shared/types';
import { CheckIcon, ChevronIcon, PlusIcon, WarningIcon } from './icons';

interface ActionsPanelProps {
  error: string;
  snapshot: AssistantActionSnapshot | null;
  onCreate: (request: CreateAssistantActionRequest) => Promise<boolean>;
  onUpdate: (request: UpdateAssistantActionRequest) => Promise<boolean>;
}

const PRIORITY_LABELS: Record<AssistantActionPriority, string> = {
  high: '高',
  medium: '中',
  low: '低',
};

function toLocalInput(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function dueLabel(value?: string): string {
  if (!value) return '未安排时间';
  return new Date(value).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function sourceLabel(action: AssistantAction): string {
  if (action.sourceLabel) return action.sourceLabel;
  if (action.source === 'aggregation') return '信息汇总';
  if (action.source === 'aggregation-simulation') return '本地模拟';
  return '随时记录';
}

function ActionsPanel({ error, snapshot, onCreate, onUpdate }: ActionsPanelProps) {
  const formId = useId();
  const [view, setView] = useState<'open' | 'done'>('open');
  const [captureTitle, setCaptureTitle] = useState('');
  const [capturePriority, setCapturePriority] = useState<AssistantActionPriority>('medium');
  const [editing, setEditing] = useState<AssistantAction | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editPriority, setEditPriority] = useState<AssistantActionPriority>('medium');
  const [editDueAt, setEditDueAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const visibleActions = useMemo(
    () => (snapshot?.actions || []).filter((action) => action.status === view),
    [snapshot, view],
  );

  useEffect(() => {
    if (!editing) return;
    const current = snapshot?.actions.find((action) => action.id === editing.id);
    if (!current || current.status === 'dismissed') setEditing(null);
  }, [editing, snapshot]);

  const beginEdit = (action: AssistantAction) => {
    setEditing(action);
    setEditTitle(action.title);
    setEditNotes(action.notes || '');
    setEditPriority(action.priority);
    setEditDueAt(toLocalInput(action.dueAt));
    setConfirmDelete(false);
  };

  const submitCapture = async (event: FormEvent) => {
    event.preventDefault();
    if (!captureTitle.trim()) return;
    setBusy(true);
    const created = await onCreate({
      title: captureTitle.trim(),
      priority: capturePriority,
      source: 'manual',
    });
    setBusy(false);
    if (created) setCaptureTitle('');
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing || !editTitle.trim()) return;
    const parsedDueAt = editDueAt ? new Date(editDueAt) : null;
    if (parsedDueAt && !Number.isFinite(parsedDueAt.getTime())) return;
    setBusy(true);
    const updated = await onUpdate({
      id: editing.id,
      title: editTitle.trim(),
      notes: editNotes,
      priority: editPriority,
      dueAt: parsedDueAt ? parsedDueAt.toISOString() : null,
    });
    setBusy(false);
    if (updated) setEditing(null);
  };

  const cancelOnEscape = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    setEditing(null);
  };

  if (editing) {
    return (
      <form
        className="item-editor action-editor"
        onKeyDown={cancelOnEscape}
        onSubmit={(event) => void submitEdit(event)}
      >
        <header className="editor-heading">
          <button
            aria-label="返回事项列表"
            className="icon-button editor-back"
            onClick={() => setEditing(null)}
            type="button"
          >
            <ChevronIcon />
          </button>
          <div>
            <h1>编辑事项</h1>
            <p>{sourceLabel(editing)} · 所有修改保存在本机</p>
          </div>
        </header>
        <label htmlFor={`${formId}-action-title`}>标题</label>
        <input
          autoFocus
          disabled={busy}
          id={`${formId}-action-title`}
          maxLength={240}
          onChange={(event) => setEditTitle(event.target.value)}
          required
          value={editTitle}
        />
        <label htmlFor={`${formId}-action-notes`}>备注</label>
        <textarea
          disabled={busy}
          id={`${formId}-action-notes`}
          maxLength={4000}
          onChange={(event) => setEditNotes(event.target.value)}
          rows={4}
          value={editNotes}
        />
        <div className="editor-field-grid">
          <div>
            <label htmlFor={`${formId}-action-priority`}>优先级</label>
            <select
              disabled={busy}
              id={`${formId}-action-priority`}
              onChange={(event) => setEditPriority(event.target.value as AssistantActionPriority)}
              value={editPriority}
            >
              <option value="high">高</option>
              <option value="medium">中</option>
              <option value="low">低</option>
            </select>
          </div>
          <div>
            <label htmlFor={`${formId}-action-due`}>计划时间</label>
            <input
              disabled={busy}
              id={`${formId}-action-due`}
              onChange={(event) => setEditDueAt(event.target.value)}
              type="datetime-local"
              value={editDueAt}
            />
          </div>
        </div>
        <footer className="editor-actions">
          <button disabled={busy} onClick={() => setEditing(null)} type="button">
            取消
          </button>
          <button
            className={confirmDelete ? 'danger-action is-confirming' : 'danger-action'}
            disabled={busy}
            onClick={() => {
              if (!confirmDelete) setConfirmDelete(true);
              else {
                setBusy(true);
                void onUpdate({ id: editing.id, status: 'dismissed' }).then((updated) => {
                  setBusy(false);
                  if (updated) setEditing(null);
                });
              }
            }}
            type="button"
          >
            {confirmDelete ? '确认删除' : '删除'}
          </button>
          <button className="primary-action" disabled={busy || !editTitle.trim()} type="submit">
            {busy ? '保存中…' : '保存'}
          </button>
        </footer>
      </form>
    );
  }

  return (
    <div className="actions-panel">
      <div className="panel-intro">
        <PlusIcon />
        <div>
          <h1>事项</h1>
          <p>随时记录的内容会留在这里，稍后再补充细节。</p>
        </div>
      </div>
      <form className="quick-capture" onSubmit={(event) => void submitCapture(event)}>
        <label className="visually-hidden" htmlFor={`${formId}-capture`}>
          记录事项
        </label>
        <input
          disabled={busy}
          id={`${formId}-capture`}
          maxLength={240}
          onChange={(event) => setCaptureTitle(event.target.value)}
          placeholder="现在记下一件事…"
          value={captureTitle}
        />
        <label className="visually-hidden" htmlFor={`${formId}-priority`}>
          优先级
        </label>
        <select
          disabled={busy}
          id={`${formId}-priority`}
          onChange={(event) => setCapturePriority(event.target.value as AssistantActionPriority)}
          value={capturePriority}
        >
          <option value="high">高</option>
          <option value="medium">中</option>
          <option value="low">低</option>
        </select>
        <button
          aria-label="记下事项"
          className="primary-action"
          disabled={busy || !captureTitle.trim()}
          type="submit"
        >
          <PlusIcon />
        </button>
      </form>

      <div className="action-view-switch" role="group" aria-label="事项状态">
        <button aria-pressed={view === 'open'} onClick={() => setView('open')} type="button">
          待处理 {snapshot?.counts.open || 0}
        </button>
        <button aria-pressed={view === 'done'} onClick={() => setView('done')} type="button">
          已完成 {snapshot?.counts.done || 0}
        </button>
      </div>

      {error && (
        <div className="critical-message" role="alert">
          <WarningIcon />
          <div>
            <strong>事项暂时不可用</strong>
            <span>{error}</span>
          </div>
        </div>
      )}
      {snapshot?.persistenceWarning && (
        <div className="info-message" role="status">
          {snapshot.persistenceWarning}
        </div>
      )}
      {!snapshot && !error ? (
        <div aria-busy="true" aria-label="正在读取事项" className="expanded-loading" role="status">
          <span />
          <span />
          <span />
        </div>
      ) : !error && visibleActions.length ? (
        <div
          aria-label={view === 'open' ? '待处理事项' : '已完成事项'}
          className="action-list"
          role="list"
        >
          {visibleActions.map((action) => (
            <article
              className={`action-row priority-${action.priority}`}
              key={action.id}
              role="listitem"
            >
              <button className="action-copy" onClick={() => beginEdit(action)} type="button">
                <span className="action-row-heading">
                  <strong>{action.title}</strong>
                  <span>{PRIORITY_LABELS[action.priority]}</span>
                </span>
                {action.notes && <span className="action-note">{action.notes}</span>}
                <span className="action-meta">
                  {sourceLabel(action)} · {dueLabel(action.dueAt)}
                </span>
              </button>
              <div className="action-row-controls">
                <button disabled={busy} onClick={() => beginEdit(action)} type="button">
                  编辑
                </button>
                <button
                  aria-label={
                    action.status === 'done' ? `恢复 ${action.title}` : `完成 ${action.title}`
                  }
                  disabled={busy}
                  onClick={() =>
                    void onUpdate({
                      id: action.id,
                      status: action.status === 'done' ? 'open' : 'done',
                    })
                  }
                  type="button"
                >
                  {action.status === 'done' ? (
                    '恢复'
                  ) : (
                    <>
                      <CheckIcon />
                      <span>完成</span>
                    </>
                  )}
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : !error ? (
        <div className="panel-empty" role="status">
          <strong>{view === 'open' ? '暂时没有待处理事项' : '还没有完成记录'}</strong>
          <span>新记录会立即出现在这里。</span>
        </div>
      ) : null}
    </div>
  );
}

export default ActionsPanel;
