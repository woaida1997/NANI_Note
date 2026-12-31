import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Loader2, Share2, X } from 'lucide-react';
import type { Note } from '../types/note';
import {
  buildSharePlainText,
  renderShareCardBlob,
  type ShareCardTheme,
} from '../utils/shareCardRenderer';

interface ShareNoteModalProps {
  note: Note | null;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

const THEMES: Array<{ key: ShareCardTheme; label: string; dot: string }> = [
  { key: 'minimal', label: '极简白', dot: 'bg-white border border-black/15' },
  { key: 'warm', label: '暖纸感', dot: 'bg-[#F5EFE2] border border-amber-900/15' },
  { key: 'dark', label: '暗夜黑', dot: 'bg-[#1D1D20] border border-black/20' },
];

export const ShareNoteModal: React.FC<ShareNoteModalProps> = ({
  note,
  onClose,
  onNotify,
}) => {
  const [theme, setTheme] = useState<ShareCardTheme>('minimal');
  const [showTags, setShowTags] = useState(true);
  const [showTopicMeta, setShowTopicMeta] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [cardBlob, setCardBlob] = useState<Blob | null>(null);
  const [sharing, setSharing] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  useEffect(() => {
    if (!note) return;
    let cancelled = false;
    setRendering(true);
    renderShareCardBlob(note, { theme, showTags, showTopicMeta })
      .then(({ blob, dataUrl }) => {
        if (cancelled) return;
        setCardBlob(blob);
        setPreviewUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) onNotify('生成分享卡片失败', 'error');
      })
      .finally(() => {
        if (!cancelled) setRendering(false);
      });

    return () => {
      cancelled = true;
    };
  }, [note, theme, showTags, showTopicMeta, onNotify]);

  if (!note) return null;

  const fileName = `NANI_Note_${note.id}.png`;

  // 优先调用 iOS / 系统原生分享面板（可直接选微信好友、朋友圈或存储图像）
  const handleShareImage = async () => {
    if (!cardBlob || sharing) return;
    setSharing(true);
    try {
      const file = new File([cardBlob], fileName, { type: 'image/png' });
      const nav = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };

      if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
        await nav.share({
          files: [file],
          title: 'NANI Note 闪念卡片',
        });
        return;
      }

      // 桌面端不支持系统文件分享时，自动下载图片方便直接拖进微信
      triggerDownload(cardBlob, fileName);
      onNotify('已保存高清卡片图片，可直接发送至微信');
    } catch (err) {
      // 用户主动取消系统分享弹窗不报错误
      if (err instanceof Error && err.name === 'AbortError') return;
      triggerDownload(cardBlob, fileName);
      onNotify('已保存高清卡片图片，可直接发送至微信');
    } finally {
      setSharing(false);
    }
  };

  const handleDownloadImage = () => {
    if (!cardBlob) return;
    triggerDownload(cardBlob, fileName);
    onNotify('已保存卡片图片（iPhone 也可直接长按上方预览图存储/转发）');
  };

  const handleShareText = async () => {
    const plain = buildSharePlainText(note, { showTags, showTopicMeta });
    const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> };
    if (typeof nav.share === 'function') {
      try {
        await nav.share({ text: plain });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(plain);
      setCopiedText(true);
      onNotify('已复制文字，可直接粘贴发微信');
      setTimeout(() => setCopiedText(false), 1800);
    } catch {
      onNotify('复制失败，请手动复制', 'error');
    }
  };

  const hasTopicMeta =
    note.type === 'topic_idea' &&
    Boolean(note.topic_meta.hook_idea.trim() || note.topic_meta.video_angle.trim());

  return (
    <div className="fixed inset-0 z-[55] flex items-end justify-center sm:items-center">
      <div
        className="fixed inset-0 bg-black/35 backdrop-blur-[2px]"
        onClick={onClose}
      />

      <div className="relative z-10 flex max-h-[92dvh] w-full max-w-[460px] flex-col rounded-t-[28px] bg-[#F7F7F7] shadow-2xl sm:rounded-[28px]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <div>
            <h3 className="text-[15.5px] font-semibold text-[#262626]">分享笔记卡片</h3>
            <p className="text-[11.5px] text-[#9A9A9A]">
              可直接调起微信分享，或长按图片保存/转发
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭分享"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#666] shadow-2xs hover:bg-black/[0.04]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 卡片高清预览区 */}
        <div className="flex-1 overflow-y-auto px-5 pb-3">
          <div className="flex min-h-[260px] items-center justify-center overflow-hidden rounded-2xl bg-black/[0.04] p-2">
            {rendering && !previewUrl ? (
              <div className="flex items-center gap-2 text-xs text-[#8C8C8C]">
                <Loader2 className="h-4 w-4 animate-spin text-[#30CF79]" />
                <span>正在生成高清卡片…</span>
              </div>
            ) : previewUrl ? (
              <img
                src={previewUrl}
                alt="NANI Note 分享卡片"
                className="max-h-[46dvh] w-auto rounded-xl object-contain shadow-sm"
              />
            ) : null}
          </div>

          {/* 风格与展示开关 */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white px-3.5 py-2.5 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
            <div className="flex items-center gap-1.5">
              {THEMES.map((t) => {
                const active = theme === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTheme(t.key)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium transition ${
                      active
                        ? 'bg-[#262626] text-white'
                        : 'bg-[#F5F5F5] text-[#666666] hover:bg-[#ECECEC]'
                    }`}
                  >
                    <span className={`h-2.5 w-2.5 rounded-full ${t.dot}`} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3 text-[12px] text-[#666666]">
              {note.tags.length > 0 && (
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showTags}
                    onChange={(e) => setShowTags(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#30CF79]"
                  />
                  <span>标签</span>
                </label>
              )}
              {hasTopicMeta && (
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showTopicMeta}
                    onChange={(e) => setShowTopicMeta(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#30CF79]"
                  />
                  <span>钩子</span>
                </label>
              )}
            </div>
          </div>
        </div>

        {/* 底部操作按钮：一键发微信 / 保存图片 / 分享纯文字 */}
        <div className="space-y-2 border-t border-black/[0.05] bg-white px-5 pt-3 pb-safe rounded-b-none sm:rounded-b-[28px]">
          <button
            type="button"
            disabled={!cardBlob || rendering || sharing}
            onClick={() => void handleShareImage()}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[#30CF79] py-2.5 text-[14px] font-medium text-white shadow-[0_4px_14px_rgba(48,207,121,0.28)] transition hover:bg-[#28BC6C] active:scale-[0.99] disabled:opacity-45"
          >
            {sharing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Share2 className="h-4 w-4" />
            )}
            <span>分享卡片图片（微信 / 系统分享）</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!cardBlob || rendering}
              onClick={handleDownloadImage}
              className="flex items-center justify-center gap-1.5 rounded-full bg-[#F5F5F5] py-2 text-[13px] font-medium text-[#333333] transition hover:bg-[#EAEAEA] active:scale-[0.98] disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" />
              <span>保存图片</span>
            </button>

            <button
              type="button"
              onClick={() => void handleShareText()}
              className="flex items-center justify-center gap-1.5 rounded-full bg-[#F5F5F5] py-2 text-[13px] font-medium text-[#333333] transition hover:bg-[#EAEAEA] active:scale-[0.98]"
            >
              {copiedText ? (
                <Check className="h-3.5 w-3.5 text-[#30CF79]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copiedText ? '已复制文字' : '分享纯文字'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
