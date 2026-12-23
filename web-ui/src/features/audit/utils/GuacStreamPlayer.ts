import Guacamole, { type Display } from 'guacamole-common-js';

/** 关键帧快照最小字符间隔（64 KiB） */
const KEYFRAME_CHAR_INTERVAL = 65_536;
/** 关键帧快照最小时间间隔（5 秒） */
const KEYFRAME_TIME_INTERVAL_MS = 5_000;
/** 单次 rAF 时间步长上限（ms）：防止后台缓冲/切标签导致主线程抖动后出现“瞬间快进追帧” */
const MAX_FRAME_DELTA_MS = 100;
/** 长距离 seek 分批重放时的主线程让出预算（ms） */
const SEEK_YIELD_BUDGET_MS = 12;

interface RecordingFrame {
  timestamp: number;
  raw: string;
  keyframe: boolean;
  clientState: string | null;
}

class PlaybackTunnel extends Guacamole.Tunnel {
  connect(): void {
    // 只读回放隧道无需建立网络连接
  }

  disconnect(): void {
    // 只读回放隧道无需断开网络连接
  }

  sendMessage(): void {
    // 只读回放隧道无需上行指令
  }

  receiveInstruction(opcode: string, args: string[]): void {
    this.oninstruction?.(opcode, args);
  }
}

export interface GuacStreamPlayerCallbacks {
  onProgress?: (bufferedMs: number, frameCount: number) => void;
  onLoad?: (totalMs: number) => void;
  onTimeUpdate?: (positionMs: number) => void;
  onPlayStateChange?: (playing: boolean) => void;
  onError?: (message: string) => void;
}

/**
 * 基于官方 Guacamole.Client / Guacamole.Parser 构建的单时钟、可调倍速流式 RDP 录像播放引擎。
 *
 * 相比 guacamole-common-js 内置 SessionRecording：
 * 1. 支持实时无缝倍速切换（0.5x / 1x / 1.5x / 2x / 4x）；
 * 2. 单一 rAF 时钟源单调推进，彻底杜绝双时钟互抢引起的进度条抖动与回跳；
 * 3. 单步时间增量钳制（<= 100ms），彻底杜绝主线程抖动后的“追帧快进”错觉；
 * 4. 按帧同步存储指令文本，第 0 帧到达即刻可播，无需等待 256 KiB Blob 刷盘。
 */
export class GuacStreamPlayer {
  private readonly tunnel = new PlaybackTunnel();
  private readonly client: InstanceType<typeof Guacamole.Client>;
  private readonly ingestParser = new Guacamole.Parser();
  private readonly replayParser = new Guacamole.Parser();
  private readonly callbacks: GuacStreamPlayerCallbacks;

  private frames: RecordingFrame[] = [];
  private pendingInstructions = '';
  private lastKeyframeIndex = -1;
  private charsSinceKeyframe = 0;

  private currentFrame = -1;
  private currentPosition = 0;
  private playbackRate = 1;
  private playing = false;
  private fullyLoaded = false;
  private disposed = false;

  private rafId = 0;
  private lastTickWallMs = 0;
  private seekToken = 0;

  constructor(callbacks: GuacStreamPlayerCallbacks = {}) {
    this.callbacks = callbacks;
    this.client = new Guacamole.Client(this.tunnel);

    this.replayParser.oninstruction = (opcode, args) => {
      this.tunnel.receiveInstruction(opcode, args);
    };

    this.ingestParser.oninstruction = (opcode, args) => {
      if (this.disposed) return;

      let encoded = `${opcode.length}.${opcode}`;
      for (const arg of args) {
        encoded += `,${arg.length}.${arg}`;
      }
      encoded += ';';
      this.pendingInstructions += encoded;
      this.charsSinceKeyframe += encoded.length;

      if (opcode === 'sync') {
        const timestamp = Number.parseInt(args[0] ?? '0', 10);
        if (!Number.isFinite(timestamp)) {
          this.pendingInstructions = '';
          return;
        }
        const isFirst = this.frames.length === 0;
        const lastKf = this.lastKeyframeIndex >= 0 ? this.frames[this.lastKeyframeIndex] : undefined;
        const lastKfTimestamp = lastKf ? lastKf.timestamp : 0;
        const isKeyframe =
          isFirst ||
          (this.charsSinceKeyframe >= KEYFRAME_CHAR_INTERVAL &&
            timestamp - lastKfTimestamp >= KEYFRAME_TIME_INTERVAL_MS);

        this.frames.push({
          timestamp,
          raw: this.pendingInstructions,
          keyframe: isKeyframe,
          clientState: null,
        });
        this.pendingInstructions = '';
        if (isKeyframe) {
          this.lastKeyframeIndex = this.frames.length - 1;
          this.charsSinceKeyframe = 0;
        }

        this.callbacks.onProgress?.(this.getBufferedDuration(), this.frames.length);
      }
    };
  }

  getDisplay(): Display {
    return this.client.getDisplay();
  }

  /** 增量喂入流式文本分片 */
  appendChunk(chunk: string): void {
    if (this.disposed || !chunk) return;
    this.ingestParser.receive(chunk);
  }

  /** 标记流式下载完成 */
  finishStream(): void {
    if (this.disposed) return;
    this.fullyLoaded = true;
    this.callbacks.onLoad?.(this.getBufferedDuration());
  }

  getBufferedDuration(): number {
    const first = this.frames[0];
    const last = this.frames[this.frames.length - 1];
    if (!first || !last) return 0;
    return Math.max(0, last.timestamp - first.timestamp);
  }

  getPosition(): number {
    return this.currentPosition;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getPlaybackRate(): number {
    return this.playbackRate;
  }

  setPlaybackRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) return;
    this.playbackRate = rate;
  }

  play(): void {
    if (this.disposed || this.frames.length === 0) return;
    const buffered = this.getBufferedDuration();
    if (this.fullyLoaded && buffered > 0 && this.currentPosition >= buffered) {
      void this.seek(0, true);
      return;
    }
    if (this.playing) return;

    this.playing = true;
    this.lastTickWallMs = performance.now();
    this.callbacks.onPlayStateChange?.(true);

    // 首次开播立刻渲染第 0 帧，确保画面瞬间呈现
    if (this.currentFrame < 0 && this.frames.length > 0) {
      this.replayFrameSync(0);
    }
    this.scheduleNextTick();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    if (this.rafId) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.callbacks.onPlayStateChange?.(false);
  }

  /** 跳转到指定毫秒位置（支持播放中或暂停中拖拽，异步分批重放防卡顿） */
  async seek(targetMs: number, resumeAfterSeek?: boolean): Promise<void> {
    if (this.disposed || this.frames.length === 0) return;

    const shouldResume = resumeAfterSeek ?? this.playing;
    if (this.playing) {
      this.pause();
    }

    const token = ++this.seekToken;
    const buffered = this.getBufferedDuration();
    const clampedPos = Math.max(0, Math.min(buffered, targetMs));
    const targetIndex = this.findFrameIndex(clampedPos);

    // 从 targetIndex 往回找最近的已缓存关键帧（或当前已渲染帧）
    let startIndex = targetIndex;
    let restoredState: string | null = null;
    for (; startIndex >= 0; startIndex -= 1) {
      if (startIndex === this.currentFrame) {
        break;
      }
      const candidate = this.frames[startIndex];
      if (candidate?.clientState) {
        restoredState = candidate.clientState;
        break;
      }
    }

    if (restoredState !== null) {
      try {
        this.client.importState(JSON.parse(restoredState));
        this.currentFrame = startIndex;
      } catch {
        this.currentFrame = -1;
      }
    } else if (startIndex !== this.currentFrame) {
      // 目标早于当前帧且尚未缓存更早关键帧时，从第 0 帧重新顺序重放
      this.currentFrame = -1;
    }

    let sliceStart = performance.now();
    while (this.currentFrame < targetIndex) {
      if (this.disposed || token !== this.seekToken) return;
      this.replayFrameSync(this.currentFrame + 1);
      if (performance.now() - sliceStart >= SEEK_YIELD_BUDGET_MS) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        if (this.disposed || token !== this.seekToken) return;
        sliceStart = performance.now();
      }
    }

    this.currentPosition = clampedPos;
    this.lastTickWallMs = performance.now();
    this.callbacks.onTimeUpdate?.(clampedPos);

    if (shouldResume && !this.disposed && token === this.seekToken) {
      this.play();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.seekToken += 1;
    this.pause();
    this.frames = [];
    this.pendingInstructions = '';
  }

  private toRelativeTimestamp(absTimestamp: number): number {
    const first = this.frames[0];
    if (!first) return 0;
    return Math.max(0, absTimestamp - first.timestamp);
  }

  private findFrameIndex(relativeMs: number): number {
    let low = 0;
    let high = this.frames.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high + 1) / 2);
      const midFrame = this.frames[mid];
      if (midFrame && this.toRelativeTimestamp(midFrame.timestamp) <= relativeMs) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    return low;
  }

  private replayFrameSync(index: number): void {
    const frame = this.frames[index];
    if (!frame) return;
    this.replayParser.receive(frame.raw);
    this.currentFrame = index;

    if (frame.keyframe && !frame.clientState) {
      this.captureKeyframeSnapshot(frame);
    }
  }

  private captureKeyframeSnapshot(frame: RecordingFrame): void {
    // 兼容 guacamole-common-js 1.6.0 上游缺陷：exportState() 内部对 0x0 缓冲层调用
    // Layer.toCanvas() -> drawImage() 时 Chrome 会抛 InvalidStateError，仅在快照调用期间局部防护
    const origDrawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function patchedDrawImage(
      this: CanvasRenderingContext2D,
      image: CanvasImageSource,
      ...rest: unknown[]
    ) {
      if (image instanceof HTMLCanvasElement && (image.width === 0 || image.height === 0)) {
        return;
      }
      return (origDrawImage as (...args: unknown[]) => void).apply(this, [image, ...rest]);
    } as typeof CanvasRenderingContext2D.prototype.drawImage;

    try {
      this.client.exportState((state) => {
        try {
          frame.clientState = JSON.stringify(state);
        } catch {
          // 忽略超大图层序列化异常，不影响正常回放
        }
      });
    } catch {
      // 忽略快照异常，后续仍可从上一关键帧顺序重放
    } finally {
      CanvasRenderingContext2D.prototype.drawImage = origDrawImage;
    }
  }

  private scheduleNextTick(): void {
    if (!this.playing || this.disposed) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = 0;
      if (!this.playing || this.disposed) return;

      const now = performance.now();
      const rawDelta = Math.max(0, now - this.lastTickWallMs);
      this.lastTickWallMs = now;

      const buffered = this.getBufferedDuration();
      const dt = Math.min(rawDelta, MAX_FRAME_DELTA_MS) * this.playbackRate;
      const nextPos = Math.min(buffered, this.currentPosition + dt);

      // 严格单调推进，绝不回跳
      if (nextPos >= this.currentPosition) {
        this.currentPosition = nextPos;
      }

      while (this.currentFrame + 1 < this.frames.length) {
        const nextFrame = this.frames[this.currentFrame + 1];
        if (!nextFrame || this.toRelativeTimestamp(nextFrame.timestamp) > this.currentPosition) {
          break;
        }
        this.replayFrameSync(this.currentFrame + 1);
      }

      this.callbacks.onTimeUpdate?.(this.currentPosition);

      if (this.fullyLoaded && this.currentPosition >= buffered) {
        this.pause();
        return;
      }

      this.scheduleNextTick();
    });
  }
}
