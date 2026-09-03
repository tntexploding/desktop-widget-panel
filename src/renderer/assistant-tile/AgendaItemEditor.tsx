import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { AgendaItem, UpdateAgendaItemRequest } from '../../shared/types';
import { ChevronIcon } from './icons';

interface AgendaItemEditorProps {
  item: AgendaItem;
  onCancel: () => void;
  onHide: (itemId: string) => Promise<boolean>;
  onReset: (itemId: string) => Promise<boolean>;
  onSave: (request: UpdateAgendaItemRequest) => Promise<boolean>;
}

function toLocalInput(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function toInstant(value: string): string | null {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function AgendaItemEditor({ item, onCancel, onHide, onReset, onSave }: AgendaItemEditorProps) {
  const formId = useId();
  const [title, setTitle] = useState(item.title);
  const [start, setStart] = useState(() => toLocalInput(item.start));
  const [end, setEnd] = useState(() => toLocalInput(item.end));
  const [location, setLocation] = useState(item.location || '');
  const [teacher, setTeacher] = useState(item.teacher || '');
  const [note, setNote] = useState(item.note || '');
  const [unifiedNote, setUnifiedNote] = useState(item.unifiedNote || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setTitle(item.title);
    setStart(toLocalInput(item.start));
    setEnd(toLocalInput(item.end));
    setLocation(item.location || '');
    setTeacher(item.teacher || '');
    setNote(item.note || '');
    setUnifiedNote(item.unifiedNote || '');
    setError('');
    setConfirmDelete(false);
  }, [item]);

  const cancelOnEscape = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const normalizedStart = toInstant(start);
    const normalizedEnd = toInstant(end);
    if (!title.trim()) {
      setError('标题不能为空');
      return;
    }
    if (!normalizedStart || !normalizedEnd) {
      setError('请填写有效的开始和结束时间');
      return;
    }
    if (new Date(normalizedEnd) < new Date(normalizedStart)) {
      setError('结束时间不能早于开始时间');
      return;
    }
    setBusy(true);
    setError('');
    const saved = await onSave({
      id: item.id,
      title: title.trim(),
      start: normalizedStart,
      end: normalizedEnd,
      location,
      teacher,
      note,
      unifiedNote,
    });
    setBusy(false);
    if (saved) onCancel();
  };

  const hideItem = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    if (await onHide(item.id)) onCancel();
    setBusy(false);
  };

  const resetItem = async () => {
    setBusy(true);
    if (await onReset(item.id)) onCancel();
    setBusy(false);
  };

  return (
    <form
      className="item-editor"
      onKeyDown={cancelOnEscape}
      onSubmit={(event) => void submit(event)}
    >
      <header className="editor-heading">
        <button
          aria-label="返回日程"
          className="icon-button editor-back"
          onClick={onCancel}
          type="button"
        >
          <ChevronIcon />
        </button>
        <div>
          <h1>编辑事项</h1>
          <p>修改当前条目；统一备注会同步到同一系列。</p>
        </div>
      </header>

      <label htmlFor={`${formId}-title`}>
        标题
        <input
          autoFocus
          disabled={busy}
          id={`${formId}-title`}
          maxLength={240}
          onChange={(event) => setTitle(event.target.value)}
          required
          value={title}
        />
      </label>

      <div className="editor-time-grid">
        <div>
          <label htmlFor={`${formId}-start`}>开始</label>
          <input
            disabled={busy}
            id={`${formId}-start`}
            onChange={(event) => setStart(event.target.value)}
            required
            type="datetime-local"
            value={start}
          />
        </div>
        <div>
          <label htmlFor={`${formId}-end`}>结束</label>
          <input
            disabled={busy}
            id={`${formId}-end`}
            onChange={(event) => setEnd(event.target.value)}
            required
            type="datetime-local"
            value={end}
          />
        </div>
      </div>

      <div className="editor-field-grid">
        <div>
          <label htmlFor={`${formId}-location`}>地点</label>
          <input
            disabled={busy}
            id={`${formId}-location`}
            maxLength={256}
            onChange={(event) => setLocation(event.target.value)}
            value={location}
          />
        </div>
        <div>
          <label htmlFor={`${formId}-teacher`}>相关人员</label>
          <input
            disabled={busy}
            id={`${formId}-teacher`}
            maxLength={256}
            onChange={(event) => setTeacher(event.target.value)}
            value={teacher}
          />
        </div>
      </div>

      <label className="editor-note-field" htmlFor={`${formId}-note`}>
        <span>本次备注</span>
        <span className="editor-field-hint" id={`${formId}-note-hint`}>
          只显示在当前这一次发生项中。
        </span>
        <textarea
          aria-describedby={`${formId}-note-hint`}
          disabled={busy}
          id={`${formId}-note`}
          maxLength={4000}
          onChange={(event) => setNote(event.target.value)}
          placeholder="补充本次需要留意的变化"
          rows={3}
          value={note}
        />
      </label>

      <label className="editor-note-field" htmlFor={`${formId}-unified-note`}>
        <span>统一备注</span>
        <span className="editor-field-hint" id={`${formId}-unified-note-hint`}>
          同一循环或导入系列中的所有条目共享。
        </span>
        <textarea
          aria-describedby={`${formId}-unified-note-hint`}
          disabled={busy}
          id={`${formId}-unified-note`}
          maxLength={4000}
          onChange={(event) => setUnifiedNote(event.target.value)}
          placeholder="填写整个系列都需要保留的信息"
          rows={3}
          value={unifiedNote}
        />
      </label>

      {error && (
        <div className="editor-error" role="alert">
          {error}
        </div>
      )}

      <footer className="editor-actions">
        <button disabled={busy} onClick={onCancel} type="button">
          取消
        </button>
        {item.customized && (
          <button disabled={busy} onClick={() => void resetItem()} type="button">
            恢复本次内容
          </button>
        )}
        <button
          className={confirmDelete ? 'danger-action is-confirming' : 'danger-action'}
          disabled={busy}
          onClick={() => void hideItem()}
          type="button"
        >
          {confirmDelete ? '确认删除' : '删除'}
        </button>
        <button className="primary-action" disabled={busy || !title.trim()} type="submit">
          {busy ? '保存中…' : '保存'}
        </button>
      </footer>
    </form>
  );
}

export default AgendaItemEditor;
