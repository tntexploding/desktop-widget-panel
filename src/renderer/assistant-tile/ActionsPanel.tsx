import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import type {
  AssistantAction,
  AssistantActionSnapshot,
  AssistantActionStatus,
  AssistantActionQuery,
  AssistantActionPage,
  AssistantActionBatchRequest,
  CreateAssistantActionRequest,
  UpdateAssistantActionRequest,
  UpdateAssistantFocusRequest,
} from '../../shared/types';
import { CheckIcon, ChevronIcon, FocusIcon, PlusIcon, WarningIcon } from './icons';

interface ActionsPanelProps {
  error: string;
  snapshot: AssistantActionSnapshot | null;
  onQuery: (request: AssistantActionQuery) => Promise<AssistantActionPage>;
  onBatch: (request: AssistantActionBatchRequest) => Promise<boolean>;
  onCreate: (request: CreateAssistantActionRequest) => Promise<boolean>;
  onUpdate: (request: UpdateAssistantActionRequest) => Promise<boolean>;
  onUpdateFocus: (request: UpdateAssistantFocusRequest) => Promise<boolean>;
}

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

function ActionsPanel({ error, snapshot, onCreate, onUpdate, onUpdateFocus, onQuery, onBatch }: ActionsPanelProps) {
  const formId = useId();
  const [view, setView] = useState<AssistantActionStatus>('open');
  const [captureTitle, setCaptureTitle] = useState('');
  const [capturePriority, setCapturePriority] = useState('50');
  const [editing, setEditing] = useState<AssistantAction | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editPriority, setEditPriority] = useState('50');
  const [editDueAt, setEditDueAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [page, setPage] = useState<AssistantActionPage | null>(null);
  const [queryText, setQueryText] = useState('');
  const [due, setDue] = useState<NonNullable<AssistantActionQuery['due']>>('all');
  const [offset, setOffset] = useState(0);
  const [loadingPage, setLoadingPage] = useState(true);
  const [queryError, setQueryError] = useState('');
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [armedOperation, setArmedOperation] = useState<AssistantActionBatchRequest['operation'] | null>(null);
  const visibleActions = page?.actions || [];
  const listError = queryError || error;

  useEffect(() => {
    let current = true;
    setLoadingPage(true);
    const timer = window.setTimeout(() => {
      void onQuery({ status: view, query: queryText, due, offset, limit: 20 })
        .then(result => {
          if (!current) return;
          setPage(result);
          setOffset(result.offset);
          setQueryError('');
          setSelected(ids => ids.filter(id => result.actions.some(action => action.id === id)));
        })
        .catch((failure: unknown) => {
          if (current) setQueryError(failure instanceof Error ? failure.message : '无法读取事项');
        })
        .finally(() => { if (current) setLoadingPage(false); });
    }, queryText ? 180 : 0);
    return () => { current = false; window.clearTimeout(timer); };
  }, [view, queryText, due, offset, snapshot, onQuery, retry]);

  useEffect(() => {
    setSelected([]);
    setArmedOperation(null);
  }, [view, queryText, due, offset]);

  const changeFocus = async (request: UpdateAssistantFocusRequest) => {
    setBusy(true);
    try { await onUpdateFocus(request); } finally { setBusy(false); }
  };

  const changeView = (next: AssistantActionStatus) => {
    setView(next);
    setDue('all');
    setOffset(0);
  };

  const runBatch = async (operation: AssistantActionBatchRequest['operation']) => {
    if (!selected.length || busy || loadingPage) return;
    if ((operation === 'dismiss' || operation === 'purge') && armedOperation !== operation) {
      setArmedOperation(operation);
      return;
    }
    setBusy(true);
    try {
      if (await onBatch({ ids: selected, operation })) {
        setSelected([]);
        setArmedOperation(null);
        setRetry(value => value + 1);
      }
    } finally { setBusy(false); }
  };


  useEffect(() => {
    if (!editing) return;
    const current = page?.actions.find((action) => action.id === editing.id);
    if (!loadingPage && (!current || current.status === 'dismissed')) setEditing(null);
  }, [editing, page, loadingPage]);

  const beginEdit = (action: AssistantAction) => {
    setEditing(action);
    setEditTitle(action.title);
    setEditNotes(action.notes || '');
    setEditPriority(String(action.priorityScore));
    setEditDueAt(toLocalInput(action.dueAt));
    setConfirmDelete(false);
  };

  const submitCapture = async (event: FormEvent) => {
    event.preventDefault();
    if (!captureTitle.trim()) return;
    setBusy(true);
    const created = await onCreate({
      title: captureTitle.trim(),
      priorityScore: Number(capturePriority),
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
      priorityScore: Number(editPriority),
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
        {error && <div className="critical-message" role="alert"><WarningIcon /><div><strong>未能保存更改</strong><span>{error}</span></div></div>}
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
            <label htmlFor={`${formId}-action-priority`}>综合优先级</label>
            <input
              disabled={busy}
              id={`${formId}-action-priority`}
              inputMode="decimal"
              max="100"
              min="0"
              onChange={(event) => setEditPriority(event.target.value)}
              required
              step="0.001"
              type="number"
              value={editPriority}
            />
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
          <p>记录、安排并完成待办。</p>
        </div>
      </div>
      {view === 'open' && <form className="quick-capture" onSubmit={(event) => void submitCapture(event)}>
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
          综合优先级，0 到 100，数值越大越靠前
        </label>
        <input
          disabled={busy}
          id={`${formId}-priority`}
          inputMode="decimal"
          max="100"
          min="0"
          onChange={(event) => setCapturePriority(event.target.value)}
          required
          step="0.001"
          type="number"
          value={capturePriority}
        />
        <button
          aria-label="记下事项"
          className="primary-action"
          disabled={busy || !captureTitle.trim()}
          type="submit"
        >
          <PlusIcon />
        </button>
      </form>}

      {view === 'open' && (
        <div className="actions-focus-rule">
          <label htmlFor={formId + '-focus-limit'}>同时关注</label>
          <select
            aria-label="当前关注事项数量"
            id={formId + '-focus-limit'}
            disabled={!snapshot || busy}
            onChange={event => void changeFocus({ limit: Number(event.target.value) })}
            value={snapshot?.focus.limit || 3}
          >
            {[1, 2, 3, 4, 5].map(limit => <option key={limit} value={limit}>{limit} 项</option>)}
          </select>
          <small>按优先级排序</small>
        </div>
      )}

      <div className="action-view-switch" role="group" aria-label="事项状态">
        {(['open', 'done', 'dismissed'] as const).map(status => (
          <button key={status} aria-pressed={view === status} onClick={() => changeView(status)} type="button">
            {status === 'open' ? '待处理' : status === 'done' ? '已完成' : '已删除'} {snapshot?.counts[status] || 0}
          </button>
        ))}
      </div>

      <div className="action-list-tools">
        <label className="visually-hidden" htmlFor={formId + '-search'}>搜索事项</label>
        <input id={formId + '-search'} type="search" maxLength={240} placeholder="搜索标题、备注和来源"
          value={queryText} onChange={event => { setQueryText(event.target.value); setOffset(0); }} />
        <label className="visually-hidden" htmlFor={formId + '-due-filter'}>时间筛选</label>
        <select id={formId + '-due-filter'} value={due}
          onChange={event => { setDue(event.target.value as NonNullable<AssistantActionQuery['due']>); setOffset(0); }}>
          <option value="all">全部时间</option>
          <option value="scheduled">已安排</option>
          <option value="unscheduled">未安排</option>
          {view === 'open' && <option value="overdue">已逾期</option>}
        </select>
      </div>

      {view === 'dismissed' && <p className="info-message">删除的事项可恢复。永久删除只移除当前数据中的记录，不会清除已有备份。</p>}
      {listError && <div className="critical-message" role="alert">
        <WarningIcon /><div><strong>事项暂时不可用</strong><span>{listError}</span>
          <button type="button" onClick={() => setRetry(value => value + 1)}>重试读取</button>
        </div>
      </div>}
      {snapshot?.persistenceWarning && <p className="info-message" role="status">{snapshot.persistenceWarning}</p>}

      <div className="action-pagination" role="group" aria-label="事项分页">
        {visibleActions.length > 0 && !listError && <label className="action-selection">
          <input type="checkbox" aria-label="选择本页" disabled={busy || loadingPage} checked={selected.length === visibleActions.length}
            onChange={event => { setSelected(event.target.checked ? visibleActions.map(action => action.id) : []); setArmedOperation(null); }} />
          <span>本页</span>
        </label>}
        <span role="status">{loadingPage ? '正在读取…' : '共 ' + (page?.total || 0) + ' 项 · ' + (Math.floor((page?.offset || 0) / 20) + 1) + '/' + Math.max(1, Math.ceil((page?.total || 0) / 20)) + ' 页'}</span>
        <button type="button" disabled={loadingPage || offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>上一页</button>
        <button type="button" disabled={loadingPage || !page || offset + 20 >= page.total} onClick={() => setOffset(offset + 20)}>下一页</button>
      </div>

      {selected.length > 0 && !listError && <div className="action-batch-tools" role="group" aria-label="批量处理">

        {selected.length > 0 && <>
          <span>已选 {selected.length} 项</span>
          <button type="button" disabled={busy || loadingPage} onClick={() => void runBatch(view === 'open' ? 'complete' : 'restore')}>
            {view === 'open' ? '批量完成' : '批量恢复'}
          </button>
          <button type="button" className={armedOperation ? 'danger-action' : ''}
            disabled={busy || loadingPage} onClick={() => void runBatch(view === 'dismissed' ? 'purge' : 'dismiss')}>
            {armedOperation ? '确认' + (view === 'dismissed' ? '永久' : '') + '删除 ' + selected.length + ' 项' : view === 'dismissed' ? '永久删除' : '批量删除'}
          </button>
          {armedOperation && <button type="button" onClick={() => setArmedOperation(null)}>取消删除</button>}
        </>}
      </div>}

      {!listError && visibleActions.length > 0 ? (
        <div aria-label={view === 'open' ? '待处理事项' : view === 'done' ? '已完成事项' : '已删除事项'}
          aria-busy={loadingPage} className="action-list" role="list">
          {visibleActions.map(action => (
            <article className={'action-row priority-' + action.priority} key={action.id} role="listitem">
              <div className="action-copy">
                <span className="action-row-heading">
                  <strong>{action.title}</strong>
                  <span>优先级 {action.priorityScore.toLocaleString('zh-CN', { maximumFractionDigits: 3 })}</span>
                </span>
                {action.notes && <span className="action-note">{action.notes}</span>}
                <span className="action-meta">{sourceLabel(action)} · {dueLabel(action.dueAt)}</span>
                {view === 'open' && snapshot?.focus.currentActionIds.includes(action.id) && (
                  <button
                    aria-label={(snapshot.focus.activeActionId === action.id ? '取消进行中 ' : '设为进行中 ') + action.title}
                    aria-pressed={snapshot.focus.activeActionId === action.id}
                    className="action-focus-toggle"
                    disabled={busy || loadingPage}
                    onClick={() => void changeFocus({ activeActionId: snapshot.focus.activeActionId === action.id ? null : action.id })}
                    type="button"
                  >
                    <FocusIcon />
                    <span>{snapshot.focus.activeActionId === action.id ? '正在进行' : '设为进行中'}</span>
                  </button>
                )}
              </div>
              <div className="action-row-controls">
                <label className="action-selection">
                  <input type="checkbox" aria-label={'选择 ' + action.title} disabled={busy || loadingPage}
                    checked={selected.includes(action.id)} onChange={event => {
                      setSelected(ids => event.target.checked ? [...ids, action.id] : ids.filter(id => id !== action.id));
                      setArmedOperation(null);
                    }} />
                </label>
                {view !== 'dismissed' && <button disabled={busy || loadingPage} onClick={() => beginEdit(action)} type="button">编辑</button>}
                <button aria-label={(view === 'open' ? '完成 ' : '恢复 ') + action.title}
                  disabled={busy || loadingPage}
                  onClick={() => void onUpdate({ id: action.id, status: view === 'open' ? 'done' : 'open' })} type="button">
                  {view === 'open' ? <><CheckIcon /><span>完成</span></> : '恢复'}
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : !listError && !loadingPage ? (
        <div className="panel-empty" role="status">
          <strong>{queryText || due !== 'all' ? '没有符合筛选条件的事项' : view === 'open' ? '暂时没有待处理事项' : view === 'done' ? '还没有完成记录' : '没有已删除事项'}</strong>
          <span>{queryText || due !== 'all' ? '调整关键词或时间筛选后重试。' : view === 'open' ? '记录新事项后会显示在这里。' : view === 'done' ? '完成事项后会显示在这里。' : '删除事项后，可在这里恢复或永久清理。'}</span>
        </div>
      ) : null}
    </div>
  );
}

export default ActionsPanel;
