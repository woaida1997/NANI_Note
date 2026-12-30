import type { Note, NoteType, TopicMeta, TopicStatus } from '../types/note';

let lastGeneratedEpoch = 0;

/**
 * 生成标准格式 ID：note_YYYYMMDD_<unixTimestampSeconds>
 */
export function generateNoteId(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  let epochSec = Math.floor(date.getTime() / 1000);
  if (epochSec <= lastGeneratedEpoch) {
    epochSec = lastGeneratedEpoch + 1;
  }
  lastGeneratedEpoch = epochSec;
  return `note_${y}${m}${d}_${epochSec}`;
}

export function createEmptyTopicMeta(partial?: Partial<TopicMeta>): TopicMeta {
  const validStatuses: TopicStatus[] = ['inbox', 'scripting', 'filmed', 'published'];
  const status =
    partial?.status && validStatuses.includes(partial.status) ? partial.status : 'inbox';
  return {
    status,
    hook_idea: typeof partial?.hook_idea === 'string' ? partial.hook_idea : '',
    video_angle: typeof partial?.video_angle === 'string' ? partial.video_angle : '',
    content_id: typeof partial?.content_id === 'string' ? partial.content_id : '',
  };
}

/**
 * 从正文中提取 #标签
 */
export function extractTagsFromText(text: string): string[] {
  const matches = text.match(/#[\p{L}\p{N}_\-\/]{1,24}/gu);
  if (!matches) return [];
  return normalizeTags(matches);
}

/**
 * 规范化标签数组（确保 # 前缀、去重）
 */
export function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const cleaned = raw.trim().replace(/^#+/, '').replace(/\s+/g, '');
    if (!cleaned) continue;
    const formatted = `#${cleaned}`;
    if (!seen.has(formatted)) {
      seen.add(formatted);
      result.push(formatted);
    }
  }
  return result;
}

/**
 * 创建一条完全符合 NANI_flow 标准的笔记对象
 */
export function createNoteObject(params: {
  id?: string;
  type: NoteType;
  content: string;
  raw_transcript?: string;
  audio_drive_id?: string;
  tags?: string[];
  topic_meta?: Partial<TopicMeta>;
  embedding?: number[];
  created_at?: string;
  updated_at?: string;
}): Note {
  const now = new Date();
  const iso = params.created_at || now.toISOString();
  const extracted = extractTagsFromText(params.content);
  const mergedTags = normalizeTags([...(params.tags || []), ...extracted]);

  return {
    id: params.id || generateNoteId(now),
    type: params.type === 'topic_idea' ? 'topic_idea' : 'daily',
    content: params.content,
    raw_transcript: params.raw_transcript ?? '',
    audio_drive_id: params.audio_drive_id ?? '',
    tags: mergedTags,
    topic_meta: createEmptyTopicMeta(params.topic_meta),
    embedding: Array.isArray(params.embedding) ? params.embedding : [],
    created_at: iso,
    updated_at: params.updated_at || iso,
  };
}

/**
 * 严格清洗对象，确保写入 notes_index.json 时仅包含标准字段
 */
export function sanitizeNoteForExport(raw: Partial<Note>): Note | null {
  if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) return null;
  const nowIso = new Date().toISOString();
  const type: NoteType = raw.type === 'topic_idea' ? 'topic_idea' : 'daily';
  return {
    id: raw.id.trim(),
    type,
    content: typeof raw.content === 'string' ? raw.content : '',
    raw_transcript: typeof raw.raw_transcript === 'string' ? raw.raw_transcript : '',
    audio_drive_id: typeof raw.audio_drive_id === 'string' ? raw.audio_drive_id : '',
    tags: Array.isArray(raw.tags)
      ? normalizeTags(raw.tags.filter((t): t is string => typeof t === 'string'))
      : [],
    topic_meta: createEmptyTopicMeta(raw.topic_meta),
    embedding: Array.isArray(raw.embedding)
      ? raw.embedding.filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
      : [],
    created_at: typeof raw.created_at === 'string' && raw.created_at ? raw.created_at : nowIso,
    updated_at: typeof raw.updated_at === 'string' && raw.updated_at ? raw.updated_at : nowIso,
  };
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function getYearMonthFolder(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function getAudioExtension(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) return 'm4a';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  return 'webm';
}

export function formatCardTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);

  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');

  if (diffMin < 1 && diffMs >= -60000) return '刚刚';
  if (diffMin < 60 && diffMin >= 1) return `${diffMin} 分钟前`;

  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isSameDay) return `今天 ${hh}:${mm}`;

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isYesterday) return `昨天 ${hh}:${mm}`;

  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');

  if (date.getFullYear() === now.getFullYear()) {
    return `${m}-${d} ${hh}:${mm}`;
  }
  return `${date.getFullYear()}-${m}-${d} ${hh}:${mm}`;
}

export function formatLocalDateKey(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}
