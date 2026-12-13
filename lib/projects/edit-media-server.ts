import "server-only";

import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { INPUT_DIR, OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { refToPath, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { cockpitDbPath } from "@/lib/server/sqlite";
import type { EditSource } from "./edit-sequence";
import { editSequenceSourceCandidates } from "./edit-sequence-authority";
import {
  EDIT_MEDIA_KINDS, EDIT_MEDIA_VERSION, EDIT_PEAKS_PER_SECOND, EDIT_PROXY_HEIGHT, editPeakBinCount, editPeakBinStart, editPeakByte,
  editSpriteFrames, editSpriteLayout, readEditProxy, type EditMediaKind, type EditPeaks,
} from "./edit-media";
import { getProjectReadOnly } from "./store";
import { sameRef } from "./take-stack";
import { readShotTakeRuns } from "./take-stack-server";
import type { ComfyRef, Project } from "./types";

/**
 * A FROZEN SOURCE'S DERIVED MEDIA, MADE ON DEMAND (P6, spec §4.7): `GET /api/projects/[id]/edit-sequence/media?sha256=&kind=`.
 *
 * There is no job lane in this tree for CPU media work (the only CPU lane is the Director's planning pass), and this is not
 * one: no queue, no ledger row, no claim loop, no worker. It is a derived view computed in the request that asks for it,
 * as the Lab's posters are (`lib/lab/lab-poster-server.ts`), with the same bounded cost:
 *
 *  - A source one of this project's cuts froze (its SHA-256, byte length, clock and kind as the cut recorded them), or,
 *    for PEAKS ONLY and with `&shotId=`, a take of that shot no cut has frozen yet (the Film editor's A1 · Clip sound):
 *    the digest must be the one the worker recorded for one of the shot's clip Runs, and that Run's file one of the
 *    shot's takes as the source bin lists them (`editSequenceSourceCandidates`, the owner of what may enter a cut).
 *    No path, ref or file name comes from the browser.
 *  - The source file is re-hashed against that SHA-256 inside the slot, before its first decode (409 when it differs).
 *    A take's sound is the same bytes a later cut would freeze, so its cached peaks serve that cut unchanged.
 *  - One derivation per (SHA-256, kind) at a time, at most two at once, ffmpeg on two threads at nice 10, killed at its
 *    timeout; a source larger than 1 GiB is refused before a byte is read. A queued job whose every requester has gone
 *    is dropped before it reads anything. No GPU: ffmpeg's software decoders and libx264 only.
 *  - Cached by SHA-256 and recipe version beside the database (`<dir of COCKPIT_DB_PATH>/cache/edit-media`, or
 *    EDIT_MEDIA_CACHE_DIR), written to a private name and linked into place, never under ComfyUI's trees.
 *
 * The source bytes are only read. A proxy is checked frame for frame against the source's own count before it is kept.
 */

export const EDIT_MEDIA_MAX_BYTES = 1024 * 1024 * 1024;
export const EDIT_MEDIA_MAX_DERIVES = 2;
export const EDIT_MEDIA_TIMEOUT_MS: Readonly<Record<EditMediaKind, number>> = { peaks: 120_000, sprite: 60_000, proxy: 180_000 };
const SHA = /^[0-9a-f]{64}$/;
const SHOT_ID = /^[A-Za-z0-9_-]{1,200}$/;

export class EditMediaError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; this.name = "EditMediaError"; }
}

export function editMediaCacheDir(): string {
  const configured = process.env.EDIT_MEDIA_CACHE_DIR?.trim();
  const dir = path.resolve(configured || path.join(path.dirname(cockpitDbPath()), "cache", "edit-media"));
  for (const tree of [OUTPUT_DIR, INPUT_DIR]) {
    const root = path.resolve(tree);
    if (dir === root || dir.startsWith(`${root}${path.sep}`)) throw new Error(`The edit media cache may not live under ComfyUI's tree (${root}).`);
  }
  return dir;
}

/**
 * A TAKE NO CUT HAS FROZEN YET, for its peaks only: the file one of the shot's clip Runs wrote, the digest and length the
 * worker recorded for it, and that Run. Its sound is unknown until ffmpeg reads it; none is a 404, as for a frozen source.
 */
export interface EditTakeSound { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number; readonly runId: string }

/**
 * The source a cut of this project froze with these bytes: any history entry's, so an undone or older cut still plays.
 * Else, given `shotId`, that shot's take whose clip Run recorded these bytes, when the Run's file is one of the takes the
 * source bin offers for the shot; never another shot's Run, a still, or a file the bin would not let into a cut.
 */
export function editMediaSource(project: Project, sha256: string, shotId?: string | null): EditSource | EditTakeSound | null {
  for (const entry of project.editor?.history ?? []) {
    const source = entry.sequence.sources.find(row => row.sha256 === sha256);
    if (source) return source;
  }
  if (!shotId || !project.shots.some(shot => shot.id === shotId)) return null;
  const takes = editSequenceSourceCandidates(project).filter(row => row.kind === "video" && row.shotId === shotId);
  for (const run of readShotTakeRuns(project.id, shotId, 200)) {
    if (run.kind !== "clip" || run.sha256 !== sha256 || run.byteLength === null || !run.output) continue;
    const take = takes.find(row => sameRef(row.ref, run.output));
    if (take) return { ref: take.ref, sha256, byteLength: run.byteLength, runId: run.runId };
  }
  return null;
}

// ── ffmpeg, bounded ───────────────────────────────────────────────────────────

export async function editMediaFfmpeg(args: readonly string[], options: { readonly timeoutMs: number; readonly onStdout?: (chunk: Buffer) => void; readonly onStderr?: (text: string) => void }): Promise<{ stdout: Buffer; stderr: string }> {
  const bin = await resolveFfmpeg();
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    try { if (child.pid) os.setPriority(child.pid, 10); } catch { /* A platform that will not renice still decodes. */ }
    const chunks: Buffer[] = [];
    let stderr = "", settled = false;
    const finish = (error: Error | null) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolve({ stdout: Buffer.concat(chunks), stderr });
    };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new EditMediaError(502, `ffmpeg took longer than ${options.timeoutMs / 1000} s and was stopped.`)); }, options.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => { if (options.onStdout) options.onStdout(chunk); else chunks.push(chunk); });
    child.stderr.on("data", (chunk: Buffer) => { const text = chunk.toString("utf8"); options.onStderr?.(text); stderr = `${stderr}${text}`.slice(-16000); });
    child.on("error", error => {
      /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
      console.error("Starting ffmpeg for Editor media failed", error);
      finish(new EditMediaError(502, "ffmpeg could not start."));
    });
    child.on("close", code => finish(code === 0 ? null : new EditMediaError(502, `ffmpeg failed${stderr.trim() ? `: ${stderr.trim().split("\n").slice(-2).join(" ")}` : ` (exit ${code})`}`)));
  });
}

async function hashFile(file: string): Promise<{ sha256: string; byteLength: number } | null> {
  return new Promise((resolve, reject) => {
    const digest = createHash("sha256");
    let byteLength = 0;
    const stream = createReadStream(file);
    stream.on("error", (error: NodeJS.ErrnoException) => (error.code === "ENOENT" || error.code === "ENOTDIR" ? resolve(null) : reject(error)));
    stream.on("data", chunk => { byteLength += chunk.length; digest.update(chunk); });
    stream.on("end", () => resolve({ sha256: digest.digest("hex"), byteLength }));
  });
}

/**
 * PEAKS of the exact bytes: decoded as 32-bit float at the source's own rate (never resampled), folded to stereo (mono
 * is the same in both), streamed through one bin at a time so a long song is never held in memory. A file with no sound
 * stream at all is a 404 in words, not a failed decode: a take no cut has probed is asked before anyone knows.
 */
export async function deriveEditPeaks(file: string, sha256: string): Promise<EditPeaks> {
  const perSecond = EDIT_PEAKS_PER_SECOND, bins: number[] = [];
  let pending: Buffer[] = [], carry = Buffer.alloc(0), sample = 0, sampleRate = 0, bin = 0, binEnd = 0, peak = 0, banner = "";
  const flush = () => { bins.push(editPeakByte(peak)); peak = 0; bin++; binEnd = editPeakBinStart(bin + 1, sampleRate, perSecond); };
  const consume = (chunk: Buffer) => {
    const data = carry.length ? Buffer.concat([carry, chunk]) : chunk, frames = Math.floor(data.length / 8);
    for (let n = 0; n < frames; n++) {
      if (sample >= binEnd) flush();
      peak = Math.max(peak, Math.abs(data.readFloatLE(n * 8)), Math.abs(data.readFloatLE(n * 8 + 4)));
      sample++;
    }
    carry = Buffer.from(data.subarray(frames * 8));
  };
  /* The rate is ffmpeg's own reading of the input's first sound stream, printed before any sample is written. */
  const learnRate = () => {
    if (sampleRate) return;
    const rate = Number(/Stream #0:\d+[^\n]*Audio:[^\n]*?, (\d+) Hz/.exec(banner)?.[1]);
    if (!Number.isSafeInteger(rate) || rate <= 0) return;
    sampleRate = rate; binEnd = editPeakBinStart(1, sampleRate, perSecond);
    const held = pending; pending = []; for (const chunk of held) consume(chunk);
  };
  const { stderr } = await editMediaFfmpeg(["-hide_banner", "-nostdin", "-threads", "2", "-i", file, "-map", "0:a:0", "-vn", "-sn", "-dn",
    "-af", "aformat=sample_fmts=flt:channel_layouts=stereo", "-f", "f32le", "-"], {
    timeoutMs: EDIT_MEDIA_TIMEOUT_MS.peaks,
    onStderr: text => { if (!sampleRate) { banner = `${banner}${text}`.slice(-32000); learnRate(); } },
    onStdout: chunk => { if (sampleRate) consume(chunk); else pending.push(chunk); },
  }).catch((error: unknown) => {
    /* ffmpeg's own refusal of `-map 0:a:0` on a file with no sound stream ("Stream map '0:a:0' matches no streams"). */
    if (!sampleRate && /matches no streams/.test(banner)) throw new EditMediaError(404, "This source has no sound to draw.");
    throw error;
  });
  if (!sampleRate) { banner = stderr; learnRate(); }
  if (!sampleRate) throw new EditMediaError(422, "The sound has no readable sample rate.");
  if (sample > 0) flush();
  const count = editPeakBinCount(sample, sampleRate, perSecond);
  return { version: EDIT_MEDIA_VERSION, sha256, sampleRate, samples: sample, perSecond, peaks: Buffer.from(Uint8Array.from(bins.slice(0, count))).toString("base64") };
}

/** A SPRITE of every `step`-th native frame, letterboxed into 16:9 cells, as WebP. */
export async function deriveEditSprite(file: string, frameCount: number): Promise<Buffer> {
  const layout = editSpriteLayout(frameCount), cell = { width: layout.cellWidth, height: layout.cellHeight };
  const { stdout } = await editMediaFfmpeg(["-hide_banner", "-nostdin", "-loglevel", "error", "-threads", "2", "-i", file, "-map", "0:v:0", "-an", "-sn", "-dn",
    "-vf", `select=not(mod(n\\,${layout.step})),scale=${cell.width}:${cell.height}:force_original_aspect_ratio=decrease,pad=${cell.width}:${cell.height}:(ow-iw)/2:(oh-ih)/2:color=black`,
    "-fps_mode", "passthrough", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { timeoutMs: EDIT_MEDIA_TIMEOUT_MS.sprite });
  const frameBytes = cell.width * cell.height * 3, decoded = Math.floor(stdout.length / frameBytes);
  if (decoded < 1) throw new EditMediaError(502, "ffmpeg decoded no frame for the sprite.");
  const width = layout.columns * cell.width, height = layout.rows * cell.height, sprite = Buffer.alloc(width * height * 3);
  editSpriteFrames(layout).forEach((_, k) => {
    const from = Math.min(k, decoded - 1), x = (k % layout.columns) * cell.width, y = Math.floor(k / layout.columns) * cell.height;
    for (let row = 0; row < cell.height; row++) stdout.copy(sprite, ((y + row) * width + x) * 3, from * frameBytes + row * cell.width * 3, from * frameBytes + (row + 1) * cell.width * 3);
  });
  return sharp(sprite, { raw: { width, height, channels: 3 } }).webp({ quality: 74 }).toBuffer();
}

/** The proxy's ffmpeg arguments: every native frame restamped from its index, small, a keyframe every second, no B-frames. */
export function editProxyArgs(file: string, output: string, source: Pick<EditSource, "fpsNumerator" | "fpsDenominator">): string[] {
  const second = Math.max(1, Math.round(source.fpsNumerator / source.fpsDenominator));
  return ["-hide_banner", "-nostdin", "-loglevel", "error", "-n", "-threads", "2", "-i", file, "-map", "0:v:0", "-an", "-sn", "-dn",
    "-vf", `settb=${source.fpsDenominator}/${source.fpsNumerator},setpts=N,scale=-2:'min(${EDIT_PROXY_HEIGHT},ih)':flags=bilinear,format=yuv420p`,
    "-fps_mode", "passthrough", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-profile:v", "main", "-bf", "0",
    "-g", String(second), "-keyint_min", String(second), "-sc_threshold", "0", "-x264-params", "open-gop=0",
    "-video_track_timescale", String(source.fpsNumerator), "-movflags", "+faststart", "-threads", "2", output];
}
export async function deriveEditProxy(file: string, source: Pick<EditSource, "fpsNumerator" | "fpsDenominator" | "frameCount">): Promise<Buffer> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-edit-proxy-"));
  try {
    const output = path.join(directory, "proxy.mp4");
    await editMediaFfmpeg(editProxyArgs(file, output, source), { timeoutMs: EDIT_MEDIA_TIMEOUT_MS.proxy });
    const bytes = await fs.readFile(output), track = readEditProxy(bytes);
    /* One proxy frame per native frame, or no proxy: the monitor then decodes the source itself. */
    if (!track || track.samples.length !== source.frameCount) throw new EditMediaError(502, `The proxy has ${track?.samples.length ?? 0} frames where the take has ${source.frameCount}; it is not kept.`);
    return bytes;
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
}

// ── one derivation per key, two at a time ─────────────────────────────────────

interface Gate { active: number; readonly waiting: (() => void)[]; readonly inflight: Map<string, { promise: Promise<Buffer>; signals: AbortSignal[] }> }
const GATE_KEY = Symbol.for("zb.edit.media.gate");
function gate(): Gate {
  const holder = globalThis as unknown as Record<symbol, Gate | undefined>;
  holder[GATE_KEY] ??= { active: 0, waiting: [], inflight: new Map() };
  return holder[GATE_KEY]!;
}
/** Test seam: forget in-flight derivations and waiters. */
export function resetEditMediaGate(): void { (globalThis as unknown as Record<symbol, Gate | undefined>)[GATE_KEY] = undefined; }
class Abandoned extends Error {}
async function withSlot<T>(everyoneGone: () => boolean, work: () => Promise<T>): Promise<T> {
  const state = gate();
  if (state.active >= EDIT_MEDIA_MAX_DERIVES) await new Promise<void>(resolve => state.waiting.push(resolve));
  else state.active += 1;
  try {
    if (everyoneGone()) throw new Abandoned("Every request for this media has gone.");
    return await work();
  } finally {
    const next = state.waiting.shift();
    if (next) next(); else state.active -= 1;
  }
}

async function writeAtomic(file: string, bytes: Buffer): Promise<Buffer> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, bytes);
  try { await fs.link(temporary, file); return bytes; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return fs.readFile(file); throw error; }
  finally { await fs.unlink(temporary).catch(() => undefined); }
}

const EXTENSION: Readonly<Record<EditMediaKind, string>> = { peaks: "json", sprite: "webp", proxy: "mp4" };
export const EDIT_MEDIA_TYPE: Readonly<Record<EditMediaKind, string>> = { peaks: "application/json", sprite: "image/webp", proxy: "video/mp4" };

/**
 * The cached or freshly made bytes of one source's derived media: a frozen source's, or a take's peaks (`EditTakeSound`).
 * Throws EditMediaError in the words the route answers.
 */
export async function editMediaBytes(source: EditSource | EditTakeSound, kind: EditMediaKind, signal?: AbortSignal): Promise<Buffer> {
  const frozen = "frameCount" in source ? source : null;
  if (!frozen && kind !== "peaks") throw new EditMediaError(404, "A take no cut has frozen is drawn as its sound only.");
  if (kind === "peaks" && frozen && !frozen.hasAudio) throw new EditMediaError(404, "This source has no sound to draw.");
  if (kind !== "peaks" && frozen?.kind !== "video") throw new EditMediaError(404, "A sound has no pictures.");
  if (source.byteLength > EDIT_MEDIA_MAX_BYTES) throw new EditMediaError(413, "This source is larger than the 1 GiB the editor derives media from.");
  const cached = path.join(editMediaCacheDir(), source.sha256.slice(0, 2), `${source.sha256}.${EDIT_MEDIA_VERSION}.${kind}.${EXTENSION[kind]}`);
  const hit = await fs.readFile(cached).catch(() => null);
  if (hit) return hit;
  const key = `${source.sha256}\u0000${kind}`, state = gate();
  let job = state.inflight.get(key);
  if (job) { if (signal) job.signals.push(signal); }
  else {
    const signals: AbortSignal[] = signal ? [signal] : [];
    const everyoneGone = () => signals.length > 0 && signals.every(row => row.aborted);
    const promise = (async () => {
      const bytes = await withSlot(everyoneGone, async () => {
        const file = refToPath(source.ref), observed = await hashFile(file);
        if (!observed) throw new EditMediaError(410, frozen ? "The source file is gone; the cut keeps its SHA-256." : "The take's file is gone; its Run keeps its SHA-256.");
        if (observed.sha256 !== source.sha256 || observed.byteLength !== source.byteLength) {
          throw new EditMediaError(409, frozen ? "The file no longer matches the bytes the cut froze, so nothing is drawn from it." : "The file no longer matches the bytes its Run recorded, so nothing is drawn from it.");
        }
        if (kind === "peaks") return Buffer.from(JSON.stringify(await deriveEditPeaks(file, source.sha256)));
        if (kind === "sprite") return deriveEditSprite(file, frozen!.frameCount);
        return deriveEditProxy(file, frozen!);
      });
      return writeAtomic(cached, bytes);
    })().finally(() => state.inflight.delete(key));
    job = { promise, signals };
    state.inflight.set(key, job);
  }
  try { return await job.promise; }
  catch (error) {
    if (error instanceof Abandoned) throw new EditMediaError(499, error.message);
    if (error instanceof EditMediaError) throw error;
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Preparing Editor media failed", error);
    throw new EditMediaError(502, "The media could not be prepared.");
  }
}

function words(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}
function etagMatches(header: string | null, etag: string): boolean {
  return !!header && header.split(",").some(candidate => { const tag = candidate.trim().replace(/^W\//, ""); return tag === "*" || tag === etag; });
}

/**
 * `GET …/edit-sequence/media`: the bytes (a byte range of a proxy), a 304, or a refusal in words. `shotId` is read for
 * peaks only, so a digest no cut froze is never a sprite or a proxy.
 */
export async function editMediaResponse(request: Request, projectId: string): Promise<Response> {
  const url = new URL(request.url), sha256 = url.searchParams.get("sha256") ?? "", kind = url.searchParams.get("kind") as EditMediaKind;
  const shotId = url.searchParams.get("shotId");
  if (!SHA.test(sha256)) return words(400, "Name the source by its SHA-256.");
  if (!EDIT_MEDIA_KINDS.includes(kind)) return words(400, `kind must be one of ${EDIT_MEDIA_KINDS.join(", ")}.`);
  if (shotId !== null && !SHOT_ID.test(shotId)) return words(400, "Name the shot by its id.");
  const project = await getProjectReadOnly(projectId);
  if (!project) return words(404, "Project not found.");
  const take = kind === "peaks" ? shotId : null;
  const source = editMediaSource(project, sha256, take);
  if (!source) return words(404, take ? "That is neither a source this project's cut froze nor a take of this shot its clip Run recorded." : "That is not a source this project's cut froze.");
  const etag = `"${sha256}.${EDIT_MEDIA_VERSION}.${kind}"`;
  const headers: Record<string, string> = { "Content-Type": EDIT_MEDIA_TYPE[kind], ETag: etag, "Cache-Control": "private, max-age=31536000, immutable", ...(kind === "proxy" ? { "Accept-Ranges": "bytes" } : {}) };
  if (etagMatches(request.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers });
  let bytes: Buffer;
  try { bytes = await editMediaBytes(source, kind, request.signal); }
  catch (error) {
    if (error instanceof EditMediaError) return words(error.status, error.message);
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Reading Editor media failed", error);
    return words(502, "The media could not be read.");
  }
  const range = kind === "proxy" ? /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "") : null;
  if (range && (range[1] || range[2])) {
    const size = bytes.length, start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2])), end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (!(start <= end && start < size)) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
    return new Response(new Uint8Array(bytes.subarray(start, end + 1)), { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) } });
  }
  return new Response(new Uint8Array(bytes), { status: 200, headers: { ...headers, "Content-Length": String(bytes.length) } });
}
