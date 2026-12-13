import { resolveLabSlotValues, type LabSlotValue } from "@/lib/lab/lab-modes";
import type { LabModeOffer } from "@/lib/lab/lab-package-bindings";
import { labVideoRoute, labVideoSizeBudget, labVideoSizeForPicture, type LabMasterEncode } from "@/lib/lab/lab-video-presets";

/**
 * THE REQUEST IMAGE → VIDEO'S RENDER SENDS AT HOUSE, FOR A CALLER WITH NO FORM (pure, client-safe).
 *
 * Train's starter pack (2026-11-12) queues several takes from one press and must send exactly what the Image → Video
 * page would send for the same pictures and words with nothing touched: the production two-stage lane at INT8, House,
 * the size matched to the start picture's shape, 5 s at 24 fps, no negative, and the first-and-last bridge when there
 * is an end picture. It reads the same route, offer and slot resolver the page reads (components/rnd/lab/video-tab.tsx);
 * tests/lab-house-video-request.test.mjs holds it to the page's own posted body, so the two cannot drift apart.
 */

export interface LabHousePicture {
  readonly sha256: string;
  readonly width: number | null;
  readonly height: number | null;
}

export interface LabHouseVideoRequest {
  readonly mode: "i2v";
  readonly packageId: string;
  readonly expectedRevision: string;
  readonly prompt: string;
  readonly negativePrompt: null;
  readonly inputs: readonly string[];
  readonly slotValues: Readonly<Record<string, LabSlotValue>>;
  readonly seeds: readonly number[];
}

/** The page's own defaults before the artist touches anything (video-tab.tsx's initial state). */
const PAGE_DEFAULTS = Object.freeze({ width: 1920, height: 1088, durationSeconds: 5, fps: 24 });

export function labHouseImageToVideoRequest(input: {
  readonly offer: LabModeOffer;
  readonly masterEncode: LabMasterEncode;
  readonly start: LabHousePicture;
  readonly end: LabHousePicture | null;
  readonly prompt: string;
  readonly seed: number;
}): { readonly request: LabHouseVideoRequest } | { readonly refusal: string } {
  if (input.offer.mode !== "i2v") return { refusal: "This is the Image → Video request; the offer is another tool's." };
  const routed = labVideoRoute({ mode: "i2v", lane: "two-stage", precision: "int8", preset: "house", inputCount: input.end ? 2 : 1, masterEncode: input.masterEncode, adapter: false });
  if ("refusal" in routed) return routed;
  const engine = input.offer.engines.find((entry) => entry.id === routed.engineId) ?? null;
  const target = engine?.packages[routed.inputCount] ?? null;
  if (!target) return { refusal: `${input.end ? "The first-and-last bridge" : "The two-stage lane"} is not offered on this machine.` };
  const slots = target.slots;
  const knobSlots = slots.filter((slot) => slot.rule.group === "knob");
  const geometryIds = new Set(slots.filter((slot) => slot.rule.group === "geometry").map((slot) => slot.id));
  const widthRule = slots.find((slot) => slot.id === "width")?.rule;
  const quantum = widthRule && (widthRule.valueKind === "number" || widthRule.valueKind === "integer") ? widthRule.multipleOf ?? 64 : 64;
  const house = Object.fromEntries(knobSlots.map((slot) => [slot.id, slot.house])) as Record<string, LabSlotValue>;
  const knobValues = { ...house, ...Object.fromEntries(Object.entries(routed.presetValues).filter(([id]) => Object.hasOwn(house, id))) };
  const size = input.start.width && input.start.height
    ? labVideoSizeForPicture({ width: input.start.width, height: input.start.height }, labVideoSizeBudget(quantum))
    : { width: PAGE_DEFAULTS.width, height: PAGE_DEFAULTS.height };
  const geometry = Object.fromEntries(Object.entries({ ...size, durationSeconds: PAGE_DEFAULTS.durationSeconds, fps: PAGE_DEFAULTS.fps }).filter(([id]) => geometryIds.has(id)));
  const checked = resolveLabSlotValues("i2v", { ...geometry, ...knobValues }, { declaredSlotIds: slots.map((slot) => slot.id), engineId: routed.engineId, houseValues: house, prompt: input.prompt });
  if ("refusal" in checked) return checked;
  return {
    request: Object.freeze({
      mode: "i2v",
      packageId: target.packageId,
      expectedRevision: target.revisionId,
      prompt: input.prompt,
      negativePrompt: null,
      inputs: Object.freeze([input.start.sha256, ...(input.end ? [input.end.sha256] : [])]),
      slotValues: checked.values,
      seeds: Object.freeze([input.seed]),
    }),
  };
}
