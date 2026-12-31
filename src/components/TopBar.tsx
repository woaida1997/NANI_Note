import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  LayoutGrid,
  Lightbulb,
  Loader2,
  NotebookPen,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { ViewTab } from '../types/note';

interface TopBarProps {
  title: string;
  activeTab: ViewTab;
  totalCount: number;
  dailyCount: number;
  topicCount: number;
  searchOpen: boolean;
  onOpenSearch: () => void;
  onCloseSearch: () => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  semanticMode: boolean;
  onToggleSemanticMode: () => void;
  semanticLoading: boolean;
  onTriggerSemanticSearch: () => void;
  onOpenSidebar: () => void;
  onSelectAll: () => void;
  onSelectDaily: () => void;
  onSelectTopics: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  title,
  activeTab,
  totalCount,
  dailyCount,
  topicCount,
  searchOpen,
  onOpenSearch,
  onCloseSearch,
  searchQuery,
  onSearchQueryChange,
  semanticMode,
  onToggleSemanticMode,
  semanticLoading,
  onTriggerSemanticSearch,
  onOpenSidebar,
  onSelectAll,
  onSelectDaily,
  onSelectTopics,
}) => {
  const [titleMenuOpen, setTitleMenuOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchOpen) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [searchOpen]);

  return (
    <header className="sticky top-0 z-30 bg-[#F7F7F7]/92 backdrop-blur-xl pt-safe">
      <div className="mx-auto max-w-[640px] px-4 pb-2.5">
        {searchOpen ? (
          /* 点击右上角放大镜后展开的极简搜索栏 */
          <div className="flex h-11 items-center gap-2">
            <div
              className={`flex flex-1 items-center gap-2 rounded-full bg-white px-3.5 py-2 shadow-[0_2px_10px_rgba(0,0,0,0.05)] border transition ${
                semanticMode ? 'border-[#30CF79]/60' : 'border-black/[0.05]'
              }`}
            >
              {semanticLoading ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#30CF79]" />
              ) : (
                <Search
                  className={`h-4 w-4 shrink-0 ${
                    semanticMode ? 'text-[#30CF79]' : 'text-[#9A9A9A]'
                  }`}
                />
              )}

              <input
                ref={inputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && semanticMode && searchQuery.trim()) {
                    onTriggerSemanticSearch();
                  } else if (e.key === 'Escape') {
                    onCloseSearch();
                  }
                }}
                placeholder={semanticMode ? '按意思语义联想找笔记…' : '搜索笔记、#标签、语音原文'}
                className="w-full min-w-0 bg-transparent text-[14px] text-[#262626] placeholder:text-[#A3A3A3] focus:outline-none"
              />

              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchQueryChange('')}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-zinc-500"
                  aria-label="清空"
                >
                  <X className="h-3 w-3" />
                </button>
              )}

              <button
                type="button"
                onClick={onToggleSemanticMode}
                title="开启 AI 语义联想检索"
                className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition active:scale-95 ${
                  semanticMode
                    ? 'bg-[#30CF79] text-white'
                    : 'bg-[#F3F3F3] text-[#666666] hover:bg-[#EAEAEA]'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                <span>语义</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onCloseSearch}
              className="shrink-0 px-1 text-[14px] text-[#666666] hover:text-[#262626]"
            >
              取消
            </button>
          </div>
        ) : (
          /* 默认单行极简顶栏：左圆形菜单键 · 中标题下拉 · 右圆形搜索键 */
          <div className="relative flex h-11 items-center justify-between">
            {/* 左：极简双短横线圆形按钮 */}
            <button
              type="button"
              onClick={onOpenSidebar}
              aria-label="打开侧边栏"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-black/[0.04] bg-white text-[#262626] shadow-[0_2px_10px_rgba(0,0,0,0.05)] transition active:scale-95"
            >
              <span className="flex flex-col items-start gap-[4px]">
                <span className="block h-[1.8px] w-[15px] rounded-full bg-[#262626]" />
                <span className="block h-[1.8px] w-[10px] rounded-full bg-[#262626]" />
              </span>
            </button>

            {/* 中：品牌 / 当前视图标题下拉 */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setTitleMenuOpen((v) => !v)}
                className="flex items-center gap-1 rounded-full px-3 py-1.5 text-[17px] font-semibold tracking-tight text-[#262626] transition hover:bg-black/[0.04] active:scale-[0.98]"
              >
                <span className="max-w-[190px] truncate">{title}</span>
                <ChevronDown
                  className={`h-4 w-4 text-[#9A9A9A] transition-transform ${
                    titleMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {titleMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setTitleMenuOpen(false)}
                  />
                  <div className="absolute left-1/2 top-11 z-30 w-48 -translate-x-1/2 rounded-2xl border border-black/[0.06] bg-white p-1.5 shadow-[0_10px_32px_rgba(0,0,0,0.1)]">
                    <button
                      type="button"
                      onClick={() => {
                        setTitleMenuOpen(false);
                        onSelectAll();
                      }}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[14px] text-[#262626] hover:bg-[#F5F5F5]"
                    >
                      <span className="flex items-center gap-2.5 font-medium">
                        <LayoutGrid className="h-4 w-4 text-[#30CF79]" />
                        <span>全部笔记</span>
                      </span>
                      <span className="flex items-center gap-1.5 text-[12px] text-[#9A9A9A]">
                        {totalCount}
                        {activeTab === 'all' && <Check className="h-3.5 w-3.5 text-[#30CF79]" />}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setTitleMenuOpen(false);
                        onSelectDaily();
                      }}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[14px] text-[#262626] hover:bg-[#F5F5F5]"
                    >
                      <span className="flex items-center gap-2.5 font-medium">
                        <NotebookPen className="h-4 w-4 text-[#4E75C9]" />
                        <span>日常随记</span>
                      </span>
                      <span className="flex items-center gap-1.5 text-[12px] text-[#9A9A9A]">
                        {dailyCount}
                        {activeTab === 'daily' && (
                          <Check className="h-3.5 w-3.5 text-[#30CF79]" />
                        )}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setTitleMenuOpen(false);
                        onSelectTopics();
                      }}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[14px] text-[#262626] hover:bg-[#F5F5F5]"
                    >
                      <span className="flex items-center gap-2.5 font-medium">
                        <Lightbulb className="h-4 w-4 text-amber-500" />
                        <span>选题灵感库</span>
                      </span>
                      <span className="flex items-center gap-1.5 text-[12px] text-[#9A9A9A]">
                        {topicCount}
                        {activeTab === 'topic_idea' && (
                          <Check className="h-3.5 w-3.5 text-[#30CF79]" />
                        )}
                      </span>
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* 右：圆形搜索按钮 */}
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="搜索笔记"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-black/[0.04] bg-white text-[#262626] shadow-[0_2px_10px_rgba(0,0,0,0.05)] transition active:scale-95"
            >
              <Search className="h-[18px] w-[18px] stroke-[2]" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
