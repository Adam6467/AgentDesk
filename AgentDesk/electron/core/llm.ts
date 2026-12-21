import { ConnectionTestResult, ModelTarget, ProviderId } from '../../shared/types';
import { DecryptedKeyEntry, VaultService } from '../security/vault';

export interface LLMToolDefinition {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface LLMToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type LLMMessage =
  | { role: 'system' | 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
    }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface LLMResult {
  text: string;
  toolCalls: LLMToolCall[];
  rawToolCalls: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
  meta: {
    provider: ProviderId;
    keyLabel: string;
    model: string;
    latencyMs: number;
    usedFallback: boolean;
    fallbackReason?: string;
  };
}

interface RawCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: Array<{ id?: string; type?: 'function'; function?: { name?: string; arguments?: string } }>;
    };
  }>;
  error?: { message?: string };
}

function buildEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  return clean.endsWith('/chat/completions') ? clean : `${clean}/chat/completions`;
}

function buildHeaders(entry: DecryptedKeyEntry): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (entry.apiKey) h.Authorization = `Bearer ${entry.apiKey}`;
  if (entry.provider === 'openrouter') {
    h['HTTP-Referer'] = 'https://agentdesk.local';
    h['X-Title'] = 'AgentDesk';
  }
  return h;
}

async function requestCompletion(params: {
  entry: DecryptedKeyEntry;
  model: string;
  messages: LLMMessage[];
  tools?: LLMToolDefinition[];
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('Request timed out')), params.timeoutMs ?? 60_000);
  const onAbort = () => ctrl.abort(params.signal?.reason ?? new Error('ABORTED'));
  if (params.signal) {
    if (params.signal.aborted) { clearTimeout(timer); throw new Error('ABORTED'); }
    params.signal.addEventListener('abort', onAbort, { once: true });
  }
  const startedAt = Date.now();
  try {
    const body: Record<string, unknown> = { model: params.model, messages: params.messages };
    if (params.maxTokens) body.max_tokens = params.maxTokens;
    if (params.tools && params.tools.length > 0) { body.tools = params.tools; body.tool_choice = 'auto'; }
    const res = await fetch(buildEndpoint(params.entry.baseUrl), {
      method: 'POST',
      headers: buildHeaders(params.entry),
      signal: ctrl.signal,
      body: JSON.stringify(body),
    });
    const latencyMs = Date.now() - startedAt;
    const raw = await res.text();
    let json: RawCompletionResponse = {};
    try { json = JSON.parse(raw) as RawCompletionResponse; } catch {}
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${json?.error?.message || raw.slice(0, 220) || res.statusText}`);
    const message = json.choices?.[0]?.message;
    const text = typeof message?.content === 'string' ? message.content.trim() : '';
    const rawToolCalls = (message?.tool_calls ?? [])
      .filter((tc) => tc.function?.name)
      .map((tc, i) => ({
        id: tc.id || `call_${Date.now()}_${i}`,
        type: 'function' as const,
        function: { name: tc.function!.name!, arguments: tc.function!.arguments || '{}' },
      }));
    const toolCalls: LLMToolCall[] = rawToolCalls.map((tc) => {
      let args: Record<string, unknown> = {};
      try { args = JSON.parse(tc.function.arguments) as Record<string, unknown>; } catch {}
      return { id: tc.id, name: tc.function.name, arguments: args };
    });
    if (!text && toolCalls.length === 0) throw new Error('Model returned an empty response.');
    return { text, toolCalls, rawToolCalls, latencyMs };
  } catch (err) {
    if (params.signal?.aborted) throw new Error('ABORTED');
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    clearTimeout(timer);
    if (params.signal) params.signal.removeEventListener('abort', onAbort);
  }
}

export class LLMService {
  constructor(private readonly vault: VaultService) {}

  async testConnection(keyId: string, model: string): Promise<ConnectionTestResult> {
    const started = Date.now();
    try {
      const entry = this.vault.getDecryptedKey(keyId);
      if (!model.trim()) return { ok: false, latencyMs: 0, message: 'Enter a model name.' };
      const res = await requestCompletion({
        entry, model: model.trim(), messages: [{ role: 'user', content: 'Reply with OK' }], maxTokens: 32, timeoutMs: 25_000,
      });
      return { ok: true, latencyMs: res.latencyMs, message: `Connected (${res.latencyMs} ms) — "${res.text.slice(0, 40)}"` };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - started, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async completeWithFallback(params: { messages: LLMMessage[]; tools?: LLMToolDefinition[]; signal: AbortSignal }): Promise<LLMResult> {
    const { models } = this.vault.getSnapshot();
    const targets: ModelTarget[] = [];
    if (models.primary) targets.push(models.primary);
    if (models.fallback && (!models.primary || models.fallback.keyId !== models.primary.keyId || models.fallback.model !== models.primary.model)) {
      targets.push(models.fallback);
    }
    if (!targets.length) throw new Error('No primary model configured. Open APIs & Keys to add one.');

    let primaryReason: string | undefined;
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      const isFallback = i > 0;
      let entry: DecryptedKeyEntry;
      try { entry = this.vault.getDecryptedKey(target.keyId); }
      catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!isFallback && targets.length > 1) { primaryReason = msg; continue; }
        throw err;
      }
      try {
        const res = await requestCompletion({ entry, model: target.model, messages: params.messages, tools: params.tools, signal: params.signal });
        return {
          text: res.text, toolCalls: res.toolCalls, rawToolCalls: res.rawToolCalls,
          meta: { provider: entry.provider, keyLabel: entry.label, model: target.model, latencyMs: res.latencyMs, usedFallback: isFallback, fallbackReason: isFallback ? primaryReason : undefined },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === 'ABORTED' || params.signal.aborted) throw new Error('ABORTED');
        if (!isFallback && targets.length > 1) { primaryReason = msg; continue; }
        throw new Error(isFallback && primaryReason ? `Primary failed (${primaryReason}) & fallback failed (${msg})` : msg);
      }
    }
    throw new Error('All configured models failed.');
  }
}