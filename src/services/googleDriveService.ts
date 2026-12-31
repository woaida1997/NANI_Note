import { db, getAllCleanNotes, mergeNotesByTimestamp } from '../db/database';
import type { AppSettings, Note } from '../types/note';
import {
  buildOrganizedDriveArtifacts,
  fastContentHash,
} from '../utils/driveCatalogBuilder';
import {
  getAudioExtension,
  getYearMonthFolder,
  sanitizeNoteForExport,
} from '../utils/noteSchema';
import { updateSettings } from './settings';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CATALOG_CACHE_KEY = 'nani_note_drive_catalog_cache_v1';

export interface ServiceAccountCredentials {
  type?: string;
  project_id?: string;
  private_key_id?: string;
  private_key: string;
  client_email: string;
  token_uri?: string;
}

export interface DriveSyncSummary {
  totalNotes: number;
  addedFromRemote: number;
  updatedFromRemote: number;
  uploadedAudioCount: number;
  organizedFilesUpdated: number;
  backupCreated: boolean;
  backupFileName?: string;
  syncedAt: string;
}

interface DriveCatalogCache {
  rootId: string;
  files: Record<string, { hash: string; fileId: string }>;
}

function loadCatalogCache(rootId: string): DriveCatalogCache {
  try {
    const raw = localStorage.getItem(CATALOG_CACHE_KEY);
    if (!raw) return { rootId, files: {} };
    const parsed = JSON.parse(raw) as Partial<DriveCatalogCache>;
    if (parsed.rootId !== rootId || !parsed.files || typeof parsed.files !== 'object') {
      return { rootId, files: {} };
    }
    return { rootId, files: { ...parsed.files } };
  } catch {
    return { rootId, files: {} };
  }
}

function saveCatalogCache(cache: DriveCatalogCache): void {
  try {
    localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage errors
  }
}

// 内存缓存 Service Account 换取的 Access Token
let cachedSaToken: { email: string; token: string; expiresAt: number } | null = null;

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const cleaned = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function parseServiceAccountJson(raw: string): ServiceAccountCredentials {
  const parsed = JSON.parse(raw) as Partial<ServiceAccountCredentials>;
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error('无效的 Google Service Account JSON：缺少 client_email 或 private_key');
  }
  return {
    type: parsed.type,
    project_id: parsed.project_id,
    private_key_id: parsed.private_key_id,
    private_key: parsed.private_key,
    client_email: parsed.client_email,
    token_uri: parsed.token_uri || 'https://oauth2.googleapis.com/token',
  };
}

/**
 * 在浏览器中使用 Web Crypto API 对 Service Account JWT 进行 RS256 签名并换取 Access Token
 */
async function getServiceAccountAccessToken(saJson: string): Promise<string> {
  const creds = parseServiceAccountJson(saJson);
  const now = Date.now();
  if (
    cachedSaToken &&
    cachedSaToken.email === creds.client_email &&
    cachedSaToken.expiresAt - 60_000 > now
  ) {
    return cachedSaToken.token;
  }

  const keyData = pemToArrayBuffer(creds.private_key);
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyData,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const iat = Math.floor(now / 1000);
  const exp = iat + 3600;
  const tokenUri = creds.token_uri || 'https://oauth2.googleapis.com/token';

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope: DRIVE_SCOPE,
      aud: tokenUri,
      iat,
      exp,
    })
  );

  const signingInput = `${header}.${payload}`;
  const signatureBuffer = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(signatureBuffer))}`;

  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Service Account 换取 Token 失败 (${res.status}): ${errText.slice(0, 180)}`);
  }

  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new Error('Google OAuth 未返回 access_token');
  }

  cachedSaToken = {
    email: creds.client_email,
    token: data.access_token,
    expiresAt: now + (data.expires_in || 3600) * 1000,
  };

  return data.access_token;
}

/**
 * 动态加载 Google Identity Services 并弹出 OAuth 2.0 授权获取 Access Token
 */
export async function requestGoogleOAuthToken(
  clientId: string,
  prompt: '' | 'consent' | 'select_account' = 'consent'
): Promise<{
  accessToken: string;
  expiresAt: number;
}> {
  const trimmed = clientId.trim();
  if (!trimmed) {
    throw new Error('请先填写 Google OAuth Client ID');
  }

  await new Promise<void>((resolve, reject) => {
    if ((window as unknown as { google?: { accounts?: { oauth2?: unknown } } }).google?.accounts?.oauth2) {
      resolve();
      return;
    }
    const existing = document.getElementById('google-gsi-script');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('无法加载 Google OAuth SDK')), {
        once: true,
      });
      return;
    }
    const script = document.createElement('script');
    script.id = 'google-gsi-script';
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('无法加载 Google Identity Services 脚本'));
    document.head.appendChild(script);
  });

  return new Promise((resolve, reject) => {
    const googleApi = (
      window as unknown as {
        google?: {
          accounts?: {
            oauth2?: {
              initTokenClient: (config: {
                client_id: string;
                scope: string;
                callback: (resp: {
                  access_token?: string;
                  expires_in?: number;
                  error?: string;
                  error_description?: string;
                }) => void;
                error_callback?: (err: { type?: string; message?: string }) => void;
              }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
            };
          };
        };
      }
    ).google;

    const oauth2 = googleApi?.accounts?.oauth2;
    if (!oauth2) {
      reject(new Error('Google OAuth SDK 初始化失败（请检查网络能否访问 accounts.google.com）'));
      return;
    }

    const tokenClient = oauth2.initTokenClient({
      client_id: trimmed,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          const detail = resp.error_description
            ? `${resp.error}: ${resp.error_description}`
            : resp.error || 'OAuth 授权被取消';
          reject(new Error(detail));
          return;
        }
        const expiresAt = Date.now() + (resp.expires_in || 3600) * 1000;
        resolve({ accessToken: resp.access_token, expiresAt });
      },
      error_callback: (err) => {
        if (err.type === 'popup_closed') {
          reject(new Error('授权弹窗被关闭（popup_closed）'));
        } else if (err.type === 'popup_failed_to_open') {
          reject(new Error('浏览器拦截了授权弹窗（popup_failed_to_open），请允许此站点弹出窗口'));
        } else {
          reject(new Error(`Google OAuth 错误: ${err.type || err.message || '未知错误'}`));
        }
      },
    });

    tokenClient.requestAccessToken({ prompt });
  });
}

export function isDriveTokenReady(settings: AppSettings): boolean {
  if (settings.driveAuthMode === 'service_account') {
    return Boolean(settings.serviceAccountJson.trim());
  }
  if (settings.driveAuthMode === 'oauth') {
    return (
      Boolean(settings.oauthAccessToken.trim()) &&
      (!settings.oauthTokenExpiresAt || settings.oauthTokenExpiresAt - 60_000 > Date.now())
    );
  }
  return false;
}

export async function getValidDriveAccessToken(settings: AppSettings): Promise<string> {
  if (settings.driveAuthMode === 'service_account') {
    if (!settings.serviceAccountJson.trim()) {
      throw new Error('请先导入 Google Service Account 凭证 JSON');
    }
    return getServiceAccountAccessToken(settings.serviceAccountJson);
  }

  if (settings.driveAuthMode === 'oauth') {
    if (
      settings.oauthAccessToken.trim() &&
      (!settings.oauthTokenExpiresAt || settings.oauthTokenExpiresAt - 60_000 > Date.now())
    ) {
      return settings.oauthAccessToken.trim();
    }
    throw new Error('Google OAuth Token 未授权或已过期，请在设置中点击「重新授权」');
  }

  throw new Error('尚未配置 Google Drive 认证方式');
}

export function isDriveConfigured(settings: AppSettings): boolean {
  if (settings.driveAuthMode === 'service_account') {
    return Boolean(settings.serviceAccountJson.trim());
  }
  if (settings.driveAuthMode === 'oauth') {
    return Boolean(settings.oauthClientId.trim() || settings.oauthAccessToken.trim());
  }
  return false;
}

async function driveFetch(token: string, url: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let detail = errText.slice(0, 200);
    try {
      const parsed = JSON.parse(errText) as { error?: { message?: string } };
      if (parsed.error?.message) detail = parsed.error.message;
    } catch {
      // ignore
    }
    throw new Error(`Google Drive API 错误 (${res.status}): ${detail}`);
  }
  return res;
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function findFileOrFolder(
  token: string,
  name: string,
  parentId?: string,
  mimeType?: string
): Promise<{ id: string; name: string } | null> {
  const conditions = [`name = '${escapeDriveQuery(name)}'`, 'trashed = false'];
  if (parentId) conditions.push(`'${escapeDriveQuery(parentId)}' in parents`);
  if (mimeType) conditions.push(`mimeType = '${escapeDriveQuery(mimeType)}'`);

  const params = new URLSearchParams({
    q: conditions.join(' and '),
    fields: 'files(id, name, modifiedTime)',
    pageSize: '5',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const res = await driveFetch(token, `${DRIVE_API}/files?${params.toString()}`);
  const data = (await res.json()) as { files?: Array<{ id: string; name: string }> };
  return data.files && data.files.length > 0 ? data.files[0] : null;
}

async function createFolder(token: string, name: string, parentId?: string): Promise<string> {
  const metadata: Record<string, unknown> = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) metadata.parents = [parentId];

  const res = await driveFetch(token, `${DRIVE_API}/files?supportsAllDrives=true&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  });
  const data = (await res.json()) as { id: string };
  return data.id;
}

async function ensureFolder(token: string, name: string, parentId?: string): Promise<string> {
  const existing = await findFileOrFolder(
    token,
    name,
    parentId,
    'application/vnd.google-apps.folder'
  );
  if (existing) return existing.id;
  return createFolder(token, name, parentId);
}

async function uploadMultipartFile(params: {
  token: string;
  fileName: string;
  mimeType: string;
  content: Blob | string;
  parentId: string;
  existingFileId?: string;
}): Promise<string> {
  const { token, fileName, mimeType, content, parentId, existingFileId } = params;
  const metadata: Record<string, unknown> = existingFileId
    ? { name: fileName }
    : { name: fileName, parents: [parentId] };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' })
  );
  const fileBlob =
    content instanceof Blob ? content : new Blob([content], { type: mimeType });
  form.append('file', fileBlob);

  const url = existingFileId
    ? `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&supportsAllDrives=true&fields=id`
    : `${DRIVE_UPLOAD_API}/files?uploadType=multipart&supportsAllDrives=true&fields=id`;

  const res = await driveFetch(token, url, {
    method: existingFileId ? 'PATCH' : 'POST',
    body: form,
  });
  const data = (await res.json()) as { id: string };
  return data.id;
}

async function resolveDataFolderStructure(
  token: string,
  settings: AppSettings
): Promise<{
  rootId: string;
  dailyFolderId: string;
  topicsFolderId: string;
  tagsFolderId: string;
  audioFolderId: string;
  backupsFolderId: string;
}> {
  const folderName = (settings.driveFolderName || 'NANI_Note_Data').trim();
  let rootId = settings.driveRootFolderId.trim();
  if (!rootId) {
    rootId = await ensureFolder(token, folderName);
    updateSettings({ driveRootFolderId: rootId });
  }

  const [dailyFolderId, topicsFolderId, tagsFolderId, audioFolderId, backupsFolderId] =
    await Promise.all([
      ensureFolder(token, 'daily', rootId),
      ensureFolder(token, 'topics', rootId),
      ensureFolder(token, 'tags', rootId),
      ensureFolder(token, 'audio', rootId),
      ensureFolder(token, 'backups', rootId),
    ]);

  return {
    rootId,
    dailyFolderId,
    topicsFolderId,
    tagsFolderId,
    audioFolderId,
    backupsFolderId,
  };
}

export interface DrivePermissionTestResult {
  rootId: string;
  folderName: string;
  canRead: boolean;
  canWrite: boolean;
  hasIndexFile: boolean;
  quotaLimited?: boolean;
  detailMessage?: string;
}

/**
 * 自动测试 Google Drive 读写 NANI_Note_Data 文件夹权限：
 * 1. 认证并定位/创建 NANI_Note_Data、audio/、backups/
 * 2. 实际写入临时探测文件、回读校验内容，再清理删除，确保持有完整读写权限
 * 3. 若个人云盘触发 Service Account 0GB 配额限制（storageQuotaExceeded），给出明确诊断
 */
export async function testDriveConnection(
  settings: AppSettings
): Promise<DrivePermissionTestResult> {
  const token = await getValidDriveAccessToken(settings);
  const { rootId } = await resolveDataFolderStructure(token, settings);
  const folderName = settings.driveFolderName || 'NANI_Note_Data';

  // 检查是否已存在 notes_index.json（验证列表读权限）
  const existingIndex = await findFileOrFolder(token, 'notes_index.json', rootId);

  // 写入临时探测文件并回读，真实校验写+读+删权限
  const probeName = `.nani_rw_probe_${Date.now()}.txt`;
  const probeContent = `nani-note-rw-ok-${Date.now()}`;
  let probeFileId = '';
  try {
    probeFileId = await uploadMultipartFile({
      token,
      fileName: probeName,
      mimeType: 'text/plain',
      content: probeContent,
      parentId: rootId,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('storageQuotaExceeded') || msg.includes('do not have storage quota')) {
      if (existingIndex) {
        return {
          rootId,
          folderName,
          canRead: true,
          canWrite: true,
          hasIndexFile: true,
          quotaLimited: true,
          detailMessage:
            '个人 Google 云盘限制 Service Account 新建文件（仅可覆写你手动创建的 notes_index.json，无法上传新语音与快照备份）。建议切换到「Google 账号授权 (OAuth)」解锁全部功能。',
        };
      }
      throw new Error(
        'Google 限制 Service Account 在个人云盘中新建文件（配额为 0）。请切换到上方「Google 账号授权 (OAuth)」即可使用你自己的云盘空间，或在 NANI_Note_Data 中手动创建一个空的 notes_index.json（仅同步文字）。'
      );
    }
    throw err;
  }

  let canRead = false;
  try {
    const readRes = await driveFetch(
      token,
      `${DRIVE_API}/files/${encodeURIComponent(probeFileId)}?alt=media&supportsAllDrives=true`
    );
    const readBack = await readRes.text();
    canRead = readBack.trim() === probeContent;
  } finally {
    await driveFetch(
      token,
      `${DRIVE_API}/files/${encodeURIComponent(probeFileId)}?supportsAllDrives=true`,
      { method: 'DELETE' }
    ).catch(() => undefined);
  }

  return {
    rootId,
    folderName,
    canRead,
    canWrite: Boolean(probeFileId),
    hasIndexFile: Boolean(existingIndex),
  };
}

/**
 * 从 Google Drive 下载音频文件并缓存到本地 IndexedDB
 */
export async function downloadAudioFromDrive(
  noteId: string,
  audioDriveId: string,
  settings: AppSettings
): Promise<Blob> {
  const token = await getValidDriveAccessToken(settings);
  const res = await driveFetch(
    token,
    `${DRIVE_API}/files/${encodeURIComponent(audioDriveId)}?alt=media&supportsAllDrives=true`
  );
  const blob = await res.blob();
  const mimeType = blob.type || 'audio/mp4';

  await db.audioBlobs.put({
    noteId,
    blob,
    mimeType,
    relativePath: `downloaded/${noteId}.${getAudioExtension(mimeType)}`,
    durationSec: 0,
    uploaded: true,
    createdAt: new Date().toISOString(),
  });

  return blob;
}

/**
 * 与 Google Drive 完整同步：
 * 1. 读取远端 notes_index.json
 * 2. 若距上次备份超过 24 小时，自动写入 backups/notes_backup_YYYY-MM-DD.json
 * 3. 按 updated_at 增量合并（Upsert）本地与远端笔记
 * 4. 上传尚未同步的语音录音到 audio/YYYY-MM/note_xxx.m4a 并回写 audio_drive_id
 * 5. 将严格符合 NANI_flow Schema 的最新数组写回 notes_index.json
 */
export async function syncNotesWithDrive(
  settings: AppSettings,
  options?: { forceBackup?: boolean; onStatus?: (msg: string) => void }
): Promise<DriveSyncSummary> {
  const report = options?.onStatus;
  report?.('正在验证 Google Drive 凭证...');
  const token = await getValidDriveAccessToken(settings);

  report?.('正在定位 NANI_Note_Data 分层目录...');
  const {
    rootId,
    dailyFolderId,
    topicsFolderId,
    tagsFolderId,
    audioFolderId,
    backupsFolderId,
  } = await resolveDataFolderStructure(token, settings);

  // 1. 查找并读取远端 notes_index.json
  report?.('正在拉取远端 notes_index.json...');
  const indexFile = await findFileOrFolder(token, 'notes_index.json', rootId);
  let remoteRawNotes: unknown[] = [];
  let remoteJsonText = '';

  if (indexFile) {
    const res = await driveFetch(
      token,
      `${DRIVE_API}/files/${encodeURIComponent(indexFile.id)}?alt=media&supportsAllDrives=true`
    );
    remoteJsonText = await res.text();
    try {
      const parsed = JSON.parse(remoteJsonText);
      if (Array.isArray(parsed)) {
        remoteRawNotes = parsed;
      } else if (parsed && Array.isArray((parsed as { notes?: unknown[] }).notes)) {
        remoteRawNotes = (parsed as { notes: unknown[] }).notes;
      }
    } catch {
      remoteRawNotes = [];
    }
  }

  // 2. 自动 24 小时快照备份（在覆盖远端前先留存备份）
  let backupCreated = false;
  let backupFileName: string | undefined;
  const lastBackupTime = settings.lastBackupAt ? Date.parse(settings.lastBackupAt) || 0 : 0;
  const needsBackup =
    options?.forceBackup ||
    (remoteRawNotes.length > 0 && Date.now() - lastBackupTime >= BACKUP_INTERVAL_MS);

  if (needsBackup) {
    const now = new Date();
    const dateStamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(
      now.getMinutes()
    ).padStart(2, '0')}`;
    backupFileName = `notes_backup_${dateStamp}.json`;
    report?.(`正在生成云端快照备份 ${backupFileName}...`);

    const snapshotPayload =
      remoteJsonText.trim() ||
      JSON.stringify(await getAllCleanNotes(), null, 2);

    try {
      await uploadMultipartFile({
        token,
        fileName: backupFileName,
        mimeType: 'application/json',
        content: snapshotPayload,
        parentId: backupsFolderId,
      });

      backupCreated = true;
      updateSettings({ lastBackupAt: now.toISOString() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // Service Account 在个人云盘无法新建备份文件时，不阻断主笔记覆写
      if (!msg.includes('storageQuotaExceeded') && !msg.includes('do not have storage quota')) {
        throw err;
      }
      backupFileName = undefined;
    }
  }

  // 3. 按 updated_at 时间戳增量合并（Upsert）
  report?.('正在按时间戳增量合并笔记...');
  const { added, updated } = await mergeNotesByTimestamp(remoteRawNotes);

  // 4. 上传未同步的本地录音文件到 audio/YYYY-MM/note_xxx.<ext>
  const pendingAudios = await db.audioBlobs.filter((item) => !item.uploaded).toArray();
  let uploadedAudioCount = 0;
  const monthFolderCache = new Map<string, string>();

  for (const audioRec of pendingAudios) {
    const note = await db.notes.get(audioRec.noteId);
    if (!note) continue;

    if (note.audio_drive_id) {
      await db.audioBlobs.update(audioRec.noteId, { uploaded: true });
      continue;
    }

    const ym = getYearMonthFolder(note.created_at);
    let ymFolderId = monthFolderCache.get(ym);
    if (!ymFolderId) {
      ymFolderId = await ensureFolder(token, ym, audioFolderId);
      monthFolderCache.set(ym, ymFolderId);
    }

    const ext = getAudioExtension(audioRec.mimeType);
    const fileName = `${note.id}.${ext}`;
    report?.(`正在上传录音 ${ym}/${fileName}...`);

    let driveFileId = '';
    try {
      driveFileId = await uploadMultipartFile({
        token,
        fileName,
        mimeType: audioRec.mimeType || 'audio/mp4',
        content: audioRec.blob,
        parentId: ymFolderId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('storageQuotaExceeded') || msg.includes('do not have storage quota')) {
        // 个人盘 Service Account 配额受限时跳过新建音频，避免阻断文字笔记同步
        continue;
      }
      throw err;
    }

    const updatedNote: Note = {
      ...note,
      audio_drive_id: driveFileId,
      updated_at: new Date().toISOString(),
    };
    await db.notes.put(updatedNote);
    await db.audioBlobs.update(audioRec.noteId, {
      uploaded: true,
      relativePath: `${ym}/${fileName}`,
    });
    uploadedAudioCount++;
  }

  // 5. 写回严格标准的 notes_index.json
  const finalNotes = (await getAllCleanNotes())
    .map((n) => sanitizeNoteForExport(n))
    .filter((n): n is Note => n !== null);

  report?.('正在写入最新 notes_index.json...');
  await uploadMultipartFile({
    token,
    fileName: 'notes_index.json',
    mimeType: 'application/json',
    content: JSON.stringify(finalNotes, null, 2),
    parentId: rootId,
    existingFileId: indexFile?.id,
  });

  // 6. 同步分层目录与 Agent 轻量化索引（daily/、topics/、tags/、agent_catalog.json、README_FOR_AGENT.md）
  //    通过内容哈希增量更新：只上传发生变化的目录文件，既整齐又省配额
  report?.('正在按月 / 选题阶段 / 标签整理云盘目录...');
  const folderIdMap: Record<'' | 'daily' | 'topics' | 'tags', string> = {
    '': rootId,
    daily: dailyFolderId,
    topics: topicsFolderId,
    tags: tagsFolderId,
  };
  const artifacts = buildOrganizedDriveArtifacts(finalNotes);
  const cache = loadCatalogCache(rootId);
  let organizedFilesUpdated = 0;

  for (const artifact of artifacts) {
    const hash = fastContentHash(artifact.content);
    const cached = cache.files[artifact.key];
    if (cached && cached.hash === hash && cached.fileId) {
      continue;
    }

    const parentId = folderIdMap[artifact.folder];
    let targetFileId: string | undefined = cached?.fileId;

    try {
      if (!targetFileId) {
        const found = await findFileOrFolder(token, artifact.fileName, parentId);
        targetFileId = found?.id;
      }

      let savedId: string;
      try {
        savedId = await uploadMultipartFile({
          token,
          fileName: artifact.fileName,
          mimeType: artifact.mimeType,
          content: artifact.content,
          parentId,
          existingFileId: targetFileId,
        });
      } catch (patchErr) {
        const msg = patchErr instanceof Error ? patchErr.message : '';
        // 如果缓存的 fileId 在云盘中被手动删掉了（404），重新查找或新建
        if (targetFileId && msg.includes('(404)')) {
          const foundAgain = await findFileOrFolder(token, artifact.fileName, parentId);
          savedId = await uploadMultipartFile({
            token,
            fileName: artifact.fileName,
            mimeType: artifact.mimeType,
            content: artifact.content,
            parentId,
            existingFileId: foundAgain?.id,
          });
        } else {
          throw patchErr;
        }
      }

      cache.files[artifact.key] = { hash, fileId: savedId };
      organizedFilesUpdated++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('storageQuotaExceeded') || msg.includes('do not have storage quota')) {
        // 个人盘 Service Account 受限时跳过新建归档文件，不影响主索引
        break;
      }
      throw err;
    }
  }
  saveCatalogCache(cache);

  const syncedAt = new Date().toISOString();
  updateSettings({ lastSyncAt: syncedAt });

  return {
    totalNotes: finalNotes.length,
    addedFromRemote: added,
    updatedFromRemote: updated,
    uploadedAudioCount,
    organizedFilesUpdated,
    backupCreated,
    backupFileName,
    syncedAt,
  };
}
