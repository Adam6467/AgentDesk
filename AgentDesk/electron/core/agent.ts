import { ChatMessage, ProviderId } from '../../shared/types';
import { DatabaseService } from './db';
import { LLMMessage, LLMService } from './llm';
import { ToolRegistry } from '../tools/registry';

export interface AgentRunResult {
  text: string;
  steps: string[];
  meta: {
    provider?: ProviderId;
    keyLabel: string;
    model: string;
    latencyMs: number;
    usedFallback: boolean;
    fallbackReason?: string;
  };
}

export class AgentEngine {
  constructor(private readonly llm: LLMService, private readonly tools: ToolRegistry, private readonly db: DatabaseService) {}

  private buildSystemPrompt(): string {
    const folders = this.db.getSettings().allowedFolders.join(', ') || '(none)';
    const memories = this.db.listMemory().slice(0, 10).map((m) => `- [${m.category}] ${m.key}: ${m.content}`).join('\n');
    return [
      'You are AgentDesk, a calm, reliable AI agent running locally on the user computer.',
      `Allowed folders: ${folders}.`,
      'Use tools carefully to finish tasks step by step. Dangerous actions automatically prompt the user.',
      memories ? `Saved user memory:\n${memories}` : '',
    ].filter(Boolean).join('\n\n');
  }

  async run(params: { taskId: string; history: ChatMessage[]; signal: AbortSignal; onStep?: (step: string) => void }): Promise<AgentRunResult> {
    const messages: LLMMessage[] = [
      { role: 'system', content: this.buildSystemPrompt() },
      ...params.history.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-24).map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    ];
    const toolDefs = this.tools.getLLMDefinitions();
    const steps: string[] = [];
    let lastMeta: AgentRunResult['meta'] = { keyLabel: '', model: '', latencyMs: 0, usedFallback: false };

    for (let iter = 0; iter < 12; iter++) {
      if (params.signal.aborted) throw new Error('ABORTED');
      const res = await this.llm.completeWithFallback({ messages, tools: toolDefs, signal: params.signal });
      lastMeta = res.meta;
      if (!res.toolCalls.length) return { text: res.text || 'Done.', steps, meta: lastMeta };
      messages.push({ role: 'assistant', content: res.text || null, tool_calls: res.rawToolCalls });
      for (const tc of res.toolCalls) {
        const label = `Running ${tc.name}`;
        steps.push(label);
        params.onStep?.(label);
        const toolOut = await this.tools.execute(tc.name, tc.arguments, { taskId: params.taskId, signal: params.signal });
        messages.push({ role: 'tool', tool_call_id: tc.id, content: toolOut });
      }
    }
    return { text: 'Reached max step limit (12). Check Activity Log.', steps, meta: lastMeta };
  }
}