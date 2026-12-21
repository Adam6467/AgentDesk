import React, { useEffect, useState } from 'react';
import { Brain, Plus, ShieldAlert, Trash2, Wrench } from 'lucide-react';
import { CustomToolDef, MemoryItem, ToolInfo } from '../../shared/types';

export default function ToolsPage() {
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [customs, setCustoms] = useState<CustomToolDef[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<'command' | 'http'>('command');
  const [target, setTarget] = useState('');
  const [method, setMethod] = useState('GET');
  const [parametersJson, setParametersJson] = useState('{"query":{"type":"string"}}');
  const [error, setError] = useState<string | null>(null);
  const [memKey, setMemKey] = useState('');
  const [memContent, setMemContent] = useState('');

  async function refresh() {
    const [t, c, m] = await Promise.all([window.agentdesk.listTools(), window.agentdesk.listCustomTools(), window.agentdesk.listMemory()]);
    setTools(t); setCustoms(c); setMemories(m);
  }
  useEffect(() => { refresh(); }, []);

  async function handleSaveCustom(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    try {
      JSON.parse(parametersJson || '{}');
      await window.agentdesk.saveCustomTool({ name, description, kind, target, method, parametersJson, enabled: true });
      setName(''); setDescription(''); setTarget(''); await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }

  return (
    <div className="h-full overflow-y-auto px-8 py-7 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Tools &amp; Memory</h1>
        <p className="text-sm muted mt-1">Built-in toolkits, your custom tools/skills, and persistent memory.</p>
      </div>

      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2"><Wrench className="w-4 h-4" />Installed Tools ({tools.length})</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {tools.map((t) => (
            <div key={t.name} className="rounded-xl p-3.5 border divider space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold font-mono">{t.name}</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] px-2 py-0.5 rounded-full btn-soft">{t.category}</span>
                  {t.requiresApproval && <ShieldAlert className="w-3 h-3 muted" />}
                </div>
              </div>
              <p className="text-xs muted">{t.description}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2"><Plus className="w-4 h-4" />Add Custom Tool / Skill</h2>
        {error && <div className="text-xs text-red-500 bg-red-500/10 rounded-xl px-3 py-2">{error}</div>}
        <form onSubmit={handleSaveCustom} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="tool_name" required className="field rounded-xl px-3 py-2 text-sm font-mono" />
            <select value={kind} onChange={(e) => setKind(e.target.value as 'command' | 'http')} className="field rounded-xl px-3 py-2 text-sm">
              <option value="command">Shell Command (asks approval)</option>
              <option value="http">HTTP Request</option>
            </select>
            {kind === 'http' && <select value={method} onChange={(e) => setMethod(e.target.value)} className="field rounded-xl px-3 py-2 text-sm"><option value="GET">GET</option><option value="POST">POST</option></select>}
          </div>
          <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description" required className="field w-full rounded-xl px-3 py-2 text-sm" />
          <input type="text" value={target} onChange={(e) => setTarget(e.target.value)} placeholder={kind === 'command' ? 'python script.py "{{query}}"' : 'https://api.example.com?q={{query}}'} required className="field w-full rounded-xl px-3 py-2 font-mono text-xs" />
          <textarea value={parametersJson} onChange={(e) => setParametersJson(e.target.value)} rows={2} className="field w-full rounded-xl px-3 py-2 font-mono text-xs" />
          <button type="submit" className="btn-accent rounded-xl px-4 py-2 text-sm font-medium">Save Custom Tool</button>
        </form>
        {customs.length > 0 && <div className="pt-2 divide-y divider">{customs.map((c) => (
          <div key={c.id} className="py-2.5 flex items-center justify-between gap-4">
            <div className="min-w-0"><div className="text-sm font-mono font-medium">{c.name}</div><div className="text-xs muted truncate">{c.target}</div></div>
            <button type="button" onClick={async () => { await window.agentdesk.deleteCustomTool(c.id); await refresh(); }} className="p-1.5 muted hover:text-red-500"><Trash2 className="w-4 h-4" /></button>
          </div>
        ))}</div>}
      </section>

      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2"><Brain className="w-4 h-4" />Agent Memory ({memories.length})</h2>
        <form onSubmit={async (e) => { e.preventDefault(); if (!memKey.trim() || !memContent.trim()) return; setMemories(await window.agentdesk.saveMemory('preference', memKey.trim(), memContent.trim())); setMemKey(''); setMemContent(''); }} className="flex flex-col sm:flex-row gap-2.5">
          <input type="text" value={memKey} onChange={(e) => setMemKey(e.target.value)} placeholder="Key" className="field rounded-xl px-3 py-2 text-sm sm:w-48" />
          <input type="text" value={memContent} onChange={(e) => setMemContent(e.target.value)} placeholder="Preference or note…" className="field flex-1 rounded-xl px-3 py-2 text-sm" />
          <button type="submit" className="btn-accent rounded-xl px-4 py-2 text-sm font-medium">Save</button>
        </form>
        <div className="divide-y divider">{memories.map((m) => (
          <div key={m.id} className="py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0"><div className="text-xs font-semibold">[{m.category}] {m.key}</div><div className="text-xs muted">{m.content}</div></div>
            <button type="button" onClick={async () => setMemories(await window.agentdesk.deleteMemory(m.id))} className="p-1.5 muted hover:text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        ))}</div>
      </section>
    </div>
  );
}