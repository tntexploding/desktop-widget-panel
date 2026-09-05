import { contextBridge, ipcRenderer } from 'electron';
import type {
  AgendaItemMutationResult,
  AgendaSnapshot,
  ConfigurationConnectionKind,
  ConfigurationPathKind,
  CreateManualAgendaEventRequest,
  PersonalConfigDraft,
  QQRuntimeStatus,
  SettingsSectionTarget,
  UpdateAgendaItemRequest,
  UpdateAssistantControlSettingsRequest,
  UpdateManualAgendaEventRequest,
} from '../shared/types';

function subscribe<T>(
  channel: string,
  callback: (data: T) => void,
): () => void {
  const listener = (_event: Electron.IpcRendererEvent, data: T) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('settingsAPI', {
  reportRendererError: (data: { message: string; stack?: string; source?: string }) =>
    ipcRenderer.invoke('desktopRuntime:reportRendererError', data),
  getTheme: () => ipcRenderer.invoke('settings:getTheme'),
  getConfigurationSnapshot: (options?: { probeRuntime?: boolean }) =>
    ipcRenderer.invoke('configuration:getSnapshot', options),
  savePersonalConfig: (draft: PersonalConfigDraft) =>
    ipcRenderer.invoke('configuration:save', draft),
  revealPersonalConfig: () => ipcRenderer.invoke('configuration:reveal'),
  pickConfigurationPath: (kind: ConfigurationPathKind) =>
    ipcRenderer.invoke('configuration:pickPath', kind),
  testConfigurationConnection: (
    kind: ConfigurationConnectionKind,
    draft: PersonalConfigDraft,
  ) => ipcRenderer.invoke('configuration:testConnection', kind, draft),
  getAssistantControlSnapshot: () => ipcRenderer.invoke('assistantControl:getSnapshot'),
  updateAssistantControlSettings: (patch: UpdateAssistantControlSettingsRequest) =>
    ipcRenderer.invoke('assistantControl:updateSettings', patch),
  getAgendaSnapshot: (options?: { upcomingCount?: number }): Promise<AgendaSnapshot> =>
    ipcRenderer.invoke('agenda:getSnapshot', options),
  updateAgendaItem: (request: UpdateAgendaItemRequest): Promise<AgendaItemMutationResult> =>
    ipcRenderer.invoke('agenda:updateItem', request),
  setAgendaItemHidden: (itemId: string, hidden: boolean): Promise<AgendaItemMutationResult> =>
    ipcRenderer.invoke('agenda:setItemHidden', itemId, hidden),
  resetAgendaItem: (itemId: string): Promise<AgendaItemMutationResult> =>
    ipcRenderer.invoke('agenda:resetItem', itemId),
  getManualAgendaEvents: () => ipcRenderer.invoke('agenda:getManualEvents'),
  createManualAgendaEvent: (request: CreateManualAgendaEventRequest) =>
    ipcRenderer.invoke('agenda:createManualEvent', request),
  updateManualAgendaEvent: (request: UpdateManualAgendaEventRequest) =>
    ipcRenderer.invoke('agenda:updateManualEvent', request),
  deleteManualAgendaEvent: (eventId: string) =>
    ipcRenderer.invoke('agenda:deleteManualEvent', eventId),
  getQQRuntimeStatus: () => ipcRenderer.invoke('qqRuntime:getStatus'),
  onQQRuntimeStatus: (callback: (data: QQRuntimeStatus) => void) =>
    subscribe<QQRuntimeStatus>('qq-runtime-status', callback),
  onNavigate: (callback: (section: SettingsSectionTarget) => void) =>
    subscribe<SettingsSectionTarget>('settings-navigate', callback),
});
