export interface RecordedAudio {
  blob: Blob;
  mimeType: string;
  durationSec: number;
}

/**
 * 自动选择兼容 iOS Safari（audio/mp4）与 Chrome/Android（audio/webm）的录音格式
 */
export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/mp4';

  const isSafari =
    /^((?!chrome|android).)*safari/i.test(navigator.userAgent) ||
    /iPad|iPhone|iPod/.test(navigator.userAgent);

  const candidates = isSafari
    ? [
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/webm;codecs=opus',
        'audio/webm',
      ]
    : [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];

  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

export class VoiceRecorderController {
  private mediaRecorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private mimeType = 'audio/mp4';
  private cancelled = false;

  async start(onLevel?: (level: number) => void): Promise<void> {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前浏览器不支持麦克风录音，请使用 HTTPS 或最新版 Safari / Chrome');
    }

    this.cancelled = false;
    this.chunks = [];
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    const selectedMime = pickSupportedAudioMimeType();
    this.mimeType = selectedMime || 'audio/mp4';

    const options: MediaRecorderOptions = selectedMime ? { mimeType: selectedMime } : {};
    this.mediaRecorder = new MediaRecorder(this.stream, options);
    this.mediaRecorder.ondataavailable = (evt) => {
      if (evt.data && evt.data.size > 0) {
        this.chunks.push(evt.data);
      }
    };

    // 实时音量波形采样
    if (onLevel) {
      try {
        const AudioContextCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioContextCtor) {
          this.audioCtx = new AudioContextCtor();
          const source = this.audioCtx.createMediaStreamSource(this.stream);
          this.analyser = this.audioCtx.createAnalyser();
          this.analyser.fftSize = 256;
          source.connect(this.analyser);
          const dataArray = new Uint8Array(this.analyser.frequencyBinCount);

          const tick = () => {
            if (!this.analyser) return;
            this.analyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
            const avg = sum / dataArray.length / 255;
            onLevel(Math.min(1, avg * 2.4));
            this.rafId = requestAnimationFrame(tick);
          };
          tick();
        }
      } catch {
        // 某些 iOS 场景下 AudioContext 可能被限制，不影响正常录音
      }
    }

    this.startedAt = Date.now();
    this.mediaRecorder.start(250);
  }

  async stop(): Promise<RecordedAudio> {
    const recorder = this.mediaRecorder;
    if (!recorder || recorder.state === 'inactive') {
      this.cleanup();
      throw new Error('录音未启动');
    }

    const durationSec = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));

    return new Promise<RecordedAudio>((resolve, reject) => {
      recorder.onstop = () => {
        const actualMime = recorder.mimeType || this.mimeType || 'audio/mp4';
        const blob = new Blob(this.chunks, { type: actualMime });
        this.cleanup();
        if (this.cancelled) {
          reject(new Error('RECORDING_CANCELLED'));
          return;
        }
        if (blob.size === 0) {
          reject(new Error('未采集到有效音频，请稍后再试'));
          return;
        }
        resolve({ blob, mimeType: actualMime, durationSec });
      };

      recorder.onerror = () => {
        this.cleanup();
        reject(new Error('录音过程中发生错误'));
      };

      recorder.stop();
    });
  }

  cancel(): void {
    this.cancelled = true;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.cleanup();
  }

  private cleanup(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }
    this.analyser = null;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.mediaRecorder = null;
    this.chunks = [];
  }
}
