import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  CircleDot,
  Cloud,
  CloudOff,
  Footprints,
  Hash,
  Hexagon,
  LayoutGrid,
  Lightbulb,
  Loader2,
  Mic,
  NotebookPen,
  Calendar,
  Tag,
} from 'lucide-react';
import {
  TOPIC_STATUS_CONFIG,
  TOPIC_STATUS_ORDER,
  type Note,
  type TopicStatus,
  type ViewTab,
} from '../types/note';
import { formatLocalDateKey } from '../utils/noteSchema';

export type QuickSubFilter = 'none' | 'untagged' | 'has_voice' | 'today';

interface SidebarDrawerProps {
  open: boolean;
  onClose: () => void;
  notes: Note[];
  dailyCount: number;
  tagCounts: Array<{ tag: string; count: number }>;
  activeTab: ViewTab;
  quickSubFilter: QuickSubFilter;
  selectedTag: string | null;
  selectedDateKey: string | null;
  selectedStatus: TopicStatus | 'all';
  statusCounts: Record<TopicStatus | 'all', number>;
  syncState: 'idle' | 'syncing' | 'success' | 'error';
  driveConfigured: boolean;
  onSelectAllNotes: (sub?: QuickSubFilter) => void;
  onSelectDaily: () => void;
  onSelectTopics: (status?: TopicStatus | 'all') => void;
  onSelectTag: (tag: string) => void;
  onSelectDateKey: (dateKey: string | null) => void;
  onOpenAssistant: () => void;
  onOpenRandomWalk: () => void;
  onSyncNow: () => void;
  onOpenSettings: () => void;
}

export const SidebarDrawer: React.FC<SidebarDrawerProps> = ({
  open,
  onClose,
  notes,
  dailyCount,
  tagCounts,
  activeTab,
  quickSubFilter,
  selectedTag,
  selectedDateKey,
  selectedStatus,
  statusCounts,
  syncState,
  driveConfigured,
  onSelectAllNotes,
  onSelectDaily,
  onSelectTopics,
  onSelectTag,
  onSelectDateKey,
  onOpenAssistant,
  onOpenRandomWalk,
  onSyncNow,
  onOpenSettings,
}) => {
  const [allExpanded, setAllExpanded] = useState(true);
  const [topicExpanded, setTopicExpanded] = useState(false);

  // 统计：笔记数、标签数、使用天数
  const stats = useMemo(() => {
    const tagSet = new Set<string>();
    let earliest = Date.now();
    for (const n of notes) {
      for (const t of n.tags) tagSet.add(t);
      const ts = Date.parse(n.created_at);
      if (!Number.isNaN(ts) && ts < earliest) earliest = ts;
    }
    const days =
      notes.length > 0
        ? Math.max(1, Math.floor((Date.now() - earliest) / (24 * 60 * 60 * 1000)) + 1)
        : 1;
    return {
      notes: notes.length,
      tags: tagSet.size,
      days,
    };
  }, [notes]);

  // 12 周活动热力图（对齐 flomo 7 行 x 12 列）
  const heatmap = useMemo(() => {
    const countByDay = new Map<string, number>();
    for (const n of notes) {
      const key = formatLocalDateKey(n.created_at);
      countByDay.set(key, (countByDay.get(key) || 0) + 1);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayKey = formatLocalDateKey(today.toISOString());

    // 算出本周一作为最后一周起点，往前推 11 周共 12 列
    const dayOfWeek = (today.getDay() + 6) % 7; // 周一=0 .. 周日=6
    const currentWeekMonday = new Date(today);
    currentWeekMonday.setDate(today.getDate() - dayOfWeek);

    const startMonday = new Date(currentWeekMonday);
    startMonday.setDate(currentWeekMonday.getDate() - 11 * 7);

    const cols: Array<
      Array<{ key: string; count: number; isToday: boolean; isFuture: boolean; month: number }>
    > = [];
    const monthColMap = new Map<number, string>();

    for (let c = 0; c < 12; c++) {
      const col = [];
      for (let r = 0; r < 7; r++) {
        const d = new Date(startMonday);
        d.setDate(startMonday.getDate() + c * 7 + r);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
          d.getDate()
        ).padStart(2, '0')}`;
        const m = d.getMonth() + 1;
        const isFuture = d.getTime() > today.getTime();

        // 在每月 1 号所在列标记该月份（排除尚未到来的未来月份）
        if (d.getDate() === 1 && !isFuture) {
          monthColMap.set(c, `${m}月`);
        }

        col.push({
          key,
          count: countByDay.get(key) || 0,
          isToday: key === todayKey,
          isFuture,
          month: m,
        });
      }
      cols.push(col);
    }

    // 第 0 列如果距离下一个月份标签至少 2 列，补上起始月份标签，避免挤在一起
    const firstMarkedCol = Math.min(...(monthColMap.size > 0 ? monthColMap.keys() : [12]));
    if (!monthColMap.has(0) && firstMarkedCol >= 2) {
      monthColMap.set(0, `${cols[0][0].month}月`);
    }

    return { cols, monthColMap };
  }, [notes]);

  if (!open) return null;

  const isAllRootActive =
    activeTab === 'all' && !selectedTag && !selectedDateKey && quickSubFilter === 'none';
  const isDailyRootActive = activeTab === 'daily' && !selectedTag && !selectedDateKey;
  const isTopicRootActive = activeTab === 'topic_idea' && !selectedTag && !selectedDateKey;

  const cellColor = (count: number, isFuture: boolean) => {
    if (isFuture) return 'bg-[#EFEFEF]';
    if (count === 0) return 'bg-[#EBEBEB]';
    if (count === 1) return 'bg-[#C4F0D6]';
    if (count === 2) return 'bg-[#7CE2A6]';
    return 'bg-[#30CF79]';
  };

  return (
    <div className="fixed inset-0 z-50 flex">
      {/* 轻柔遮罩 */}
      <div
        className="fixed inset-0 bg-black/20 backdrop-blur-[1px] transition-opacity"
        onClick={onClose}
      />

      {/* 左侧抽屉面板 */}
      <aside className="relative z-10 flex h-full w-[82vw] max-w-[320px] flex-col bg-[#F7F7F7] shadow-2xl pt-safe">
        <div className="flex-1 overflow-y-auto px-5 pt-2 pb-10 no-scrollbar">
          {/* 顶部品牌 + 同步/设置双键胶囊 */}
          <div className="flex items-center justify-between gap-2 pb-5">
            <div className="flex items-center min-w-0">
              <span className="text-[19px] font-semibold tracking-tight text-[#262626] truncate">
                NANI Note
              </span>
            </div>

            <div className="flex items-center rounded-full border border-black/[0.06] bg-white p-1 shadow-[0_2px_10px_rgba(0,0,0,0.04)]">
              <button
                type="button"
                onClick={() => {
                  if (driveConfigured) {
                    onSyncNow();
                  } else {
                    onClose();
                    onOpenSettings();
                  }
                }}
                disabled={syncState === 'syncing'}
                title={driveConfigured ? '立即同步 Google Drive' : '配置云盘同步'}
                className="relative flex h-8 w-10 items-center justify-center rounded-full text-[#3A3A3C] transition hover:bg-black/[0.04] active:scale-95"
              >
                {syncState === 'syncing' ? (
                  <Loader2 className="h-[18px] w-[18px] animate-spin text-[#30CF79]" />
                ) : driveConfigured ? (
                  <Cloud className="h-[18px] w-[18px]" />
                ) : (
                  <CloudOff className="h-[18px] w-[18px] text-zinc-400" />
                )}
                {driveConfigured && syncState !== 'syncing' && (
                  <span
                    className={`absolute right-2 top-1.5 h-1.5 w-1.5 rounded-full ${
                      syncState === 'error' ? 'bg-rose-500' : 'bg-[#30CF79]'
                    }`}
                  />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                title="设置"
                className="flex h-8 w-10 items-center justify-center rounded-full text-[#3A3A3C] transition hover:bg-black/[0.04] active:scale-95"
              >
                <Hexagon className="h-[18px] w-[18px]" />
              </button>
            </div>
          </div>

          {/* 3 列极简数字统计 */}
          <div className="grid grid-cols-3 gap-2 pb-5">
            <div>
              <div className="text-[26px] font-semibold leading-none tracking-tight text-[#9A9A9A] tabular-nums">
                {stats.notes}
              </div>
              <div className="mt-1.5 text-[12px] text-[#9A9A9A]">笔记</div>
            </div>
            <div>
              <div className="text-[26px] font-semibold leading-none tracking-tight text-[#9A9A9A] tabular-nums">
                {stats.tags}
              </div>
              <div className="mt-1.5 text-[12px] text-[#9A9A9A]">标签</div>
            </div>
            <div>
              <div className="text-[26px] font-semibold leading-none tracking-tight text-[#9A9A9A] tabular-nums">
                {stats.days}
              </div>
              <div className="mt-1.5 text-[12px] text-[#9A9A9A]">天</div>
            </div>
          </div>

          {/* flomo 风格 12 周活动热力图（点击日期格可按日筛选） */}
          <div className="pb-6">
            <div className="grid grid-cols-12 gap-[5px]">
              {heatmap.cols.map((col, cIdx) => (
                <div key={cIdx} className="grid grid-rows-7 gap-[5px]">
                  {col.map((cell) => {
                    const isSelected = selectedDateKey === cell.key;
                    return (
                      <button
                        key={cell.key}
                        type="button"
                        disabled={cell.isFuture}
                        title={`${cell.key} · ${cell.count} 条笔记`}
                        onClick={() => {
                          onSelectDateKey(isSelected ? null : cell.key);
                          onClose();
                        }}
                        className={`aspect-square w-full rounded-[4px] transition ${cellColor(
                          cell.count,
                          cell.isFuture
                        )} ${
                          isSelected
                            ? 'ring-2 ring-[#262626]'
                            : cell.isToday
                            ? 'ring-[1.5px] ring-[#30CF79] bg-transparent'
                            : ''
                        }`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-12 gap-[5px] text-[11px] leading-none text-[#9A9A9A]">
              {heatmap.cols.map((_, cIdx) => {
                const label = heatmap.monthColMap.get(cIdx);
                return (
                  <div key={cIdx} className="relative h-3.5 overflow-visible">
                    {label && (
                      <span
                        className={`absolute top-0 whitespace-nowrap ${
                          cIdx >= 10 ? 'right-0' : 'left-0'
                        }`}
                      >
                        {label}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 主导航区 */}
          <nav className="space-y-1">
            {/* 全部笔记 */}
            <div>
              <div
                className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 transition ${
                  isAllRootActive
                    ? 'bg-[#30CF79] text-white shadow-[0_4px_14px_rgba(48,207,121,0.28)]'
                    : 'text-[#333333] hover:bg-black/[0.04]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectAllNotes('none');
                    onClose();
                  }}
                  className="flex flex-1 items-center gap-3 text-[15px] font-medium text-left"
                >
                  <LayoutGrid className="h-[18px] w-[18px] shrink-0" />
                  <span>全部笔记</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAllExpanded((v) => !v)}
                  className={`p-0.5 rounded-md ${
                    isAllRootActive ? 'text-white/85 hover:bg-white/15' : 'text-zinc-400'
                  }`}
                  aria-label="展开或收起子筛选"
                >
                  {allExpanded ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </button>
              </div>

              {allExpanded && (
                <div className="mt-1 ml-5 border-l border-black/[0.07] pl-4 space-y-0.5 py-1">
                  {(
                    [
                      { key: 'untagged', label: '无标签', icon: Tag },
                      { key: 'has_voice', label: '有语音', icon: Mic },
                      { key: 'today', label: '今日记录', icon: Calendar },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active =
                      activeTab === 'all' && !selectedTag && quickSubFilter === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          onSelectAllNotes(item.key);
                          onClose();
                        }}
                        className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-[14px] transition ${
                          active
                            ? 'bg-black/[0.05] font-medium text-[#1D1D1F]'
                            : 'text-[#444444] hover:bg-black/[0.03]'
                        }`}
                      >
                        <Icon className="h-4 w-4 text-[#666666]" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 日常随记 */}
            <button
              type="button"
              onClick={() => {
                onSelectDaily();
                onClose();
              }}
              className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-[15px] font-medium transition ${
                isDailyRootActive
                  ? 'bg-[#30CF79] text-white shadow-[0_4px_14px_rgba(48,207,121,0.28)]'
                  : 'text-[#333333] hover:bg-black/[0.04]'
              }`}
            >
              <span className="flex items-center gap-3">
                <NotebookPen className="h-[18px] w-[18px] shrink-0" />
                <span>日常随记</span>
              </span>
              <span
                className={`text-[12px] tabular-nums ${
                  isDailyRootActive ? 'text-white/85' : 'text-[#9A9A9A]'
                }`}
              >
                {dailyCount}
              </span>
            </button>

            {/* 选题灵感库 */}
            <div>
              <div
                className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 transition ${
                  isTopicRootActive
                    ? 'bg-[#30CF79] text-white shadow-[0_4px_14px_rgba(48,207,121,0.28)]'
                    : 'text-[#333333] hover:bg-black/[0.04]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectTopics('all');
                    onClose();
                  }}
                  className="flex flex-1 items-center gap-3 text-[15px] font-medium text-left"
                >
                  <Lightbulb className="h-[18px] w-[18px] shrink-0" />
                  <span>选题灵感库</span>
                  <span
                    className={`ml-auto mr-1 text-[12px] tabular-nums ${
                      isTopicRootActive ? 'text-white/85' : 'text-[#9A9A9A]'
                    }`}
                  >
                    {statusCounts.all}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setTopicExpanded((v) => !v)}
                  className={`p-0.5 rounded-md ${
                    isTopicRootActive ? 'text-white/85 hover:bg-white/15' : 'text-zinc-400'
                  }`}
                  aria-label="展开选题状态"
                >
                  {topicExpanded ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </button>
              </div>

              {topicExpanded && (
                <div className="mt-1 ml-5 border-l border-black/[0.07] pl-4 space-y-0.5 py-1">
                  {TOPIC_STATUS_ORDER.map((st) => {
                    const cfg = TOPIC_STATUS_CONFIG[st];
                    const active = activeTab === 'topic_idea' && selectedStatus === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => {
                          onSelectTopics(st);
                          onClose();
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[14px] transition ${
                          active
                            ? 'bg-black/[0.05] font-medium text-[#1D1D1F]'
                            : 'text-[#444444] hover:bg-black/[0.03]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <span className={`h-2 w-2 rounded-full ${cfg.dotClass}`} />
                          <span>{cfg.label}</span>
                        </span>
                        <span className="text-[12px] text-[#9A9A9A] tabular-nums">
                          {statusCounts[st]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* AI 洞察 */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAssistant();
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-[15px] font-medium text-[#333333] transition hover:bg-black/[0.04]"
            >
              <CircleDot className="h-[18px] w-[18px] text-[#333333]" />
              <span>AI 洞察</span>
            </button>

            {/* 随机漫步 */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenRandomWalk();
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-[15px] font-medium text-[#666666] transition hover:bg-black/[0.04]"
            >
              <Footprints className="h-[18px] w-[18px] text-[#8C8C8C]" />
              <span>随机漫步</span>
            </button>
          </nav>

          {/* 全部标签列表 */}
          {tagCounts.length > 0 && (
            <div className="mt-6 border-t border-black/[0.06] pt-4">
              <div className="mb-2 px-1 text-[11.5px] font-medium tracking-wide text-[#9A9A9A]">
                全部标签
              </div>
              <div className="space-y-0.5">
                {tagCounts.map(({ tag, count }) => {
                  const active = selectedTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        onSelectTag(tag);
                        onClose();
                      }}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[14px] transition ${
                        active
                          ? 'bg-[#30CF79]/12 font-medium text-[#1F8A50]'
                          : 'text-[#444444] hover:bg-black/[0.04]'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <Hash className="h-3.5 w-3.5 shrink-0 text-[#9A9A9A]" />
                        <span className="truncate">{tag.replace(/^#/, '')}</span>
                      </span>
                      <span className="text-[12px] text-[#A0A0A0] tabular-nums">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
