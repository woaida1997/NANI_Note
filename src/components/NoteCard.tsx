import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  Lightbulb,
  Loader2,
  MoreHorizontal,
  NotebookPen,
  Pause,
  Play,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { db } from '../db/database';
import { downloadAudioFromDrive, isDriveConfigured } from '../services/googleDriveService';
import {
  TOPIC_STATUS_CONFIG,
  TOPIC_STATUS_ORDER,
  type AiJobState,
  type AppSettings,
  type Note,
  type NoteType,
  type TopicStatus,
} from '../types/note';
import { extractTagsFromText, normalizeTags } from '../utils/noteSchema';

interface NoteCardProps {
  note: Note;
  settings: AppSettings;
  aiStatus?: { state: AiJobState; message?: string };
  semanticScore?: number;
  semanticReason?: string;
  highlightQuery?: string;
  highlighted?: boolean;
  onTagClick: (tag: string) => void;
  onUpdateNote: (updated: Note) => Promise<void>;
  onMoveNoteType: (note: Note, nextType: NoteType) => Promise<void>;
  onDeleteNote: (noteId: string) => Promise<void>;
  onReanalyzeNote: (note: Note) => Promise<void>;
}

function formatFlomoTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function formatAudioSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '00:00';
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const NoteCard: React.FC<NoteCardProps> = ({
  note,
  settings,
  aiStatus,
  semanticScore,
  semanticReason,
  highlightQuery,
  highlighted,
  onTagClick,
  onUpdateNote,
  onMoveNoteType,
  onDeleteNote,
  onReanalyzeNote,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState(note.content);
  const [editTagsText, setEditTagsText] = useState(note.tags.join(' '));
  const [editHook, setEditHook] = useState(note.topic_meta.hook_idea);
  const [editAngle, setEditAngle] = useState(note.topic_meta.video_angle);
  const [expanded, setExpanded] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusPickerOpen, setStatusPickerOpen] = useState(false);

  // 音频播放状态
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hasLocalAudio, setHasLocalAudio] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let mounted = true;
    db.audioBlobs.get(note.id).then((rec) => {
      if (!mounted) return;
      setHasLocalAudio(Boolean(rec));
      if (rec?.durationSec && duration === 0) {
        setDuration(rec.durationSec);
      }
    });
    return () => {
      mounted = false;
    };
  }, [note.id, note.updated_at]);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const hasAudioFile = Boolean(hasLocalAudio || note.audio_drive_id);
  const hasVoiceSection = Boolean(hasAudioFile || note.raw_transcript);

  const isLongContent = useMemo(() => {
    const lines = note.content.split('\n').length;
    return note.content.length > 175 || lines > 6;
  }, [note.content]);

  // 过滤掉正文里已经写出来的标签，避免卡片底部重复堆砌
  const extraTags = useMemo(() => {
    const inline = new Set(extractTagsFromText(note.content));
    return note.tags.filter((t) => !inline.has(t));
  }, [note.content, note.tags]);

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

  const startEditing = () => {
    setEditContent(note.content);
    setEditTagsText(note.tags.join(' '));
    setEditHook(note.topic_meta.hook_idea);
    setEditAngle(note.topic_meta.video_angle);
    setEditing(true);
    setMenuOpen(false);
  };

  const handleSaveEdit = async () => {
    const trimmed = editContent.trim();
    if (!trimmed) return;
    const manualTags = editTagsText.split(/[\s,，]+/).filter(Boolean);
    const inlineTags = extractTagsFromText(trimmed);
    const mergedTags = normalizeTags([...manualTags, ...inlineTags]);

    await onUpdateNote({
      ...note,
      content: trimmed,
      tags: mergedTags,
      topic_meta: {
        ...note.topic_meta,
        hook_idea: editHook.trim(),
        video_angle: editAngle.trim(),
      },
      updated_at: new Date().toISOString(),
    });
    setEditing(false);
  };

  const handleStatusChange = async (nextStatus: TopicStatus) => {
    setStatusPickerOpen(false);
    if (nextStatus === note.topic_meta.status) return;
    await onUpdateNote({
      ...note,
      topic_meta: {
        ...note.topic_meta,
        status: nextStatus,
      },
      updated_at: new Date().toISOString(),
    });
  };

  const handleToggleNoteType = async () => {
    setMenuOpen(false);
    const nextType: NoteType = note.type === 'topic_idea' ? 'daily' : 'topic_idea';
    await onMoveNoteType(note, nextType);
  };

  const handleCopy = async () => {
    setMenuOpen(false);
    try {
      await navigator.clipboard.writeText(note.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  // 正文富文本渲染：克制清晰的 #标签 与搜索关键词高亮
  const renderRichContent = (text: string) => {
    const parts = text.split(/(#[\p{L}\p{N}_\-\/]{1,24})/gu);
    return parts.map((part, idx) => {
      if (/^#[\p{L}\p{N}_\-\/]{1,24}$/u.test(part)) {
        return (
          <button
            key={idx}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTagClick(part);
            }}
            className="mx-0.5 inline text-[#4E75C9] transition hover:underline"
          >
            {part}
          </button>
        );
      }

      if (highlightQuery && highlightQuery.trim().length > 0) {
        const escaped = highlightQuery.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`(${escaped})`, 'gi');
        const subParts = part.split(regex);
        return (
          <React.Fragment key={idx}>
            {subParts.map((sp, sIdx) =>
              sp.toLowerCase() === highlightQuery.trim().toLowerCase() ? (
                <mark
                  key={sIdx}
                  className="rounded-xs bg-[#30CF79]/25 px-0.5 text-[#1D1D1F]"
                >
                  {sp}
                </mark>
              ) : (
                <React.Fragment key={sIdx}>{sp}</React.Fragment>
              )
            )}
          </React.Fragment>
        );
      }

      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  const statusCfg = TOPIC_STATUS_CONFIG[note.topic_meta.status];
  const isAiWorking = aiStatus?.state === 'transcribing' || aiStatus?.state === 'analyzing';
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <article
      id={`card-${note.id}`}
      className={`group relative rounded-[18px] bg-white px-5 py-4 transition-all duration-200 ${
        highlighted
          ? 'ring-2 ring-[#30CF79]/40 shadow-[0_4px_18px_rgba(48,207,121,0.12)]'
          : 'shadow-[0_1px_4px_rgba(0,0,0,0.03)]'
      }`}
    >
      {/* 卡片顶栏：左侧极简时间（对齐 flomo），右侧 ··· */}
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12.5px] text-[#9A9A9A]">
          <time dateTime={note.created_at} className="tabular-nums">
            {formatFlomoTime(note.created_at)}
          </time>

          {note.type === 'topic_idea' && (
            <span className="inline-flex items-center gap-1 text-[11.5px] text-[#8C8C8C]">
              <span className={`h-1.5 w-1.5 rounded-full ${statusCfg.dotClass}`} />
              <span>选题 · {statusCfg.label}</span>
            </span>
          )}

          {typeof semanticScore === 'number' && (
            <span
              title={semanticReason || '语义匹配度'}
              className="rounded-full bg-[#30CF79]/12 px-2 py-0.5 text-[11px] font-medium text-[#1F8A50]"
            >
              相关 {Math.round(semanticScore * 100)}%
            </span>
          )}

          {isAiWorking && (
            <span className="inline-flex items-center gap-1 text-[11.5px] text-[#30CF79] animate-pulse-soft">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{aiStatus?.state === 'transcribing' ? '语音转写中…' : 'AI 整理中…'}</span>
            </span>
          )}

          {aiStatus?.state === 'error' && (
            <span
              title={aiStatus.message}
              className="text-[11.5px] text-rose-500 truncate max-w-[160px]"
            >
              AI 失败
            </span>
          )}
        </div>

        {/* 右侧极简操作按钮 */}
        <div className="relative flex items-center gap-1">
          {copied && (
            <span className="flex items-center gap-0.5 text-[11.5px] text-[#30CF79]">
              <Check className="h-3 w-3" /> 已复制
            </span>
          )}
          {note.type === 'daily' && !editing && (
            <button
              type="button"
              onClick={() => void onMoveNoteType(note, 'topic_idea')}
              title="移至选题灵感库"
              aria-label="移至选题灵感库"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[#C0C0C0] transition hover:bg-amber-50 hover:text-amber-500 active:scale-90"
            >
              <Lightbulb className="h-[15px] w-[15px]" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#B0B0B0] transition hover:bg-black/[0.04] hover:text-[#666666]"
            aria-label="更多操作"
          >
            <MoreHorizontal className="h-[18px] w-[18px]" />
          </button>

          {menuOpen && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 top-8 z-30 w-44 rounded-2xl border border-black/[0.06] bg-white p-1 shadow-[0_8px_28px_rgba(0,0,0,0.1)] text-[13.5px] text-[#333333]">
                <button
                  type="button"
                  onClick={handleToggleNoteType}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 font-medium hover:bg-[#F5F5F5]"
                >
                  {note.type === 'topic_idea' ? (
                    <>
                      <NotebookPen className="h-3.5 w-3.5 text-[#4E75C9]" />
                      <span>移回日常随记</span>
                    </>
                  ) : (
                    <>
                      <Lightbulb className="h-3.5 w-3.5 text-amber-500" />
                      <span>移至选题灵感库</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={startEditing}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 hover:bg-[#F5F5F5]"
                >
                  <Edit3 className="h-3.5 w-3.5 text-[#8C8C8C]" />
                  编辑内容
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onReanalyzeNote(note);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 hover:bg-[#F5F5F5]"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#30CF79]" />
                  AI 重新分析
                </button>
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
                  onClick={() => {
                    setMenuOpen(false);
                    onDeleteNote(note.id);
                  }}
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

      {/* 正文区 或 内联编辑区 */}
      {editing ? (
        <div className="space-y-2.5 pt-0.5">
          <textarea
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            rows={4}
            className="w-full rounded-xl border border-black/10 bg-[#FAFAFA] p-3 text-[15px] leading-relaxed text-[#262626] focus:border-[#30CF79] focus:bg-white focus:outline-none"
          />
          <input
            type="text"
            value={editTagsText}
            onChange={(e) => setEditTagsText(e.target.value)}
            placeholder="标签，空格分隔，例如：#剪辑效率 #生活随想"
            className="w-full rounded-xl border border-black/[0.08] bg-[#FAFAFA] px-3 py-2 text-xs text-[#444] focus:border-[#30CF79] focus:bg-white focus:outline-none"
          />
          {note.type === 'topic_idea' && (
            <div className="space-y-2 rounded-xl bg-[#F7F7F7] p-3">
              <input
                type="text"
                value={editHook}
                onChange={(e) => setEditHook(e.target.value)}
                placeholder="3 秒开头钩子 / 标题建议"
                className="w-full rounded-lg border border-black/[0.06] bg-white px-3 py-1.5 text-xs text-[#262626] focus:border-[#30CF79] focus:outline-none"
              />
              <textarea
                value={editAngle}
                onChange={(e) => setEditAngle(e.target.value)}
                rows={2}
                placeholder="核心切入点或痛点拆解"
                className="w-full rounded-lg border border-black/[0.06] bg-white px-3 py-1.5 text-xs text-[#262626] focus:border-[#30CF79] focus:outline-none"
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-medium text-[#666] hover:bg-black/[0.04]"
            >
              <X className="h-3.5 w-3.5" /> 取消
            </button>
            <button
              type="button"
              onClick={handleSaveEdit}
              className="flex items-center gap-1 rounded-full bg-[#30CF79] px-4 py-1.5 text-xs font-medium text-white shadow-2xs hover:bg-[#28BC6C]"
            >
              <Check className="h-3.5 w-3.5" /> 保存
            </button>
          </div>
        </div>
      ) : (
        <div>
          <div
            onDoubleClick={startEditing}
            className={`whitespace-pre-wrap break-words text-[15px] leading-[1.78] text-[#262626] ${
              isLongContent && !expanded ? 'line-clamp-5' : ''
            }`}
          >
            {renderRichContent(note.content)}
          </div>
          {isLongContent && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1.5 text-[14px] text-[#4E75C9] transition hover:opacity-80"
            >
              {expanded ? '收起' : '展开'}
            </button>
          )}
        </div>
      )}

      {/* 极简灰底音频播放条（对齐 flomo 卡片内语音条 + 原文折叠） */}
      {!editing && hasVoiceSection && (
        <div className="mt-3.5">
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

          <div className="flex items-center gap-3 rounded-xl bg-[#F5F5F5] px-3.5 py-2.5">
            <button
              type="button"
              onClick={handleTogglePlay}
              disabled={audioLoading}
              aria-label={isPlaying ? '暂停播放' : '播放原声'}
              className="flex h-6 w-6 shrink-0 items-center justify-center text-[#262626] transition active:scale-90 disabled:opacity-50"
            >
              {audioLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#30CF79]" />
              ) : isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 fill-current ml-0.5" />
              )}
            </button>

            {/* 进度条 + flomo 标志绿圆点 */}
            <div
              onClick={handleSeek}
              className="relative flex h-5 flex-1 cursor-pointer items-center"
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

            <span className="shrink-0 text-[12.5px] tabular-nums text-[#8C8C8C]">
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
                className="inline-flex shrink-0 items-center gap-0.5 text-[12.5px] text-[#8C8C8C] transition hover:text-[#333333]"
              >
                <span>原文</span>
                {transcriptOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>

          {audioError && <p className="mt-1.5 text-xs text-rose-500">{audioError}</p>}

          {transcriptOpen && note.raw_transcript && (
            <div className="mt-2 rounded-xl bg-[#FAFAFA] px-3.5 py-2.5 text-[13px] leading-relaxed text-[#737373]">
              {note.raw_transcript}
            </div>
          )}
        </div>
      )}

      {/* 选题结构化信息（克制灰底卡片，供 NANI_flow 互通，不破坏极简观感） */}
      {!editing && note.type === 'topic_idea' && (
        <div className="mt-3.5 rounded-xl bg-[#F7F7F7] px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[#8C8C8C]">选题结构</span>
            <div className="relative">
              <button
                type="button"
                onClick={() => setStatusPickerOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-0.5 text-[11.5px] font-medium text-[#444444] shadow-2xs transition active:scale-95"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${statusCfg.dotClass}`} />
                <span>{statusCfg.label}</span>
                <ChevronDown className="h-3 w-3 text-[#9A9A9A]" />
              </button>

              {statusPickerOpen && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setStatusPickerOpen(false)}
                  />
                  <div className="absolute right-0 top-7 z-30 w-32 rounded-xl border border-black/[0.06] bg-white p-1 shadow-[0_8px_24px_rgba(0,0,0,0.1)]">
                    {TOPIC_STATUS_ORDER.map((st) => {
                      const c = TOPIC_STATUS_CONFIG[st];
                      const active = st === note.topic_meta.status;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => handleStatusChange(st)}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs hover:bg-[#F5F5F5] ${
                            active ? 'font-semibold text-[#1D1D1F]' : 'text-[#555555]'
                          }`}
                        >
                          <span className="flex items-center gap-1.5">
                            <span className={`h-1.5 w-1.5 rounded-full ${c.dotClass}`} />
                            {c.label}
                          </span>
                          {active && <Check className="h-3 w-3 text-[#30CF79]" />}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>

          {(note.topic_meta.hook_idea || note.topic_meta.video_angle) ? (
            <div className="mt-2 space-y-1 text-[13px] leading-relaxed">
              {note.topic_meta.hook_idea && (
                <p className="text-[#262626] font-medium">
                  <span className="text-[#8C8C8C] font-normal mr-1">钩子</span>
                  {note.topic_meta.hook_idea}
                </p>
              )}
              {note.topic_meta.video_angle && (
                <p className="text-[#666666]">
                  <span className="text-[#8C8C8C] mr-1">切入</span>
                  {note.topic_meta.video_angle}
                </p>
              )}
            </div>
          ) : (
            <div className="mt-1.5 flex items-center justify-between text-[12px] text-[#9A9A9A]">
              <span>尚未提炼开头钩子</span>
              <button
                type="button"
                onClick={() => onReanalyzeNote(note)}
                className="text-[#30CF79] font-medium hover:underline"
              >
                AI 提炼
              </button>
            </div>
          )}
        </div>
      )}

      {/* 仅展示正文中未出现的 AI 自动标签，保持卡片留白 */}
      {!editing && extraTags.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {extraTags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => onTagClick(tag)}
              className="rounded-md bg-[#F5F5F5] px-2 py-0.5 text-[12px] text-[#8C8C8C] transition hover:bg-[#30CF79]/12 hover:text-[#1F8A50]"
            >
              {tag}
            </button>
          ))}
        </div>
      )}
    </article>
  );
};
