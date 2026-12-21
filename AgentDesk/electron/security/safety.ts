import { ChildProcess, spawn } from 'child_process';
import * as crypto from 'crypto';
import * as path from 'path';
import { ApprovalRequest, RiskLevel } from '../../shared/types';

function normalizeForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isPathInsideAllowed(targetPath: string, allowedFolders: string[]): boolean {
  if (!allowedFolders.length) return false;
  const target = normalizeForCompare(targetPath);
  for (const folder of allowedFolders) {
    if (!folder.trim()) continue;
    const base = normalizeForCompare(folder);
    const baseWithSep = base.endsWith(path.sep) ? base : base + path.sep;
    if (target === base || target.startsWith(baseWithSep)) return true;
  }
  return false;
}

export function resolveSafePath(rawPath: string, allowedFolders: string[]): string {
  if (!allowedFolders.length) {
    throw new Error('No allowed folders configured. Add one in Settings.');
  }
  const candidate = path.isAbsolute(rawPath)
    ? path.resolve(rawPath)
    : path.resolve(allowedFolders[0], rawPath);
  if (!isPathInsideAllowed(candidate, allowedFolders)) {
    throw new Error(`Blocked path outside allowed folders: ${candidate}`);
  }
  return candidate;
}

const DANGEROUS_PATTERNS = [
  /\brm\s+-[a-z]*[rf]/i,
  /\brmdir\s+\/s/i,
  /\bdel\s+\/[fsq]/i,
  /\berase\s+/i,
  /\bformat\s+[a-z]:/i,
  /\bdiskpart\b/i,
  /\bshutdown\b/i,
  /\brestart-computer\b/i,
  /\breg\s+(delete|add)\b/i,
  /\bpowershell\b.*-enc/i,
  /\bcurl\b.*\|\s*(sh|bash|powershell|cmd)/i,
  /\binvoke-expression\b|\biex\b/i,
  /\bnet\s+user\b/i,
];

const SAFE_COMMANDS = [
  /^(dir|ls|pwd|echo|type|cat|whoami|hostname|node\s+-v|npm\s+-v|python\s+--version|git\s+status|git\s+log)\b/i,
];

export function classifyCommandRisk(command: string): RiskLevel {
  const trimmed = command.trim();
  if (DANGEROUS_PATTERNS.some((re) => re.test(trimmed))) return 'dangerous';
  if (SAFE_COMMANDS.some((re) => re.test(trimmed))) return 'low';
  return 'medium';
}

interface PendingApproval {
  request: ApprovalRequest;
  resolve: (approved: boolean) => void;
}

export class SafetyController {
  private pending = new Map<string, PendingApproval>();
  private abortControllers = new Set<AbortController>();
  private childProcesses = new Set<ChildProcess>();
  private lastEmergencyStopAt: string | null = null;
  private listener: ((event: 'requested' | 'resolved' | 'stop', data: unknown) => void) | null = null;

  setListener(fn: (event: 'requested' | 'resolved' | 'stop', data: unknown) => void): void {
    this.listener = fn;
  }

  getLastEmergencyStopAt(): string | null {
    return this.lastEmergencyStopAt;
  }

  registerAbortController(ctrl: AbortController): () => void {
    this.abortControllers.add(ctrl);
    return () => { this.abortControllers.delete(ctrl); };
  }

  registerProcess(proc: ChildProcess): () => void {
    this.childProcesses.add(proc);
    return () => { this.childProcesses.delete(proc); };
  }

  listPendingApprovals(): ApprovalRequest[] {
    return Array.from(this.pending.values()).map((p) => p.request);
  }

  requestApproval(params: {
    taskId: string;
    tool: string;
    title: string;
    description: string;
    risk: RiskLevel;
    signal?: AbortSignal;
  }): Promise<boolean> {
    const req: ApprovalRequest = {
      id: crypto.randomUUID(),
      taskId: params.taskId,
      tool: params.tool,
      title: params.title,
      description: params.description.slice(0, 800),
      risk: params.risk,
      createdAt: new Date().toISOString(),
    };

    return new Promise<boolean>((resolve) => {
      const cleanup = () => {
        if (params.signal) params.signal.removeEventListener('abort', onAbort);
      };
      const finish = (approved: boolean) => {
        if (!this.pending.has(req.id)) return;
        this.pending.delete(req.id);
        cleanup();
        this.listener?.('resolved', { id: req.id, approved, taskId: req.taskId });
        resolve(approved);
      };
      const onAbort = () => finish(false);
      if (params.signal) {
        if (params.signal.aborted) { resolve(false); return; }
        params.signal.addEventListener('abort', onAbort, { once: true });
      }
      this.pending.set(req.id, { request: req, resolve: finish });
      this.listener?.('requested', req);
    });
  }

  resolveApproval(id: string, approved: boolean): boolean {
    const entry = this.pending.get(id);
    if (!entry) return false;
    entry.resolve(approved);
    return true;
  }

  emergencyStop(): void {
    this.lastEmergencyStopAt = new Date().toISOString();
    for (const p of Array.from(this.pending.values())) p.resolve(false);
    for (const ctrl of Array.from(this.abortControllers)) {
      try { ctrl.abort(new Error('EMERGENCY_STOP')); } catch {}
    }
    this.abortControllers.clear();
    for (const proc of Array.from(this.childProcesses)) {
      const pid = proc.pid;
      if (!pid) continue;
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
        } else {
          proc.kill('SIGTERM');
        }
      } catch {}
    }
    this.childProcesses.clear();
    this.listener?.('stop', { at: this.lastEmergencyStopAt });
  }
}