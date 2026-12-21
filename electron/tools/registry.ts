import AdmZip from 'adm-zip';
import { spawn } from 'child_process';
import { BrowserWindow, desktopCapturer, shell } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ToolInfo, UndoPayload } from '../../shared/types';
import { DatabaseService } from '../core/db';
import { LLMToolDefinition } from '../core/llm';
import { SafetyController, classifyCommandRisk, resolveSafePath } from '../security/safety';

function resolveFfmpegPath(): string {
  const raw = require('ffmpeg-static') as string | null;
  if (!raw) throw new Error('FFmpeg binary is not available.');
  return raw.includes('app.asar') ? raw.replace('app.asar', 'app.asar.unpacked') : raw;
}

export interface ToolExecContext { taskId: string; signal: AbortSignal; }
export interface ToolExecResult { output: string; undo?: UndoPayload; }

interface BuiltinTool {
  info: ToolInfo;
  parameters: Record<string, unknown>;
  run: (args: Record<string, unknown>, ctx: ToolExecContext) => Promise<ToolExecResult>;
}

export class ToolRegistry {
  private builtins: BuiltinTool[];
  constructor(private readonly db: DatabaseService, private readonly safety: SafetyController) {
    this.builtins = this.createBuiltins();
  }
  private allowed(): string[] { return this.db.getSettings().allowedFolders; }
  private backupFile(filePath: string): string | undefined {
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return undefined;
    const backupPath = path.join(this.db.getBackupDir(), `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${path.basename(filePath)}`);
    fs.copyFileSync(filePath, backupPath);
    return backupPath;
  }

  listToolInfos(): ToolInfo[] {
    const custom: ToolInfo[] = this.db.listCustomTools().map((t) => ({
      name: t.name, category: 'Custom', description: `${t.description} (${t.kind})`, requiresApproval: t.kind === 'command', customId: t.id,
    }));
    return [...this.builtins.map((b) => b.info), ...custom];
  }

  getLLMDefinitions(): LLMToolDefinition[] {
    const defs: LLMToolDefinition[] = this.builtins.map((b) => ({
      type: 'function', function: { name: b.info.name, description: b.info.description, parameters: b.parameters },
    }));
    for (const c of this.db.listCustomTools().filter((x) => x.enabled)) {
      let params: Record<string, unknown> = { type: 'object', properties: {} };
      try {
        const parsed = JSON.parse(c.parametersJson || '{}');
        if (parsed && typeof parsed === 'object') params = parsed.type ? parsed : { type: 'object', properties: parsed };
      } catch {}
      defs.push({ type: 'function', function: { name: c.name, description: c.description, parameters: params } });
    }
    return defs;
  }

  async execute(name: string, args: Record<string, unknown>, ctx: ToolExecContext): Promise<string> {
    const builtin = this.builtins.find((b) => b.info.name === name);
    try {
      let result: ToolExecResult;
      if (builtin) result = await builtin.run(args, ctx);
      else {
        const custom = this.db.listCustomTools().find((t) => t.name === name && t.enabled);
        if (!custom) throw new Error(`Unknown tool: ${name}`);
        result = await this.runCustomTool(custom, args, ctx);
      }
      this.db.addLog({ taskId: ctx.taskId, level: 'tool', tool: name, summary: `Executed ${name}`, detail: `${JSON.stringify(args).slice(0, 400)}\n-> ${result.output.slice(0, 600)}`, undo: result.undo });
      return result.output;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.db.addLog({ taskId: ctx.taskId, level: 'error', tool: name, summary: `Failed ${name}`, detail: msg });
      return `ERROR: ${msg}`;
    }
  }

  undo(undo: UndoPayload): string {
    if (undo.kind === 'restore_file' && undo.backupPath) {
      if (!fs.existsSync(undo.backupPath)) throw new Error('Backup snapshot missing.');
      fs.mkdirSync(path.dirname(undo.targetPath), { recursive: true });
      fs.copyFileSync(undo.backupPath, undo.targetPath);
      return `Restored ${undo.targetPath}`;
    }
    if (undo.kind === 'remove_created_file') {
      if (fs.existsSync(undo.targetPath)) fs.rmSync(undo.targetPath, { recursive: true, force: true });
      return `Removed ${undo.targetPath}`;
    }
    if (undo.kind === 'move_back' && undo.originalPath) {
      if (!fs.existsSync(undo.targetPath)) throw new Error('Moved file missing.');
      fs.mkdirSync(path.dirname(undo.originalPath), { recursive: true });
      fs.renameSync(undo.targetPath, undo.originalPath);
      return `Moved back to ${undo.originalPath}`;
    }
    throw new Error('Unsupported undo action.');
  }

  private async runCustomTool(tool: { name: string; kind: 'command' | 'http'; target: string; method: string }, args: Record<string, unknown>, ctx: ToolExecContext): Promise<ToolExecResult> {
    if (tool.kind === 'command') {
      let cmd = tool.target;
      for (const [k, v] of Object.entries(args)) cmd = cmd.replaceAll(`{{${k}}}`, String(v));
      const ok = await this.safety.requestApproval({ taskId: ctx.taskId, tool: tool.name, title: `Run custom tool: ${tool.name}`, description: cmd, risk: 'medium', signal: ctx.signal });
      if (!ok) return { output: 'Denied by user.' };
      return { output: await this.runShell(cmd, this.allowed()[0] || os.homedir(), ctx.signal) };
    }
    let url = tool.target;
    for (const [k, v] of Object.entries(args)) url = url.replaceAll(`{{${k}}}`, encodeURIComponent(String(v)));
    const res = await fetch(url, {
      method: tool.method || 'GET', signal: ctx.signal, headers: { 'Content-Type': 'application/json' },
      body: (tool.method || 'GET').toUpperCase() === 'GET' ? undefined : JSON.stringify(args),
    });
    return { output: `HTTP ${res.status}: ${(await res.text()).slice(0, 4000)}` };
  }

  private runShell(command: string, cwd: string, signal: AbortSignal): Promise<string> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new Error('ABORTED'));
      const proc = spawn(command, { cwd, shell: true, windowsHide: true });
      const unregister = this.safety.registerProcess(proc);
      let stdout = ''; let stderr = '';
      const timer = setTimeout(() => { try { proc.kill(); } catch {} }, 120_000);
      proc.stdout?.on('data', (d) => (stdout += d.toString()));
      proc.stderr?.on('data', (d) => (stderr += d.toString()));
      proc.on('error', (err) => { clearTimeout(timer); unregister(); reject(err); });
      proc.on('close', (code) => {
        clearTimeout(timer); unregister();
        if (signal.aborted) return reject(new Error('ABORTED'));
        resolve([`Exit code: ${code ?? 0}`, stdout ? `STDOUT:\n${stdout.slice(0, 6000)}` : '', stderr ? `STDERR:\n${stderr.slice(0, 3000)}` : ''].filter(Boolean).join('\n\n'));
      });
    });
  }

  private createBuiltins(): BuiltinTool[] {
    return [
      { info: { name: 'file_list', category: 'Files', description: 'List files and folders inside an allowed directory.', requiresApproval: false },
        parameters: { type: 'object', properties: { dirPath: { type: 'string' } } },
        run: async (args) => {
          const dir = args.dirPath ? resolveSafePath(String(args.dirPath), this.allowed()) : this.allowed()[0];
          const entries = fs.readdirSync(dir, { withFileTypes: true }).slice(0, 200);
          return { output: entries.length ? entries.map((e) => `${e.isDirectory() ? '[DIR]' : '[FILE]'} ${e.name}`).join('\n') : '(empty folder)' };
        } },
      { info: { name: 'file_read', category: 'Files', description: 'Read a text file inside allowed folders.', requiresApproval: false },
        parameters: { type: 'object', properties: { filePath: { type: 'string' } }, required: ['filePath'] },
        run: async (args) => ({ output: fs.readFileSync(resolveSafePath(String(args.filePath), this.allowed()), 'utf-8').slice(0, 12000) }) },
      { info: { name: 'file_write', category: 'Files', description: 'Create or overwrite a text file inside allowed folders. Undoable.', requiresApproval: false },
        parameters: { type: 'object', properties: { filePath: { type: 'string' }, content: { type: 'string' } }, required: ['filePath', 'content'] },
        run: async (args) => {
          const p = resolveSafePath(String(args.filePath), this.allowed());
          const existed = fs.existsSync(p);
          const backupPath = existed ? this.backupFile(p) : undefined;
          fs.mkdirSync(path.dirname(p), { recursive: true });
          fs.writeFileSync(p, String(args.content), 'utf-8');
          return { output: `Wrote ${String(args.content).length} chars to ${p}`, undo: existed && backupPath ? { kind: 'restore_file', targetPath: p, backupPath } : { kind: 'remove_created_file', targetPath: p } };
        } },
      { info: { name: 'file_mkdir', category: 'Files', description: 'Create a folder inside allowed folders.', requiresApproval: false },
        parameters: { type: 'object', properties: { dirPath: { type: 'string' } }, required: ['dirPath'] },
        run: async (args) => { const p = resolveSafePath(String(args.dirPath), this.allowed()); fs.mkdirSync(p, { recursive: true }); return { output: `Created folder: ${p}` }; } },
      { info: { name: 'file_move', category: 'Files', description: 'Move or rename a file/folder inside allowed folders. Undoable.', requiresApproval: false },
        parameters: { type: 'object', properties: { fromPath: { type: 'string' }, toPath: { type: 'string' } }, required: ['fromPath', 'toPath'] },
        run: async (args) => {
          const from = resolveSafePath(String(args.fromPath), this.allowed());
          const to = resolveSafePath(String(args.toPath), this.allowed());
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.renameSync(from, to);
          return { output: `Moved ${from} -> ${to}`, undo: { kind: 'move_back', targetPath: to, originalPath: from } };
        } },
      { info: { name: 'file_search', category: 'Files', description: 'Search text inside files within an allowed directory.', requiresApproval: false },
        parameters: { type: 'object', properties: { query: { type: 'string' }, dirPath: { type: 'string' } }, required: ['query'] },
        run: async (args) => {
          const root = args.dirPath ? resolveSafePath(String(args.dirPath), this.allowed()) : this.allowed()[0];
          const q = String(args.query).toLowerCase(); const hits: string[] = [];
          const walk = (dir: string) => {
            if (hits.length >= 40) return;
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
              if (entry.name === 'node_modules' || entry.name === '.git') continue;
              const full = path.join(dir, entry.name);
              if (entry.isDirectory()) walk(full);
              else if (fs.statSync(full).size <= 1_000_000) {
                try { if (entry.name.toLowerCase().includes(q) || fs.readFileSync(full, 'utf-8').toLowerCase().includes(q)) hits.push(full); } catch {}
              }
            }
          };
          walk(root);
          return { output: hits.length ? hits.join('\n') : 'No matching files found.' };
        } },
      { info: { name: 'file_zip', category: 'Files', description: 'Create a ZIP archive inside allowed folders.', requiresApproval: false },
        parameters: { type: 'object', properties: { sourcePath: { type: 'string' }, zipPath: { type: 'string' } }, required: ['sourcePath', 'zipPath'] },
        run: async (args) => {
          const src = resolveSafePath(String(args.sourcePath), this.allowed());
          const out = resolveSafePath(String(args.zipPath), this.allowed());
          const zip = new AdmZip();
          if (fs.statSync(src).isDirectory()) zip.addLocalFolder(src); else zip.addLocalFile(src);
          fs.mkdirSync(path.dirname(out), { recursive: true });
          zip.writeZip(out);
          return { output: `Created zip: ${out}`, undo: { kind: 'remove_created_file', targetPath: out } };
        } },
      { info: { name: 'file_unzip', category: 'Files', description: 'Extract a ZIP archive into an allowed folder.', requiresApproval: false },
        parameters: { type: 'object', properties: { zipPath: { type: 'string' }, destDir: { type: 'string' } }, required: ['zipPath', 'destDir'] },
        run: async (args) => {
          const z = resolveSafePath(String(args.zipPath), this.allowed());
          const dest = resolveSafePath(String(args.destDir), this.allowed());
          fs.mkdirSync(dest, { recursive: true });
          new AdmZip(z).extractAllTo(dest, true);
          return { output: `Extracted ${z} to ${dest}` };
        } },
      { info: { name: 'file_delete', category: 'Files', description: 'Delete a file or folder (asks approval).', requiresApproval: true },
        parameters: { type: 'object', properties: { targetPath: { type: 'string' } }, required: ['targetPath'] },
        run: async (args, ctx) => {
          const p = resolveSafePath(String(args.targetPath), this.allowed());
          const ok = await this.safety.requestApproval({ taskId: ctx.taskId, tool: 'file_delete', title: 'Delete file or folder', description: `Delete: ${p}`, risk: 'dangerous', signal: ctx.signal });
          if (!ok) return { output: 'Deletion denied by user.' };
          const backupPath = this.backupFile(p);
          fs.rmSync(p, { recursive: true, force: true });
          return { output: `Deleted ${p}`, undo: backupPath ? { kind: 'restore_file', targetPath: p, backupPath } : undefined };
        } },
      { info: { name: 'browser_fetch', category: 'Browser', description: 'Open a website in a hidden browser and extract readable text.', requiresApproval: false },
        parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
        run: async (args) => {
          const url = String(args.url).trim();
          if (!/^https?:\/\//i.test(url)) throw new Error('URL must start with http:// or https://');
          const win = new BrowserWindow({ show: false, width: 1100, height: 800, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true } });
          try {
            await win.loadURL(url);
            const text = (await win.webContents.executeJavaScript(`document.body ? document.body.innerText.slice(0, 10000) : ''`)) as string;
            return { output: `Title: ${win.getTitle()}\nURL: ${url}\n\n${text}` };
          } finally { win.destroy(); }
        } },
      { info: { name: 'browser_search', category: 'Browser', description: 'Search the web via DuckDuckGo.', requiresApproval: false },
        parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        run: async (args, ctx) => {
          const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(String(args.query))}`, { signal: ctx.signal, headers: { 'User-Agent': 'Mozilla/5.0 AgentDesk/1.0' } });
          const html = await res.text();
          const matches = Array.from(html.matchAll(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)).slice(0, 8);
          return { output: matches.length ? matches.map((m, i) => `${i + 1}. ${m[2].replace(/<[^>]+>/g, '').trim()}\n   ${m[1]}`).join('\n') : 'No results.' };
        } },
      { info: { name: 'code_run_command', category: 'Code', description: 'Run a terminal command inside allowed folders (asks approval for non-readonly).', requiresApproval: true },
        parameters: { type: 'object', properties: { command: { type: 'string' }, cwd: { type: 'string' } }, required: ['command'] },
        run: async (args, ctx) => {
          const cmd = String(args.command);
          const cwd = args.cwd ? resolveSafePath(String(args.cwd), this.allowed()) : this.allowed()[0];
          const risk = classifyCommandRisk(cmd);
          if (risk !== 'low') {
            const ok = await this.safety.requestApproval({ taskId: ctx.taskId, tool: 'code_run_command', title: `Run command (${risk})`, description: `Folder: ${cwd}\nCommand: ${cmd}`, risk, signal: ctx.signal });
            if (!ok) return { output: 'Command denied by user.' };
          }
          return { output: await this.runShell(cmd, cwd, ctx.signal) };
        } },
      { info: { name: 'media_ffmpeg', category: 'Media', description: 'Process video/images with bundled FFmpeg. Pass args array.', requiresApproval: false },
        parameters: { type: 'object', properties: { args: { type: 'array', items: { type: 'string' } }, cwd: { type: 'string' } }, required: ['args'] },
        run: async (args, ctx) => {
          const bin = resolveFfmpegPath();
          const cwd = args.cwd ? resolveSafePath(String(args.cwd), this.allowed()) : this.allowed()[0];
          const ffArgs = Array.isArray(args.args) ? args.args.map(String) : [];
          if (!ffArgs.length) throw new Error('FFmpeg args required.');
          return new Promise<ToolExecResult>((resolve, reject) => {
            const proc = spawn(bin, ffArgs, { cwd, windowsHide: true });
            const unreg = this.safety.registerProcess(proc);
            let errOut = '';
            proc.stderr?.on('data', (d) => (errOut += d.toString()));
            proc.on('error', (err) => { unreg(); reject(err); });
            proc.on('close', (code) => {
              unreg();
              if (ctx.signal.aborted) return reject(new Error('ABORTED'));
              if (code !== 0) return reject(new Error(`FFmpeg exited ${code}: ${errOut.slice(-800)}`));
              resolve({ output: `FFmpeg finished.\n${errOut.slice(-400)}` });
            });
          });
        } },
      { info: { name: 'system_status', category: 'System', description: 'Check CPU, RAM, disk free space, and uptime.', requiresApproval: false },
        parameters: { type: 'object', properties: {} },
        run: async () => {
          let disk = 'Disk: unavailable';
          try { const st = fs.statfsSync(this.allowed()[0] || os.homedir()); disk = `Disk free: ${((st.bavail * st.bsize) / 1e9).toFixed(1)} GB / ${((st.blocks * st.bsize) / 1e9).toFixed(1)} GB`; } catch {}
          return { output: [`OS: ${os.platform()} ${os.release()}`, `Host: ${os.hostname()}`, `CPUs: ${os.cpus().length}`, `RAM free: ${(os.freemem() / 1e9).toFixed(1)} / ${(os.totalmem() / 1e9).toFixed(1)} GB`, disk, `Uptime: ${(os.uptime() / 3600).toFixed(1)} h`].join('\n') };
        } },
      { info: { name: 'system_screenshot', category: 'System', description: 'Take a desktop screenshot inside allowed folders.', requiresApproval: false },
        parameters: { type: 'object', properties: { outputPath: { type: 'string' } } },
        run: async (args) => {
          const outPath = args.outputPath ? resolveSafePath(String(args.outputPath), this.allowed()) : path.join(this.allowed()[0], `screenshot-${Date.now()}.png`);
          const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1280, height: 720 } });
          if (!sources.length) throw new Error('No screen source.');
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, sources[0].thumbnail.toPNG());
          return { output: `Screenshot saved to ${outPath}`, undo: { kind: 'remove_created_file', targetPath: outPath } };
        } },
      { info: { name: 'system_open_app', category: 'System', description: 'Open an app, file, or URL (asks approval).', requiresApproval: true },
        parameters: { type: 'object', properties: { target: { type: 'string' } }, required: ['target'] },
        run: async (args, ctx) => {
          const target = String(args.target);
          const ok = await this.safety.requestApproval({ taskId: ctx.taskId, tool: 'system_open_app', title: 'Open application / link', description: target, risk: 'medium', signal: ctx.signal });
          if (!ok) return { output: 'Denied by user.' };
          const err = await shell.openPath(target);
          if (err) await shell.openExternal(target);
          return { output: `Opened ${target}` };
        } },
      { info: { name: 'memory_save', category: 'Memory', description: 'Save a user preference, fact, or task result.', requiresApproval: false },
        parameters: { type: 'object', properties: { category: { type: 'string', enum: ['preference', 'task', 'note'] }, key: { type: 'string' }, content: { type: 'string' } }, required: ['key', 'content'] },
        run: async (args) => {
          const cat = (args.category as 'preference' | 'task' | 'note') || 'note';
          this.db.saveMemory(cat, String(args.key), String(args.content));
          return { output: `Saved memory [${cat}] "${String(args.key)}"` };
        } },
      { info: { name: 'memory_search', category: 'Memory', description: 'Search persistent memory.', requiresApproval: false },
        parameters: { type: 'object', properties: { query: { type: 'string' } } },
        run: async (args) => {
          const items = this.db.searchMemory(String(args.query || ''));
          return { output: items.length ? items.slice(0, 12).map((m) => `[${m.category}] ${m.key}: ${m.content}`).join('\n') : 'No matching memories.' };
        } },
    ];
  }
}