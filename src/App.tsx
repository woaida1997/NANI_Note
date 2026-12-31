import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CircleDot,
  Footprints,
  Lightbulb,
  NotebookPen,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { AiAssistantDrawer } from './components/AiAssistantDrawer';
import { BottomComposer } from './components/BottomComposer';
import { NoteCard } from './components/NoteCard';
import { NoteDetailSheet } from './components/NoteDetailSheet';
import { SettingsModal } from './components/SettingsModal';
import { ShareNoteModal } from './components/ShareNoteModal';
import { SidebarDrawer, type QuickSubFilter } from './components/SidebarDrawer';
import { TopBar } from './components/TopBar';
import {
  db,
  deleteNoteLocally,
  ensureSeedNotes,
  upsertNote,
} from './db/database';
import type { RecordedAudio } from './services/audioRecorder';
import {
  analyzeTextNote,
  buildNoteEmbeddingText,
  generateEmbedding,
  semanticSearchWithLlmFallback,
  transcribeAndAnalyzeAudio,
} from './services/geminiService';
import {
  isDriveConfigured,
  isDriveTokenReady,
  requestGoogleOAuthToken,
  syncNotesWithDrive,
  type DriveSyncSummary,
} from './services/googleDriveService';
import { loadSettings, saveSettings } from './services/settings';
import {
  TOPIC_STATUS_CONFIG,
  TOPIC_STATUS_ORDER,
  type AiStatusMap,
  type AppSettings,
  type Note,
  type NoteType,
  type TopicStatus,
  type ViewTab,
} from './types/note';
import {
  cosineSimilarity,
  createNoteObject,
  formatLocalDateKey,
  getAudioExtension,
  getYearMonthFolder,
  normalizeTags,
} from './utils/noteSchema';

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'error';
}

const SUB_FILTER_LABELS: Record<QuickSubFilter, string> = {
  none: '',
  untagged: '无标签',
  has_voice: '有语音',
  today: '今日记录',
};

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [activeTab, setActiveTab] = useState<ViewTab>('all');
  const [composerMode, setComposerMode] = useState<NoteType>('daily');

  // 导航抽屉与搜索状态
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [semanticMode, setSemanticMode] = useState(false);
  const [semanticLoading, setSemanticLoading] = useState(false);
  const [semanticMatches, setSemanticMatches] = useState<
    Record<string, { score: number; reason?: string }> | null
  >(null);

  // 侧边栏/状态筛选
  const [quickSubFilter, setQuickSubFilter] = useState<QuickSubFilter>('none');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<TopicStatus | 'all'>('all');

  // 抽屉、弹窗、二级详情页、分享卡片、随机漫步
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [detailNoteId, setDetailNoteId] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<Note | null>(null);
  const [randomNoteId, setRandomNoteId] = useState<string | null>(null);
  const [aiStatusMap, setAiStatusMap] = useState<AiStatusMap>({});
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'success' | 'error'>('idle');
  const [highlightedNoteId, setHighlightedNoteId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const syncTimerRef = useRef<number | null>(null);
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;

  // 本地 IndexedDB 实时订阅，秒开界面
  const allNotes = useLiveQuery(
    () => db.notes.orderBy('created_at').reverse().toArray(),
    [],
    [] as Note[]
  );

  // 有本地录音文件的笔记 ID 集合（用于侧边栏「有语音」筛选）
  const localAudioNoteIds = useLiveQuery(
    async () => {
      const list = await db.audioBlobs.toArray();
      return new Set(list.map((a) => a.noteId));
    },
    [],
    new Set<string>()
  );

  const showToast = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    const id = Date.now();
    setToast({ id, text, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  }, []);

  const handleSaveSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  // 执行 Google Drive 同步
  const handleSyncNow = useCallback(
    async (forceBackup = false, silent = false): Promise<DriveSyncSummary | null> => {
      let current = settingsRef.current;
      if (!isDriveConfigured(current)) {
        if (!silent) showToast('请先在设置中配置 Google Drive 凭证', 'error');
        return null;
      }

      if (!isDriveTokenReady(current)) {
        if (silent) return null;
        if (current.driveAuthMode === 'oauth' && current.oauthClientId.trim()) {
          try {
            const { accessToken, expiresAt } = await requestGoogleOAuthToken(
              current.oauthClientId,
              ''
            );
            current = {
              ...current,
              oauthAccessToken: accessToken,
              oauthTokenExpiresAt: expiresAt,
            };
            saveSettings(current);
            setSettings(current);
          } catch (err) {
            setSyncState('error');
            showToast(
              err instanceof Error ? `Google 授权续期失败：${err.message}` : 'Google 授权已过期',
              'error'
            );
            return null;
          }
        }
      }

      setSyncState('syncing');
      try {
        const summary = await syncNotesWithDrive(current, { forceBackup });
        setSyncState('success');
        setSettings(loadSettings());
        if (!silent) {
          showToast(
            `已同步云盘 (${summary.totalNotes} 条)${
              summary.backupCreated ? ' · 已自动备份' : ''
            }`
          );
        }
        return summary;
      } catch (err) {
        setSyncState('error');
        if (!silent) {
          showToast(
            err instanceof Error ? err.message : 'Google Drive 同步失败',
            'error'
          );
        }
        return null;
      }
    },
    [showToast]
  );

  // 防抖触发后台静默同步
  const scheduleSilentSync = useCallback(() => {
    const current = settingsRef.current;
    if (!current.autoSyncDrive || !isDriveTokenReady(current)) return;
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
    }
    syncTimerRef.current = window.setTimeout(() => {
      handleSyncNow(false, true);
    }, 2800);
  }, [handleSyncNow]);

  // 首次初始化演示笔记 + 启动静默云同步
  useEffect(() => {
    ensureSeedNotes().then(() => {
      const current = settingsRef.current;
      if (current.autoSyncDrive && isDriveTokenReady(current)) {
        handleSyncNow(false, true);
      }
    });
    return () => {
      if (syncTimerRef.current !== null) window.clearTimeout(syncTimerRef.current);
    };
  }, [handleSyncNow]);

  // 全库标签统计
  const allTagCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const note of allNotes) {
      for (const tag of note.tags) {
        map.set(tag, (map.get(tag) || 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'));
  }, [allNotes]);

  const existingAllTags = useMemo(
    () => allTagCounts.map((t) => t.tag),
    [allTagCounts]
  );

  const dailyNotes = useMemo(
    () => allNotes.filter((n) => n.type === 'daily'),
    [allNotes]
  );

  const topicNotes = useMemo(
    () => allNotes.filter((n) => n.type === 'topic_idea'),
    [allNotes]
  );

  const statusCounts = useMemo(() => {
    const counts: Record<TopicStatus | 'all', number> = {
      all: topicNotes.length,
      inbox: 0,
      scripting: 0,
      filmed: 0,
      published: 0,
    };
    for (const n of topicNotes) {
      const st = n.topic_meta?.status || 'inbox';
      counts[st] = (counts[st] || 0) + 1;
    }
    return counts;
  }, [topicNotes]);

  const missingEmbeddingCount = useMemo(
    () => allNotes.filter((n) => !n.embedding || n.embedding.length === 0).length,
    [allNotes]
  );

  // 后台静默分析纯文本笔记
  const runBackgroundTextAi = useCallback(
    async (note: Note, forceRun = false) => {
      const current = settingsRef.current;
      if (!current.geminiApiKey.trim()) {
        if (forceRun) {
          showToast('请先在设置中填写 Gemini API Key', 'error');
          setSettingsOpen(true);
        }
        return;
      }
      if (!forceRun && !current.autoRunAi) return;

      setAiStatusMap((prev) => ({
        ...prev,
        [note.id]: { state: 'analyzing' },
      }));

      try {
        const analysis = await analyzeTextNote({
          content: note.content,
          existingTags: existingAllTags,
          currentType: note.type,
          autoClassifyTopic: current.autoClassifyTopic,
          settings: current,
        });

        const latest = (await db.notes.get(note.id)) || note;
        const mergedTags = normalizeTags([...latest.tags, ...analysis.tags]);
        const nextType = analysis.suggested_type;

        const nextTopicMeta = {
          ...latest.topic_meta,
          hook_idea: latest.topic_meta.hook_idea || analysis.hook_idea,
          video_angle: latest.topic_meta.video_angle || analysis.video_angle,
        };

        let embedding = latest.embedding;
        try {
          const textForEmbed = buildNoteEmbeddingText({
            content: latest.content,
            tags: mergedTags,
            topic_meta: nextTopicMeta,
            raw_transcript: latest.raw_transcript,
          });
          const vec = await generateEmbedding(textForEmbed, current);
          if (vec.length > 0) embedding = vec;
        } catch {
          // ignore
        }

        await upsertNote({
          ...latest,
          type: nextType,
          tags: mergedTags,
          topic_meta: nextTopicMeta,
          embedding,
          updated_at: new Date().toISOString(),
        });

        setAiStatusMap((prev) => {
          const copy = { ...prev };
          delete copy[note.id];
          return copy;
        });

        if (nextType === 'topic_idea' && note.type === 'daily') {
          showToast('已自动识别为「选题灵感」并提炼开头钩子');
        }
        scheduleSilentSync();
      } catch (err) {
        setAiStatusMap((prev) => ({
          ...prev,
          [note.id]: {
            state: 'error',
            message: err instanceof Error ? err.message : '分析失败',
          },
        }));
      }
    },
    [existingAllTags, scheduleSilentSync, showToast]
  );

  // 后台多模态音频转写与润色
  const runBackgroundAudioAi = useCallback(
    async (note: Note, audioBlob: Blob, mimeType: string) => {
      const current = settingsRef.current;
      if (!current.geminiApiKey.trim()) {
        await upsertNote({
          ...note,
          content:
            '语音录音已本地保存。配置 Gemini API Key 后，点击右上角「AI 重新分析」即可自动转写润色。',
          updated_at: new Date().toISOString(),
        });
        showToast('录音已保存；配置 Gemini API Key 后即可转写');
        scheduleSilentSync();
        return;
      }

      setAiStatusMap((prev) => ({
        ...prev,
        [note.id]: { state: 'transcribing' },
      }));

      try {
        const result = await transcribeAndAnalyzeAudio({
          audioBlob,
          mimeType,
          existingTags: existingAllTags,
          initialType: note.type,
          autoClassifyTopic: current.autoClassifyTopic,
          settings: current,
        });

        const latest = (await db.notes.get(note.id)) || note;
        const mergedTags = normalizeTags([...latest.tags, ...result.tags]);
        const nextTopicMeta = {
          ...latest.topic_meta,
          hook_idea: result.hook_idea || latest.topic_meta.hook_idea,
          video_angle: result.video_angle || latest.topic_meta.video_angle,
        };

        let embedding: number[] = [];
        try {
          const textForEmbed = buildNoteEmbeddingText({
            content: result.polished_content,
            tags: mergedTags,
            topic_meta: nextTopicMeta,
            raw_transcript: result.raw_transcript,
          });
          embedding = await generateEmbedding(textForEmbed, current);
        } catch {
          // ignore
        }

        await upsertNote({
          ...latest,
          type: result.suggested_type,
          content: result.polished_content,
          raw_transcript: result.raw_transcript,
          tags: mergedTags,
          topic_meta: nextTopicMeta,
          embedding,
          updated_at: new Date().toISOString(),
        });

        setAiStatusMap((prev) => {
          const copy = { ...prev };
          delete copy[note.id];
          return copy;
        });

        showToast(
          result.suggested_type === 'topic_idea'
            ? '语音转写完成，已归入「选题灵感库」'
            : '语音已转写润色并自动打标'
        );
        scheduleSilentSync();
      } catch (err) {
        const message = err instanceof Error ? err.message : '语音转写失败';
        setAiStatusMap((prev) => ({
          ...prev,
          [note.id]: { state: 'error', message },
        }));
        const latest = (await db.notes.get(note.id)) || note;
        if (latest.content.startsWith('语音已保存')) {
          await upsertNote({
            ...latest,
            content: '语音录音已保留，本次转写未成功，可在菜单点击「AI 重新分析」重试。',
            updated_at: new Date().toISOString(),
          });
        }
        showToast(`语音转写失败：${message}`, 'error');
      }
    },
    [existingAllTags, scheduleSilentSync, showToast]
  );

  // 提交文字笔记
  const handleSubmitText = async (content: string, mode: NoteType) => {
    const note = createNoteObject({ type: mode, content });
    await upsertNote(note);
    scheduleSilentSync();
    void runBackgroundTextAi(note, false);
  };

  // 提交语音笔记
  const handleSubmitAudio = async (audio: RecordedAudio, mode: NoteType) => {
    const note = createNoteObject({
      type: mode,
      content: '语音已保存，正在转写与润色…',
    });
    const ym = getYearMonthFolder(note.created_at);
    const ext = getAudioExtension(audio.mimeType);

    await db.transaction('rw', db.notes, db.audioBlobs, async () => {
      await db.notes.put(note);
      await db.audioBlobs.put({
        noteId: note.id,
        blob: audio.blob,
        mimeType: audio.mimeType,
        relativePath: `${ym}/${note.id}.${ext}`,
        durationSec: audio.durationSec,
        uploaded: false,
        createdAt: note.created_at,
      });
    });

    void runBackgroundAudioAi(note, audio.blob, audio.mimeType);
  };

  const handleUpdateNote = async (updated: Note) => {
    await upsertNote(updated);
    scheduleSilentSync();
  };

  // 将笔记在「日常随记」与「选题灵感库」之间移动；移至选题灵感库时自动用 AI 补全开头钩子
  const handleMoveNoteType = async (note: Note, nextType: NoteType) => {
    if (note.type === nextType) return;
    const updated: Note = {
      ...note,
      type: nextType,
      topic_meta:
        nextType === 'topic_idea'
          ? {
              ...note.topic_meta,
              status: note.topic_meta.status || 'inbox',
            }
          : note.topic_meta,
      updated_at: new Date().toISOString(),
    };
    await upsertNote(updated);
    scheduleSilentSync();

    if (nextType === 'topic_idea') {
      const needsExtract =
        !updated.topic_meta.hook_idea.trim() && !updated.topic_meta.video_angle.trim();
      if (needsExtract && settingsRef.current.geminiApiKey.trim()) {
        showToast('已移至「选题灵感库」，AI 正在提炼开头钩子…');
        void runBackgroundTextAi(updated, true);
      } else {
        showToast('已移至「选题灵感库」');
      }
    } else {
      showToast('已移回「日常随记」');
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    await deleteNoteLocally(noteId);
    if (randomNoteId === noteId) setRandomNoteId(null);
    if (detailNoteId === noteId) setDetailNoteId(null);
    showToast('已删除');
    scheduleSilentSync();
  };

  const handleSaveDetailNote = async (updated: Note, typeChangedToTopic = false) => {
    await upsertNote(updated);
    scheduleSilentSync();
    if (typeChangedToTopic) {
      const needsExtract =
        !updated.topic_meta.hook_idea.trim() && !updated.topic_meta.video_angle.trim();
      if (needsExtract && settingsRef.current.geminiApiKey.trim()) {
        showToast('已保存并移至「选题灵感库」，AI 正在提炼开头钩子…');
        void runBackgroundTextAi(updated, true);
        return;
      }
      showToast('已保存并移至「选题灵感库」');
      return;
    }
    showToast('已保存修改');
  };

  const handleReanalyzeNote = async (note: Note) => {
    const localAudio = await db.audioBlobs.get(note.id);
    if (localAudio && !note.raw_transcript) {
      await runBackgroundAudioAi(note, localAudio.blob, localAudio.mimeType);
    } else {
      await runBackgroundTextAi(note, true);
    }
  };

  // 补全向量
  const handleBatchEmbedMissing = async () => {
    const current = settingsRef.current;
    if (!current.geminiApiKey.trim()) {
      showToast('请先填写 Gemini API Key', 'error');
      return;
    }
    const missing = allNotes.filter((n) => !n.embedding || n.embedding.length === 0);
    if (missing.length === 0) {
      showToast('全部笔记均已有语义向量');
      return;
    }
    let okCount = 0;
    for (const note of missing) {
      try {
        const vec = await generateEmbedding(buildNoteEmbeddingText(note), current);
        if (vec.length > 0) {
          await upsertNote({
            ...note,
            embedding: vec,
            updated_at: new Date().toISOString(),
          });
          okCount++;
        }
      } catch {
        // continue
      }
    }
    showToast(`已为 ${okCount} / ${missing.length} 条笔记生成语义向量`);
    scheduleSilentSync();
  };

  // 语义检索
  const executeSemanticSearch = useCallback(
    async (queryText: string) => {
      const q = queryText.trim();
      if (!q) {
        setSemanticMatches(null);
        return;
      }
      const current = settingsRef.current;
      if (!current.geminiApiKey.trim()) {
        showToast('开启语义搜需要先配置 Gemini API Key', 'error');
        setSettingsOpen(true);
        return;
      }

      setSemanticLoading(true);
      try {
        const scoreMap: Record<string, { score: number; reason?: string }> = {};
        const notesWithVec = allNotes.filter((n) => n.embedding && n.embedding.length > 0);
        const notesWithoutVec = allNotes.filter((n) => !n.embedding || n.embedding.length === 0);

        if (notesWithVec.length > 0) {
          try {
            const queryVec = await generateEmbedding(q, current);
            if (queryVec.length > 0) {
              for (const n of notesWithVec) {
                if (n.embedding.length === queryVec.length) {
                  const sim = cosineSimilarity(queryVec, n.embedding);
                  if (sim >= 0.42) {
                    scoreMap[n.id] = { score: sim };
                  }
                }
              }
            }
          } catch {
            // fallback to LLM below
          }
        }

        if (notesWithoutVec.length > 0 || Object.keys(scoreMap).length === 0) {
          const fallbackTargets =
            Object.keys(scoreMap).length === 0 ? allNotes : notesWithoutVec;
          const llmResults = await semanticSearchWithLlmFallback(q, fallbackTargets, current);
          for (const item of llmResults) {
            const prev = scoreMap[item.id];
            if (!prev || item.score > prev.score) {
              scoreMap[item.id] = { score: item.score, reason: item.reason };
            }
          }
        }

        setSemanticMatches(scoreMap);
      } catch (err) {
        showToast(
          err instanceof Error ? `语义搜索失败：${err.message}` : '语义搜索失败',
          'error'
        );
      } finally {
        setSemanticLoading(false);
      }
    },
    [allNotes, showToast]
  );

  useEffect(() => {
    if (!semanticMode || !searchQuery.trim()) {
      setSemanticMatches(null);
      return;
    }
    const timer = window.setTimeout(() => {
      executeSemanticSearch(searchQuery);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [semanticMode, searchQuery, executeSemanticSearch]);

  // 切换主视图/筛选的辅助方法
  const handleSelectAllNotes = (sub: QuickSubFilter = 'none') => {
    setActiveTab('all');
    setComposerMode('daily');
    setQuickSubFilter(sub);
    setSelectedTag(null);
    setSelectedDateKey(null);
    setSelectedStatus('all');
  };

  const handleSelectDaily = () => {
    setActiveTab('daily');
    setComposerMode('daily');
    setQuickSubFilter('none');
    setSelectedTag(null);
    setSelectedDateKey(null);
    setSelectedStatus('all');
  };

  const handleSelectTopics = (status: TopicStatus | 'all' = 'all') => {
    setActiveTab('topic_idea');
    setComposerMode('topic_idea');
    setQuickSubFilter('none');
    setSelectedTag(null);
    setSelectedDateKey(null);
    setSelectedStatus(status);
  };

  const handleOpenRandomWalk = () => {
    if (allNotes.length === 0) {
      showToast('还没有可漫步的历史笔记');
      return;
    }
    const pool = allNotes.filter((n) => n.id !== randomNoteId);
    const list = pool.length > 0 ? pool : allNotes;
    const picked = list[Math.floor(Math.random() * list.length)];
    setRandomNoteId(picked.id);
  };

  const randomNote = useMemo(
    () => (randomNoteId ? allNotes.find((n) => n.id === randomNoteId) || null : null),
    [randomNoteId, allNotes]
  );

  const detailNote = useMemo(
    () => (detailNoteId ? allNotes.find((n) => n.id === detailNoteId) || null : null),
    [detailNoteId, allNotes]
  );

  // 顶栏居中标题
  const headerTitle = useMemo(() => {
    if (selectedTag) return selectedTag;
    if (selectedDateKey) return selectedDateKey;
    if (activeTab === 'daily') return '日常随记';
    if (activeTab === 'topic_idea') return '选题灵感';
    if (quickSubFilter !== 'none') return SUB_FILTER_LABELS[quickSubFilter];
    return 'NANI Note';
  }, [selectedTag, selectedDateKey, activeTab, quickSubFilter]);

  // 计算过滤后的卡片列表
  const filteredNotes = useMemo(() => {
    let list = allNotes;

    if (activeTab === 'daily') {
      list = list.filter((n) => n.type === 'daily');
    } else if (activeTab === 'topic_idea') {
      list = list.filter((n) => n.type === 'topic_idea');
      if (selectedStatus !== 'all') {
        list = list.filter((n) => n.topic_meta.status === selectedStatus);
      }
    } else if (quickSubFilter !== 'none') {
      if (quickSubFilter === 'untagged') {
        list = list.filter((n) => n.tags.length === 0);
      } else if (quickSubFilter === 'has_voice') {
        list = list.filter(
          (n) => Boolean(n.raw_transcript || n.audio_drive_id || localAudioNoteIds.has(n.id))
        );
      } else if (quickSubFilter === 'today') {
        const todayKey = formatLocalDateKey(new Date().toISOString());
        list = list.filter((n) => formatLocalDateKey(n.created_at) === todayKey);
      }
    }

    if (selectedDateKey) {
      list = list.filter((n) => formatLocalDateKey(n.created_at) === selectedDateKey);
    }

    if (selectedTag) {
      list = list.filter((n) => n.tags.includes(selectedTag));
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      if (semanticMode && semanticMatches) {
        list = list
          .filter((n) => Boolean(semanticMatches[n.id]))
          .sort(
            (a, b) => (semanticMatches[b.id]?.score || 0) - (semanticMatches[a.id]?.score || 0)
          );
      } else {
        list = list.filter((n) => {
          const haystack = [
            n.content,
            n.raw_transcript,
            n.tags.join(' '),
            n.topic_meta.hook_idea,
            n.topic_meta.video_angle,
          ]
            .join('\n')
            .toLowerCase();
          return haystack.includes(q);
        });
      }
    }

    return list;
  }, [
    allNotes,
    activeTab,
    selectedStatus,
    quickSubFilter,
    selectedDateKey,
    selectedTag,
    searchQuery,
    semanticMode,
    semanticMatches,
    localAudioNoteIds,
  ]);

  const handleJumpToNote = (noteId: string) => {
    handleSelectAllNotes('none');
    setSearchOpen(false);
    setSearchQuery('');
    setSemanticMode(false);
    setRandomNoteId(null);
    setHighlightedNoteId(noteId);

    window.setTimeout(() => {
      const el = document.getElementById(`card-${noteId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);

    window.setTimeout(() => {
      setHighlightedNoteId((curr) => (curr === noteId ? null : curr));
    }, 2800);
  };

  const hasActiveFilterChip = Boolean(
    selectedTag || selectedDateKey || quickSubFilter !== 'none'
  );

  return (
    <div className="min-h-screen bg-[#F7F7F7] text-[#262626]">
      {/* 极简单行顶栏：左菜单 · 中标题 · 右搜索 */}
      <TopBar
        title={headerTitle}
        activeTab={activeTab}
        totalCount={allNotes.length}
        dailyCount={dailyNotes.length}
        topicCount={topicNotes.length}
        searchOpen={searchOpen}
        onOpenSearch={() => setSearchOpen(true)}
        onCloseSearch={() => {
          setSearchOpen(false);
          setSearchQuery('');
          setSemanticMode(false);
          setSemanticMatches(null);
        }}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        semanticMode={semanticMode}
        onToggleSemanticMode={() => {
          const next = !semanticMode;
          if (next && !settings.geminiApiKey.trim()) {
            showToast('请先在设置中填写 Gemini API Key 以开启语义搜', 'error');
            setSettingsOpen(true);
            return;
          }
          setSemanticMode(next);
          if (!next) setSemanticMatches(null);
        }}
        semanticLoading={semanticLoading}
        onTriggerSemanticSearch={() => executeSemanticSearch(searchQuery)}
        onOpenSidebar={() => setSidebarOpen(true)}
        onSelectAll={() => handleSelectAllNotes('none')}
        onSelectDaily={handleSelectDaily}
        onSelectTopics={() => handleSelectTopics('all')}
      />

      {/* 顶部三枚轻盈快捷白胶囊（对齐 flomo：AI 洞察 / 选题灵感 / 随机漫步） */}
      {!searchOpen && (
        <div className="mx-auto max-w-[640px] px-4 pt-1 pb-2">
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => setAssistantOpen(true)}
              className="relative flex items-center justify-center gap-1.5 rounded-2xl bg-white py-2.5 px-2 text-[13.5px] font-medium text-[#333333] shadow-[0_1px_4px_rgba(0,0,0,0.03)] transition hover:bg-white/80 active:scale-[0.98]"
            >
              <CircleDot className="h-[15px] w-[15px] text-[#333333]" />
              <span>AI 洞察</span>
              {Boolean(settings.geminiApiKey.trim()) && (
                <span className="absolute right-3 top-2.5 h-1.5 w-1.5 rounded-full bg-[#30CF79]" />
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                activeTab === 'topic_idea'
                  ? handleSelectAllNotes('none')
                  : handleSelectTopics('all')
              }
              className={`flex items-center justify-center gap-1.5 rounded-2xl py-2.5 px-2 text-[13.5px] font-medium shadow-[0_1px_4px_rgba(0,0,0,0.03)] transition active:scale-[0.98] ${
                activeTab === 'topic_idea'
                  ? 'bg-[#30CF79] text-white'
                  : 'bg-white text-[#333333] hover:bg-white/80'
              }`}
            >
              <Lightbulb
                className={`h-[15px] w-[15px] ${
                  activeTab === 'topic_idea' ? 'text-white' : 'text-[#333333]'
                }`}
              />
              <span>选题灵感</span>
            </button>

            <button
              type="button"
              onClick={handleOpenRandomWalk}
              className="flex items-center justify-center gap-1.5 rounded-2xl bg-white py-2.5 px-2 text-[13.5px] font-medium text-[#333333] shadow-[0_1px_4px_rgba(0,0,0,0.03)] transition hover:bg-white/80 active:scale-[0.98]"
            >
              <Footprints className="h-[15px] w-[15px] text-[#333333]" />
              <span>随机漫步</span>
            </button>
          </div>
        </div>
      )}

      {/* 选题状态轻量筛选条（仅在「选题灵感」视图展示） */}
      {activeTab === 'topic_idea' && (
        <div className="mx-auto max-w-[640px] px-4 pb-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setSelectedStatus('all')}
              className={`shrink-0 rounded-full px-3 py-1 text-[12.5px] font-medium transition ${
                selectedStatus === 'all'
                  ? 'bg-[#262626] text-white'
                  : 'bg-white text-[#666666] shadow-[0_1px_3px_rgba(0,0,0,0.03)]'
              }`}
            >
              全部 {statusCounts.all}
            </button>
            {TOPIC_STATUS_ORDER.map((st) => {
              const cfg = TOPIC_STATUS_CONFIG[st];
              const active = selectedStatus === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setSelectedStatus(st)}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition ${
                    active
                      ? 'bg-[#262626] text-white'
                      : 'bg-white text-[#666666] shadow-[0_1px_3px_rgba(0,0,0,0.03)]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-[#30CF79]' : cfg.dotClass}`}
                  />
                  <span>{cfg.label}</span>
                  <span className="opacity-65">{statusCounts[st]}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 当前激活的侧边栏筛选提示（有筛选时才出现，平时零占位） */}
      {hasActiveFilterChip && (
        <div className="mx-auto max-w-[640px] px-4 pb-2">
          <div className="flex flex-wrap items-center gap-2">
            {selectedTag && (
              <button
                type="button"
                onClick={() => setSelectedTag(null)}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[12.5px] font-medium text-[#4E75C9] shadow-[0_1px_3px_rgba(0,0,0,0.04)]"
              >
                <span>{selectedTag}</span>
                <X className="h-3 w-3 text-[#9A9A9A]" />
              </button>
            )}
            {selectedDateKey && (
              <button
                type="button"
                onClick={() => setSelectedDateKey(null)}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[12.5px] font-medium text-[#333333] shadow-[0_1px_3px_rgba(0,0,0,0.04)]"
              >
                <span>{selectedDateKey}</span>
                <X className="h-3 w-3 text-[#9A9A9A]" />
              </button>
            )}
            {quickSubFilter !== 'none' && (
              <button
                type="button"
                onClick={() => setQuickSubFilter('none')}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[12.5px] font-medium text-[#333333] shadow-[0_1px_3px_rgba(0,0,0,0.04)]"
              >
                <span>{SUB_FILTER_LABELS[quickSubFilter]}</span>
                <X className="h-3 w-3 text-[#9A9A9A]" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 语义搜索状态条 */}
      {semanticMode && searchQuery.trim() && (
        <div className="mx-auto max-w-[640px] px-4 pb-2">
          <div className="flex items-center justify-between rounded-2xl bg-white px-3.5 py-2 text-[12.5px] text-[#1F8A50] shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
            <span className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-[#30CF79]" />
              {semanticLoading
                ? '正在计算语义相似度…'
                : `语义联想找到 ${filteredNotes.length} 条相关笔记`}
            </span>
            <button
              type="button"
              onClick={() => executeSemanticSearch(searchQuery)}
              className="font-medium hover:underline"
            >
              重新匹配
            </button>
          </div>
        </div>
      )}

      {/* 极简卡片流主区域 */}
      <main className="mx-auto max-w-[640px] px-4 pt-1 pb-28 space-y-3">
        {filteredNotes.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[18px] bg-white px-6 py-16 text-center shadow-[0_1px_4px_rgba(0,0,0,0.03)]">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#F5F5F5] text-[#9A9A9A]">
              {activeTab === 'topic_idea' ? (
                <Lightbulb className="h-5 w-5" />
              ) : (
                <NotebookPen className="h-5 w-5" />
              )}
            </div>
            <p className="text-[14.5px] font-medium text-[#333333]">
              {searchQuery.trim() || hasActiveFilterChip || selectedStatus !== 'all'
                ? '没有找到匹配的笔记'
                : activeTab === 'topic_idea'
                ? '还没有选题灵感'
                : activeTab === 'daily'
                ? '还没有日常随记'
                : '记下你的第一条闪念'}
            </p>
            <p className="mt-1 text-[12.5px] text-[#9A9A9A]">
              {searchQuery.trim() || hasActiveFilterChip
                ? '清空筛选条件，或打开右上角搜索试试「语义」联想'
                : '点击下方悬浮条打字，或按住右侧麦克风说话'}
            </p>
          </div>
        ) : (
          filteredNotes.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              settings={settings}
              aiStatus={aiStatusMap[note.id]}
              semanticScore={semanticMode ? semanticMatches?.[note.id]?.score : undefined}
              semanticReason={semanticMode ? semanticMatches?.[note.id]?.reason : undefined}
              highlightQuery={!semanticMode ? searchQuery : undefined}
              highlighted={highlightedNoteId === note.id}
              onTagClick={(tag) => setSelectedTag((prev) => (prev === tag ? null : tag))}
              onOpenDetail={(n) => setDetailNoteId(n.id)}
              onShareNote={(n) => setShareNote(n)}
              onUpdateNote={handleUpdateNote}
              onMoveNoteType={handleMoveNoteType}
              onDeleteNote={handleDeleteNote}
              onReanalyzeNote={handleReanalyzeNote}
            />
          ))
        )}
      </main>

      {/* 底部极简悬浮录入胶囊 */}
      <BottomComposer
        mode={composerMode}
        onModeChange={setComposerMode}
        existingTags={existingAllTags}
        onSubmitText={handleSubmitText}
        onSubmitAudio={handleSubmitAudio}
        onNotify={showToast}
      />

      {/* 左侧 flomo 风格导航与热力图抽屉 */}
      <SidebarDrawer
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        notes={allNotes}
        dailyCount={dailyNotes.length}
        tagCounts={allTagCounts}
        activeTab={activeTab}
        quickSubFilter={quickSubFilter}
        selectedTag={selectedTag}
        selectedDateKey={selectedDateKey}
        selectedStatus={selectedStatus}
        statusCounts={statusCounts}
        syncState={syncState}
        driveConfigured={isDriveConfigured(settings)}
        onSelectAllNotes={handleSelectAllNotes}
        onSelectDaily={handleSelectDaily}
        onSelectTopics={handleSelectTopics}
        onSelectTag={(tag) => {
          setActiveTab('all');
          setQuickSubFilter('none');
          setSelectedDateKey(null);
          setSelectedTag((prev) => (prev === tag ? null : tag));
        }}
        onSelectDateKey={(dateKey) => {
          setActiveTab('all');
          setQuickSubFilter('none');
          setSelectedTag(null);
          setSelectedDateKey(dateKey);
        }}
        onOpenAssistant={() => setAssistantOpen(true)}
        onOpenRandomWalk={handleOpenRandomWalk}
        onSyncNow={() => void handleSyncNow(false, false)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* 随机漫步轻盈回看弹窗 */}
      {randomNote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/25 backdrop-blur-[2px]"
            onClick={() => setRandomNoteId(null)}
          />
          <div className="relative z-10 w-full max-w-[520px] space-y-3">
            <div className="flex items-center justify-between px-1 text-white">
              <span className="flex items-center gap-1.5 text-[14px] font-medium">
                <Footprints className="h-4 w-4" />
                随机漫步
              </span>
              <button
                type="button"
                onClick={() => setRandomNoteId(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <NoteCard
              note={randomNote}
              settings={settings}
              aiStatus={aiStatusMap[randomNote.id]}
              onTagClick={(tag) => {
                setRandomNoteId(null);
                setSelectedTag(tag);
              }}
              onOpenDetail={(n) => setDetailNoteId(n.id)}
              onShareNote={(n) => setShareNote(n)}
              onUpdateNote={handleUpdateNote}
              onMoveNoteType={handleMoveNoteType}
              onDeleteNote={handleDeleteNote}
              onReanalyzeNote={handleReanalyzeNote}
            />

            <div className="flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={handleOpenRandomWalk}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-[13.5px] font-medium text-[#262626] shadow-md transition active:scale-95"
              >
                <RefreshCw className="h-3.5 w-3.5 text-[#30CF79]" />
                换一条
              </button>
              <button
                type="button"
                onClick={() => handleJumpToNote(randomNote.id)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#30CF79] px-5 py-2 text-[13.5px] font-medium text-white shadow-md transition active:scale-95"
              >
                定位到列表
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 二级全屏阅读与编辑页（双击卡片或点「阅读 / 编辑」进入） */}
      <NoteDetailSheet
        note={detailNote}
        settings={settings}
        existingTags={existingAllTags}
        onClose={() => setDetailNoteId(null)}
        onSaveNote={handleSaveDetailNote}
        onShareNote={(n) => setShareNote(n)}
        onDeleteNote={handleDeleteNote}
        onReanalyzeNote={handleReanalyzeNote}
        onNotify={showToast}
      />

      {/* 极简笔记分享卡片弹窗（支持微信 / 系统分享 / 存图 / 纯文字） */}
      <ShareNoteModal
        note={shareNote}
        onClose={() => setShareNote(null)}
        onNotify={showToast}
      />

      {/* AI 洞察抽屉 */}
      <AiAssistantDrawer
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        notes={allNotes}
        settings={settings}
        onOpenSettings={() => setSettingsOpen(true)}
        onJumpToNote={handleJumpToNote}
      />

      {/* 设置抽屉 */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSaveSettings={handleSaveSettings}
        onSyncNow={(forceBackup) => handleSyncNow(forceBackup, false)}
        onBatchEmbedMissing={handleBatchEmbedMissing}
        missingEmbeddingCount={missingEmbeddingCount}
        totalNotesCount={allNotes.length}
        onNotify={showToast}
      />

      {/* 极简轻提示 Toast */}
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 top-16 z-[60] flex justify-center px-4">
          <div
            className={`rounded-full px-4 py-2 text-[12.5px] font-medium shadow-lg backdrop-blur-md ${
              toast.tone === 'error'
                ? 'bg-rose-500/95 text-white'
                : 'bg-[#1D1D1F]/90 text-white'
            }`}
          >
            {toast.text}
          </div>
        </div>
      )}
    </div>
  );
};
export default App;
