import { evaluateGraphInput, isGraphLink, type GraphLike } from "@/lib/lab/viz/graph-math";
import type { FilmRunnerStatus } from "@/lib/film/soundtrack-model";
import { FILM_ARRIVAL_INSTRUMENT, FILM_ARRIVAL_MEASUREMENT } from "@/lib/film/arrival-event";

/**
 * THE ARRIVAL MAP: the pure half (Visualize v2, #3). Client-safe.
 *
 * A bridge (`ltx25-i2v-bridge`) opens on one still and lands on another.
 * `lib/qa/arrival_map.py` paints every pixel of the edit between them by the
 * frame it arrived, and places each frame on a blend plane: its best mix of
 * two ends (across) and what is neither (up). A cut steps across in one frame,
 * a dissolve slides along the floor, a transformation arcs up.
 *
 * This module is what the route and the page share: the receipt event's
 * shape, the owner's four known answers the plane is calibrated against, and
 * what the executed bridge graph says about its guides, read BY LINK.
 *
 * Nothing here judges a set piece. The plot names a cut (a one-frame step of
 * the mix) and nothing else; the arc is a size, drawn beside the known
 * answers, and a change of colour is a per-pixel mix, so it can read as a
 * dissolve.
 */

/* The event's key, instrument and name live in a leaf the GPU worker can import (arrival-event.ts). */
export { FILM_ARRIVAL_EVENT_KEY, FILM_ARRIVAL_INSTRUMENT, FILM_ARRIVAL_MEASUREMENT } from "@/lib/film/arrival-event";

/**
 * Only these packages make bridges: a clip conditioned on a start AND an end
 * frame. Held equal to `LTX_BRIDGE_PACKAGE_ID` and `LTX_BRIDGE_CRF12_PACKAGE_ID`
 * (lib/comfy/ltx-package-selection.ts) by tests/film-arrival.test.mjs. The
 * package is read from the Run's receipt, never from the shot: film 5e658fe5's
 * shots say `ltx25-i2v-bridge` and their Runs executed the CRF 12 twin.
 */
export const FILM_ARRIVAL_PACKAGES = Object.freeze(["ltx25-i2v-bridge", "ltx25-i2v-bridge-crf12"] as const);

export function isArrivalPackage(packageId: unknown): boolean {
  return typeof packageId === "string" && (FILM_ARRIVAL_PACKAGES as readonly string[]).includes(packageId);
}

/** The map's two reserved values (arrival_map.py's OUTSIDE and NEVER). */
export const ARRIVAL_OUTSIDE = 65534;
export const ARRIVAL_NEVER = 65535;

export type FilmArrivalKnownKind = "cut" | "dissolve" | "continuous";

export interface FilmArrivalKnownAnswer {
  readonly runId: string;
  readonly projectId: string;
  readonly shot: string;
  readonly kind: FilmArrivalKnownKind;
  readonly answer: string;
}

/**
 * THE OWNER'S KNOWN ANSWERS (scratch project 2a2a0755 "Bridge
 * transformations", seen by eye 2026-09-25 and each confirmed again by
 * opening its frames 2026-09-27). The plane's reference trails; the FIRST
 * EXPERIMENT (MEASURED_REFERENCE §8cb) separated the dissolve from the
 * continuous one by 0.190 against the clips' own ends.
 */
export const FILM_ARRIVAL_KNOWN_ANSWERS: readonly FilmArrivalKnownAnswer[] = Object.freeze([
  { runId: "f3990125-0bea-4fbb-aacd-ffb2b681d406", projectId: "2a2a0755-6dce-4f73-8e0a-3aa0523496dc", shot: "camera A", kind: "cut", answer: "a hard cut at frame 69 of 89: the landing is another angle and another pose" },
  { runId: "e39a762d-bc3b-4b54-82f6-e98bc88a3c35", projectId: "2a2a0755-6dce-4f73-8e0a-3aa0523496dc", shot: "journey A", kind: "cut", answer: "a hard cut at frame 36 of 89: the landing is another place" },
  { runId: "300208f9-1da9-443c-815e-f9bedc3f384a", projectId: "2a2a0755-6dce-4f73-8e0a-3aa0523496dc", shot: "transform A", kind: "dissolve", answer: "a dissolve at about 2.2 s: the landing was drawn separately" },
  { runId: "101c2b30-bcae-4e30-895b-cdc3bc0699ff", projectId: "2a2a0755-6dce-4f73-8e0a-3aa0523496dc", shot: "edit A", kind: "continuous", answer: "continuous, lump to pot to vase: the landing is an edit of the opening" },
] as const);

/* ---------------------------------------------------------- the event -- */

export interface FilmArrivalShape {
  readonly jump: number;
  readonly jumpAt: number;
  readonly framesBetween: number;
  readonly restStart: number;
  readonly restEnd: number;
  readonly alphaStart: number;
  readonly alphaEnd: number;
  readonly arc: number | null;
  readonly arcAt: number | null;
}

/** One pair of ends: the clip's own first and last frames, or the two stills. */
export interface FilmArrivalPair {
  readonly frames: number;
  readonly eventShare: number;
  readonly arrivedShare: number | null;
  readonly neverShare: number | null;
  readonly arrivalCurve: readonly number[];
  readonly arrivalFrames: { readonly p10: number | null; readonly p50: number | null; readonly p90: number | null } | null;
  readonly trail: { readonly alpha: readonly number[]; readonly rest: readonly number[] };
  readonly shape: FilmArrivalShape | null;
  readonly floor: { readonly share: number | null; readonly curve: readonly number[]; readonly rule: string };
}

export interface FilmArrivalCamera {
  readonly region: string;
  readonly pairs: number;
  readonly cutFrames: readonly number[];
  readonly maxShiftPx: number;
  readonly maxScaleChange: number;
  readonly endShiftPx: number;
  readonly limits: { readonly shiftPx: number; readonly scale: number };
  readonly moved: boolean;
}

export interface FilmArrivalFile {
  readonly file: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface FilmArrivalDistances {
  readonly firstFrameToOpening: number;
  readonly lastFrameToLanding: number;
  readonly lastFrameToLandingInEvent: number;
  readonly landingToOpeningInEvent: number;
  readonly unit: string;
}

/** What one bridge's `measurements:arrival:v1` holds. */
export interface FilmArrivalMeasurement {
  readonly runId: string;
  readonly outputSha256: string;
  readonly recordedAt: string;
  readonly state: "measured" | "refused";
  readonly refusal: string | null;
  readonly clip: { readonly frames: number; readonly fps: number; readonly width: number; readonly height: number };
  readonly analysis: { readonly width: number; readonly height: number; readonly blurSigma: number; readonly maskTau: number; readonly cutJump: number };
  /** The exact bytes the bridge was conditioned on, hashed when measured. */
  readonly inputs: { readonly opening: { readonly sha256: string; readonly file: string }; readonly landing: { readonly sha256: string; readonly file: string } };
  readonly ends: FilmArrivalPair;
  readonly stills: FilmArrivalPair;
  readonly cut: { readonly frame: number; readonly step: number } | null;
  readonly distances: FilmArrivalDistances;
  readonly camera: FilmArrivalCamera | null;
  readonly files: { readonly ends?: FilmArrivalFile; readonly stills?: FilmArrivalFile; readonly edit?: FilmArrivalFile };
  /** The sha256 of arrival_map.py as it ran. */
  readonly instrumentSourceSha256: string;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const SHA256 = /^[a-f0-9]{64}$/;

/** The arrival measurement an event carries, or null when it is not one this build wrote. */
export function parseArrivalPayload(runId: string, payload: unknown, recordedAt: string): FilmArrivalMeasurement | null {
  const body = object(payload);
  const sha = body?.artifactSha256;
  const entries = Array.isArray(body?.measurements) ? (body!.measurements as unknown[]) : [];
  const entry = entries.map(object).find((candidate) => candidate?.name === FILM_ARRIVAL_MEASUREMENT && object(candidate.instrument)?.id === FILM_ARRIVAL_INSTRUMENT.id);
  const value = object(entry?.value);
  if (typeof sha !== "string" || !SHA256.test(sha) || !value) return null;
  const ends = object(value.ends);
  const stills = object(value.stills);
  const inputs = object(value.inputs);
  if (!ends || !stills || !inputs || !object(ends.trail) || (value.state !== "measured" && value.state !== "refused")) return null;
  return { ...(value as unknown as Omit<FilmArrivalMeasurement, "runId" | "outputSha256" | "recordedAt">), runId, outputSha256: sha, recordedAt } as FilmArrivalMeasurement;
}

/** How much of the take the event's arrival spread over: p10 to p90 of the arrival frames, as a share of the take. */
export function arrivalSpread(pair: FilmArrivalPair | null | undefined): number | null {
  const frames = pair?.arrivalFrames;
  if (!pair || !frames || frames.p10 === null || frames.p90 === null || pair.frames < 2) return null;
  return (frames.p90 - frames.p10) / (pair.frames - 1);
}

/* ------------------------------------------------------ the graph, by link -- */

export interface FilmBridgeGuideImage {
  /** 1-based, as the node numbers its inputs. */
  readonly slot: number;
  /** The latent frame the image is written into: 0 the first, -1 the last. */
  readonly latentIndex: number | null;
  readonly strength: number | null;
  /** The file the LoadImage at the end of the link loaded. */
  readonly file: string | null;
  readonly loadNodeId: string | null;
}

export interface FilmBridgeGuide {
  readonly nodeId: string;
  readonly classType: string;
  /** The sampler whose latent it conditions, and that sampler's place in latent order (1-based). */
  readonly samplerNodeId: string;
  readonly stage: number;
  readonly images: readonly FilmBridgeGuideImage[];
}

export interface FilmBridgeGraph {
  readonly guides: readonly FilmBridgeGuide[];
  /** The frames the graph generates (its empty latent's length) and their latent frames. */
  readonly frames: number | null;
  readonly latentFrames: number | null;
  /** The frames the graph keeps after decoding (an `ImageFromBatch` before the video), when it trims. */
  readonly kept: { readonly nodeId: string; readonly start: number; readonly length: number } | null;
  /** Where the landing guide sits, in pixel frames, and whether the delivered clip reaches it. */
  readonly landingSlab: { readonly latentFrame: number; readonly firstFrame: number; readonly lastFrame: number; readonly delivered: boolean } | null;
  readonly seeds: readonly { readonly stage: number; readonly nodeId: string; readonly value: number }[];
}

interface Node {
  readonly id: string;
  readonly classType: string;
  readonly inputs: Record<string, unknown>;
}

const LATENT_INPUTS = ["latent_image", "latent", "samples", "video_latent", "av_latent"] as const;
const IMAGE_INPUTS = ["image", "input", "images", "pixels"] as const;

function nodes(graph: GraphLike): Map<string, Node> {
  const out = new Map<string, Node>();
  for (const [id, raw] of Object.entries(graph)) {
    const node = object(raw);
    if (!node || typeof node.class_type !== "string") continue;
    out.set(id, { id, classType: node.class_type, inputs: object(node.inputs) ?? {} });
  }
  return out;
}

function linkOf(node: Node, input: string): string | null {
  const value = node.inputs[input];
  return isGraphLink(value) ? value[0] : null;
}

function numeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value);
  return null;
}

/** Follow an image link back to the LoadImage it starts from (through resizes and preprocessing). */
function loadImageOf(byId: ReadonlyMap<string, Node>, start: string | null): Node | null {
  const seen = new Set<string>();
  let id = start;
  while (id && !seen.has(id)) {
    seen.add(id);
    const node = byId.get(id);
    if (!node) return null;
    if (node.classType === "LoadImage") return node;
    id = IMAGE_INPUTS.map((input) => linkOf(node, input)).find((next): next is string => Boolean(next)) ?? null;
  }
  return null;
}

function guideImages(byId: ReadonlyMap<string, Node>, node: Node): FilmBridgeGuideImage[] {
  const images: FilmBridgeGuideImage[] = [];
  const slots = Object.keys(node.inputs)
    .map((key) => /^num_images\.image_(\d+)$/.exec(key))
    .filter((match): match is RegExpExecArray => Boolean(match))
    .map((match) => Number(match[1]))
    .sort((left, right) => left - right);
  if (slots.length > 0) {
    for (const slot of slots) {
      const load = loadImageOf(byId, linkOf(node, `num_images.image_${slot}`));
      const file = load?.inputs.image;
      images.push({
        slot,
        latentIndex: numeric(node.inputs[`num_images.index_${slot}`]),
        strength: numeric(node.inputs[`num_images.strength_${slot}`]),
        file: typeof file === "string" ? file : null,
        loadNodeId: load?.id ?? null,
      });
    }
    return images;
  }
  const load = loadImageOf(byId, linkOf(node, "image"));
  const file = load?.inputs.image;
  return [{ slot: 1, latentIndex: 0, strength: numeric(node.inputs.strength), file: typeof file === "string" ? file : null, loadNodeId: load?.id ?? null }];
}

/**
 * What the executed bridge graph says about its guides, read by link: each
 * sampler's latent is walked back to the in-place image nodes on it, each of
 * their images back to the LoadImage it came from, and the decoded frames
 * forward to the video through any trim. Node ids are only ever reported.
 */
export function bridgeGraphFacts(graph: GraphLike | null): FilmBridgeGraph | null {
  if (!graph) return null;
  const byId = nodes(graph);
  const samplers = [...byId.values()].filter((node) => linkOf(node, "sigmas") && linkOf(node, "latent_image"));
  const isSampler = (id: string) => samplers.some((sampler) => sampler.id === id);
  const walk = (sampler: Node) => {
    const found: { guides: Node[]; after: string | null; empty: Node | null } = { guides: [], after: null, empty: null };
    const queue = [linkOf(sampler, "latent_image")].filter((id): id is string => Boolean(id));
    const seen = new Set<string>();
    while (queue.length) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      if (isSampler(id)) { found.after ??= id; continue; }
      const node = byId.get(id);
      if (!node) continue;
      if (/ImgToVideoInplace/.test(node.classType)) found.guides.push(node);
      if (node.classType === "EmptyLTXVLatentVideo") found.empty ??= node;
      for (const input of LATENT_INPUTS) {
        const next = linkOf(node, input);
        if (next) queue.push(next);
      }
    }
    return found;
  };
  const walked = new Map(samplers.map((sampler) => [sampler.id, walk(sampler)]));
  const depth = (id: string, seen: Set<string> = new Set()): number => {
    const after = walked.get(id)?.after ?? null;
    return !after || seen.has(after) ? 0 : 1 + depth(after, new Set(seen).add(id));
  };
  const ordered = [...samplers].sort((left, right) => depth(left.id) - depth(right.id) || left.id.localeCompare(right.id, "en", { numeric: true }));
  const guides: FilmBridgeGuide[] = [];
  const seeds: FilmBridgeGraph["seeds"][number][] = [];
  let empty: Node | null = null;
  ordered.forEach((sampler, index) => {
    const found = walked.get(sampler.id)!;
    empty ??= found.empty;
    for (const node of found.guides) {
      guides.push({ nodeId: node.id, classType: node.classType, samplerNodeId: sampler.id, stage: index + 1, images: guideImages(byId, node) });
    }
    const noise = byId.get(linkOf(sampler, "noise") ?? "");
    const value = noise ? evaluateGraphInput(graph, noise.inputs.noise_seed ?? noise.inputs.seed) : null;
    if (noise && value !== null) seeds.push({ stage: index + 1, nodeId: noise.id, value });
  });
  const emptyNode = empty as Node | null;
  const frames = emptyNode ? evaluateGraphInput(graph, emptyNode.inputs.length) : null;
  const latentFrames = frames !== null && frames >= 1 ? Math.floor((frames - 1) / 8) + 1 : null;
  /* The decoded frames on their way to the video: an ImageFromBatch there keeps a window of them. */
  let kept: FilmBridgeGraph["kept"] = null;
  const video = [...byId.values()].find((node) => node.classType === "CreateVideo");
  const trim = video ? byId.get(linkOf(video, "images") ?? "") : undefined;
  if (trim?.classType === "ImageFromBatch") {
    const start = evaluateGraphInput(graph, trim.inputs.batch_index);
    const length = evaluateGraphInput(graph, trim.inputs.length);
    if (start !== null && length !== null) kept = { nodeId: trim.id, start, length };
  }
  let landingSlab: FilmBridgeGraph["landingSlab"] = null;
  const landing = guides.find((guide) => guide.stage === 1)?.images.find((image) => image.latentIndex !== null && image.latentIndex < 0);
  if (landing && latentFrames !== null) {
    const latentFrame = latentFrames + landing.latentIndex!;
    const firstFrame = latentFrame === 0 ? 0 : 8 * latentFrame - 7;
    const lastFrame = 8 * latentFrame;
    const delivered = kept ? kept.start + kept.length - 1 >= firstFrame : true;
    landingSlab = { latentFrame, firstFrame, lastFrame, delivered };
  }
  return { guides, frames, latentFrames, kept, landingSlab, seeds };
}

/** The ComfyUI output counter in a saved file's name (`_00002_` is a take the QA gate re-rolled), or null. */
export function outputCounter(filename: string | null | undefined): string | null {
  const match = typeof filename === "string" ? /_(\d{5})_\.[A-Za-z0-9]+$/.exec(filename) : null;
  return match ? match[1] : null;
}

/* ------------------------------------------------------------ the view -- */

export type FilmArrivalState = "measured" | "refused" | "not measured" | "no receipt" | "output changed";

/** One bridge as a tile under the Score: where it plays, what it lands on, and its trail. */
export interface FilmSetPieceView {
  readonly shotId: string;
  readonly index: number;
  readonly label: string;
  readonly start: number;
  readonly end: number;
  readonly packageId: string | null;
  readonly runId: string;
  readonly landing: { readonly shotId: string; readonly index: number; readonly label: string } | null;
  readonly state: FilmArrivalState;
  readonly reason: string | null;
  readonly summary: {
    readonly frames: number;
    readonly fps: number;
    readonly cut: { readonly frame: number; readonly step: number } | null;
    readonly arc: number | null;
    readonly spread: number | null;
    readonly eventShare: number;
    readonly floor: number | null;
    readonly cameraMoved: boolean;
  } | null;
  /** The trail against the clip's own ends, the plane's primary pair. */
  readonly trail: FilmArrivalPair["trail"] | null;
}

export interface FilmArrivalReference {
  readonly runId: string;
  readonly shot: string;
  readonly kind: FilmArrivalKnownKind;
  readonly answer: string;
  readonly state: FilmArrivalState;
  readonly reason: string | null;
  readonly cameraMoved: boolean;
  readonly cut: { readonly frame: number; readonly step: number } | null;
  readonly arc: { readonly ends: number | null; readonly stills: number | null };
  readonly trails: { readonly ends: FilmArrivalPair["trail"]; readonly stills: FilmArrivalPair["trail"] } | null;
}

export interface FilmArrivalFilmView {
  readonly projectId: string;
  readonly fps: number;
  readonly setPieces: readonly FilmSetPieceView[];
  readonly references: readonly FilmArrivalReference[];
  readonly runner: FilmRunnerStatus;
}

export interface FilmArrivalImage {
  readonly url: string;
  readonly sha256: string | null;
  /** Where the sha came from: the receipt (bound), or these bytes hashed now. */
  readonly shaSource: string;
}

/** One set piece opened in full. */
export interface FilmArrivalShotView {
  readonly projectId: string;
  readonly piece: FilmSetPieceView;
  readonly opening: FilmArrivalImage & { readonly keyframeRunId: string | null };
  readonly landing: (FilmArrivalImage & {
    readonly keyframeRunId: string | null;
    /** The landing still's still direction names the opening as its source: the edit lineage. */
    readonly lineage: { readonly kind: string | null; readonly sourceSha256: string | null; readonly matchesOpening: boolean } | null;
    /** Whether the next shot's keyframe is still the bytes the bridge was given as its end frame. */
    readonly sameAsEndFrame: boolean | null;
  }) | null;
  readonly bridge: {
    readonly url: string;
    readonly runId: string;
    readonly outputSha256: string | null;
    readonly packageId: string | null;
    readonly seed: { readonly stage1: number | null; readonly stage2: number | null };
    readonly outputCounter: string | null;
    readonly graph: FilmBridgeGraph | null;
    readonly graphSha256: string | null;
  };
  readonly measurement: FilmArrivalMeasurement | null;
  readonly instrumentCurrent: boolean | null;
  readonly references: readonly FilmArrivalReference[];
}

/** The map kinds the route serves as bytes. */
export const FILM_ARRIVAL_MAPS = ["ends", "stills", "edit"] as const;
export type FilmArrivalMapKind = (typeof FILM_ARRIVAL_MAPS)[number];

export function filmArrivalMapKind(value: unknown): FilmArrivalMapKind | null {
  return FILM_ARRIVAL_MAPS.includes(value as FilmArrivalMapKind) ? (value as FilmArrivalMapKind) : null;
}
