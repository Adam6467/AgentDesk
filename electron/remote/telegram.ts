import { AgentTask, ApprovalRequest } from '../../shared/types';
import { DatabaseService } from '../core/db';
import { TaskQueue } from '../core/queue';
import { SafetyController } from '../security/safety';

export class TelegramService {
  private running = false;
  private offset = 0;
  private status: 'off' | 'connected' | 'error' = 'off';
  private lastError = '';
  private abortCtrl: AbortController | null = null;

  constructor(private readonly db: DatabaseService, private readonly queue: TaskQueue, private readonly safety: SafetyController) {}

  getStatus(): { status: 'off' | 'connected' | 'error'; error?: string } {
    return { status: this.status, error: this.lastError || undefined };
  }

  sync(): void {
    const s = this.db.getSettings();
    if (!s.telegramEnabled || !s.telegramBotToken.trim()) { this.stop(); return; }
    if (this.running) return;
    this.running = true; this.status = 'connected'; this.lastError = '';
    this.abortCtrl = new AbortController();
    void this.pollLoop();
  }

  stop(): void { this.running = false; this.status = 'off'; this.abortCtrl?.abort(); this.abortCtrl = null; }

  private async api(method: string, body?: Record<string, unknown>): Promise<unknown> {
    const token = this.db.getSettings().telegramBotToken.trim();
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: this.abortCtrl?.signal, body: JSON.stringify(body ?? {}),
    });
    const json = (await res.json()) as { ok: boolean; result?: unknown; description?: string };
    if (!json.ok) throw new Error(json.description || `Telegram HTTP ${res.status}`);
    return json.result;
  }

  private async sendMessage(chatId: string, text: string, replyMarkup?: unknown): Promise<void> {
    if (!chatId || !this.running) return;
    try { await this.api('sendMessage', { chat_id: chatId, text: text.slice(0, 3900), ...(replyMarkup ? { reply_markup: replyMarkup } : {}) }); } catch {}
  }

  notifyTask(task: AgentTask): void {
    const chatId = this.db.getSettings().telegramAllowedChatId;
    if (!chatId) return;
    if (task.status === 'running' && task.currentStep === 'Started') void this.sendMessage(chatId, `Started task:\n${task.prompt}`);
    else if (task.status === 'completed') void this.sendMessage(chatId, `Done:\n${task.result || 'Completed.'}`);
    else if (task.status === 'failed') void this.sendMessage(chatId, `Task failed:\n${task.error}`);
    else if (task.status === 'stopped') void this.sendMessage(chatId, `Task stopped:\n${task.prompt}`);
  }

  notifyStep(step: string): void {
    const chatId = this.db.getSettings().telegramAllowedChatId;
    if (chatId) void this.sendMessage(chatId, `Step: ${step}`);
  }

  notifyApproval(req: ApprovalRequest): void {
    const chatId = this.db.getSettings().telegramAllowedChatId;
    if (!chatId) return;
    void this.sendMessage(chatId, `Approval needed (${req.risk}):\n${req.title}\n\n${req.description}`, {
      inline_keyboard: [[{ text: 'Approve', callback_data: `approve:${req.id}` }, { text: 'Reject', callback_data: `reject:${req.id}` }]],
    });
  }

  private async pollLoop(): Promise<void> {
    while (this.running) {
      try {
        const updates = (await this.api('getUpdates', { offset: this.offset, timeout: 20 })) as Array<{
          update_id: number;
          message?: { chat: { id: number }; text?: string };
          callback_query?: { id: string; data?: string; message?: { chat: { id: number } } };
        }>;
        this.status = 'connected'; this.lastError = '';
        for (const u of updates ?? []) {
          this.offset = u.update_id + 1;
          const settings = this.db.getSettings();
          if (u.callback_query?.data) {
            const chatId = String(u.callback_query.message?.chat.id ?? '');
            if (chatId && chatId === settings.telegramAllowedChatId) {
              const [action, id] = u.callback_query.data.split(':');
              if (id && (action === 'approve' || action === 'reject')) {
                this.safety.resolveApproval(id, action === 'approve');
                await this.api('answerCallbackQuery', { callback_query_id: u.callback_query.id, text: action === 'approve' ? 'Approved' : 'Rejected' });
              }
            }
            continue;
          }
          const msg = u.message; if (!msg?.text) continue;
          const chatId = String(msg.chat.id); const text = msg.text.trim();
          if (text.startsWith('/pair ')) {
            const code = text.slice(6).trim().toUpperCase();
            if (code === settings.pairingCode.toUpperCase()) {
              this.db.saveSettings({ telegramAllowedChatId: chatId });
              await this.sendMessage(chatId, 'Paired with AgentDesk. Send any message to queue a task.');
            } else await this.sendMessage(chatId, 'Wrong pairing code.');
            continue;
          }
          if (!settings.telegramAllowedChatId || chatId !== settings.telegramAllowedChatId) {
            await this.sendMessage(chatId, 'Not paired yet. Send: /pair YOUR_CODE'); continue;
          }
          if (text === '/stop') { this.safety.emergencyStop(); await this.sendMessage(chatId, 'Emergency stop activated.'); continue; }
          if (text === '/queue' || text === '/status') {
            const list = this.db.listTasks().slice(0, 6);
            await this.sendMessage(chatId, list.length ? list.map((t) => `[${t.status}] ${t.prompt.slice(0, 50)}`).join('\n') : 'Queue is empty.');
            continue;
          }
          const task = this.queue.enqueue(text, 'telegram');
          await this.sendMessage(chatId, `Queued: ${task.prompt}`);
        }
      } catch (err) {
        if (!this.running) break;
        this.status = 'error';
        this.lastError = err instanceof Error ? err.message : String(err);
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
  }
}