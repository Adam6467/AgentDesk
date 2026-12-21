import { app, safeStorage } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  ModelSelection,
  SaveKeyInput,
  StoredKeyMeta,
  VaultSnapshot,
} from '../../shared/types';

interface RawKeyEntry {
  id: string;
  provider: StoredKeyMeta['provider'];
  label: string;
  baseUrl: string;
  encryptedKey: string;
  maskedKey: string;
  updatedAt: string;
}

interface RawVaultFile {
  version: 1;
  keys: RawKeyEntry[];
  models: ModelSelection;
}

export interface DecryptedKeyEntry {
  id: string;
  provider: StoredKeyMeta['provider'];
  label: string;
  baseUrl: string;
  apiKey: string;
}

function getVaultPath(): string {
  return path.join(app.getPath('userData'), 'agentdesk-vault.json');
}

function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return 'No key (local)';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export class VaultService {
  private loadRaw(): RawVaultFile {
    const filePath = getVaultPath();
    if (!fs.existsSync(filePath)) {
      return { version: 1, keys: [], models: { primary: null, fallback: null } };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<RawVaultFile>;
      return {
        version: 1,
        keys: Array.isArray(parsed.keys) ? parsed.keys : [],
        models: parsed.models ?? { primary: null, fallback: null },
      };
    } catch {
      return { version: 1, keys: [], models: { primary: null, fallback: null } };
    }
  }

  private saveRaw(data: RawVaultFile): void {
    const filePath = getVaultPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  }

  private encryptSecret(secret: string): string {
    if (!secret) return '';
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('OS encryption (safeStorage) is unavailable. Refusing to save key unencrypted.');
    }
    return safeStorage.encryptString(secret).toString('base64');
  }

  private decryptSecret(encryptedBase64: string): string {
    if (!encryptedBase64) return '';
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('OS encryption (safeStorage) is unavailable.');
    }
    return safeStorage.decryptString(Buffer.from(encryptedBase64, 'base64'));
  }

  getSnapshot(): VaultSnapshot {
    const raw = this.loadRaw();
    return {
      encryptionAvailable: safeStorage.isEncryptionAvailable(),
      keys: raw.keys.map((k) => ({
        id: k.id,
        provider: k.provider,
        label: k.label,
        baseUrl: k.baseUrl,
        maskedKey: k.maskedKey,
        hasKey: Boolean(k.encryptedKey),
        updatedAt: k.updatedAt,
      })),
      models: raw.models,
    };
  }

  saveKey(input: SaveKeyInput): VaultSnapshot {
    const raw = this.loadRaw();
    const label = input.label.trim();
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const trimmedKey = input.apiKey.trim();

    if (!label) throw new Error('Label is required.');
    if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
      throw new Error('Base URL must start with http:// or https://');
    }

    const now = new Date().toISOString();
    if (input.id) {
      const existing = raw.keys.find((k) => k.id === input.id);
      if (!existing) throw new Error('Key entry not found.');
      existing.provider = input.provider;
      existing.label = label;
      existing.baseUrl = baseUrl;
      if (trimmedKey) {
        existing.encryptedKey = this.encryptSecret(trimmedKey);
        existing.maskedKey = maskSecret(trimmedKey);
      }
      existing.updatedAt = now;
    } else {
      if (!trimmedKey && input.provider !== 'custom') {
        throw new Error('API key is required for this provider.');
      }
      raw.keys.push({
        id: crypto.randomUUID(),
        provider: input.provider,
        label,
        baseUrl,
        encryptedKey: trimmedKey ? this.encryptSecret(trimmedKey) : '',
        maskedKey: maskSecret(trimmedKey),
        updatedAt: now,
      });
    }

    this.saveRaw(raw);
    return this.getSnapshot();
  }

  deleteKey(keyId: string): VaultSnapshot {
    const raw = this.loadRaw();
    raw.keys = raw.keys.filter((k) => k.id !== keyId);
    if (raw.models.primary?.keyId === keyId) raw.models.primary = null;
    if (raw.models.fallback?.keyId === keyId) raw.models.fallback = null;
    this.saveRaw(raw);
    return this.getSnapshot();
  }

  saveModelSelection(selection: ModelSelection): VaultSnapshot {
    const raw = this.loadRaw();
    const validIds = new Set(raw.keys.map((k) => k.id));
    const sanitize = (t: ModelSelection['primary']) =>
      t && validIds.has(t.keyId) && t.model.trim()
        ? { keyId: t.keyId, model: t.model.trim() }
        : null;
    raw.models = {
      primary: sanitize(selection.primary),
      fallback: sanitize(selection.fallback),
    };
    this.saveRaw(raw);
    return this.getSnapshot();
  }

  getDecryptedKey(keyId: string): DecryptedKeyEntry {
    const raw = this.loadRaw();
    const found = raw.keys.find((k) => k.id === keyId);
    if (!found) throw new Error('Selected API key no longer exists.');
    return {
      id: found.id,
      provider: found.provider,
      label: found.label,
      baseUrl: found.baseUrl,
      apiKey: this.decryptSecret(found.encryptedKey),
    };
  }
}