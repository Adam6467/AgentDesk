import { AgentTask, TaskSource } from '../../shared/types';
import { SafetyController } from '../security/safety';
import { AgentEngine } from './agent';
import { DatabaseService } from './db';

export interface QueueNotifier {
  onTaskUpdated: (task: AgentTask) => void;
  onStep: (task: AgentTask, step: string) => void;
}

export class TaskQueue {
  private running = false;
  private currentTaskId: string | null = null;
  private currentController: AbortController | null = null;

  constructor(private readonly db: DatabaseService, private readonly agent: AgentEngine, private readonly safety: SafetyController, private readonly notifier: QueueNotifier) {}

  enqueue(prompt: string, source: TaskSource = 'desktop'): AgentTask {
    const task = this.db.addTask(prompt, source);
    this.db.addLog({ taskId: task.id, level: 'info', summary: `Queued task (${source})`, detail: prompt });
    this.notifier.onTaskUpdated(task);
    void this.pump();
    return task;
  }

  cancel(taskId: string): boolean {
    if (this.currentTaskId === taskId && this.currentController) {
      this.currentController.abort(new Error('USER_CANCELLED'));
      return true;
    }
    const updated = this.db.updateTask(taskId, { status: 'stopped', currentStep: 'Cancelled', finishedAt: new Date().toISOString() });
    if (updated) { this.notifier.onTaskUpdated(updated); return true; }
    return false;
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (true) {
        const next = this.db.getNextQueuedTask();
        if (!next) break;
        this.currentTaskId = next.id;
        const ctrl = new AbortController();
        this.currentController = ctrl;
        const unregister = this.safety.registerAbortController(ctrl);
        const started = this.db.updateTask(next.id, { status: 'running', startedAt: new Date().toISOString(), currentStep: 'Started' });
        if (started) this.notifier.onTaskUpdated(started);
        try {
          const result = await this.agent.run({
            taskId: next.id,
            history: [{ id: next.id, role: 'user', content: next.prompt, createdAt: next.createdAt }],
            signal: ctrl.signal,
            onStep: (step) => {
              const t = this.db.updateTask(next.id, { currentStep: step });
              if (t) this.notifier.onStep(t, step);
            },
          });
          this.db.saveMemory('task', next.prompt.slice(0, 60), result.text.slice(0, 500));
          const done = this.db.updateTask(next.id, { status: 'completed', result: result.text, currentStep: 'Finished', finishedAt: new Date().toISOString() });
          if (done) this.notifier.onTaskUpdated(done);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const stopped = msg === 'ABORTED' || ctrl.signal.aborted;
          const updated = this.db.updateTask(next.id, { status: stopped ? 'stopped' : 'failed', error: stopped ? 'Stopped by user.' : msg, currentStep: stopped ? 'Stopped' : 'Failed', finishedAt: new Date().toISOString() });
          if (updated) this.notifier.onTaskUpdated(updated);
        } finally {
          unregister();
          this.currentTaskId = null;
          this.currentController = null;
        }
      }
    } finally { this.running = false; }
  }
}