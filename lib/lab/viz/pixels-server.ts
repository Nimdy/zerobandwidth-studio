import "server-only";

import { spawn } from "node:child_process";
import sharp from "sharp";
import { refToPath, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { readLabRun } from "@/lib/lab/lab-store";
import { LabMediaError, probeLabVideo, type LabVideoProbe } from "@/lib/lab/lab-media-server";
import type { LabPixelsMeta } from "@/lib/lab/viz/bench-types";
import {
  LAB_ATLAS_JPEG_QUALITY,
  LAB_PIXELS_VERSION,
  createLabPixelsAccumulator,
  labPixelsGeometry,
} from "@/lib/lab/viz/pixels";

/**
 * THE TAKE'S PIXELS FOR THE VISUALIZE TAB (`GET /api/lab/runs/[id]/pixels`).
 *
 * A READ. It decodes the Run's OWN output file (the 10-bit original too:
 * ffmpeg decodes High 10 to rgb24 itself, so this never asks for the 8-bit
 * proxy and never writes one) once, through a pipe, area-downscaled to a
 * whole multiple of the latent grid, and keeps the result in memory keyed by
 * the output's digest. Nothing is written to disk: no cache file, no proxy,
 * no temporary frame. Two requests for one take share one decode
 * (single-flight), at most one decode runs at a time, and the last few takes
 * stay in a small LRU. The output's digest is the ETag, and the answer never
 * changes under it (`immutable`); the client names the reduction's version in
 * its URL so a change to the arithmetic is a new URL.
 */

export interface LabPixelsBundle {
  readonly meta: LabPixelsMeta;
  readonly lattice: Uint8Array;
  readonly atlasJpeg: Buffer;
}

export interface LabPixelsDependencies {
  readRun: typeof readLabRun;
  probe: (file: string) => Promise<LabVideoProbe>;
  ffmpeg: () => Promise<string>;
  now: () => number;
}

const DEFAULTS: LabPixelsDependencies = { readRun: readLabRun, probe: probeLabVideo, ffmpeg: resolveFfmpeg, now: () => Date.now() };

export class LabPixelsError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "LabPixelsError";
    this.status = status;
  }
}

const LRU_SIZE = 4;
const cache = new Map<string, LabPixelsBundle>();
const inflight = new Map<string, Promise<LabPixelsBundle>>();
let queue: Promise<unknown> = Promise.resolve();

/** The finished video output a Run's pixels are read from, or null (no Run, not finished, not a clip). */
export function labPixelsSource(runId: string, readRun: typeof readLabRun = readLabRun): { file: string; sha256: string } | null {
  const run = readRun(runId);
  if (!run || run.status !== "succeeded" || !run.output || run.output.mediaKind !== "video") return null;
  const ref = { filename: run.output.ref.filename, subfolder: run.output.ref.subfolder ?? "", type: run.output.ref.type ?? "output" };
  return { file: refToPath(ref), sha256: run.output.sha256 };
}

async function decode(runId: string, file: string, sha256: string, d: LabPixelsDependencies): Promise<LabPixelsBundle> {
  const started = d.now();
  const probe = await d.probe(file);
  const geometry = labPixelsGeometry(probe.width, probe.height);
  const accumulator = createLabPixelsAccumulator(geometry, probe.frames);
  const binary = await d.ffmpeg();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(binary, [
      "-hide_banner", "-nostdin", "-loglevel", "error",
      "-i", file,
      "-map", "0:v:0",
      "-vf", `scale=${geometry.decodeWidth}:${geometry.decodeHeight}:flags=area,format=rgb24`,
      "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let pending: Buffer = Buffer.alloc(0);
    let stderr = "";
    let failure: unknown = null;
    child.stdout.on("data", (chunk: Buffer) => {
      if (failure !== null) return;
      pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
      try {
        while (pending.length >= accumulator.frameBytes) {
          accumulator.addFrame(new Uint8Array(pending.buffer, pending.byteOffset, accumulator.frameBytes));
          pending = pending.subarray(accumulator.frameBytes);
        }
      } catch (error) {
        failure = error;
        child.kill("SIGKILL");
      }
    });
    child.stderr.on("data", (chunk: Buffer) => { if (stderr.length < 4000) stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (failure !== null) reject(failure);
      else if (code !== 0) reject(new LabPixelsError(`ffmpeg could not decode the take${stderr.trim() ? `: ${stderr.trim().split("\n").slice(-2).join(" ")}` : ""}.`, 502));
      else if (pending.length !== 0) reject(new LabPixelsError(`The decode ended ${pending.length} bytes into a frame.`, 502));
      else resolve();
    });
  });
  const result = accumulator.finish();
  if (result.frames === 0) throw new LabPixelsError("The take decoded to no frames.", 502);
  const layout = result.atlasLayout;
  const atlasJpeg = await sharp(Buffer.from(result.atlas.buffer, result.atlas.byteOffset, result.atlas.byteLength), {
    raw: { width: layout.width, height: layout.height, channels: 3 },
  }).jpeg({ quality: LAB_ATLAS_JPEG_QUALITY }).toBuffer();
  const meta: LabPixelsMeta = {
    runId,
    outputSha256: sha256,
    version: LAB_PIXELS_VERSION,
    width: probe.width,
    height: probe.height,
    frames: result.frames,
    probeFrames: probe.frames,
    fps: probe.fps,
    pixelFormat: probe.pixelFormat,
    decode: { width: geometry.decodeWidth, height: geometry.decodeHeight, filter: "ffmpeg scale, area, to rgb24 (swscale's default matrix)", pixelFormat: "rgb24" },
    lattice: {
      gridWidth: geometry.gridWidth,
      gridHeight: geometry.gridHeight,
      latentFrames: result.latentFrames,
      grouping: "latent frame 0 is pixel frame 0 alone; latent frame k is pixel frames 8k-7..8k",
      bytes: result.lattice.byteLength,
    },
    atlas: {
      tileWidth: layout.tileWidth,
      tileHeight: layout.tileHeight,
      columns: layout.columns,
      rows: layout.rows,
      frames: Math.min(layout.tiles, Math.ceil(result.frames / layout.stride)),
      stride: layout.stride,
      quality: LAB_ATLAS_JPEG_QUALITY,
      width: layout.width,
      height: layout.height,
    },
    frameMeans: result.frameMeans,
    luma: result.luma,
    meanAbsDelta: result.meanAbsDelta,
    computedMs: d.now() - started,
  };
  return { meta, lattice: result.lattice, atlasJpeg };
}

/** The reduced pixels of a Run's take, decoded once per output digest. */
export async function labRunPixels(runId: string, overrides: Partial<LabPixelsDependencies> = {}): Promise<LabPixelsBundle | null> {
  const d = { ...DEFAULTS, ...overrides };
  const source = labPixelsSource(runId, d.readRun);
  if (!source) return null;
  const key = `${source.sha256}:${LAB_PIXELS_VERSION}`;
  const known = cache.get(key);
  if (known) {
    cache.delete(key);
    cache.set(key, known);
    return known.meta.runId === runId ? known : { ...known, meta: { ...known.meta, runId } };
  }
  let pending = inflight.get(key);
  if (!pending) {
    /* One decode at a time: a second take waits for the first rather than doubling the CPU load. */
    pending = queue.then(() => decode(runId, source.file, source.sha256, d));
    queue = pending.catch(() => undefined);
    inflight.set(key, pending);
    pending.then((bundle) => {
      cache.set(key, bundle);
      while (cache.size > LRU_SIZE) cache.delete(cache.keys().next().value as string);
    }, () => undefined).finally(() => inflight.delete(key));
  }
  const bundle = await pending;
  return bundle.meta.runId === runId ? bundle : { ...bundle, meta: { ...bundle.meta, runId } };
}

/** Drop the in-memory results (tests). */
export function resetLabPixelsCache(): void {
  cache.clear();
  inflight.clear();
  queue = Promise.resolve();
}

export type LabPixelsKind = "meta" | "lattice" | "atlas";

export function labPixelsKind(value: string | null): LabPixelsKind | null {
  return value === "meta" || value === "lattice" || value === "atlas" ? value : null;
}

/** What the route answers: 304 on a matching ETag without decoding, 404 for no finished clip, the kind asked for otherwise. */
export async function labPixelsResponse(runId: string, kind: LabPixelsKind, ifNoneMatch: string | null, overrides: Partial<LabPixelsDependencies> = {}): Promise<Response> {
  const d = { ...DEFAULTS, ...overrides };
  const source = labPixelsSource(runId, d.readRun);
  if (!source) return Response.json({ error: "That Lab Run has no finished clip to read." }, { status: 404 });
  const etag = `"${source.sha256}"`;
  const headers = { ETag: etag, "Cache-Control": "private, max-age=31536000, immutable" };
  if (ifNoneMatch && ifNoneMatch.split(",").map((entry) => entry.trim()).includes(etag)) return new Response(null, { status: 304, headers });
  try {
    const bundle = await labRunPixels(runId, d);
    if (!bundle) return Response.json({ error: "That Lab Run has no finished clip to read." }, { status: 404 });
    if (kind === "meta") return Response.json(bundle.meta, { headers });
    if (kind === "lattice") {
      const { gridWidth, gridHeight, latentFrames } = bundle.meta.lattice;
      return new Response(new Uint8Array(bundle.lattice), {
        headers: { ...headers, "Content-Type": "application/octet-stream", "X-Lattice-Dims": `${latentFrames},${gridHeight},${gridWidth},3` },
      });
    }
    return new Response(new Uint8Array(bundle.atlasJpeg), { headers: { ...headers, "Content-Type": "image/jpeg" } });
  } catch (error) {
    if (error instanceof LabPixelsError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof LabMediaError) return Response.json({ error: error.message }, { status: 502 });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Reading a Lab take's pixels failed", error);
    return Response.json({ error: "The take could not be read." }, { status: 502 });
  }
}
