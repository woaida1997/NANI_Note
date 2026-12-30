import React, { useState } from 'react';
import {
  ArrowUpRight,
  Film,
  GitCompareArrows,
  Loader2,
  Send,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  runAiReviewAssistant,
  type AiReviewResult,
  type ReviewPreset,
} from '../services/geminiService';
import type { AppSettings, Note } from '../types/note';
import { formatCardTime } from '../utils/noteSchema';

interface AiAssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  notes: Note[];
  settings: AppSettings;
  onOpenSettings: () => void;
  onJumpToNote: (noteId: string) => void;
}

const PRESETS: Array<{
  id: ReviewPreset;
  title: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    id: 'weekly_summary',
    title: '总结本周高频灵感',
    desc: '梳理近期反复出现的主题与行动方向',
    icon: TrendingUp,
  },
  {
    id: 'find_connections',
    title: '关联历史相似笔记',
    desc: '把散落的想法串联成系列内容或长视频',
    icon: GitCompareArrows,
  },
  {
    id: 'topic_polish',
    title: '待拍选题打磨建议',
    desc: '从选题库挑出 Top 3 并升级 3 秒钩子',
    icon: Film,
  },
];

export const AiAssistantDrawer: React.FC<AiAssistantDrawerProps> = ({
  open,
  onClose,
  notes,
  settings,
  onOpenSettings,
  onJumpToNote,
}) => {
  const [loading, setLoading] = useState(false);
  const [activePreset, setActivePreset] = useState<ReviewPreset | null>(null);
  const [customPrompt, setCustomPrompt] = useState('');
  const [result, setResult] = useState<AiReviewResult | null>(null);
  const [error, setError] = useState('');

  if (!open) return null;

  const hasApiKey = Boolean(settings.geminiApiKey.trim());

  const handleRun = async (preset: ReviewPreset, promptText?: string) => {
    if (!hasApiKey) {
      setError('尚未配置 Gemini API Key，请先在设置中填写后再使用 AI 复盘。');
      return;
    }
    setLoading(true);
    setActivePreset(preset);
    setError('');
    try {
      const res = await runAiReviewAssistant({
        preset,
        notes,
        customPrompt: promptText,
        settings,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 分析请求失败');
    } finally {
      setLoading(false);
    }
  };

  const referencedNotes = (result?.referencedIds || [])
    .map((id) => notes.find((n) => n.id === id))
    .filter((n): n is Note => Boolean(n));

  // 轻量级 Markdown 渲染（标题、列表、加粗）
  const renderAnalysisLines = (md: string) => {
    const lines = md.split('\n');
    return lines.map((line, i) => {
      const trimmed = line.trim();
      if (!trimmed) return <div key={i} className="h-2" />;

      const formatBold = (txt: string) => {
        const parts = txt.split(/(\*\*[^*]+\*\*)/g);
        return parts.map((p, idx) =>
          p.startsWith('**') && p.endsWith('**') ? (
            <strong key={idx} className="font-semibold text-[#1D1D1F]">
              {p.slice(2, -2)}
            </strong>
          ) : (
            <React.Fragment key={idx}>{p}</React.Fragment>
          )
        );
      };

      if (trimmed.startsWith('### ')) {
        return (
          <h4 key={i} className="pt-2 text-[14px] font-semibold text-[#1D1D1F]">
            {formatBold(trimmed.slice(4))}
          </h4>
        );
      }
      if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
        const content = trimmed.replace(/^#+\s+/, '');
        return (
          <h3 key={i} className="pt-2.5 text-[15px] font-semibold text-[#1D1D1F]">
            {formatBold(content)}
          </h3>
        );
      }
      if (/^[-*•]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
        return (
          <p key={i} className="pl-2 text-[13.5px] leading-relaxed text-zinc-700">
            {formatBold(trimmed)}
          </p>
        );
      }
      return (
        <p key={i} className="text-[13.5px] leading-relaxed text-zinc-700">
          {formatBold(trimmed)}
        </p>
      );
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center sm:justify-end">
      <div
        className="fixed inset-0 bg-black/30 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div className="relative z-10 flex max-h-[88vh] w-full flex-col rounded-t-3xl bg-[#F7F7F5] shadow-2xl sm:h-full sm:max-h-full sm:max-w-md sm:rounded-none sm:rounded-l-3xl">
        {/* 头部 */}
        <div className="flex items-center justify-between border-b border-black/[0.06] bg-white/80 px-5 py-4 rounded-t-3xl sm:rounded-tl-3xl sm:rounded-tr-none">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-[#2E9E6B]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-[#1D1D1F]">AI 复盘助手</h2>
              <p className="text-[11.5px] text-zinc-400">
                基于当前 {notes.length} 条闪念与选题进行深度洞察
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 内容滚动区 */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {!hasApiKey && (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-900">
              <span>请先配置 Gemini API Key，即可启用一键灵感复盘。</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                className="shrink-0 rounded-lg bg-amber-600 px-2.5 py-1.5 font-medium text-white hover:bg-amber-700"
              >
                去配置
              </button>
            </div>
          )}

          {/* 快捷一键分析按钮 */}
          <div className="grid grid-cols-1 gap-2">
            {PRESETS.map((preset) => {
              const Icon = preset.icon;
              const isCurrent = loading && activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={loading}
                  onClick={() => handleRun(preset.id)}
                  className="flex items-center gap-3 rounded-2xl border border-black/[0.06] bg-white p-3.5 text-left transition hover:border-[#2E9E6B]/45 hover:shadow-xs active:scale-[0.99] disabled:opacity-60"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F4F7F5] text-[#2E9E6B]">
                    {isCurrent ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Icon className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-semibold text-[#1D1D1F]">
                      {preset.title}
                    </div>
                    <div className="text-[11.5px] text-zinc-400">{preset.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* 错误提示 */}
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              {error}
            </div>
          )}

          {/* AI 思考态 */}
          {loading && (
            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-black/[0.06] bg-white py-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-[#2E9E6B]" />
              <p className="text-xs text-zinc-500">
                Gemini 正在通读你的笔记库并提炼洞察…
              </p>
            </div>
          )}

          {/* 分析结果卡片 */}
          {!loading && result && (
            <div className="space-y-3">
              <div className="rounded-2xl border border-black/[0.06] bg-white p-4 space-y-1.5 shadow-2xs">
                {renderAnalysisLines(result.markdown)}
              </div>

              {referencedNotes.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11.5px] font-medium text-zinc-400 px-1">
                    引用的原笔记（点击定位）
                  </div>
                  {referencedNotes.map((refNote) => (
                    <button
                      key={refNote.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onJumpToNote(refNote.id);
                      }}
                      className="flex w-full items-start justify-between gap-2 rounded-xl border border-black/[0.06] bg-white p-3 text-left transition hover:border-[#2E9E6B]/50"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] text-zinc-400 mb-0.5">
                          {formatCardTime(refNote.created_at)} · {refNote.tags.slice(0, 2).join(' ')}
                        </div>
                        <p className="line-clamp-2 text-xs text-zinc-700">{refNote.content}</p>
                      </div>
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 mt-0.5" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 底部自定义提问输入栏 */}
        <div className="border-t border-black/[0.06] bg-white px-4 py-3 pb-safe">
          <div className="flex items-center gap-2 rounded-xl border border-black/[0.08] bg-[#F7F7F5] px-3 py-1.5 focus-within:border-[#2E9E6B]/60 focus-within:bg-white">
            <input
              type="text"
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && customPrompt.trim() && !loading) {
                  handleRun('custom', customPrompt);
                  setCustomPrompt('');
                }
              }}
              placeholder="自定义向笔记库提问，如：我最近关于剪辑的思考…"
              className="w-full bg-transparent text-[13px] text-[#1D1D1F] placeholder:text-zinc-400 focus:outline-none"
            />
            <button
              type="button"
              disabled={!customPrompt.trim() || loading}
              onClick={() => {
                handleRun('custom', customPrompt);
                setCustomPrompt('');
              }}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#2E9E6B] text-white transition hover:bg-[#26875B] disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
