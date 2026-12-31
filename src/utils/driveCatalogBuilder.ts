import {
  TOPIC_STATUS_CONFIG,
  TOPIC_STATUS_ORDER,
  type Note,
  type TopicStatus,
} from '../types/note';
import { getYearMonthFolder } from './noteSchema';

export interface OrganizedDriveArtifact {
  /** 逻辑唯一键，用于缓存已同步的 fileId 与内容哈希 */
  key: string;
  /** 相对目录名：'' 表示根目录 NANI_Note_Data，否则为 'daily' | 'topics' | 'tags' */
  folder: '' | 'daily' | 'topics' | 'tags';
  fileName: string;
  mimeType: string;
  content: string;
}

const TOPIC_FILE_MAP: Record<TopicStatus, string> = {
  inbox: '01_待拍摄_inbox.md',
  scripting: '02_写脚本_scripting.md',
  filmed: '03_已拍摄_filmed.md',
  published: '04_已发布_published.md',
};

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function fastContentHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}_${input.length}`;
}

function renderDailyMonthMarkdown(ym: string, notes: Note[]): string {
  const sorted = [...notes].sort(
    (a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0)
  );
  const lines: string[] = [
    `# NANI Note 日常随记 · ${ym}`,
    '',
    `> 共 ${sorted.length} 条记录 · 由 NANI Note 自动按月归档（最新在前）`,
    '',
  ];

  for (const n of sorted) {
    lines.push(`## ${formatDateTime(n.created_at)} · \`${n.id}\``);
    if (n.tags.length > 0) {
      lines.push(`- **标签**：${n.tags.join(' ')}`);
    }
    if (n.audio_drive_id) {
      lines.push(`- **云端原声 ID**：\`${n.audio_drive_id}\``);
    }
    lines.push('');
    lines.push(n.content.trim());
    if (n.raw_transcript && n.raw_transcript.trim() !== n.content.trim()) {
      lines.push('');
      lines.push('<details>');
      lines.push('<summary>语音原始转写</summary>');
      lines.push('');
      lines.push(n.raw_transcript.trim());
      lines.push('</details>');
    }
    lines.push('');
    lines.push('---');
    lines.push('');
  }

  return lines.join('\n');
}

function renderTopicStatusMarkdown(status: TopicStatus, notes: Note[]): string {
  const cfg = TOPIC_STATUS_CONFIG[status];
  const sorted = [...notes].sort(
    (a, b) => (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0)
  );

  const lines: string[] = [
    `# 选题灵感库 · ${cfg.label} (${status})`,
    '',
    `> 共 ${sorted.length} 条选题 · 供个人查阅及 NANI_flow / AI Agent 直接读取`,
    '',
  ];

  if (sorted.length === 0) {
    lines.push('（当前阶段暂无选题）');
    lines.push('');
    return lines.join('\n');
  }

  for (const n of sorted) {
    const title = n.topic_meta.hook_idea.trim() || n.content.trim().slice(0, 36);
    lines.push(`## ${title}`);
    lines.push(`- **ID**：\`${n.id}\``);
    lines.push(`- **创建时间**：${formatDateTime(n.created_at)}`);
    lines.push(`- **更新时间**：${formatDateTime(n.updated_at)}`);
    if (n.tags.length > 0) {
      lines.push(`- **标签**：${n.tags.join(' ')}`);
    }
    if (n.topic_meta.hook_idea.trim()) {
      lines.push(`- **3秒开头钩子**：${n.topic_meta.hook_idea.trim()}`);
    }
    if (n.topic_meta.video_angle.trim()) {
      lines.push(`- **核心切入点**：${n.topic_meta.video_angle.trim()}`);
    }
    if (n.topic_meta.content_id.trim()) {
      lines.push(`- **内容台账 ID**：\`${n.topic_meta.content_id.trim()}\``);
    }
    if (n.audio_drive_id) {
      lines.push(`- **云端原声 ID**：\`${n.audio_drive_id}\``);
    }
    lines.push('');
    lines.push(n.content.trim());
    if (n.raw_transcript && n.raw_transcript.trim() !== n.content.trim()) {
      lines.push('');
      lines.push(`> 语音原文：${n.raw_transcript.trim()}`);
    }
    lines.push('');
    lines.push('---');
    lines.push('');
  }

  return lines.join('\n');
}

function buildAgentCatalogJson(notes: Note[]): string {
  const dailyNotes = notes.filter((n) => n.type === 'daily');
  const topicNotes = notes.filter((n) => n.type === 'topic_idea');

  const byStatus: Record<TopicStatus, number> = {
    inbox: 0,
    scripting: 0,
    filmed: 0,
    published: 0,
  };
  for (const n of topicNotes) {
    const st = n.topic_meta.status || 'inbox';
    byStatus[st] = (byStatus[st] || 0) + 1;
  }

  const dailyMonthSet = new Set<string>();
  const tagCounts = new Map<string, number>();
  for (const n of notes) {
    if (n.type === 'daily') dailyMonthSet.add(getYearMonthFolder(n.created_at));
    for (const tag of n.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
  }

  const topTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([tag, count]) => ({ tag, count }));

  const catalog = {
    schema: 'nani_note_agent_catalog_v1',
    generated_by: 'NANI Note',
    total_notes: notes.length,
    stats: {
      daily_count: dailyNotes.length,
      topic_count: topicNotes.length,
      topics_by_status: byStatus,
      daily_months: Array.from(dailyMonthSet).sort().reverse(),
      unique_tags: topTags.length,
    },
    directory_map: {
      readme: 'README_FOR_AGENT.md',
      full_index_with_embeddings: 'notes_index.json',
      lightweight_catalog: 'agent_catalog.json',
      daily_archive_dir: 'daily/{YYYY-MM}.md',
      topics_kanban_dir: {
        inbox: `topics/${TOPIC_FILE_MAP.inbox}`,
        scripting: `topics/${TOPIC_FILE_MAP.scripting}`,
        filmed: `topics/${TOPIC_FILE_MAP.filmed}`,
        published: `topics/${TOPIC_FILE_MAP.published}`,
      },
      tags_index: 'tags/tags_index.json',
      audio_dir: 'audio/{YYYY-MM}/{note_id}.{ext}',
      backups_dir: 'backups/notes_backup_{YYYY-MM-DD_HHmm}.json',
    },
    top_tags: topTags,
    notes: notes.map((n) => {
      const ym = getYearMonthFolder(n.created_at);
      const archivePath =
        n.type === 'topic_idea'
          ? `topics/${TOPIC_FILE_MAP[n.topic_meta.status || 'inbox']}`
          : `daily/${ym}.md`;
      return {
        id: n.id,
        type: n.type,
        created_at: n.created_at,
        updated_at: n.updated_at,
        tags: n.tags,
        summary: n.content.replace(/\s+/g, ' ').trim().slice(0, 90),
        content: n.content,
        raw_transcript: n.raw_transcript || undefined,
        topic_meta: n.type === 'topic_idea' ? n.topic_meta : undefined,
        audio_drive_id: n.audio_drive_id || undefined,
        archive_file: archivePath,
      };
    }),
  };

  return JSON.stringify(catalog, null, 2);
}

function buildTagsIndexJson(notes: Note[]): string {
  const byTag = new Map<
    string,
    Array<{
      id: string;
      type: Note['type'];
      status?: TopicStatus;
      created_at: string;
      preview: string;
      archive_file: string;
    }>
  >();

  for (const n of notes) {
    const ym = getYearMonthFolder(n.created_at);
    const archivePath =
      n.type === 'topic_idea'
        ? `topics/${TOPIC_FILE_MAP[n.topic_meta.status || 'inbox']}`
        : `daily/${ym}.md`;

    for (const tag of n.tags) {
      const list = byTag.get(tag) || [];
      list.push({
        id: n.id,
        type: n.type,
        status: n.type === 'topic_idea' ? n.topic_meta.status : undefined,
        created_at: n.created_at,
        preview: (n.topic_meta.hook_idea || n.content).replace(/\s+/g, ' ').trim().slice(0, 72),
        archive_file: archivePath,
      });
      byTag.set(tag, list);
    }
  }

  const tagsObj: Record<string, unknown> = {};
  Array.from(byTag.entries())
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh-CN'))
    .forEach(([tag, items]) => {
      tagsObj[tag] = {
        count: items.length,
        notes: items,
      };
    });

  return JSON.stringify(
    {
      schema: 'nani_note_tags_index_v1',
      total_tags: byTag.size,
      tags: tagsObj,
    },
    null,
    2
  );
}

function buildAgentReadmeMarkdown(): string {
  return `# NANI_Note_Data 目录导航（人类 & AI Agent 必读）

本目录由 **NANI Note** 自动维护，面向个人创作者查阅、桌面端 **NANI_flow** 读取，以及任意 **AI Agent** 快速定位历史资料。

## 目录结构

\`\`\`text
NANI_Note_Data/
├── README_FOR_AGENT.md          # 本说明文档
├── agent_catalog.json           # ⚡ 推荐 Agent 优先读取：无向量的轻量全量索引（省 Token、含摘要与文件路径）
├── notes_index.json             # 完整标准 10 字段 JSON（含 768 维语义向量，用于多端同步与向量检索）
├── daily/                       # 📝 日常随记（按年月归档为 Markdown）
│   └── YYYY-MM.md
├── topics/                      # 💡 选题灵感库（按制作阶段分文件归档，一眼看清拍摄进度）
│   ├── 01_待拍摄_inbox.md
│   ├── 02_写脚本_scripting.md
│   ├── 03_已拍摄_filmed.md
│   └── 04_已发布_published.md
├── tags/                        # 🏷️ 标签反查索引
│   └── tags_index.json
├── audio/                       # 🎙️ 原始语音录音（按年月归档）
│   └── YYYY-MM/note_xxx.m4a
└── backups/                     # 🛡️ 每 24 小时自动全量快照备份
\`\`\`

## AI Agent 快速检索建议

1. **找某类主题 / 总结近期灵感**：优先读取 \`agent_catalog.json\`（无向量数组，体积小、信息全）。
2. **只看待拍/写脚本的选题**：直接读取 \`topics/01_待拍摄_inbox.md\` 或 \`topics/02_写脚本_scripting.md\`。
3. **按标签查资料**：先读 \`tags/tags_index.json\` 定位标签下所有笔记 ID 和所在文件。
4. **按月份翻日常记录**：直接读取 \`daily/YYYY-MM.md\`。
5. **程序写回或同步**：所有修改请遵循 \`notes_index.json\` 的严格 10 字段 Schema，并更新 \`updated_at\`（ISO 8601 UTC 时间戳）。
`;
}

/**
 * 构建全套结构化云端归档文件列表（根目录导航 + Agent 轻目录 + 标签索引 + 选题4阶段 + 日常按月归档）
 */
export function buildOrganizedDriveArtifacts(notes: Note[]): OrganizedDriveArtifact[] {
  const artifacts: OrganizedDriveArtifact[] = [
    {
      key: 'root/README_FOR_AGENT.md',
      folder: '',
      fileName: 'README_FOR_AGENT.md',
      mimeType: 'text/markdown; charset=UTF-8',
      content: buildAgentReadmeMarkdown(),
    },
    {
      key: 'root/agent_catalog.json',
      folder: '',
      fileName: 'agent_catalog.json',
      mimeType: 'application/json; charset=UTF-8',
      content: buildAgentCatalogJson(notes),
    },
    {
      key: 'tags/tags_index.json',
      folder: 'tags',
      fileName: 'tags_index.json',
      mimeType: 'application/json; charset=UTF-8',
      content: buildTagsIndexJson(notes),
    },
  ];

  // 选题灵感库按 4 个制作阶段归档
  for (const status of TOPIC_STATUS_ORDER) {
    const group = notes.filter(
      (n) => n.type === 'topic_idea' && (n.topic_meta.status || 'inbox') === status
    );
    const fileName = TOPIC_FILE_MAP[status];
    artifacts.push({
      key: `topics/${fileName}`,
      folder: 'topics',
      fileName,
      mimeType: 'text/markdown; charset=UTF-8',
      content: renderTopicStatusMarkdown(status, group),
    });
  }

  // 日常随记按 YYYY-MM 月份归档
  const dailyByMonth = new Map<string, Note[]>();
  for (const n of notes) {
    if (n.type !== 'daily') continue;
    const ym = getYearMonthFolder(n.created_at);
    const list = dailyByMonth.get(ym) || [];
    list.push(n);
    dailyByMonth.set(ym, list);
  }

  for (const [ym, monthNotes] of Array.from(dailyByMonth.entries()).sort()) {
    const fileName = `${ym}.md`;
    artifacts.push({
      key: `daily/${fileName}`,
      folder: 'daily',
      fileName,
      mimeType: 'text/markdown; charset=UTF-8',
      content: renderDailyMonthMarkdown(ym, monthNotes),
    });
  }

  return artifacts;
}
