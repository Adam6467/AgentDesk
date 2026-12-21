import React, { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, KeyRound, Loader2, Send, Square, Trash2, Wrench } from 'lucide-react';
import { ChatMessage, PROVIDER_PRESETS, VaultSnapshot } from '../../shared/types';

interface Props { vault: VaultSnapshot; onGoToKeys: () => void; }

export default function ChatPage({ vault, onGoToKeys }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeReqId = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const primaryKey = vault.models.primary ? vault.keys.find((k) => k.id === vault.models.primary?.keyId) : null;

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, sending]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;
    setError(null);
    const nextHistory: ChatMessage[] = [...messages, { id: `u-${Date.now()}`, role: 'user', content: text, createdAt: new Date().toISOString() }];
    setMessages(nextHistory); setInput(''); setSending(true);
    const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    activeReqId.current = requestId;
    try {
      const res = await window.agentdesk.sendChat(requestId, nextHistory);
      if (res.ok && res.message) setMessages((prev) => [...prev, res.message!]);
      else setError(res.error ?? 'Unknown error');
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { activeReqId.current = null; setSending(false); }
  }

  return (
    <div className="h-full flex flex-col">
      <header className="px-8 py-5 border-b divider flex items-center justify-between gap-4 shrink-0">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Agent Chat</h1>
          <p className="text-xs muted mt-0.5">
            {primaryKey && vault.models.primary ? `${vault.models.primary.model} · ${PROVIDER_PRESETS[primaryKey.provider].name} · Tools enabled` : 'Add an API key to start'}
          </p>
        </div>
        {messages.length > 0 && (
          <button type="button" onClick={() => { setMessages([]); setError(null); }} className="btn-soft rounded-lg text-xs px-2.5 py-1.5 inline-flex items-center gap-1.5">
            <Trash2 className="w-3.5 h-3.5" /> Clear
          </button>
        )}
      </header>

      <div className="flex-1 overflow-y-auto px-8 py-6 space-y-4">
        {!primaryKey ? (
          <div className="h-full flex items-center justify-center">
            <div className="glass-panel rounded-2xl p-8 max-w-md text-center space-y-3">
              <div className="w-10 h-10 rounded-xl btn-accent mx-auto flex items-center justify-center"><KeyRound className="w-5 h-5" /></div>
              <h2 className="text-base font-semibold">Add your first API key</h2>
              <p className="text-sm muted">AgentDesk runs strictly on your own keys (Gemini, Groq, OpenRouter, DeepSeek, or custom URL).</p>
              <button type="button" onClick={onGoToKeys} className="btn-accent rounded-xl text-sm font-medium px-4 py-2">Open APIs &amp; Keys</button>
            </div>
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex items-center justify-center">
            <div className="text-center max-w-sm space-y-2">
              <h2 className="text-lg font-medium">Ready when you are</h2>
              <p className="text-sm muted">Ask AgentDesk to organize files, search the web, write code, process media, or check system status.</p>
            </div>
          </div>
        ) : messages.map((m) => (
          <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[78%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed ${m.role === 'user' ? 'btn-accent' : 'glass-panel'}`}>
              {m.content}
              {m.meta && (
                <div className="mt-2 pt-2 border-t divider flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] muted">
                  <span>{m.meta.model} · {m.meta.latencyMs} ms</span>
                  {m.meta.steps && m.meta.steps.length > 0 && <span className="inline-flex items-center gap-1"><Wrench className="w-3 h-3" />{m.meta.steps.length} tool steps</span>}
                  {m.meta.usedFallback && <span className="inline-flex items-center gap-1" title={m.meta.fallbackReason}><ArrowRightLeft className="w-3 h-3" />Fallback</span>}
                </div>
              )}
            </div>
          </div>
        ))}
        {sending && <div className="flex justify-start"><div className="glass-panel rounded-2xl px-4 py-3 text-sm muted inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Working…</div></div>}
        {error && <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3 text-xs text-red-500">{error}</div>}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={handleSend} className="px-8 py-4 border-t divider shrink-0">
        <div className="glass-panel rounded-2xl p-2 flex items-center gap-2">
          <input type="text" value={input} onChange={(e) => setInput(e.target.value)} placeholder={primaryKey ? 'Message AgentDesk…' : 'Add an API key first…'} disabled={!primaryKey || sending} className="flex-1 bg-transparent px-3 py-2 text-sm outline-none disabled:opacity-50" />
          {sending ? (
            <button type="button" onClick={() => activeReqId.current && window.agentdesk.cancelChat(activeReqId.current)} className="btn-accent rounded-xl px-3.5 py-2 text-sm font-medium inline-flex items-center gap-1.5">
              <Square className="w-3.5 h-3.5 fill-current" /> Stop
            </button>
          ) : (
            <button type="submit" disabled={!primaryKey || !input.trim()} className="btn-accent rounded-xl p-2.5 disabled:opacity-30"><Send className="w-4 h-4" /></button>
          )}
        </div>
      </form>
    </div>
  );
}