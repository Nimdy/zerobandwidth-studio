/**
 * THE CONTROL INTERFERENCE MATRIX — when you ask for one thing, what else moves?
 *
 * ## Why this is not in any model card
 *
 * Controls are documented one at a time. Shot size does this, camera angle does
 * that. Nobody publishes what asking for one COSTS you in the others, because
 * measuring it means running the same shot with one clause added and comparing
 * the things you did not ask about.
 *
 * Done that way on 2026-09-20 it produced the single fact that currently blocks
 * a UI control: **every camera angle that landed took the framing as payment**,
 * three for three. An angle picker shipped beside a framing picker would
 * silently override it, which is worse than having no angle picker at all.
 *
 * ## How to read it
 *
 * `intended` is whether the thing you asked for actually happened. Everything
 * after it is collateral — a change in something you did NOT ask about, measured
 * against a control cell that differed only in lacking that one clause.
 *
 * A row with a landed intent and no collateral is a control that can ship as-is.
 * A row with collateral is a control that needs its cost stated in the UI, or a
 * different mechanism entirely.
 */

export interface ControlCost {
  /** What the artist asked for. */
  readonly asked: string;
  /** Did the requested property actually change? */
  readonly intended: "landed" | "partial" | "refused";
  /** What else moved, that nobody asked to move. */
  readonly collateral: readonly { readonly what: string; readonly cost: string }[];
  /** The cells, so the row can be re-opened. */
  readonly cells: readonly string[];
  /** What this means for shipping it as a control. */
  readonly verdict: string;
}

export const CONTROL_INTERFERENCE: readonly ControlCost[] = Object.freeze([
  {
    asked: "Shot size — one of six framings",
    intended: "landed",
    collateral: [],
    cells: ["g01-extreme-wide", "g02-full", "g03-cowboy", "g04-medium", "g05-close", "g06-extreme-close"],
    verdict:
      "SHIPS AS IS. 6 of 6 exact, and nothing else moved. The identity that follows from the framing is the ladder, not interference — a smaller face is the shot you asked for.",
  },
  {
    asked: "Camera move — scene-specific wording, on a TIGHT opening (§8v)",
    intended: "landed",
    collateral: [
      { what: "framing, over the clip", cost: "drifts 0.43x to 1.62x; 3 of 4 lose the subject entirely by 5s" },
    ],
    cells: ["c02-push-in", "c04-pan-left", "c05-tilt-up", "c06-arc-right", "c10-track-past"],
    verdict:
      "NEEDS A DESTINATION. The direction is reliable and the magnitude is not, so the shot ends wherever the move stopped. Note what these cells actually were: §8v's own scene-specific sentences, opening on a tight frame. That is NOT what the product ships — see the row below.",
  },
  {
    asked: "Camera move — the SHIPPED menu phrases, on a house-rule opening (§8an)",
    intended: "refused",
    collateral: [
      { what: "the move itself", cost: "9 of 11 collapsed into one pull-back regardless of what was asked for" },
      { what: "magnitude", cost: "a SHORT pull-back that STOPS landed 0.21x — identical to the full pull-back" },
    ],
    cells: ["n04-pull-back", "n06-pull-back-stops", "n07-lateral-tracking", "n08-tilt-up", "n10-tilt-drift", "n11-micro-drift"],
    verdict:
      "DO NOT PRESENT AS A CONTROL YET. Every one of these phrases already names its ending, which IS the destination fix the row above proposed — written in prose, and measured not to work. A sideways track retreated straight backward with the tunnel symmetry intact; a tilt up pulled back with the subject still fully in frame. Only the push-in family executes, and it overshoots into a close-up. Whether the cause is the generic wording or the wider opening is unresolved, and separating them is the one test still to run.",
  },
  {
    asked: "A destination FRAME instead of a destination sentence (§8at)",
    intended: "landed",
    collateral: [],
    cells: ["lastguide control", "lastguide to-wide", "lastguide to-close"],
    verdict:
      "THE ONE CAMERA CONTROL MEASURED TO WORK, and the only clean row on this page for a camera. No prompt in any arm mentions the camera: guided to a rendered wide it lands 39px against a 37px target, guided to a close-up 363px against 376px, in opposite directions from one identical opening. Magnitude was never uncontrollable — it was never controllable by LANGUAGE. Not shipped: the graph needs guide-cropping around the upscaler, and the product has nowhere to get an end frame yet.",
  },
  {
    asked: "The picker overriding camera words typed in the description (§8ao)",
    intended: "refused",
    collateral: [],
    cells: ["n02-push-in", "n04-pull-back", "n12-pull-then-push", "n13-push-then-pull"],
    verdict:
      "ORDERING IS NOT A GUARD. The picker's sentence is appended LAST on the assumption that last wins; a push-in placed after a pull-back still pulled back, 0.28x. Shipped as the `camera-elsewhere` advisory rather than a rewrite — the artist owns the words.",
  },
  {
    asked: "Canted horizon — twenty degrees, written INSIDE the shot sentence (§8aa)",
    intended: "landed",
    collateral: [
      { what: "shot size", cost: "face 181px → 81px, a 55% loss on an instruction that said 'from the chest up'" },
      { what: "identity", cost: ".858 → .699" },
    ],
    cells: ["g09-canted", "h03-canted-20deg"],
    verdict:
      "CONFIRMED BY A SECOND INSTRUMENT. Re-measured with structure-tensor orientation: h03 reads -15.7 degrees against the 16.2 originally recorded, and g09, e01 and e02 all read level exactly as recorded. Two independent instruments, four cells. The cost to framing is real and unchanged.",
  },
  {
    asked: "The same rotation APPENDED as a trailing sentence, at five angles (§8aq)",
    intended: "refused",
    collateral: [],
    cells: ["r20-cant", "r25-cant", "r30-cant", "r35-cant", "r40-cant", "x0-number-word", "x1-geometry-only", "x2-both"],
    verdict:
      "NOTHING MOVED, EIGHT TIMES. 20 through 40 degrees, plus three clause variants including one carrying BOTH of §8aa's clauses — all perfectly level, on a validated instrument and confirmed by opening the frames. The difference from the row above is structural: §8aa writes the rotation INSIDE the sentence naming the shot, as a property of it, with two reinforcing clauses; these append it after a longer composition. Where a clause SITS may matter as much as what it says. Two cells are queued to separate that from the seed, and until they land §8aj's 20-to-45 interval is not closed and no ceiling should be quoted.",
  },
  {
    asked: "Low camera — lens fifteen centimetres above the road",
    intended: "landed",
    collateral: [
      { what: "shot size", cost: "face 205px → 67px, a 67% loss" },
      { what: "the amount", cost: "reads as roughly a metre, not fifteen centimetres" },
    ],
    cells: ["g07-low-angle", "h01b-lens-15cm-chestup"],
    verdict:
      "BLOCKED. It kills the recorded 'will not go below eye level' limit — the adjective was what failed, not the model — but you get the angle or the framing, not both in words.",
  },
  {
    asked: "High camera — lens seventy-five degrees above",
    intended: "landed",
    collateral: [
      { what: "shot size", cost: "face 186px → 79px, a 57% loss" },
      { what: "the amount", cost: "reads as roughly twenty-five degrees, not seventy-five" },
    ],
    cells: ["g08-high-angle", "h02b-birdseye-chestup"],
    verdict: "BLOCKED, same as the low angle and by the same mechanism.",
  },
  {
    asked: "Profile — the head turned fully to the side",
    intended: "landed",
    collateral: [{ what: "identity", cost: ".839 → .574 at a slightly LARGER face" }],
    cells: ["g04-medium", "g10-profile"],
    verdict:
      "SHIPS WITH A WARNING. The cost is real and unavoidable — a frontal full shot at 103px beats a profile at 216px — so the UI should say that turning the head costs more likeness than shrinking the face.",
  },
  {
    asked: "Silhouette — a person as a dark shape, facing the lens",
    intended: "refused",
    collateral: [],
    cells: ["g11-silhouette", "h04-two-stops-under", "h10-silhouette-door"],
    verdict:
      "NOT AVAILABLE, and stageable around. Three attempts returned a face BRIGHTER than its frame. The same model silhouettes a boot, a hand, and a person seen from behind — so it is face protection, not a missing capability.",
  },
  {
    asked: "Any clip effect",
    intended: "landed",
    collateral: [{ what: "resolution", cost: "1920x1088 in, 960x544 or smaller out — four of five passes" }],
    cells: ["clean-plate", "day-to-night", "colorization", "decompression"],
    verdict:
      "STATE THE COST AT THE POINT OF USE. The requested size is the OUTPUT size, and asking for the master's size is what produced both refusals, so on this hardware every effect is a downscale.",
  },
  {
    asked: "Lens distance — a hand's width from the face",
    intended: "landed",
    collateral: [],
    cells: ["e06-wide-lens-bow", "h05-ecu-boot"],
    verdict:
      "SHIPS AS IS, and is the workaround for the rows above. Distance is a property of the IMAGE, so it survives where shot-size words get traded away for camera position — a 330px face from an instruction that never said 'close-up'.",
  },
]);

/** How many controls can ship untouched, and how many carry a hidden cost. */
export function interferenceTally(rows: readonly ControlCost[] = CONTROL_INTERFERENCE) {
  return {
    total: rows.length,
    clean: rows.filter((r) => r.intended === "landed" && r.collateral.length === 0).length,
    costly: rows.filter((r) => r.intended === "landed" && r.collateral.length > 0).length,
    refused: rows.filter((r) => r.intended === "refused").length,
  };
}
