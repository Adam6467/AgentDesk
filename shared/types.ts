export type ProviderId =
  | 'gemini'
  | 'groq'
  | 'openrouter'
  | 'deepseek'
  | 'custom';

export interface ProviderPreset {
  id: ProviderId;
  name: string;
  defaultBaseUrl: string;
  suggestedModels: string[];
  keyPlaceholder: string;
  docsHint: string;
}

export const PROVIDER_PRESETS: Record<ProviderId, ProviderPreset> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    keyPlaceholder: 'AIza...',
    docsHint: 'Free key from Google AI Studio (aistudio.google.com)',
  },
  groq: {
    id: 'groq',
    name: 'Groq',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen-qwq-32b'],
    keyPlaceholder: 'gsk_...',
    docsHint: 'Fast free tier at console.groq.com',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    suggestedModels: [
      'deepseek/deepseek-chat-v3-0324:free',
      'meta-llama/llama-3.3-70b-instruct:free',
      'google/gemini-2.0-flash-exp:free',
    ],
    keyPlaceholder: 'sk-or-v1-...',
    docsHint: 'Many free :free models at openrouter.ai/keys',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    keyPlaceholder: 'sk-...',
    docsHint: 'Key from platform.deepseek.com',
  },
  custom: {
    id: 'custom',
    name: 'Custom OpenAI-Compatible',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    suggestedModels: ['llama3.2', 'qwen2.5-coder'],
    keyPlaceholder: 'sk-... (optional for local Ollama)',
    docsHint: 'Works with Ollama, LM Studio, Together, Mistral, etc.',
  },
};

export interface StoredKeyMeta {
  id: string;
  provider: ProviderId;
  label: string;
  baseUrl: string;
  maskedKey: string;
  hasKey: boolean;
  updatedAt: string;
}

export interface SaveKeyInput {
  id?: string;
  provider: ProviderId;
  label: string;
  baseUrl: string;
  apiKey: string;
}

export interface ModelTarget {
  keyId: string;
  model: string;
}

export interface ModelSelection {
  primary: ModelTarget | null;
  fallback: ModelTarget | null;
}

export interface VaultSnapshot {
  encryptionAvailable: boolean;
  keys: StoredKeyMeta[];
  models: ModelSelection;
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

export type ThemeId = 'apple-light' | 'apple-dark' | 'warm-paper' | 'graphite-slate';

export interface AppSettings {
  allowedFolders: string[];
  theme: ThemeId;
  accentColor: string;
  webEnabled: boolean;
  webPort: number;
  tunnelUrl: string;
  telegramEnabled: boolean;
  telegramBotToken: string;
  telegramAllowedChatId: string;
  minimizeToTray: boolean;
  pairingCode: string;
}

export interface RemotePairingInfo {
  running: boolean;
  url: string;
  localUrl: string;
  pairingCode: string;
  qrDataUrl: string;
  telegramStatus: 'off' | 'connected' | 'error';
  telegramError?: string;
}

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'stopped';

export type TaskSource = 'desktop' | 'web' | 'telegram';

export interface AgentTask {
  id: string;
  prompt: string;
  source: TaskSource;
  status: TaskStatus;
  result: string;
  error: string;
  currentStep: string;
  createdAt: string;
  startedAt: string;
  finishedAt: string;
}

export type RiskLevel = 'low' | 'medium' | 'dangerous';

export interface ApprovalRequest {
  id: string;
  taskId: string;
  tool: string;
  title: string;
  description: string;
  risk: RiskLevel;
  createdAt: string;
}

export interface UndoPayload {
  kind: 'restore_file' | 'remove_created_file' | 'move_back';
  targetPath: string;
  backupPath?: string;
  originalPath?: string;
}

export interface ActivityLogEntry {
  id: string;
  taskId: string;
  level: 'info' | 'tool' | 'approval' | 'error' | 'system';
  tool: string;
  summary: string;
  detail: string;
  canUndo: boolean;
  undone: boolean;
  createdAt: string;
}

export interface MemoryItem {
  id: string;
  category: 'preference' | 'task' | 'note';
  key: string;
  content: string;
  createdAt: string;
}

export interface CustomToolDef {
  id: string;
  name: string;
  description: string;
  kind: 'command' | 'http';
  target: string;
  method: string;
  parametersJson: string;
  enabled: boolean;
  createdAt: string;
}

export interface ToolInfo {
  name: string;
  category: 'Files' | 'Browser' | 'Code' | 'Media' | 'System' | 'Memory' | 'Custom';
  description: string;
  requiresApproval: boolean;
  customId?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
  meta?: {
    provider?: ProviderId;
    keyLabel?: string;
    model?: string;
    latencyMs?: number;
    usedFallback?: boolean;
    fallbackReason?: string;
    steps?: string[];
  };
}

export interface AgentChatResponse {
  ok: boolean;
  message?: ChatMessage;
  error?: string;
}

export interface SystemSnapshot {
  platform: string;
  hostname: string;
  cpus: number;
  memoryTotalGb: number;
  memoryFreeGb: number;
  diskFreeGb: number | null;
  diskTotalGb: number | null;
  uptimeHours: number;
  emergencyStoppedAt: string | null;
}

export interface AgentEvent {
  type:
    | 'task_updated'
    | 'approval_requested'
    | 'approval_resolved'
    | 'log_added'
    | 'emergency_stop'
    | 'remote_updated';
  payload: unknown;
}

export interface AgentDeskAPI {
  getAppInfo: () => Promise<{ version: string; userDataPath: string }>;
  getSystemStatus: () => Promise<SystemSnapshot>;
  getVault: () => Promise<VaultSnapshot>;
  saveKey: (input: SaveKeyInput) => Promise<VaultSnapshot>;
  deleteKey: (keyId: string) => Promise<VaultSnapshot>;
  saveModelSelection: (selection: ModelSelection) => Promise<VaultSnapshot>;
  testKey: (keyId: string, model: string) => Promise<ConnectionTestResult>;

  getSettings: () => Promise<AppSettings>;
  saveSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  pickFolder: () => Promise<string | null>;

  getRemoteInfo: () => Promise<RemotePairingInfo>;
  rotatePairingCode: () => Promise<RemotePairingInfo>;

  listTasks: () => Promise<AgentTask[]>;
  enqueueTask: (prompt: string, source?: TaskSource) => Promise<AgentTask>;
  cancelTask: (taskId: string) => Promise<boolean>;
  deleteTask: (taskId: string) => Promise<boolean>;

  sendChat: (requestId: string, messages: ChatMessage[]) => Promise<AgentChatResponse>;
  cancelChat: (requestId: string) => Promise<boolean>;

  listApprovals: () => Promise<ApprovalRequest[]>;
  resolveApproval: (approvalId: string, approved: boolean) => Promise<boolean>;
  emergencyStop: () => Promise<boolean>;

  listLogs: (limit?: number) => Promise<ActivityLogEntry[]>;
  undoLog: (logId: string) => Promise<{ ok: boolean; message: string }>;
  clearLogs: () => Promise<boolean>;

  listTools: () => Promise<ToolInfo[]>;
  listCustomTools: () => Promise<CustomToolDef[]>;
  saveCustomTool: (tool: Omit<CustomToolDef, 'id' | 'createdAt'> & { id?: string }) => Promise<CustomToolDef[]>;
  deleteCustomTool: (id: string) => Promise<CustomToolDef[]>;

  listMemory: () => Promise<MemoryItem[]>;
  saveMemory: (category: MemoryItem['category'], key: string, content: string) => Promise<MemoryItem[]>;
  deleteMemory: (id: string) => Promise<MemoryItem[]>;

  onEvent: (cb: (event: AgentEvent) => void) => () => void;
}