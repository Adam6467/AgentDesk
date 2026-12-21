import { contextBridge, ipcRenderer } from 'electron';
import { AgentDeskAPI, AgentEvent } from '../shared/types';

const api: AgentDeskAPI = {
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getSystemStatus: () => ipcRenderer.invoke('system:status'),
  getVault: () => ipcRenderer.invoke('vault:get'),
  saveKey: (input) => ipcRenderer.invoke('vault:saveKey', input),
  deleteKey: (keyId) => ipcRenderer.invoke('vault:deleteKey', keyId),
  saveModelSelection: (selection) => ipcRenderer.invoke('vault:saveModels', selection),
  testKey: (keyId, model) => ipcRenderer.invoke('llm:test', keyId, model),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (partial) => ipcRenderer.invoke('settings:save', partial),
  pickFolder: () => ipcRenderer.invoke('settings:pickFolder'),
  getRemoteInfo: () => ipcRenderer.invoke('remote:info'),
  rotatePairingCode: () => ipcRenderer.invoke('remote:rotateCode'),
  listTasks: () => ipcRenderer.invoke('tasks:list'),
  enqueueTask: (prompt, source) => ipcRenderer.invoke('tasks:enqueue', prompt, source),
  cancelTask: (taskId) => ipcRenderer.invoke('tasks:cancel', taskId),
  deleteTask: (taskId) => ipcRenderer.invoke('tasks:delete', taskId),
  sendChat: (requestId, messages) => ipcRenderer.invoke('agent:chat', requestId, messages),
  cancelChat: (requestId) => ipcRenderer.invoke('agent:cancel', requestId),
  listApprovals: () => ipcRenderer.invoke('safety:approvals'),
  resolveApproval: (id, approved) => ipcRenderer.invoke('safety:resolve', id, approved),
  emergencyStop: () => ipcRenderer.invoke('safety:stop'),
  listLogs: (limit) => ipcRenderer.invoke('logs:list', limit),
  undoLog: (logId) => ipcRenderer.invoke('logs:undo', logId),
  clearLogs: () => ipcRenderer.invoke('logs:clear'),
  listTools: () => ipcRenderer.invoke('tools:list'),
  listCustomTools: () => ipcRenderer.invoke('tools:listCustom'),
  saveCustomTool: (tool) => ipcRenderer.invoke('tools:saveCustom', tool),
  deleteCustomTool: (id) => ipcRenderer.invoke('tools:deleteCustom', id),
  listMemory: () => ipcRenderer.invoke('memory:list'),
  saveMemory: (category, key, content) => ipcRenderer.invoke('memory:save', category, key, content),
  deleteMemory: (id) => ipcRenderer.invoke('memory:delete', id),
  onEvent: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, ev: AgentEvent) => cb(ev);
    ipcRenderer.on('agent:event', handler);
    return () => ipcRenderer.removeListener('agent:event', handler);
  },
};

contextBridge.exposeInMainWorld('agentdesk', api);