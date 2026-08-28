import React, { useMemo } from 'react';
import type { AggregationSimulationRequest } from '../../shared/types';

function splitKeywords(value: string): string[] {
  return [...new Set(value.split(/[，,\n]/).map((item) => item.trim()).filter(Boolean))];
}

function prioritiesToText(value?: Record<string, number>): string {
  return Object.entries(value || {}).map(([name, priority]) => `${name}=${priority}`).join('，');
}

function parsePriorities(value: string): Record<string, number> {
  return Object.fromEntries(value.split(/[，,\n]/).map((item) => item.trim()).filter(Boolean).map((item) => {
    const [name, priority = '1'] = item.split('=').map((part) => part.trim());
    return [name, Math.min(5, Math.max(0.5, Number(priority) || 1))];
  }));
}

function AggregationLabInputPanel({ request, busy, onChange, onRun, onImport, onLoadSample }: {
  request: AggregationSimulationRequest;
  busy: boolean;
  onChange: (request: AggregationSimulationRequest) => void;
  onRun: () => void;
  onImport: () => void;
  onLoadSample: () => void;
}) {
  const positive = useMemo(() => request.interests.positiveKeywords.join('，'), [request.interests.positiveKeywords]);
  const announcements = useMemo(() => request.interests.announcementKeywords.join('，'), [request.interests.announcementKeywords]);
  const negative = useMemo(() => request.interests.negativeKeywords.join('，'), [request.interests.negativeKeywords]);
  const updateInterests = (patch: Partial<AggregationSimulationRequest['interests']>) => onChange({
    ...request,
    interests: { ...request.interests, ...patch },
  });

  return (
    <section className="aggregation-lab-input" aria-labelledby="aggregation-lab-input-title">
      <div className="aggregation-lab-panel-heading">
        <div>
          <span>INPUT / FIXTURE</span>
          <strong id="aggregation-lab-input-title">模拟消息</strong>
        </div>
        <span title={request.sourceName}>{request.sourceName || '未命名'}</span>
      </div>
      <label className="aggregation-lab-field is-source">
        <span>每行：群名 | 发送者 | 消息</span>
        <textarea
          value={request.sourceText}
          spellCheck={false}
          onChange={(event) => onChange({ ...request, sourceText: event.target.value, feedback: undefined })}
          placeholder="班级群 | 张同学 | 通知：下周课程调整……"
        />
        <small>也支持 JSON 数组或 {`{ "messages": [...] }`}。</small>
      </label>
      <div className="aggregation-lab-keyword-grid">
        <label className="aggregation-lab-field">
          <span>兴趣词</span>
          <textarea rows={2} value={positive} onChange={(event) => updateInterests({ positiveKeywords: splitKeywords(event.target.value) })} />
        </label>
        <label className="aggregation-lab-field">
          <span>通知词</span>
          <textarea rows={2} value={announcements} onChange={(event) => updateInterests({ announcementKeywords: splitKeywords(event.target.value) })} />
        </label>
      </div>
      <label className="aggregation-lab-field">
        <span>降权词</span>
        <input value={negative} onChange={(event) => updateInterests({ negativeKeywords: splitKeywords(event.target.value) })} placeholder="广告，拼单" />
      </label>
      <label className="aggregation-lab-field">
        <span>群优先级</span>
        <input
          value={prioritiesToText(request.groupPriorities)}
          onChange={(event) => onChange({ ...request, groupPriorities: parsePriorities(event.target.value) })}
          placeholder="班级群=3，技术群=2"
        />
      </label>
      <div className="aggregation-lab-numbers">
        <label>
          <span>主题窗</span>
          <input type="number" min={10} max={1440} value={request.topicWindowMinutes} onChange={(event) => onChange({ ...request, topicWindowMinutes: Number(event.target.value) })} />
          <em>分钟</em>
        </label>
        <label>
          <span>上限</span>
          <input type="number" min={1} max={100} value={request.maxTopics} onChange={(event) => onChange({ ...request, maxTopics: Number(event.target.value) })} />
          <em>主题</em>
        </label>
      </div>
      <div className="aggregation-lab-input-actions">
        <button type="button" onClick={onLoadSample}>载入样例</button>
        <button type="button" onClick={onImport}>导入文件</button>
        <button type="button" className="is-primary" disabled={busy} onClick={onRun}>{busy ? '计算中' : '运行模拟'}</button>
      </div>
    </section>
  );
}

export default AggregationLabInputPanel;
