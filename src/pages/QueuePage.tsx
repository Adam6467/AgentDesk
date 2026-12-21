import React, { useState } from 'react';
import { Plus, Square, Trash2 } from 'lucide-react';
import { AgentTask } from '../../shared/types';

interface Props { tasks: AgentTask[]; onRefresh: () => void; }

export default function QueuePage({ tasks, onRefresh }: Props) {
  const [prompt, setPrompt] = useState('');
  const [adding, setAdding] = useState(false);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt.trim() || adding) return;
    setAdding(true);
    try { await window.agentdesk.enqueueTask(prompt.trim(), 'desktop'); setPrompt(''); onRefresh(); }
    finally { setAdding(false); }
  }

  return (
    <div className="h-full overflow-y-auto px-8 py-7 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Task Queue</h1>
        <p className="text-sm muted mt-1">Tasks run in order, notifying you at every step on desktop and Telegram.</p>
      </div>
      <form onSubmit={handleAdd} className="glass-panel rounded-2xl p-5 flex gap-3">
        <input type="text" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe a task…" className="field flex-1 rounded-xl px-4 py-2.5 text-sm" />
        <button type="submit" disabled={!prompt.trim() || adding} className="btn-accent rounded-xl px-4 py-2.5 text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-40"><Plus className="w-4 h-4" />Add</button>
      </form>
      <div className="glass-panel rounded-2xl divide-y divider overflow-hidden">
        {tasks.length === 0 ? <div className="p-10 text-center text-sm muted">Queue is empty.</div> : tasks.map((t) => (
          <div key={t.id} className="p-5 space-y-2">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-medium">{t.prompt}</div>
                <div className="text-xs muted mt-1"><span className="uppercase font-semibold">{t.status}</span> · {t.currentStep} · source: {t.source}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {(t.status === 'running' || t.status === 'queued') && (
                  <button type="button" onClick={() => window.agentdesk.cancelTask(t.id)} className="btn-soft rounded-lg px-2.5 py-1.5 text-xs inline-flex items-center gap-1"><Square className="w-3 h-3" />Stop</button>
                )}
                <button type="button" onClick={async () => { await window.agentdesk.deleteTask(t.id); onRefresh(); }} className="p-1.5 rounded-lg muted hover:text-red-500"><Trash2 className="w-4 h-4" /></button>
              </div>
            </div>
            {t.result && <pre className="text-xs whitespace-pre-wrap rounded-xl p-3 border divider muted">{t.result}</pre>}
            {t.error && <div className="text-xs text-red-500 bg-red-500/10 rounded-xl px-3 py-2">{t.error}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}