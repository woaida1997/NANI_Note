import type { AppSettings } from '../types/note';

const SETTINGS_KEY = 'nani_note_settings_v1';

function decodeBase64Utf8(b64: string): string {
  const trimmed = b64.trim();
  if (!trimmed) return '';
  try {
    const binary = atob(trimmed);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

const ENV_GEMINI_KEY = (import.meta.env.VITE_GEMINI_API_KEY || '').trim();
const ENV_GEMINI_BASE_URL = (
  import.meta.env.VITE_GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai/'
).trim();
const ENV_GEMINI_MODEL = (import.meta.env.VITE_GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
const ENV_OAUTH_CLIENT_ID = (import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID || '').trim();
const ENV_SERVICE_ACCOUNT_JSON = decodeBase64Utf8(
  import.meta.env.VITE_DRIVE_SERVICE_ACCOUNT_B64 || ''
);

export const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: ENV_GEMINI_KEY,
  geminiBaseUrl: ENV_GEMINI_BASE_URL,
  geminiModel: ENV_GEMINI_MODEL,
  geminiEmbeddingModel: 'gemini-embedding-001',
  autoRunAi: true,
  autoClassifyTopic: true,
  driveAuthMode: ENV_OAUTH_CLIENT_ID ? 'oauth' : 'service_account',
  serviceAccountJson: ENV_SERVICE_ACCOUNT_JSON,
  oauthClientId: ENV_OAUTH_CLIENT_ID,
  oauthAccessToken: '',
  oauthTokenExpiresAt: 0,
  driveFolderName: 'NANI_Note_Data',
  driveRootFolderId: '',
  autoSyncDrive: true,
  lastSyncAt: '',
  lastBackupAt: '',
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const effectiveSaJson = parsed.serviceAccountJson?.trim()
      ? parsed.serviceAccountJson
      : ENV_SERVICE_ACCOUNT_JSON;
    const effectiveOAuthClientId = parsed.oauthClientId?.trim()
      ? parsed.oauthClientId
      : ENV_OAUTH_CLIENT_ID;

    // 如果新配置了 OAuth Client ID 且本地尚未保存过 Client ID，默认切换到 OAuth 推荐模式
    const shouldAutoSwitchOAuth = Boolean(ENV_OAUTH_CLIENT_ID && !parsed.oauthClientId?.trim());

    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      geminiApiKey: parsed.geminiApiKey?.trim() ? parsed.geminiApiKey : ENV_GEMINI_KEY,
      geminiBaseUrl: parsed.geminiBaseUrl?.trim() ? parsed.geminiBaseUrl : ENV_GEMINI_BASE_URL,
      geminiModel: parsed.geminiModel?.trim() ? parsed.geminiModel : ENV_GEMINI_MODEL,
      oauthClientId: effectiveOAuthClientId,
      serviceAccountJson: effectiveSaJson,
      driveAuthMode: shouldAutoSwitchOAuth
        ? 'oauth'
        : parsed.driveAuthMode && parsed.driveAuthMode !== 'none'
        ? parsed.driveAuthMode
        : effectiveOAuthClientId
        ? 'oauth'
        : 'service_account',
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function updateSettings(partial: Partial<AppSettings>): AppSettings {
  const next = { ...loadSettings(), ...partial };
  saveSettings(next);
  return next;
}

/**
 * 导出可跨设备（电脑 -> 手机浏览器）迁移的配置文件 JSON
 */
export function serializeSettingsForExport(settings: AppSettings): string {
  const payload = {
    schema: 'nani_note_config_v1',
    exported_at: new Date().toISOString(),
    geminiApiKey: settings.geminiApiKey,
    geminiBaseUrl: settings.geminiBaseUrl,
    geminiModel: settings.geminiModel,
    geminiEmbeddingModel: settings.geminiEmbeddingModel,
    autoRunAi: settings.autoRunAi,
    autoClassifyTopic: settings.autoClassifyTopic,
    driveAuthMode: settings.driveAuthMode,
    serviceAccountJson: settings.serviceAccountJson,
    oauthClientId: settings.oauthClientId,
    driveFolderName: settings.driveFolderName,
    driveRootFolderId: settings.driveRootFolderId,
    autoSyncDrive: settings.autoSyncDrive,
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * 解析并合并导入的配置文件 JSON
 */
export function parseImportedSettingsJson(raw: string, current: AppSettings): AppSettings {
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('配置文件格式不正确，应为 JSON 对象');
  }

  // 兼容用户误导入裸 Service Account JSON 的情况
  if (typeof parsed.client_email === 'string' && typeof parsed.private_key === 'string') {
    return {
      ...current,
      driveAuthMode: 'service_account',
      serviceAccountJson: raw,
    };
  }

  // 兼容直接导入 Google OAuth 客户端 JSON（{"web": {"client_id": "..."}}）
  if (
    parsed.web &&
    typeof parsed.web === 'object' &&
    typeof (parsed.web as { client_id?: unknown }).client_id === 'string'
  ) {
    return {
      ...current,
      driveAuthMode: 'oauth',
      oauthClientId: (parsed.web as { client_id: string }).client_id,
    };
  }

  const hasKnownKey = [
    'geminiApiKey',
    'geminiBaseUrl',
    'geminiModel',
    'serviceAccountJson',
    'oauthClientId',
    'driveFolderName',
    'driveRootFolderId',
  ].some((k) => k in parsed);

  if (!hasKnownKey) {
    throw new Error('未在 JSON 中找到有效的 NANI Note 配置字段');
  }

  return {
    ...current,
    geminiApiKey:
      typeof parsed.geminiApiKey === 'string' ? parsed.geminiApiKey : current.geminiApiKey,
    geminiBaseUrl:
      typeof parsed.geminiBaseUrl === 'string' ? parsed.geminiBaseUrl : current.geminiBaseUrl,
    geminiModel:
      typeof parsed.geminiModel === 'string' ? parsed.geminiModel : current.geminiModel,
    geminiEmbeddingModel:
      typeof parsed.geminiEmbeddingModel === 'string'
        ? parsed.geminiEmbeddingModel
        : current.geminiEmbeddingModel,
    autoRunAi: typeof parsed.autoRunAi === 'boolean' ? parsed.autoRunAi : current.autoRunAi,
    autoClassifyTopic:
      typeof parsed.autoClassifyTopic === 'boolean'
        ? parsed.autoClassifyTopic
        : current.autoClassifyTopic,
    driveAuthMode:
      parsed.driveAuthMode === 'oauth' ||
      parsed.driveAuthMode === 'service_account' ||
      parsed.driveAuthMode === 'none'
        ? parsed.driveAuthMode
        : typeof parsed.oauthClientId === 'string' && parsed.oauthClientId.trim()
        ? 'oauth'
        : current.driveAuthMode,
    serviceAccountJson:
      typeof parsed.serviceAccountJson === 'string'
        ? parsed.serviceAccountJson
        : current.serviceAccountJson,
    oauthClientId:
      typeof parsed.oauthClientId === 'string' ? parsed.oauthClientId : current.oauthClientId,
    driveFolderName:
      typeof parsed.driveFolderName === 'string' && parsed.driveFolderName.trim()
        ? parsed.driveFolderName
        : current.driveFolderName,
    driveRootFolderId:
      typeof parsed.driveRootFolderId === 'string'
        ? parsed.driveRootFolderId
        : current.driveRootFolderId,
    autoSyncDrive:
      typeof parsed.autoSyncDrive === 'boolean' ? parsed.autoSyncDrive : current.autoSyncDrive,
  };
}
