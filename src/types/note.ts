export type NoteType = 'daily' | 'topic_idea';

export type TopicStatus = 'inbox' | 'scripting' | 'filmed' | 'published';

export interface TopicMeta {
  status: TopicStatus;
  hook_idea: string;
  video_angle: string;
  content_id: string;
}

/**
 * 严格遵守 NANI_flow 互通标准数据结构
 */
export interface Note {
  id: string;
  type: NoteType;
  content: string;
  raw_transcript: string;
  audio_drive_id: string;
  tags: string[];
  topic_meta: TopicMeta;
  embedding: number[];
  created_at: string;
  updated_at: string;
}

export interface AudioBlobRecord {
  noteId: string;
  blob: Blob;
  mimeType: string;
  /** e.g. "2026-12/note_20261230_1767063377.m4a" */
  relativePath: string;
  durationSec: number;
  uploaded: boolean;
  createdAt: string;
}

export interface DeletedNoteRecord {
  id: string;
  deletedAt: string;
}

export type AiJobState = 'idle' | 'transcribing' | 'analyzing' | 'error';

export interface AiStatusMap {
  [noteId: string]: {
    state: AiJobState;
    message?: string;
  };
}

export type DriveAuthMode = 'none' | 'service_account' | 'oauth';

export interface AppSettings {
  geminiApiKey: string;
  geminiBaseUrl: string;
  geminiModel: string;
  geminiEmbeddingModel: string;
  autoRunAi: boolean;
  autoClassifyTopic: boolean;
  driveAuthMode: DriveAuthMode;
  serviceAccountJson: string;
  oauthClientId: string;
  oauthAccessToken: string;
  oauthTokenExpiresAt: number;
  driveFolderName: string;
  driveRootFolderId: string;
  autoSyncDrive: boolean;
  lastSyncAt: string;
  lastBackupAt: string;
}

export type ViewTab = 'all' | 'daily' | 'topic_idea';

export type DateFilter = 'all' | 'today' | '7days' | '30days' | 'custom';

export const TOPIC_STATUS_CONFIG: Record<
  TopicStatus,
  { label: string; shortLabel: string; badgeClass: string; dotClass: string }
> = {
  inbox: {
    label: '待拍摄',
    shortLabel: '待拍摄',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200/80',
    dotClass: 'bg-amber-500',
  },
  scripting: {
    label: '写脚本',
    shortLabel: '写脚本',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
    dotClass: 'bg-sky-500',
  },
  filmed: {
    label: '已拍摄',
    shortLabel: '已拍摄',
    badgeClass: 'bg-violet-50 text-violet-700 border-violet-200/80',
    dotClass: 'bg-violet-500',
  },
  published: {
    label: '已发布',
    shortLabel: '已发布',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    dotClass: 'bg-emerald-500',
  },
};

export const TOPIC_STATUS_ORDER: TopicStatus[] = [
  'inbox',
  'scripting',
  'filmed',
  'published',
];
