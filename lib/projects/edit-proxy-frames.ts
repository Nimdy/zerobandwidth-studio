import { editMediaUrl, editProxyDecodeRun, readEditProxy, type EditProxyTrack } from "@/lib/projects/edit-media";

/**
 * DECODING AROUND THE PLAYHEAD WITH WEBCODECS (P6, spec §4.7). Where the browser has a `VideoDecoder` that takes the
 * proxy's H.264, the monitor reads the proxy's bytes once, finds every frame in its sample table (`readEditProxy`), and
 * decodes a whole second (one keyframe and the frames after it) at a time into pictures it keeps around the playhead. A
 * paused frame, a skim or a REVERSE shuttle then draws the exact native frame from memory instead of asking a <video>
 * element to seek, which is what made J step and stall. Forward playback keeps the <video> elements, which play the
 * sound in step. Where any of this is missing, or a proxy will not decode, the monitor falls back to <video> as before.
 *
 * Bounded: one decode per source at a time, the newest request wins, and at most `LIMIT` pictures are kept (the oldest
 * are closed first), about 80 MB at the proxy's 960×540.
 */
type DecoderLike = {
  configure(config: unknown): void; decode(chunk: unknown): void; flush(): Promise<void>; close(): void;
};
type FrameLike = { timestamp: number; close(): void };
interface Source {
  readonly projectId: string;
  state: "loading" | "ready" | "failed";
  track: EditProxyTrack | null;
  bytes: Uint8Array | null;
  config: Record<string, unknown> | null;
  running: Promise<void> | null;
  next: number | null;
}
const LIMIT = 40;
const sources = new Map<string, Source>();
const pictures = new Map<string, ImageBitmap>();
const listeners = new Set<() => void>();

/** True where WebCodecs can be tried at all (the proxy's own codec is checked when it loads). */
export function editProxyFramesSupported(): boolean {
  const scope = globalThis as unknown as Record<string, unknown>;
  return typeof window !== "undefined" && typeof scope.VideoDecoder === "function" && typeof scope.EncodedVideoChunk === "function" && typeof scope.createImageBitmap === "function";
}
/** Hear when new pictures arrive (to redraw). */
export function onEditProxyFrames(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }
const notify = () => { for (const listener of [...listeners]) listener(); };

/** The decoded picture of this source's native frame, if it is in memory. */
export function editProxyFrame(sha256: string, frame: number): ImageBitmap | null {
  const key = `${sha256}:${frame}`, picture = pictures.get(key);
  if (!picture) return null;
  pictures.delete(key); pictures.set(key, picture);
  return picture;
}
/** "ready" once its sample table and codec are accepted; "failed" sends the monitor back to <video> for this source. */
export function editProxyState(sha256: string): Source["state"] | "none" { return sources.get(sha256)?.state ?? "none"; }

function keep(key: string, picture: ImageBitmap) {
  pictures.get(key)?.close();
  pictures.delete(key); pictures.set(key, picture);
  while (pictures.size > LIMIT) { const [oldest, value] = pictures.entries().next().value as [string, ImageBitmap]; value.close(); pictures.delete(oldest); }
}

async function load(sha256: string, source: Source) {
  try {
    const response = await fetch(editMediaUrl(source.projectId, sha256, "proxy"), { method: "GET" });
    if (!response.ok) throw new Error(`proxy ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer()), track = readEditProxy(bytes);
    if (!track) throw new Error("unreadable proxy");
    const scope = globalThis as unknown as { VideoDecoder: { isConfigSupported(config: unknown): Promise<{ supported?: boolean }> } };
    const config = { codec: track.codec, description: track.description, codedWidth: track.width, codedHeight: track.height, optimizeForLatency: true };
    if (!(await scope.VideoDecoder.isConfigSupported(config)).supported) throw new Error("codec not supported");
    Object.assign(source, { bytes, track, config, state: "ready" });
  } catch { source.state = "failed"; }
  notify();
  if (source.state === "ready" && source.next !== null) { const frame = source.next; source.next = null; void want(source.projectId, sha256, frame); }
}

/** Decode the second that holds `frame`: its keyframe and every frame up to the next keyframe. */
async function decodeSecond(sha256: string, source: Source, frame: number) {
  const track = source.track!, run = editProxyDecodeRun(track, frame);
  if (!run) return;
  let end = run.from + 1;
  while (end < track.samples.length && !track.samples[end].key) end++;
  const scope = globalThis as unknown as { VideoDecoder: new (init: { output(frame: FrameLike): void; error(error: unknown): void }) => DecoderLike; EncodedVideoChunk: new (init: unknown) => unknown };
  const pending: Promise<void>[] = [];
  let failure: unknown = null;
  const decoder = new scope.VideoDecoder({
    output: picture => {
      const index = Math.round(picture.timestamp / 1000);
      pending.push(createImageBitmap(picture as unknown as ImageBitmapSource).then(bitmap => keep(`${sha256}:${index}`, bitmap)).finally(() => picture.close()));
    },
    error: error => { failure = error; },
  });
  try {
    decoder.configure(source.config);
    for (let n = run.from; n < end; n++) {
      const sample = track.samples[n];
      decoder.decode(new scope.EncodedVideoChunk({ type: sample.key ? "key" : "delta", timestamp: n * 1000, data: source.bytes!.subarray(sample.offset, sample.offset + sample.size) }));
    }
    await decoder.flush();
  } catch (error) { failure = error; }
  finally { try { decoder.close(); } catch { /* already closed by an error */ } }
  await Promise.allSettled(pending);
  if (failure) source.state = "failed";
  notify();
}

/**
 * Ask for a native frame of a source's proxy. Loads the proxy on first use; decodes the second that holds the frame unless
 * it is already in memory; a request made while another second decodes replaces any older waiting one.
 */
export function want(projectId: string, sha256: string, frame: number): void {
  if (!editProxyFramesSupported()) return;
  let source = sources.get(sha256);
  if (!source) {
    source = { projectId, state: "loading", track: null, bytes: null, config: null, running: null, next: frame };
    sources.set(sha256, source);
    void load(sha256, source);
    return;
  }
  if (source.state === "loading") { source.next = frame; return; }
  if (source.state !== "ready" || frame < 0 || frame >= source.track!.samples.length || pictures.has(`${sha256}:${frame}`)) return;
  if (source.running) { source.next = frame; return; }
  const ready = source;
  ready.running = decodeSecond(sha256, ready, frame).finally(() => {
    ready.running = null;
    const queued = ready.next; ready.next = null;
    if (queued !== null) want(projectId, sha256, queued);
  });
}
/** The first frame of the second before the one that holds `frame`, to decode ahead of a reverse shuttle. */
export function editProxyPreviousSecond(sha256: string, frame: number): number | null {
  const track = sources.get(sha256)?.track, run = track ? editProxyDecodeRun(track, frame) : null;
  return run && run.from > 0 ? run.from - 1 : null;
}
