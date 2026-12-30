import Dexie, { type EntityTable } from 'dexie';
import type { AudioBlobRecord, DeletedNoteRecord, Note } from '../types/note';
import { createNoteObject, sanitizeNoteForExport } from '../utils/noteSchema';

class NaniNoteDatabase extends Dexie {
  notes!: EntityTable<Note, 'id'>;
  audioBlobs!: EntityTable<AudioBlobRecord, 'noteId'>;
  deletedNotes!: EntityTable<DeletedNoteRecord, 'id'>;

  constructor() {
    super('NaniNoteDB');
    this.version(1).stores({
      notes: 'id, type, created_at, updated_at, *tags, topic_meta.status',
      audioBlobs: 'noteId, uploaded, createdAt',
      deletedNotes: 'id, deletedAt',
    });
  }
}

export const db = new NaniNoteDatabase();

const SEED_FLAG_KEY = 'nani_note_seeded_v1';

/**
 * 首次打开时注入 3 条演示闪念与选题，方便用户直接体验全部视图与筛选
 */
export async function ensureSeedNotes(): Promise<void> {
  if (localStorage.getItem(SEED_FLAG_KEY)) return;
  const count = await db.notes.count();
  if (count > 0) {
    localStorage.setItem(SEED_FLAG_KEY, '1');
    return;
  }

  const now = Date.now();
  const sampleNotes: Note[] = [
    createNoteObject({
      id: 'note_20261230_1767060001',
      type: 'topic_idea',
      content:
        '刚剪完一条 8 分钟长视频发现，其实前 3 秒把结果画面直接切出来，再反推制作过程，完播率能拉高一大截。可以单独做一期「剪辑黄金前 3 秒」拆解，顺便对比自己改前改后的留存曲线。 #剪辑效率 #短视频结构',
      raw_transcript:
        '嗯刚才我剪完那个八分钟视频嘛，就突然发现其实把那个成片画面直接放到前三秒，然后再倒推怎么做的，感觉完播会好很多，回头可以专门拍一期讲剪辑黄金前三秒，拿我自己改前改后的数据对比一下。',
      tags: ['#剪辑效率', '#短视频结构', '#内容复盘'],
      topic_meta: {
        status: 'scripting',
        hook_idea: '改了开头这 3 秒，我的长视频完播率直接涨了 40%？',
        video_angle: '用真实前后剪辑对比 + 留存曲线拆解「结果前置」的叙事公式，给创作者可直接套用的开头模板。',
        content_id: '',
      },
      created_at: new Date(now - 1000 * 60 * 38).toISOString(),
      updated_at: new Date(now - 1000 * 60 * 38).toISOString(),
    }),
    createNoteObject({
      id: 'note_20261229_1766980002',
      type: 'topic_idea',
      content:
        '很多人做桌面端和移动端内容同步都很割裂：路上冒出的灵感记在手机里，回到电脑前根本想不起来。把 NANI Note 的语音闪念直接同步到 Google Drive，再无缝喂给 NANI_flow 写脚本，这套个人工作流本身就超适合拍一期「创作者数字大脑」分享！ #个人工作流 #AI工具',
      tags: ['#个人工作流', '#AI工具', '#NANI_flow'],
      topic_meta: {
        status: 'inbox',
        hook_idea: '零摩擦捕获每一个爆款灵感：我的手机 + AI + Drive 创作流',
        video_angle: '痛点切入（灵感总在洗澡/通勤时溜走）→ 演示语音 10 秒落盘 → 展示 AI 自动打标与脚本衔接。',
        content_id: '',
      },
      created_at: new Date(now - 1000 * 60 * 60 * 14).toISOString(),
      updated_at: new Date(now - 1000 * 60 * 60 * 14).toISOString(),
    }),
    createNoteObject({
      id: 'note_20261228_1766900003',
      type: 'daily',
      content:
        '晚上散步时想到一句话：好的工具不是替你思考，而是把从「冒出念头」到「落盘归档」的摩擦力降到接近于零。记录越轻，创作越稳。 #生活随想 #产品思考',
      tags: ['#生活随想', '#产品思考'],
      created_at: new Date(now - 1000 * 60 * 60 * 36).toISOString(),
      updated_at: new Date(now - 1000 * 60 * 60 * 36).toISOString(),
    }),
  ];

  await db.notes.bulkPut(sampleNotes);
  localStorage.setItem(SEED_FLAG_KEY, '1');
}

export async function getAllCleanNotes(): Promise<Note[]> {
  const all = await db.notes.orderBy('created_at').reverse().toArray();
  return all
    .map((item) => sanitizeNoteForExport(item))
    .filter((item): item is Note => item !== null);
}

export async function upsertNote(note: Note): Promise<void> {
  const clean = sanitizeNoteForExport(note);
  if (!clean) return;
  await db.notes.put(clean);
  await db.deletedNotes.delete(clean.id);
}

export async function deleteNoteLocally(noteId: string): Promise<void> {
  await db.transaction('rw', db.notes, db.audioBlobs, db.deletedNotes, async () => {
    await db.notes.delete(noteId);
    await db.audioBlobs.delete(noteId);
    await db.deletedNotes.put({
      id: noteId,
      deletedAt: new Date().toISOString(),
    });
  });
}

/**
 * 增量合并（Upsert）：按 updated_at 时间戳比对，保留最新记录，同时尊重本地删除墓碑
 */
export async function mergeNotesByTimestamp(remoteRaw: unknown[]): Promise<{
  mergedNotes: Note[];
  added: number;
  updated: number;
  localNewer: number;
}> {
  const localNotes = await getAllCleanNotes();
  const deletedList = await db.deletedNotes.toArray();
  const deletedMap = new Map(deletedList.map((d) => [d.id, Date.parse(d.deletedAt) || 0]));

  const mergedMap = new Map<string, Note>();
  for (const local of localNotes) {
    mergedMap.set(local.id, local);
  }

  let added = 0;
  let updated = 0;
  let localNewer = 0;

  for (const raw of remoteRaw) {
    const remote = sanitizeNoteForExport(raw as Partial<Note>);
    if (!remote) continue;

    const remoteTime = Date.parse(remote.updated_at) || Date.parse(remote.created_at) || 0;
    const deletedAt = deletedMap.get(remote.id);

    // 如果本地在远端更新时间之后删除了该条笔记，不复活它
    if (deletedAt && deletedAt >= remoteTime) {
      continue;
    }

    const existing = mergedMap.get(remote.id);
    if (!existing) {
      mergedMap.set(remote.id, remote);
      added++;
      continue;
    }

    const localTime = Date.parse(existing.updated_at) || Date.parse(existing.created_at) || 0;
    if (remoteTime > localTime) {
      // 如果本地已有 embedding 而远端没有（比如老客户端），保留本地向量
      const keepEmbedding =
        remote.embedding.length > 0 ? remote.embedding : existing.embedding;
      mergedMap.set(remote.id, { ...remote, embedding: keepEmbedding });
      updated++;
    } else if (localTime > remoteTime) {
      localNewer++;
    }
  }

  const mergedNotes = Array.from(mergedMap.values()).sort(
    (a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0)
  );

  await db.transaction('rw', db.notes, async () => {
    await db.notes.bulkPut(mergedNotes);
  });

  return { mergedNotes, added, updated, localNewer };
}
