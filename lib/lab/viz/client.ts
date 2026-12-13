import type { LabFlightRecord } from "@/lib/lab/lab-flight-read-server";
import type { LabRunListing } from "@/lib/lab/lab-store";
import type { LabBench, LabPixelsMeta } from "@/lib/lab/viz/bench-types";
import { LAB_PIXELS_VERSION } from "@/lib/lab/viz/pixels";
import { readPrismDepictionBytes, readPrismIndex, readPrismMapBytes, type PrismIndex, type PrismShape } from "@/lib/lab/viz/prism-view";

/**
 * THE VISUALIZE TAB'S ONLY WIRE: GETs (client-safe).
 *
 * The tab changes nothing, so its client can only read: every request here is
 * a GET, stated explicitly and written out where it is sent (so the UI/route
 * scanner can match each one to its route), and
 * tests/lab-visualize-tab.test.mjs fails if any module under
 * components/rnd/lab/viz or lib/lab/viz names another method. Save frame and
 * Save loop are made in the browser and downloaded by the viewer; nothing is
 * posted anywhere.
 */

export type LabVizFlight = LabFlightRecord;

/** A refusal in the route's own words, with its code when it gave one ("deleted" for a take deleted permanently). */
export class LabVizReadError extends Error {
  readonly code: string | null;
  constructor(message: string, code: string | null) {
    super(message);
    this.name = "LabVizReadError";
    this.code = code;
  }
}

async function readJson<T>(response: Response, what: string): Promise<T> {
  const body = (await response.json().catch(() => null)) as (T & { error?: unknown; code?: unknown }) | null;
  if (!response.ok || body === null) {
    throw new LabVizReadError(typeof body?.error === "string" ? body.error : `${what} answered ${response.status}.`, typeof body?.code === "string" ? body.code : null);
  }
  return body;
}

export async function fetchLabBench(runId: string, signal?: AbortSignal): Promise<LabBench> {
  return readJson<LabBench>(await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/bench`, { method: "GET", cache: "no-store", signal }), "The bench");
}

export async function fetchLabFlight(runId: string, signal?: AbortSignal): Promise<LabVizFlight> {
  return readJson<LabVizFlight>(await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/flight`, { method: "GET", cache: "no-store", signal }), "The flight record");
}

export async function fetchLabPixelsMeta(runId: string, signal?: AbortSignal): Promise<LabPixelsMeta> {
  return readJson<LabPixelsMeta>(await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/pixels?kind=meta&v=${LAB_PIXELS_VERSION}`, { method: "GET", signal }), "The take's pixels");
}

export interface LabLattice {
  readonly data: Uint8Array;
  readonly latentFrames: number;
  readonly gridHeight: number;
  readonly gridWidth: number;
}

export async function fetchLabLattice(runId: string, signal?: AbortSignal): Promise<LabLattice> {
  const response = await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/pixels?kind=lattice&v=${LAB_PIXELS_VERSION}`, { method: "GET", signal });
  if (!response.ok) throw new Error(`The take's lattice answered ${response.status}.`);
  const dims = (response.headers.get("x-lattice-dims") ?? "").split(",").map(Number);
  const data = new Uint8Array(await response.arrayBuffer());
  const [latentFrames, gridHeight, gridWidth] = dims;
  if (!(latentFrames > 0 && gridHeight > 0 && gridWidth > 0) || data.byteLength !== latentFrames * gridHeight * gridWidth * 3) {
    throw new Error("The take's lattice did not match its stated size.");
  }
  return { data, latentFrames, gridHeight, gridWidth };
}

/** The atlas image's URL (an <img> reads it with GET). */
export function labAtlasUrl(runId: string): string {
  return `/api/lab/runs/${encodeURIComponent(runId)}/pixels?kind=atlas&v=${LAB_PIXELS_VERSION}`;
}

/** Finished Lab takes to choose from: the Runs gallery's own read, windows left out. */
export async function fetchLabVideoRuns(signal?: AbortSignal): Promise<LabRunListing[]> {
  const body = await readJson<{ runs: LabRunListing[] }>(await fetch("/api/lab/runs?limit=60&takes=1", { method: "GET", cache: "no-store", signal }), "The Lab's takes");
  return body.runs;
}

/**
 * The Prism's index for a take that carries cockpit-taps evidence
 * (`GET /api/lab/runs/[id]/prism`), or null when its receipt holds no taps
 * (the route's 404). Any other refusal (a tampered tap is a 409, a pruned one
 * a 410, a failed selftest a 500) is thrown in the route's own words.
 */
export async function fetchLabPrismIndex(runId: string, signal?: AbortSignal): Promise<PrismIndex | null> {
  const response = await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/prism`, { method: "GET", cache: "no-cache", signal });
  if (response.status === 404) return null;
  return readPrismIndex(await readJson<unknown>(response, "The Prism"));
}

async function readBinary(response: Response, what: string): Promise<ArrayBuffer> {
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    throw new Error(typeof body?.error === "string" ? body.error : `${what} answered ${response.status}.`);
  }
  return response.arrayBuffer();
}

/** One arm's token map at one step: Float32 frames x height x width, checked against its stated shape. */
export async function fetchLabPrismMap(runId: string, stage: string, step: number, arm: string, signal?: AbortSignal): Promise<{ values: Float32Array; shape: PrismShape }> {
  const response = await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/prism?kind=map&stage=${encodeURIComponent(stage)}&step=${step}&arm=${encodeURIComponent(arm)}`, { method: "GET", cache: "no-cache", signal });
  return readPrismMapBytes(await readBinary(response, "The Prism map"), response.headers.get("x-prism-shape"));
}

/**
 * An attention take's recorded observations (`GET /api/lab/runs/[id]/prism/attention`), as the route answers:
 * the receipt's folded evidence, never inference. Refusals are thrown in the route's own words.
 */
export async function fetchLabAttention(runId: string, signal?: AbortSignal): Promise<unknown> {
  return readJson<unknown>(await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/prism/attention`, { method: "GET", cache: "no-store", signal }), "The attention record");
}

/**
 * One attention capture file's bytes through the private tap reader (`GET /api/lab/runs/[id]/pixels?kind=tap`):
 * served only when they re-hash to the receipt (409 otherwise, 410 once retention pruned them), with that
 * re-hash's SHA-256 beside them. Immutable under its ETag, so a second look is the browser's cache.
 */
export async function fetchLabAttentionCapture(runId: string, path: string, signal?: AbortSignal): Promise<{ bytes: Uint8Array; servedSha256: string | null }> {
  const response = await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/pixels?kind=tap&path=${encodeURIComponent(path)}`, { method: "GET", signal });
  const buffer = await readBinary(response, "The attention capture");
  return { bytes: new Uint8Array(buffer), servedSha256: response.headers.get("x-tap-sha256") };
}

/** One prediction at one step through ComfyUI's LTXAV preview table: a depiction, never a decode. */
export async function fetchLabPrismDepiction(runId: string, stage: string, step: number, of: string, signal?: AbortSignal): Promise<{ rgb: Uint8Array; shape: PrismShape }> {
  const response = await fetch(`/api/lab/runs/${encodeURIComponent(runId)}/prism?kind=depiction&stage=${encodeURIComponent(stage)}&step=${step}&of=${encodeURIComponent(of)}`, { method: "GET", cache: "no-cache", signal });
  return readPrismDepictionBytes(await readBinary(response, "The Prism depiction"), response.headers.get("x-prism-shape"));
}
