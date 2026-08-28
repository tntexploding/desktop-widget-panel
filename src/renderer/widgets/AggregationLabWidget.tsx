import React, { useCallback, useEffect, useState } from 'react';
import type {
  AggregationSimulationDefaults,
  AggregationSimulationRequest,
  AggregationSimulationResult,
  AggregationSimulationTopic,
} from '../../shared/types';
import AggregationLabInputPanel from './AggregationLabInputPanel';
import AggregationLabResults from './AggregationLabResults';
import { actionRequestFromTopic } from './assistant-action-utils';
import './AggregationLabWidget.css';

function requestFromDefaults(defaults: AggregationSimulationDefaults): AggregationSimulationRequest {
  return {
    sourceText: defaults.sourceText,
    sourceName: defaults.sourceName,
    topicWindowMinutes: defaults.topicWindowMinutes,
    maxTopics: defaults.maxTopics,
    interests: defaults.interests,
    groupPriorities: defaults.groupPriorities,
  };
}

function AggregationLabWidget() {
  const [defaults, setDefaults] = useState<AggregationSimulationDefaults | null>(null);
  const [request, setRequest] = useState<AggregationSimulationRequest | null>(null);
  const [result, setResult] = useState<AggregationSimulationResult | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [busy, setBusy] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const applyResult = useCallback((next: AggregationSimulationResult) => {
    setResult(next);
    setSelectedId((current) => next.topics.some((topic) => topic.id === current) ? current : (next.topics[0]?.id || ''));
  }, []);

  const run = useCallback(async (nextRequest: AggregationSimulationRequest) => {
    if (!window.electronAPI?.runAggregationSimulation) {
      setError('聚合实验室仅在桌面应用中可用');
      setBusy(false);
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = await window.electronAPI.runAggregationSimulation(nextRequest);
      applyResult(next);
      setRequest({ ...nextRequest, feedback: next.feedback, feedbackAction: undefined });
    } catch (runError: any) {
      setError(runError?.message || '本地模拟失败');
    } finally {
      setBusy(false);
    }
  }, [applyResult]);

  const loadDefaults = useCallback(async () => {
    if (!window.electronAPI?.getAggregationSimulationDefaults) {
      setError('聚合实验室仅在桌面应用中可用');
      setBusy(false);
      return;
    }
    setBusy(true);
    try {
      const nextDefaults = await window.electronAPI.getAggregationSimulationDefaults();
      const nextRequest = requestFromDefaults(nextDefaults);
      setDefaults(nextDefaults);
      setRequest(nextRequest);
      await run(nextRequest);
    } catch (loadError: any) {
      setError(loadError?.message || '读取实验室默认值失败');
      setBusy(false);
    }
  }, [run]);

  useEffect(() => { void loadDefaults(); }, [loadDefaults]);

  const importSource = async () => {
    if (!request || !window.electronAPI?.importAggregationSimulationSource) return;
    const imported = await window.electronAPI.importAggregationSimulationSource();
    if (!imported.success) {
      if (!imported.cancelled) setError(imported.error || '导入失败');
      return;
    }
    const nextRequest = {
      ...request,
      sourceText: imported.sourceText || '',
      sourceName: imported.sourceName || '导入文件',
      feedback: undefined,
    };
    setRequest(nextRequest);
    await run(nextRequest);
  };

  const feedback = async (topic: AggregationSimulationTopic, action: 'interested' | 'ignored' | 'clear') => {
    if (!request) return;
    await run({ ...request, feedback: result?.feedback, feedbackAction: { topicId: topic.id, feedback: action } });
  };

  const resetLearning = async () => {
    if (!request) return;
    await run({ ...request, feedback: { topics: {}, learnedKeywordWeights: {} } });
  };

  const exportResult = async () => {
    if (!request || !result || !window.electronAPI?.exportAggregationSimulation) return;
    const exported = await window.electronAPI.exportAggregationSimulation({ request, result });
    if (exported.success) setNotice('模拟输入、主题与评分轨迹已导出。');
    else if (!exported.cancelled) setError(exported.error || '导出失败');
  };

  const createAction = async (topic: AggregationSimulationTopic) => {
    if (!window.electronAPI?.createAssistantAction) return;
    setActionBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await window.electronAPI.createAssistantAction(
        actionRequestFromTopic(topic, 'aggregation-simulation', result?.sourceName || '聚合实验室'),
      );
      setNotice(saved.created === false ? '该模拟主题已经在行动收件箱中。' : '模拟主题已转为本地行动。');
    } catch (actionError: any) {
      setError(actionError?.message || '主题转为行动失败');
    } finally {
      setActionBusy(false);
    }
  };

  if (!request) {
    return (
      <div className="aggregation-lab aggregation-lab-loading" aria-busy="true">
        <div className="aggregation-lab-skeleton short" />
        <div className="aggregation-lab-skeleton" />
      </div>
    );
  }

  return (
    <section className="aggregation-lab" aria-label="群聊聚合仿真实验室" aria-live="polite">
      <div className="aggregation-lab-banner">
        <span>LOCAL SANDBOX</span>
        <strong>生产聚合引擎</strong>
        <span>0 次 QQ / 网络请求</span>
      </div>
      {(error || notice) && <div className={`aggregation-lab-notice ${error ? 'is-error' : ''}`} role={error ? 'alert' : 'status'}>{error || notice}</div>}
      <div className="aggregation-lab-workspace">
        <AggregationLabInputPanel
          request={request}
          busy={busy}
          onChange={setRequest}
          onRun={() => void run(request)}
          onImport={() => void importSource()}
          onLoadSample={() => {
            if (!defaults) return;
            const next = requestFromDefaults(defaults);
            setRequest(next);
            void run(next);
          }}
        />
        <AggregationLabResults
          result={result}
          selectedId={selectedId}
          busy={busy}
          actionBusy={actionBusy}
          onSelect={setSelectedId}
          onFeedback={(topic, action) => void feedback(topic, action)}
          onCreateAction={(topic) => void createAction(topic)}
          onResetLearning={() => void resetLearning()}
          onExport={() => void exportResult()}
        />
      </div>
    </section>
  );
}

export default AggregationLabWidget;
