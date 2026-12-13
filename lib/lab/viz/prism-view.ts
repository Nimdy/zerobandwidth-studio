/**
 * THE PRISM LAYER, AS THE TAKE VIEW DRAWS IT (Visualize v2 #1, slice 2,
 * 2026-09-27; pure, client-safe).
 *
 * The Prism route (`GET /api/lab/runs/[id]/prism`, lib/lab/lab-prism-derive-server.ts)
 * derives every number from the take's own re-hashed tap tensors and carries
 * the take's standing under its lane's recorded parity verdict. This module
 * reads that answer and turns it into what the stage and its lanes draw, and
 * decides nothing the answer does not say:
 *
 *   steps            stage 1's steps, then stage 2's, each with the two σ the
 *                    tap recorded for it: a scrubber moves between them with
 *                    HARD CUTS, never an interpolated step or σ
 *   lanes            one per arm the take recorded: its relative L2 per step,
 *                    beside the real guess's own step change (the ruler), so
 *                    a size has a scale; the audio stream's change under the
 *                    audio standing's own words
 *   paint            one latent frame of the token map (a sequential ramp on
 *                    one hue, fixed per arm across the whole take so a hard
 *                    cut shows a real change of size), of a depiction, and of
 *                    the map over the real depiction
 *   verdict chip     the lane's recorded verdict (PASS and its scope, pending,
 *                    another state, or none) and this take's standing, both
 *                    read from the answer; "observational" is printed only
 *                    where the standing says so, and for an arm only where
 *                    THAT ARM's standing says so (an arm the gate never
 *                    exercised is never observational)
 *   stamp            what a saved Prism frame carries: digests, standing,
 *                    arm, step, labels; no words (the answer holds none)
 *
 * `prismViewSelftest` holds each of these against a synthetic answer known by
 * construction; the layer draws nothing while it fails.
 */

import { sigmaText } from "@/lib/lab/viz/stage-readout";
import type { VizKeyAction } from "@/lib/lab/viz/viz-keys";

// ---------------------------------------------------------------- the answer

export type PrismStandingKind = "observational" | "unverified-observation" | "never-observational";

export interface PrismStanding {
  readonly standing: PrismStandingKind;
  readonly label: string;
  readonly reason: string;
}

export interface PrismVerdictRun {
  readonly role: string;
  readonly runId: string;
  readonly revision: string;
  readonly video: string | null;
  readonly audio: string | null;
  readonly seeds: readonly number[];
  readonly memoryPolicy: string | null;
}

export interface PrismVerdict {
  readonly completedWorkload?: { readonly sha256: string; readonly policySha256: string; readonly claim: "completed-observation-workload"; readonly concurrency: "not-established"; readonly callbacks: readonly [1, 2] } | null;
  readonly exactDecodedScope?: { readonly decoder: string; readonly frames: number; readonly pixelFormat: string } | null;
  readonly exactScope?: { readonly sha256: string; readonly manifestSha256: string; readonly adapterSha256: string | null; readonly adapterStrength: number | null; readonly seeds: readonly unknown[]; readonly geometry: Readonly<Record<string, unknown>> } | null;
  readonly receiptEvidence?: { readonly eventId: string; readonly sequence: number } | null;
  readonly lane: string;
  readonly state: string;
  readonly verdict: string | null;
  readonly scope: string | null;
  readonly streams: readonly string[];
  readonly audio: string | null;
  readonly certifies: readonly string[];
  readonly certifiedRevision: string | null;
  readonly cockpitTapsSha256: string | null;
  /** The arms the gate's arm take ran and recorded: the only arms it says anything about. */
  readonly exercisedArms?: readonly string[];
  readonly memoryPolicy?: string | null;
  readonly runs: readonly PrismVerdictRun[];
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly verdictFile: { readonly path: string; readonly sha256: string; readonly bytes: number; readonly sparkPath: string } | null;
  readonly pending: { readonly sparkDir: string; readonly startedAt: string | null; readonly note: string } | null;
}

export interface PrismArmStepWire {
  readonly sha256: string;
  readonly relL2: number | null;
  readonly audioRel: number | null;
  readonly audioStanding: string;
  readonly channelConstant: { readonly normShare: number | null; readonly energyShare: number | null } | null;
  readonly map: { readonly scale: number | null; readonly max: number | null; readonly median: number | null; readonly p995: number | null; readonly top10EnergyShare: number | null };
  readonly direction: { readonly intoStep: number | null; readonly outOfStep: number | null };
  readonly perLatentFrame: readonly (number | null)[];
}

export interface PrismStepWire {
  readonly step: number;
  readonly sigma: number | null;
  readonly sigmaNext: number | null;
  readonly real: { readonly path: string; readonly sha256: string } | null;
  readonly ruler: { readonly intoStep: number | null; readonly outOfStep: number | null } | null;
  readonly arms: Readonly<Record<string, PrismArmStepWire | null>>;
}

export interface PrismStageWire {
  readonly stage: string;
  readonly seed: number | null;
  readonly sigmas: readonly number[];
  readonly grid: { readonly frames: number; readonly height: number; readonly width: number } | null;
  readonly cellPixels: { readonly width: number; readonly height: number } | null;
  readonly steps: readonly PrismStepWire[];
}

export interface PrismArmLabelWire {
  readonly arm: string;
  readonly kind: string;
  readonly tag: string;
  readonly meaning: string;
  readonly oneStep: string;
  readonly textArm: boolean;
}

export interface PrismLabelsWire {
  readonly oneStep: string;
  readonly depiction: string;
  readonly depictionFrameZero: string;
  readonly latentSpace: string;
  readonly words: string;
  readonly map: string;
  readonly ruler: string;
  readonly direction: string;
  readonly channelConstant: string;
  readonly seed: string;
  readonly song: { readonly drawn: boolean; readonly reason: string };
}

export interface PrismIndex {
  readonly runId: string;
  readonly schema: string;
  readonly artifactSha256: string;
  readonly packageId: string;
  readonly revisionId: string | null;
  readonly lane: "i2v" | "a2v" | null;
  /** The real pass (video), the audio stream, and each arm's own lane. */
  readonly standing: { readonly video: PrismStanding; readonly audio: PrismStanding; readonly arms: Readonly<Record<string, PrismStanding>> };
  readonly verdict: PrismVerdict | null;
  readonly labels: PrismLabelsWire;
  readonly arms: readonly PrismArmLabelWire[];
  readonly stages: readonly PrismStageWire[];
  readonly latentFrames: string;
  readonly depictionTable: { readonly fileSha256?: string } & Record<string, unknown>;
  readonly problems: readonly string[];
}

export class PrismViewError extends Error {}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const STANDINGS: readonly PrismStandingKind[] = ["observational", "unverified-observation", "never-observational"];

function standingOf(value: unknown, what: string): PrismStanding {
  if (!isObject(value) || !STANDINGS.includes(value.standing as PrismStandingKind) || typeof value.label !== "string" || typeof value.reason !== "string") {
    throw new PrismViewError(`The Prism answer's ${what} standing is not one the route writes.`);
  }
  return { standing: value.standing as PrismStandingKind, label: value.label, reason: value.reason };
}

/**
 * The route's index, checked for the fields the layer draws from. Anything
 * else is refused, so a malformed answer never draws as a plausible picture.
 */
export function readPrismIndex(body: unknown): PrismIndex {
  if (!isObject(body)) throw new PrismViewError("The Prism answer is not an object.");
  if (typeof body.runId !== "string" || typeof body.packageId !== "string") throw new PrismViewError("The Prism answer names no Run or package.");
  if (!isObject(body.standing)) throw new PrismViewError("The Prism answer carries no standing.");
  const video = standingOf(body.standing.video, "video");
  const audio = standingOf(body.standing.audio, "audio");
  if (!isObject(body.labels) || typeof (body.labels as Record<string, unknown>).oneStep !== "string") throw new PrismViewError("The Prism answer carries no labels.");
  if (!Array.isArray(body.arms) || !Array.isArray(body.stages)) throw new PrismViewError("The Prism answer lists no arms or stages.");
  for (const stage of body.stages as unknown[]) {
    if (!isObject(stage) || typeof stage.stage !== "string" || !Array.isArray(stage.steps) || !Array.isArray(stage.sigmas)) throw new PrismViewError("A Prism stage is malformed.");
  }
  /* Every arm's own standing: an answer that names no standing for an arm it lists is refused, never drawn under the take's. */
  const armStandings = isObject(body.standing.arms) ? body.standing.arms : null;
  if (!armStandings) throw new PrismViewError("The Prism answer carries no standing per arm.");
  const arms: Record<string, PrismStanding> = {};
  for (const entry of body.arms as unknown[]) {
    const arm = isObject(entry) && typeof entry.arm === "string" ? entry.arm : null;
    if (!arm) throw new PrismViewError("A Prism arm is malformed.");
    arms[arm] = standingOf(armStandings[arm], `${arm} arm's`);
  }
  const lane = body.lane === "i2v" || body.lane === "a2v" ? body.lane : null;
  return { ...(body as unknown as PrismIndex), lane, standing: { video, audio, arms } };
}

// ---------------------------------------------------------------- the steps

export interface PrismStepRef {
  /** Position in the whole take's sequence: stage 1's steps, then stage 2's. */
  readonly index: number;
  readonly stage: string;
  /** 1-based stage number in the answer's order. */
  readonly stageNumber: number;
  readonly step: number;
  readonly stageSteps: number;
  /** The two σ the tap recorded for this step, exactly: the one the model ran at and the one it stepped to. */
  readonly sigma: number | null;
  readonly sigmaNext: number | null;
}

/** Every step of the take in order. A scrubber moves between these and never between them. */
export function prismSteps(index: Pick<PrismIndex, "stages">): readonly PrismStepRef[] {
  const out: PrismStepRef[] = [];
  index.stages.forEach((stage, stageIndex) => {
    for (const step of stage.steps) {
      out.push({
        index: out.length,
        stage: stage.stage,
        stageNumber: stageIndex + 1,
        step: step.step,
        stageSteps: stage.steps.length,
        sigma: typeof step.sigma === "number" ? step.sigma : null,
        sigmaNext: typeof step.sigmaNext === "number" ? step.sigmaNext : null,
      });
    }
  });
  return out;
}

/** σ as the tap recorded it (float32), shown to six significant figures: 0.9750000238 is 0.975. */
export function prismSigmaText(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "not recorded";
  return sigmaText(Number(value.toPrecision(6)));
}

export function prismStepSigmaText(step: Pick<PrismStepRef, "sigma" | "sigmaNext">): string {
  return `σ ${prismSigmaText(step.sigma)} → ${prismSigmaText(step.sigmaNext)}`;
}

export function prismStageName(stage: string): string {
  const match = /^stage(\d+)$/.exec(stage);
  return match ? `stage ${match[1]}` : stage;
}

// ---------------------------------------------------------------- the selection

export interface PrismSelection {
  readonly stage: string;
  readonly step: number;
  readonly arm: string;
  /** 0 is the take's frame 0 alone; k is frames 8k-7..8k. */
  readonly latentFrame: number;
}

export function prismStepAt(index: Pick<PrismIndex, "stages">, selection: Pick<PrismSelection, "stage" | "step">): PrismStepRef | null {
  return prismSteps(index).find((entry) => entry.stage === selection.stage && entry.step === selection.step) ?? null;
}

export function prismStageOf(index: Pick<PrismIndex, "stages">, stage: string): PrismStageWire | null {
  return index.stages.find((entry) => entry.stage === stage) ?? null;
}

export function prismArmStep(index: Pick<PrismIndex, "stages">, selection: Pick<PrismSelection, "stage" | "step" | "arm">): PrismArmStepWire | null {
  const stage = prismStageOf(index, selection.stage);
  return stage?.steps.find((entry) => entry.step === selection.step)?.arms[selection.arm] ?? null;
}

/** The stage's latent frames, from its grid (1 when the answer has none). */
function latentFramesOf(index: Pick<PrismIndex, "stages">, stage: string): number {
  return Math.max(1, prismStageOf(index, stage)?.grid?.frames ?? 1);
}

/**
 * Where the layer opens: the link's selection when it names a step, arm and
 * frame this take recorded; otherwise stage 1's first step, the first arm,
 * and the latent frame where that arm's delta is largest at that step.
 */
export function prismDefaultSelection(index: Pick<PrismIndex, "stages" | "arms">, requested: Partial<PrismSelection> | null = null): PrismSelection | null {
  const steps = prismSteps(index);
  const arms = index.arms.map((entry) => entry.arm);
  if (steps.length === 0 || arms.length === 0) return null;
  const at = requested ? steps.find((entry) => entry.stage === requested.stage && entry.step === requested.step) ?? steps[0] : steps[0];
  const arm = requested?.arm && arms.includes(requested.arm) ? requested.arm : arms[0];
  const frames = latentFramesOf(index, at.stage);
  if (requested && typeof requested.latentFrame === "number" && Number.isSafeInteger(requested.latentFrame) && requested.latentFrame >= 0 && requested.latentFrame < frames) {
    return { stage: at.stage, step: at.step, arm, latentFrame: requested.latentFrame };
  }
  const profile = prismArmStep(index, { stage: at.stage, step: at.step, arm })?.perLatentFrame ?? [];
  let best = 0;
  profile.forEach((value, frame) => { if (typeof value === "number" && value > (profile[best] ?? -Infinity)) best = frame; });
  return { stage: at.stage, step: at.step, arm, latentFrame: Math.min(best, frames - 1) };
}

/**
 * What one of v1's keys does in the Prism view (lib/lab/viz/viz-keys.ts makes
 * the action; this reads it for the Prism):
 *
 *   ← →          the previous or next step: a hard cut, stage 1's last step
 *                cutting to stage 2's first; it stops at the ends
 *   Shift ← →    the previous or next latent frame (v1: a latent group)
 *   1–5          the arm lane by number
 *   R            back to stage 1's first step (v1: the make again)
 *
 * Space (play the steps) and F (full screen) are the tab's; they return null.
 */
export function prismMove(index: Pick<PrismIndex, "stages" | "arms">, selection: PrismSelection, action: VizKeyAction): PrismSelection | null {
  const steps = prismSteps(index);
  const here = steps.findIndex((entry) => entry.stage === selection.stage && entry.step === selection.step);
  if (action.kind === "step") {
    if (action.big) {
      const frames = latentFramesOf(index, selection.stage);
      const latentFrame = Math.max(0, Math.min(frames - 1, selection.latentFrame + action.direction));
      return latentFrame === selection.latentFrame ? selection : { ...selection, latentFrame };
    }
    const next = steps[Math.max(0, Math.min(steps.length - 1, (here < 0 ? 0 : here) + action.direction))];
    if (!next) return selection;
    return next.stage === selection.stage && next.step === selection.step ? selection : withStep(index, selection, next);
  }
  if (action.kind === "beat") {
    const arm = index.arms[action.index]?.arm;
    return arm && arm !== selection.arm ? { ...selection, arm } : selection;
  }
  if (action.kind === "replay") return steps[0] ? withStep(index, selection, steps[0]) : selection;
  return null;
}

/**
 * Playing the steps, one decision: the next step to cut to, "wait" while
 * either this step has not been held on screen for its dwell or the next
 * step's tensors are not yet read (so a cut always lands on a drawn step,
 * never on "reading"), or "end" at the take's last step.
 */
export function prismPlayNext(
  index: Pick<PrismIndex, "stages" | "arms">,
  selection: PrismSelection,
  state: { readonly heldMs: number; readonly dwellMs: number; readonly ready: (next: PrismSelection) => boolean },
): PrismSelection | "wait" | "end" {
  const next = prismMove(index, selection, { kind: "step", direction: 1, big: false });
  if (!next || (next.stage === selection.stage && next.step === selection.step)) return "end";
  if (state.heldMs < state.dwellMs || !state.ready(next)) return "wait";
  return next;
}

/** The same latent frame on another step, clamped to that stage's frames. */
export function withStep(index: Pick<PrismIndex, "stages">, selection: PrismSelection, step: Pick<PrismStepRef, "stage" | "step">): PrismSelection {
  const frames = latentFramesOf(index, step.stage);
  return { ...selection, stage: step.stage, step: step.step, latentFrame: Math.min(selection.latentFrame, frames - 1) };
}

/** "frame 0 (the keyframe's, alone)" or "frames 49–56". */
export function prismLatentFrameText(latentFrame: number): string {
  return latentFrame <= 0 ? "frame 0 alone" : `frames ${8 * latentFrame - 7}–${8 * latentFrame}`;
}

// ---------------------------------------------------------------- the lanes

export interface PrismLanePoint {
  readonly step: PrismStepRef;
  readonly relL2: number | null;
  readonly audioRel: number | null;
  /** One real step: the real guess's change out of this step, or into it at a stage's last step. */
  readonly ruler: number | null;
  readonly rulerSide: "out of" | "into" | null;
  /** relL2 as a share of one real step. */
  readonly ofRealStep: number | null;
}

export interface PrismLane {
  readonly arm: string;
  readonly points: readonly PrismLanePoint[];
}

/** The ruler for one step: out of the step where the stage has a next step, into it at the stage's last. */
export function prismRuler(ruler: PrismStepWire["ruler"]): { readonly value: number | null; readonly side: "out of" | "into" | null } {
  if (ruler && typeof ruler.outOfStep === "number") return { value: ruler.outOfStep, side: "out of" };
  if (ruler && typeof ruler.intoStep === "number") return { value: ruler.intoStep, side: "into" };
  return { value: null, side: null };
}

export function prismLane(index: Pick<PrismIndex, "stages">, arm: string): PrismLane {
  const steps = prismSteps(index);
  const points = steps.map((step): PrismLanePoint => {
    const stage = prismStageOf(index, step.stage);
    const wire = stage?.steps.find((entry) => entry.step === step.step) ?? null;
    const armStep = wire?.arms[arm] ?? null;
    const ruler = prismRuler(wire?.ruler ?? null);
    const relL2 = typeof armStep?.relL2 === "number" ? armStep.relL2 : null;
    return {
      step,
      relL2,
      audioRel: typeof armStep?.audioRel === "number" ? armStep.audioRel : null,
      ruler: ruler.value,
      rulerSide: ruler.side,
      ofRealStep: relL2 !== null && ruler.value !== null && ruler.value > 0 ? relL2 / ruler.value : null,
    };
  });
  return { arm, points };
}

/** One vertical scale for every lane and its ruler, so lanes read against each other. */
export function prismLaneScale(lanes: readonly PrismLane[]): number {
  let max = 0;
  for (const lane of lanes) for (const point of lane.points) for (const value of [point.relL2, point.ruler]) if (typeof value === "number" && value > max) max = value;
  return max > 0 ? max : 1;
}

/** The audio stream's changes share one scale of their own: a different stream, never one axis with the video. */
export function prismAudioScale(lanes: readonly PrismLane[]): number {
  let max = 0;
  for (const lane of lanes) for (const point of lane.points) if (typeof point.audioRel === "number" && point.audioRel > max) max = point.audioRel;
  return max > 0 ? max : 1;
}

/** Every number the answer prints for one arm at one step, SHA-256 left out. */
function printedNumbers(step: PrismArmStepWire): string {
  return JSON.stringify([step.relL2, step.audioRel, step.channelConstant, step.map, step.direction, step.perLatentFrame]);
}

/**
 * Arms whose answer prints the SAME NUMBERS at every step (every value, to
 * the six decimals the route rounds to): two lanes that are one result, said
 * once. Their files may still differ (cockpit-taps writes each arm's name into
 * its header), so equal numbers are what is claimed, not equal tensors, and
 * nothing about why: the answer holds no words.
 */
export function prismMatchingArms(index: Pick<PrismIndex, "stages" | "arms">): readonly (readonly [string, string])[] {
  const arms = index.arms.map((entry) => entry.arm);
  const pairs: [string, string][] = [];
  for (let a = 0; a < arms.length; a += 1) {
    for (let b = a + 1; b < arms.length; b += 1) {
      let compared = 0;
      let same = true;
      for (const stage of index.stages) {
        for (const step of stage.steps) {
          const left = step.arms[arms[a]];
          const right = step.arms[arms[b]];
          if (!left || !right || printedNumbers(left) !== printedNumbers(right)) { same = false; break; }
          compared += 1;
        }
        if (!same) break;
      }
      if (same && compared > 0) pairs.push([arms[a], arms[b]]);
    }
  }
  return pairs;
}

// ---------------------------------------------------------------- the verdict and the words

export type PrismChipState = "pass" | "pending" | "none" | "other";

export interface PrismVerdictChip {
  readonly state: PrismChipState;
  /** The lane's recorded verdict, as a chip. */
  readonly text: string;
  /** This take's video standing, read from the answer (the only place "observational" can come from). */
  readonly standing: PrismStanding;
  readonly tone: "good" | "warm" | "danger" | "muted";
  readonly detail: string;
}

export function prismVerdictChip(index: Pick<PrismIndex, "verdict" | "standing" | "lane">): PrismVerdictChip {
  const verdict = index.verdict;
  const standing = index.standing.video;
  const tone = standing.standing === "observational" ? "good" : standing.standing === "never-observational" ? "danger" : "warm";
  if (!verdict) {
    return { state: "none", text: "no recorded parity gate for this take", standing, tone: standing.standing === "never-observational" ? "danger" : "muted", detail: standing.reason };
  }
  const lane = `${verdict.lane} gate`;
  const workload = verdict.completedWorkload ? ` · completed observation workload ${verdict.completedWorkload.sha256.slice(0, 12)}; callbacks 1 and 2 measured; no concurrency, face-quality or Stop qualification` : "";
  if (verdict.state === "pending") {
    return { state: "pending", text: `${lane} pending`, standing, tone, detail: verdict.pending?.note ?? "no verdict is recorded in this build" };
  }
  if (verdict.state === "pass") {
    const finished = verdict.finishedAt ? ` · finished ${verdict.finishedAt}` : "";
    const file = verdict.verdictFile ? ` · verdict file sha256 ${verdict.verdictFile.sha256.slice(0, 12)}` : "";
    return { state: "pass", text: `${lane} PASS · scope ${verdict.scope ?? "none"}${verdict.completedWorkload ? " · completed workload" : ""}`, standing, tone, detail: `${verdict.certifies.join(", ")} at ${verdict.certifiedRevision ?? "?"}, cockpit-taps ${(verdict.cockpitTapsSha256 ?? "?").slice(0, 12)}${finished}${file}${workload}` };
  }
  return { state: "other", text: `${lane} ${verdict.verdict ?? verdict.state}`, standing, tone: "danger", detail: standing.reason + workload };
}

/** One arm's standing as the answer gave it (readPrismIndex refuses an answer without one for every arm it lists). */
export function prismArmStanding(index: Pick<PrismIndex, "standing">, arm: string): PrismStanding {
  return index.standing.arms[arm] ?? { standing: "unverified-observation", label: "unverified observation", reason: `The answer carries no standing for ${arm}.` };
}

export interface PrismReadout {
  readonly beat: string;
  readonly clock: string;
}

/** The two lines over the Prism picture, and on a saved frame. No words from the take. */
export function prismReadout(index: Pick<PrismIndex, "stages" | "arms">, selection: PrismSelection): PrismReadout {
  const step = prismStepAt(index, selection);
  const armStep = prismArmStep(index, selection);
  const lane = prismLane(index, selection.arm).points.find((point) => point.step.stage === selection.stage && point.step.step === selection.step) ?? null;
  const arm = selection.arm.toUpperCase();
  const where = step ? `${prismStageName(step.stage)} step ${step.step + 1} of ${step.stageSteps} · ${prismStepSigmaText(step)}` : `${selection.stage} step ${selection.step}`;
  const size = armStep && typeof armStep.relL2 === "number"
    ? `‖${selection.arm} − real‖/‖real‖ ${armStep.relL2.toFixed(3)}${lane?.ruler !== null && lane?.ruler !== undefined ? ` · one real step ${lane.ruler.toFixed(3)} (${lane.rulerSide})${lane.ofRealStep !== null ? `, ${lane.ofRealStep.toFixed(2)} of it` : ""}` : ""}`
    : "not recorded at this step";
  return {
    beat: `PRISM · ${arm} · ${where} · latent frame ${selection.latentFrame} (${prismLatentFrameText(selection.latentFrame)})`,
    clock: size,
  };
}

/**
 * What a saved Prism frame or loop carries: the Run and its output digest,
 * the standing and the verdict it stands on, the arm and its tag, the step,
 * the tensors' digests, and the labels. Built from the answer alone, which
 * holds no prompt or negative: a text arm's words cannot reach it.
 */
export function prismStampLines(index: PrismIndex, selection: PrismSelection, options: { readonly loopSeconds?: number | null } = {}): string[] {
  const step = prismStepAt(index, selection);
  const armStep = prismArmStep(index, selection);
  const realSha = index.stages.find((stage) => stage.stage === selection.stage)?.steps.find((entry) => entry.step === selection.step)?.real?.sha256 ?? null;
  const label = index.arms.find((entry) => entry.arm === selection.arm);
  const chip = prismVerdictChip(index);
  const loop = options.loopSeconds ? ` + ${options.loopSeconds} s of the steps played as hard cuts` : "";
  return [
    `ZeroBandwidth R&D Lab · Visualize · Prism · Run ${index.runId} · ${index.packageId} · ${step ? `${prismStageName(step.stage)} step ${step.step + 1}/${step.stageSteps} ${prismStepSigmaText(step)}` : "step not recorded"} · ${selection.arm.toUpperCase()} · latent frame ${selection.latentFrame}${loop}`,
    `${label ? `${label.tag} · ${label.oneStep}` : "one-step counterfactual on the real take"} · video: ${index.standing.video.label} (${chip.text}) · ${selection.arm.toUpperCase()}: ${prismArmStanding(index, selection.arm).label} · audio: ${index.standing.audio.label}`,
    `output sha256 ${index.artifactSha256.slice(0, 16)} · revision ${index.revisionId ?? "not recorded"} · tensor taps re-hashed: real ${realSha ? realSha.slice(0, 12) : "not recorded"} · ${selection.arm} ${armStep ? armStep.sha256.slice(0, 12) : "not recorded"}`,
    `${index.labels.depiction}; map ${index.labels.map}. ${index.labels.seed}. ${index.labels.words}.`,
  ];
}

// ---------------------------------------------------------------- the paint

export type Rgb = readonly [number, number, number];

export interface PrismRamp {
  /** 0..1 to RGB bytes: one hue, dark to light. */
  (t: number): Rgb;
}

/**
 * A sequential ramp on ONE hue for a magnitude on a dark stage: the stage's
 * own background at 0, the accent at 0.75, and the accent washed toward the
 * foreground at 1, so a larger change is always lighter. Never a rainbow.
 */
export function prismRamp(background: Rgb, accent: Rgb, top: Rgb): PrismRamp {
  const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  return (t: number) => {
    const v = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
    const rgb = v <= 0.75 ? mix(background, accent, v / 0.75) : mix(accent, top, (v - 0.75) / 0.25);
    return [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2])];
  };
}

/**
 * The map's scale for one arm across the whole take: the largest of its
 * steps' 99.5th percentiles. A token past it is drawn at the top of the ramp
 * (said in the legend); the same scale for every step, so a hard cut shows a
 * real change of size, never a renormalised one.
 */
export function prismMapScale(index: Pick<PrismIndex, "stages">, arm: string): number {
  let top = 0;
  for (const stage of index.stages) {
    for (const step of stage.steps) {
      const map = step.arms[arm]?.map;
      const value = typeof map?.p995 === "number" && map.p995 > 0 ? map.p995 : typeof map?.max === "number" ? map.max : 0;
      if (value > top) top = value;
    }
  }
  return top > 0 ? top : 1;
}

export interface PrismShape {
  readonly frames: number;
  readonly height: number;
  readonly width: number;
}

function assertFrame(shape: PrismShape, frame: number): void {
  if (!Number.isSafeInteger(frame) || frame < 0 || frame >= shape.frames) throw new PrismViewError(`latent frame ${frame} is outside 0..${shape.frames - 1}`);
}

/** One latent frame of a token map painted on the token grid: RGBA, height x width, (t, h, w) row-major. */
export function paintPrismMap(values: Float32Array, shape: PrismShape, frame: number, scale: number, ramp: PrismRamp): Uint8ClampedArray {
  assertFrame(shape, frame);
  const plane = shape.height * shape.width;
  if (values.length !== shape.frames * plane) throw new PrismViewError(`the map holds ${values.length} values for ${shape.frames}x${shape.height}x${shape.width}`);
  const out = new Uint8ClampedArray(plane * 4);
  const base = frame * plane;
  for (let n = 0; n < plane; n += 1) {
    const [r, g, b] = ramp(values[base + n] / scale);
    out[4 * n] = r; out[4 * n + 1] = g; out[4 * n + 2] = b; out[4 * n + 3] = 255;
  }
  return out;
}

/** One latent frame of a depiction (RGB bytes, frames x height x width x 3): RGBA, exactly those bytes. */
export function paintPrismDepiction(rgb: Uint8Array, shape: PrismShape, frame: number): Uint8ClampedArray {
  assertFrame(shape, frame);
  const plane = shape.height * shape.width;
  if (rgb.length !== shape.frames * plane * 3) throw new PrismViewError(`the depiction holds ${rgb.length} bytes for ${shape.frames}x${shape.height}x${shape.width}x3`);
  const out = new Uint8ClampedArray(plane * 4);
  const base = frame * plane * 3;
  for (let n = 0; n < plane; n += 1) {
    out[4 * n] = rgb[base + 3 * n]; out[4 * n + 1] = rgb[base + 3 * n + 1]; out[4 * n + 2] = rgb[base + 3 * n + 2]; out[4 * n + 3] = 255;
  }
  return out;
}

/**
 * The map laid over the real depiction: the depiction dimmed to grey (its
 * luma at 45%), and the ramp's colour mixed in by the token's share of the
 * scale, so an unchanged token shows the picture and a changed one the change.
 */
export function paintPrismOverlay(rgb: Uint8Array, values: Float32Array, shape: PrismShape, frame: number, scale: number, ramp: PrismRamp): Uint8ClampedArray {
  const picture = paintPrismDepiction(rgb, shape, frame);
  const heat = paintPrismMap(values, shape, frame, scale, ramp);
  const plane = shape.height * shape.width;
  const base = frame * plane;
  const out = new Uint8ClampedArray(plane * 4);
  for (let n = 0; n < plane; n += 1) {
    const grey = 0.45 * (0.2126 * picture[4 * n] + 0.7152 * picture[4 * n + 1] + 0.0722 * picture[4 * n + 2]);
    const t = Number.isFinite(values[base + n] / scale) ? Math.min(1, Math.max(0, values[base + n] / scale)) : 0;
    for (let k = 0; k < 3; k += 1) out[4 * n + k] = Math.round(grey + (heat[4 * n + k] - grey) * t);
    out[4 * n + 3] = 255;
  }
  return out;
}

/** A map answer's bytes (Float32, little-endian) as values, checked against its stated shape. */
export function readPrismMapBytes(buffer: ArrayBuffer, shapeHeader: string | null): { readonly values: Float32Array; readonly shape: PrismShape } {
  const shape = parseShape(shapeHeader, 3);
  const count = shape.frames * shape.height * shape.width;
  if (buffer.byteLength !== count * 4) throw new PrismViewError(`the map is ${buffer.byteLength} bytes for ${shape.frames}x${shape.height}x${shape.width} float32`);
  const view = new DataView(buffer);
  const values = new Float32Array(count);
  for (let i = 0; i < count; i += 1) values[i] = view.getFloat32(4 * i, true);
  return { values, shape };
}

/** A depiction answer's bytes (RGB), checked against its stated shape. */
export function readPrismDepictionBytes(buffer: ArrayBuffer, shapeHeader: string | null): { readonly rgb: Uint8Array; readonly shape: PrismShape } {
  const shape = parseShape(shapeHeader, 4);
  const rgb = new Uint8Array(buffer);
  if (rgb.length !== shape.frames * shape.height * shape.width * 3) throw new PrismViewError(`the depiction is ${rgb.length} bytes for ${shape.frames}x${shape.height}x${shape.width}x3`);
  return { rgb, shape };
}

function parseShape(header: string | null, rank: 3 | 4): PrismShape {
  const parts = (header ?? "").split(",").map((part) => Number(part.trim()));
  if (parts.length !== rank || parts.some((part) => !Number.isSafeInteger(part) || part <= 0) || (rank === 4 && parts[3] !== 3)) {
    throw new PrismViewError(`the answer's shape ${JSON.stringify(header)} is not ${rank === 3 ? "frames,height,width" : "frames,height,width,3"}`);
  }
  return { frames: parts[0], height: parts[1], width: parts[2] };
}

// ---------------------------------------------------------------- selftest

/** The functions the selftest checks; a test hands it a broken one to watch it fail. */
export interface PrismViewImpl {
  readonly prismSteps: typeof prismSteps;
  readonly prismMove: typeof prismMove;
  readonly prismLane: typeof prismLane;
  readonly prismMatchingArms: typeof prismMatchingArms;
  readonly prismMapScale: typeof prismMapScale;
  readonly paintPrismMap: typeof paintPrismMap;
  readonly paintPrismDepiction: typeof paintPrismDepiction;
  readonly prismRamp: typeof prismRamp;
  readonly prismVerdictChip: typeof prismVerdictChip;
}

export const PRISM_VIEW_IMPL: PrismViewImpl = Object.freeze({
  prismSteps, prismMove, prismLane, prismMatchingArms, prismMapScale, paintPrismMap, paintPrismDepiction, prismRamp, prismVerdictChip,
});

export interface PrismViewCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface PrismViewSelftest {
  readonly ok: boolean;
  readonly checks: readonly PrismViewCheck[];
}

const armWire = (sha256: string, relL2: number, p995 = 1): PrismArmStepWire => ({
  sha256, relL2, audioRel: relL2 / 2, audioStanding: "not certified", channelConstant: null,
  map: { scale: 1, max: p995, median: 0, p995, top10EnergyShare: 0 }, direction: { intoStep: null, outOfStep: null }, perLatentFrame: [relL2, relL2 * 2, relL2],
});

/** A two-stage answer known by construction: stage 1 of three steps, stage 2 of two; "deaf" and "mute" print the same numbers from different files, "probe" differs at one step only. */
export function syntheticPrismIndex(): Pick<PrismIndex, "stages" | "arms" | "verdict" | "standing" | "lane"> {
  const synthetic: PrismStanding = { standing: "unverified-observation", label: "unverified observation", reason: "synthetic" };
  const stage = (name: string, sigmas: number[], relL2: number[], rulers: [number | null, number | null][]): PrismStageWire => ({
    stage: name, seed: 1, sigmas, grid: { frames: 3, height: 2, width: 4 }, cellPixels: null,
    steps: relL2.map((value, k) => ({
      step: k, sigma: sigmas[k], sigmaNext: sigmas[k + 1], real: { path: `${name}/real/${k}`, sha256: `r${name}${k}` },
      ruler: { intoStep: rulers[k][0], outOfStep: rulers[k][1] },
      arms: { deaf: armWire(`d${name}${k}`, value, 0.5 + k), mute: armWire(`m${name}${k}`, value, 0.5 + k), probe: armWire(`p${name}${k}`, name === "stage2" && k === 1 ? value * 3 : value, 0.5 + k) },
    })),
  });
  const arm = (name: string): PrismArmLabelWire => ({ arm: name, kind: "intervention", tag: "intervention", meaning: name, oneStep: "one-step counterfactual on the real take", textArm: false });
  return {
    lane: "i2v",
    stages: [
      stage("stage1", [1, 0.9, 0.5, 0], [0.2, 0.3, 0.1], [[null, 0.4], [0.4, 0.6], [0.6, null]]),
      stage("stage2", [0.85, 0.4, 0], [0.05, 0.02], [[null, 0.25], [0.25, null]]),
    ],
    arms: [arm("deaf"), arm("mute"), arm("probe")],
    verdict: null,
    standing: { video: synthetic, audio: synthetic, arms: { deaf: synthetic, mute: synthetic, probe: synthetic } },
  };
}

const near = (a: number | null | undefined, b: number, tolerance = 1e-9) => typeof a === "number" && Math.abs(a - b) <= tolerance;

/**
 * Each thing the layer derives, against a synthetic answer known by
 * construction. Runs in well under a millisecond; the tab runs it once and
 * draws no Prism while any check fails.
 */
export function prismViewSelftest(impl: PrismViewImpl = PRISM_VIEW_IMPL): PrismViewSelftest {
  const checks: PrismViewCheck[] = [];
  const check = (name: string, run: () => string | null) => {
    let failure: string | null;
    try { failure = run(); } catch (error) { failure = `threw: ${error instanceof Error ? error.message : String(error)}`; }
    checks.push({ name, ok: failure === null, detail: failure ?? "held" });
  };
  const index = syntheticPrismIndex();

  check("steps: stage 1's steps then stage 2's, each with exactly its own two σ", () => {
    const steps = impl.prismSteps(index);
    const got = steps.map((entry) => `${entry.stage}:${entry.step}:${entry.sigma}>${entry.sigmaNext}`).join(" ");
    const want = "stage1:0:1>0.9 stage1:1:0.9>0.5 stage1:2:0.5>0 stage2:0:0.85>0.4 stage2:1:0.4>0";
    return got === want ? null : `${got}, not ${want}`;
  });

  check("hard cuts: → from stage 1's last step is stage 2's first; the ends hold; Shift moves the latent frame; 1–5 the arm", () => {
    const at = { stage: "stage1", step: 2, arm: "deaf", latentFrame: 1 };
    const next = impl.prismMove(index, at, { kind: "step", direction: 1, big: false });
    if (next?.stage !== "stage2" || next.step !== 0 || next.latentFrame !== 1) return `→ went to ${JSON.stringify(next)}`;
    const end = impl.prismMove(index, { ...at, stage: "stage2", step: 1 }, { kind: "step", direction: 1, big: false });
    if (end?.stage !== "stage2" || end.step !== 1) return `→ past the last step went to ${JSON.stringify(end)}`;
    const start = impl.prismMove(index, { ...at, step: 0 }, { kind: "step", direction: -1, big: false });
    if (start?.step !== 0 || start.stage !== "stage1") return `← before the first step went to ${JSON.stringify(start)}`;
    const frame = impl.prismMove(index, at, { kind: "step", direction: 1, big: true });
    if (frame?.latentFrame !== 2 || frame.step !== 2) return `Shift → went to ${JSON.stringify(frame)}`;
    const clamp = impl.prismMove(index, { ...at, latentFrame: 2 }, { kind: "step", direction: 1, big: true });
    if (clamp?.latentFrame !== 2) return `Shift → past the last latent frame went to ${clamp?.latentFrame}`;
    const arm = impl.prismMove(index, at, { kind: "beat", index: 2 });
    if (arm?.arm !== "probe") return `3 chose ${arm?.arm}, not probe`;
    const first = impl.prismMove(index, { ...at, stage: "stage2", step: 1 }, { kind: "replay" });
    if (first?.stage !== "stage1" || first.step !== 0) return `R went to ${JSON.stringify(first)}`;
    return null;
  });

  check("ruler: out of the step, into it at a stage's last step, and the arm's share of one real step", () => {
    const lane = impl.prismLane(index, "deaf");
    const got = lane.points.map((point) => `${point.ruler}/${point.rulerSide}`).join(" ");
    const want = "0.4/out of 0.6/out of 0.6/into 0.25/out of 0.25/into";
    if (got !== want) return `${got}, not ${want}`;
    if (!near(lane.points[1].ofRealStep, 0.5)) return `step 1's share ${lane.points[1].ofRealStep}, not 0.3 / 0.6 = 0.5`;
    if (!near(lane.points[3].relL2, 0.05)) return `stage 2 step 0 relL2 ${lane.points[3].relL2}, not 0.05`;
    return null;
  });

  check("matching arms: the same printed numbers at every step are one result, whatever the files' SHA-256; one differing step is not", () => {
    const pairs = impl.prismMatchingArms(index).map((pair) => pair.join("=")).join(" ");
    return pairs === "deaf=mute" ? null : `pairs "${pairs}", not "deaf=mute"`;
  });

  check("scale: an arm's map scale is its largest 99.5th percentile across the whole take", () => {
    const scale = impl.prismMapScale(index, "deaf");
    return near(scale, 2.5) ? null : `scale ${scale}, not 2.5 (stage 1 step 2's p995)`;
  });

  check("paint: a hot token paints its own cell of its own latent frame, and nothing else", () => {
    const shape = { frames: 3, height: 2, width: 4 };
    const values = new Float32Array(24);
    values[(2 * 2 + 1) * 4 + 3] = 1;
    const ramp = impl.prismRamp([0, 0, 0], [0, 200, 255], [255, 255, 255]);
    const on = impl.paintPrismMap(values, shape, 2, 1, ramp);
    const off = impl.paintPrismMap(values, shape, 1, 1, ramp);
    for (let n = 0; n < 8; n += 1) {
      const lit = on[4 * n] + on[4 * n + 1] + on[4 * n + 2] > 0;
      if (lit !== (n === 1 * 4 + 3)) return `frame 2 cell ${n} ${lit ? "lit" : "dark"}`;
      if (off[4 * n] + off[4 * n + 1] + off[4 * n + 2] !== 0) return `frame 1 cell ${n} lit`;
    }
    return null;
  });

  check("depiction: one latent frame's bytes, exactly", () => {
    const shape = { frames: 2, height: 1, width: 2 };
    const rgb = Uint8Array.from({ length: 12 }, (_, i) => i * 10);
    const got = Array.from(impl.paintPrismDepiction(rgb, shape, 1)).join(",");
    return got === "60,70,80,255,90,100,110,255" ? null : `frame 1 painted ${got}`;
  });

  check("ramp: one hue, the background at 0, lighter all the way to 1", () => {
    const ramp = impl.prismRamp([5, 8, 33], [34, 204, 255], [245, 247, 255]);
    const zero = ramp(0);
    if (zero.join(",") !== "5,8,33") return `0 is ${zero}, not the background`;
    let last = -1;
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const [r, g, b] = ramp(t);
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (luma < last) return `luma fell at ${t.toFixed(2)}`;
      last = luma;
    }
    return ramp(2).join(",") === ramp(1).join(",") ? null : "a value past the scale was not held at the top";
  });

  check("verdict: PASS, pending and none come from the recorded verdict; 'observational' only from the standing", () => {
    const pass = impl.prismVerdictChip({ ...index, verdict: { lane: "i2v", state: "pass", verdict: "PASS", scope: "video", streams: ["video"], audio: null, certifies: ["p"], certifiedRevision: "p@sha256:1", cockpitTapsSha256: "c", runs: [], startedAt: null, finishedAt: "t", verdictFile: null, pending: null } });
    if (pass.state !== "pass" || !/PASS · scope video/.test(pass.text)) return `pass chip ${pass.text}`;
    if (pass.standing.label !== "unverified observation" || pass.tone === "good") return "a lane PASS made an unverified take observational";
    const pending = impl.prismVerdictChip({ ...index, verdict: { lane: "a2v", state: "pending", verdict: null, scope: null, streams: [], audio: null, certifies: [], certifiedRevision: null, cockpitTapsSha256: null, runs: [], startedAt: null, finishedAt: null, verdictFile: null, pending: { sparkDir: "", startedAt: null, note: "running" } } });
    if (pending.state !== "pending" || !/pending/.test(pending.text)) return `pending chip ${pending.text}`;
    const none = impl.prismVerdictChip(index);
    if (none.state !== "none") return `no verdict made a ${none.state} chip`;
    return null;
  });

  return { ok: checks.every((entry) => entry.ok), checks };
}
