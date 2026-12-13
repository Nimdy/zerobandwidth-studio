import type { LabSlotValue } from "@/lib/lab/lab-modes";
import { LTX25_MASTER_ENCODE_CRF } from "@/lib/comfy/ltx25-master-encode-packages";
import { LTX25_LAB_DEV_VENDOR_NEGATIVE } from "@/lib/comfy/ltx25-lab-packages";

/**
 * THE VIDEO TABS' CHOICES, AS ENGINES (lab plan steps 5 and 6).
 *
 * The page asks three plain questions: which lane, which precision, and which
 * preset. This file turns the answers into one engine of the mode registry
 * (`lib/lab/lab-modes.ts`) and the few slot values the preset sets on top of
 * that package's own House literals. It never names a hash or a template
 * value; those come from the server's offer.
 *
 * - HOUSE is production, byte for byte: the pinned production package runs
 *   UNCHANGED through its own Declared Slots (tests/lab-house-parity.test.mjs
 *   compiles it against the shot lane), and it is the package production
 *   would render HERE: while the Spark's encode switch is on, a lane with a
 *   Phase 1 CRF-12 revision runs that revision, exactly as
 *   `ltxPackageForHost` picks it for a shot (tests/lab-video-presets.test.mjs).
 *   On text to video, where production has no lane, House is production's
 *   values on the Lab fork.
 * - MAX is House plus every rung the OWNER has promoted: a rung enters Max
 *   only when it wins on both seeds of a ladder by the owner's eye
 *   (`LAB_OWNER_QUALITY_LADDER`, lib/lab/lab-ladder-plan.ts). None has, so
 *   `LAB_MAX_RUNGS` is empty and Max IS House, route for route. (Until
 *   2026-09-26 it carried the Phase 1 CRF-12 save, whose own evidence read
 *   "no Spark render has been read yet": that was the answer to the owner's
 *   ladder rung R1a applied before the ladder ran. CRF 12 is R1a and a
 *   Custom lever, and enters Max if the owner promotes it.) With a rung, Max
 *   runs on the Lab fork at House plus the rung.
 * - CUSTOM opens the fork's levers, starting from where House or Max left them.
 *
 * THE DEV (GUIDED) LANE (2026-09-26) is the non-distilled transformer at real
 * CFG, on the vendor's dev two-stage graph (lib/comfy/ltx25-lab-packages.ts).
 * Its presets are the two vendor references, both UNMEASURED: Vendor Comfy
 * (the template's own sampling values: 20 steps, CFG 3, LoRA 0.5; NOT the
 * vendor graph's negative, which is the artist's box, and its blurb says so)
 * and Python-like (30 steps, CFG 3; what it does NOT carry is listed on it).
 * Its House is still the production distilled lane, unchanged: the control a
 * dev take is judged against. It has no Max (Max is the distilled lane's
 * promoted rungs) and no BF16 (the dev transformer is installed as INT8
 * only).
 *
 * Client-safe: plain data and pure functions.
 */

export type LabVideoMode = "i2v" | "t2v";
export type LabVideoPreset = "house" | "max" | "custom" | "dev-comfy" | "dev-python";
export type LabVideoPrecision = "int8" | "bf16";
export type LabVideoLane = "two-stage" | "dev" | "native" | "temporal" | "cinemagraph" | "speed" | "observed" | "attention";

export interface LabVideoPresetDefinition {
  readonly id: LabVideoPreset;
  readonly label: string;
  readonly blurb: string;
}

export const LAB_VIDEO_PRESETS: readonly LabVideoPresetDefinition[] = Object.freeze([
  Object.freeze({
    id: "house",
    label: "House",
    blurb: "Production, byte for byte: the pinned production package runs unchanged. The control every other result is judged against.",
  }),
  Object.freeze({
    id: "max",
    label: "Max",
    blurb: "House plus every rung the owner has promoted from a two-seed ladder. None has been yet, so Max is House: CRF 12, 10-bit and the stage-2 levers are the quality ladder's rungs and Custom's levers until one wins by the owner's eye.",
  }),
  Object.freeze({
    id: "custom",
    label: "Custom",
    blurb: "Every lever open on the Lab fork: stage-2 ladder, seed, sampler and hold, start-picture compression, save CRF and bit depth (and, on the dev lane, its steps, CFG scales, LoRA strength and STG). Starts where the previous preset left them.",
  }),
  Object.freeze({
    id: "dev-comfy",
    label: "Vendor Comfy · unmeasured",
    blurb: `The vendor ComfyUI dev graph's sampling values, exactly as this package's template carries them: 20 LTXVScheduler steps, CFG 3 on video and audio (so the negative box is live), the distilled LoRA at 0.5 in stage 2, no STG. NOT its negative: the vendor graph guides stage 1 away from "${LTX25_LAB_DEV_VENDOR_NEGATIVE}", and nothing is inserted here, so an untouched box guides stage 1 away from the empty prompt instead. Type those words in the negative box to match the vendor run. Unmeasured on the Spark.`,
  }),
  Object.freeze({
    id: "dev-python",
    label: "Python-like · unmeasured",
    blurb: "The Python pipeline's 30 steps at CFG 3, on the vendor ComfyUI dev graph. It does NOT carry the rest of the Python recipe: audio CFG 7, STG 1.0 on block 28, rescale 0.7, modality guidance 3, the 0.909375 stage-2 ladder, the LoRA at 1.0 (its CLI example 0.8) or its long (63-term) default negative (type one if you want it). Unmeasured on the Spark.",
  }),
]);

/**
 * A rung Max sets over House, with the evidence that put it there: the
 * ladder, both seeds' Runs and the owner's stored verdict. Nothing the
 * owner's eye has not promoted belongs here; reasoning ("a loss removed
 * rather than a behaviour changed") is not a verdict.
 */
export interface LabMaxRung {
  readonly slotId: string;
  readonly value: LabSlotValue;
  readonly evidence: string;
}

/** Empty: no ladder has run, so no rung has won on two seeds by the owner's eye (tests/lab-video-presets.test.mjs). */
export const LAB_MAX_RUNGS: readonly LabMaxRung[] = Object.freeze([]);

/**
 * The production packages the Lab fork was forked from, and the fork that
 * carries their quality levers (stage-2 ladder, seed, sampler and hold, save
 * CRF, bit depth) as Declared Slots. A take on one of these has none of those
 * levers, so "change one thing" cannot reach them from it; the page says
 * where they are instead of offering nothing.
 */
const LAB_FORK_OF_PRODUCTION: Readonly<Record<string, string>> = Object.freeze({
  "ltx25-i2v-two-stage": "ltx25-lab-i2v-two-stage",
  "ltx25-i2v-two-stage-crf12": "ltx25-lab-i2v-two-stage",
  "ltx25-i2v-two-stage-bf16": "ltx25-lab-i2v-two-stage-bf16",
});

/** The Lab fork whose levers a production take lacks, or null when the take already runs on one (or there is none). */
export function labForkOfProductionPackage(packageId: string): string | null {
  return LAB_FORK_OF_PRODUCTION[packageId] ?? null;
}

/** What Max says while it has no rung. */
export const LAB_MAX_IS_HOUSE_NOTE = "No rung has been promoted yet, so Max is House: the same package and values. A rung enters Max only when it wins on both seeds of a ladder by the owner's eye.";

export interface LabVideoLaneDefinition {
  readonly id: LabVideoLane;
  readonly label: string;
  readonly blurb: string;
  /** False for the production controls: they are INT8 packages with no fork and no preset. */
  readonly presets: boolean;
  /** The presets this lane offers, in the page's order (empty for a production control). */
  readonly presetIds: readonly LabVideoPreset[];
  readonly bf16: boolean;
  /** How many pictures the lane can take (start, or start and end). */
  readonly maxInputs: number;
  /** Whether the lane has a text-to-video package. */
  readonly t2v: boolean;
}

const NO_PRESETS: readonly LabVideoPreset[] = Object.freeze([]);

export const LAB_VIDEO_LANES: readonly LabVideoLaneDefinition[] = Object.freeze([
  Object.freeze({ id: "two-stage", label: "LTX 2.5 two-stage", blurb: "production's lane: half-size pass, latent upscale x2, full-size refinement", presets: true, presetIds: Object.freeze(["house", "max", "custom"] as const), bf16: true, maxInputs: 2, t2v: true }),
  Object.freeze({ id: "observed", label: "Observed two-stage", blurb: "existing Prism package with step recordings; additional CPU face measurements are optional and unqualified for parity", presets: false, presetIds: NO_PRESETS, bf16: false, maxInputs: 1, t2v: true }),
  Object.freeze({ id: "dev", label: "LTX 2.5 Dev (guided) two-stage", blurb: "the non-distilled transformer at real CFG, the vendor's dev graph; ComfyUI runs under d0 for it; unmeasured", presets: true, presetIds: Object.freeze(["house", "dev-comfy", "dev-python", "custom"] as const), bf16: false, maxInputs: 1, t2v: true }),
  Object.freeze({ id: "native", label: "Native single-stage", blurb: "production control: one full-size pass", presets: false, presetIds: NO_PRESETS, bf16: false, maxInputs: 1, t2v: false }),
  Object.freeze({ id: "temporal", label: "Two-stage + temporal x2", blurb: "production control: twice the frame rate", presets: false, presetIds: NO_PRESETS, bf16: false, maxInputs: 1, t2v: false }),
  Object.freeze({ id: "cinemagraph", label: "Cinemagraph", blurb: "production control: a still frame with one thing moving", presets: false, presetIds: NO_PRESETS, bf16: false, maxInputs: 1, t2v: false }),
  Object.freeze({ id: "speed", label: "Slow motion", blurb: "production control: the Slow Motion Control LoRA and a speed knob", presets: false, presetIds: NO_PRESETS, bf16: false, maxInputs: 1, t2v: false }),
  Object.freeze({ id: "attention", label: "Sparse attention research v4", blurb: "explicit spans and up to eight query rows per stage; adapter required; no dense heatmap or parity qualification", presets: false, presetIds: NO_PRESETS, bf16: false, maxInputs: 0, t2v: true }),
]);

/** What the dev lane's House says: it is the distilled production lane, not a dev take. */
export const LAB_DEV_HOUSE_NOTE = "House is the production distilled lane, unchanged: the control a dev take is judged against.";

/*
 * Each control's engine, with the encode switch off and on. The native lane
 * has no CRF-12 revision, so production renders it at CRF 23 either way
 * (docs/RIG_DGX_SPARK.md, "How this rig encodes"), and so does House.
 */
const CONTROL_ENGINES: Readonly<Record<Exclude<LabVideoLane, "two-stage" | "dev" | "observed" | "attention">, { readonly codecDefault: string; readonly crf12: string }>> = Object.freeze({
  native: Object.freeze({ codecDefault: "ltx-native", crf12: "ltx-native" }),
  temporal: Object.freeze({ codecDefault: "ltx-temporal", crf12: "ltx-temporal-crf12" }),
  cinemagraph: Object.freeze({ codecDefault: "ltx-cinemagraph", crf12: "ltx-cinemagraph-crf12" }),
  speed: Object.freeze({ codecDefault: "ltx-speed", crf12: "ltx-speed-crf12" }),
});

/**
 * Which revision production's clip lanes save with on this server: the Spark's
 * encode switch (`COCKPIT_ENCODE_PROFILE=spark-master`) moves every lane that
 * has one onto its Phase 1 CRF-12 revision. House follows it, so House is
 * what a shot would render here and now, not what it rendered before the
 * switch moved.
 */
export type LabMasterEncode = "codec-default" | "crf12";

export interface LabVideoChoice {
  readonly mode: LabVideoMode;
  readonly lane: LabVideoLane;
  readonly precision: LabVideoPrecision;
  readonly preset: LabVideoPreset;
  /** Pictures given: 0 for text to video, 1 (start) or 2 (start and end) for image to video. */
  readonly inputCount: number;
  /** This server's production encode (absent: the default, CRF 23 through codec auto). */
  readonly masterEncode?: LabMasterEncode;
  /** "Who's in it" names a registered adapter (2026-09-28): the take runs on an adapter fork. */
  readonly adapter?: boolean;
}

const SWITCH_ON_NOTE = "This server's encode switch is on (COCKPIT_ENCODE_PROFILE=spark-master), so production saves this lane at CRF 12 and House runs its Phase 1 revision.";

export interface LabVideoRoute {
  readonly engineId: string;
  readonly inputCount: number;
  /** True when the artist may edit this package's knobs (Custom, or a production control's own slots). */
  readonly editable: boolean;
  /** Values the preset sets over the package's House literals. */
  readonly presetValues: Readonly<Record<string, LabSlotValue>>;
  /** Something the artist should know about the route (why Max is House + CRF 12 on first-and-last). */
  readonly note: string | null;
}

/**
 * The engine a choice runs on, or the reason nothing can. Pure: the form and
 * its tests share it; the server then refuses anything the registry and the
 * package do not allow, whatever the form sent. `rungs` is Max's promoted
 * rungs (the shipped `LAB_MAX_RUNGS`; a test may pass one to see Max with a
 * rung): with none, Max routes exactly as House.
 */
export function labVideoRoute(
  choice: LabVideoChoice,
  rungs: readonly LabMaxRung[] = LAB_MAX_RUNGS,
): LabVideoRoute | { readonly refusal: string } {
  if (choice.lane === "attention") {
    if (choice.mode !== "t2v" || choice.inputCount !== 0) return {refusal:"Sparse attention research is text to video with no picture."};
    if (choice.precision !== "int8") return {refusal:"Sparse attention research currently requires INT8."};
    if (!choice.adapter) return {refusal:"Choose a registered adapter for sparse attention research."};
    return {engineId:"ltx-lab-attention-t2v-adapter-v4-comfy-v045",inputCount:0,editable:true,presetValues:{},note:"Sparse contextual attention only. Token/grid mapping can remain unresolved; no identity, face, dense heatmap or execution-parity claim."};
  }
  if (choice.lane === "observed") {
    if (choice.precision !== "int8") return { refusal: "The observed package is INT8; choose INT8 explicitly." };
    if (choice.mode === "t2v" && choice.inputCount !== 0) return { refusal: "Observed text to video takes no picture." };
    if (choice.mode === "i2v" && choice.inputCount !== 1) return { refusal: "Observed image to video takes exactly one start picture." };
    if (choice.mode === "i2v" && choice.adapter) return { refusal: "No observed image-to-video adapter package is offered." };
    return { engineId: choice.mode === "i2v" ? "ltx-lab-prism" : choice.adapter ? "ltx-lab-prism-t2v-adapter" : "ltx-lab-prism-t2v", inputCount: choice.inputCount, editable: true, presetValues: {}, note: "Records this take's intermediate predictions. Parity is checked per completed Run against its exact recorded workload, including any CPU face measurements." };
  }
  if (choice.adapter) return labAdapterVideoRoute(choice, rungs);
  if (choice.lane === "dev") return labDevVideoRoute(choice, rungs);
  if (choice.preset === "dev-comfy" || choice.preset === "dev-python") {
    return { refusal: "The vendor presets belong to the dev (guided) lane; choose that lane, or House, Max or Custom here." };
  }
  if (choice.preset === "max" && rungs.length === 0) {
    const house = labVideoRoute({ ...choice, preset: "house" }, rungs);
    if ("refusal" in house) return house;
    return { ...house, note: house.note ? `${LAB_MAX_IS_HOUSE_NOTE} ${house.note}` : LAB_MAX_IS_HOUSE_NOTE };
  }
  const maxValues = (): Readonly<Record<string, LabSlotValue>> =>
    Object.freeze(Object.fromEntries(rungs.map((rung) => [rung.slotId, rung.value])));
  const bf16 = choice.precision === "bf16";
  const switchOn = choice.masterEncode === "crf12";
  if (choice.mode === "t2v") {
    if (choice.inputCount !== 0) return { refusal: "Text to video takes no picture." };
    /* House is production's values on the fork, and production saves at CRF 12 while the switch is on: that is production's switch, not a Max rung. */
    const house = switchOn ? Object.freeze({ saveCrf: LTX25_MASTER_ENCODE_CRF }) : Object.freeze({});
    return {
      engineId: bf16 ? "ltx-lab-t2v-bf16" : "ltx-lab-t2v",
      inputCount: 0,
      editable: choice.preset === "custom",
      presetValues: choice.preset === "max" ? Object.freeze({ ...house, ...maxValues() }) : choice.preset === "house" ? house : Object.freeze({}),
      note: choice.preset === "house"
        ? `Production has no text-to-video lane, so House here is production's values on the Lab fork (saved at CRF ${switchOn ? "12, as production saves while this server's encode switch is on" : "23, what production's codec auto gives"}).`
        : null,
    };
  }
  if (choice.inputCount < 1) return { refusal: "Add a start picture: image to video starts from it." };
  if (choice.inputCount > 2) return { refusal: "Image to video takes a start picture and, optionally, an end picture." };
  const bridge = choice.inputCount === 2;
  if (choice.lane !== "two-stage") {
    if (bf16) return { refusal: "Only the two-stage lane has a BF16 package." };
    if (bridge) return { refusal: "First-and-last runs on the two-stage lane only; remove the end picture or switch lanes." };
    const engines = CONTROL_ENGINES[choice.lane];
    const engineId = switchOn ? engines.crf12 : engines.codecDefault;
    return {
      engineId,
      inputCount: 1,
      editable: true,
      presetValues: Object.freeze({}),
      note: switchOn && engineId !== engines.codecDefault ? SWITCH_ON_NOTE : null,
    };
  }
  if (bridge && bf16) {
    return { refusal: "There is no BF16 first-and-last graph; remove the end picture or choose INT8." };
  }
  if (choice.preset === "house") {
    /* The BF16 pin has no CRF-12 revision, so production renders it at CRF 23 either way. */
    const engineId = bf16 ? "ltx-two-stage-bf16" : switchOn ? "ltx-two-stage-crf12" : "ltx-two-stage";
    return {
      engineId,
      inputCount: choice.inputCount,
      editable: false,
      presetValues: Object.freeze({}),
      note: engineId === "ltx-two-stage-crf12" ? SWITCH_ON_NOTE : null,
    };
  }
  if (choice.preset === "max") {
    if (bridge) {
      /* The fork has no first-and-last graph, so no promoted rung can be set on it: Max is the bridge House runs. */
      const house = labVideoRoute({ ...choice, preset: "house" }, rungs);
      if ("refusal" in house) return house;
      return { ...house, note: "First-and-last has no Lab fork graph yet, so Max's rungs cannot be set on it; it runs the bridge House runs." };
    }
    return {
      engineId: bf16 ? "ltx-lab-bf16" : "ltx-lab",
      inputCount: 1,
      editable: false,
      presetValues: maxValues(),
      note: null,
    };
  }
  if (bridge) {
    return {
      engineId: switchOn ? "ltx-two-stage-crf12" : "ltx-two-stage",
      inputCount: 2,
      editable: true,
      presetValues: Object.freeze({}),
      note: "Custom first-and-last edits the production bridge's own slots (the holds and compression); the stage-2 levers live on the Lab fork, which has no first-and-last graph yet.",
    };
  }
  return { engineId: bf16 ? "ltx-lab-bf16" : "ltx-lab", inputCount: 1, editable: true, presetValues: Object.freeze({}), note: null };
}

/** What House says when an adapter is chosen: production has no adapter lane. */
export const LAB_ADAPTER_HOUSE_NOTE = "With an adapter, House is the Lab fork at production's values with the adapter on both guiders (production has no adapter lane; at strength 0 the fork samples what the fork without it samples).";

/**
 * WHO'S IN IT (2026-09-28, #181 Phase 3). With an adapter chosen, the take
 * runs on the two-stage lane's adapter fork (lib/comfy/
 * ltx25-lab-adapter-packages.ts), INT8 or BF16, image or text to video: House
 * at the fork's own (production's) values, Max at House plus the promoted
 * rungs (none yet, so House), Custom with every lever open. Production has no
 * adapter lane, so House here, as on text to video, is production's values
 * on the fork, saved at CRF 12 while the encode switch is on. The dev lane
 * has one adapter graph, text to video (2026-11-13: an adapter trained on the
 * dev transformer is judged there), routed exactly as the dev lane routes
 * without one, House included (the distilled control, here the distilled
 * adapter fork). Nothing else has an adapter graph: dev image to video, the
 * production controls and first-and-last are refused by name rather than
 * silently run without it.
 */
function labAdapterVideoRoute(
  choice: LabVideoChoice,
  rungs: readonly LabMaxRung[],
): LabVideoRoute | { readonly refusal: string } {
  if (choice.lane === "dev") {
    if (choice.mode !== "t2v") {
      return { refusal: "The dev (guided) lane's adapter graph is text to video only; choose text to video, or the two-stage lane for image to video with an adapter." };
    }
    // House re-enters labVideoRoute on the two-stage lane with the adapter still chosen, so it is the distilled adapter fork.
    const dev = labDevVideoRoute(choice, rungs);
    if ("refusal" in dev || choice.preset === "house") return dev;
    return { ...dev, engineId: "ltx-lab-dev-t2v-adapter" };
  }
  if (choice.lane !== "two-stage") {
    return { refusal: "An adapter runs only on the two-stage lane's Lab forks, or on the dev lane for text to video; choose one, or choose Nobody under Who's in it." };
  }
  if (choice.preset === "dev-comfy" || choice.preset === "dev-python") {
    return { refusal: "The vendor presets belong to the dev (guided) lane; choose that lane (its text to video has an adapter graph), or House, Max or Custom here." };
  }
  if (choice.mode === "t2v") {
    if (choice.inputCount !== 0) return { refusal: "Text to video takes no picture." };
  } else {
    if (choice.inputCount < 1) return { refusal: "Add a start picture: image to video starts from it." };
    if (choice.inputCount > 1) return { refusal: "There is no first-and-last graph with an adapter; remove the end picture, or choose Nobody under Who's in it." };
  }
  const bf16 = choice.precision === "bf16";
  const engineId = choice.mode === "t2v"
    ? bf16 ? "ltx-lab-t2v-adapter-bf16" : "ltx-lab-t2v-adapter"
    : bf16 ? "ltx-lab-adapter-bf16" : "ltx-lab-adapter";
  const inputCount = choice.mode === "t2v" ? 0 : 1;
  if (choice.preset === "custom") return { engineId, inputCount, editable: true, presetValues: Object.freeze({}), note: null };
  const switchOn = choice.masterEncode === "crf12";
  const house: Readonly<Record<string, LabSlotValue>> = switchOn ? Object.freeze({ saveCrf: LTX25_MASTER_ENCODE_CRF }) : Object.freeze({});
  const saved = ` Saved at CRF ${switchOn ? "12, as production saves while this server's encode switch is on" : "23, what production's codec auto gives"}.`;
  if (choice.preset === "max") {
    const values = Object.freeze({ ...house, ...Object.fromEntries(rungs.map((rung) => [rung.slotId, rung.value])) });
    return { engineId, inputCount, editable: false, presetValues: values, note: rungs.length === 0 ? `${LAB_MAX_IS_HOUSE_NOTE} ${LAB_ADAPTER_HOUSE_NOTE}${saved}` : null };
  }
  return { engineId, inputCount, editable: false, presetValues: house, note: `${LAB_ADAPTER_HOUSE_NOTE}${saved}` };
}

/** The Python-like preset's values over the dev template's own (the vendor ComfyUI graph's sampling values; its negative is the artist's box). */
export const LAB_DEV_PYTHON_PRESET_VALUES: Readonly<Record<string, LabSlotValue>> = Object.freeze({
  stage1Steps: 30,
  stage1VideoCfg: 3,
  stage1AudioCfg: 3,
});

/**
 * THE DEV (GUIDED) LANE'S ROUTE. House is the two-stage lane's House route,
 * exactly (engine, pictures, values), with a note saying it is the distilled
 * control; Vendor Comfy runs the dev package at its own template literals;
 * Python-like sets 30 steps at CFG 3 over them; Custom opens every lever.
 * While the encode switch is on, both vendor presets save at CRF 12, as
 * House does, so a dev take and its control are encoded alike.
 */
function labDevVideoRoute(
  choice: LabVideoChoice,
  rungs: readonly LabMaxRung[],
): LabVideoRoute | { readonly refusal: string } {
  if (choice.precision === "bf16") {
    return { refusal: "The dev transformer is installed as INT8 only, so the dev (guided) lane has no BF16 package; choose INT8." };
  }
  if (choice.mode === "t2v") {
    if (choice.inputCount !== 0) return { refusal: "Text to video takes no picture." };
  } else {
    if (choice.inputCount < 1) return { refusal: "Add a start picture: image to video starts from it." };
    if (choice.inputCount > 1) {
      return { refusal: "The dev (guided) lane has no first-and-last graph; remove the end picture, or use the distilled two-stage lane for an end picture." };
    }
  }
  if (choice.preset === "max") {
    return { refusal: "Max belongs to the distilled two-stage lane (House plus the owner's promoted rungs); the dev (guided) lane offers House, Vendor Comfy, Python-like and Custom." };
  }
  if (choice.preset === "house") {
    const house = labVideoRoute({ ...choice, lane: "two-stage", preset: "house" }, rungs);
    if ("refusal" in house) return house;
    return { ...house, note: house.note ? `${LAB_DEV_HOUSE_NOTE} ${house.note}` : LAB_DEV_HOUSE_NOTE };
  }
  const engineId = choice.mode === "t2v" ? "ltx-lab-dev-t2v" : "ltx-lab-dev";
  const inputCount = choice.mode === "t2v" ? 0 : 1;
  if (choice.preset === "custom") {
    return { engineId, inputCount, editable: true, presetValues: Object.freeze({}), note: null };
  }
  const save: Record<string, LabSlotValue> = choice.masterEncode === "crf12" ? { saveCrf: LTX25_MASTER_ENCODE_CRF } : {};
  const values: Record<string, LabSlotValue> = choice.preset === "dev-python" ? { ...save, ...LAB_DEV_PYTHON_PRESET_VALUES } : save;
  return {
    engineId,
    inputCount,
    editable: false,
    presetValues: Object.freeze(values),
    note: choice.masterEncode === "crf12"
      ? "Saved at CRF 12, as production (and so House) saves while this server's encode switch is on."
      : null,
  };
}

/**
 * The size budget a lane's grid implies: a two-stage lane (/64) renders up to
 * production's 1920x1088; a native single-stage lane (/32) samples every pixel
 * in one pass and is qualified at 960x544, so a picture's shape is matched
 * inside that budget (the artist can still type a larger size).
 */
export function labVideoSizeBudget(quantum: number): { readonly quantum: number; readonly maxSide: number; readonly maxPixels: number; readonly minSide: number } {
  return quantum === 32
    ? { quantum, maxSide: 1920, maxPixels: 960 * 544, minSide: 256 }
    : { quantum, maxSide: 1920, maxPixels: 1920 * 1088, minSide: 256 };
}

/**
 * The size nearest a picture's shape on the lane's grid, within the mode's
 * budget. LTXVImgToVideoInplace centre-crops a start picture to the latent's
 * aspect inside the node, so matching the shape keeps the whole picture.
 */
export function labVideoSizeForPicture(
  picture: { readonly width: number; readonly height: number },
  limits: { readonly quantum: number; readonly maxSide: number; readonly maxPixels: number; readonly minSide: number },
): { readonly width: number; readonly height: number } {
  const aspect = picture.width / picture.height;
  let best: { width: number; height: number; score: number } | null = null;
  for (let width = limits.minSide; width <= limits.maxSide; width += limits.quantum) {
    for (const height of [Math.floor(width / aspect / limits.quantum) * limits.quantum, Math.ceil(width / aspect / limits.quantum) * limits.quantum]) {
      if (height < limits.minSide || height > limits.maxSide || width * height > limits.maxPixels) continue;
      const shapeError = Math.abs(width / height - aspect) / aspect;
      /* Prefer the true shape first, then the most pixels. */
      const score = shapeError * 10 - (width * height) / limits.maxPixels;
      if (!best || score < best.score) best = { width, height, score };
    }
  }
  return best ? { width: best.width, height: best.height } : { width: limits.minSide, height: limits.minSide };
}

/** How far a picture's shape is from the render's, as a fraction (0.01 = 1%). */
export function labVideoShapeMismatch(
  picture: { readonly width: number; readonly height: number },
  render: { readonly width: number; readonly height: number },
): number {
  const a = picture.width / picture.height;
  const b = render.width / render.height;
  return Math.abs(a - b) / b;
}
