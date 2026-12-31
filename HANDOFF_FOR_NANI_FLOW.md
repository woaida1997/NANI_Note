# NANI Note → NANI_flow 选题灵感库对接交接文档（Agent Handoff Spec）

> **致 `NANI_flow` 开发 Agent**：本文档为移动端闪念与选题采集端 **NANI Note**（线上地址：`https://note.niani.cyou`，仓库：`https://github.com/woaida1997/NANI_Note`）与桌面端创作工作流软件 **NANI_flow** 的数据互通规范。你可以直接基于本文档实现 `NANI_flow` 的「灵感选题板块」读取、筛选、状态流转与回写。

---

## 1. 系统分工与数据流总览

- **NANI Note（移动端 / Web PWA）**：负责零摩擦采集日常随记与视频灵感（打字 + 语音转写润色）、AI 自动打标、提炼 3 秒开头钩子（`hook_idea`）与切入点（`video_angle`）、生成 768 维语义向量，并同步至用户的个人 **Google Drive**。
- **NANI_flow（桌面端）**：作为创作者主工作台，直接从同一份 Google Drive 目录 `NANI_Note_Data/` 读取 `type === "topic_idea"` 的选题卡片进入脚本撰写/拍摄/剪辑/复盘流程，并可将状态流转与内容台账 ID（`topic_meta.status`、`topic_meta.content_id`）回写至 `notes_index.json`，实现双端实时同步。

---

## 2. Google Drive 目录结构与定位信息

### 根目录定位
- **专属文件夹名**：`NANI_Note_Data`
- **已确认目录 ID**：`1YC1j0qu3fsYGRohiVSNz_t__9nsjJVQs`
- **推荐查找逻辑**：优先使用配置中的 `folder_id`；若未配置则按 Drive API v3 查询：
  `name = 'NANI_Note_Data' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`

### 完整目录树
```text
NANI_Note_Data/
├── README_FOR_AGENT.md          # 目录结构与检索规范说明
├── agent_catalog.json           # ⚡ 推荐轻量读取：无向量的全量索引（省 ~90% 体积/Token，含摘要与归档路径）
├── notes_index.json             # ✅ 唯一权威数据源（Single Source of Truth）：严格 10 字段 JSON 数组（含 768 维向量）
├── daily/                       # 日常随记按月 Markdown 归档
│   └── YYYY-MM.md
├── topics/                      # 💡 选题灵感库按 4 个制作阶段自动生成的看板 Markdown
│   ├── 01_待拍摄_inbox.md
│   ├── 02_写脚本_scripting.md
│   ├── 03_已拍摄_filmed.md
│   └── 04_已发布_published.md
├── tags/                        # 标签反查索引
│   └── tags_index.json
├── audio/                       # 原始语音录音文件（按年月分目录）
│   └── YYYY-MM/note_YYYYMMDD_<unix_sec>.m4a  (或 .webm)
└── backups/                     # 每 24 小时自动全量快照备份
    └── notes_backup_YYYY-MM-DD_HHmm.json
```

### 不同场景下应该读哪个文件？
| 使用场景 | 推荐读取文件 | 说明 |
|---|---|---|
| `NANI_flow` 选题看板 UI 加载、状态回写、双向同步 | `notes_index.json` | 权威主表，严格 10 字段，支持 `updated_at` 冲突合并 |
| AI Agent 快速浏览选题、写脚本前检索灵感素材 | `agent_catalog.json` | 无 `embedding` 向量数组，体积小、Token 消耗低、含 `stats` 和 `archive_file` |
| AI Agent / 人工直接查看某一阶段选题 | `topics/01_待拍摄_inbox.md` 等 | 4 个阶段直接分文件，开箱即读 |
| 按标签快速反查相关灵感 | `tags/tags_index.json` | 已按 `#标签` 分组并附带预览与归档路径 |
| 播放/下载原始口述录音 | `audio_drive_id` | 通过 Drive API `files/{audio_drive_id}?alt=media` 直接拉取音频流 |

---

## 3. 核心数据 Schema（严格遵守，不可破坏）

### 3.1 `notes_index.json`（顶级为 `Note[]` 数组）

每条记录严格包含以下 **10 个字段**：

```json
{
  "id": "note_20261230_1767060001",
  "type": "topic_idea",
  "content": "整理后的笔记正文（语音输入时为 AI 去口水话润色版本）",
  "raw_transcript": "语音原始逐字转写文本（纯打字记录为空字符串 \"\"）",
  "audio_drive_id": "Google Drive 音频文件 ID（无录音为空字符串 \"\"）",
  "tags": ["#剪辑效率", "#短视频结构"],
  "topic_meta": {
    "status": "inbox",
    "hook_idea": "AI 提炼的短视频 3 秒开头钩子 / 标题建议",
    "video_angle": "核心切入点或观众痛点拆解",
    "content_id": ""
  },
  "embedding": [0.0123, -0.0456],
  "created_at": "2026-12-30T07:46:00.000Z",
  "updated_at": "2026-12-30T07:46:00.000Z"
}
```

### 字段语义与约束

| 字段 | 类型 | 说明与约束 |
|---|---|---|
| `id` | `string` | 主键，格式 `note_YYYYMMDD_<unix_seconds>`（若冲突带随机后缀） |
| `type` | `"daily" \| "topic_idea"` | **`NANI_flow` 选题灵感板块只过滤 `type === "topic_idea"`** |
| `content` | `string` | 展示给创作者的主正文（可能内含 `#标签`） |
| `raw_transcript` | `string` | 语音原始转写；纯文本笔记为 `""`。写脚本时可作为创作者原始口语语感参考 |
| `audio_drive_id` | `string` | Google Drive 原始音频文件 ID；无音频为 `""`。iOS Safari 录制为 `audio/mp4` (`.m4a`)，Chrome 为 `audio/webm` (`.webm`) |
| `tags` | `string[]` | 已规范化去重，每项均以 `#` 开头 |
| `topic_meta.status` | `"inbox" \| "scripting" \| "filmed" \| "published"` | 状态枚举固定 4 值：`inbox`=待拍摄、`scripting`=写脚本、`filmed`=已拍摄、`published`=已发布 |
| `topic_meta.hook_idea` | `string` | 短视频 3 秒开头钩子或标题建议 |
| `topic_meta.video_angle` | `string` | 核心切入点 / 痛点拆解 |
| `topic_meta.content_id` | `string` | **预留对接字段**：供 `NANI_flow` 绑定其内部项目 ID 或多平台内容复盘台账记录 ID |
| `embedding` | `number[]` | 768 维 `gemini-embedding-001` MRL 文本向量（可为空数组 `[]`），供本地/桌面端余弦相似度语义检索 |
| `created_at` | `string` | ISO 8601 UTC 时间戳 |
| `updated_at` | `string` | ISO 8601 UTC 时间戳，**双端同步冲突仲裁的唯一依据** |

### 3.2 `agent_catalog.json` 结构（只读轻量视图）

```json
{
  "schema": "nani_note_agent_catalog_v1",
  "generated_by": "NANI Note",
  "total_notes": 12,
  "stats": {
    "daily_count": 5,
    "topic_count": 7,
    "topics_by_status": { "inbox": 3, "scripting": 2, "filmed": 1, "published": 1 },
    "daily_months": ["2027-01", "2026-12"],
    "unique_tags": 9
  },
  "directory_map": { "...": "..." },
  "top_tags": [{ "tag": "#剪辑效率", "count": 4 }],
  "notes": [
    {
      "id": "note_20261230_1767060001",
      "type": "topic_idea",
      "created_at": "2026-12-30T07:46:00.000Z",
      "updated_at": "2026-12-30T07:46:00.000Z",
      "tags": ["#剪辑效率"],
      "summary": "前 90 字单行摘要...",
      "content": "完整正文...",
      "raw_transcript": "可选语音原文",
      "topic_meta": { "status": "scripting", "hook_idea": "...", "video_angle": "...", "content_id": "" },
      "audio_drive_id": "可选",
      "archive_file": "topics/02_写脚本_scripting.md"
    }
  ]
}
```

---

## 4. `NANI_flow` 读写与同步规范（避坑必看）

### 4.1 鉴权方式（非常重要！）
- 用户的 Google 云盘是**个人 Google 账号（Google One AI Pro 2TB My Drive）**，不是 Workspace 共享云端硬盘。
- **切勿使用 Service Account 在个人云盘新建文件**（会触发 `403 storageQuotaExceeded`，个人盘给 Service Account 的配额为 0）。
- `NANI_flow` 作为桌面端软件，请使用 **Google OAuth 2.0 桌面端应用流程（Desktop App OAuth + Refresh Token）**，申请 Scope：`https://www.googleapis.com/auth/drive`（或至少可读写 `NANI_Note_Data` 目录），这样一次登录即可长期自动刷新 Token。
- 所属 Google Cloud 项目：`gen-lang-client-0482601246`（Drive API 已启用）。

### 4.2 只读拉取选题灵感（推荐流程）
1. **快速模式（仅展示列表 / 喂给 LLM 写脚本）**：直接下载 `agent_catalog.json`，过滤 `note.type === "topic_idea"`，按 `topic_meta.status` 分组即可。
2. **完整模式（需要语义向量检索或准备回写状态）**：下载 `notes_index.json`，过滤 `type === "topic_idea"`。
3. **拉取原声录音（可选）**：当 `note.audio_drive_id` 非空时，调用：
   `GET https://www.googleapis.com/drive/v3/files/{audio_drive_id}?alt=media&supportsAllDrives=true`

### 4.3 双向写回规则（当 `NANI_flow` 修改选题状态、绑定 `content_id` 或优化钩子时）
为确保不与移动端 `NANI Note` 产生覆盖冲突，回写 `notes_index.json` **必须严格遵循以下 5 条规则**：

1. **先拉取最新远端 `notes_index.json` 再合并修改**，严禁用本地旧缓存全量覆盖远端。
2. **按 `id` 定位并保留原记录的全部 10 个字段**：切勿丢弃 `embedding`、`raw_transcript`、`audio_drive_id`、`created_at` 等字段（即使 `NANI_flow` 不展示它们）。
3. **必须更新 `updated_at` 为当前 UTC ISO 时间戳**：`NANI Note` 采用 `updated_at` Last-Write-Wins（时间戳较新者胜出）增量合并策略；若未更新 `updated_at`，移动端同步时会忽略此次修改。
4. **使用 `PATCH` 覆写原 `notes_index.json` 文件 ID**：避免在目录下创建重复的同名 `notes_index.json`。
5. **无需手动重写 `topics/*.md` 或 `agent_catalog.json`**：下次移动端同步时会自动重新生成并对齐分层目录（若 `NANI_flow` 希望即刻刷新，也可按相同结构更新，或以 `notes_index.json` 为唯一主表）。

### 4.4 参考 TypeScript 类型定义（可直接复制到 `NANI_flow`）

```ts
export type NoteType = 'daily' | 'topic_idea';
export type TopicStatus = 'inbox' | 'scripting' | 'filmed' | 'published';

export interface TopicMeta {
  status: TopicStatus;
  hook_idea: string;
  video_angle: string;
  content_id: string; // NANI_flow 可将选题与自身项目/复盘台账 ID 绑定
}

export interface NaniNoteItem {
  id: string;
  type: NoteType;
  content: string;
  raw_transcript: string;
  audio_drive_id: string;
  tags: string[];
  topic_meta: TopicMeta;
  embedding: number[]; // 768 维 gemini-embedding-001 向量（可能为空数组）
  created_at: string;  // ISO 8601 UTC
  updated_at: string;  // ISO 8601 UTC（冲突合并依据）
}
```

---

## 5. 推荐在 `NANI_flow` 中落地的灵感选题板块联动功能

1. **灵感收件箱（Inbox → Scripting）**：展示 `status === "inbox"` 的选题卡片，显示 `hook_idea`、`video_angle`、`tags` 及原声播放按钮；点击「开始写脚本」时自动创建 `NANI_flow` 脚本草稿，并将该条笔记的 `topic_meta.status` 更新为 `"scripting"`、`topic_meta.content_id` 写入对应项目 ID。
2. **达芬奇剪辑 & 多平台复盘台账联动**：成片导出时自动将关联 `content_id` 的选题推进至 `"filmed"`；发布并录入复盘台账后推进至 `"published"`，移动端 `NANI Note` 下次同步后会自动同步最新状态。
3. **语义关联旧灵感**：复用 `notes_index.json` 中的 768 维 `embedding`（向量模型固定为 `gemini-embedding-001`，`dimensions=768`），在写脚本时直接通过余弦相似度召回创作者历史相关的 `daily` 与 `topic_idea` 素材，无需重复向量化。
