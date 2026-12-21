import React, { useEffect, useState } from 'react';
import { FolderPlus, Palette, RefreshCw, Send, Smartphone, Trash2 } from 'lucide-react';
import { AppSettings, RemotePairingInfo, ThemeId } from '../../shared/types';

interface Props { settings: AppSettings; onSave: (partial: Partial<AppSettings>) => Promise<void>; }

const THEMES: Array<{ id: ThemeId; name: string; swatch: string }> = [
  { id: 'apple-light', name: 'Apple Light', swatch: '#f5f5f7' },
  { id: 'apple-dark', name: 'Apple Dark', swatch: '#141416' },
  { id: 'warm-paper', name: 'Warm Paper', swatch: '#f6f3ee' },
  { id: 'graphite-slate', name: 'Graphite Slate', swatch: '#1d2229' },
];
const ACCENTS = ['#1d1d1f', '#3b82f6', '#6366f1', '#10b981', '#f59e0b', '#e11d48'];

export default function SettingsPage({ settings, onSave }: Props) {
  const [remote, setRemote] = useState<RemotePairingInfo | null>(null);
  const [tunnelUrl, setTunnelUrl] = useState(settings.tunnelUrl);
  const [tgToken, setTgToken] = useState(settings.telegramBotToken);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  async function loadRemote() { setRemote(await window.agentdesk.getRemoteInfo()); }
  useEffect(() => { loadRemote(); }, []);

  async function save(partial: Partial<AppSettings>, note = 'Saved') {
    await onSave(partial); setSavedMsg(note); await loadRemote();
    setTimeout(() => setSavedMsg(null), 2000);
  }

  return (
    <div className="h-full overflow-y-auto px-8 py-7 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
          <p className="text-sm muted mt-1">Appearance, allowed folders, phone QR pairing, and Telegram bot.</p>
        </div>
        {savedMsg && <span className="text-xs font-medium muted">{savedMsg}</span>}
      </div>

      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2"><Palette className="w-4 h-4" />Theme &amp; Accent</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {THEMES.map((t) => (
            <button key={t.id} type="button" onClick={() => save({ theme: t.id })} className={`rounded-xl p-3 border text-left space-y-2 ${settings.theme === t.id ? 'border-current ring-1 ring-current' : 'divider'}`}>
              <div className="h-8 rounded-lg border border-black/10" style={{ backgroundColor: t.swatch }} />
              <div className="text-xs font-medium">{t.name}</div>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2.5 pt-1">
          <span className="text-xs muted">Accent color:</span>
          {ACCENTS.map((c) => <button key={c} type="button" onClick={() => save({ accentColor: c })} className={`w-6 h-6 rounded-full border-2 ${settings.accentColor === c ? 'border-current scale-110' : 'border-transparent'}`} style={{ backgroundColor: c }} />)}
          <input type="color" value={settings.accentColor} onChange={(e) => save({ accentColor: e.target.value })} className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent" />
        </div>
        <label className="flex items-center gap-2.5 text-sm pt-2 cursor-pointer">
          <input type="checkbox" checked={settings.minimizeToTray} onChange={(e) => save({ minimizeToTray: e.target.checked })} />
          Keep running in system tray when closing window
        </label>
      </section>

      <section className="glass-panel rounded-2xl p-6 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold">Allowed Folders (Sandbox)</h2>
            <p className="text-xs muted mt-0.5">The agent can ONLY work inside these folders.</p>
          </div>
          <button type="button" onClick={async () => { const p = await window.agentdesk.pickFolder(); if (p && !settings.allowedFolders.includes(p)) await save({ allowedFolders: [...settings.allowedFolders, p] }, 'Folder added'); }} className="btn-accent rounded-xl px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5">
            <FolderPlus className="w-3.5 h-3.5" />Add Folder
          </button>
        </div>
        <div className="divide-y divider">
          {settings.allowedFolders.map((folder) => (
            <div key={folder} className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-xs font-mono truncate">{folder}</span>
              <button type="button" onClick={() => save({ allowedFolders: settings.allowedFolders.filter((f) => f !== folder) })} className="p-1 muted hover:text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
            </div>
          ))}
        </div>
      </section>

      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2"><Smartphone className="w-4 h-4" />Phone Web Pairing (QR)</h2>
            <p className="text-xs muted mt-0.5">Scan on your phone (same Wi-Fi, or paste a Cloudflare Tunnel / Tailscale URL).</p>
          </div>
          <button type="button" onClick={async () => setRemote(await window.agentdesk.rotatePairingCode())} className="btn-soft rounded-xl px-3 py-1.5 text-xs inline-flex items-center gap-1.5"><RefreshCw className="w-3.5 h-3.5" />Rotate Code</button>
        </div>
        <label className="flex items-center gap-2.5 text-sm cursor-pointer">
          <input type="checkbox" checked={settings.webEnabled} onChange={(e) => save({ webEnabled: e.target.checked })} />
          Enable local phone web page (port {settings.webPort})
        </label>
        {remote && settings.webEnabled && (
          <div className="flex flex-col sm:flex-row gap-5 items-start">
            <img src={remote.qrDataUrl} alt="Pairing QR" className="w-40 h-40 rounded-xl bg-white p-2 border divider shrink-0" />
            <div className="space-y-2 text-xs min-w-0">
              <div><span className="muted">Pairing code: </span><span className="font-mono font-semibold text-sm">{remote.pairingCode}</span></div>
              <div className="break-all font-mono muted">{remote.url}</div>
              <div className="flex gap-2 pt-2">
                <input type="url" value={tunnelUrl} onChange={(e) => setTunnelUrl(e.target.value)} placeholder="Optional tunnel URL" className="field rounded-xl px-3 py-2 text-xs flex-1 min-w-[200px]" />
                <button type="button" onClick={() => save({ tunnelUrl }, 'Tunnel URL saved')} className="btn-soft rounded-xl px-3 py-2 text-xs font-medium">Save</button>
              </div>
            </div>
          </div>
        )}
      </section>

      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2"><Send className="w-4 h-4" />Telegram Bot</h2>
            <p className="text-xs muted mt-0.5">Paste token from @BotFather, then send <code className="font-mono">/pair {settings.pairingCode}</code> to your bot.</p>
          </div>
          {remote && <span className="text-xs px-2.5 py-1 rounded-full btn-soft capitalize">{remote.telegramStatus}</span>}
        </div>
        <label className="flex items-center gap-2.5 text-sm cursor-pointer">
          <input type="checkbox" checked={settings.telegramEnabled} onChange={(e) => save({ telegramEnabled: e.target.checked })} />
          Enable Telegram Bot
        </label>
        <div className="flex gap-2">
          <input type="password" value={tgToken} onChange={(e) => setTgToken(e.target.value)} placeholder="123456789:AAH..." className="field flex-1 rounded-xl px-3 py-2 text-sm font-mono" />
          <button type="button" onClick={() => save({ telegramBotToken: tgToken }, 'Token saved')} className="btn-accent rounded-xl px-4 py-2 text-sm font-medium">Save Token</button>
        </div>
        {settings.telegramAllowedChatId && <div className="text-xs muted">Paired Chat ID: <span className="font-mono">{settings.telegramAllowedChatId}</span></div>}
        {remote?.telegramError && <div className="text-xs text-red-500">{remote.telegramError}</div>}
      </section>
    </div>
  );
}