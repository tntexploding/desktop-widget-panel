import React, { useState, useEffect, useCallback, useId, useRef } from 'react';
import { WidgetSettings } from '../../shared/types';
import './TaskSchedulerWidget.css';

// ===== 数据结构 =====
type TaskTriggerType = 'once' | 'daily' | 'weekly' | 'interval';
type TaskStatus = 'idle' | 'running' | 'success' | 'error' | 'disabled';
type NotifyChannel = 'qq' | 'custom';

interface TaskNotifyConfig {
  enabled: boolean;
  channel: NotifyChannel;
  qqTargetType?: 'group' | 'private';
  qqTargetId?: string;
  customUrl?: string;
  customMethod?: 'GET' | 'POST';
  customHeaders?: string;
  customBodyTemplate?: string;
  onStart?: boolean;
  onSuccess?: boolean;
  onError?: boolean;
}

interface TaskConfig {
  id: string;
  name: string;
  enabled: boolean;
  target: string;
  targetType: 'file' | 'url' | 'command' | 'qqmessage';
  args?: string;
  workDir?: string;
  qqMessageType?: 'group' | 'private';
  qqMessageTarget?: string;
  triggerType: TaskTriggerType;
  triggerTime?: string;
  triggerDays?: number[];
  triggerInterval?: number;
  notify: TaskNotifyConfig;
  syncToCalendar?: boolean;
  syncToLauncher?: boolean;
  // runtime
  status?: TaskStatus;
  lastRun?: string;
  lastResult?: string;
  nextRun?: string;
}

interface TaskLogEntry {
  taskId: string;
  taskName: string;
  timestamp: string;
  event: 'start' | 'success' | 'error' | 'output';
  message: string;
}

interface TaskSchedulerSettings extends WidgetSettings {
  tasks?: TaskConfig[];
}

type ViewMode = 'tasks' | 'logs';

const TRIGGER_LABELS: Record<TaskTriggerType, string> = {
  once: '单次',
  daily: '每天',
  weekly: '每周',
  interval: '间隔',
};

const DAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

const defaultNotify: TaskNotifyConfig = {
  enabled: false,
  channel: 'qq',
  qqTargetType: 'group',
  qqTargetId: '',
  customUrl: '',
  customMethod: 'POST',
  customHeaders: '',
  customBodyTemplate: '',
  onStart: true,
  onSuccess: true,
  onError: true,
};

const defaultTask = (): Omit<TaskConfig, 'id'> => ({
  name: '',
  enabled: true,
  target: '',
  targetType: 'file',
  args: '',
  workDir: '',
  qqMessageType: 'group',
  qqMessageTarget: '',
  triggerType: 'daily',
  triggerTime: '09:00',
  triggerDays: [1, 2, 3, 4, 5],
  triggerInterval: 3600,
  notify: { ...defaultNotify },
  syncToCalendar: false,
  syncToLauncher: false,
});

function generateId(): string {
  return `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function formatTrigger(task: TaskConfig): string {
  switch (task.triggerType) {
    case 'once':
      return task.triggerTime ? new Date(task.triggerTime).toLocaleString('zh-CN') : '未设置';
    case 'daily':
      return `每天 ${task.triggerTime || '--:--'}`;
    case 'weekly': {
      const days = (task.triggerDays || []).map((d) => DAY_LABELS[d]).join('');
      return `每周${days} ${task.triggerTime || '--:--'}`;
    }
    case 'interval':
      return `每 ${task.triggerInterval || 0}s`;
    default:
      return '';
  }
}

function formatLogTime(ts: string): string {
  const d = new Date(ts);
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// ===== 任务编辑表单 =====
interface TaskFormProps {
  initial?: Omit<TaskConfig, 'id'>;
  onSave: (data: Omit<TaskConfig, 'id'>) => void;
  onCancel: () => void;
  isEdit?: boolean;
}

function TaskForm({ initial, onSave, onCancel, isEdit }: TaskFormProps) {
  const [form, setForm] = useState(initial || defaultTask());
  const formId = useId();
  const previousFocusRef = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const onCancelRef = useRef(onCancel);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const update = (patch: Partial<typeof form>) => setForm((p) => ({ ...p, ...patch }));
  const updateNotify = (patch: Partial<TaskNotifyConfig>) =>
    setForm((p) => ({ ...p, notify: { ...p.notify, ...patch } }));

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    const focusFrame = window.requestAnimationFrame(() => nameInputRef.current?.focus());
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancelRef.current();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('keydown', closeOnEscape);
      previousFocusRef.current?.focus();
    };
  }, []);

  const toggleDay = (day: number) => {
    const days = form.triggerDays || [];
    const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort();
    update({ triggerDays: next });
  };

  return (
    <div className="task-form-overlay" role="dialog" aria-modal="true" aria-labelledby={`${formId}-title`} onMouseDown={(e) => e.stopPropagation()}>
      <div className="task-form-title" id={`${formId}-title`}>{isEdit ? '编辑任务' : '添加任务'}</div>

      <div className="task-form-section">基本</div>
      <div className="task-form-row">
        <span className="task-form-label">名称</span>
        <input ref={nameInputRef} autoFocus aria-label="任务名称" className="task-form-input" value={form.name} onChange={(e) => update({ name: e.target.value })} placeholder="任务名称" />
      </div>
      <div className="task-form-row">
        <span className="task-form-label">类型</span>
        <select aria-label="任务类型" className="task-form-select" value={form.targetType} onChange={(e) => update({ targetType: e.target.value as any })}>
          <option value="file">文件/程序</option>
          <option value="url">URL</option>
          <option value="command">命令</option>
          <option value="qqmessage">QQ 消息</option>
        </select>
      </div>
      {form.targetType === 'qqmessage' && (
        <>
          <div className="task-form-row">
            <span className="task-form-label">发送到</span>
            <select aria-label="QQ 发送类型" className="task-form-select" value={form.qqMessageType || 'group'} onChange={(e) => update({ qqMessageType: e.target.value as any })}>
              <option value="group">群聊</option>
              <option value="private">好友</option>
            </select>
          </div>
          <div className="task-form-row">
            <span className="task-form-label">目标 ID</span>
            <input aria-label="QQ 目标 ID" className="task-form-input" value={form.qqMessageTarget || ''} onChange={(e) => update({ qqMessageTarget: e.target.value })} placeholder="群号或 QQ 号" />
          </div>
          <div className="task-form-row">
            <span className="task-form-label">消息内容</span>
            <textarea aria-label="QQ 消息内容" className="task-form-textarea" value={form.target} onChange={(e) => update({ target: e.target.value })} placeholder="要发送的消息内容" rows={3} />
          </div>
        </>
      )}
      {form.targetType !== 'qqmessage' && (
        <div className="task-form-row">
          <span className="task-form-label">目标</span>
          <input aria-label="任务目标" className="task-form-input" value={form.target} onChange={(e) => update({ target: e.target.value })} placeholder={form.targetType === 'url' ? 'https://...' : form.targetType === 'command' ? '命令行' : '文件路径'} />
        </div>
      )}
      {form.targetType === 'command' && (
        <>
          <div className="task-form-row">
            <span className="task-form-label">参数</span>
            <input aria-label="命令参数" className="task-form-input" value={form.args || ''} onChange={(e) => update({ args: e.target.value })} placeholder="可选" />
          </div>
          <div className="task-form-row">
            <span className="task-form-label">工作目录</span>
            <input aria-label="命令工作目录" className="task-form-input" value={form.workDir || ''} onChange={(e) => update({ workDir: e.target.value })} placeholder="可选" />
          </div>
        </>
      )}

      <div className="task-form-section">调度</div>
      <div className="task-form-row">
        <span className="task-form-label">触发</span>
        <select aria-label="触发方式" className="task-form-select" value={form.triggerType} onChange={(e) => update({ triggerType: e.target.value as any })}>
          <option value="once">单次</option>
          <option value="daily">每天</option>
          <option value="weekly">每周</option>
          <option value="interval">间隔</option>
        </select>
      </div>
      {form.triggerType === 'once' && (
        <div className="task-form-row">
          <span className="task-form-label">时间</span>
          <input aria-label="单次触发时间" className="task-form-input" type="datetime-local" value={form.triggerTime || ''} onChange={(e) => update({ triggerTime: e.target.value })} />
        </div>
      )}
      {(form.triggerType === 'daily' || form.triggerType === 'weekly') && (
        <div className="task-form-row">
          <span className="task-form-label">时间</span>
          <input aria-label="每日或每周触发时间" className="task-form-input" type="time" value={form.triggerTime || '09:00'} onChange={(e) => update({ triggerTime: e.target.value })} />
        </div>
      )}
      {form.triggerType === 'weekly' && (
        <div className="task-form-row">
          <span className="task-form-label">星期</span>
          <div className="task-day-picker">
            {DAY_LABELS.map((label, i) => (
              <button type="button" key={i} aria-label={`星期${label}`} aria-pressed={(form.triggerDays || []).includes(i)} className={`task-day-btn ${(form.triggerDays || []).includes(i) ? 'selected' : ''}`} onClick={() => toggleDay(i)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      {form.triggerType === 'interval' && (
        <div className="task-form-row">
          <span className="task-form-label">间隔(秒)</span>
          <input aria-label="触发间隔秒数" className="task-form-input" type="number" min={10} max={31536000} value={form.triggerInterval || 3600} onChange={(e) => update({ triggerInterval: Number(e.target.value) })} />
        </div>
      )}

      <div className="task-form-section">通知</div>
      <div className="task-form-check">
        <input type="checkbox" id={`${formId}-notify-enabled`} checked={form.notify.enabled} onChange={(e) => updateNotify({ enabled: e.target.checked })} />
        <label htmlFor={`${formId}-notify-enabled`}>启用通知</label>
      </div>
      {form.notify.enabled && (
        <>
          <div className="task-form-row" style={{ marginTop: 4 }}>
            <span className="task-form-label">渠道</span>
            <select aria-label="通知渠道" className="task-form-select" value={form.notify.channel} onChange={(e) => updateNotify({ channel: e.target.value as any })}>
              <option value="qq">QQ Bot</option>
              <option value="custom">自定义 API</option>
            </select>
          </div>
          {form.notify.channel === 'qq' && (
            <>
              <div className="task-form-row">
                <span className="task-form-label">类型</span>
                <select aria-label="通知 QQ 类型" className="task-form-select" value={form.notify.qqTargetType || 'group'} onChange={(e) => updateNotify({ qqTargetType: e.target.value as any })}>
                  <option value="group">群聊</option>
                  <option value="private">好友</option>
                </select>
              </div>
              <div className="task-form-row">
                <span className="task-form-label">目标 ID</span>
                <input aria-label="通知 QQ 目标 ID" className="task-form-input" value={form.notify.qqTargetId || ''} onChange={(e) => updateNotify({ qqTargetId: e.target.value })} placeholder="群号或 QQ 号" />
              </div>
            </>
          )}
          {form.notify.channel === 'custom' && (
            <>
              <div className="task-form-row">
                <span className="task-form-label">URL</span>
                <input aria-label="通知接口 URL" className="task-form-input" value={form.notify.customUrl || ''} onChange={(e) => updateNotify({ customUrl: e.target.value })} placeholder="https://..." />
              </div>
              <div className="task-form-row">
                <span className="task-form-label">方法</span>
                <select aria-label="通知请求方法" className="task-form-select" value={form.notify.customMethod || 'POST'} onChange={(e) => updateNotify({ customMethod: e.target.value as any })}>
                  <option value="POST">POST</option>
                  <option value="GET">GET</option>
                </select>
              </div>
              <div className="task-form-row">
                <span className="task-form-label">Headers</span>
                <input aria-label="通知请求头" className="task-form-input" value={form.notify.customHeaders || ''} onChange={(e) => updateNotify({ customHeaders: e.target.value })} placeholder='{"Authorization":"..."}' />
              </div>
              <div className="task-form-row" style={{ alignItems: 'flex-start' }}>
                <span className="task-form-label">Body</span>
                <textarea aria-label="通知请求体模板" className="task-form-textarea" value={form.notify.customBodyTemplate || ''} onChange={(e) => updateNotify({ customBodyTemplate: e.target.value })} placeholder={'{{task}} {{status}} {{time}} {{message}}'} rows={3} />
              </div>
            </>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <div className="task-form-check">
              <input aria-label="任务启动时通知" type="checkbox" checked={form.notify.onStart ?? true} onChange={(e) => updateNotify({ onStart: e.target.checked })} />
              <label style={{ fontSize: 9, color: '#6aacce' }}>启动</label>
            </div>
            <div className="task-form-check">
              <input aria-label="任务成功时通知" type="checkbox" checked={form.notify.onSuccess ?? true} onChange={(e) => updateNotify({ onSuccess: e.target.checked })} />
              <label style={{ fontSize: 9, color: '#6aacce' }}>成功</label>
            </div>
            <div className="task-form-check">
              <input aria-label="任务失败时通知" type="checkbox" checked={form.notify.onError ?? true} onChange={(e) => updateNotify({ onError: e.target.checked })} />
              <label style={{ fontSize: 9, color: '#6aacce' }}>失败</label>
            </div>
          </div>
        </>
      )}

      <div className="task-form-section">联动</div>
      <div className="task-form-check">
        <input type="checkbox" id={`${formId}-sync-cal`} checked={form.syncToCalendar ?? false} onChange={(e) => update({ syncToCalendar: e.target.checked })} />
        <label htmlFor={`${formId}-sync-cal`}>同步到日程磁贴</label>
      </div>
      <div className="task-form-check">
        <input type="checkbox" id={`${formId}-sync-lnk`} checked={form.syncToLauncher ?? false} onChange={(e) => update({ syncToLauncher: e.target.checked })} />
        <label htmlFor={`${formId}-sync-lnk`}>同步到快捷启动磁贴</label>
      </div>

      <div className="task-form-actions">
        <button type="button" className="task-form-btn secondary" onClick={onCancel}>取消</button>
        <button type="button" className="task-form-btn primary" onClick={() => { if (form.name.trim() && form.target.trim()) onSave(form); }} disabled={!form.name.trim() || !form.target.trim()}>
          {isEdit ? '保存' : '添加'}
        </button>
      </div>
    </div>
  );
}

// ===== 主组件 =====
function TaskSchedulerWidget({ widgetId, settings, onSettingsChange }: {
  widgetId: string;
  settings?: Partial<TaskSchedulerSettings>;
  onSettingsChange?: (s: TaskSchedulerSettings) => void;
}) {
  const config: TaskSchedulerSettings = { tasks: [], ...settings };
  const style = config.style || {};
  const accent = style.accentColor || '#00d4ff';

  const [tasks, setTasks] = useState<TaskConfig[]>(config.tasks || []);
  const [view, setView] = useState<ViewMode>('tasks');
  const [logs, setLogs] = useState<TaskLogEntry[]>([]);
  const [formVisible, setFormVisible] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskConfig | null>(null);
  const [schedulerActive, setSchedulerActive] = useState(false);
  const logEndRef = useRef<HTMLDivElement>(null);

  const tasksRef = useRef(tasks);
  const configRef = useRef(config);
  const onChangeRef = useRef(onSettingsChange);
  tasksRef.current = tasks;
  configRef.current = config;
  onChangeRef.current = onSettingsChange;

  // 从 settings 同步
  useEffect(() => {
    setTasks(config.tasks || []);
  }, [settings?.tasks]);

  // 保存
  const saveTasks = useCallback((newTasks: TaskConfig[]) => {
    // 清除运行时状态再保存
    const cleaned = newTasks.map(({ status, lastRun, lastResult, nextRun, ...rest }) => rest as TaskConfig);
    onChangeRef.current?.({ ...configRef.current, tasks: cleaned });
  }, []);

  // 启动/停止调度器
  const toggleScheduler = useCallback(async () => {
    if (!window.electronAPI) return;
    if (schedulerActive) {
      const result = await window.electronAPI.stopScheduler(widgetId);
      if (result?.success) setSchedulerActive(false);
    } else {
      const result = await window.electronAPI.startScheduler({ ownerId: widgetId, tasks: tasksRef.current });
      setSchedulerActive(Boolean(result?.success));
    }
  }, [schedulerActive, widgetId]);

  // 启动时自动开启调度器
  useEffect(() => {
    if (!window.electronAPI?.startScheduler) return;
    if (tasks.length > 0) {
      window.electronAPI.startScheduler({ ownerId: widgetId, tasks }).then((result) => setSchedulerActive(Boolean(result?.success)));
    }
    return () => {
      window.electronAPI?.stopScheduler(widgetId);
    };
  }, [widgetId]);

  // 任务变化时更新调度器
  useEffect(() => {
    if (schedulerActive && window.electronAPI?.updateSchedulerTasks) {
      window.electronAPI.updateSchedulerTasks({ ownerId: widgetId, tasks });
    }
  }, [tasks, schedulerActive, widgetId]);

  // 监听任务状态更新
  useEffect(() => {
    if (!window.electronAPI?.onTaskUpdate) return;
    const unsubscribe = window.electronAPI.onTaskUpdate((data: any) => {
      setTasks((prev) => prev.map((t) =>
        t.id === data.id ? { ...t, status: data.status, lastRun: data.lastRun, lastResult: data.lastResult, nextRun: data.nextRun } : t
      ));
    });
    return unsubscribe;
  }, []);

  // 监听日志
  useEffect(() => {
    if (!window.electronAPI?.onTaskLog) return;
    const unsubscribe = window.electronAPI.onTaskLog((entry: TaskLogEntry) => {
      setLogs((prev) => [...prev.slice(-199), entry]);
    });
    return unsubscribe;
  }, []);

  // 加载历史日志
  useEffect(() => {
    if (!window.electronAPI?.getTaskLogs) return;
    window.electronAPI.getTaskLogs({ limit: 100 }).then((entries: TaskLogEntry[]) => {
      if (Array.isArray(entries)) setLogs(entries);
    });
  }, []);

  // 日志自动滚动
  useEffect(() => {
    if (view === 'logs') logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs, view]);

  // 跨磁贴联动
  const syncCrossWidget = useCallback((task: TaskConfig) => {
    if (!window.electronAPI) return;
    if (task.syncToCalendar) {
      const recurrenceMap: Record<string, string> = { once: 'none', daily: 'daily', weekly: 'weekly', interval: 'persistent' };

      // Build start time from task trigger config
      let startTime: string;
      if (task.triggerType === 'once' && task.triggerTime) {
        // once: triggerTime is already a full datetime-local string
        startTime = task.triggerTime;
      } else if ((task.triggerType === 'daily' || task.triggerType === 'weekly') && task.triggerTime) {
        // daily/weekly: triggerTime is "HH:MM", combine with today's date
        const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
        startTime = `${today}T${task.triggerTime}`;
      } else {
        startTime = new Date().toISOString().slice(0, 16);
      }

      const startDate = new Date(startTime);
      const endTime = new Date(startDate.getTime() + 300000).toISOString().slice(0, 16);

      window.electronAPI.addCalendarEvent({
        id: `task-cal-${task.id}`,
        title: `⚙ ${task.name}`,
        description: `自动任务: ${task.target}`,
        start: startTime,
        end: endTime,
        color: '#e8a735',
        allDay: false,
        recurrence: recurrenceMap[task.triggerType] || 'none',
        reminder: 5,
      });
    }
    if (task.syncToLauncher && task.targetType !== 'command') {
      window.electronAPI.addLauncherItem({
        id: `task-lnk-${task.id}`,
        label: task.name,
        target: task.target,
        icon: '',
        iconType: 'auto',
        customIcon: '',
      });
    }
  }, []);

  // 添加任务
  const handleAddTask = useCallback((data: Omit<TaskConfig, 'id'>) => {
    const newTask: TaskConfig = { ...data, id: generateId() };
    setTasks((prev) => {
      const next = [...prev, newTask];
      saveTasks(next);
      return next;
    });
    syncCrossWidget(newTask);
    setFormVisible(false);
  }, [saveTasks, syncCrossWidget]);

  // 编辑任务
  const handleEditTask = useCallback((data: Omit<TaskConfig, 'id'>) => {
    if (!editingTask) return;
    const updated = { ...data, id: editingTask.id } as TaskConfig;
    setTasks((prev) => {
      const next = prev.map((t) => t.id === editingTask.id ? updated : t);
      saveTasks(next);
      return next;
    });
    syncCrossWidget(updated);
    setEditingTask(null);
    setFormVisible(false);
  }, [editingTask, saveTasks, syncCrossWidget]);

  // 删除任务
  const handleDeleteTask = useCallback((id: string) => {
    setTasks((prev) => {
      const next = prev.filter((t) => t.id !== id);
      saveTasks(next);
      return next;
    });
  }, [saveTasks]);

  // 切换启用
  const toggleTaskEnabled = useCallback((id: string) => {
    setTasks((prev) => {
      const next = prev.map((t) => t.id === id ? { ...t, enabled: !t.enabled, status: !t.enabled ? 'idle' as TaskStatus : 'disabled' as TaskStatus } : t);
      saveTasks(next);
      return next;
    });
  }, [saveTasks]);

  // 立即执行
  const handleRunNow = useCallback(async (taskId: string) => {
    if (!window.electronAPI?.runTaskNow) return;
    await window.electronAPI.runTaskNow(taskId);
  }, []);

  // 终止
  const handleKill = useCallback(async (taskId: string) => {
    if (!window.electronAPI?.killTask) return;
    await window.electronAPI.killTask(taskId);
  }, []);

  const enabledCount = tasks.filter((t) => t.enabled).length;

  return (
    <div className="task-widget" style={{ position: 'relative' }}>
      {/* 顶部 */}
      <div className="task-header">
        <div className="task-header-left">
          <div className={`task-scheduler-dot ${schedulerActive ? 'active' : 'inactive'}`} />
          <span className="task-header-info">
            {schedulerActive ? `运行中 · ${enabledCount} 个任务` : '已停止'}
          </span>
        </div>
        <div className="task-header-actions">
          <button type="button" className="task-icon-btn" onClick={toggleScheduler} title={schedulerActive ? '停止调度' : '启动调度'} aria-label={schedulerActive ? '停止调度' : '启动调度'}>
            {schedulerActive ? '⏸' : '▶'}
          </button>
          <button type="button" className="task-icon-btn" onClick={() => { setEditingTask(null); setFormVisible(true); }} title="添加任务" aria-label="添加任务">+</button>
        </div>
      </div>

      {/* 视图切换 */}
      <div className="task-tabs">
        <button type="button" className={`task-tab ${view === 'tasks' ? 'active' : ''}`} aria-pressed={view === 'tasks'} onClick={() => setView('tasks')}>任务</button>
        <button type="button" className={`task-tab ${view === 'logs' ? 'active' : ''}`} aria-pressed={view === 'logs'} onClick={() => setView('logs')}>日志</button>
      </div>

      {/* 任务列表 */}
      {view === 'tasks' && (
        <div className="task-list">
          {tasks.length === 0 ? (
            <div className="task-empty">
              <span>暂无任务</span>
              <span className="task-empty-hint">点击 + 添加自动任务</span>
            </div>
          ) : (
            tasks.map((task) => (
              <div className="task-item" key={task.id}>
                <div className={`task-status-icon ${task.enabled ? (task.status || 'idle') : 'disabled'}`} />
                <div className="task-item-body">
                  <div className={`task-item-name ${!task.enabled ? 'disabled' : ''}`}>{task.name}</div>
                  <div className="task-item-meta">
                    {formatTrigger(task)}
                    {task.lastRun && ` · 上次: ${new Date(task.lastRun).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`}
                  </div>
                </div>
                <div className="task-item-actions">
                  {task.status === 'running' ? (
                    <button type="button" className="task-item-btn danger" onClick={() => handleKill(task.id)} title="终止" aria-label={`终止任务：${task.name}`}>⏹</button>
                  ) : (
                    <button type="button" className="task-item-btn" onClick={() => handleRunNow(task.id)} title="立即执行" aria-label={`立即执行任务：${task.name}`}>▶</button>
                  )}
                  <button type="button" className="task-item-btn" onClick={() => toggleTaskEnabled(task.id)} title={task.enabled ? '禁用' : '启用'} aria-label={`${task.enabled ? '禁用' : '启用'}任务：${task.name}`}>
                    {task.enabled ? '⏸' : '▶'}
                  </button>
                  <button type="button" className="task-item-btn" onClick={() => { setEditingTask(task); setFormVisible(true); }} title="编辑" aria-label={`编辑任务：${task.name}`}>✎</button>
                  <button type="button" className="task-item-btn danger" onClick={() => handleDeleteTask(task.id)} title="删除" aria-label={`删除任务：${task.name}`}>✕</button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* 日志 */}
      {view === 'logs' && (
        <div className="task-log-list">
          {logs.length === 0 ? (
            <div className="task-empty">
              <span>暂无日志</span>
            </div>
          ) : (
            logs.map((entry, i) => (
              <div className="task-log-entry" key={i}>
                <span className="task-log-time">{formatLogTime(entry.timestamp)}</span>
                <span className={`task-log-badge ${entry.event}`}>{entry.event}</span>
                <span className="task-log-task-name">{entry.taskName}</span>
                <span className="task-log-msg">{entry.message}</span>
              </div>
            ))
          )}
          <div ref={logEndRef} />
        </div>
      )}

      {/* 编辑表单 */}
      {formVisible && (
        <TaskForm
          initial={editingTask ? {
            name: editingTask.name, enabled: editingTask.enabled, target: editingTask.target,
            targetType: editingTask.targetType, args: editingTask.args, workDir: editingTask.workDir,
            qqMessageType: editingTask.qqMessageType, qqMessageTarget: editingTask.qqMessageTarget,
            triggerType: editingTask.triggerType, triggerTime: editingTask.triggerTime,
            triggerDays: editingTask.triggerDays, triggerInterval: editingTask.triggerInterval,
            notify: editingTask.notify || { ...defaultNotify },
            syncToCalendar: editingTask.syncToCalendar, syncToLauncher: editingTask.syncToLauncher,
          } : undefined}
          isEdit={!!editingTask}
          onSave={editingTask ? handleEditTask : handleAddTask}
          onCancel={() => { setFormVisible(false); setEditingTask(null); }}
        />
      )}
    </div>
  );
}

export default TaskSchedulerWidget;
