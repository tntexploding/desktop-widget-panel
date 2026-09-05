import { useId, useMemo } from 'react';
import type {
  AssistantAction,
  AssistantActionSnapshot,
} from '../../shared/types';
import { FocusIcon, WarningIcon } from './icons';

interface FocusPanelProps {
  error: string;
  snapshot: AssistantActionSnapshot | null;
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

function FocusTaskRow({
  action,
  active,
  current,
  rank,
}: {
  action: AssistantAction;
  active: boolean;
  current: boolean;
  rank: number;
}) {
  return (
    <li className={active ? 'focus-task is-active' : 'focus-task'}>
      <div aria-hidden="true" className="focus-rank">{rank}</div>
      <div className="focus-task-copy">
        <div className="focus-task-heading">
          <strong>{action.title}</strong>
          <span>优先级 {scoreLabel(action.priorityScore)}</span>
        </div>
        {action.notes && <p>{action.notes}</p>}
        <span className="focus-task-meta">
          {active ? '正在进行' : current ? '当前关注' : '排队等候'} · {dueLabel(action.dueAt)}
        </span>
      </div>
    </li>
  );
}

function FocusPanel({ error, snapshot }: FocusPanelProps) {
  const headingId = useId();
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

  return (
    <div className="focus-panel">
      <div className="panel-intro focus-intro">
        <FocusIcon />
        <div>
          <h1>当前关注</h1>
          <p>按优先级展示前 {snapshot?.focus.limit || 3} 项，其余依次排队。</p>
        </div>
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
          <section aria-labelledby={`${headingId}-current-heading`} className="focus-section">
            <div className="focus-section-heading">
              <h2 id={`${headingId}-current-heading`}>正式关注</h2>
              <span>{current.length}/{snapshot.focus.limit}</span>
            </div>
            {current.length ? (
              <ol className="focus-task-list">
                {current.map((action, index) => (
                  <FocusTaskRow
                    action={action}
                    active={snapshot.focus.activeActionId === action.id}
                    current
                    key={action.id}
                    rank={index + 1}
                  />
                ))}
              </ol>
            ) : (
              <div className="focus-empty" role="status">
                <strong>还没有正式关注事项</strong>
                <span>在“事项”页记录内容后，会按优先级显示在这里。</span>
              </div>
            )}
          </section>

          <section aria-labelledby={`${headingId}-queue-heading`} className="focus-section focus-queue-section">
            <div className="focus-section-heading">
              <h2 id={`${headingId}-queue-heading`}>排队等候</h2>
              <span>{snapshot.counts.queued}</span>
            </div>
            {queued.length ? (
              <ol className="focus-task-list focus-queue-list" start={current.length + 1}>
                {queued.map((action, index) => (
                  <FocusTaskRow
                    action={action}
                    active={false}
                    current={false}
                    key={action.id}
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
