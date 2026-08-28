import React from 'react';
import type { PersonalConfigDraft } from '../../shared/types';
import { ConfigTextField } from './ConfigurationFormControls';

type AgendaDraft = PersonalConfigDraft['agenda'];

const DEFAULT_PERIODS = {
  '1-2': { start: '08:00', end: '09:45' },
  '3-4': { start: '10:05', end: '11:50' },
  '5-6': { start: '14:00', end: '15:45' },
  '7-8': { start: '16:05', end: '17:50' },
  '9-10': { start: '18:40', end: '20:25' },
  '11-12': { start: '20:45', end: '22:30' },
};

function AgendaConfigEditor({ value, onChange }: { value: AgendaDraft; onChange: (value: AgendaDraft) => void }) {
  const term = value.term;
  if (!term) {
    return (
      <div className="configuration-editor-empty">
        <strong>学校课表尚未启用</strong>
        <span>手动日程仍可正常使用。</span>
        <button type="button" onClick={() => onChange({ term: {
          id: 'current-term',
          label: '当前学期',
          timezone: 'Asia/Shanghai',
          utcOffset: '+08:00',
          weekOneMonday: '',
          sourcePath: '',
          sheetName: '班级课表',
          periods: DEFAULT_PERIODS,
        } })}>启用学校课表</button>
      </div>
    );
  }

  const update = (patch: Partial<typeof term>) => onChange({ term: { ...term, ...patch } });
  const updatePeriod = (key: string, field: 'start' | 'end', next: string) => update({
    periods: { ...term.periods, [key]: { ...term.periods[key], [field]: next } },
  });

  return (
    <div className="configuration-editor-section">
      <div className="configuration-form-grid">
        <ConfigTextField label="学期名称" value={term.label} onChange={(label) => update({ label })} />
        <ConfigTextField label="第一周星期一" type="date" value={term.weekOneMonday} onChange={(weekOneMonday) => update({ weekOneMonday })} />
      </div>
      <ConfigTextField label="课表文件" value={term.sourcePath} onChange={(sourcePath) => update({ sourcePath })} placeholder="D:\\...\\课表.xls" />
      <div className="configuration-form-grid">
        <ConfigTextField label="工作表" value={term.sheetName} onChange={(sheetName) => update({ sheetName })} />
        <ConfigTextField label="时区" value={term.timezone} onChange={(timezone) => update({ timezone })} />
      </div>
      <div className="configuration-periods" aria-label="课程节次时间">
        <div className="configuration-subtitle">节次时间</div>
        {Object.entries(term.periods).map(([key, period]) => (
          <div className="configuration-period-row" key={key}>
            <span>{key}</span>
            <input aria-label={`${key} 开始时间`} type="time" value={period.start} onChange={(event) => updatePeriod(key, 'start', event.target.value)} />
            <i>—</i>
            <input aria-label={`${key} 结束时间`} type="time" value={period.end} onChange={(event) => updatePeriod(key, 'end', event.target.value)} />
          </div>
        ))}
      </div>
      <button type="button" className="configuration-danger-link" onClick={() => onChange({ term: null })}>停用学校课表</button>
    </div>
  );
}

export default AgendaConfigEditor;
