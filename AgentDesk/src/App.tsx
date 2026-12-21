import React, { useEffect, useState } from 'react';
import { Activity, Home, KeyRound, ListTodo, MessageSquare, OctagonAlert, Settings, ShieldAlert, Wrench } from 'lucide-react';
import { AgentTask, AppSettings, ApprovalRequest, VaultSnapshot } from '../shared/types';
import ActivityPage from './pages/ActivityPage';
import ChatPage from './pages/ChatPage';
import HomePage from './pages/HomePage';
import KeysPage from './pages/KeysPage';
import QueuePage from './pages/QueuePage';
import SettingsPage from './pages/SettingsPage';
import ToolsPage from './pages/ToolsPage';

type PageId = 'home' | 'chat' | 'queue' | 'tools' | 'keys' | 'activity' | 'settings';
const NAV_ITEMS: Array<{ id: PageId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'chat', label: 'Agent Chat', icon: MessageSquare },
  { id: 'queue', label: 'Task Queue', icon: ListTodo },
  { id: 'tools', label: 'Tools', icon: Wrench },
  { id: 'keys', label: 'APIs & Keys', icon: KeyRound },
  { id: 'activity', label: 'Activity Log', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [page, setPage] = useState<PageId>('home');
  const [vault, setVault] = useState<VaultSnapshot | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function refreshTasks() { setTasks(await window.agentdesk.listTasks()); }

  useEffect(() => {
    Promise.all([window.agentdesk.getVault(), window.agentdesk.getSettings(), window.agentdesk.listTasks(), window.agentdesk.listApprovals()])
      .then(([v, s, t, a]) => { setVault(v); setSettings(s); setTasks(t); setApprovals(a); if (!v.keys.length) setPage('keys'); })
      .catch((err) => setLoadError(err instanceof Error ? err.message : String(err)));

    const unsub = window.agentdesk.onEvent((ev) => {
      if (ev.type === 'task_updated') void refreshTasks();
      else if (ev.type === 'approval_requested') setApprovals((p) => [...p, ev.payload as ApprovalRequest]);
      else if (ev.type === 'approval_resolved') setApprovals((p) => p.filter((x) => x.id !== (ev.payload as { id: string }).id));
      else if (ev.type === 'emergency_stop') { setApprovals([]); void refreshTasks(); }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!settings) return;
    document.documentElement.setAttribute('data-theme', settings.theme);
    if (settings.accentColor && settings.accentColor !== '#1d1d1f') {
      document.documentElement.style.setProperty('--accent', settings.accentColor);
      document.documentElement.style.setProperty('--accent-text', '#ffffff');
    } else {
      document.documentElement.style.removeProperty('--accent');
      document.documentElement.style.removeProperty('--accent-text');
    }
  }, [settings]);

  if (loadError) return <div className="h-full flex items-center justify-center p-8 text-sm text-red-500">Failed to load: {loadError}</div>;
  if (!vault || !settings) return <div className="h-full flex items-center justify-center text-sm muted">Loading AgentDesk…</div>;

  const runningCount = tasks.filter((t) => t.status === 'running' || t.status === 'queued').length;
  const currentApproval = approvals[0] ?? null;

  return (
    <div className="h-full flex app-surface">
      <aside className="w-60 shrink-0 sidebar-glass flex flex-col p-4">
        <div className="px-3 pt-2 pb-6 flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg btn-accent flex items-center justify-center text-xs font-semibold">A</div>
          <div><div className="text-sm font-semibold leading-tight">AgentDesk</div><div className="text-[11px] muted">Local AI Agent</div></div>
        </div>
        <nav className="space-y-1 flex-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon; const active = page === item.id;
            return (
              <button key={item.id} type="button" onClick={() => setPage(item.id)} className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm ${active ? 'btn-accent font-medium' : 'muted hover:opacity-100'}`}>
                <span className="flex items-center gap-2.5"><Icon className="w-4 h-4 shrink-0" />{item.label}</span>
                {item.id === 'queue' && runningCount > 0 && <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${active ? 'bg-white/25' : 'btn-soft'}`}>{runningCount}</span>}
              </button>
            );
          })}
        </nav>
        <div className="pt-4 border-t divider space-y-2.5">
          <button type="button" onClick={() => window.agentdesk.emergencyStop()} className="w-full rounded-xl border border-red-500/30 bg-red-500/10 text-red-500 hover:bg-red-500/15 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5">
            <OctagonAlert className="w-3.5 h-3.5" /> Emergency Stop
          </button>
          <div className="px-2 text-[11px] muted">{vault.keys.length} key{vault.keys.length === 1 ? '' : 's'} encrypted locally</div>
        </div>
      </aside>

      <main className="flex-1 min-w-0 h-full overflow-hidden">
        {page === 'home' && <HomePage tasks={tasks} onGoTo={(p) => setPage(p)} onRefreshTasks={refreshTasks} />}
        {page === 'chat' && <ChatPage vault={vault} onGoToKeys={() => setPage('keys')} />}
        {page === 'queue' && <QueuePage tasks={tasks} onRefresh={refreshTasks} />}
        {page === 'tools' && <ToolsPage />}
        {page === 'keys' && <KeysPage vault={vault} onVaultChange={setVault} />}
        {page === 'activity' && <ActivityPage />}
        {page === 'settings' && <SettingsPage settings={settings} onSave={async (partial) => setSettings(await window.agentdesk.saveSettings(partial))} />}
      </main>

      {currentApproval && (
        <div className="fixed inset-0 bg-black/35 backdrop-blur-sm flex items-center justify-center p-6 z-50">
          <div className="glass-panel rounded-2xl p-6 max-w-md w-full space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-red-500/10 text-red-500 flex items-center justify-center shrink-0"><ShieldAlert className="w-5 h-5" /></div>
              <div><h3 className="text-base font-semibold">Approval Needed</h3><p className="text-xs muted">Risk: {currentApproval.risk.toUpperCase()} · Tool: {currentApproval.tool}</p></div>
            </div>
            <div className="text-sm font-medium">{currentApproval.title}</div>
            <pre className="text-xs whitespace-pre-wrap break-words rounded-xl p-3 border divider muted max-h-40 overflow-y-auto">{currentApproval.description}</pre>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => window.agentdesk.resolveApproval(currentApproval.id, false)} className="btn-soft rounded-xl px-4 py-2 text-sm font-medium">Reject</button>
              <button type="button" onClick={() => window.agentdesk.resolveApproval(currentApproval.id, true)} className="btn-accent rounded-xl px-4 py-2 text-sm font-medium">Approve</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}