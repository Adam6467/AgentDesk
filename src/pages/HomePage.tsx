import React, { useEffect, useState } from 'react';
import { ArrowRight, Cpu, HardDrive, MemoryStick, Play, Square } from 'lucide-react';
import { AgentTask, SystemSnapshot } from '../../shared/types';

interface Props {
  tasks: AgentTask[];
  onGoTo: (page: 'chat' | 'queue' | 'keys' | 'settings' | 'activity') => void;
  onRefreshTasks: () => void;
}

export default function HomePage({ tasks, onGoTo, onRefreshTasks }: Props) {
  const [sys, setSys] = useState<SystemSnapshot | null>(null);
  const [quickPrompt, setQuickPrompt] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    window.agentdesk.getSystemStatus().then(setSys).catch(() => {});
    const t = setInterval(() => window.agentdesk.getSystemStatus().then(setSys).catch(() => {}), 10_000);
    return () => clearInterval(t);
  }, []);

  const active = tasks.filter((t) => t.status === 'running' || t.status === 'queued');
  const recentDone = tasks.filter((t) => t.status === 'completed').slice(0, 4);

  async function handleQuickQueue(e: React.FormEvent) {
    e.preventDefault();
    if (!quickPrompt.trim() || submitting) return;
    setSubmitting(true);
    try {
      await window.agentdesk.enqueueTask(quickPrompt.trim(), 'desktop');
      setQuickPrompt('');
      onRefreshTasks();
    } finally { setSubmitting(false); }
  }

  return (
    <div className="h-full overflow-y-auto px-8 py-7 space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Home</h1>
          <p className="text-sm muted mt-1">Queue tasks to run while youre away and monitor your computer.</p>
        </div>
        <button type="button" onClick={() => onGoTo('settings')} className="btn-soft rounded-xl text-xs font-medium px-3.5 py-2 inline-flex items-center gap-1.5">
          Pair Phone / Telegram <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <form onSubmit={handleQuickQueue} className="glass-panel rounded-2xl p-5 flex gap-3 items-center">
        <input type="text" value={quickPrompt} onChange={(e) => setQuickPrompt(e.target.value)} placeholder="Add a task to the queue…" className="field flex-1 rounded-xl px-4 py-2.5 text-sm" />
        <button type="submit" disabled={!quickPrompt.trim() || submitting} className="btn-accent rounded-xl px-4 py-2.5 text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-40">
          <Play className="w-3.5 h-3.5 fill-current" /> Queue Task
        </button>
      </form>

      {sys && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="glass-panel rounded-2xl p-5 flex items-center gap-3.5">
            <Cpu className="w-5 h-5 muted shrink-0" />
            <div><div className="text-xs muted">Machine</div><div className="text-sm font-semibold">{sys.hostname} · {sys.cpus} cores</div></div>
          </div>
          <div className="glass-panel rounded-2xl p-5 flex items-center gap-3.5">
            <MemoryStick className="w-5 h-5 muted shrink-0" />
            <div><div className="text-xs muted">Memory Free</div><div className="text-sm font-semibold">{sys.memoryFreeGb} / {sys.memoryTotalGb} GB</div></div>
          </div>
          <div className="glass-panel rounded-2xl p-5 flex items-center gap-3.5">
            <HardDrive className="w-5 h-5 muted shrink-0" />
            <div><div className="text-xs muted">Disk Free</div><div className="text-sm font-semibold">{sys.diskFreeGb !== null ? `${sys.diskFreeGb} / ${sys.diskTotalGb} GB` : 'Unavailable'}</div></div>
          </div>
        </div>
      )}

      <section className="glass-panel rounded-2xl p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Active &amp; Queued ({active.length})</h2>
          <button type="button" onClick={() => onGoTo('queue')} className="text-xs muted hover:underline">View all</button>
        </div>
        {active.length === 0 ? <p className="text-sm muted py-4 text-center">No tasks running right now.</p> : (
          <div className="space-y-2.5">
            {active.map((t) => (
              <div key={t.id} className="rounded-xl p-3.5 border divider flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{t.prompt}</div>
                  <div className="text-xs muted mt-0.5">{t.status} · {t.currentStep} · from {t.source}</div>
                </div>
                <button type="button" onClick={() => window.agentdesk.cancelTask(t.id)} className="btn-soft rounded-lg px-2.5 py-1.5 text-xs inline-flex items-center gap-1 shrink-0">
                  <Square className="w-3 h-3" /> Stop
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="glass-panel rounded-2xl p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Recently Finished</h2>
          <button type="button" onClick={() => onGoTo('activity')} className="text-xs muted hover:underline">Activity Log</button>
        </div>
        {recentDone.length === 0 ? <p className="text-sm muted py-3 text-center">Completed tasks will appear here.</p> : (
          <div className="space-y-2.5">
            {recentDone.map((t) => (
              <div key={t.id} className="rounded-xl p-3.5 border divider">
                <div className="text-sm font-medium">{t.prompt}</div>
                <div className="text-xs muted mt-1 line-clamp-2">{t.result}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}