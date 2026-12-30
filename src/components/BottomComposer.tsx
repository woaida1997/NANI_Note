import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  Hash,
  Lightbulb,
  Mic,
  NotebookPen,
  Plus,
  X,
} from 'lucide-react';
import { VoiceRecorderController, type RecordedAudio } from '../services/audioRecorder';
import type { NoteType } from '../types/note';

interface BottomComposerProps {
  mode: NoteType;
  onModeChange: (mode: NoteType) => void;
  existingTags: string[];
  onSubmitText: (content: string, mode: NoteType) => Promise<void>;
  onSubmitAudio: (audio: RecordedAudio, mode: NoteType) => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export const BottomComposer: React.FC<BottomComposerProps> = ({
  mode,
  onModeChange,
  existingTags,
  onSubmitText,
  onSubmitAudio,
  onNotify,
}) => {
  const [composerOpen, setComposerOpen] = useState(false);
  const [text, setText] = useState('');
  const [cursorPos, setCursorPos] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // 录音状态
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0.15);
  const [holdMode, setHoldMode] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recorderRef = useRef<VoiceRecorderController | null>(null);
  const timerRef = useRef<number | null>(null);
  const pressStartRef = useRef<number>(0);
  const pointerActiveRef = useRef<boolean>(false);

  useEffect(() => {
    if (composerOpen) {
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }, [composerOpen]);

  // 检测光标处 #标签 联想
  const activeTagMatch = useMemo(() => {
    const beforeCursor = text.slice(0, cursorPos);
    const match = beforeCursor.match(/(?:^|\s)(#[\p{L}\p{N}_\-\/]*)$/u);
    if (!match) return null;
    const rawFragment = match[1];
    const startIndex = beforeCursor.length - rawFragment.length;
    return {
      query: rawFragment.slice(1).toLowerCase(),
      startIndex,
      endIndex: cursorPos,
    };
  }, [text, cursorPos]);

  const tagSuggestions = useMemo(() => {
    if (!activeTagMatch) return [];
    const q = activeTagMatch.query;
    return existingTags
      .filter((tag) => (q ? tag.slice(1).toLowerCase().includes(q) : true))
      .slice(0, 6);
  }, [activeTagMatch, existingTags]);

  const insertTagSuggestion = (tag: string) => {
    if (!activeTagMatch) return;
    const before = text.slice(0, activeTagMatch.startIndex);
    const after = text.slice(activeTagMatch.endIndex);
    const nextText = `${before}${tag} ${after}`;
    const nextPos = before.length + tag.length + 1;
    setText(nextText);
    setCursorPos(nextPos);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const insertHashPrefix = () => {
    const el = textareaRef.current;
    const pos = el ? el.selectionStart : text.length;
    const needsSpace = pos > 0 && !/\s/.test(text[pos - 1]);
    const insertion = needsSpace ? ' #' : '#';
    const nextText = `${text.slice(0, pos)}${insertion}${text.slice(pos)}`;
    const nextPos = pos + insertion.length;
    setText(nextText);
    setCursorPos(nextPos);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const handleSendText = async () => {
    const trimmed = text.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setText('');
    setCursorPos(0);
    setComposerOpen(false);
    try {
      await onSubmitText(trimmed, mode);
    } finally {
      setSubmitting(false);
    }
  };

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const startRecording = async () => {
    if (isRecording) return;
    try {
      const controller = new VoiceRecorderController();
      recorderRef.current = controller;
      await controller.start((lvl) => setAudioLevel(lvl));
      setComposerOpen(false);
      setIsRecording(true);
      setRecordSeconds(0);
      clearTimer();
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      recorderRef.current = null;
      pointerActiveRef.current = false;
      setHoldMode(false);
      onNotify(
        err instanceof Error ? err.message : '无法开启麦克风，请检查浏览器权限',
        'error'
      );
    }
  };

  const stopAndSubmitRecording = async () => {
    const controller = recorderRef.current;
    clearTimer();
    setIsRecording(false);
    setHoldMode(false);
    setAudioLevel(0.15);
    if (!controller) return;
    recorderRef.current = null;

    try {
      const audio = await controller.stop();
      await onSubmitAudio(audio, mode);
    } catch (err) {
      if (err instanceof Error && err.message === 'RECORDING_CANCELLED') return;
      onNotify(err instanceof Error ? err.message : '录音保存失败', 'error');
    }
  };

  const cancelRecording = () => {
    clearTimer();
    setIsRecording(false);
    setHoldMode(false);
    setAudioLevel(0.15);
    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearTimer();
      recorderRef.current?.cancel();
    };
  }, []);

  const handleMicPointerDown = () => {
    if (isRecording) return;
    pressStartRef.current = Date.now();
    pointerActiveRef.current = true;
    setHoldMode(true);
    void startRecording();
  };

  // 全局监听松手：长按 > 450ms 松手即发送，短按则进入自由录音态点击右侧完成
  useEffect(() => {
    const handleGlobalPointerUp = () => {
      if (!pointerActiveRef.current) return;
      pointerActiveRef.current = false;
      const heldMs = Date.now() - pressStartRef.current;
      if (isRecording && heldMs >= 450) {
        void stopAndSubmitRecording();
      } else {
        setHoldMode(false);
      }
    };
    window.addEventListener('pointerup', handleGlobalPointerUp);
    window.addEventListener('pointercancel', handleGlobalPointerUp);
    return () => {
      window.removeEventListener('pointerup', handleGlobalPointerUp);
      window.removeEventListener('pointercancel', handleGlobalPointerUp);
    };
  }, [isRecording]);

  const formatDuration = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  const waveHeights = [0.45, 0.85, 0.6, 1, 0.72, 0.9, 0.5];

  return (
    <>
      {/* 底部极简悬浮胶囊（完全对齐 flomo iOS：点击新建笔记或长按语音） */}
      {!composerOpen && (
        <div className="pointer-events-none fixed inset-x-0 bottom-safe-float z-30">
          <div className="mx-auto max-w-[640px] px-4">
            {isRecording ? (
              <div className="pointer-events-auto flex h-[54px] items-center justify-between gap-3 rounded-full border border-[#30CF79]/35 bg-white/98 px-2.5 shadow-[0_8px_30px_rgba(0,0,0,0.1)] backdrop-blur-xl">
                <button
                  type="button"
                  onClick={cancelRecording}
                  aria-label="取消录音"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F5F5F5] text-[#666] transition hover:bg-[#EBEBEB] active:scale-95"
                >
                  <X className="h-4 w-4" />
                </button>

                <div className="flex flex-1 items-center justify-center gap-3">
                  <div className="flex h-5 items-center gap-[3px]">
                    {waveHeights.map((factor, idx) => {
                      const h = Math.max(5, Math.round(6 + audioLevel * factor * 16));
                      return (
                        <span
                          key={idx}
                          style={{ height: `${h}px` }}
                          className="w-[3px] rounded-full bg-[#30CF79] transition-all duration-75"
                        />
                      );
                    })}
                  </div>
                  <span className="text-[13.5px] font-medium tabular-nums text-[#262626]">
                    {formatDuration(recordSeconds)}
                  </span>
                  <span className="hidden sm:inline text-[12px] text-[#9A9A9A]">
                    {holdMode ? '松开转写' : '录音中'}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={stopAndSubmitRecording}
                  aria-label="完成录音并转写"
                  className="flex h-9 items-center gap-1 rounded-full bg-[#30CF79] px-3.5 text-[13px] font-medium text-white shadow-xs transition hover:bg-[#28BC6C] active:scale-95"
                >
                  <Check className="h-4 w-4 stroke-[2.4]" />
                  <span>完成</span>
                </button>
              </div>
            ) : (
              <div className="pointer-events-auto flex h-[54px] items-center rounded-full border border-black/[0.04] bg-white/96 pl-4 pr-2 shadow-[0_8px_28px_rgba(0,0,0,0.08)] backdrop-blur-xl">
                <button
                  type="button"
                  onClick={() => setComposerOpen(true)}
                  className="flex flex-1 items-center gap-3 py-2 text-left"
                >
                  <Plus className="h-[20px] w-[20px] shrink-0 text-[#333333] stroke-[1.9]" />
                  <span className="truncate text-[15px] text-[#A0A0A0]">
                    {mode === 'topic_idea'
                      ? '记一条选题灵感或长按语音'
                      : '点击新建笔记或长按语音'}
                  </span>
                </button>

                <button
                  type="button"
                  onPointerDown={handleMicPointerDown}
                  title="短按录音，长按说话松开即转写"
                  aria-label="语音录入"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#333333] transition hover:bg-black/[0.04] active:scale-90 select-none touch-none"
                >
                  <Mic className="h-[20px] w-[20px] stroke-[1.8]" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 点击悬浮胶囊后平滑弹出的极简编辑面板 */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
          <div
            className="fixed inset-0 bg-black/25 backdrop-blur-[2px]"
            onClick={() => setComposerOpen(false)}
          />

          <div className="relative z-10 w-full max-w-[600px] rounded-t-[24px] sm:rounded-[24px] bg-white px-5 pt-4 pb-safe shadow-2xl">
            {/* 顶部模式切换 + 关闭 */}
            <div className="mb-3 flex items-center justify-between">
              <div className="inline-flex items-center rounded-full bg-[#F3F3F3] p-0.5">
                <button
                  type="button"
                  onClick={() => onModeChange('daily')}
                  className={`flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium transition ${
                    mode === 'daily'
                      ? 'bg-white text-[#262626] shadow-2xs'
                      : 'text-[#8C8C8C]'
                  }`}
                >
                  <NotebookPen className="h-3 w-3 text-[#30CF79]" />
                  <span>日常随记</span>
                </button>
                <button
                  type="button"
                  onClick={() => onModeChange('topic_idea')}
                  className={`flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium transition ${
                    mode === 'topic_idea'
                      ? 'bg-white text-[#262626] shadow-2xs'
                      : 'text-[#8C8C8C]'
                  }`}
                >
                  <Lightbulb className="h-3 w-3 text-amber-500" />
                  <span>选题灵感</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#9A9A9A] hover:bg-[#F5F5F5]"
                aria-label="收起编辑器"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* 无边框极简输入区 */}
            <textarea
              ref={textareaRef}
              value={text}
              rows={5}
              onChange={(e) => {
                setText(e.target.value);
                setCursorPos(e.target.selectionStart);
              }}
              onClick={(e) => setCursorPos(e.currentTarget.selectionStart)}
              onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSendText();
                } else if (e.key === 'Tab' && tagSuggestions.length > 0) {
                  e.preventDefault();
                  insertTagSuggestion(tagSuggestions[0]);
                } else if (e.key === 'Escape') {
                  setComposerOpen(false);
                }
              }}
              placeholder={
                mode === 'topic_idea'
                  ? '现在的视频灵感、开头钩子或拍摄想法… 输入 # 添加标签'
                  : '现在的想法是… 输入 # 添加标签'
              }
              className="w-full resize-none bg-transparent text-[15.5px] leading-[1.75] text-[#262626] placeholder:text-[#B0B0B0] focus:outline-none"
            />

            {/* #标签联想 */}
            {tagSuggestions.length > 0 && (
              <div className="mb-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {tagSuggestions.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insertTagSuggestion(tag)}
                    className="shrink-0 rounded-full bg-[#30CF79]/12 px-2.5 py-1 text-[12px] font-medium text-[#1F8A50]"
                  >
                    {tag}
                  </button>
                ))}
              </div>
            )}

            {/* 底部极简工具栏 */}
            <div className="flex items-center justify-between border-t border-black/[0.05] pt-3 pb-1">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={insertHashPrefix}
                  title="插入 #标签"
                  className="flex h-9 w-9 items-center justify-center rounded-full text-[#666666] transition hover:bg-[#F5F5F5]"
                >
                  <Hash className="h-[18px] w-[18px]" />
                </button>
                <button
                  type="button"
                  onClick={() => void startRecording()}
                  title="改用语音输入"
                  className="flex h-9 w-9 items-center justify-center rounded-full text-[#666666] transition hover:bg-[#F5F5F5]"
                >
                  <Mic className="h-[18px] w-[18px]" />
                </button>
                <span className="hidden sm:inline ml-1 text-[11.5px] text-[#B8B8B8]">
                  ⌘+Enter 保存
                </span>
              </div>

              <button
                type="button"
                disabled={!text.trim() || submitting}
                onClick={handleSendText}
                aria-label="保存笔记"
                className="flex h-9 items-center gap-1 rounded-full bg-[#30CF79] px-4 text-[13.5px] font-medium text-white shadow-2xs transition hover:bg-[#28BC6C] active:scale-95 disabled:opacity-35"
              >
                <ArrowUp className="h-4 w-4 stroke-[2.4]" />
                <span>保存</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
