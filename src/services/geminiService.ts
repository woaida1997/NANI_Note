import type { AppSettings, Note, NoteType } from '../types/note';
import { normalizeTags } from '../utils/noteSchema';

const NATIVE_GEMINI_MODELS_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface AudioAnalysisResult {
  raw_transcript: string;
  polished_content: string;
  suggested_type: NoteType;
  tags: string[];
  hook_idea: string;
  video_angle: string;
}

export interface TextAnalysisResult {
  suggested_type: NoteType;
  tags: string[];
  hook_idea: string;
  video_angle: string;
}

export interface AiReviewResult {
  markdown: string;
  referencedIds: string[];
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('音频读取失败'));
    reader.readAsDataURL(blob);
  });
}

function isOpenAiCompatibleBase(baseUrl: string): boolean {
  const trimmed = baseUrl.trim().toLowerCase();
  if (!trimmed) return false;
  return (
    trimmed.includes('/openai') ||
    trimmed.endsWith('/v1') ||
    trimmed.endsWith('/v1/') ||
    !trimmed.includes('generativelanguage.googleapis.com')
  );
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

function mimeToOpenAiAudioFormat(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('mp4') || lower.includes('m4a')) return 'mp4';
  if (lower.includes('aac')) return 'aac';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  return 'mp4';
}

function extractTextFromNativeResponse(data: unknown): string {
  const candidates = (
    data as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      }>;
    }
  )?.candidates;
  if (!candidates || !candidates.length) return '';
  const parts = candidates[0]?.content?.parts || [];
  const visibleParts = parts.filter((p) => !p.thought && typeof p.text === 'string');
  const source = visibleParts.length > 0 ? visibleParts : parts;
  return source.map((p) => p.text || '').join('\n').trim();
}

function extractTextFromOpenAiResponse(data: unknown): string {
  const choices = (
    data as { choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }> }
  )?.choices;
  if (!choices || !choices.length) return '';
  const content = choices[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content.map((c) => c.text || '').join('\n').trim();
  }
  return '';
}

function safeParseJson<T>(raw: string): T {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const jsonStr = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(jsonStr) as T;
}

async function parseErrorMessage(res: Response, fallbackPrefix: string): Promise<string> {
  const errText = await res.text().catch(() => '');
  let msg = `${fallbackPrefix} (${res.status})`;
  try {
    const parsed = JSON.parse(errText) as { error?: { message?: string } | string };
    if (typeof parsed.error === 'string') {
      msg = parsed.error;
    } else if (parsed.error?.message) {
      msg = parsed.error.message;
    }
  } catch {
    if (errText) msg += `: ${errText.slice(0, 180)}`;
  }
  return msg;
}

/**
 * 调用文本 / 多模态生成接口（自动兼容 OpenAI 兼容端点与原生 Gemini REST 端点）
 */
async function callChatCompletion(
  settings: AppSettings,
  options: {
    prompt: string;
    jsonMode?: boolean;
    temperature?: number;
    maxTokens?: number;
    audio?: { base64: string; mimeType: string };
  }
): Promise<string> {
  const apiKey = settings.geminiApiKey.trim();
  if (!apiKey) {
    throw new Error('请先在设置中填写 Gemini API Key');
  }
  const model = (settings.geminiModel || 'gemini-3.5-flash-lite').trim();
  const baseUrl = (settings.geminiBaseUrl || '').trim();
  const isGoogleHost = baseUrl.toLowerCase().includes('generativelanguage.googleapis.com');
  const useOpenAi = isOpenAiCompatibleBase(baseUrl);

  // Google 的 OpenAI 兼容层仅支持 wav/mp3，iOS Safari (audio/mp4) 和 Chrome (audio/webm)
  // 直接走原生 Gemini :generateContent inline_data，避免多余一次 400 往返上传
  if (options.audio && (!baseUrl || isGoogleHost)) {
    return callNativeGeminiGenerate(apiKey, model, options);
  }

  if (useOpenAi) {
    const endpoint = `${normalizeBaseUrl(baseUrl)}/chat/completions`;
    const userContent: unknown = options.audio
      ? [
          { type: 'text', text: options.prompt },
          {
            type: 'input_audio',
            input_audio: {
              data: options.audio.base64,
              format: mimeToOpenAiAudioFormat(options.audio.mimeType),
            },
          },
        ]
      : options.prompt;

    const payload: Record<string, unknown> = {
      model,
      messages: [{ role: 'user', content: userContent }],
      temperature: options.temperature ?? 0.3,
    };
    if (options.jsonMode) {
      payload.response_format = { type: 'json_object' };
    }
    if (options.maxTokens) {
      payload.max_tokens = options.maxTokens;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      const data = await res.json();
      return extractTextFromOpenAiResponse(data);
    }

    // 如果是音频输入且 OpenAI 兼容层不支持该音频格式，自动回退到原生 Gemini REST
    if (options.audio && baseUrl.includes('generativelanguage.googleapis.com')) {
      return callNativeGeminiGenerate(apiKey, model, options);
    }

    throw new Error(await parseErrorMessage(res, 'Gemini API 请求失败'));
  }

  return callNativeGeminiGenerate(apiKey, model, options);
}

async function callNativeGeminiGenerate(
  apiKey: string,
  model: string,
  options: {
    prompt: string;
    jsonMode?: boolean;
    temperature?: number;
    maxTokens?: number;
    audio?: { base64: string; mimeType: string };
  }
): Promise<string> {
  const url = `${NATIVE_GEMINI_MODELS_BASE}/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const parts: Array<Record<string, unknown>> = [];
  if (options.audio) {
    parts.push({
      inline_data: {
        mime_type: options.audio.mimeType.split(';')[0].trim() || 'audio/mp4',
        data: options.audio.base64,
      },
    });
  }
  parts.push({ text: options.prompt });

  const generationConfig: Record<string, unknown> = {
    temperature: options.temperature ?? 0.3,
  };
  if (options.jsonMode) {
    generationConfig.responseMimeType = 'application/json';
  }
  if (options.maxTokens) {
    generationConfig.maxOutputTokens = options.maxTokens;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig,
    }),
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Gemini API 请求失败'));
  }

  const data = await res.json();
  return extractTextFromNativeResponse(data);
}

/**
 * 测试 Gemini API 连通性
 */
export async function testGeminiConnection(settings: AppSettings): Promise<string> {
  const text = await callChatCompletion(settings, {
    prompt: '请仅回复：OK',
    temperature: 0,
    maxTokens: 16,
  });
  return text || 'OK';
}

/**
 * 多模态音频输入：直接转写 + 去口水话润色 + 自动打标 + 选题识别与结构化
 */
export async function transcribeAndAnalyzeAudio(params: {
  audioBlob: Blob;
  mimeType: string;
  existingTags: string[];
  initialType: NoteType;
  autoClassifyTopic: boolean;
  settings: AppSettings;
}): Promise<AudioAnalysisResult> {
  const { audioBlob, mimeType, existingTags, initialType, autoClassifyTopic, settings } = params;
  const base64Data = await blobToBase64(audioBlob);
  const cleanMime = mimeType.split(';')[0].trim() || 'audio/mp4';

  const tagHint =
    existingTags.length > 0
      ? `用户已有的标签库（优先从这里对齐复用，没有合适的再新建简洁标签）：${existingTags.slice(0, 40).join('、')}`
      : '用户目前暂无历史标签，请生成 2-4 个简洁中文标签（每个以 # 开头）。';

  const prompt = `你是一位极简主义个人创作者的闪念笔记助手。请听取这段语音，完成以下任务并严格按 JSON 格式返回：
1. raw_transcript：忠实、完整地逐字转写说话人的原始语音内容（保留中文口语，标点清晰）。
2. polished_content：在保留原意与说话人风格的前提下，去掉"嗯、那个、就是说"等口水词和重复停顿，整理成一段通顺、精炼、适合直接作为笔记卡片保存的正文。不要额外编造内容。
3. suggested_type：判断这条语音是否属于视频/内容创作的选题灵感。
   - 当前用户选择的模式是 "${initialType}"。
   - ${
     initialType === 'topic_idea'
       ? '用户已明确选为 topic_idea，请保持 suggested_type 为 "topic_idea"。'
       : autoClassifyTopic
       ? '如果内容包含视频点子、拍摄想法、选题切入点、脚本构思、标题灵感等创作者选题，请设为 "topic_idea"，否则设为 "daily"。'
       : '请保持 suggested_type 为 "daily"。'
   }
4. tags：生成 2 到 4 个简洁精准的标签，均以 # 开头（如 "#剪辑效率"）。${tagHint}
5. hook_idea：仅当 suggested_type 为 "topic_idea" 时，提炼一句抓人眼球的短视频前 3 秒开头钩子或爆款标题建议（25字以内）；否则返回空字符串 ""。
6. video_angle：仅当 suggested_type 为 "topic_idea" 时，用 1-2 句话提炼这条选题的核心切入点、痛点拆解或结构看点；否则返回空字符串 ""。

请严格输出合法 JSON 对象，字段必须包含：
{
  "raw_transcript": "string",
  "polished_content": "string",
  "suggested_type": "daily" | "topic_idea",
  "tags": ["#标签1", "#标签2"],
  "hook_idea": "string",
  "video_angle": "string"
}`;

  const rawText = await callChatCompletion(settings, {
    prompt,
    jsonMode: true,
    temperature: 0.3,
    audio: { base64: base64Data, mimeType: cleanMime },
  });

  const parsed = safeParseJson<Partial<AudioAnalysisResult>>(rawText);
  const suggestedType: NoteType =
    initialType === 'topic_idea'
      ? 'topic_idea'
      : autoClassifyTopic && parsed.suggested_type === 'topic_idea'
      ? 'topic_idea'
      : 'daily';

  const rawTranscript = (parsed.raw_transcript || '').trim();
  const polished = (parsed.polished_content || rawTranscript || '（未能识别到清晰语音内容）').trim();

  return {
    raw_transcript: rawTranscript,
    polished_content: polished,
    suggested_type: suggestedType,
    tags: normalizeTags(Array.isArray(parsed.tags) ? parsed.tags : []).slice(0, 4),
    hook_idea: suggestedType === 'topic_idea' ? (parsed.hook_idea || '').trim() : '',
    video_angle: suggestedType === 'topic_idea' ? (parsed.video_angle || '').trim() : '',
  };
}

/**
 * 纯文本笔记后台异步分析：自动标签 + 自动识别选题 + 选题结构化提炼
 */
export async function analyzeTextNote(params: {
  content: string;
  existingTags: string[];
  currentType: NoteType;
  autoClassifyTopic: boolean;
  settings: AppSettings;
}): Promise<TextAnalysisResult> {
  const { content, existingTags, currentType, autoClassifyTopic, settings } = params;

  const tagHint =
    existingTags.length > 0
      ? `用户已有标签库（优先对齐复用）：${existingTags.slice(0, 45).join('、')}`
      : '暂无已有标签，请生成 2-4 个简洁精准的中文标签（以 # 开头）。';

  const prompt = `你是个人创作者的闪念笔记与选题分析助手。请分析以下笔记内容，严格输出 JSON：

笔记正文：
"""
${content}
"""

要求：
1. suggested_type：
   - 当前类型是 "${currentType}"。
   - ${
     currentType === 'topic_idea'
       ? '保持为 "topic_idea"。'
       : autoClassifyTopic
       ? '如果内容明显是在记录视频/自媒体拍摄点子、选题灵感、脚本构思、标题想法，返回 "topic_idea"；普通生活感悟或备忘返回 "daily"。'
       : '保持为 "daily"。'
   }
2. tags：提取 2-4 个简洁的 #标签（每个 2-6 个字，以 # 开头）。${tagHint}
3. hook_idea：若 suggested_type 为 "topic_idea"，提炼一句高点击率的短视频 3 秒开头钩子/标题建议；否则返回 ""。
4. video_angle：若 suggested_type 为 "topic_idea"，用 1-2 句话提炼核心切入点或观众痛点拆解；否则返回 ""。

返回 JSON 格式：
{
  "suggested_type": "daily" | "topic_idea",
  "tags": ["#标签1", "#标签2"],
  "hook_idea": "string",
  "video_angle": "string"
}`;

  const rawText = await callChatCompletion(settings, {
    prompt,
    jsonMode: true,
    temperature: 0.3,
  });

  const parsed = safeParseJson<Partial<TextAnalysisResult>>(rawText);
  const suggestedType: NoteType =
    currentType === 'topic_idea'
      ? 'topic_idea'
      : autoClassifyTopic && parsed.suggested_type === 'topic_idea'
      ? 'topic_idea'
      : 'daily';

  return {
    suggested_type: suggestedType,
    tags: normalizeTags(Array.isArray(parsed.tags) ? parsed.tags : []).slice(0, 4),
    hook_idea: suggestedType === 'topic_idea' ? (parsed.hook_idea || '').trim() : '',
    video_angle: suggestedType === 'topic_idea' ? (parsed.video_angle || '').trim() : '',
  };
}

/**
 * 生成文本向量（用于语义联想检索，兼容 OpenAI /embeddings 与原生 Gemini :embedContent）
 */
export async function generateEmbedding(
  text: string,
  settings: AppSettings
): Promise<number[]> {
  const apiKey = settings.geminiApiKey.trim();
  const cleanText = text.trim();
  if (!apiKey || !cleanText) return [];

  const primaryModel = (settings.geminiEmbeddingModel || 'gemini-embedding-001').trim();
  const fallbackModels = [primaryModel, 'gemini-embedding-001', 'text-embedding-004'].filter(
    (m, i, arr) => Boolean(m) && arr.indexOf(m) === i
  );
  const baseUrl = (settings.geminiBaseUrl || '').trim();
  const useOpenAi = isOpenAiCompatibleBase(baseUrl);

  let lastError: Error | null = null;
  for (const model of fallbackModels) {
    try {
      if (useOpenAi) {
        const endpoint = `${normalizeBaseUrl(baseUrl)}/embeddings`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            input: cleanText.slice(0, 4000),
            // 768 维 MRL 向量：保持语义精度，同时让 notes_index.json 体积缩小 4 倍
            dimensions: 768,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
          const values = data.data?.[0]?.embedding;
          if (Array.isArray(values) && values.length > 0) return values;
        } else {
          lastError = new Error(await parseErrorMessage(res, `Embedding (${model}) 失败`));
        }
      }

      // 回退或直接使用原生 Gemini :embedContent
      const url = `${NATIVE_GEMINI_MODELS_BASE}/${encodeURIComponent(
        model
      )}:embedContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          model: `models/${model}`,
          content: { parts: [{ text: cleanText.slice(0, 4000) }] },
          outputDimensionality: 768,
        }),
      });
      if (!res.ok) {
        lastError = new Error(await parseErrorMessage(res, `Embedding (${model}) 失败`));
        continue;
      }
      const data = (await res.json()) as { embedding?: { values?: number[] } };
      const values = data.embedding?.values;
      if (Array.isArray(values) && values.length > 0) {
        return values;
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  if (lastError) throw lastError;
  return [];
}

/**
 * 为笔记构建用于向量检索的综合文本
 */
export function buildNoteEmbeddingText(
  note: Pick<Note, 'content' | 'tags' | 'topic_meta' | 'raw_transcript'>
): string {
  const parts = [
    note.content,
    note.tags.join(' '),
    note.topic_meta?.hook_idea,
    note.topic_meta?.video_angle,
    note.raw_transcript && note.raw_transcript !== note.content ? note.raw_transcript : '',
  ].filter(Boolean);
  return parts.join('\n').trim();
}

/**
 * 当部分历史笔记没有向量时，利用 Gemini 进行语义联想匹配（降级兜底方案）
 */
export async function semanticSearchWithLlmFallback(
  query: string,
  notes: Note[],
  settings: AppSettings
): Promise<Array<{ id: string; score: number; reason: string }>> {
  const compact = notes.slice(0, 80).map((n) => ({
    id: n.id,
    type: n.type,
    tags: n.tags,
    content: n.content.slice(0, 220),
    hook: n.topic_meta.hook_idea,
    angle: n.topic_meta.video_angle,
  }));

  const prompt = `你是语义检索引擎。请根据用户的搜索意图，从以下笔记中找出在语义、概念或主题上最相关的笔记（即使字面关键词不完全一致）。
搜索意图：「${query}」

笔记列表：
${JSON.stringify(compact)}

请返回 JSON 对象，包含 matches 数组，按相关度从高到低排序，只保留相关度 >= 0.45 的结果（最多 15 条）：
{
  "matches": [
    { "id": "note_id", "score": 0.92, "reason": "10字以内的匹配原因" }
  ]
}`;

  const rawText = await callChatCompletion(settings, {
    prompt,
    jsonMode: true,
    temperature: 0.1,
  });

  const parsed = safeParseJson<
    Array<{ id: string; score: number; reason?: string }> | { matches?: Array<{ id: string; score: number; reason?: string }> }
  >(rawText);
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.matches) ? parsed.matches : [];
  return list
    .filter((item) => item && typeof item.id === 'string' && typeof item.score === 'number')
    .map((item) => ({
      id: item.id,
      score: Math.max(0, Math.min(1, item.score)),
      reason: item.reason || '',
    }));
}

export type ReviewPreset = 'weekly_summary' | 'find_connections' | 'topic_polish' | 'custom';

/**
 * AI 复盘助手：一键洞察高频灵感、跨笔记关联、选题打磨
 */
export async function runAiReviewAssistant(params: {
  preset: ReviewPreset;
  notes: Note[];
  customPrompt?: string;
  settings: AppSettings;
}): Promise<AiReviewResult> {
  const { preset, notes, customPrompt, settings } = params;
  if (notes.length === 0) {
    return {
      markdown: '当前还没有可分析的笔记，先随手记录几条闪念或选题吧。',
      referencedIds: [],
    };
  }

  const now = Date.now();
  const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;

  let targetNotes = notes.slice(0, 60);
  let taskInstruction = '';

  if (preset === 'weekly_summary') {
    const recent = notes.filter((n) => (Date.parse(n.created_at) || 0) >= sevenDaysAgo);
    targetNotes = (recent.length > 0 ? recent : notes).slice(0, 50);
    taskInstruction = `请对用户近期的笔记做一份精炼、有洞察力的「本周高频灵感复盘」：
1. 提炼 3 个最高频关注的核心主题或思维脉络；
2. 指出最有潜力的 1-2 个内容方向；
3. 给出下周可立即执行的 2 条具体行动建议。`;
  } else if (preset === 'find_connections') {
    targetNotes = notes.slice(0, 60);
    taskInstruction = `请像一位敏锐的内容策划一样，在用户的历史笔记中寻找「跨时间、跨场景的隐藏关联」：
1. 找出 2-3 组可以串联成系列内容或深度长视频的相似/互补笔记；
2. 说明它们之间的逻辑联系，并给出合并后的新选题角度。`;
  } else if (preset === 'topic_polish') {
    const topicNotes = notes.filter((n) => n.type === 'topic_idea');
    targetNotes = (topicNotes.length > 0 ? topicNotes : notes).slice(0, 50);
    taskInstruction = `请审视用户的选题灵感库（优先关注 status 为 inbox/scripting 的待拍选题）：
1. 选出最值得优先拍摄的 Top 3 选题并说明原因；
2. 为每条选题优化一句更有网感、更能留住观众的「3秒黄金开头钩子」；
3. 指出还可以补充哪些反差感或真实案例素材。`;
  } else {
    taskInstruction = customPrompt?.trim() || '请帮我总结这些笔记中的核心洞察和可落地的选题建议。';
  }

  const serializedNotes = targetNotes.map((n) => ({
    id: n.id,
    type: n.type,
    created_at: n.created_at.slice(0, 10),
    tags: n.tags,
    content: n.content.slice(0, 320),
    topic_meta: n.type === 'topic_idea' ? n.topic_meta : undefined,
  }));

  const prompt = `你是创作者的私人 AI 复盘搭档（服务于 NANI Note 与 NANI_flow 创作流）。
请基于用户的笔记库完成以下分析，输出清晰的中文 Markdown，并在 JSON 中列出你引用到的笔记 ID。

分析任务：
${taskInstruction}

用户笔记库（共 ${serializedNotes.length} 条）：
${JSON.stringify(serializedNotes)}

请严格返回合法 JSON：
{
  "markdown": "结构清晰、克制有洞察的中文分析内容（支持小标题和要点列表，不要冗长废话）",
  "referencedIds": ["note_id_1", "note_id_2"]
}`;

  const rawText = await callChatCompletion(settings, {
    prompt,
    jsonMode: true,
    temperature: 0.45,
  });

  const parsed = safeParseJson<Partial<AiReviewResult>>(rawText);
  const validIdSet = new Set(notes.map((n) => n.id));
  const referencedIds = Array.isArray(parsed.referencedIds)
    ? parsed.referencedIds.filter((id): id is string => typeof id === 'string' && validIdSet.has(id))
    : [];

  return {
    markdown: (parsed.markdown || rawText || '分析完成，但未返回内容。').trim(),
    referencedIds,
  };
}
