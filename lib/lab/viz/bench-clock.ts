/**
 * THE ONE CLOCK OF THE VISUALIZE TAB: MAKE, then PLAY (Visualize plan,
 * step 1). Client-safe; no React.
 *
 * MAKE counts ComfyUI's compute milliseconds, from `execution_start` to the
 * end of the prompt, shown compressed by a factor that is always on screen.
 * It advances by TIME, never by frame: a 120 Hz display must show the same
 * moment after one second as a 60 Hz one (the logs page's Glass Box decays
 * per frame and runs twice as fast at 120 Hz; this does not). A long gap (a
 * hidden tab) advances at most `MAX_STEP_MS` of wall time, so returning to
 * the page never jumps past the whole make.
 *
 * PLAY counts film frames. With a video attached it is the video's own clock:
 * each presented frame's `mediaTime` (requestVideoFrameCallback), or
 * `currentTime` on a browser without it. With no video it advances at the
 * film's fps.
 *
 * HOLDS. Inside a hold (see `developHolds`) MAKE runs slower than its
 * compression, so a moment too short to see gets a least SHOWN time; outside
 * the holds the compression is exactly `compression`. The fine time says the
 * rate in force (`rate`), whether a hold is on (`held`), and the SHOWN
 * milliseconds so far (`displayMs`), which is what a depiction's motion runs on.
 *
 * React reads only the COARSE snapshot through useSyncExternalStore
 * (`subscribe` / `getSnapshot`), which changes on a regime, a play or pause,
 * a beat or a whole second; canvases read the fine time every animation frame
 * through `onFrame`, so nothing re-renders per frame.
 */

export type BenchRegime = "make" | "play";

export interface BenchClockCoarse {
  readonly regime: BenchRegime;
  readonly playing: boolean;
  /** Index of the MAKE beat the time is in (-1 in PLAY or with no marks). */
  readonly beat: number;
  /** Whole seconds: of compute in MAKE, of film in PLAY. */
  readonly second: number;
}

export interface BenchClockFine {
  readonly regime: BenchRegime;
  readonly playing: boolean;
  readonly computeMs: number;
  /** The film frame (0-based), whole. */
  readonly frame: number;
  readonly makeTotalMs: number;
  readonly frames: number;
  readonly fps: number;
  /** Compute ms per shown ms outside the holds: MAKE's one compression. */
  readonly compression: number;
  /** Compute ms per shown ms now: the compression, or less inside a hold (PLAY: the compression). */
  readonly rate: number;
  /** True while MAKE is inside a hold and runs slower than its compression. */
  readonly held: boolean;
  /** Shown milliseconds of MAKE up to this moment (all of MAKE in PLAY). */
  readonly displayMs: number;
  /** Shown milliseconds of the whole of MAKE, holds included. */
  readonly makeDisplayMs: number;
}

/** An interval of MAKE (compute ms) that gets at least `minDisplayMs` of shown time. */
export interface BenchClockHold {
  readonly startMs: number;
  readonly endMs: number;
  readonly minDisplayMs: number;
}

export interface BenchClockVideo {
  currentTime: number;
  paused: boolean;
  play(): Promise<void> | void;
  pause(): void;
  requestVideoFrameCallback?: (callback: (now: number, metadata: { mediaTime: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
}

export interface BenchClockOptions {
  readonly makeTotalMs: number;
  /** How long MAKE takes on screen; the compression is makeTotalMs / makeDisplayMs, never below 1. */
  readonly makeDisplayMs: number;
  readonly frames: number;
  readonly fps: number;
  /** MAKE beat start times (compute ms), for the coarse beat index. */
  readonly marks?: readonly number[];
  /** Intervals of MAKE shown slower than the compression, each for at least its least shown time. */
  readonly holds?: readonly BenchClockHold[];
  readonly now?: () => number;
  readonly requestFrame?: (callback: (time: number) => void) => number;
  readonly cancelFrame?: (handle: number) => void;
}

export const BENCH_CLOCK_MAX_STEP_MS = 100;

type Listener = () => void;
type FrameListener = (fine: BenchClockFine) => void;

export class BenchClock {
  readonly makeTotalMs: number;
  readonly frames: number;
  readonly fps: number;
  readonly compression: number;
  private readonly marks: readonly number[];
  /** The holds that actually slow the clock: sorted, clipped to MAKE, each with its rate (compute ms per shown ms). */
  private readonly holds: readonly { readonly startMs: number; readonly endMs: number; readonly rate: number }[];
  readonly makeDisplayMs: number;
  private readonly now: () => number;
  private readonly requestFrame: (callback: (time: number) => void) => number;
  private readonly cancelFrame: (handle: number) => void;
  private regime: BenchRegime = "make";
  private playing = false;
  private computeMs = 0;
  private frameFloat = 0;
  private lastTick: number | null = null;
  private handle: number | null = null;
  private video: BenchClockVideo | null = null;
  private videoHandle: number | null = null;
  private coarse: BenchClockCoarse;
  private readonly listeners = new Set<Listener>();
  private readonly frameListeners = new Set<FrameListener>();
  private destroyed = false;

  constructor(options: BenchClockOptions) {
    this.makeTotalMs = Math.max(0, options.makeTotalMs);
    this.frames = Math.max(1, Math.round(options.frames));
    this.fps = options.fps > 0 ? options.fps : 24;
    this.compression = options.makeDisplayMs > 0 && this.makeTotalMs > 0 ? Math.max(1, this.makeTotalMs / options.makeDisplayMs) : 1;
    this.marks = [...(options.marks ?? [])].sort((left, right) => left - right);
    const holds: { startMs: number; endMs: number; rate: number }[] = [];
    for (const hold of [...(options.holds ?? [])].sort((left, right) => left.startMs - right.startMs)) {
      const startMs = Math.max(0, hold.startMs, holds.at(-1)?.endMs ?? 0);
      const endMs = Math.min(this.makeTotalMs, hold.endMs);
      if (!(endMs > startMs) || !(hold.minDisplayMs > 0)) continue;
      const rate = (endMs - startMs) / hold.minDisplayMs;
      if (rate < this.compression) holds.push({ startMs, endMs, rate });
    }
    this.holds = holds;
    this.makeDisplayMs = this.displayMsAt(this.makeTotalMs);
    this.now = options.now ?? (() => globalThis.performance?.now() ?? Date.now());
    const raf = globalThis.requestAnimationFrame?.bind(globalThis);
    const caf = globalThis.cancelAnimationFrame?.bind(globalThis);
    this.requestFrame = options.requestFrame ?? raf ?? ((callback) => setTimeout(() => callback(this.now()), 16) as unknown as number);
    this.cancelFrame = options.cancelFrame ?? caf ?? ((handle) => clearTimeout(handle as unknown as ReturnType<typeof setTimeout>));
    this.coarse = this.computeCoarse();
  }

  /* ---- React (coarse) ---- */
  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  readonly getSnapshot = (): BenchClockCoarse => this.coarse;

  /* ---- Canvases (fine, every frame) ---- */
  onFrame(listener: FrameListener): () => void {
    this.frameListeners.add(listener);
    return () => { this.frameListeners.delete(listener); };
  }

  fine(): BenchClockFine {
    const inMake = this.regime === "make";
    const rate = inMake ? this.rateAt(this.computeMs) : this.compression;
    return {
      regime: this.regime,
      playing: this.playing,
      computeMs: this.computeMs,
      frame: Math.min(this.frames - 1, Math.max(0, Math.floor(this.frameFloat + 1e-6))),
      makeTotalMs: this.makeTotalMs,
      frames: this.frames,
      fps: this.fps,
      compression: this.compression,
      rate,
      held: inMake && rate < this.compression,
      displayMs: inMake ? this.displayMsAt(this.computeMs) : this.makeDisplayMs,
      makeDisplayMs: this.makeDisplayMs,
    };
  }

  /** Compute ms per shown ms at a MAKE moment: the compression, or a hold's slower rate. */
  rateAt(computeMs: number): number {
    for (const hold of this.holds) if (computeMs >= hold.startMs && computeMs < hold.endMs) return hold.rate;
    return this.compression;
  }

  /** Shown milliseconds from the start of MAKE to a compute moment, holds included. */
  displayMsAt(computeMs: number): number {
    const ms = Math.max(0, Math.min(this.makeTotalMs, computeMs));
    let shown = ms / this.compression;
    for (const hold of this.holds) {
      const inside = Math.max(0, Math.min(ms, hold.endMs) - hold.startMs);
      shown += inside / hold.rate - inside / this.compression;
    }
    return shown;
  }

  /** The compute moment `shownMs` of shown time after `computeMs`, walking through the holds. */
  private advanceMake(computeMs: number, shownMs: number): number {
    let at = computeMs;
    let remaining = shownMs;
    for (let guard = 0; remaining > 1e-9 && at < this.makeTotalMs && guard < 64; guard += 1) {
      const rate = this.rateAt(at);
      let boundary = this.makeTotalMs;
      for (const hold of this.holds) {
        if (hold.startMs > at) { boundary = Math.min(boundary, hold.startMs); break; }
        if (hold.endMs > at) { boundary = Math.min(boundary, hold.endMs); break; }
      }
      const need = (boundary - at) / rate;
      if (need > remaining) { at += remaining * rate; remaining = 0; } else { at = boundary; remaining -= need; }
    }
    return remaining > 1e-9 ? this.makeTotalMs + 1 : at;
  }

  /* ---- Control ---- */
  play(): void {
    if (this.playing || this.destroyed) return;
    this.playing = true;
    this.lastTick = null;
    if (this.regime === "play") this.startVideo();
    this.schedule();
    this.publish();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.lastTick = null;
    if (this.handle !== null) this.cancelFrame(this.handle);
    this.handle = null;
    this.stopVideo();
    this.publish();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Jump to a MAKE moment (compute ms). */
  seekMake(ms: number): void {
    this.regime = "make";
    this.computeMs = Math.max(0, Math.min(this.makeTotalMs, ms));
    this.frameFloat = 0;
    this.stopVideo();
    if (this.video) this.video.currentTime = 0;
    this.publish();
  }

  /** Jump to a film frame. */
  seekPlay(frame: number): void {
    this.regime = "play";
    this.computeMs = this.makeTotalMs;
    this.frameFloat = Math.max(0, Math.min(this.frames - 1, Math.round(frame)));
    if (this.video) {
      this.video.currentTime = (this.frameFloat + 0.5) / this.fps;
      if (this.playing) this.startVideo();
    }
    this.publish();
  }

  /** Back to the start of MAKE: the Develop replay. */
  restart(): void {
    this.seekMake(0);
  }

  /**
   * A step: in PLAY one frame (big: one latent group, 8 frames); in MAKE one
   * second of compute (big: to the next or previous beat).
   */
  step(direction: 1 | -1, big = false): void {
    this.pause();
    if (this.regime === "play") {
      const next = this.fine().frame + direction * (big ? 8 : 1);
      if (next < 0) { this.seekMake(this.makeTotalMs); return; }
      this.seekPlay(Math.min(this.frames - 1, next));
      return;
    }
    if (big && this.marks.length > 0) {
      const current = this.computeMs;
      const target = direction > 0
        ? this.marks.find((mark) => mark > current + 1)
        : [...this.marks].reverse().find((mark) => mark < current - 1);
      if (target === undefined) {
        if (direction > 0) this.seekPlay(0);
        else this.seekMake(0);
        return;
      }
      this.seekMake(target);
      return;
    }
    const next = this.computeMs + direction * 1000;
    if (next > this.makeTotalMs) this.seekPlay(0);
    else this.seekMake(next);
  }

  /** The PLAY driver: the video element whose own clock PLAY follows. */
  attachVideo(video: BenchClockVideo | null): void {
    this.stopVideo();
    this.video = video;
    if (video && this.regime === "play") {
      video.currentTime = (this.frameFloat + 0.5) / this.fps;
      if (this.playing) this.startVideo();
    }
  }

  /**
   * Advance by the wall time since the last tick. Called from the animation
   * frame loop; exported so a test drives the clock without a browser.
   */
  tick(nowMs: number = this.now()): void {
    if (!this.playing) { this.lastTick = nowMs; return; }
    const dt = this.lastTick === null ? 0 : Math.min(BENCH_CLOCK_MAX_STEP_MS, Math.max(0, nowMs - this.lastTick));
    this.lastTick = nowMs;
    if (this.regime === "make") {
      this.computeMs = this.advanceMake(this.computeMs, dt);
      if (this.computeMs >= this.makeTotalMs) {
        this.computeMs = this.makeTotalMs;
        this.regime = "play";
        this.frameFloat = 0;
        if (this.video) {
          this.video.currentTime = 0;
          this.startVideo();
        }
      }
    } else if (this.video) {
      if (this.videoHandle === null) this.frameFloat = this.video.currentTime * this.fps;
    } else {
      this.frameFloat = (this.frameFloat + (dt / 1000) * this.fps) % this.frames;
    }
    const fine = this.fine();
    for (const listener of this.frameListeners) listener(fine);
    this.refreshCoarse();
  }

  /** Tell frame listeners to draw the current moment once (after a seek while paused, a resize). */
  redraw(): void {
    const fine = this.fine();
    for (const listener of this.frameListeners) listener(fine);
  }

  destroy(): void {
    this.destroyed = true;
    this.pause();
    this.stopVideo();
    this.listeners.clear();
    this.frameListeners.clear();
  }

  /* ---- internals ---- */
  private schedule(): void {
    if (!this.playing || this.destroyed) return;
    this.handle = this.requestFrame((time) => {
      this.handle = null;
      this.tick(typeof time === "number" ? time : this.now());
      this.schedule();
    });
  }

  private startVideo(): void {
    const video = this.video;
    if (!video) return;
    if (video.paused) void Promise.resolve(video.play()).catch(() => undefined);
    if (video.requestVideoFrameCallback && this.videoHandle === null) {
      const onFrame = (_now: number, metadata: { mediaTime: number }) => {
        this.frameFloat = metadata.mediaTime * this.fps;
        this.videoHandle = this.playing && this.regime === "play" && video.requestVideoFrameCallback
          ? video.requestVideoFrameCallback(onFrame)
          : null;
      };
      this.videoHandle = video.requestVideoFrameCallback(onFrame);
    }
  }

  private stopVideo(): void {
    const video = this.video;
    if (!video) return;
    if (this.videoHandle !== null) video.cancelVideoFrameCallback?.(this.videoHandle);
    this.videoHandle = null;
    if (!video.paused) video.pause();
  }

  private computeCoarse(): BenchClockCoarse {
    let beat = -1;
    if (this.regime === "make") {
      for (let index = 0; index < this.marks.length; index += 1) if (this.computeMs >= this.marks[index]) beat = index;
    }
    const second = this.regime === "make" ? Math.floor(this.computeMs / 1000) : Math.floor(this.fine().frame / this.fps);
    return { regime: this.regime, playing: this.playing, beat, second };
  }

  private refreshCoarse(): void {
    const next = this.computeCoarse();
    const current = this.coarse;
    if (next.regime === current.regime && next.playing === current.playing && next.beat === current.beat && next.second === current.second) return;
    this.coarse = next;
    for (const listener of this.listeners) listener();
  }

  private publish(): void {
    this.refreshCoarse();
    this.redraw();
  }
}

/** A moment as the deep link names it: `make:123.4` (compute seconds) or `play:57` (frame). */
export type BenchMoment = { readonly regime: "make"; readonly seconds: number } | { readonly regime: "play"; readonly frame: number };

export function parseBenchMoment(value: unknown): BenchMoment | null {
  if (typeof value !== "string") return null;
  const make = /^make:(\d+(?:\.\d+)?)$/.exec(value.trim());
  if (make) return { regime: "make", seconds: Number(make[1]) };
  const play = /^play:(\d+)$/.exec(value.trim());
  if (play) return { regime: "play", frame: Number(play[1]) };
  return null;
}

export function formatBenchMoment(fine: Pick<BenchClockFine, "regime" | "computeMs" | "frame">): string {
  return fine.regime === "make" ? `make:${(fine.computeMs / 1000).toFixed(1)}` : `play:${fine.frame}`;
}

export function seekToMoment(clock: BenchClock, moment: BenchMoment): void {
  if (moment.regime === "make") clock.seekMake(moment.seconds * 1000);
  else clock.seekPlay(moment.frame);
}
