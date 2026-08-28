import React from 'react';
import type { DiagnosticCategory, DiagnosticCheck } from '../../shared/types';

const CATEGORIES: Array<{ id: DiagnosticCategory; label: string }> = [
  { id: 'configuration', label: '配置' },
  { id: 'agenda', label: '日程' },
  { id: 'qq', label: 'QQ 运行态' },
  { id: 'aggregation', label: '信息聚合' },
  { id: 'relay', label: '设备中继' },
  { id: 'privacy', label: '隐私与存储' },
];

const STATUS_LABELS = {
  pass: '通过',
  warning: '提示',
  fail: '失败',
  skipped: '跳过',
};

function DiagnosticCheckList({ checks, showPassed }: { checks: DiagnosticCheck[]; showPassed: boolean }) {
  const visible = showPassed ? checks : checks.filter((check) => check.status !== 'pass');
  if (visible.length === 0) {
    return (
      <div className="configuration-all-clear" role="status">
        <strong>当前没有待处理项</strong>
        <span>可在磁贴设置中显示全部通过项。</span>
      </div>
    );
  }
  return (
    <div className="diagnostic-groups">
      {CATEGORIES.map((category) => {
        const items = visible.filter((check) => check.category === category.id);
        if (items.length === 0) return null;
        return (
          <section className="diagnostic-group" key={category.id} aria-labelledby={`diagnostic-${category.id}`}>
            <h3 id={`diagnostic-${category.id}`}>{category.label}</h3>
            <ul>
              {items.map((check) => (
                <li key={check.id} className={`diagnostic-row status-${check.status}`}>
                  <span className="diagnostic-indicator" aria-hidden="true" />
                  <div className="diagnostic-copy">
                    <div>
                      <strong>{check.label}</strong>
                      <em>{STATUS_LABELS[check.status]}</em>
                    </div>
                    <span>{check.summary}</span>
                    {check.detail && <code title={check.detail}>{check.detail}</code>}
                    {check.recommendation && <small>{check.recommendation}</small>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export default DiagnosticCheckList;
