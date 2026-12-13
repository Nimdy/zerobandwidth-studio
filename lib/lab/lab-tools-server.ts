import "server-only";

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { probeTimelineEditSource, TimelineEditMediaError } from "@/lib/projects/timeline-edit-media";
import { storeLabImageBytes, storeLabVideoFile, type LabInput } from "@/lib/lab/lab-inputs-server";
import { probeLabImage, probeLabVideo, type LabVideoProbe } from "@/lib/lab/lab-media-server";
import type { LabResolvedSource } from "@/lib/lab/lab-sources-server";
import {
  insertLabChain,
  type LabChainRecord,
  type LabChainSource,
  type LabChainTool,
  type LabChainWindow,
} from "@/lib/lab/lab-chain-store";
import { ensureLabChainWorker, labChainWorkFolder } from "@/lib/lab/lab-chain-server";
import type { LabChainSpec } from "@/lib/lab/lab-chain-contract";

/**
 * WHAT THE UPSCALE AND VIDEO → VIDEO TOOLS SHARE: reading a source for a plan,
 * copying it into the Lab store by its bytes at admission, the plan's digest,
 * where the outputs go, and starting the chain.
 *
 * THE PLAN IS WHAT RUNS. The page asks for a plan (a read: nothing is copied
 * or queued), shows it, and sends its digest back with the button; admission
 * recomputes the plan from the source as it is THEN and refuses when the two
 * differ, so a clip that changed, a moved revision or a different frame count
 * never runs under a plan nobody saw.
 */

export class LabToolError extends Error {
  readonly status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.name = "LabToolError";
    this.status = status;
  }
}

export interface LabSourceFacts {
  readonly width: number;
  readonly height: number;
  readonly frames: number | null;
  readonly fps: number | null;
  readonly audioCodec: string | null;
}

/** Size, frames and audio of a resolved source, read from its own file. A read. */
export async function labSourceFacts(
  source: LabResolvedSource,
  probes: { readonly probeVideo: typeof probeLabVideo; readonly probeImage: typeof probeLabImage } = { probeVideo: probeLabVideo, probeImage: probeLabImage },
): Promise<LabSourceFacts> {
  if (source.mediaKind === "image") {
    const image = await probes.probeImage(source.path);
    return { width: image.width, height: image.height, frames: null, fps: null, audioCodec: null };
  }
  const video: LabVideoProbe = await probes.probeVideo(source.path);
  return { width: video.width, height: video.height, frames: video.frames, fps: video.fps, audioCodec: video.audioCodec };
}

export function labPlanDigest(core: unknown): string {
  return stableJsonSha256(core);
}

/** A filename stem that stays inside a ComfyUI subfolder: letters, digits, dot, dash, underscore. */
function safeStem(text: string): string {
  return text.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+/, "").slice(0, 120) || "source";
}

/**
 * WHERE THE OUTPUTS GO: beside the source's own file (a shot's clip, an
 * export, a Lab Run's output), named after it with the tool, the target and
 * the chain; an upload's go in the chain's own folder. Always new names:
 * nothing is ever written over a file (lib/lab/lab-media-server.ts).
 */
export function labChainOutputLocation(
  source: LabResolvedSource,
  chainId: string,
  tag: string,
  container: LabChainSpec["output"]["container"],
): LabChainSpec["output"] {
  if (source.inStore) return { subfolder: labChainWorkFolder(chainId), stem: safeStem(tag), container };
  const base = path.basename(source.ref.filename, path.extname(source.ref.filename));
  return { subfolder: source.ref.subfolder ?? "", stem: safeStem(`${base}.lab-${tag}-${chainId.slice(0, 8)}`), container };
}

/** The same location without the chain id, for the plan the page shows before a chain exists. */
export function labPlannedOutputFolder(source: LabResolvedSource): string {
  return source.inStore ? "lab/chains/<new chain>" : (source.ref.subfolder || "(the output folder)");
}

export interface LabImportedSource {
  readonly source: LabChainSource;
  readonly input: LabInput;
}

/**
 * COPY THE SOURCE IN BY ITS BYTES. The file the plan read is copied into the
 * Lab store (refused when its bytes are no longer the ones planned), and a
 * clip a model will read is decoded frame by frame: windows are cut by frame
 * number, so its frame count and rate must be exact and constant.
 */
export async function importLabChainSource(
  resolved: LabResolvedSource,
  facts: LabSourceFacts,
  options: { readonly exactFrames: boolean },
): Promise<LabImportedSource> {
  let input: LabInput;
  if (resolved.mediaKind === "video") {
    input = await storeLabVideoFile(resolved.path, resolved.extension, { sha256: resolved.sha256 });
  } else {
    const mime = resolved.extension === "png" ? "image/png" : resolved.extension === "webp" ? "image/webp" : "image/jpeg";
    input = await storeLabImageBytes(new Uint8Array(await fs.readFile(resolved.path)), mime);
    if (input.sha256 !== resolved.sha256) throw new LabToolError("The picture changed while it was being copied in; try again.");
  }
  if (input.mediaKind === "audio") throw new LabToolError("A song is not a picture or a clip; the Lab's tools cannot cut it.");
  let frames = facts.frames;
  let fpsNumerator: number | null = null;
  let fpsDenominator: number | null = null;
  if (resolved.mediaKind === "video" && options.exactFrames) {
    let exact;
    try {
      exact = await probeTimelineEditSource(input.ref, null);
    } catch (error) {
      if (error instanceof TimelineEditMediaError) throw new LabToolError(`The clip cannot be cut into exact windows: ${error.message}`);
      /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
      console.error("Counting a Lab clip's exact frames failed", error);
      throw new LabToolError("The clip cannot be cut into exact windows: it could not be decoded.");
    }
    if (exact.frameCount !== facts.frames) {
      throw new LabToolError(`The clip decodes to ${exact.frameCount} frames, not the ${facts.frames} its container reports; the plan would be wrong, so nothing runs.`);
    }
    frames = exact.frameCount;
    fpsNumerator = exact.fpsNumerator;
    fpsDenominator = exact.fpsDenominator;
  }
  return {
    input,
    source: {
      origin: resolved.origin,
      original: resolved.inStore ? null : { ref: resolved.ref, sha256: resolved.sha256, byteLength: resolved.byteLength },
      input: { ref: input.ref, sha256: input.sha256, byteLength: input.byteLength, extension: input.extension, mediaKind: input.mediaKind },
      width: facts.width,
      height: facts.height,
      frames,
      fpsNumerator,
      fpsDenominator,
      audioCodec: facts.audioCodec,
    },
  };
}

/** Record the chain (its cursor) and start its loop in this process. */
export function startLabChain(input: {
  readonly chainId?: string;
  readonly tool: LabChainTool;
  readonly engine: string;
  readonly source: LabChainSource;
  readonly spec: LabChainSpec;
  readonly windows: readonly Pick<LabChainWindow, "index" | "startFrame" | "frames">[];
  readonly now?: Date;
  readonly insert?: typeof insertLabChain;
  readonly start?: (chainId: string) => void;
}): LabChainRecord {
  const chainId = input.chainId ?? randomUUID();
  const insert = input.insert ?? insertLabChain;
  const record = insert({
    chainId,
    tool: input.tool,
    engine: input.engine,
    step: "prepare",
    source: input.source,
    spec: input.spec as unknown as Record<string, unknown>,
    windows: input.windows.map((window) => ({ ...window, status: "pending" as const, runId: null, inputSha256: null, output: null, error: null })),
    result: {},
    createdAt: (input.now ?? new Date()).toISOString(),
  });
  (input.start ?? ((id: string) => { void ensureLabChainWorker(id).catch(() => undefined); }))(chainId);
  return record;
}
