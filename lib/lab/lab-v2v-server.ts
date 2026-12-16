import "server-only";

import { randomUUID } from "node:crypto";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { LAB_MAX_SEED, LAB_MODES, LAB_PROMPT_MAX_CHARS, resolveLabSlotValues, type LabLatentCeiling } from "@/lib/lab/lab-modes";
import { labModeOffers, labPackageBinding } from "@/lib/lab/lab-package-bindings";
import { labMasterContainer } from "@/lib/lab/lab-master";
import { clipEffectDefaultSize } from "@/lib/projects/clip-effect-windows";
import { labEvenLatent, labGenerationSize, labWindowing } from "@/lib/lab/lab-windows";
import { probeLabImage, probeLabVideo } from "@/lib/lab/lab-media-server";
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
 * VIDEO → VIDEO ON ANY CLIP (plan step 10): the seven installed IC-LoRA
 * effects (Deblur, Remove compression, Colorize, Day to night, Clean plate,
 * Add water, Upscale x2) in library scope, on an upload, a Lab Run, a shot's
 * clip or an export.
 *
 * THE INSTRUCTION IS THE ARTIST'S BYTES. Each effect's trained word (DEBLUR,
 * COLORIZE, ADD WATER ...) is shown on the page as a hint to type and is never
 * inserted: every window's Run binds exactly the typed text
 * (tests/lab-v2v.test.mjs reads it back from the compiled graph).
 *
 * The graphs are the production effect packages, House (x264's own CRF 23) or
 * their CRF-12 revision, admitted as ordinary lab-run Runs. A clip longer than
 * one pass is cut into windows at the production clip effects' measured
 * ceiling, and the pre-render line shows frames, windows and latent positions
 * before anything runs. A clip with NO AUDIO is accepted: the graph needs a
 * track, so a copy with a silent one is derived (video by stream copy) and
 * both digests are recorded; the result stays silent. The result is the
 * effect's pictures with the source's own audio copied beside them.
 */

export interface LabV2vRequest {
  readonly source: LabSourceRequest;
  readonly engineId: string;
  readonly prompt: string;
  readonly shortSide: number | null;
  readonly loraStrength: number | null;
  readonly seed: number;
  /**
   * Only the clip's first window, as Upscale's "First window only": the one watched window an UNMEASURED ceiling
   * admits (lib/lab/lab-windows.ts), and otherwise a quick look at the start before a whole clip. Absent is false.
   */
  readonly firstWindowOnly?: boolean;
}

const REQUEST_KEYS = ["source", "engineId", "prompt", "shortSide", "loraStrength", "seed", "firstWindowOnly"];

export function parseLabV2vRequest(value: unknown, extraKeys: readonly string[] = []): LabV2vRequest & Record<string, unknown> {
  const body = value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!body) throw new LabToolError("The Video → Video request must be a JSON object.", 400);
  const unexpected = Object.keys(body).filter((key) => !REQUEST_KEYS.includes(key) && !extraKeys.includes(key));
  if (unexpected.length) {
    throw new LabToolError(`Video → Video binds only your clip, your words and the effect's own settings; it has no field for ${unexpected.join(", ")}.`, 400);
  }
  let source: LabSourceRequest;
  try {
    source = parseLabSourceRequest(body.source);
  } catch (error) {
    if (error instanceof LabSourceError) throw new LabToolError(error.message, 400);
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Reading a Video to Video request's source failed", error);
    throw new LabToolError("The source could not be read.", 400);
  }
  if (typeof body.engineId !== "string") throw new LabToolError("engineId names an effect.", 400);
  if (typeof body.prompt !== "string") throw new LabToolError("The instruction must be text.", 400);
  if (body.prompt.length > LAB_PROMPT_MAX_CHARS) throw new LabToolError(`The instruction is limited to ${LAB_PROMPT_MAX_CHARS} characters.`, 400);
  const number = (key: string) => body[key] === undefined || body[key] === null ? null : body[key];
  const shortSide = number("shortSide");
  const loraStrength = number("loraStrength");
  if (shortSide !== null && !Number.isSafeInteger(shortSide)) throw new LabToolError("shortSide is a whole number.", 400);
  if (loraStrength !== null && (typeof loraStrength !== "number" || !Number.isFinite(loraStrength))) throw new LabToolError("loraStrength is a number.", 400);
  if (!Number.isSafeInteger(body.seed) || (body.seed as number) < 0 || (body.seed as number) > LAB_MAX_SEED) {
    throw new LabToolError(`seed is a whole number from 0 to ${LAB_MAX_SEED}.`, 400);
  }
  if (body.firstWindowOnly !== undefined && typeof body.firstWindowOnly !== "boolean") throw new LabToolError("firstWindowOnly is true or false.", 400);
  return {
    ...body, source, engineId: body.engineId, prompt: body.prompt, shortSide: shortSide as number | null, loraStrength: loraStrength as number | null, seed: body.seed as number,
    firstWindowOnly: body.firstWindowOnly === true,
  };
}

export interface LabV2vPlan {
  readonly source: {
    readonly key: string;
    readonly label: string;
    readonly kind: LabSourceRequest["kind"];
    readonly mediaKind: "image" | "video";
    readonly sha256: string;
    readonly byteLength: number;
    readonly facts: LabSourceFacts;
  };
  readonly engine: null | {
    readonly id: string;
    readonly label: string;
    readonly packageId: string;
    readonly revisionId: string;
    readonly triggerHint: string | null;
    readonly convention: string | null;
  };
  readonly prompt: { readonly bytes: number; readonly sha256: string };
  readonly slotValues: Readonly<Record<string, number>> | null;
  readonly outputSize: { readonly width: number; readonly height: number } | null;
  /** The size this clip starts at when none is chosen: its own, or the closest the ceiling can hold. Not part of the digest, which names the size rendered. */
  readonly defaultShortSide: number | null;
  readonly windows: readonly { readonly index: number; readonly startFrame: number; readonly frames: number }[];
  readonly windowFrames: number;
  readonly largestWindowPositions: number;
  readonly ceiling: { readonly positions: number; readonly status: "measured" | "unmeasured"; readonly note: string };
  /** The source has no audio: a silent track is derived for the graph, and the result stays silent. */
  readonly silentSource: boolean;
  /** Only the first window renders; the result is that window as the graph wrote it (no join, no source audio). */
  readonly firstWindowOnly: boolean;
  readonly outputFolder: string;
  readonly refusal: string | null;
  readonly planSha256: string | null;
}

export interface LabV2vDependencies {
  resolve: typeof resolveLabSource;
  probeVideo: typeof probeLabVideo;
  probeImage: typeof probeLabImage;
  hardwareProfileId(): string;
  importSource: typeof importLabChainSource;
  start: typeof startLabChain;
  newChainId(): string;
  /** The window ceiling the plan cuts against: the mode's own (lib/lab/lab-windows.ts). */
  ceiling(): LabLatentCeiling;
}

const DEFAULTS: LabV2vDependencies = {
  resolve: resolveLabSource,
  probeVideo: probeLabVideo,
  probeImage: probeLabImage,
  hardwareProfileId: () => currentRuntimePolicy().id,
  importSource: importLabChainSource,
  start: startLabChain,
  newChainId: () => randomUUID(),
  ceiling: () => LAB_MODES.v2v.latentCeiling!,
};

function planFor(request: LabV2vRequest, resolved: LabResolvedSource, facts: LabSourceFacts, dependencies: LabV2vDependencies): LabV2vPlan {
  const mode = LAB_MODES.v2v;
  const ceiling = dependencies.ceiling();
  const definition = mode.engines.find((engine) => engine.id === request.engineId) ?? null;
  const offer = labModeOffers(dependencies.hardwareProfileId()).find((entry) => entry.mode === "v2v")!.engines.find((engine) => engine.id === request.engineId) ?? null;
  const prompt = { bytes: Buffer.byteLength(request.prompt, "utf8"), sha256: sha256Hex(request.prompt) };
  const firstWindowOnly = request.firstWindowOnly === true;
  let refusal: string | null = null;
  let engine: LabV2vPlan["engine"] = null;
  let slotValues: Readonly<Record<string, number>> | null = null;
  let outputSize: LabV2vPlan["outputSize"] = null;
  let defaultShortSide: number | null = null;
  let windows: LabV2vPlan["windows"] = [];
  let windowFrames = 0;
  let largestWindowPositions = 0;

  if (resolved.mediaKind !== "video") refusal = "Video → Video takes a clip; that source is a picture.";
  else if (!definition || !offer) refusal = `No Video → Video effect ${request.engineId}.`;
  else if (!offer.offeredHere) refusal = offer.refusal ?? `${definition.label} does not run on this machine.`;
  else if (request.prompt.trim().length === 0) refusal = "Type the instruction: the Lab binds exactly what you type and adds nothing, not even the effect's trained word.";

  if (!refusal && definition && offer) {
    const packageId = offer.packages[1]?.packageId ?? null;
    const bound = packageId ? labPackageBinding("v2v", packageId) : null;
    /* No size chosen: the clip's own, or the closest this ceiling can hold (owner, 2026-12-16). */
    const clip = { width: facts.width, height: facts.height, frames: facts.frames! };
    defaultShortSide = clipEffectDefaultSize({
      sizes: definition.slotChoices?.shortSide ?? [],
      clip,
      doubles: definition.evenLatent,
      fits: (size) => (!definition.evenLatent || labEvenLatent(clip, size)) && labWindowing(clip, size, ceiling).refusal === null,
    });
    const chosenShortSide = request.shortSide ?? defaultShortSide;
    const slots = resolveLabSlotValues("v2v", {
      ...(chosenShortSide !== null ? { shortSide: chosenShortSide } : {}),
      ...(request.loraStrength !== null ? { loraStrength: request.loraStrength } : {}),
    }, { engineId: definition.id });
    if (!bound || "refusal" in bound) refusal = bound && "refusal" in bound ? bound.refusal : `${definition.label} has no graph for one clip.`;
    else if ("refusal" in slots) refusal = slots.refusal;
    else {
      engine = { id: definition.id, label: definition.label, packageId: bound.binding.packageId, revisionId: bound.binding.revisionId, triggerHint: definition.triggerHint ?? null, convention: definition.convention ?? null };
      /* Video → Video's rules are all numeric (a size and a strength), so every resolved value is a number. */
      slotValues = slots.values as Readonly<Record<string, number>>;
      const shortSide = slotValues.shortSide;
      if (definition.evenLatent && !labEvenLatent(facts, shortSide)) {
        refusal = `${definition.label} at ${shortSide}px would give this ${facts.width}x${facts.height} clip an odd latent side, which the x2 rearrange cannot take. Choose another size.`;
      } else {
        const windowing = labWindowing({ width: facts.width, height: facts.height, frames: facts.frames! }, shortSide, ceiling);
        if (windowing.refusal || !windowing.plan) refusal = windowing.refusal ?? "The clip cannot be cut into windows.";
        else if (ceiling.status === "unmeasured" && !firstWindowOnly) {
          /* UNMEASURED: ONE WATCHED WINDOW ONLY, as Upscale's x2 was watched (lib/lab/lab-upscale-server.ts); the Lab's door refuses anything else again. */
          refusal = `Video → Video's window ceiling is unmeasured (${ceiling.positions.toLocaleString("en-US")} latent positions, one watched window). Until the lead has watched one window render and the ceiling is measured, only "First window only" runs; a whole clip is not admitted.`;
        } else {
          windows = firstWindowOnly ? windowing.plan.slice(0, 1) : windowing.plan;
          windowFrames = windowing.maxWindowFrames;
          largestWindowPositions = windowing.largestWindowPositions;
          outputSize = labGenerationSize(facts, shortSide);
        }
      }
    }
  }
  const silentSource = resolved.mediaKind === "video" && facts.audioCodec === null;
  const core = {
    version: 1,
    source: { key: labSourceKey(request.source), sha256: resolved.sha256, byteLength: resolved.byteLength, facts },
    engine,
    prompt: { ...prompt, text: request.prompt },
    seed: request.seed,
    slotValues,
    windows,
    /* Only when asked: a whole-clip plan digests exactly as it did before the field existed. */
    ...(firstWindowOnly ? { firstWindowOnly: true } : {}),
  };
  return {
    source: { key: labSourceKey(request.source), label: resolved.label, kind: request.source.kind, mediaKind: resolved.mediaKind, sha256: resolved.sha256, byteLength: resolved.byteLength, facts },
    engine,
    prompt,
    slotValues,
    outputSize,
    defaultShortSide,
    windows,
    windowFrames,
    largestWindowPositions,
    ceiling: { positions: ceiling.positions, status: ceiling.status, note: ceiling.note },
    silentSource,
    firstWindowOnly,
    outputFolder: labPlannedOutputFolder(resolved),
    refusal,
    planSha256: refusal ? null : labPlanDigest(core),
  };
}

async function resolveAndProbe(request: LabV2vRequest, dependencies: LabV2vDependencies) {
  let resolved: LabResolvedSource;
  try {
    resolved = await dependencies.resolve(request.source);
  } catch (error) {
    if (error instanceof LabSourceError) throw new LabToolError(error.message, error.status);
    throw error;
  }
  return { resolved, facts: await labSourceFacts(resolved, dependencies) };
}

/** The pre-render plan: frames, windows and latent positions against the ceiling, before anything runs. A read. */
export async function planLabV2v(request: LabV2vRequest, overrides: Partial<LabV2vDependencies> = {}): Promise<LabV2vPlan> {
  const dependencies = { ...DEFAULTS, ...overrides };
  const { resolved, facts } = await resolveAndProbe(request, dependencies);
  return planFor(request, resolved, facts, dependencies);
}

/** Render: admit exactly the plan the page showed, as a chain of window Runs. */
export async function admitLabV2v(request: LabV2vRequest & { readonly planSha256: string }, overrides: Partial<LabV2vDependencies> = {}): Promise<LabChainRecord> {
  const dependencies = { ...DEFAULTS, ...overrides };
  const { resolved, facts } = await resolveAndProbe(request, dependencies);
  const plan = planFor(request, resolved, facts, dependencies);
  if (plan.refusal) throw new LabToolError(plan.refusal);
  if (plan.planSha256 !== request.planSha256) {
    throw new LabToolError("The plan changed since the page showed it (the clip, the effect or the machine moved); look at it again before rendering.");
  }
  const imported = await dependencies.importSource(resolved, facts, { exactFrames: true });
  const chainId = dependencies.newChainId();
  const container = labMasterContainer(facts.audioCodec);
  const spec: LabChainSpec = {
    version: 1,
    label: `${plan.engine!.label} · ${plan.slotValues!.shortSide}px${plan.firstWindowOnly ? " · first window" : ""}`,
    target: null,
    model: {
      mode: "v2v",
      engineId: plan.engine!.id,
      packageId: plan.engine!.packageId,
      expectedRevision: plan.engine!.revisionId,
      prompt: request.prompt,
      promptFrom: "your words, as typed",
      seed: request.seed,
      slotValues: plan.slotValues!,
      outputSize: plan.outputSize!,
      tenBit: false,
      ceiling: { positions: plan.ceiling.positions, status: plan.ceiling.status },
      largestWindowPositions: plan.largestWindowPositions,
    },
    finalize: "remux",
    geometry: null,
    firstWindowOnly: plan.firstWindowOnly,
    output: labChainOutputLocation(resolved, chainId, `v2v-${plan.engine!.id}`, container),
    planSha256: plan.planSha256!,
  };
  return dependencies.start({ chainId, tool: "v2v", engine: plan.engine!.id, source: imported.source, spec, windows: plan.windows });
}
