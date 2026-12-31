import type { Note } from '../types/note';

export type ShareCardTheme = 'minimal' | 'warm' | 'dark';

export interface ShareCardOptions {
  theme: ShareCardTheme;
  showTags: boolean;
  showTopicMeta: boolean;
}

interface ThemePalette {
  outerBg: string;
  cardBg: string;
  cardBorder: string;
  text: string;
  muted: string;
  tagBg: string;
  tagText: string;
  metaBg: string;
  accent: string;
  divider: string;
}

const PALETTES: Record<ShareCardTheme, ThemePalette> = {
  minimal: {
    outerBg: '#F2F3F5',
    cardBg: '#FFFFFF',
    cardBorder: 'rgba(0,0,0,0.04)',
    text: '#222222',
    muted: '#9A9A9A',
    tagBg: '#F3F5F7',
    tagText: '#4E75C9',
    metaBg: '#F7F7F7',
    accent: '#30CF79',
    divider: 'rgba(0,0,0,0.06)',
  },
  warm: {
    outerBg: '#EFEAE0',
    cardBg: '#FBF9F4',
    cardBorder: 'rgba(120,100,70,0.08)',
    text: '#2C261F',
    muted: '#9B8F80',
    tagBg: '#F1ECE1',
    tagText: '#7D6344',
    metaBg: '#F3EFE6',
    accent: '#2E9E6B',
    divider: 'rgba(120,100,70,0.1)',
  },
  dark: {
    outerBg: '#101012',
    cardBg: '#1B1B1F',
    cardBorder: 'rgba(255,255,255,0.07)',
    text: '#F2F2F4',
    muted: '#8B8B94',
    tagBg: 'rgba(255,255,255,0.07)',
    tagText: '#6FE3A3',
    metaBg: 'rgba(255,255,255,0.045)',
    accent: '#30CF79',
    divider: 'rgba(255,255,255,0.08)',
  },
};

function formatShareDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * 支持中英文混排的精确换行（避免行首出现中文右标点）
 */
function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];
  const noStartPunct = /^[，。！？；：、）》」】”’.,!?;:]/;

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    let current = '';
    const chars = Array.from(para);
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const test = current + ch;
      if (ctx.measureText(test).width > maxWidth && current.length > 0) {
        if (noStartPunct.test(ch)) {
          // 将收尾标点留在当前行末尾
          lines.push(test);
          current = '';
        } else {
          lines.push(current);
          current = ch;
        }
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function loadBrandIcon(): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = '/icon-192.png';
  });
}

/**
 * 生成 1080px 超清极简分享卡片 PNG（离线 Canvas 渲染，适合直接分享到微信/朋友圈）
 */
export async function renderShareCardBlob(
  note: Note,
  options: ShareCardOptions
): Promise<{ blob: Blob; dataUrl: string }> {
  const palette = PALETTES[options.theme];
  const fontFamily =
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

  const canvasWidth = 1080;
  const outerPadX = 64;
  const outerPadY = 76;
  const cardWidth = canvasWidth - outerPadX * 2;
  const innerPadX = 72;
  const innerPadTop = 76;
  const innerPadBottom = 64;
  const contentWidth = cardWidth - innerPadX * 2;

  // 先用离屏上下文测量排版高度
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) throw new Error('浏览器不支持 Canvas 渲染');

  const bodyFont = `400 40px ${fontFamily}`;
  const bodyLineHeight = 68;
  mctx.font = bodyFont;
  const bodyLines = wrapTextLines(mctx, note.content.trim(), contentWidth);

  const includeTopic =
    options.showTopicMeta &&
    note.type === 'topic_idea' &&
    Boolean(note.topic_meta.hook_idea.trim() || note.topic_meta.video_angle.trim());

  const metaFont = `500 32px ${fontFamily}`;
  const metaSubFont = `400 30px ${fontFamily}`;
  const metaLineHeight = 50;
  const metaPadX = 36;
  const metaPadY = 32;

  let hookLines: string[] = [];
  let angleLines: string[] = [];
  let metaBoxHeight = 0;
  if (includeTopic) {
    mctx.font = metaFont;
    if (note.topic_meta.hook_idea.trim()) {
      hookLines = wrapTextLines(
        mctx,
        `钩子：${note.topic_meta.hook_idea.trim()}`,
        contentWidth - metaPadX * 2
      );
    }
    mctx.font = metaSubFont;
    if (note.topic_meta.video_angle.trim()) {
      angleLines = wrapTextLines(
        mctx,
        `切入：${note.topic_meta.video_angle.trim()}`,
        contentWidth - metaPadX * 2
      );
    }
    const totalMetaLines = hookLines.length + angleLines.length;
    const gapBetween = hookLines.length > 0 && angleLines.length > 0 ? 16 : 0;
    metaBoxHeight = metaPadY * 2 + totalMetaLines * metaLineHeight + gapBetween;
  }

  // 计算标签换行布局
  const visibleTags = options.showTags ? note.tags.slice(0, 6) : [];
  const tagFont = `500 28px ${fontFamily}`;
  mctx.font = tagFont;
  const tagRows: Array<Array<{ text: string; width: number }>> = [];
  if (visibleTags.length > 0) {
    let row: Array<{ text: string; width: number }> = [];
    let rowW = 0;
    for (const tag of visibleTags) {
      const w = Math.ceil(mctx.measureText(tag).width) + 34;
      if (row.length > 0 && rowW + 14 + w > contentWidth) {
        tagRows.push(row);
        row = [{ text: tag, width: w }];
        rowW = w;
      } else {
        row.push({ text: tag, width: w });
        rowW += (row.length > 1 ? 14 : 0) + w;
      }
    }
    if (row.length > 0) tagRows.push(row);
  }

  const headerHeight = 46;
  const afterHeaderGap = 42;
  const bodyHeight = Math.max(1, bodyLines.length) * bodyLineHeight;
  const afterBodyToMetaGap = includeTopic ? 44 : 0;
  const afterContentToTagsGap = tagRows.length > 0 ? 40 : 0;
  const tagsHeight = tagRows.length > 0 ? tagRows.length * 52 + (tagRows.length - 1) * 14 : 0;
  const footerDividerGap = 56;
  const footerHeight = 68;

  const cardHeight =
    innerPadTop +
    headerHeight +
    afterHeaderGap +
    bodyHeight +
    afterBodyToMetaGap +
    metaBoxHeight +
    afterContentToTagsGap +
    tagsHeight +
    footerDividerGap +
    footerHeight +
    innerPadBottom;

  const canvasHeight = Math.max(920, cardHeight + outerPadY * 2);
  const actualOuterPadY = Math.round((canvasHeight - cardHeight) / 2);

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化画布');

  // 1. 背景底色
  ctx.fillStyle = palette.outerBg;
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  // 2. 卡片阴影与主体
  ctx.save();
  ctx.shadowColor =
    options.theme === 'dark' ? 'rgba(0, 0, 0, 0.45)' : 'rgba(0, 0, 0, 0.06)';
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 16;
  drawRoundedRect(ctx, outerPadX, actualOuterPadY, cardWidth, cardHeight, 44);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, outerPadX, actualOuterPadY, cardWidth, cardHeight, 44);
  ctx.strokeStyle = palette.cardBorder;
  ctx.lineWidth = 2;
  ctx.stroke();

  let cursorY = actualOuterPadY + innerPadTop;
  const leftX = outerPadX + innerPadX;

  // 3. 顶部时间 + 绿点装饰
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(leftX + 8, cursorY + 18, 7, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = `400 28px ${fontFamily}`;
  ctx.fillStyle = palette.muted;
  ctx.textBaseline = 'top';
  ctx.fillText(formatShareDate(note.created_at), leftX + 28, cursorY + 4);

  if (note.type === 'topic_idea') {
    const label = '选题灵感';
    ctx.font = `500 26px ${fontFamily}`;
    const lw = ctx.measureText(label).width;
    ctx.fillStyle = palette.muted;
    ctx.fillText(label, leftX + contentWidth - lw, cursorY + 5);
  }

  cursorY += headerHeight + afterHeaderGap;

  // 4. 正文内容
  ctx.font = bodyFont;
  ctx.fillStyle = palette.text;
  ctx.textBaseline = 'top';
  for (const line of bodyLines) {
    if (line) {
      ctx.fillText(line, leftX, cursorY);
    }
    cursorY += bodyLineHeight;
  }

  // 5. 选题结构块（可选）
  if (includeTopic) {
    cursorY += afterBodyToMetaGap;
    drawRoundedRect(ctx, leftX, cursorY, contentWidth, metaBoxHeight, 24);
    ctx.fillStyle = palette.metaBg;
    ctx.fill();

    let my = cursorY + metaPadY;
    if (hookLines.length > 0) {
      ctx.font = metaFont;
      ctx.fillStyle = palette.text;
      for (const line of hookLines) {
        ctx.fillText(line, leftX + metaPadX, my);
        my += metaLineHeight;
      }
    }
    if (angleLines.length > 0) {
      if (hookLines.length > 0) my += 16;
      ctx.font = metaSubFont;
      ctx.fillStyle = palette.muted;
      for (const line of angleLines) {
        ctx.fillText(line, leftX + metaPadX, my);
        my += metaLineHeight;
      }
    }
    cursorY += metaBoxHeight;
  }

  // 6. 标签行（可选）
  if (tagRows.length > 0) {
    cursorY += afterContentToTagsGap;
    ctx.font = tagFont;
    ctx.textBaseline = 'middle';
    for (const row of tagRows) {
      let tx = leftX;
      for (const item of row) {
        drawRoundedRect(ctx, tx, cursorY, item.width, 52, 16);
        ctx.fillStyle = palette.tagBg;
        ctx.fill();
        ctx.fillStyle = palette.tagText;
        ctx.fillText(item.text, tx + 17, cursorY + 26);
        tx += item.width + 14;
      }
      cursorY += 52 + 14;
    }
    cursorY -= 14;
  }

  // 7. 底部极简分割线 + NANI Note 品牌角标
  cursorY += footerDividerGap;
  ctx.strokeStyle = palette.divider;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(leftX, cursorY);
  ctx.lineTo(leftX + contentWidth, cursorY);
  ctx.stroke();

  cursorY += 28;
  const brandIcon = await loadBrandIcon();
  let textStartX = leftX;
  if (brandIcon) {
    ctx.save();
    drawRoundedRect(ctx, leftX, cursorY, 48, 48, 12);
    ctx.clip();
    ctx.drawImage(brandIcon, leftX, cursorY, 48, 48);
    ctx.restore();
    textStartX = leftX + 62;
  }

  ctx.textBaseline = 'middle';
  ctx.font = `600 28px ${fontFamily}`;
  ctx.fillStyle = palette.text;
  ctx.fillText('NANI Note', textStartX, cursorY + 24);

  const tagline = '记录每一个闪念';
  ctx.font = `400 24px ${fontFamily}`;
  ctx.fillStyle = palette.muted;
  const tw = ctx.measureText(tagline).width;
  ctx.fillText(tagline, leftX + contentWidth - tw, cursorY + 24);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('分享图片生成失败'));
    }, 'image/png');
  });

  return {
    blob,
    dataUrl: canvas.toDataURL('image/png'),
  };
}

/**
 * 构建适合直接粘贴/分享到微信的干净纯文本
 */
export function buildSharePlainText(
  note: Note,
  options: { showTags: boolean; showTopicMeta: boolean }
): string {
  const parts: string[] = [note.content.trim()];
  if (options.showTopicMeta && note.type === 'topic_idea') {
    const metaLines: string[] = [];
    if (note.topic_meta.hook_idea.trim()) {
      metaLines.push(`开头钩子：${note.topic_meta.hook_idea.trim()}`);
    }
    if (note.topic_meta.video_angle.trim()) {
      metaLines.push(`核心切入：${note.topic_meta.video_angle.trim()}`);
    }
    if (metaLines.length > 0) {
      parts.push(metaLines.join('\n'));
    }
  }
  if (options.showTags && note.tags.length > 0) {
    const existingInContent = note.content;
    const missing = note.tags.filter((t) => !existingInContent.includes(t));
    if (missing.length > 0) {
      parts.push(missing.join(' '));
    }
  }
  return parts.join('\n\n');
}
