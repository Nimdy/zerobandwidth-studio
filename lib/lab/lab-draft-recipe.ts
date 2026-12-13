/**
 * LOAD A RUN'S RECIPE INTO THE CURRENT DRAFT (owner, 2026-11-11: "add an action to load a Run's recipe into the
 * editor, using the existing handoff/reproduce behaviour").
 *
 * The Run's closed intent (what `GET /api/lab/runs/[id]` returns as `intent`: the package and revision it was
 * admitted with, its words byte for byte, its pictures by digest, every slot value and its seed) is turned back into
 * the video form's own choices: the lane, precision and preset this form would route to THAT package, with the
 * levers, geometry, adapter and seed as values the artist can then edit (an editable preset when the lane has one; a
 * preset that fixes the levers, House or Max, only when its values are exactly the Run's). Exactness is the rule, as for Train's
 * prepared recipe (lib/lab/lab-adapter-picker.ts `checkLabAdapterHandoff`): if this form cannot reach the same package
 * at the same revision, or the Run carries a control this form cannot bind, nothing is loaded and the reason says why.
 * Loading never renders; Render stays the artist's press, and Reproduce stays the way to re-run a Run as recorded.
 *
 * Client-safe: pure functions over the offer the page already has.
 */
import { adapterLoraName } from "@/lib/adapters/adapter-registry";
import type { EarlyFaceObservationPolicy } from "@/lib/lab/lab-early-face-policy";
import type { LabSlotValue } from "@/lib/lab/lab-modes";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import {
  LAB_VIDEO_LANES,
  labVideoRoute,
  type LabMasterEncode,
  type LabVideoLane,
  type LabVideoMode,
  type LabVideoPrecision,
  type LabVideoPreset,
} from "@/lib/lab/lab-video-presets";

/** A Run's closed intent, as the Run detail route returns it. */
export interface LabRunRecipeIntent {
  readonly mode: string;
  readonly packageId: string;
  readonly expectedRevision: string;
  readonly prompt: string;
  readonly negativePrompt: string | null;
  readonly inputs: readonly string[];
  readonly slotValues: Readonly<Record<string, LabSlotValue>>;
  readonly seed: number;
  readonly earlyFaceObservation?: EarlyFaceObservationPolicy;
}

/** The video form's draft, as a Run's recipe sets it. */
export interface LabDraftFromRun {
  readonly runId: string;
  readonly packageId: string;
  readonly lane: LabVideoLane;
  readonly precision: LabVideoPrecision;
  readonly preset: LabVideoPreset;
  readonly prompt: string;
  /** "" for none, as the form's box holds it. */
  readonly negative: string;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds: number;
  readonly fps: number;
  readonly knobs: Readonly<Record<string, LabSlotValue>>;
  readonly selection: Readonly<Record<string, LabSlotValue>>;
  readonly adapterSha256: string | null;
  readonly adapterStrength: number;
  /** Picture digests, in order (start, then end). */
  readonly inputs: readonly string[];
  /** The Run asked for early face measurements (and, with `earlyFaceStop`, the six-zero Stop). */
  readonly earlyFace: boolean;
  readonly earlyFaceStop: boolean;
  /** What did not come across exactly and is not a refusal (the artist reads these after the load). */
  readonly notes: readonly string[];
}

const GEOMETRY = ["width", "height", "durationSeconds", "fps"] as const;
const ADAPTER_NAME = /^cockpit\/([a-f0-9]{64})\.safetensors$/;

function samePolicy(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The draft a Run's recipe gives this video form, or why it cannot be loaded exactly. `policies` are the early face
 * policies this form can submit (observe, stop); a Run with any other policy loads with measurements left unchecked
 * and a note.
 */
export function labDraftFromRunIntent(
  runId: string,
  intent: LabRunRecipeIntent,
  form: { readonly mode: LabVideoMode; readonly offer: LabModeOffer; readonly masterEncode: LabMasterEncode; readonly policies: { readonly observe: unknown; readonly stop: unknown } },
): LabDraftFromRun | { readonly refusal: string } {
  const short = runId.slice(0, 8);
  if (intent.mode !== form.mode) return { refusal: `Run ${short} is a ${intent.mode} take; its recipe loads in its own tool.` };
  const values = intent.slotValues ?? {};
  const adapterName = typeof values.adapter === "string" ? values.adapter : null;
  const adapterSha256 = adapterName ? ADAPTER_NAME.exec(adapterName)?.[1] ?? null : null;
  if (adapterName && (!adapterSha256 || adapterLoraName(adapterSha256) !== adapterName)) return { refusal: `Run ${short} names an adapter this form cannot choose (${adapterName}).` };
  const inputCount = form.mode === "t2v" ? 0 : intent.inputs.length;

  /* Every choice this form can make, in the order a load prefers: an editable preset first, so the levers keep the Run's values. */
  const matches: { lane: LabVideoLane; precision: LabVideoPrecision; preset: LabVideoPreset; editable: boolean }[] = [];
  let offeredButBlocked: string | null = null;
  let revisionMoved = false;
  for (const lane of LAB_VIDEO_LANES) {
    if (form.mode === "t2v" && !lane.t2v) continue;
    const presets: readonly LabVideoPreset[] = lane.presets ? [...lane.presetIds].sort((a, b) => Number(b === "custom") - Number(a === "custom")) : ["house"];
    for (const precision of (lane.bf16 ? ["int8", "bf16"] : ["int8"]) as LabVideoPrecision[]) {
      for (const preset of presets) {
        const routed = labVideoRoute({ mode: form.mode, lane: lane.id, precision, preset, inputCount, masterEncode: form.masterEncode, adapter: adapterSha256 !== null });
        if ("refusal" in routed) continue;
        const engine = form.offer.engines.find((entry) => entry.id === routed.engineId);
        const target = engine?.packages[routed.inputCount] ?? null;
        if (!engine || target?.packageId !== intent.packageId) continue;
        if (target.revisionId !== intent.expectedRevision) { revisionMoved = true; continue; }
        if (!engine.offeredHere) { offeredButBlocked = engine.refusal ?? `${engine.label} does not run on this machine.`; continue; }
        /* A preset that fixes the levers (House, Max) is the Run's only when its values are exactly the Run's. */
        if (!routed.editable) {
          const fixed = target.slots.filter((slot) => slot.rule.group === "knob").every((slot) => Object.is(values[slot.id] ?? slot.house, Object.hasOwn(routed.presetValues, slot.id) ? routed.presetValues[slot.id] : slot.house));
          if (!fixed) continue;
        }
        matches.push({ lane: lane.id, precision, preset, editable: routed.editable });
      }
    }
  }
  const chosen = matches.find((entry) => entry.editable) ?? matches[0] ?? null;
  if (!chosen) {
    if (offeredButBlocked) return { refusal: `Not loaded: ${offeredButBlocked}` };
    if (revisionMoved) return { refusal: `Not loaded: Run ${short} ran ${intent.packageId} at a revision this machine no longer offers, so its recipe cannot be put in the form exactly. Reproduce re-runs it as recorded, or says why it cannot.` };
    return { refusal: `Not loaded: this form cannot choose ${intent.packageId} with ${inputCount === 0 ? "no picture" : `${inputCount} picture${inputCount === 1 ? "" : "s"}`} here, so Run ${short}'s recipe would not be the one that ran.` };
  }

  /* The slots of the package it routes to: every value of the Run must have a home in the form. */
  const routed = labVideoRoute({ mode: form.mode, lane: chosen.lane, precision: chosen.precision, preset: chosen.preset, inputCount, masterEncode: form.masterEncode, adapter: adapterSha256 !== null });
  const target = "refusal" in routed ? null : form.offer.engines.find((entry) => entry.id === routed.engineId)?.packages[routed.inputCount] ?? null;
  if (!target) return { refusal: `Not loaded: ${intent.packageId} has no graph for these pictures here.` };
  const groupOf = new Map(target.slots.map((slot) => [slot.id, slot.rule.group]));
  const homeless = Object.keys(values).filter((id) => !groupOf.has(id));
  if (homeless.length > 0) return { refusal: `Not loaded: Run ${short} binds ${homeless.join(", ")}, which this form has no control for, so it could not be rendered the same way from here.` };
  for (const id of GEOMETRY) {
    if (groupOf.get(id) === "geometry" && typeof values[id] !== "number") return { refusal: `Not loaded: Run ${short}'s recipe has no exact ${id}.` };
  }
  const pick = (group: string) => Object.freeze(Object.fromEntries(Object.entries(values).filter(([id]) => groupOf.get(id) === group)));
  const notes: string[] = [];
  const policy = intent.earlyFaceObservation;
  const stop = policy !== undefined && samePolicy(policy, form.policies.stop);
  const observe = policy !== undefined && (stop || samePolicy(policy, form.policies.observe));
  if (policy !== undefined && !observe) notes.push("Its early face policy is not one this form offers, so measurements are left unchecked.");
  if (intent.negativePrompt !== null && !target.hasNegativeSlot) notes.push("Its negative text has no box on this package and was not loaded.");
  return Object.freeze({
    runId,
    packageId: intent.packageId,
    lane: chosen.lane,
    precision: chosen.precision,
    preset: chosen.preset,
    prompt: intent.prompt,
    negative: target.hasNegativeSlot ? intent.negativePrompt ?? "" : "",
    seed: intent.seed,
    width: groupOf.get("width") === "geometry" ? values.width as number : 1920,
    height: groupOf.get("height") === "geometry" ? values.height as number : 1088,
    durationSeconds: groupOf.get("durationSeconds") === "geometry" ? values.durationSeconds as number : 5,
    fps: groupOf.get("fps") === "geometry" ? values.fps as number : 24,
    knobs: pick("knob"),
    selection: pick("selection"),
    adapterSha256,
    adapterStrength: typeof values.adapterStrength === "number" ? values.adapterStrength : 1,
    inputs: Object.freeze([...intent.inputs]),
    earlyFace: observe,
    earlyFaceStop: stop,
    notes: Object.freeze(notes),
  });
}
