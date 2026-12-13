import "server-only";

import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { refToPath, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { INPUT_DIR, OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { cockpitDbPath } from "@/lib/server/sqlite";
import type { ComfyRef } from "@/lib/projects/types";
import { readLabRun, type LabRunListing } from "@/lib/lab/lab-store";
import { isLabTerminal } from "@/lib/lab/lab-view";
import { LabMediaError, probeLabVideo } from "@/lib/lab/lab-media-server";

/**
 * A TAKE'S POSTER (`GET /api/lab/runs/[id]/poster?w=320|640`, and 1280 for a
 * still): a derived view, like a thumbnail, never a record.
 *
 * The Runs tab drew every clip as `<video src=/playable#t=0.1>`: 58 players,
 * 58 requests and 11 MB before anything was chosen, a 10-bit take's proxy
 * encoded on first view, and a first frame that, for an i2v take, is only its
 * start picture (measured 2026-09-28). A poster is instead ONE sprite of nine
 * cells decoded from the Run's OWN output (never the proxy, which is neither
 * read nor written): cell k is frame round(k·(N−1)/8), so cell 0 is the first
 * frame, cell 4 the exact middle and cell 8 the last, each 16:9 and padded
 * black (a portrait take is letterboxed). A still is one cell at its own shape.
 *
 *  - The output file is re-hashed against its receipt's SHA-256 before its
 *    first decode (409 when it no longer matches), and read from disk by
 *    `refToPath`, so it draws while ComfyUI is stopped.
 *  - The cache is keyed by that digest, written to a temporary name and linked
 *    into place (a lost race reads the winner), and lives beside the database
 *    (`<dir of COCKPIT_DB_PATH>/cache/lab-posters`, or LAB_POSTER_CACHE_DIR),
 *    NEVER under ComfyUI's output or input tree, where output globs live.
 *  - A matching If-None-Match is a 304 after the row read alone. A cached
 *    poster is served even when the take's file is gone; without one that is a
 *    410 that says the receipt keeps its SHA-256.
 *  - CPU manners on the Spark, which also runs a CPU planner: one decode per
 *    (sha, kind, width) at a time, at most two at once (the re-hash counts:
 *    it runs inside the slot), ffmpeg on two threads at nice 10, killed at
 *    30 s (502), and a queued job whose every requester has gone is dropped
 *    before it reads a byte of the take. No redirect: nothing here
 *    answers with a Location, so the tunnel's relative-Location lesson never
 *    arises.
 */

export const LAB_POSTER_WIDTHS = Object.freeze([320, 640, 1280] as const);
export type LabPosterWidth = (typeof LAB_POSTER_WIDTHS)[number];
/**
 * 1280 is a still's alone: the inspector draws a still at 1280 from disk, so it shows while ComfyUI is stopped
 * (review, 2026-09-28: it went through /api/comfy/view, a proxy of ComfyUI, and was a broken image then). A
 * clip's nine-cell sprite at 1280 would be 11,520 px wide; its inspector plays the take instead.
 */
export const LAB_POSTER_STILL_WIDTH = 1280;
export const LAB_POSTER_CELLS = 9;
export const LAB_POSTER_VERSION = "p1";
export const LAB_POSTER_MAX_DECODES = 2;
export const LAB_POSTER_TIMEOUT_MS = 30_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type LabPosterKind = "clip" | "still";

/** The frames the nine cells show: round(k·(N−1)/8) for k = 0..8. */
export function labPosterFrameIndices(frames: number): number[] {
  const last = Math.max(0, Math.floor(frames) - 1);
  return Array.from({ length: LAB_POSTER_CELLS }, (_, k) => Math.round((k * last) / (LAB_POSTER_CELLS - 1)));
}

/** A cell's size: the width asked, 16:9, even. */
export function labPosterCellSize(width: number): { width: number; height: number } {
  const height = Math.round((width * 9) / 16);
  return { width, height: height % 2 ? height + 1 : height };
}

/** ffmpeg's arguments for a sprite's frames: one pass, the distinct frames, scaled and padded to one cell each, as raw RGB. */
export function labPosterDecodeArgs(file: string, distinct: readonly number[], cell: { width: number; height: number }): string[] {
  const select = distinct.map((frame) => `eq(n\\,${frame})`).join("+");
  return [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-threads", "2",
    "-i", file,
    "-map", "0:v:0", "-an", "-sn", "-dn",
    "-vf", `select=${select},scale=${cell.width}:${cell.height}:force_original_aspect_ratio=decrease,pad=${cell.width}:${cell.height}:(ow-iw)/2:(oh-ih)/2:color=black`,
    "-fps_mode", "passthrough", "-threads", "2",
    "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
  ];
}

export class LabPosterFfmpegError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LabPosterFfmpegError";
  }
}

export interface LabPosterDependencies {
  readRun: (runId: string) => LabRunListing | null;
  /** SHA-256 of a file, or null when it is not there. */
  hashFile: (file: string) => Promise<string | null>;
  probe: (file: string) => Promise<{ readonly frames: number }>;
  /** Run ffmpeg; resolve its stdout, or reject with LabPosterFfmpegError in its own words. */
  ffmpeg: (args: readonly string[], options: { readonly timeoutMs: number }) => Promise<Buffer>;
  /** Raw RGB (width × height × 3) to WebP at q78. */
  encodeSprite: (raw: Buffer, width: number, height: number) => Promise<Buffer>;
  /** A still, resized to `width` (never enlarged), as WebP at q80. */
  encodeStill: (file: string, width: number) => Promise<Buffer>;
  readFile: (file: string) => Promise<Buffer | null>;
  writeAtomic: (file: string, bytes: Buffer) => Promise<Buffer>;
  cacheDir: () => string;
  resolvePath: (ref: ComfyRef) => string;
}

async function hashFileDefault(file: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const digest = createHash("sha256");
    const stream = createReadStream(file);
    stream.on("error", (error: NodeJS.ErrnoException) => (error.code === "ENOENT" || error.code === "ENOTDIR" ? resolve(null) : reject(error)));
    stream.on("data", (chunk) => digest.update(chunk));
    stream.on("end", () => resolve(digest.digest("hex")));
  });
}

async function ffmpegDefault(args: readonly string[], options: { readonly timeoutMs: number }): Promise<Buffer> {
  const bin = await resolveFfmpeg();
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    /* Below the planner and the page: best effort, never an error. */
    try {
      if (child.pid) os.setPriority(child.pid, 10);
    } catch {
      /* A platform that will not renice still decodes. */
    }
    const chunks: Buffer[] = [];
    let stderr = "";
    let settled = false;
    const finish = (error: Error | null, value?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value!);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new LabPosterFfmpegError(`ffmpeg took longer than ${options.timeoutMs / 1000} s and was stopped.`));
    }, options.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => { stderr = `${stderr}${chunk.toString("utf8")}`.slice(-4000); });
    child.on("error", (error) => {
      /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
      console.error("Starting ffmpeg for a Lab poster failed", error);
      finish(new LabPosterFfmpegError("ffmpeg could not start."));
    });
    child.on("close", (code) => {
      if (code === 0) finish(null, Buffer.concat(chunks));
      else finish(new LabPosterFfmpegError(`ffmpeg failed${stderr.trim() ? `: ${stderr.trim().split("\n").slice(-2).join(" ")}` : ` (exit ${code})`}`));
    });
  });
}

async function readFileDefault(file: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Write to a private temporary name, then link it into place; a poster that won the race is read instead. */
async function writeAtomicDefault(file: string, bytes: Buffer): Promise<Buffer> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, bytes);
  try {
    await fs.link(temporary, file);
    return bytes;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return (await readFileDefault(file)) ?? bytes;
    throw error;
  } finally {
    await fs.unlink(temporary).catch(() => undefined);
  }
}

/** Beside the database, never in ComfyUI's trees (tests/lab-take-poster.test.mjs). */
export function labPosterCacheDir(): string {
  const configured = process.env.LAB_POSTER_CACHE_DIR?.trim();
  const dir = path.resolve(configured || path.join(path.dirname(cockpitDbPath()), "cache", "lab-posters"));
  for (const tree of [OUTPUT_DIR, INPUT_DIR]) {
    const root = path.resolve(tree);
    if (dir === root || dir.startsWith(`${root}${path.sep}`)) throw new Error(`The poster cache may not live under ComfyUI's tree (${root}).`);
  }
  return dir;
}

const DEFAULTS: LabPosterDependencies = {
  readRun: readLabRun,
  hashFile: hashFileDefault,
  probe: probeLabVideo,
  ffmpeg: ffmpegDefault,
  encodeSprite: (raw, width, height) => sharp(raw, { raw: { width, height, channels: 3 } }).webp({ quality: 78 }).toBuffer(),
  encodeStill: (file, width) => sharp(file).resize({ width, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer(),
  readFile: readFileDefault,
  writeAtomic: writeAtomicDefault,
  cacheDir: labPosterCacheDir,
  resolvePath: refToPath,
};

// ── one decode per key, two at a time ───────────────────────────────────────

interface Gate {
  active: number;
  readonly waiting: (() => void)[];
  readonly inflight: Map<string, { promise: Promise<Buffer>; signals: AbortSignal[] }>;
}

const GATE_KEY = Symbol.for("zb.lab.poster.gate");
function gate(): Gate {
  const holder = globalThis as unknown as Record<symbol, Gate | undefined>;
  holder[GATE_KEY] ??= { active: 0, waiting: [], inflight: new Map() };
  return holder[GATE_KEY]!;
}

/**
 * Wait for every poster decode of these bytes that is in flight in this process (the purge waits for them
 * after it marks the take deleted and before it sweeps the cache, so none lands behind the sweep).
 */
export async function settleLabPosterDecodes(sha256: string): Promise<void> {
  const jobs = [...gate().inflight.entries()].filter(([key]) => key.startsWith(`${sha256}\u0000`)).map(([, job]) => job.promise);
  await Promise.allSettled(jobs);
}

/** Test seam: forget in-flight decodes and waiters (a test's own gate). */
export function resetLabPosterGate(): void {
  (globalThis as unknown as Record<symbol, Gate | undefined>)[GATE_KEY] = undefined;
}

class PosterAborted extends Error {}

async function withSlot<T>(everyoneGone: () => boolean, work: () => Promise<T>): Promise<T> {
  const state = gate();
  if (state.active >= LAB_POSTER_MAX_DECODES) await new Promise<void>((resolve) => state.waiting.push(resolve));
  else state.active += 1;
  /* The slot is ours now (handed over by the releaser, or taken). A job nobody waits for any more is dropped unstarted. */
  try {
    if (everyoneGone()) throw new PosterAborted("Every request for this poster has gone.");
    return await work();
  } finally {
    const next = state.waiting.shift();
    if (next) next();
    else state.active -= 1;
  }
}

// ── the answer ──────────────────────────────────────────────────────────────

export interface LabPosterRequest {
  readonly runId: string;
  readonly width: string | null;
  readonly ifNoneMatch: string | null;
  readonly signal?: AbortSignal;
}

function words(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some((candidate) => {
    const tag = candidate.trim().replace(/^W\//, "");
    return tag === "*" || tag === etag;
  });
}

async function renderPoster(run: LabRunListing, kind: LabPosterKind, width: LabPosterWidth, file: string, d: LabPosterDependencies): Promise<Buffer> {
  if (kind === "still") return d.encodeStill(file, width);
  const cell = labPosterCellSize(width);
  const { frames } = await d.probe(file);
  const wanted = labPosterFrameIndices(frames);
  const distinct = [...new Set(wanted)].sort((a, b) => a - b);
  const raw = await d.ffmpeg(labPosterDecodeArgs(file, distinct, cell), { timeoutMs: LAB_POSTER_TIMEOUT_MS });
  const frameBytes = cell.width * cell.height * 3;
  const decoded = Math.floor(raw.byteLength / frameBytes);
  if (decoded < 1) throw new LabPosterFfmpegError(`ffmpeg decoded no frame from ${run.runId.slice(0, 8)}'s take.`);
  /* Nine cells side by side; a frame that did not come back repeats the last one that did. */
  const sprite = Buffer.alloc(frameBytes * LAB_POSTER_CELLS);
  const rowBytes = cell.width * 3;
  wanted.forEach((frame, k) => {
    const source = Math.min(distinct.indexOf(frame), decoded - 1);
    for (let y = 0; y < cell.height; y += 1) {
      raw.copy(sprite, (y * LAB_POSTER_CELLS + k) * rowBytes, source * frameBytes + y * rowBytes, source * frameBytes + (y + 1) * rowBytes);
    }
  });
  return d.encodeSprite(sprite, cell.width * LAB_POSTER_CELLS, cell.height);
}

/** `GET /api/lab/runs/[id]/poster`: the sprite or still, a 304, or a refusal in words. */
export async function labPosterResponse(request: LabPosterRequest, overrides: Partial<LabPosterDependencies> = {}): Promise<Response> {
  const d = { ...DEFAULTS, ...overrides };
  if (typeof request.runId !== "string" || !UUID.test(request.runId)) return words(400, "A poster is named by its Lab Run id.");
  const width = (request.width === null ? 320 : Number(request.width)) as LabPosterWidth;
  if (!LAB_POSTER_WIDTHS.includes(width)) return words(400, `w must be one of ${LAB_POSTER_WIDTHS.join(", ")}.`);
  const run = d.readRun(request.runId);
  if (!run) return words(404, "No such Lab Run.");
  if (run.purgedAt) return words(410, `That take was deleted permanently (${run.purgedAt}); its receipt keeps what it was.`);
  if (!isLabTerminal(run.status)) return words(409, "That take is not finished.");
  if (!run.output) return words(404, run.status === "succeeded" ? "That Lab Run finished with no output." : `That Lab Run ${run.status} and made no picture.`);
  const kind: LabPosterKind = run.output.mediaKind === "video" ? "clip" : "still";
  if (kind === "clip" && width === LAB_POSTER_STILL_WIDTH) return words(400, `w=${LAB_POSTER_STILL_WIDTH} is a still's; a clip's poster is 320 or 640 wide.`);
  const sha = run.output.sha256;
  const etag = `"${sha}.${LAB_POSTER_VERSION}.${kind}.w${width}"`;
  const headers = {
    "Content-Type": "image/webp",
    ETag: etag,
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Lab-Poster-Cells": String(kind === "clip" ? LAB_POSTER_CELLS : 1),
  };
  /* The browser already holds these bytes: said after the row read alone, with no file read and no decode. */
  if (etagMatches(request.ifNoneMatch, etag)) return new Response(null, { status: 304, headers });

  let cached: string;
  try {
    cached = path.join(d.cacheDir(), sha.slice(0, 2), `${sha}.${LAB_POSTER_VERSION}.${kind}.w${width}.webp`);
  } catch (error) {
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Locating the Lab poster cache failed", error);
    return words(500, "The poster cache is unavailable.");
  }
  const hit = await d.readFile(cached);
  if (hit) return new Response(new Uint8Array(hit), { status: 200, headers });

  const file = d.resolvePath({ filename: run.output.ref.filename, subfolder: run.output.ref.subfolder ?? "", type: run.output.ref.type ?? "output" });
  const key = `${sha}\u0000${kind}\u0000${width}`;
  const state = gate();
  let job = state.inflight.get(key);
  if (job) {
    if (request.signal) job.signals.push(request.signal);
  } else {
    const signals: AbortSignal[] = request.signal ? [request.signal] : [];
    const everyoneGone = () => signals.length > 0 && signals.every((signal) => signal.aborted);
    /*
     * The re-hash is inside the slot, after the "has everyone gone?" check (review, 2026-09-28): it reads the
     * whole take, hundreds of MB for a 4K upscale, so a tile scrolled past, whose request was aborted while it
     * waited, must read nothing. Hashing before the gate let 40 abandoned requests stream and hash 40 files.
     */
    const promise = (async () => {
      const bytes = await withSlot(everyoneGone, async () => {
        const digest = await d.hashFile(file);
        if (digest === null) throw Object.assign(new Error("gone"), { poster: 410 });
        if (digest !== sha) throw Object.assign(new Error("mismatch"), { poster: 409 });
        return renderPoster(run, kind, width, file, d);
      });
      /*
       * A take deleted for good while this decode ran is not cached again behind the sweep that removed its
       * posters (lib/lab/lab-delete-server.ts marks the row first, waits for the decodes of that digest, then
       * sweeps): the row is read again, and a take with no output any more is answered from memory only.
       */
      const latest = d.readRun(run.runId);
      if (!latest?.output || latest.output.sha256 !== sha) return bytes;
      return d.writeAtomic(cached, bytes);
    })().finally(() => state.inflight.delete(key));
    job = { promise, signals };
    state.inflight.set(key, job);
  }
  try {
    const bytes = await job.promise;
    return new Response(new Uint8Array(bytes), { status: 200, headers });
  } catch (error) {
    const code = (error as { poster?: number }).poster;
    if (code === 410) return words(410, "The take's file is gone; its receipt keeps its SHA-256.");
    if (code === 409) return words(409, "The file no longer matches its receipt, so no poster is drawn from it.");
    if (error instanceof PosterAborted) return words(499, error.message);
    if (error instanceof LabPosterFfmpegError) return words(502, error.message);
    if (error instanceof LabMediaError) return words(502, error.message);
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Drawing a Lab poster failed", error);
    return words(502, "The poster could not be drawn.");
  }
}
