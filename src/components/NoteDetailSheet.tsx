import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Hash,
  Lightbulb,
  List,
  Loader2,
  MoreHorizontal,
  NotebookPen,
  Pause,
  Play,
  Share2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { db } from '../db/database';
import { downloadAudioFromDrive, isDriveConfigured } from '../services/googleDriveService';
import {
  TOPIC_STATUS_CONFIG,
  TOPIC_STATUS_ORDER,
  type AppSettings,
  type Note,
  type NoteType,
  type TopicStatus,
} from '../types/note';
import { extractTagsFromText, normalizeTags } from '../utils/noteSchema';

interface NoteDetailSheetProps {
  note: Note | null;
  settings: AppSettings;
  existingTags: string[];
  onClose: () => void;
  onSaveNote: (updated: Note, typeChangedToTopic?: boolean) => Promise<void>;
  onShareNote: (note: Note) => void;
  onDeleteNote: (noteId: string) => Promise<void>;
  onReanalyzeNote: (note: Note) => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

function formatDetailTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatAudioSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '00:00';
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const NoteDetailSheet: React.FC<NoteDetailSheetProps> = ({
  note,
  settings,
  existingTags,
  onClose,
  onSaveNote,
  onShareNote,
  onDeleteNote,
  onReanalyzeNote,
  onNotify,
}) => {
  const [content, setContent] = useState('');
  const [noteType, setNoteType] = useState<NoteType>('daily');
  const [tags, setTags] = useState<string[]>([]);
  const [status, setStatus] = useState<TopicStatus>('inbox');
  const [hookIdea, setHookIdea] = useState('');
  const [videoAngle, setVideoAngle] = useState('');
  const [cursorPos, setCursorPos] = useState(0);
  const [saving, setSaving] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);

  // 音频播放状态
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hasLocalAudio, setHasLocalAudio] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // 打开某条笔记时初始化编辑态
  useEffect(() => {
    if (!note) return;
    setContent(note.content);
    setNoteType(note.type);
    setTags(note.tags);
    setStatus(note.topic_meta.status || 'inbox');
    setHookIdea(note.topic_meta.hook_idea || '');
    setVideoAngle(note.topic_meta.video_angle || '');
    setCursorPos(note.content.length);
    setMoreOpen(false);
    setTranscriptOpen(false);
    setAudioError('');
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });

    let active = true;
    db.audioBlobs.get(note.id).then((rec) => {
      if (!active) return;
      setHasLocalAudio(Boolean(rec));
      if (rec?.durationSec) setDuration(rec.durationSec);
    });
    return () => {
      active = false;
    };
  }, [note?.id]);

  // 清理音频 ObjectURL
  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  // 文本域自动撑高，保持极简无滚动嵌套阅读感
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(220, el.scrollHeight)}px`;
  }, [content, note?.id]);

  // ESC 关闭，⌘+Enter / ⌘+S 保存
  useEffect(() => {
    if (!note) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if ((e.metaKey || e.ctrlKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const activeTagMatch = useMemo(() => {
    const beforeCursor = content.slice(0, cursorPos);
    const match = beforeCursor.match(/(?:^|\s)(#[\p{L}\p{N}_\-\/]*)$/u);
    if (!match) return null;
    const rawFragment = match[1];
    return {
      query: rawFragment.slice(1).toLowerCase(),
      startIndex: beforeCursor.length - rawFragment.length,
      endIndex: cursorPos,
    };
  }, [content, cursorPos]);

  const tagSuggestions = useMemo(() => {
    if (!activeTagMatch) return [];
    const q = activeTagMatch.query;
    return existingTags
      .filter((t) => (q ? t.slice(1).toLowerCase().includes(q) : true))
      .slice(0, 6);
  }, [activeTagMatch, existingTags]);

  // 合并展示当前正文中的标签 + 原有 AI 标签
  const displayExtraTags = useMemo(() => {
    const inlineSet = new Set(extractTagsFromText(content));
    return tags.filter((t) => !inlineSet.has(t));
  }, [content, tags]);

  if (!note) return null;

  const hasAudioFile = Boolean(hasLocalAudio || note.audio_drive_id);
  const hasVoiceSection = Boolean(hasAudioFile || note.raw_transcript);
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  const insertAtCursor = (insertion: string) => {
    const el = textareaRef.current;
    const pos = el ? el.selectionStart : content.length;
    const nextText = `${content.slice(0, pos)}${insertion}${content.slice(pos)}`;
    const nextPos = pos + insertion.length;
    setContent(nextText);
    setCursorPos(nextPos);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const insertHashTag = () => {
    const el = textareaRef.current;
    const pos = el ? el.selectionStart : content.length;
    const needsSpace = pos > 0 && !/\s/.test(content[pos - 1]);
    insertAtCursor(needsSpace ? ' #' : '#');
  };

  const insertBulletLine = () => {
    const el = textareaRef.current;
    const pos = el ? el.selectionStart : content.length;
    const needsNewline = pos > 0 && content[pos - 1] !== '\n';
    insertAtCursor(needsNewline ? '\n• ' : '• ');
  };

  const insertTagSuggestion = (tag: string) => {
    if (!activeTagMatch) return;
    const before = content.slice(0, activeTagMatch.startIndex);
    const after = content.slice(activeTagMatch.endIndex);
    const nextText = `${before}${tag} ${after}`;
    const nextPos = before.length + tag.length + 1;
    setContent(nextText);
    setCursorPos(nextPos);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const handleTogglePlay = async () => {
    if (!hasAudioFile) {
      setTranscriptOpen((v) => !v);
      return;
    }

    if (audioUrl && audioRef.current) {
      if (isPlaying) {
        audioRef.current.pause();
        setIsPlaying(false);
      } else {
        await audioRef.current.play();
        setIsPlaying(true);
      }
      return;
    }

    setAudioError('');
    setAudioLoading(true);
    try {
      const localRec = await db.audioBlobs.get(note.id);
      let blob: Blob | null = localRec?.blob || null;
      if (!blob && note.audio_drive_id) {
        if (!isDriveConfigured(settings)) {
          throw new Error('请先在设置中授权 Google Drive 以加载云端录音');
        }
        blob = await downloadAudioFromDrive(note.id, note.audio_drive_id, settings);
        setHasLocalAudio(true);
      }
      if (!blob) throw new Error('未找到录音文件');

      const url = URL.createObjectURL(blob);
      setAudioUrl(url);
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current
            .play()
            .then(() => setIsPlaying(true))
            .catch(() => undefined);
        }
      }, 60);
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : '录音加载失败');
    } finally {
      setAudioLoading(false);
    }
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!audioRef.current || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    audioRef.current.currentTime = ratio * duration;
    setCurrentTime(ratio * duration);
  };

  const buildUpdatedNote = (): Note | null => {
    const trimmed = content.trim();
    if (!trimmed) return null;
    const inlineTags = extractTagsFromText(trimmed);
    const mergedTags = normalizeTags([...tags, ...inlineTags]);

    return {
      ...note,
      type: noteType,
      content: trimmed,
      tags: mergedTags,
      topic_meta: {
        ...note.topic_meta,
        status,
        hook_idea: hookIdea.trim(),
        video_angle: videoAngle.trim(),
      },
      updated_at: new Date().toISOString(),
    };
  };

  const handleSave = async () => {
    if (saving) return;
    const updated = buildUpdatedNote();
    if (!updated) {
      onNotify('笔记正文不能为空', 'error');
      return;
    }
    setSaving(true);
    try {
      const movedToTopic = note.type === 'daily' && noteType === 'topic_idea';
      await onSaveNote(updated, movedToTopic);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    setMoreOpen(false);
    try {
      await navigator.clipboard.writeText(content);
      onNotify('已复制正文');
    } catch {
      // ignore
    }
  };

  const handleDelete = async () => {
    setMoreOpen(false);
    if (!window.confirm('确定删除这条笔记吗？')) return;
    await onDeleteNote(note.id);
    onClose();
  };

  const handleAiRefresh = async () => {
    const updated = buildUpdatedNote();
    if (!updated) return;
    await onSaveNote(updated, false);
    onClose();
    await onReanalyzeNote(updated);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      {/* 柔和蒙层 */}
      <div
        className="fixed inset-0 bg-black/28 backdrop-blur-[2px]"
        onClick={onClose}
      />

      {/* 二级全屏详情与编辑页（对齐 flomo 沉浸阅读/修改体验） */}
      <div className="relative z-10 flex h-[93dvh] w-full flex-col rounded-t-[28px] bg-white shadow-2xl sm:h-[86vh] sm:max-w-[660px] sm:rounded-[28px]">
        {/* 顶部栏：左上角悬浮圆形收起按钮 + 右上角极简类型切换 */}
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="返回"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-black/[0.05] bg-white text-[#666666] shadow-[0_2px_10px_rgba(0,0,0,0.06)] transition hover:bg-[#FAFAFA] active:scale-95"
          >
            <ChevronDown className="h-5 w-5" />
          </button>

          <div className="inline-flex items-center rounded-full bg-[#F5F5F5] p-0.5">
            <button
              type="button"
              onClick={() => setNoteType('daily')}
              className={`flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium transition ${
                noteType === 'daily'
                  ? 'bg-white text-[#262626] shadow-2xs'
                  : 'text-[#8C8C8C] hover:text-[#444]'
              }`}
            >
              <NotebookPen className="h-3 w-3 text-[#4E75C9]" />
              <span>日常随记</span>
            </button>
            <button
              type="button"
              onClick={() => setNoteType('topic_idea')}
              className={`flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium transition ${
                noteType === 'topic_idea'
                  ? 'bg-white text-[#262626] shadow-2xs'
                  : 'text-[#8C8C8C] hover:text-[#444]'
              }`}
            >
              <Lightbulb className="h-3 w-3 text-amber-500" />
              <span>选题灵感</span>
            </button>
          </div>
        </div>

        {/* 主体沉浸阅读/编辑滚动区 */}
        <div className="flex-1 overflow-y-auto px-6 pt-2 pb-10">
          {/* 精确时间戳 */}
          <div className="mb-4 text-[13px] tabular-nums text-[#A0A0A0]">
            {formatDetailTime(note.created_at)}
          </div>

          {/* 宽敞无边框正文编辑器 */}
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              setCursorPos(e.target.selectionStart);
            }}
            onClick={(e) => setCursorPos(e.currentTarget.selectionStart)}
            onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart)}
            onKeyDown={(e) => {
              if (e.key === 'Tab' && tagSuggestions.length > 0) {
                e.preventDefault();
                insertTagSuggestion(tagSuggestions[0]);
              }
            }}
            placeholder="写下你的想法…"
            className="w-full resize-none bg-transparent text-[16px] leading-[1.85] text-[#262626] placeholder:text-[#C0C0C0] focus:outline-none"
          />

          {/* 音频播放器（对齐 flomo 灰底绿点条） */}
          {hasVoiceSection && (
            <div className="mt-5">
              {audioUrl && (
                <audio
                  ref={audioRef}
                  src={audioUrl}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => {
                    if (Number.isFinite(e.currentTarget.duration)) {
                      setDuration(e.currentTarget.duration);
                    }
                  }}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => {
                    setIsPlaying(false);
                    setCurrentTime(0);
                  }}
                  className="hidden"
                />
              )}

              <div className="flex items-center gap-3 rounded-2xl bg-[#F5F5F5] px-4 py-3">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  disabled={audioLoading}
                  aria-label={isPlaying ? '暂停' : '播放'}
                  className="flex h-7 w-7 shrink-0 items-center justify-center text-[#262626] transition active:scale-90 disabled:opacity-50"
                >
                  {audioLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[#30CF79]" />
                  ) : isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="h-4 w-4 fill-current ml-0.5" />
                  )}
                </button>

                <div
                  onClick={handleSeek}
                  className="relative flex h-6 flex-1 cursor-pointer items-center"
                >
                  <div className="h-[3px] w-full rounded-full bg-[#E3E3E3]">
                    <div
                      style={{ width: `${progressPct}%` }}
                      className="h-full rounded-full bg-[#30CF79] transition-all duration-100"
                    />
                  </div>
                  <span
                    style={{ left: `calc(${progressPct}% - 5px)` }}
                    className="absolute h-2.5 w-2.5 rounded-full bg-[#30CF79] shadow-2xs"
                  />
                </div>

                <span className="shrink-0 text-[13px] tabular-nums text-[#8C8C8C]">
                  {duration > 0
                    ? formatAudioSeconds(isPlaying ? currentTime : duration)
                    : hasAudioFile
                    ? '原声'
                    : '转写'}
                </span>

                {note.raw_transcript && (
                  <button
                    type="button"
                    onClick={() => setTranscriptOpen((v) => !v)}
                    className="inline-flex shrink-0 items-center gap-0.5 text-[13px] text-[#8C8C8C] hover:text-[#333]"
                  >
                    <span>更多</span>
                    {transcriptOpen ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>

              {audioError && <p className="mt-2 text-xs text-rose-500">{audioError}</p>}

              {transcriptOpen && note.raw_transcript && (
                <div className="mt-2.5 rounded-2xl bg-[#FAFAFA] px-4 py-3 text-[13.5px] leading-relaxed text-[#737373]">
                  <div className="mb-1 text-[11.5px] text-[#A0A0A0]">语音原始转写</div>
                  {note.raw_transcript}
                </div>
              )}
            </div>
          )}

          {/* 选题结构化编辑区（仅在「选题灵感」类型下显示，宽敞清爽） */}
          {noteType === 'topic_idea' && (
            <div className="mt-6 space-y-3 rounded-2xl bg-[#F7F7F7] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-[#8C8C8C]">选题结构</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {TOPIC_STATUS_ORDER.map((st) => {
                    const cfg = TOPIC_STATUS_CONFIG[st];
                    const active = status === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setStatus(st)}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition ${
                          active
                            ? 'bg-[#262626] text-white'
                            : 'bg-white text-[#666666] hover:bg-black/[0.04]'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            active ? 'bg-[#30CF79]' : cfg.dotClass
                          }`}
                        />
                        {cfg.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <input
                  type="text"
                  value={hookIdea}
                  onChange={(e) => setHookIdea(e.target.value)}
                  placeholder="3 秒开头钩子 / 标题建议"
                  className="w-full rounded-xl bg-white px-3.5 py-2.5 text-[14px] text-[#262626] placeholder:text-[#B5B5B5] focus:outline-none focus:ring-1 focus:ring-[#30CF79]/50"
                />
                <textarea
                  value={videoAngle}
                  onChange={(e) => setVideoAngle(e.target.value)}
                  rows={2}
                  placeholder="核心切入点或痛点拆解"
                  className="w-full resize-none rounded-xl bg-white px-3.5 py-2.5 text-[14px] leading-relaxed text-[#444444] placeholder:text-[#B5B5B5] focus:outline-none focus:ring-1 focus:ring-[#30CF79]/50"
                />
              </div>
            </div>
          )}

          {/* 额外标签管理（可轻点删除） */}
          {displayExtraTags.length > 0 && (
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {displayExtraTags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-full bg-[#F5F5F5] px-2.5 py-1 text-[12.5px] text-[#737373]"
                >
                  <span>{tag}</span>
                  <button
                    type="button"
                    onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                    className="text-[#A3A3A3] hover:text-[#444]"
                    aria-label={`移除标签 ${tag}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* #标签 联想条（紧贴底部工具栏上方） */}
        {tagSuggestions.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-t border-black/[0.04] bg-[#FAFAFA] px-5 py-2 no-scrollbar">
            {tagSuggestions.map((tag) => (
              <button
                key={tag}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertTagSuggestion(tag)}
                className="shrink-0 rounded-full bg-[#30CF79]/12 px-3 py-1 text-[12.5px] font-medium text-[#1F8A50]"
              >
                {tag}
              </button>
            ))}
          </div>
        )}

        {/* 底部极简工具栏（对齐 flomo 图二：左侧快捷工具，右侧标志绿勾保存胶囊） */}
        <div className="relative flex items-center justify-between border-t border-black/[0.05] bg-white px-5 py-3 pb-safe">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={insertHashTag}
              title="插入 #标签"
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#444444] transition hover:bg-[#F5F5F5] active:scale-95"
            >
              <Hash className="h-[19px] w-[19px]" />
            </button>

            <button
              type="button"
              onClick={insertBulletLine}
              title="插入列表项"
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#444444] transition hover:bg-[#F5F5F5] active:scale-95"
            >
              <List className="h-[19px] w-[19px]" />
            </button>

            <button
              type="button"
              onClick={() => void handleAiRefresh()}
              title="保存并用 AI 重新分析打标 / 提炼钩子"
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#444444] transition hover:bg-[#F5F5F5] active:scale-95"
            >
              <Sparkles className="h-[18px] w-[18px]" />
            </button>

            <button
              type="button"
              onClick={() => {
                const draft = buildUpdatedNote() || note;
                onShareNote(draft);
              }}
              title="分享笔记卡片到微信"
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#444444] transition hover:bg-[#F5F5F5] active:scale-95"
            >
              <Share2 className="h-[18px] w-[18px]" />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                title="更多"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#444444] transition hover:bg-[#F5F5F5] active:scale-95"
              >
                <MoreHorizontal className="h-[19px] w-[19px]" />
              </button>

              {moreOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setMoreOpen(false)} />
                  <div className="absolute bottom-12 left-0 z-30 w-44 rounded-2xl border border-black/[0.06] bg-white p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.12)] text-[13.5px] text-[#333]">
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 hover:bg-[#F5F5F5]"
                    >
                      <Copy className="h-3.5 w-3.5 text-[#8C8C8C]" />
                      复制正文
                    </button>
                    <div className="my-1 border-t border-black/[0.05]" />
                    <button
                      type="button"
                      onClick={handleDelete}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-rose-500 hover:bg-rose-50/70"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除笔记
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={saving || !content.trim()}
            onClick={() => void handleSave()}
            aria-label="保存修改"
            className="flex h-10 w-16 items-center justify-center rounded-full bg-[#30CF79] text-white shadow-[0_4px_14px_rgba(48,207,121,0.3)] transition hover:bg-[#28BC6C] active:scale-95 disabled:opacity-40"
          >
            {saving ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Check className="h-5 w-5 stroke-[2.6]" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
