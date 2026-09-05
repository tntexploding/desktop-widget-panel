import React, { useState } from 'react';
import type { CreateAssistantActionRequest } from '../../../shared/types';

interface AssistantQuickCaptureProps {
  busy: boolean;
  onCreate: (request: CreateAssistantActionRequest) => Promise<boolean>;
}

type SchedulePreset = 'none' | 'today-evening' | 'tomorrow-morning';

function dueAtForPreset(preset: SchedulePreset): string | undefined {
  if (preset === 'none') return undefined;
  const date = new Date();
  if (preset === 'today-evening') {
    date.setHours(21, 0, 0, 0);
    if (date.getTime() <= Date.now()) date.setDate(date.getDate() + 1);
  } else {
    date.setDate(date.getDate() + 1);
    date.setHours(9, 0, 0, 0);
  }
  return date.toISOString();
}

function AssistantQuickCapture({ busy, onCreate }: AssistantQuickCaptureProps) {
  const [title, setTitle] = useState('');
  const [priorityScore, setPriorityScore] = useState('50');
  const [schedule, setSchedule] = useState<SchedulePreset>('none');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalizedTitle = title.trim();
    if (!normalizedTitle || busy) return;
    const created = await onCreate({
      title: normalizedTitle,
      priorityScore: Number(priorityScore),
      dueAt: dueAtForPreset(schedule),
      source: 'manual',
      sourceLabel: '助手快捷记录',
    });
    if (created) {
      setTitle('');
      setSchedule('none');
    }
  };

  return (
    <form className="assistant-capture" onSubmit={submit} aria-label="快速记录事项">
      <div className="assistant-section-heading">
        <span>CAPTURE / 01</span>
        <h3>先记下来，再决定何时处理</h3>
      </div>
      <label className="assistant-capture-input">
        <span>事项</span>
        <input
          data-assistant-capture
          type="text"
          value={title}
          maxLength={240}
          autoComplete="off"
          placeholder="输入后按 Enter 加入行动收件箱"
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <div className="assistant-capture-options">
        <label>
          <span>综合优先级</span>
          <input
            aria-label="综合优先级，0 到 100，数值越大越靠前"
            inputMode="decimal"
            max="100"
            min="0"
            onChange={(event) => setPriorityScore(event.target.value)}
            required
            step="0.001"
            type="number"
            value={priorityScore}
          />
        </label>
        <label>
          <span>安排</span>
          <select value={schedule} onChange={(event) => setSchedule(event.target.value as SchedulePreset)}>
            <option value="none">稍后整理</option>
            <option value="today-evening">最近的 21:00</option>
            <option value="tomorrow-morning">明早 09:00</option>
          </select>
        </label>
        <button type="submit" className="assistant-primary-action" disabled={busy || !title.trim()}>
          {busy ? '记录中' : '加入收件箱'}
        </button>
      </div>
    </form>
  );
}

export default AssistantQuickCapture;
