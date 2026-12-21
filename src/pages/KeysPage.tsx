import React, { useMemo, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, Plus, ShieldAlert, ShieldCheck, Trash2, Zap } from 'lucide-react';
import { ConnectionTestResult, PROVIDER_PRESETS, ProviderId, VaultSnapshot } from '../../shared/types';

interface Props { vault: VaultSnapshot; onVaultChange: (next: VaultSnapshot) => void; }

export default function KeysPage({ vault, onVaultChange }: Props) {
  const [provider, setProvider] = useState<ProviderId>('gemini');
  const [label, setLabel] = useState('My Gemini Key');
  const [baseUrl, setBaseUrl] = useState(PROVIDER_PRESETS.gemini.defaultBaseUrl);
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [primaryKeyId, setPrimaryKeyId] = useState(vault.models.primary?.keyId ?? '');
  const [primaryModel, setPrimaryModel] = useState(vault.models.primary?.model ?? PROVIDER_PRESETS.gemini.suggestedModels[0]);
  const [fallbackKeyId, setFallbackKeyId] = useState(vault.models.fallback?.keyId ?? '');
  const [fallbackModel, setFallbackModel] = useState(vault.models.fallback?.model ?? '');
  const [modelsSavedNote, setModelsSavedNote] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, ConnectionTestResult>>({});

  const preset = PROVIDER_PRESETS[provider];
  const primaryKeyMeta = useMemo(() => vault.keys.find((k) => k.id === primaryKeyId) ?? null, [vault.keys, primaryKeyId]);
  const fallbackKeyMeta = useMemo(() => vault.keys.find((k) => k.id === fallbackKeyId) ?? null, [vault.keys, fallbackKeyId]);

  async function handleAddKey(e: React.FormEvent) {
    e.preventDefault(); setError(null); setSaving(true);
    try {
      const next = await window.agentdesk.saveKey({ provider, label, baseUrl, apiKey });
      onVaultChange(next); setApiKey('');
      if (!next.models.primary && next.keys.length === 1) {
        setPrimaryKeyId(next.keys[0].id);
        setPrimaryModel(PROVIDER_PRESETS[next.keys[0].provider].suggestedModels[0] ?? '');
      }
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setSaving(false); }
  }

  async function handleSaveModels() {
    setError(null); setModelsSavedNote(null);
    try {
      const next = await window.agentdesk.saveModelSelection({
        primary: primaryKeyId && primaryModel.trim() ? { keyId: primaryKeyId, model: primaryModel.trim() } : null,
        fallback: fallbackKeyId && fallbackModel.trim() ? { keyId: fallbackKeyId, model: fallbackModel.trim() } : null,
      });
      onVaultChange(next); setModelsSavedNote('Model routing saved.');
      setTimeout(() => setModelsSavedNote(null), 2500);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }

  async function handleTestKey(keyId: string, modelHint: string) {
    setTestingId(keyId);
    const meta = vault.keys.find((k) => k.id === keyId);
    const chosen = modelHint || (meta ? PROVIDER_PRESETS[meta.provider].suggestedModels[0] : '');
    try {
      const res = await window.agentdesk.testKey(keyId, chosen);
      setTestResults((prev) => ({ ...prev, [keyId]: res }));
    } finally { setTestingId(null); }
  }

  return (
    <div className="h-full overflow-y-auto px-8 py-7 space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">APIs &amp; Keys</h1>
          <p className="text-sm muted mt-1">Keys are encrypted locally on your device only.</p>
        </div>
        <div className={`flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full btn-soft ${vault.encryptionAvailable ? '' : 'text-red-500'}`}>
          {vault.encryptionAvailable ? <><ShieldCheck className="w-3.5 h-3.5" />OS Encryption Active</> : <><ShieldAlert className="w-3.5 h-3.5" />Encryption Unavailable</>}
        </div>
      </div>

      {error && <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3 text-sm text-red-500">{error}</div>}

      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold">Primary &amp; Fallback Models</h2>
            <p className="text-xs muted mt-0.5">Auto-switches to fallback on errors or rate limits (429).</p>
          </div>
          {modelsSavedNote && <span className="text-xs font-medium muted inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />{modelsSavedNote}</span>}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className="text-xs font-medium muted">Primary Key</label>
            <select value={primaryKeyId} onChange={(e) => { setPrimaryKeyId(e.target.value); const k = vault.keys.find((x) => x.id === e.target.value); if (k) setPrimaryModel(PROVIDER_PRESETS[k.provider].suggestedModels[0] ?? ''); }} className="field w-full rounded-xl px-3 py-2 text-sm">
              <option value="">Select a saved key…</option>
              {vault.keys.map((k) => <option key={k.id} value={k.id}>{k.label} ({PROVIDER_PRESETS[k.provider].name})</option>)}
            </select>
            <input type="text" value={primaryModel} onChange={(e) => setPrimaryModel(e.target.value)} placeholder="gemini-2.5-flash" className="field w-full rounded-xl px-3 py-2 text-sm" />
            {primaryKeyMeta && <div className="flex flex-wrap gap-1.5">{PROVIDER_PRESETS[primaryKeyMeta.provider].suggestedModels.map((m) => <button key={m} type="button" onClick={() => setPrimaryModel(m)} className="btn-soft text-[11px] px-2 py-0.5 rounded-full">{m}</button>)}</div>}
          </div>
          <div className="space-y-2">
            <label className="text-xs font-medium muted">Fallback Key (optional)</label>
            <select value={fallbackKeyId} onChange={(e) => { setFallbackKeyId(e.target.value); const k = vault.keys.find((x) => x.id === e.target.value); setFallbackModel(k ? (PROVIDER_PRESETS[k.provider].suggestedModels[0] ?? '') : ''); }} className="field w-full rounded-xl px-3 py-2 text-sm">
              <option value="">None</option>
              {vault.keys.map((k) => <option key={k.id} value={k.id}>{k.label} ({PROVIDER_PRESETS[k.provider].name})</option>)}
            </select>
            <input type="text" value={fallbackModel} onChange={(e) => setFallbackModel(e.target.value)} disabled={!fallbackKeyId} placeholder="llama-3.3-70b-versatile" className="field w-full rounded-xl px-3 py-2 text-sm disabled:opacity-50" />
            {fallbackKeyMeta && <div className="flex flex-wrap gap-1.5">{PROVIDER_PRESETS[fallbackKeyMeta.provider].suggestedModels.map((m) => <button key={m} type="button" onClick={() => setFallbackModel(m)} className="btn-soft text-[11px] px-2 py-0.5 rounded-full">{m}</button>)}</div>}
          </div>
        </div>
        <button type="button" onClick={handleSaveModels} disabled={!vault.keys.length} className="btn-accent rounded-xl text-sm font-medium px-4 py-2 disabled:opacity-40">Save Model Selection</button>
      </section>

      <section className="glass-panel rounded-2xl p-6">
        <h2 className="text-base font-semibold mb-4 flex items-center gap-2"><Plus className="w-4 h-4" />Add API Key</h2>
        <form onSubmit={handleAddKey} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-medium muted block mb-1.5">Provider</label>
              <select value={provider} onChange={(e) => { const p = e.target.value as ProviderId; setProvider(p); setBaseUrl(PROVIDER_PRESETS[p].defaultBaseUrl); setLabel(`My ${PROVIDER_PRESETS[p].name} Key`); }} className="field w-full rounded-xl px-3 py-2 text-sm">
                {(Object.keys(PROVIDER_PRESETS) as ProviderId[]).map((id) => <option key={id} value={id}>{PROVIDER_PRESETS[id].name}</option>)}
              </select>
              <p className="text-[11px] muted mt-1">{preset.docsHint}</p>
            </div>
            <div>
              <label className="text-xs font-medium muted block mb-1.5">Label</label>
              <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} required className="field w-full rounded-xl px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-medium muted block mb-1.5">Base URL</label>
              <input type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required className="field w-full rounded-xl px-3 py-2 font-mono text-xs" />
            </div>
            <div>
              <label className="text-xs font-medium muted block mb-1.5">API Key</label>
              <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={preset.keyPlaceholder} required={provider !== 'custom'} className="field w-full rounded-xl px-3 py-2 text-sm" />
            </div>
          </div>
          <button type="submit" disabled={saving} className="btn-accent rounded-xl text-sm font-medium px-4 py-2 inline-flex items-center gap-2 disabled:opacity-50">
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save Encrypted Key
          </button>
        </form>
      </section>

      <section className="glass-panel rounded-2xl p-6 space-y-3">
        <h2 className="text-base font-semibold">Saved Keys ({vault.keys.length})</h2>
        {vault.keys.length === 0 ? <p className="text-sm muted py-4 text-center">No keys saved yet.</p> : (
          <div className="divide-y divider">
            {vault.keys.map((k) => {
              const test = testResults[k.id];
              const hint = vault.models.primary?.keyId === k.id ? vault.models.primary.model : vault.models.fallback?.keyId === k.id ? vault.models.fallback.model : PROVIDER_PRESETS[k.provider].suggestedModels[0];
              return (
                <div key={k.id} className="py-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <KeyRound className="w-3.5 h-3.5 muted shrink-0" />
                        <span className="text-sm font-medium truncate">{k.label}</span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full btn-soft">{PROVIDER_PRESETS[k.provider].name}</span>
                      </div>
                      <p className="text-xs muted font-mono mt-1 truncate">{k.maskedKey} · {k.baseUrl}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button type="button" onClick={() => handleTestKey(k.id, hint)} disabled={testingId === k.id} className="btn-soft text-xs font-medium px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5">
                        {testingId === k.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />} Test
                      </button>
                      <button type="button" onClick={async () => { const next = await window.agentdesk.deleteKey(k.id); onVaultChange(next); if (primaryKeyId === k.id) { setPrimaryKeyId(''); setPrimaryModel(''); } if (fallbackKeyId === k.id) { setFallbackKeyId(''); setFallbackModel(''); } }} className="p-1.5 rounded-lg muted hover:text-red-500">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  {test && <div className={`text-xs rounded-lg px-3 py-1.5 ${test.ok ? 'btn-soft' : 'bg-red-500/10 text-red-500'}`}>{test.message}</div>}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}