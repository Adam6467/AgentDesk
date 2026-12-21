import React, { useEffect, useState } from 'react';
import { RefreshCw, Trash2, Undo2 } from 'lucide-react';
import { ActivityLogEntry } from '../../shared/types';

export default function ActivityPage() {
  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  async function load() { setLogs(await window.agentdesk.listLogs(200)); }
  useEffect(() => { load(); }, []);

  async function handleUndo(id: string) {
    const res = await window.agentdesk.undoLog(id);
    setNotice(res.message); await load();
    setTimeout(() => setNotice(null), 4000);
  }

  return (
    <div className="h-full overflow-y-auto px-8 py-7 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Activity Log</h1>
          <p className="text-sm muted mt-1">Review every action and undo file edits or moves.</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={load} className="btn-soft rounded-xl px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5"><RefreshCw className="w-3.5 h-3.5" />Refresh</button>
          <button type="button" onClick={async () => { await window.agentdesk.clearLogs(); await load(); }} className="btn-soft rounded-xl px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5"><Trash2 className="w-3.5 h-3.5" />Clear</button>
        </div>
      </div>
      {notice && <div className="glass-panel rounded-xl px-4 py-2.5 text-xs font-medium">{notice}</div>}
      <div className="glass-panel rounded-2xl divide-y divider overflow-hidden">
        {logs.length === 0 ? <div className="p-10 text-center text-sm muted">No activity logged yet.</div> : logs.map((l) => (
          <div key={l.id} className="p-4 flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 text-xs">
                <span className="px-2 py-0.5 rounded-full btn-soft uppercase text-[10px] font-semibold">{l.level}</span>
                {l.tool && <span className="font-mono font-semibold">{l.tool}</span>}
                <span className="muted">{new Date(l.createdAt).toLocaleString()}</span>
              </div>
              <div className="text-sm font-medium">{l.summary}</div>
              {l.detail && <pre className="text-[11px] muted whitespace-pre-wrap break-words max-h-28 overflow-y-auto">{l.detail}</pre>}
            </div>
            {l.canUndo && (
              <button type="button" disabled={l.undone} onClick={() => handleUndo(l.id)} className="btn-soft rounded-lg px-2.5 py-1.5 text-xs inline-flex items-center gap-1 shrink-0 disabled:opacity-40">
                <Undo2 className="w-3.5 h-3.5" />{l.undone ? 'Undone' : 'Undo'}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}