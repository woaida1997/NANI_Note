import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  FileJson,
  FolderCheck,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { db, getAllCleanNotes, mergeNotesByTimestamp } from '../db/database';
import { testGeminiConnection } from '../services/geminiService';
import {
  isDriveConfigured,
  parseServiceAccountJson,
  requestGoogleOAuthToken,
  testDriveConnection,
  type DrivePermissionTestResult,
  type DriveSyncSummary,
} from '../services/googleDriveService';
import {
  parseImportedSettingsJson,
  serializeSettingsForExport,
} from '../services/settings';
import type { AppSettings } from '../types/note';
import { buildFullExportZip } from '../utils/exportArchive';
import { formatCardTime } from '../utils/noteSchema';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => void;
  onSyncNow: (forceBackup?: boolean) => Promise<DriveSyncSummary | null>;
  onBatchEmbedMissing: () => Promise<void>;
  missingEmbeddingCount: number;
  totalNotesCount: number;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

const MODEL_PRESETS = ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-pro'];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  settings,
  onSaveSettings,
  onSyncNow,
  onBatchEmbedMissing,
  missingEmbeddingCount,
  totalNotesCount,
  onNotify,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [showAiAdvanced, setShowAiAdvanced] = useState(false);
  const [showDriveAdvanced, setShowDriveAdvanced] = useState(false);

  // 测试与执行状态
  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiStatus, setGeminiStatus] = useState<{ ok: boolean; msg: string } | null>(null);

  const [testingDrive, setTestingDrive] = useState(false);
  const [drivePermResult, setDrivePermResult] = useState<DrivePermissionTestResult | null>(null);
  const [driveError, setDriveError] = useState('');
  const [oauthLoading, setOauthLoading] = useState(false);

  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [exportingZip, setExportingZip] = useState(false);
  const [embeddingLoading, setEmbeddingLoading] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);

  const configImportRef = useRef<HTMLInputElement | null>(null);
  const saFileInputRef = useRef<HTMLInputElement | null>(null);
  const notesImportRef = useRef<HTMLInputElement | null>(null);
  const autoTestedKeyRef = useRef<string>('');

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setGeminiStatus(null);
      setDriveError('');
      setSyncMessage('');
    }
  }, [open, settings]);

  const parsedSa = useMemo(() => {
    if (!draft.serviceAccountJson.trim()) return null;
    try {
      return parseServiceAccountJson(draft.serviceAccountJson);
    } catch {
      return null;
    }
  }, [draft.serviceAccountJson]);

  const saInvalidNotice = useMemo(() => {
    if (!draft.serviceAccountJson.trim()) return '';
    try {
      parseServiceAccountJson(draft.serviceAccountJson);
      return '';
    } catch (err) {
      return err instanceof Error ? err.message : 'Service Account JSON 格式无效';
    }
  }, [draft.serviceAccountJson]);

  const commitDraft = (next: AppSettings) => {
    setDraft(next);
    onSaveSettings(next);
  };

  // 自动测试 Google Drive 读写 NANI_Note_Data 权限
  const runDrivePermissionTest = async (targetSettings: AppSettings) => {
    setTestingDrive(true);
    setDriveError('');
    setDrivePermResult(null);
    try {
      const result = await testDriveConnection(targetSettings);
      setDrivePermResult(result);
      if (result.rootId && result.rootId !== targetSettings.driveRootFolderId) {
        commitDraft({ ...targetSettings, driveRootFolderId: result.rootId });
      }
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : '权限测试失败');
    } finally {
      setTestingDrive(false);
    }
  };

  // 当粘贴/上传了一个新的有效 Service Account JSON 时，自动保存并测试读写权限
  useEffect(() => {
    if (!open || !parsedSa) return;
    const fingerprint = `${parsedSa.client_email}:${parsedSa.private_key_id || parsedSa.private_key.slice(0, 32)}:${draft.driveFolderName}:${draft.driveRootFolderId}`;
    if (autoTestedKeyRef.current === fingerprint) return;
    // 仅在用户输入/变更了新的有效凭证后自动触发，避免每次打开抽屉重复打请求
    if (draft.serviceAccountJson !== settings.serviceAccountJson && parsedSa) {
      autoTestedKeyRef.current = fingerprint;
      const next: AppSettings = {
        ...draft,
        driveAuthMode: 'service_account',
      };
      commitDraft(next);
      void runDrivePermissionTest(next);
    }
  }, [open, parsedSa, draft, settings.serviceAccountJson]);

  if (!open) return null;

  const handleTestGemini = async () => {
    commitDraft(draft);
    setTestingGemini(true);
    setGeminiStatus(null);
    try {
      await testGeminiConnection(draft);
      setGeminiStatus({
        ok: true,
        msg: `连通成功 · 模型 ${draft.geminiModel} 响应正常`,
      });
    } catch (err) {
      setGeminiStatus({
        ok: false,
        msg: err instanceof Error ? err.message : '连接失败',
      });
    } finally {
      setTestingGemini(false);
    }
  };

  const handleUploadSaJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const creds = parseServiceAccountJson(text);
      const next: AppSettings = {
        ...draft,
        driveAuthMode: 'service_account',
        serviceAccountJson: text,
      };
      autoTestedKeyRef.current = `${creds.client_email}:${creds.private_key_id || creds.private_key.slice(0, 32)}:${next.driveFolderName}:${next.driveRootFolderId}`;
      commitDraft(next);
      onNotify('已导入 Service Account 凭证，正在自动测试读写权限…');
      await runDrivePermissionTest(next);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'JSON 解析失败');
    } finally {
      e.target.value = '';
    }
  };

  const handleExportConfig = () => {
    commitDraft(draft);
    const json = serializeSettingsForExport(draft);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nani_note_config.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('已导出配置 JSON（可发到手机直接导入）');
  };

  const handleImportConfig = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const merged = parseImportedSettingsJson(text, draft);
      commitDraft(merged);
      onNotify('配置 JSON 导入成功并已保存至本地');
      if (merged.driveAuthMode === 'service_account' && merged.serviceAccountJson.trim()) {
        void runDrivePermissionTest(merged);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '配置导入失败', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleConnectOAuth = async () => {
    setOauthLoading(true);
    setDriveError('');
    setDrivePermResult(null);
    try {
      const { accessToken, expiresAt } = await requestGoogleOAuthToken(draft.oauthClientId);
      const next: AppSettings = {
        ...draft,
        driveAuthMode: 'oauth',
        oauthAccessToken: accessToken,
        oauthTokenExpiresAt: expiresAt,
      };
      commitDraft(next);
      onNotify('Google 账号授权成功，正在测试 NANI_Note_Data 读写权限…');
      await runDrivePermissionTest(next);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Google OAuth 授权失败');
    } finally {
      setOauthLoading(false);
    }
  };

  const handleManualSync = async (forceBackup = false) => {
    const next: AppSettings = effectiveDraft;
    commitDraft(next);
    setSyncing(true);
    setSyncMessage('');
    try {
      const summary = await onSyncNow(forceBackup);
      if (summary) {
        setSyncMessage(
          `同步成功：共 ${summary.totalNotes} 条（远端 +${summary.addedFromRemote} / 更新 ${summary.updatedFromRemote} / 录音 +${summary.uploadedAudioCount} / 归档目录更新 ${summary.organizedFilesUpdated} 份${
            summary.backupCreated ? ` / 已生成快照 ${summary.backupFileName}` : ''
          }）`
        );
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleExportFullZip = async () => {
    setExportingZip(true);
    try {
      const cleanNotes = await getAllCleanNotes();
      const { blob, fileName, count } = buildFullExportZip(cleanNotes);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(`已导出全量压缩包（含 ${count} 条 Markdown 与标准 JSON）`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '压缩包导出失败', 'error');
    } finally {
      setExportingZip(false);
    }
  };

  const handleImportNotesJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const arr = Array.isArray(parsed) ? parsed : parsed?.notes;
      if (!Array.isArray(arr)) {
        throw new Error('JSON 格式不正确，需要笔记对象数组');
      }
      const res = await mergeNotesByTimestamp(arr);
      onNotify(`导入合并完成：新增 ${res.added} 条，更新 ${res.updated} 条`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导入失败', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleClearLocal = async () => {
    if (
      !window.confirm(
        '确定清空本地浏览器缓存的所有笔记与录音吗？如果已同步 Google Drive，云端数据不会受影响。'
      )
    ) {
      return;
    }
    await db.transaction('rw', db.notes, db.audioBlobs, db.deletedNotes, async () => {
      await db.notes.clear();
      await db.audioBlobs.clear();
      await db.deletedNotes.clear();
    });
    onNotify('已清空本地缓存数据');
  };

  const effectiveDraft: AppSettings =
    draft.driveAuthMode === 'oauth'
      ? draft
      : parsedSa
      ? { ...draft, driveAuthMode: 'service_account' }
      : draft;
  const driveReady = isDriveConfigured(effectiveDraft);
  const oauthRemainingMin =
    draft.driveAuthMode === 'oauth' && draft.oauthTokenExpiresAt
      ? Math.max(0, Math.round((draft.oauthTokenExpiresAt - Date.now()) / 60_000))
      : 0;
  const oauthAuthorized =
    draft.driveAuthMode === 'oauth' &&
    Boolean(draft.oauthAccessToken.trim()) &&
    (!draft.oauthTokenExpiresAt || draft.oauthTokenExpiresAt - 60_000 > Date.now());
  const oauthExpired =
    draft.driveAuthMode === 'oauth' &&
    Boolean(draft.oauthAccessToken.trim()) &&
    Boolean(draft.oauthTokenExpiresAt) &&
    draft.oauthTokenExpiresAt - 60_000 <= Date.now();

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end">
      {/* 遮罩 */}
      <div
        className="fixed inset-0 bg-black/30 backdrop-blur-[2px]"
        onClick={() => {
          commitDraft(effectiveDraft);
          onClose();
        }}
      />

      {/* 设置抽屉本体（移动端底部弹出 / 桌面端右侧滑出） */}
      <aside className="relative z-10 flex max-h-[90vh] w-full flex-col rounded-t-3xl bg-[#F7F7F5] shadow-2xl sm:h-full sm:max-h-full sm:max-w-[440px] sm:rounded-none sm:rounded-l-3xl">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-black/[0.06] bg-white px-5 py-4 rounded-t-3xl sm:rounded-tl-3xl sm:rounded-tr-none">
          <div>
            <h2 className="text-[15.5px] font-semibold text-[#1D1D1F]">设置</h2>
            <p className="text-[11.5px] text-zinc-400">
              配置仅保存在本地浏览器，支持跨设备导入导出
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              commitDraft(effectiveDraft);
              onClose();
            }}
            className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            aria-label="关闭设置"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 快捷配置 JSON 导入/导出栏 */}
        <div className="flex items-center justify-between gap-2 border-b border-black/[0.05] bg-white/75 px-5 py-2.5">
          <span className="flex items-center gap-1.5 text-[11.5px] text-zinc-500">
            <FileJson className="h-3.5 w-3.5 text-zinc-400" />
            <span>配置文件迁移</span>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => configImportRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2.5 py-1 text-[11.5px] font-medium text-zinc-700 transition hover:bg-zinc-50 active:scale-95"
            >
              <Upload className="h-3 w-3" />
              导入配置
            </button>
            <button
              type="button"
              onClick={handleExportConfig}
              className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2.5 py-1 text-[11.5px] font-medium text-zinc-700 transition hover:bg-zinc-50 active:scale-95"
            >
              <Download className="h-3 w-3" />
              导出配置
            </button>
            <input
              ref={configImportRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportConfig}
              className="hidden"
            />
          </div>
        </div>

        {/* 主体内容区（单列极简流，手机端一手掌控） */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5">
          {/* 区块 1：Gemini API Key 与测试连通性 */}
          <section className="rounded-2xl border border-black/[0.06] bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1D1D1F]">
                <KeyRound className="h-4 w-4 text-[#2E9E6B]" />
                <span>Gemini AI</span>
              </div>
              <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-[10.5px] font-mono text-zinc-500">
                {draft.geminiModel}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type={showKey ? 'text' : 'password'}
                value={draft.geminiApiKey}
                onChange={(e) => setDraft({ ...draft, geminiApiKey: e.target.value })}
                onBlur={() => commitDraft(effectiveDraft)}
                placeholder="输入 Gemini API Key…"
                className="w-full min-w-0 rounded-xl border border-black/10 bg-[#FAFAFA] px-3 py-2 text-xs font-mono text-[#1D1D1F] focus:border-[#2E9E6B] focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-black/10 text-zinc-500 hover:bg-zinc-50"
                aria-label={showKey ? '隐藏密钥' : '显示密钥'}
              >
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={testingGemini || !draft.geminiApiKey.trim()}
                onClick={handleTestGemini}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#2E9E6B] px-3.5 py-1.5 text-xs font-medium text-white shadow-2xs transition hover:bg-[#26875B] active:scale-95 disabled:opacity-45"
              >
                {testingGemini ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                测试连通性
              </button>

              <button
                type="button"
                onClick={() => setShowAiAdvanced((v) => !v)}
                className="inline-flex items-center gap-0.5 text-[11.5px] text-zinc-400 hover:text-zinc-700"
              >
                <span>模型与高级选项</span>
                {showAiAdvanced ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {geminiStatus && (
              <div
                className={`rounded-xl px-3 py-2 text-xs ${
                  geminiStatus.ok
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                    : 'bg-rose-50 text-rose-600 border border-rose-200/70'
                }`}
              >
                {geminiStatus.msg}
              </div>
            )}

            {showAiAdvanced && (
              <div className="space-y-3 border-t border-black/[0.06] pt-3">
                <label className="block space-y-1">
                  <span className="text-[11.5px] font-medium text-zinc-600">Base URL</span>
                  <input
                    type="text"
                    value={draft.geminiBaseUrl}
                    onChange={(e) => setDraft({ ...draft, geminiBaseUrl: e.target.value })}
                    onBlur={() => commitDraft(effectiveDraft)}
                    placeholder="https://generativelanguage.googleapis.com/v1beta/openai/"
                    className="w-full rounded-xl border border-black/10 bg-[#FAFAFA] px-3 py-1.5 text-[11.5px] font-mono text-[#1D1D1F] focus:border-[#2E9E6B] focus:bg-white focus:outline-none"
                  />
                </label>

                <div className="space-y-1">
                  <span className="text-[11.5px] font-medium text-zinc-600">模型名称</span>
                  <input
                    type="text"
                    value={draft.geminiModel}
                    onChange={(e) => setDraft({ ...draft, geminiModel: e.target.value })}
                    onBlur={() => commitDraft(effectiveDraft)}
                    className="w-full rounded-xl border border-black/10 bg-[#FAFAFA] px-3 py-1.5 text-[11.5px] font-mono text-[#1D1D1F] focus:border-[#2E9E6B] focus:bg-white focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {MODEL_PRESETS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => commitDraft({ ...draft, geminiModel: m })}
                        className={`rounded-md px-2 py-0.5 text-[10.5px] font-mono ${
                          draft.geminiModel === m
                            ? 'bg-[#2E9E6B]/15 text-[#1F7A50] font-medium'
                            : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11.5px] font-medium text-zinc-600">Embedding 向量模型</span>
                  <input
                    type="text"
                    value={draft.geminiEmbeddingModel}
                    onChange={(e) => setDraft({ ...draft, geminiEmbeddingModel: e.target.value })}
                    onBlur={() => commitDraft(effectiveDraft)}
                    className="w-full rounded-xl border border-black/10 bg-[#FAFAFA] px-3 py-1.5 text-[11.5px] font-mono text-[#1D1D1F] focus:border-[#2E9E6B] focus:bg-white focus:outline-none"
                  />
                </label>

                <label className="flex items-center justify-between text-xs text-zinc-700 cursor-pointer">
                  <span>保存后静默 AI 打标与向量化</span>
                  <input
                    type="checkbox"
                    checked={draft.autoRunAi}
                    onChange={(e) => commitDraft({ ...draft, autoRunAi: e.target.checked })}
                    className="h-4 w-4 accent-[#2E9E6B]"
                  />
                </label>

                <label className="flex items-center justify-between text-xs text-zinc-700 cursor-pointer">
                  <span>自动识别拍摄点子归入选题库</span>
                  <input
                    type="checkbox"
                    checked={draft.autoClassifyTopic}
                    onChange={(e) =>
                      commitDraft({ ...draft, autoClassifyTopic: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#2E9E6B]"
                  />
                </label>
              </div>
            )}
          </section>

          {/* 区块 2：Google Drive 凭证（支持 OAuth 个人云盘 & Service Account） */}
          <section className="rounded-2xl border border-black/[0.06] bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1D1D1F]">
                <Cloud className="h-4 w-4 text-[#2E9E6B]" />
                <span>Google Drive 云盘</span>
              </div>
              {draft.driveAuthMode === 'service_account' && (
                <button
                  type="button"
                  onClick={() => saFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg bg-zinc-100 px-2.5 py-1 text-[11.5px] font-medium text-zinc-700 transition hover:bg-zinc-200 active:scale-95"
                >
                  <Upload className="h-3 w-3" />
                  上传 .json 密钥
                </button>
              )}
              <input
                ref={saFileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleUploadSaJson}
                className="hidden"
              />
            </div>

            {/* 认证模式切换：个人云盘推荐 OAuth 2.0，Workspace 共享盘可用 Service Account */}
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/[0.045] p-1">
              <button
                type="button"
                onClick={() => {
                  const next: AppSettings = { ...draft, driveAuthMode: 'oauth' };
                  commitDraft(next);
                  setDriveError('');
                  setDrivePermResult(null);
                }}
                className={`rounded-lg py-1.5 text-[11.5px] font-medium transition ${
                  draft.driveAuthMode === 'oauth'
                    ? 'bg-white text-[#1D1D1F] shadow-2xs'
                    : 'text-zinc-500 hover:text-zinc-800'
                }`}
              >
                Google 账号授权（推荐）
              </button>
              <button
                type="button"
                onClick={() => {
                  const next: AppSettings = { ...draft, driveAuthMode: 'service_account' };
                  commitDraft(next);
                  setDriveError('');
                  setDrivePermResult(null);
                }}
                className={`rounded-lg py-1.5 text-[11.5px] font-medium transition ${
                  draft.driveAuthMode !== 'oauth'
                    ? 'bg-white text-[#1D1D1F] shadow-2xs'
                    : 'text-zinc-500 hover:text-zinc-800'
                }`}
              >
                Service Account 密钥
              </button>
            </div>

            {draft.driveAuthMode === 'oauth' ? (
              <div className="space-y-2.5">
                <label className="block space-y-1">
                  <span className="text-[11.5px] text-zinc-500">
                    Google OAuth Web Client ID（使用个人云盘完整空间，支持新建笔记/录音/备份）
                  </span>
                  <input
                    type="text"
                    value={draft.oauthClientId}
                    onChange={(e) => setDraft({ ...draft, oauthClientId: e.target.value })}
                    onBlur={() => commitDraft(effectiveDraft)}
                    placeholder="39253197185-xxxx.apps.googleusercontent.com"
                    className="w-full rounded-xl border border-black/10 bg-[#FAFAFA] px-3 py-2 text-xs font-mono text-[#1D1D1F] focus:border-[#2E9E6B] focus:bg-white focus:outline-none"
                  />
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={oauthLoading || !draft.oauthClientId.trim()}
                    onClick={handleConnectOAuth}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1D1D1F] px-3.5 py-1.5 text-xs font-medium text-white shadow-2xs transition hover:bg-black active:scale-95 disabled:opacity-45"
                  >
                    {oauthLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Cloud className="h-3.5 w-3.5" />
                    )}
                    {oauthAuthorized ? '重新授权 Google 账号' : '一键授权 Google 账号'}
                  </button>

                  {oauthAuthorized && (
                    <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#2E9E6B]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {oauthRemainingMin > 0 ? `已授权 · 约剩 ${oauthRemainingMin} 分钟` : '已授权'}
                    </span>
                  )}

                  {oauthExpired && (
                    <span className="text-[11px] text-amber-600">
                      授权已到期，点击同步或重新授权即可续期
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <>
                <textarea
                  value={draft.serviceAccountJson}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      driveAuthMode: 'service_account',
                      serviceAccountJson: e.target.value,
                    })
                  }
                  rows={4}
                  placeholder='粘贴 Google Service Account 凭证 JSON，或点击右上角上传 .json 文件（导入后将自动测试 NANI_Note_Data 读写权限）'
                  className="w-full rounded-xl border border-black/10 bg-[#FAFAFA] p-2.5 text-[11px] font-mono leading-relaxed text-zinc-700 focus:border-[#2E9E6B] focus:bg-white focus:outline-none"
                />

                {saInvalidNotice && (
                  <p className="text-[11.5px] text-rose-500">{saInvalidNotice}</p>
                )}

                {parsedSa && (
                  <div className="rounded-xl bg-[#F4F8F6] border border-emerald-200/70 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[11.5px] font-medium text-emerald-950">
                        {parsedSa.client_email}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(parsedSa.client_email);
                          setCopiedEmail(true);
                          setTimeout(() => setCopiedEmail(false), 1500);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-800 border border-emerald-200"
                      >
                        {copiedEmail ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedEmail ? '已复制' : '复制邮箱'}
                      </button>
                    </div>
                    <p className="text-[11px] leading-relaxed text-emerald-900/75">
                      注：Google 限制 Service Account 在免费个人云盘中新建文件（配额为 0）；若为个人账号请切换左侧「Google 账号授权（推荐）」，若为 Workspace 共享云端硬盘则可直接读写。
                    </p>
                  </div>
                )}
              </>
            )}

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={testingDrive || !driveReady}
                onClick={() => {
                  commitDraft(effectiveDraft);
                  void runDrivePermissionTest(effectiveDraft);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-black/10 bg-[#FAFAFA] px-3 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 active:scale-95 disabled:opacity-45"
              >
                {testingDrive ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2E9E6B]" />
                ) : (
                  <FolderCheck className="h-3.5 w-3.5 text-[#2E9E6B]" />
                )}
                测试 {draft.driveFolderName || 'NANI_Note_Data'} 读写权限
              </button>

              <button
                type="button"
                onClick={() => setShowDriveAdvanced((v) => !v)}
                className="inline-flex items-center gap-0.5 text-[11.5px] text-zinc-400 hover:text-zinc-700"
              >
                <span>目录设置</span>
                {showDriveAdvanced ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {drivePermResult && (
              <div
                className={`rounded-xl border px-3 py-2 text-xs space-y-1 ${
                  drivePermResult.quotaLimited
                    ? 'border-amber-200 bg-amber-50/85 text-amber-900'
                    : 'border-emerald-200 bg-emerald-50/85 text-emerald-800'
                }`}
              >
                <div className="flex items-center gap-1.5 font-medium">
                  <CheckCircle2
                    className={`h-3.5 w-3.5 ${
                      drivePermResult.quotaLimited ? 'text-amber-600' : 'text-[#2E9E6B]'
                    }`}
                  />
                  <span>
                    {drivePermResult.quotaLimited
                      ? `${drivePermResult.folderName} 已连接（受限模式：可覆写 notes_index.json）`
                      : `${drivePermResult.folderName} 权限校验通过（读 ✓ · 写 ✓）`}
                  </span>
                </div>
                <div className="text-[11px] opacity-80">
                  {drivePermResult.detailMessage ||
                    `目录 ID：${drivePermResult.rootId} · ${
                      drivePermResult.hasIndexFile
                        ? '已发现云端 notes_index.json'
                        : '首次同步将自动创建 notes_index.json'
                    }`}
                </div>
              </div>
            )}

            {driveError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-600">
                权限测试失败：{driveError}
              </div>
            )}

            {showDriveAdvanced && (
              <div className="space-y-2.5 border-t border-black/[0.06] pt-3">
                <label className="block space-y-1">
                  <span className="text-[11.5px] font-medium text-zinc-600">专属文件夹名称</span>
                  <input
                    type="text"
                    value={draft.driveFolderName}
                    onChange={(e) => setDraft({ ...draft, driveFolderName: e.target.value })}
                    onBlur={() => commitDraft(effectiveDraft)}
                    placeholder="NANI_Note_Data"
                    className="w-full rounded-xl border border-black/10 bg-[#FAFAFA] px-3 py-1.5 text-[11.5px] font-mono text-[#1D1D1F] focus:border-[#2E9E6B] focus:bg-white focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11.5px] font-medium text-zinc-600">
                    指定共享 Folder ID（可选，留空自动查找/创建）
                  </span>
                  <input
                    type="text"
                    value={draft.driveRootFolderId}
                    onChange={(e) => setDraft({ ...draft, driveRootFolderId: e.target.value })}
                    onBlur={() => commitDraft(effectiveDraft)}
                    placeholder="例如：1AbCdeFgHiJk..."
                    className="w-full rounded-xl border border-black/10 bg-[#FAFAFA] px-3 py-1.5 text-[11.5px] font-mono text-[#1D1D1F] focus:border-[#2E9E6B] focus:bg-white focus:outline-none"
                  />
                </label>

                <label className="flex items-center justify-between text-xs text-zinc-700 cursor-pointer">
                  <span>修改笔记后自动后台静默同步</span>
                  <input
                    type="checkbox"
                    checked={draft.autoSyncDrive}
                    onChange={(e) =>
                      commitDraft({ ...effectiveDraft, autoSyncDrive: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#2E9E6B]"
                  />
                </label>
              </div>
            )}
          </section>

          {/* 区块 3：数据管理（手动立即同步 + 一键导出全量 Markdown/JSON 压缩包） */}
          <section className="rounded-2xl border border-black/[0.06] bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1D1D1F]">
                <Database className="h-4 w-4 text-[#2E9E6B]" />
                <span>数据管理</span>
              </div>
              <span className="text-[11px] text-zinc-400">本地共 {totalNotesCount} 条笔记</span>
            </div>

            {/* 两大主操作按钮 */}
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                disabled={syncing || !driveReady}
                onClick={() => handleManualSync(false)}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2E9E6B] px-4 py-2.5 text-xs font-medium text-white shadow-xs transition hover:bg-[#26875B] active:scale-[0.99] disabled:opacity-45"
              >
                {syncing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                <span>手动立即同步 Google Drive</span>
              </button>

              <button
                type="button"
                disabled={exportingZip}
                onClick={handleExportFullZip}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1D1D1F] px-4 py-2.5 text-xs font-medium text-white shadow-xs transition hover:bg-black active:scale-[0.99] disabled:opacity-45"
              >
                {exportingZip ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Archive className="h-4 w-4" />
                )}
                <span>一键导出全量 Markdown / JSON 压缩包 (.zip)</span>
              </button>
            </div>

            {syncMessage && (
              <p className="rounded-xl bg-emerald-50 border border-emerald-200/70 px-3 py-2 text-[11.5px] text-emerald-800">
                {syncMessage}
              </p>
            )}

            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-400">
              <span>
                上次同步：{settings.lastSyncAt ? formatCardTime(settings.lastSyncAt) : '尚未同步'}
              </span>
              <span>
                上次 24h 快照：{settings.lastBackupAt ? formatCardTime(settings.lastBackupAt) : '暂无'}
              </span>
            </div>

            {/* 辅助数据维护操作 */}
            <div className="flex flex-wrap items-center gap-2 border-t border-black/[0.05] pt-3">
              <button
                type="button"
                onClick={() => notesImportRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-[#FAFAFA] px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-600 hover:bg-zinc-100"
              >
                <Upload className="h-3 w-3" />
                导入 notes_index.json
              </button>
              <input
                ref={notesImportRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportNotesJson}
                className="hidden"
              />

              <button
                type="button"
                disabled={embeddingLoading || missingEmbeddingCount === 0 || !draft.geminiApiKey.trim()}
                onClick={async () => {
                  commitDraft(effectiveDraft);
                  setEmbeddingLoading(true);
                  try {
                    await onBatchEmbedMissing();
                  } finally {
                    setEmbeddingLoading(false);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-black/10 bg-[#FAFAFA] px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-45"
              >
                {embeddingLoading ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3 text-[#2E9E6B]" />
                )}
                补全向量 ({missingEmbeddingCount})
              </button>

              <button
                type="button"
                onClick={handleClearLocal}
                className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11.5px] font-medium text-rose-500 hover:bg-rose-50"
              >
                <Trash2 className="h-3 w-3" />
                清空本地
              </button>
            </div>
          </section>
        </div>

        {/* 底部保存栏 */}
        <div className="border-t border-black/[0.06] bg-white px-5 py-3 pb-safe">
          <button
            type="button"
            onClick={() => {
              commitDraft(effectiveDraft);
              onClose();
            }}
            className="w-full rounded-xl bg-[#2E9E6B] py-2.5 text-xs font-medium text-white shadow-xs transition hover:bg-[#26875B] active:scale-[0.99]"
          >
            保存并关闭
          </button>
        </div>
      </aside>
    </div>
  );
};
