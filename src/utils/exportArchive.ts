import { TOPIC_STATUS_CONFIG, TOPIC_STATUS_ORDER, type Note } from '../types/note';
import { formatLocalDateKey, sanitizeNoteForExport } from './noteSchema';

interface ZipInputFile {
  name: string;
  content: string | Uint8Array;
}

// 预计算 CRC32 查找表
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * 纯前端零依赖构建标准 PKZIP（STORE 模式，启用 UTF-8 文件名标志 0x0800）
 * 兼容 macOS 归档实用工具、iOS「文件」App、Windows 资源管理器
 */
export function buildZipBlob(files: ZipInputFile[]): Blob {
  const encoder = new TextEncoder();
  const now = new Date();
  const { dosTime, dosDate } = toDosTimeDate(now);

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes =
      typeof file.content === 'string' ? encoder.encode(file.content) : file.content;
    const checksum = crc32(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed to extract (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // Compression method: STORE
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra length
    cv.setUint16(32, 0, true); // Comment length
    cv.setUint16(34, 0, true); // Disk number
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, 0, true); // External attrs
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralDirSize = centralParts.reduce((sum, part) => sum + part.length, 0);

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const blobParts: BlobPart[] = [...localParts, ...centralParts, eocd].map(
    (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer
  );

  return new Blob(blobParts, { type: 'application/zip' });
}

function escapeYaml(val: string): string {
  return `"${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')}"`;
}

function renderSingleNoteMarkdown(note: Note): string {
  const lines: string[] = [
    '---',
    `id: ${escapeYaml(note.id)}`,
    `type: ${escapeYaml(note.type)}`,
    `tags: [${note.tags.map(escapeYaml).join(', ')}]`,
    `created_at: ${escapeYaml(note.created_at)}`,
    `updated_at: ${escapeYaml(note.updated_at)}`,
  ];

  if (note.type === 'topic_idea') {
    lines.push(`status: ${escapeYaml(note.topic_meta.status)}`);
    if (note.topic_meta.hook_idea) {
      lines.push(`hook_idea: ${escapeYaml(note.topic_meta.hook_idea)}`);
    }
    if (note.topic_meta.video_angle) {
      lines.push(`video_angle: ${escapeYaml(note.topic_meta.video_angle)}`);
    }
  }
  if (note.audio_drive_id) {
    lines.push(`audio_drive_id: ${escapeYaml(note.audio_drive_id)}`);
  }

  lines.push('---', '', note.content, '');

  if (note.type === 'topic_idea') {
    const statusLabel = TOPIC_STATUS_CONFIG[note.topic_meta.status]?.label || note.topic_meta.status;
    lines.push('## 💡 选题结构', '');
    lines.push(`- **状态**：${statusLabel} (\`${note.topic_meta.status}\`)`);
    if (note.topic_meta.hook_idea) {
      lines.push(`- **3秒钩子 / 标题**：${note.topic_meta.hook_idea}`);
    }
    if (note.topic_meta.video_angle) {
      lines.push(`- **核心切入点**：${note.topic_meta.video_angle}`);
    }
    lines.push('');
  }

  if (note.raw_transcript) {
    lines.push('## 🎙️ 语音原始转写', '', `> ${note.raw_transcript}`, '');
  }

  return lines.join('\n');
}

function renderAllNotesMarkdown(notes: Note[]): string {
  const lines: string[] = [
    '# NANI Note 全量随记汇总',
    '',
    `> 导出时间：${new Date().toLocaleString('zh-CN')} · 共 ${notes.length} 条记录`,
    '',
  ];

  for (const note of notes) {
    const dateStr = note.created_at.replace('T', ' ').slice(0, 16);
    const typeLabel = note.type === 'topic_idea' ? '💡 选题灵感' : '📝 日常随记';
    lines.push(`## ${dateStr} · ${typeLabel}`, '');
    if (note.tags.length > 0) {
      lines.push(`标签：${note.tags.map((t) => `\`${t}\``).join(' ')}`, '');
    }
    lines.push(note.content, '');
    if (note.type === 'topic_idea') {
      const st = TOPIC_STATUS_CONFIG[note.topic_meta.status]?.label || note.topic_meta.status;
      lines.push(`- **选题状态**：${st}`);
      if (note.topic_meta.hook_idea) lines.push(`- **开头钩子**：${note.topic_meta.hook_idea}`);
      if (note.topic_meta.video_angle) lines.push(`- **核心切入**：${note.topic_meta.video_angle}`);
      lines.push('');
    }
    if (note.raw_transcript) {
      lines.push(`> 语音原文：${note.raw_transcript}`, '');
    }
    lines.push('---', '');
  }

  return lines.join('\n');
}

function renderTopicsBoardMarkdown(notes: Note[]): string {
  const topics = notes.filter((n) => n.type === 'topic_idea');
  const lines: string[] = [
    '# 💡 NANI Note 选题灵感库看板',
    '',
    `> 导出时间：${new Date().toLocaleString('zh-CN')} · 共 ${topics.length} 条选题`,
    '',
  ];

  for (const status of TOPIC_STATUS_ORDER) {
    const cfg = TOPIC_STATUS_CONFIG[status];
    const items = topics.filter((n) => n.topic_meta.status === status);
    lines.push(`## ${cfg.label} (${status}) — ${items.length} 条`, '');
    if (items.length === 0) {
      lines.push('_暂无选题_', '');
      continue;
    }
    for (const item of items) {
      const title = item.topic_meta.hook_idea || item.content.slice(0, 36);
      lines.push(`### ${title}`, '');
      lines.push(`- **ID**：\`${item.id}\``);
      lines.push(`- **记录时间**：${item.created_at.slice(0, 10)}`);
      if (item.tags.length > 0) lines.push(`- **标签**：${item.tags.join(' ')}`);
      if (item.topic_meta.video_angle) lines.push(`- **切入点**：${item.topic_meta.video_angle}`);
      lines.push('', item.content, '');
    }
  }

  return lines.join('\n');
}

/**
 * 构建全量 Markdown + NANI_flow 标准 JSON 压缩包 (.zip)
 */
export function buildFullExportZip(rawNotes: Note[]): {
  blob: Blob;
  fileName: string;
  count: number;
} {
  const cleanNotes = rawNotes
    .map((n) => sanitizeNoteForExport(n))
    .filter((n): n is Note => n !== null);

  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(
    now.getMinutes()
  ).padStart(2, '0')}`;

  const files: ZipInputFile[] = [
    {
      name: 'notes_index.json',
      content: JSON.stringify(cleanNotes, null, 2),
    },
    {
      name: 'all_notes.md',
      content: renderAllNotesMarkdown(cleanNotes),
    },
    {
      name: 'topics_board.md',
      content: renderTopicsBoardMarkdown(cleanNotes),
    },
    {
      name: 'README.md',
      content: [
        '# NANI Note 全量备份包',
        '',
        `- 导出时间：${now.toISOString()}`,
        `- 笔记总数：${cleanNotes.length}`,
        `- 选题灵感数：${cleanNotes.filter((n) => n.type === 'topic_idea').length}`,
        '',
        '## 文件说明',
        '- `notes_index.json`：严格符合 NANI_flow 互通 Schema 的全量 JSON 数据',
        '- `all_notes.md`：按时间倒序汇总的全部笔记 Markdown',
        '- `topics_board.md`：按拍摄状态分组的选题灵感看板 Markdown',
        '- `notes/*.md`：每条笔记独立的 Markdown 文件（含 YAML Frontmatter，可直接导入 Obsidian / Notion）',
        '',
      ].join('\n'),
    },
  ];

  for (const note of cleanNotes) {
    const dayKey = formatLocalDateKey(note.created_at) || 'unknown-date';
    files.push({
      name: `notes/${dayKey}_${note.id}.md`,
      content: renderSingleNoteMarkdown(note),
    });
  }

  return {
    blob: buildZipBlob(files),
    fileName: `NANI_Note_Export_${stamp}.zip`,
    count: cleanNotes.length,
  };
}
