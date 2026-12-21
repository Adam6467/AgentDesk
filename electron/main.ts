import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Tray } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AgentChatResponse, AgentEvent, AppSettings, ApprovalRequest, ChatMessage, ModelSelection, SaveKeyInput, SystemSnapshot, TaskSource } from '../shared/types';
import { AgentEngine } from './core/agent';
import { DatabaseService } from './core/db';
import { LLMService } from './core/llm';
import { TaskQueue } from './core/queue';
import { TelegramService } from './remote/telegram';
import { RemoteWebServer } from './remote/webServer';
import { SafetyController } from './security/safety';
import { VaultService } from './security/vault';
import { ToolRegistry } from './tools/registry';

const vault = new VaultService();
const db = new DatabaseService();
const safety = new SafetyController();
const llm = new LLMService(vault);
const tools = new ToolRegistry(db, safety);
const agent = new AgentEngine(llm, tools, db);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
const activeChats = new Map<string, AbortController>();
let telegram: TelegramService;
let webServer: RemoteWebServer;
let queue: TaskQueue;

function emit(event: AgentEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('agent:event', event);
}

function createTray(): void {
  const icon = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAQAAAC1+jfqAAAAJ0lEQVR42mP8z8AARIQMDAwMhC0gVg9wQWgBqK6R5Q2gUQQ2AAAA//8DAB8uB2+cQ2kFAAAAAElFTkSuQmCC');
  tray = new Tray(icon);
  tray.setToolTip('AgentDesk');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open AgentDesk', click: () => mainWindow?.show() },
    { label: 'Emergency Stop', click: () => safety.emergencyStop() },
    { type: 'separator' },
    { label: 'Quit', click: () => { isQuitting = true; app.quit(); } },
  ]));
  tray.on('double-click', () => mainWindow?.show());
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1180, height: 780, minWidth: 760, minHeight: 540, backgroundColor: '#f5f5f7', title: 'AgentDesk', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) mainWindow.loadURL(devUrl);
  else mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  mainWindow.on('close', (e) => {
    if (!isQuitting && db.getSettings().minimizeToTray) { e.preventDefault(); mainWindow?.hide(); }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

function getSystemStatus(): SystemSnapshot {
  let diskFreeGb: number | null = null; let diskTotalGb: number | null = null;
  try {
    const st = fs.statfsSync(db.getSettings().allowedFolders[0] || os.homedir());
    diskFreeGb = Number(((st.bavail * st.bsize) / 1e9).toFixed(1));
    diskTotalGb = Number(((st.blocks * st.bsize) / 1e9).toFixed(1));
  } catch {}
  return {
    platform: `${os.platform()} ${os.release()}`, hostname: os.hostname(), cpus: os.cpus().length,
    memoryTotalGb: Number((os.totalmem() / 1e9).toFixed(1)), memoryFreeGb: Number((os.freemem() / 1e9).toFixed(1)),
    diskFreeGb, diskTotalGb, uptimeHours: Number((os.uptime() / 3600).toFixed(1)), emergencyStoppedAt: safety.getLastEmergencyStopAt(),
  };
}

function registerIpc(): void {
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), userDataPath: app.getPath('userData') }));
  ipcMain.handle('system:status', () => getSystemStatus());
  ipcMain.handle('vault:get', () => vault.getSnapshot());
  ipcMain.handle('vault:saveKey', (_e, input: SaveKeyInput) => vault.saveKey(input));
  ipcMain.handle('vault:deleteKey', (_e, id: string) => vault.deleteKey(id));
  ipcMain.handle('vault:saveModels', (_e, sel: ModelSelection) => vault.saveModelSelection(sel));
  ipcMain.handle('llm:test', (_e, keyId: string, model: string) => llm.testConnection(keyId, model));
  ipcMain.handle('settings:get', () => db.getSettings());
  ipcMain.handle('settings:save', (_e, partial: Partial<AppSettings>) => {
    const saved = db.saveSettings(partial);
    webServer.sync(); telegram.sync();
    emit({ type: 'remote_updated', payload: saved });
    return saved;
  });
  ipcMain.handle('settings:pickFolder', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
    return res.canceled ? null : res.filePaths[0] ?? null;
  });
  ipcMain.handle('remote:info', async () => {
    const web = await webServer.getPairingInfo();
    const tg = telegram.getStatus();
    return { ...web, telegramStatus: tg.status, telegramError: tg.error };
  });
  ipcMain.handle('remote:rotateCode', async () => {
    db.saveSettings({ pairingCode: crypto.randomBytes(4).toString('hex').toUpperCase(), telegramAllowedChatId: '' });
    const web = await webServer.getPairingInfo();
    const tg = telegram.getStatus();
    return { ...web, telegramStatus: tg.status, telegramError: tg.error };
  });
  ipcMain.handle('tasks:list', () => db.listTasks());
  ipcMain.handle('tasks:enqueue', (_e, prompt: string, source: TaskSource = 'desktop') => queue.enqueue(prompt, source));
  ipcMain.handle('tasks:cancel', (_e, id: string) => queue.cancel(id));
  ipcMain.handle('tasks:delete', (_e, id: string) => db.deleteTask(id));
  ipcMain.handle('agent:chat', async (_e, requestId: string, messages: ChatMessage[]): Promise<AgentChatResponse> => {
    const ctrl = new AbortController();
    activeChats.set(requestId, ctrl);
    const unregister = safety.registerAbortController(ctrl);
    try {
      const res = await agent.run({ taskId: `chat-${requestId}`, history: messages, signal: ctrl.signal });
      return {
        ok: true,
        message: {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, role: 'assistant', content: res.text, createdAt: new Date().toISOString(),
          meta: { provider: res.meta.provider, keyLabel: res.meta.keyLabel, model: res.meta.model, latencyMs: res.meta.latencyMs, usedFallback: res.meta.usedFallback, fallbackReason: res.meta.fallbackReason, steps: res.steps },
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: msg === 'ABORTED' || ctrl.signal.aborted ? 'Stopped.' : msg };
    } finally { unregister(); activeChats.delete(requestId); }
  });
  ipcMain.handle('agent:cancel', (_e, requestId: string) => {
    const ctrl = activeChats.get(requestId);
    if (!ctrl) return false;
    ctrl.abort(new Error('USER_CANCELLED'));
    activeChats.delete(requestId);
    return true;
  });
  ipcMain.handle('safety:approvals', () => safety.listPendingApprovals());
  ipcMain.handle('safety:resolve', (_e, id: string, approved: boolean) => safety.resolveApproval(id, approved));
  ipcMain.handle('safety:stop', () => { safety.emergencyStop(); db.addLog({ level: 'system', summary: 'Emergency Stop activated' }); return true; });
  ipcMain.handle('logs:list', (_e, limit?: number) => db.listLogs(limit));
  ipcMain.handle('logs:undo', (_e, logId: string) => {
    const { undo, undone } = db.getUndoPayload(logId);
    if (!undo) return { ok: false, message: 'No undo snapshot.' };
    if (undone) return { ok: false, message: 'Already undone.' };
    try { const msg = tools.undo(undo); db.markLogUndone(logId); db.addLog({ level: 'info', summary: 'Undid action', detail: msg }); return { ok: true, message: msg }; }
    catch (err) { return { ok: false, message: err instanceof Error ? err.message : String(err) }; }
  });
  ipcMain.handle('logs:clear', () => { db.clearLogs(); return true; });
  ipcMain.handle('tools:list', () => tools.listToolInfos());
  ipcMain.handle('tools:listCustom', () => db.listCustomTools());
  ipcMain.handle('tools:saveCustom', (_e, tool) => db.saveCustomTool(tool));
  ipcMain.handle('tools:deleteCustom', (_e, id: string) => db.deleteCustomTool(id));
  ipcMain.handle('memory:list', () => db.listMemory());
  ipcMain.handle('memory:save', (_e, cat, key, content) => db.saveMemory(cat, key, content));
  ipcMain.handle('memory:delete', (_e, id: string) => db.deleteMemory(id));
}

app.whenReady().then(async () => {
  await db.init();
  queue = new TaskQueue(db, agent, safety, {
    onTaskUpdated: (task) => { emit({ type: 'task_updated', payload: task }); telegram.notifyTask(task); },
    onStep: (task, step) => { emit({ type: 'task_updated', payload: task }); telegram.notifyStep(step); },
  });
  webServer = new RemoteWebServer(db, queue, safety);
  telegram = new TelegramService(db, queue, safety);
  safety.setListener((kind, data) => {
    if (kind === 'requested') {
      const req = data as ApprovalRequest;
      db.addLog({ taskId: req.taskId, level: 'approval', tool: req.tool, summary: `Approval requested: ${req.title}`, detail: req.description });
      emit({ type: 'approval_requested', payload: req });
      telegram.notifyApproval(req);
    } else if (kind === 'resolved') emit({ type: 'approval_resolved', payload: data });
    else if (kind === 'stop') emit({ type: 'emergency_stop', payload: data });
  });
  registerIpc(); createTray(); createWindow(); webServer.sync(); telegram.sync();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); else mainWindow?.show(); });
});

app.on('before-quit', () => { isQuitting = true; webServer?.stop(); telegram?.stop(); safety.emergencyStop(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !db.getSettings().minimizeToTray) app.quit(); });