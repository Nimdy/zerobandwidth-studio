import "server-only";

import { randomUUID } from "node:crypto";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { LAB_MODES, type LabLatentCeiling } from "@/lib/lab/lab-modes";
import { labPackageBinding } from "@/lib/lab/lab-package-bindings";
import { labUpscaleLtxEngine, labUpscaleLtxOffer, labUpscaleMasterEngine, type LabUpscaleEngineId, type LabUpscaleEngineOffer } from "@/lib/lab/lab-upscale-engines";
import {
  labMasterContainer,
  labMasterEncoder,
  labMasterGeometry,
  labModelOutputGeometry,
  type LabEncoderCapabilities,
  type LabMasterGeometry,
} from "@/lib/lab/lab-master";
import {
  labGenerationSize,
  labPixelUpscaleShortSide,
  labWindowing,
  type LabUpscaleTarget,
} from "@/lib/lab/lab-windows";
import { labEncoderCapabilities, probeLabImage, probeLabVideo } from "@/lib/lab/lab-media-server";
import {
  LabSourceError,
  labSourceKey,
  parseLabSourceRequest,
  resolveLabSource,
  type LabResolvedSource,
  type LabSourceRequest,
} from "@/lib/lab/lab-sources-server";
import {
  LabToolError,
  importLabChainSource,
  labChainOutputLocation,
  labPlanDigest,
  labPlannedOutputFolder,
  labSourceFacts,
  startLabChain,
  type LabSourceFacts,
} from "@/lib/lab/lab-tools-server";
import type { LabChainRecord } from "@/lib/lab/lab-chain-store";
import type { LabChainSpec } from "@/lib/lab/lab-chain-contract";

/**
 * THE UPSCALE TOOL (plan step 9). Owner: "the upscaler should be its own
 * little tool: here is a complete video or a shot, upscale it, no thinking".
 *
 * One source, a 2x or 4K target, one button. No prompt field, no Director, no
 * project write. The engines, in order of certainty:
 *
 *   master        CPU only: a lanczos resample to the target and a 10-bit
 *                 master (x265 Main 10 or x264 High 10, slow, CRF 12) with an
 *                 8-bit proxy, the audio copied bit for bit, no interpolation
 *                 and no sharpening. For a still, a lanczos PNG.
 *   ltx-pixel-x2  the LTX x2 pixel IC-LoRA in 10-bit windows (a Lab-only
 *                 package), then the same master. Its window ceiling is
 *                 the one watched 49-frame 4K window, MEASURED on the Spark
 *                 (2026-09-26): every window holds at most 57,120 latent
 *                 positions AND 49 frames (lib/lab/lab-windows.ts), so a
 *                 whole clip is cut into windows that fit both. While a
 *                 ceiling is unmeasured, a "first window only" run is the
 *                 measurement and the ONLY thing admitted: a whole clip is
 *                 refused here and at the Lab's door.
 *
 * SeedVR2 and an image model for stills are listed with exactly what is
 * missing, and cannot be chosen.
 *
 * The output is always a new file beside the source; a shot's clip becomes a
 * candidate beside the shot (the clip-effect candidate path), and the source
 * file and the shot record are not touched.
 */

export type { LabUpscaleEngineId, LabUpscaleEngineOffer } from "@/lib/lab/lab-upscale-engines";
const ENGINE_IDS: readonly LabUpscaleEngineId[] = ["master", "ltx-pixel-x2"];
const TARGETS: readonly LabUpscaleTarget[] = ["2x", "4k"];

/** The House seed for the x2 windows: the vendor graph's own RandomNoise literal. Recorded on every window's receipt. */
export const LAB_UPSCALE_SEED = 42;
/** The upscaler's strength: the model card's 1.0, which the template also carries. */
export const LAB_UPSCALE_LORA_STRENGTH = 1;

/** Engines the page lists and nobody can choose yet, with exactly what each is missing. */
export const LAB_UPSCALE_UNAVAILABLE = Object.freeze([
  Object.freeze({
    id: "seedvr2",
    label: "SeedVR2 (prompt-free restoration)",
    missing: Object.freeze([
      "its DiT and VAE weights: no scripts/spark/models.tsv row pins them and none is installed (its ComfyUI core nodes are present)",
      "a licence check against the platform's AGPL plan, before anything is fetched",
      "a DGX Spark package chunked with SeedVR2TemporalChunk, with a Doctor entry",
    ]),
  }),
  Object.freeze({
    id: "still-model",
    label: "Image model for stills (ESRGAN class)",
    missing: Object.freeze([
      "an upscale model: ComfyUI's upscale_models folder is empty, so UpscaleModelLoader lists nothing",
      "a pinned models.tsv row and a package for UpscaleModelLoader and ImageUpscaleWithModel",
    ]),
  }),
]);

export interface LabUpscaleRequest {
  readonly source: LabSourceRequest;
  readonly target: LabUpscaleTarget;
  readonly engine: LabUpscaleEngineId;
  readonly firstWindowOnly: boolean;
}

const REQUEST_KEYS = ["source", "target", "engine", "firstWindowOnly"];

export function parseLabUpscaleRequest(value: unknown, extraKeys: readonly string[] = []): LabUpscaleRequest & Record<string, unknown> {
  const body = value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!body) throw new LabToolError("The upscale request must be a JSON object.", 400);
  const unexpected = Object.keys(body).filter((key) => !REQUEST_KEYS.includes(key) && !extraKeys.includes(key));
  if (unexpected.length) throw new LabToolError(`The Upscale tool has no prompt and no knobs; it has no field for ${unexpected.join(", ")}.`, 400);
  let source: LabSourceRequest;
  try {
    source = parseLabSourceRequest(body.source);
  } catch (error) {
    if (error instanceof LabSourceError) throw new LabToolError(error.message, 400);
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Reading an upscale request's source failed", error);
    throw new LabToolError("The source could not be read.", 400);
  }
  if (!TARGETS.includes(body.target as LabUpscaleTarget)) throw new LabToolError("target is 2x or 4k.", 400);
  if (!ENGINE_IDS.includes(body.engine as LabUpscaleEngineId)) throw new LabToolError("engine is master or ltx-pixel-x2.", 400);
  if (body.firstWindowOnly !== undefined && typeof body.firstWindowOnly !== "boolean") throw new LabToolError("firstWindowOnly is true or false.", 400);
  return { ...body, source, target: body.target as LabUpscaleTarget, engine: body.engine as LabUpscaleEngineId, firstWindowOnly: body.firstWindowOnly === true };
}

export interface LabUpscalePlan {
  readonly source: {
    readonly key: string;
    readonly label: string;
    readonly kind: LabSourceRequest["kind"];
    readonly mediaKind: "image" | "video";
    readonly sha256: string;
    readonly byteLength: number;
    readonly facts: LabSourceFacts;
  };
  readonly target: LabUpscaleTarget;
  readonly engine: LabUpscaleEngineId;
  readonly firstWindowOnly: boolean;
  readonly engines: readonly LabUpscaleEngineOffer[];
  readonly unavailable: typeof LAB_UPSCALE_UNAVAILABLE;
  readonly geometry: LabMasterGeometry | null;
  readonly model: null | {
    readonly packageId: string;
    readonly revisionId: string;
    readonly shortSide: number;
    readonly readAt: number;
    readonly outputSize: { readonly width: number; readonly height: number };
    readonly windows: readonly { readonly index: number; readonly startFrame: number; readonly frames: number }[];
    readonly windowFrames: number;
    readonly largestWindowPositions: number;
    readonly ceiling: { readonly positions: number; readonly status: "measured" | "unmeasured"; readonly note: string };
    readonly prompt: { readonly text: string; readonly from: string; readonly bytes: number; readonly sha256: string };
    readonly seed: number;
    readonly loraStrength: number;
  };
  readonly master: null | { readonly encoder: string | null; readonly container: "mp4" | "mov" | "png"; readonly note: string };
  readonly outputFolder: string;
  readonly refusal: string | null;
  readonly planSha256: string | null;
}

export interface LabUpscaleDependencies {
  resolve: typeof resolveLabSource;
  probeVideo: typeof probeLabVideo;
  probeImage: typeof probeLabImage;
  capabilities: () => Promise<LabEncoderCapabilities>;
  hardwareProfileId(): string;
  importSource: typeof importLabChainSource;
  start: typeof startLabChain;
  newChainId(): string;
  /** The x2 upscaler's window ceiling and whether it is measured (lib/lab/lab-windows.ts). */
  ceiling(): LabLatentCeiling;
}

const DEFAULTS: LabUpscaleDependencies = {
  resolve: resolveLabSource,
  probeVideo: probeLabVideo,
  probeImage: probeLabImage,
  capabilities: labEncoderCapabilities,
  hardwareProfileId: () => currentRuntimePolicy().id,
  importSource: importLabChainSource,
  start: startLabChain,
  newChainId: () => randomUUID(),
  ceiling: () => LAB_MODES.upscale.latentCeiling!,
};

async function planFor(
  request: LabUpscaleRequest,
  resolved: LabResolvedSource,
  facts: LabSourceFacts,
  dependencies: LabUpscaleDependencies,
): Promise<LabUpscalePlan> {
  const isVideo = resolved.mediaKind === "video";
  const capabilities = await dependencies.capabilities().catch(() => ({ libx265TenBit: false, libx264TenBit: false }));
  const encoder = labMasterEncoder(capabilities);
  const ltx = labUpscaleLtxOffer(dependencies.hardwareProfileId());
  const ceiling = dependencies.ceiling();
  const engines: LabUpscaleEngineOffer[] = [labUpscaleMasterEngine(isVideo, encoder), labUpscaleLtxEngine(isVideo, dependencies.hardwareProfileId(), ceiling)];
  const chosen = engines.find((engine) => engine.id === request.engine)!;
  let refusal: string | null = chosen.available ? null : chosen.refusal;
  let geometry: LabMasterGeometry | null = null;
  let model: LabUpscalePlan["model"] = null;

  if (!refusal && request.engine === "master") {
    geometry = labMasterGeometry({ width: facts.width, height: facts.height }, request.target);
    if (request.firstWindowOnly) refusal = "First window only is the LTX engine's measurement; a master has no windows.";
  } else if (!refusal && ceiling.status === "unmeasured" && !request.firstWindowOnly) {
    /*
     * UNMEASURED: ONE WATCHED WINDOW ONLY (2026-09-26). While a ceiling is set
     * but not yet watched, only its one first window runs; a whole clip is
     * refused here, and the Lab's door refuses it again for anything else that
     * asks (lib/lab/lab-run-server.ts `refuseUnmeasuredCeiling`). The x2
     * ceiling was watched and measured on 2026-09-26 (lib/lab/lab-windows.ts).
     */
    refusal = `The x2 upscaler's window ceiling is unmeasured (${ceiling.positions.toLocaleString("en-US")} latent positions, one watched window). Until the lead has watched one window render and the ceiling is measured, only "First window only" runs; a whole clip is not admitted.`;
  } else if (!refusal) {
    const packageId = ltx.packages[1]?.packageId ?? null;
    const bound = packageId ? labPackageBinding("upscale", packageId) : null;
    const shortSide = labPixelUpscaleShortSide(facts, request.target);
    if (!bound || "refusal" in bound) {
      refusal = bound && "refusal" in bound ? bound.refusal : "The Lab upscaler package is not offered.";
    } else if (shortSide === null) {
      refusal = `No output size from 704 to 2176 gives this ${facts.width}x${facts.height} clip an even latent on both sides, which the x2 rearrange needs.`;
    } else {
      const windowing = labWindowing({ width: facts.width, height: facts.height, frames: facts.frames! }, shortSide, ceiling);
      if (windowing.refusal || !windowing.plan) {
        refusal = windowing.refusal ?? "The clip cannot be cut into windows.";
      } else {
        const outputSize = labGenerationSize(facts, shortSide);
        /* The measurement is ONE window: at 4K on a 16:9 clip that is exactly the 49 frames the ceiling was set to. */
        const windows = request.firstWindowOnly ? windowing.plan.slice(0, 1) : windowing.plan;
        geometry = labModelOutputGeometry(outputSize, request.target);
        model = {
          packageId: bound.binding.packageId,
          revisionId: bound.binding.revisionId,
          shortSide,
          readAt: shortSide / 2,
          outputSize,
          windows,
          windowFrames: windowing.maxWindowFrames,
          largestWindowPositions: windowing.largestWindowPositions,
          ceiling: { positions: ceiling.positions, status: ceiling.status, note: ceiling.note },
          prompt: { text: resolved.boundPrompt.text, from: resolved.boundPrompt.from, bytes: Buffer.byteLength(resolved.boundPrompt.text, "utf8"), sha256: sha256Hex(resolved.boundPrompt.text) },
          seed: LAB_UPSCALE_SEED,
          loraStrength: LAB_UPSCALE_LORA_STRENGTH,
        };
      }
    }
  }

  const master = !isVideo
    ? { encoder: null, container: "png" as const, note: "Lossless PNG." }
    : request.firstWindowOnly && model
      ? null
      : { encoder, container: labMasterContainer(facts.audioCodec), note: facts.audioCodec === null ? "The source has no audio; the master has none." : `The source's ${facts.audioCodec} audio is copied bit for bit.` };
  const core = {
    version: 1,
    source: { key: labSourceKey(request.source), sha256: resolved.sha256, byteLength: resolved.byteLength, facts },
    target: request.target,
    engine: request.engine,
    firstWindowOnly: request.firstWindowOnly,
    geometry,
    model,
    master,
  };
  return {
    source: { key: labSourceKey(request.source), label: resolved.label, kind: request.source.kind, mediaKind: resolved.mediaKind, sha256: resolved.sha256, byteLength: resolved.byteLength, facts },
    target: request.target,
    engine: request.engine,
    firstWindowOnly: request.firstWindowOnly,
    engines,
    unavailable: LAB_UPSCALE_UNAVAILABLE,
    geometry,
    model,
    master,
    outputFolder: labPlannedOutputFolder(resolved),
    refusal,
    planSha256: refusal ? null : labPlanDigest(core),
  };
}

/** The plan the page shows: what would run, on which bytes, into which files. A read. */
export async function planLabUpscale(request: LabUpscaleRequest, overrides: Partial<LabUpscaleDependencies> = {}): Promise<LabUpscalePlan> {
  const dependencies = { ...DEFAULTS, ...overrides };
  let resolved: LabResolvedSource;
  try {
    resolved = await dependencies.resolve(request.source);
  } catch (error) {
    if (error instanceof LabSourceError) throw new LabToolError(error.message, error.status);
    throw error;
  }
  const facts = await labSourceFacts(resolved, dependencies);
  return planFor(request, resolved, facts, dependencies);
}

/**
 * IMPROVE: admit the plan the page showed, and only that plan. The source is
 * copied in by its bytes, the chain (its durable cursor) is recorded, and its
 * loop starts. Returns the chain.
 */
export async function admitLabUpscale(
  request: LabUpscaleRequest & { readonly planSha256: string },
  overrides: Partial<LabUpscaleDependencies> = {},
): Promise<LabChainRecord> {
  const dependencies = { ...DEFAULTS, ...overrides };
  let resolved: LabResolvedSource;
  try {
    resolved = await dependencies.resolve(request.source);
  } catch (error) {
    if (error instanceof LabSourceError) throw new LabToolError(error.message, error.status);
    throw error;
  }
  const facts = await labSourceFacts(resolved, dependencies);
  const plan = await planFor(request, resolved, facts, dependencies);
  if (plan.refusal) throw new LabToolError(plan.refusal);
  if (plan.planSha256 !== request.planSha256) {
    throw new LabToolError("The plan changed since the page showed it (the source, the engine or the machine moved); look at it again before improving.");
  }
  const imported = await dependencies.importSource(resolved, facts, { exactFrames: plan.model !== null });
  const chainId = dependencies.newChainId();
  const tag = `upscale-${request.target}-${request.engine === "master" ? "master" : "ltx-x2"}${request.firstWindowOnly ? "-window1" : ""}`;
  const container: LabChainSpec["output"]["container"] = plan.master?.container ?? "mp4";
  const spec: LabChainSpec = {
    version: 1,
    label: `Upscale ${request.target === "4k" ? "4K" : "2x"} · ${request.engine === "master" ? (resolved.mediaKind === "image" ? "resize only" : "master only") : `LTX detail x2${request.firstWindowOnly ? " · first window only (measurement)" : ""}`}`,
    target: request.target,
    model: plan.model
      ? {
        mode: "upscale",
        engineId: "ltx-pixel-x2",
        packageId: plan.model.packageId,
        expectedRevision: plan.model.revisionId,
        prompt: plan.model.prompt.text,
        promptFrom: plan.model.prompt.from,
        seed: plan.model.seed,
        slotValues: { shortSide: plan.model.shortSide, loraStrength: plan.model.loraStrength },
        outputSize: plan.model.outputSize,
        tenBit: true,
        ceiling: { positions: plan.model.ceiling.positions, status: plan.model.ceiling.status },
        largestWindowPositions: plan.model.largestWindowPositions,
      }
      : null,
    finalize: resolved.mediaKind === "image" ? "still-master" : "master",
    geometry: plan.geometry,
    firstWindowOnly: request.firstWindowOnly,
    output: labChainOutputLocation(resolved, chainId, tag, container),
    planSha256: plan.planSha256!,
  };
  return dependencies.start({
    chainId,
    tool: "upscale",
    engine: request.engine,
    source: imported.source,
    spec,
    windows: plan.model ? plan.model.windows : [],
  });
}
