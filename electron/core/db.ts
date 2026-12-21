import { app } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import initSqlJs, { SqlDatabase } from 'sql.js';
import {
  ActivityLogEntry,
  AgentTask,
  AppSettings,
  CustomToolDef,
  MemoryItem,
  TaskSource,
  TaskStatus,
  UndoPayload,
} from '../../shared/types';

function resolveWasmPath(): string {
  const packedPath = path.join(process.resourcesPath, 'sql-wasm.wasm');
  if (fs.existsSync(packedPath)) return packedPath;
  return path.join(app.getAppPath(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
}

function defaultSettings(): AppSettings {
  return {
    allowedFolders: [path.join(app.getPath('documents'), 'AgentDesk')],
    theme: 'apple-light',
    accentColor: '#1d1d1f',
    webEnabled: true,
    webPort: 4789,
    tunnelUrl: '',
    telegramEnabled: false,
    telegramBotToken: '',
    telegramAllowedChatId: '',
    minimizeToTray: true,
    pairingCode: crypto.randomBytes(4).toString('hex').toUpperCase(),
  };
}

export class DatabaseService {
  private db: SqlDatabase | null = null;
  private dbPath = '';
  private backupDir = '';

  async init(): Promise<void> {
    this.dbPath = path.join(app.getPath('userData'), 'agentdesk.sqlite');
    this.backupDir = path.join(app.getPath('userData'), 'undo-backups');
    fs.mkdirSync(this.backupDir, { recursive: true });
    const wasmFile = resolveWasmPath();
    const SQL = await initSqlJs({ locateFile: () => wasmFile });
    this.db = fs.existsSync(this.dbPath)
      ? new SQL.Database(fs.readFileSync(this.dbPath))
      : new SQL.Database();
    this.migrate();
    for (const f of defaultSettings().allowedFolders) fs.mkdirSync(f, { recursive: true });
    this.persist();
  }

  getBackupDir(): string { return this.backupDir; }

  private getDb(): SqlDatabase {
    if (!this.db) throw new Error('Database not initialized');
    return this.db;
  }

  private migrate(): void {
    this.getDb().run(`
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, prompt TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL,
        result TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', current_step TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL, started_at TEXT NOT NULL DEFAULT '', finished_at TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS activity_logs (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL DEFAULT '', level TEXT NOT NULL, tool TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', undo_json TEXT NOT NULL DEFAULT '',
        undone INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS memory (
        id TEXT PRIMARY KEY, category TEXT NOT NULL, key TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS custom_tools (
        id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL, kind TEXT NOT NULL,
        target TEXT NOT NULL, method TEXT NOT NULL DEFAULT 'POST', parameters_json TEXT NOT NULL DEFAULT '{}',
        enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
      );
    `);
  }

  private persist(): void {
    const data = this.getDb().export();
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    const tmp = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(data));
    fs.renameSync(tmp, this.dbPath);
  }

  getSettings(): AppSettings {
    const base = defaultSettings();
    const stmt = this.getDb().prepare('SELECT key, value FROM settings');
    while (stmt.step()) {
      const row = stmt.getAsObject() as { key: string; value: string };
      try { (base as unknown as Record<string, unknown>)[row.key] = JSON.parse(row.value); } catch {}
    }
    stmt.free();
    return base;
  }

  saveSettings(partial: Partial<AppSettings>): AppSettings {
    const merged: AppSettings = { ...this.getSettings(), ...partial };
    const db = this.getDb();
    for (const [k, v] of Object.entries(merged)) {
      db.run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [k, JSON.stringify(v)]
      );
    }
    this.persist();
    return merged;
  }

  addTask(prompt: string, source: TaskSource = 'desktop'): AgentTask {
    const task: AgentTask = {
      id: crypto.randomUUID(),
      prompt: prompt.trim(),
      source,
      status: 'queued',
      result: '',
      error: '',
      currentStep: 'Waiting in queue',
      createdAt: new Date().toISOString(),
      startedAt: '',
      finishedAt: '',
    };
    this.getDb().run(
      `INSERT INTO tasks (id,prompt,source,status,result,error,current_step,created_at,started_at,finished_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [task.id, task.prompt, task.source, task.status, task.result, task.error, task.currentStep, task.createdAt, task.startedAt, task.finishedAt]
    );
    this.persist();
    return task;
  }

  updateTask(id: string, patch: Partial<{ status: TaskStatus; result: string; error: string; currentStep: string; startedAt: string; finishedAt: string }>): AgentTask | null {
    const existing = this.getTask(id);
    if (!existing) return null;
    const next: AgentTask = { ...existing, ...patch };
    this.getDb().run(
      `UPDATE tasks SET status=?, result=?, error=?, current_step=?, started_at=?, finished_at=? WHERE id=?`,
      [next.status, next.result, next.error, next.currentStep, next.startedAt, next.finishedAt, id]
    );
    this.persist();
    return next;
  }

  getTask(id: string): AgentTask | null {
    const stmt = this.getDb().prepare('SELECT * FROM tasks WHERE id=?');
    stmt.bind([id]);
    const found = stmt.step() ? this.mapTask(stmt.getAsObject()) : null;
    stmt.free();
    return found;
  }

  listTasks(): AgentTask[] {
    const out: AgentTask[] = [];
    const stmt = this.getDb().prepare('SELECT * FROM tasks ORDER BY created_at DESC LIMIT 150');
    while (stmt.step()) out.push(this.mapTask(stmt.getAsObject()));
    stmt.free();
    return out;
  }

  getNextQueuedTask(): AgentTask | null {
    const stmt = this.getDb().prepare("SELECT * FROM tasks WHERE status='queued' ORDER BY created_at ASC LIMIT 1");
    const found = stmt.step() ? this.mapTask(stmt.getAsObject()) : null;
    stmt.free();
    return found;
  }

  deleteTask(id: string): boolean {
    this.getDb().run('DELETE FROM tasks WHERE id=?', [id]);
    this.persist();
    return true;
  }

  private mapTask(row: Record<string, unknown>): AgentTask {
    return {
      id: String(row.id ?? ''),
      prompt: String(row.prompt ?? ''),
      source: (row.source as TaskSource) ?? 'desktop',
      status: (row.status as TaskStatus) ?? 'queued',
      result: String(row.result ?? ''),
      error: String(row.error ?? ''),
      currentStep: String(row.current_step ?? ''),
      createdAt: String(row.created_at ?? ''),
      startedAt: String(row.started_at ?? ''),
      finishedAt: String(row.finished_at ?? ''),
    };
  }

  addLog(params: { taskId?: string; level: ActivityLogEntry['level']; tool?: string; summary: string; detail?: string; undo?: UndoPayload }): ActivityLogEntry {
    const entry: ActivityLogEntry = {
      id: crypto.randomUUID(),
      taskId: params.taskId ?? '',
      level: params.level,
      tool: params.tool ?? '',
      summary: params.summary,
      detail: (params.detail ?? '').slice(0, 2000),
      canUndo: Boolean(params.undo),
      undone: false,
      createdAt: new Date().toISOString(),
    };
    this.getDb().run(
      `INSERT INTO activity_logs (id,task_id,level,tool,summary,detail,undo_json,undone,created_at) VALUES (?,?,?,?,?,?,?,0,?)`,
      [entry.id, entry.taskId, entry.level, entry.tool, entry.summary, entry.detail, params.undo ? JSON.stringify(params.undo) : '', entry.createdAt]
    );
    this.persist();
    return entry;
  }

  listLogs(limit = 200): ActivityLogEntry[] {
    const out: ActivityLogEntry[] = [];
    const stmt = this.getDb().prepare('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT ?');
    stmt.bind([limit]);
    while (stmt.step()) {
      const r = stmt.getAsObject();
      out.push({
        id: String(r.id ?? ''),
        taskId: String(r.task_id ?? ''),
        level: (r.level as ActivityLogEntry['level']) ?? 'info',
        tool: String(r.tool ?? ''),
        summary: String(r.summary ?? ''),
        detail: String(r.detail ?? ''),
        canUndo: Boolean(r.undo_json),
        undone: Boolean(r.undone),
        createdAt: String(r.created_at ?? ''),
      });
    }
    stmt.free();
    return out;
  }

  getUndoPayload(logId: string): { undo: UndoPayload | null; undone: boolean } {
    const stmt = this.getDb().prepare('SELECT undo_json, undone FROM activity_logs WHERE id=?');
    stmt.bind([logId]);
    if (!stmt.step()) { stmt.free(); return { undo: null, undone: false }; }
    const r = stmt.getAsObject();
    stmt.free();
    const raw = String(r.undo_json ?? '');
    return { undo: raw ? (JSON.parse(raw) as UndoPayload) : null, undone: Boolean(r.undone) };
  }

  markLogUndone(logId: string): void {
    this.getDb().run('UPDATE activity_logs SET undone=1 WHERE id=?', [logId]);
    this.persist();
  }

  clearLogs(): void {
    this.getDb().run('DELETE FROM activity_logs');
    this.persist();
  }

  saveMemory(category: MemoryItem['category'], key: string, content: string): MemoryItem[] {
    this.getDb().run(
      'INSERT INTO memory (id, category, key, content, created_at) VALUES (?, ?, ?, ?, ?)',
      [crypto.randomUUID(), category, key.trim(), content.trim(), new Date().toISOString()]
    );
    this.persist();
    return this.listMemory();
  }

  listMemory(): MemoryItem[] {
    const out: MemoryItem[] = [];
    const stmt = this.getDb().prepare('SELECT * FROM memory ORDER BY created_at DESC LIMIT 100');
    while (stmt.step()) {
      const r = stmt.getAsObject();
      out.push({
        id: String(r.id ?? ''),
        category: (r.category as MemoryItem['category']) ?? 'note',
        key: String(r.key ?? ''),
        content: String(r.content ?? ''),
        createdAt: String(r.created_at ?? ''),
      });
    }
    stmt.free();
    return out;
  }

  searchMemory(query: string): MemoryItem[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.listMemory().slice(0, 15);
    return this.listMemory().filter(
      (m) => m.key.toLowerCase().includes(q) || m.content.toLowerCase().includes(q) || m.category.toLowerCase().includes(q)
    );
  }

  deleteMemory(id: string): MemoryItem[] {
    this.getDb().run('DELETE FROM memory WHERE id=?', [id]);
    this.persist();
    return this.listMemory();
  }

  listCustomTools(): CustomToolDef[] {
    const out: CustomToolDef[] = [];
    const stmt = this.getDb().prepare('SELECT * FROM custom_tools ORDER BY created_at DESC');
    while (stmt.step()) {
      const r = stmt.getAsObject();
      out.push({
        id: String(r.id ?? ''),
        name: String(r.name ?? ''),
        description: String(r.description ?? ''),
        kind: (r.kind as CustomToolDef['kind']) ?? 'command',
        target: String(r.target ?? ''),
        method: String(r.method ?? 'POST'),
        parametersJson: String(r.parameters_json ?? '{}'),
        enabled: Boolean(r.enabled),
        createdAt: String(r.created_at ?? ''),
      });
    }
    stmt.free();
    return out;
  }

  saveCustomTool(tool: Omit<CustomToolDef, 'id' | 'createdAt'> & { id?: string }): CustomToolDef[] {
    const cleanName = tool.name.trim().replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
    if (!cleanName) throw new Error('Tool name is required.');
    const db = this.getDb();
    if (tool.id) {
      db.run(
        `UPDATE custom_tools SET name=?, description=?, kind=?, target=?, method=?, parameters_json=?, enabled=? WHERE id=?`,
        [cleanName, tool.description.trim(), tool.kind, tool.target.trim(), tool.method || 'POST', tool.parametersJson || '{}', tool.enabled ? 1 : 0, tool.id]
      );
    } else {
      db.run(
        `INSERT INTO custom_tools (id,name,description,kind,target,method,parameters_json,enabled,created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
        [crypto.randomUUID(), cleanName, tool.description.trim(), tool.kind, tool.target.trim(), tool.method || 'POST', tool.parametersJson || '{}', tool.enabled ? 1 : 0, new Date().toISOString()]
      );
    }
    this.persist();
    return this.listCustomTools();
  }

  deleteCustomTool(id: string): CustomToolDef[] {
    this.getDb().run('DELETE FROM custom_tools WHERE id=?', [id]);
    this.persist();
    return this.listCustomTools();
  }
}