import React, { FormEvent, useState } from 'react';
import type { CreateAssistantActionRequest } from '../../shared/types';

function targetFromInput(value: string): CreateAssistantActionRequest['target'] {
  const target = value.trim();
  if (!target) return undefined;
  return { type: /^https?:\/\//i.test(target) ? 'url' : 'file', value: target };
}

function AssistantActionComposer({ busy, onCreate }: {
  busy: boolean;
  onCreate: (request: CreateAssistantActionRequest) => Promise<boolean>;
}) {
  const [title, setTitle] = useState('');
  const [priorityScore, setPriorityScore] = useState('50');
  const [dueAt, setDueAt] = useState('');
  const [target, setTarget] = useState('');
  const [expanded, setExpanded] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    const created = await onCreate({
      title,
      priorityScore: Number(priorityScore),
      dueAt: dueAt || undefined,
      target: targetFromInput(target),
      source: 'manual',
    });
    if (!created) return;
    setTitle('');
    setDueAt('');
    setTarget('');
    setExpanded(false);
  };

  return (
    <form className="assistant-action-composer" onSubmit={(event) => void submit(event)}>
      <div className="assistant-action-capture-row">
        <label className="assistant-action-title-field">
          <span>快速捕获行动</span>
          <input
            aria-label="快速捕获行动"
            value={title}
            maxLength={240}
            required
            placeholder="例如：整理本周资料"
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="assistant-action-options-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? '收起' : '设置'}
        </button>
        <button type="submit" className="assistant-action-primary" disabled={busy || !title.trim()}>
          {busy ? '保存中' : '加入'}
        </button>
      </div>
      {expanded && (
        <div className="assistant-action-options">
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
            <span>计划时间</span>
            <input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} />
          </label>
          <label className="assistant-action-target-field">
            <span>打开目标（可选）</span>
            <input
              value={target}
              maxLength={2048}
              placeholder="https://www.bilibili.com 或本地绝对路径"
              onChange={(event) => setTarget(event.target.value)}
            />
          </label>
        </div>
      )}
    </form>
  );
}

export default AssistantActionComposer;
