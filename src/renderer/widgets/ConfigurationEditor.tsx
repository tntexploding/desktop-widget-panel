import React, { useState } from 'react';
import type { PersonalConfigDraft } from '../../shared/types';
import AgendaConfigEditor from './AgendaConfigEditor';
import AggregationConfigEditor from './AggregationConfigEditor';
import QQConfigEditor from './QQConfigEditor';
import BriefRelayConfigEditor from './BriefRelayConfigEditor';

type Section = 'agenda' | 'aggregation' | 'relay' | 'qq';

const SECTIONS: Array<{ id: Section; label: string }> = [
  { id: 'agenda', label: '日程' },
  { id: 'aggregation', label: '聚合' },
  { id: 'relay', label: '设备' },
  { id: 'qq', label: 'QQ' },
];

function ConfigurationEditor({ draft, onChange }: {
  draft: PersonalConfigDraft;
  onChange: (draft: PersonalConfigDraft) => void;
}) {
  const [section, setSection] = useState<Section>('agenda');
  return (
    <div className="configuration-editor">
      <div className="configuration-section-tabs" role="group" aria-label="配置分区">
        {SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={section === item.id}
            onClick={() => setSection(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="configuration-editor-scroll">
        {section === 'agenda' && (
          <AgendaConfigEditor value={draft.agenda} onChange={(agenda) => onChange({ ...draft, agenda })} />
        )}
        {section === 'aggregation' && (
          <AggregationConfigEditor
            value={draft.informationAggregation}
            onChange={(informationAggregation) => onChange({ ...draft, informationAggregation })}
          />
        )}
        {section === 'relay' && (
          <BriefRelayConfigEditor
            value={draft.briefRelay}
            onChange={(briefRelay) => onChange({ ...draft, briefRelay })}
          />
        )}
        {section === 'qq' && (
          <QQConfigEditor value={draft.qqRuntime} onChange={(qqRuntime) => onChange({ ...draft, qqRuntime })} />
        )}
      </div>
    </div>
  );
}

export default ConfigurationEditor;
