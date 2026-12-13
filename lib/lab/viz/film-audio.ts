/**
 * FILM MODE'S EARS: the song, or every shot's own track on its cut, played in
 * the browser (client-safe; no React).
 *
 * Nothing is mixed on the server. The song is decoded from its own file and
 * each clip's AAC track from the route that stream-copies it out of the clip,
 * both fetched with GET, and scheduled here with Web Audio. "Hear LTX's
 * soundtrack" mutes the song and starts each shot's track at its cut, at the
 * track's own speed: a clip the export retimes to fill its slot (a bridge
 * rendered 217 frames for a 225-frame slot) keeps its sound unretimed, so the
 * sound ends a little before the cut, and a clip whose slot is shorter is cut
 * off at the next cut, exactly as the picture is.
 */

export type FilmListen = "song" | "ltx";

export interface FilmTrackCut {
  readonly shotId: string;
  /** Film seconds. */
  readonly start: number;
  readonly end: number;
  /** The track's own length in seconds, as decoded. */
  readonly trackSeconds: number;
}

export interface FilmScheduledTrack {
  readonly shotId: string;
  /** Seconds from now until the track starts. */
  readonly delay: number;
  /** Seconds into the track at which it starts. */
  readonly offset: number;
  /** Seconds of the track that play: never past its own end, never past its cut. */
  readonly duration: number;
}

/** What to start, and where, when the film plays from `from` seconds with LTX's tracks. */
export function filmTrackSchedule(from: number, cuts: readonly FilmTrackCut[]): FilmScheduledTrack[] {
  const schedule: FilmScheduledTrack[] = [];
  for (const cut of cuts) {
    const playable = Math.min(cut.trackSeconds, cut.end - cut.start);
    if (!(playable > 0)) continue;
    const offset = Math.max(0, from - cut.start);
    if (offset >= playable) continue;
    schedule.push({ shotId: cut.shotId, delay: Math.max(0, cut.start - from), offset, duration: playable - offset });
  }
  return schedule;
}

interface AudioBufferLike {
  readonly duration: number;
}

interface SourceLike {
  buffer: AudioBufferLike | null;
  connect(node: unknown): unknown;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
  disconnect(): void;
}

export interface FilmAudioContextLike {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: unknown;
  resume(): Promise<void>;
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>;
  createBufferSource(): SourceLike;
}

/** A little lead so every source starts on the audio clock, not in the past. */
export const FILM_AUDIO_LEAD_SECONDS = 0.06;

export type FilmTrackState = "loading" | "ready" | "none" | "failed";

export class FilmAudioEngine {
  private context: FilmAudioContextLike | null = null;
  private song: AudioBufferLike | null = null;
  private songLoading: Promise<void> | null = null;
  private readonly tracks = new Map<string, { state: FilmTrackState; buffer: AudioBufferLike | null }>();
  private sources: SourceLike[] = [];
  private anchor: { film: number; clock: number } | null = null;

  /** The bytes: the song's file, and one clip's own track (lib/lab/viz/film-client.ts, GETs). */
  private readonly source: { song(): Promise<ArrayBuffer>; track(shotId: string): Promise<ArrayBuffer> };
  private readonly makeContext: () => FilmAudioContextLike;

  constructor(
    source: { song(): Promise<ArrayBuffer>; track(shotId: string): Promise<ArrayBuffer> },
    makeContext: () => FilmAudioContextLike = () => new (globalThis.AudioContext as unknown as new () => FilmAudioContextLike)(),
  ) {
    this.source = source;
    this.makeContext = makeContext;
  }

  private ensureContext(): FilmAudioContextLike {
    if (!this.context) this.context = this.makeContext();
    return this.context;
  }

  songReady(): boolean {
    return this.song !== null;
  }

  trackState(shotId: string): FilmTrackState | null {
    return this.tracks.get(shotId)?.state ?? null;
  }

  trackSeconds(shotId: string): number | null {
    return this.tracks.get(shotId)?.buffer?.duration ?? null;
  }

  async loadSong(): Promise<void> {
    if (this.song) return;
    if (!this.songLoading) {
      this.songLoading = (async () => {
        const context = this.ensureContext();
        this.song = await context.decodeAudioData(await this.source.song());
      })().finally(() => { this.songLoading = null; });
    }
    await this.songLoading;
  }

  /** Decode each clip's track once; a clip that answers 404 has "none", one that will not decode "failed". */
  async loadTracks(shotIds: readonly string[], onProgress?: (done: number, total: number) => void): Promise<void> {
    const context = this.ensureContext();
    let done = 0;
    const pending = shotIds.filter((shotId) => !this.tracks.has(shotId));
    await Promise.all(pending.map(async (shotId) => {
      this.tracks.set(shotId, { state: "loading", buffer: null });
      try {
        const buffer = await context.decodeAudioData(await this.source.track(shotId));
        this.tracks.set(shotId, { state: "ready", buffer });
      } catch (error) {
        this.tracks.set(shotId, { state: error instanceof Error && error.message === "404" ? "none" : "failed", buffer: null });
      }
      done += 1;
      onProgress?.(done, pending.length);
    }));
  }

  /** Start sound at film second `from`: the song, or every loaded track on its cut. */
  async start(from: number, listen: FilmListen, cuts: readonly { shotId: string; start: number; end: number }[]): Promise<void> {
    this.stop();
    const context = this.ensureContext();
    if (context.state === "suspended") await context.resume().catch(() => undefined);
    const at = context.currentTime + FILM_AUDIO_LEAD_SECONDS;
    this.anchor = { film: from, clock: at };
    if (listen === "song") {
      if (!this.song) return;
      const source = context.createBufferSource();
      source.buffer = this.song;
      source.connect(context.destination);
      if (from < this.song.duration) source.start(at, from);
      this.sources.push(source);
      return;
    }
    const schedule = filmTrackSchedule(from, cuts.flatMap((cut) => {
      const buffer = this.tracks.get(cut.shotId)?.buffer;
      return buffer ? [{ ...cut, trackSeconds: buffer.duration }] : [];
    }));
    for (const item of schedule) {
      const source = context.createBufferSource();
      source.buffer = this.tracks.get(item.shotId)!.buffer;
      source.connect(context.destination);
      source.start(at + item.delay, item.offset, item.duration);
      this.sources.push(source);
    }
  }

  stop(): void {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        /* a source that never started, or already ended */
      }
      source.disconnect();
    }
    this.sources = [];
    this.anchor = null;
  }

  /** Film seconds by the audio clock, or null when nothing is playing. */
  position(): number | null {
    if (!this.anchor || !this.context) return null;
    return this.anchor.film + Math.max(0, this.context.currentTime - this.anchor.clock);
  }
}
