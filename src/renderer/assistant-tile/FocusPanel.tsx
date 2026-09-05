import { useEffect, useId, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import type {
  AssistantAction,
  AssistantActionSnapshot,
  CreateAssistantActionRequest,
  UpdateAssistantActionRequest,
  UpdateAssistantFocusRequest,
} from '../../shared/types';
import { CheckIcon, FocusIcon, PlusIcon, WarningIcon } from './icons';

interface FocusPanelProps {
  error: string;
  snapshot: AssistantActionSnapshot | null;
  onCreate: (request: CreateAssistantActionRequest) => Promise<boolean>;
  onUpdate: (request: UpdateAssistantActionRequest) => Promise<boolean>;
  onUpdateFocus: (request: UpdateAssistantFocusRequest) => Promise<boolean>;
}

function scoreLabel(score: number): string {
  return score.toLocaleString('zh-CN', { maximumFractionDigits: 3 });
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

function PriorityScoreInput({
  action,
  onUpdate,
}: {
  action: AssistantAction;
  onUpdate: (request: UpdateAssistantActionRequest) => Promise<boolean>;
}) {
  const [value, setValue] = useState(String(action.priorityScore));
  const [busy, setBusy] = useState(false);

  useEffect(() => setValue(String(action.priorityScore)), [action.priorityScore]);

  const save = async () => {
    const parsed = Number(value);
    if (!value.trim() || !Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      setValue(String(action.priorityScore));
      return;
    }
    if (parsed === action.priorityScore) return;
    setBusy(true);
    const updated = await onUpdate({ id: action.id, priorityScore: parsed });
    setBusy(false);
    if (!updated) setValue(String(action.priorityScore));
  };

  const saveOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    event.currentTarget.blur();
  };

  return (
    <label className="focus-score-field">
      <span>优先级</span>
      <input
        aria-label={`${action.title} 的综合优先级，0 到 100，数值越大越靠前`}
        disabled={busy}
        inputMode="decimal"
        max="100"
        min="0"
        onBlur={() => void save()}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={saveOnEnter}
        step="0.001"
        type="number"
        value={value}
      />
    </label>
  );
}

function FocusTaskRow({
  action,
  active,
  current,
  rank,
  confirmingRemoval,
  onConfirmRemoval,
  onSetActive,
  onUpdate,
}: {
  action: AssistantAction;
  active: boolean;
  current: boolean;
  rank: number;
  confirmingRemoval: boolean;
  onConfirmRemoval: (actionId: string) => void;
  onSetActive: (actionId: string | null) => Promise<boolean>;
  onUpdate: (request: UpdateAssistantActionRequest) => Promise<boolean>;
}) {
  return (
    <li className={active ? 'focus-task is-active' : 'focus-task'}>
      <div aria-hidden="true" className="focus-rank">{rank}</div>
      <div className="focus-task-copy">
        <div className="focus-task-heading">
          <strong>{action.title}</strong>
          <span>{scoreLabel(action.priorityScore)}</span>
        </div>
        {action.notes && <p>{action.notes}</p>}
        <span className="focus-task-meta">
          {current ? '当前关注' : '排队等候'} · {dueLabel(action.dueAt)}
        </span>
      </div>
      <PriorityScoreInput action={action} onUpdate={onUpdate} />
      <div className="focus-task-actions" aria-label={`${action.title} 的操作`}>
        {current && (
          <button
            aria-pressed={active}
            className={active ? 'focus-active-toggle is-active' : 'focus-active-toggle'}
            onClick={() => void onSetActive(active ? null : action.id)}
            type="button"
          >
            <FocusIcon />
            <span>{active ? '正在进行' : '设为进行中'}</span>
          </button>
        )}
        <button onClick={() => void onUpdate({ id: action.id, status: 'done' })} type="button">
          <CheckIcon />
          <span>完成</span>
        </button>
        <button
          className={confirmingRemoval ? 'focus-remove is-confirming' : 'focus-remove'}
          onClick={() => {
            if (confirmingRemoval) void onUpdate({ id: action.id, status: 'dismissed' });
            else onConfirmRemoval(action.id);
          }}
          type="button"
        >
          {confirmingRemoval ? '确认删除' : '删除事项'}
        </button>
      </div>
    </li>
  );
}

function FocusPanel({ error, snapshot, onCreate, onUpdate, onUpdateFocus }: FocusPanelProps) {
  const formId = useId();
  const [title, setTitle] = useState('');
  const [score, setScore] = useState('50');
  const [busy, setBusy] = useState(false);
  const [confirmRemovalId, setConfirmRemovalId] = useState('');
  const actionById = useMemo(
    () => new Map((snapshot?.actions || []).map((action) => [action.id, action])),
    [snapshot],
  );
  const current = useMemo(
    () => (snapshot?.focus.currentActionIds || []).map((id) => actionById.get(id)).filter((action): action is AssistantAction => Boolean(action)),
    [actionById, snapshot],
  );
  const queued = useMemo(
    () => (snapshot?.focus.queuedActionIds || []).map((id) => actionById.get(id)).filter((action): action is AssistantAction => Boolean(action)),
    [actionById, snapshot],
  );

  useEffect(() => {
    if (confirmRemovalId && !actionById.has(confirmRemovalId)) setConfirmRemovalId('');
  }, [actionById, confirmRemovalId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsedScore = Number(score);
    if (!title.trim() || !score.trim() || !Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 100) return;
    setBusy(true);
    const created = await onCreate({
      title: title.trim(),
      priorityScore: parsedScore,
      source: 'manual',
    });
    setBusy(false);
    if (created) setTitle('');
  };

  const setActive = (actionId: string | null) => onUpdateFocus({ activeActionId: actionId });

  return (
    <div className="focus-panel">
      <div className="panel-intro focus-intro">
        <FocusIcon />
        <div>
          <h1>当前关注</h1>
          <p>与事项共用记录，按优先级选出前 {snapshot?.focus.limit || 3} 项。</p>
        </div>
      </div>

      <form className="focus-capture" onSubmit={(event) => void submit(event)}>
        <label className="visually-hidden" htmlFor={`${formId}-title`}>新增事项</label>
        <input
          autoComplete="off"
          disabled={busy}
          id={`${formId}-title`}
          maxLength={240}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="记录一件事项…"
          value={title}
        />
        <label className="focus-capture-score" htmlFor={`${formId}-score`}>
          <span>优先级</span>
          <input
            disabled={busy}
            id={`${formId}-score`}
            inputMode="decimal"
            max="100"
            min="0"
            onChange={(event) => setScore(event.target.value)}
            required
            step="0.001"
            type="number"
            value={score}
          />
        </label>
        <button
          aria-label="记录事项"
          className="primary-action"
          disabled={busy || !title.trim()}
          type="submit"
        >
          <PlusIcon />
        </button>
      </form>

      <div className="focus-rule-row">
        <span>同时呈现</span>
        <label>
          <span className="visually-hidden">当前关注事项数量</span>
          <select
            aria-label="当前关注事项数量"
            disabled={!snapshot}
            onChange={(event) => void onUpdateFocus({ limit: Number(event.target.value) })}
            value={snapshot?.focus.limit || 3}
          >
            {[1, 2, 3, 4, 5].map((limit) => <option key={limit} value={limit}>{limit} 项</option>)}
          </select>
        </label>
        <small>{snapshot?.counts.queued || 0} 项正在排队</small>
      </div>

      {error && (
        <div className="critical-message" role="alert">
          <WarningIcon />
          <div><strong>当前关注暂时不可用</strong><span>{error}</span></div>
        </div>
      )}
      {snapshot?.persistenceWarning && <div className="info-message" role="status">{snapshot.persistenceWarning}</div>}
      {!snapshot && !error ? (
        <div aria-busy="true" aria-label="正在读取当前关注" className="expanded-loading" role="status">
          <span /><span /><span />
        </div>
      ) : null}

      {snapshot && !error && (
        <>
          <section aria-labelledby={`${formId}-current-heading`} className="focus-section">
            <div className="focus-section-heading">
              <h2 id={`${formId}-current-heading`}>正式关注</h2>
              <span>{current.length}/{snapshot.focus.limit}</span>
            </div>
            {current.length ? (
              <ol className="focus-task-list">
                {current.map((action, index) => (
                  <FocusTaskRow
                    action={action}
                    active={snapshot.focus.activeActionId === action.id}
                    confirmingRemoval={confirmRemovalId === action.id}
                    current
                    key={action.id}
                    onConfirmRemoval={setConfirmRemovalId}
                    onSetActive={setActive}
                    onUpdate={onUpdate}
                    rank={index + 1}
                  />
                ))}
              </ol>
            ) : (
              <div className="focus-empty" role="status">
                <strong>还没有正式关注事项</strong>
                <span>记录事项后会按优先级自动进入这里。</span>
              </div>
            )}
            <p className="focus-active-hint">
              {snapshot.focus.activeActionId
                ? '紧凑卡片正在显示已标记的进行中事项。'
                : '未标记进行中事项时，当前关注的紧凑卡片显示日期和时间。'}
            </p>
          </section>

          <section aria-labelledby={`${formId}-queue-heading`} className="focus-section focus-queue-section">
            <div className="focus-section-heading">
              <h2 id={`${formId}-queue-heading`}>排队等候</h2>
              <span>{snapshot.counts.queued}</span>
            </div>
            {queued.length ? (
              <ol className="focus-task-list focus-queue-list" start={current.length + 1}>
                {queued.map((action, index) => (
                  <FocusTaskRow
                    action={action}
                    active={false}
                    confirmingRemoval={confirmRemovalId === action.id}
                    current={false}
                    key={action.id}
                    onConfirmRemoval={setConfirmRemovalId}
                    onSetActive={setActive}
                    onUpdate={onUpdate}
                    rank={current.length + index + 1}
                  />
                ))}
              </ol>
            ) : (
              <p className="focus-queue-empty">超出关注上限的事项会自动排在这里。</p>
            )}
          </section>
          {queued.length < snapshot.counts.queued && (
            <p className="focus-queue-empty">当前显示前 {queued.length} 项排队事项，共 {snapshot.counts.queued} 项。可在事项页搜索或翻页查看全部记录。</p>
          )}
        </>
      )}
    </div>
  );
}

export default FocusPanel;
