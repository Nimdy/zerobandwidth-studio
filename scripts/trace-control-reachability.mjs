#!/usr/bin/env node
/**
 * DOES THIS PRODUCER CONTROL REACH A RENDER? — the second question.
 *
 * ## Why this exists when trace:slots already runs
 *
 * Because `trace:slots` says so itself. Its header: "What this deliberately does
 * NOT claim: that a live slot is REACHABLE BY A PRODUCER. A slot can route
 * perfectly and still have no control that ever sets it — that is a second
 * question." This is that second question, and its mirror: a CONTROL the UI
 * offers that reaches no graph.
 *
 * On 2026-09-20/21 four of these were found by hand, hours apart, each by
 * someone happening to trace it:
 *
 *   CAMERA_MOVES        a whole camera registry whose picker was deleted on
 *                       2026-08-21, still carrying "PROVEN" comments
 *   node 1008           a negative-prompt slot measured PIXEL-IDENTICAL with it
 *                       filled and empty (§8ar) — it routes, and cfg 1 makes it
 *                       inert, so trace:slots reports it as a warning and not a
 *                       failure, correctly
 *   the reference sheet a lane with a route, a UI and green tests that no shot
 *                       can attach anything to
 *   items               a Canvas resource with no origin that a still direction
 *                       will accept
 *
 * Every one is the same shape and none is a dead Declared Slot, so none was
 * catchable by the existing five scanners or by the slot tracer.
 *
 * ## What this does
 *
 * It does not read code and it does not match prose. For each control it calls
 * the REAL compose functions twice — once per value of the control's own enum —
 * and diffs the text that actually reaches a render. A control whose every value
 * produces identical bytes on every surface changes nothing, whatever the menu,
 * the docs or a test says.
 *
 * For resources it does the same thing structurally: it hands the still-direction
 * parser a synthetic input of each origin kind and records which kinds are
 * ACCEPTED. A resource the parser rejects cannot be a reference for a still, no
 * matter what the library offers.
 *
 * No GPU, no ComfyUI, no database: every function called here is pure.
 *
 * ## The surfaces, and why there are several
 *
 * "Reaches a render" is not one thing on this stack, so the report names which:
 *
 *   keyframe-composer  `composeShotPrompt` — the LEGACY/recovery keyframe lane
 *                      (guarded by `assertRecoveryRenderLane`), the VLM critic
 *                      and telemetry. NOT the sovereign project-keyframe lanes,
 *                      which bind the artist's accepted still direction.
 *   clip               `resolvedLtxMotionPrompt` — what the LTX reference lane
 *                      actually binds as the motion text.
 *   board-motion       `composeStoryboardMotionPrompt` — what Build writes into
 *                      `shot.motionPrompt`, and therefore into the clip.
 *
 * A control that moves only `keyframe-composer` is worth knowing about: on the
 * sovereign lanes the artist's instruction is bound verbatim, so such a control
 * steers the critic and the telemetry and not the picture.
 *
 * ## What this deliberately does NOT claim
 *
 * That a control which changes bytes changes the OUTPUT. §8ar is the standing
 * counter-example: a negative prompt reaches the graph and moves zero pixels at
 * cfg 1. Bytes changing is necessary, not sufficient, and craft is never
 * testable (AGENTS.md). It also cannot see a control consumed by a lane this
 * file does not model; every surface it checks is named above, and anything
 * else is reported as UNMODELLED rather than as dead.
 */
import { ENERGY_OPTIONS, CAMERA_MOVES } from "@/lib/projects/presets";
import { composeShotPrompt } from "@/lib/projects/prompt";
import { resolvedLtxMotionPrompt } from "@/lib/projects/ltx-reference-snapshot";
import { shouldUseJourneyHandoff } from "@/lib/continuity/plan";
import {
  STORYBOARD_CAMERA_MOVES,
  STORYBOARD_SHOT_SIZES,
  STORYBOARD_SUBJECT_POSTURES,
  composeStoryboardMotionPrompt,
} from "@/lib/projects/storyboard-board-types";
import { projectKeyframeSketchWantedView } from "@/lib/projects/project-keyframe-sketch-policy";
import { parseStillDirection } from "@/lib/projects/artist-still-direction";
import { LTX_PACKAGE_IDS } from "@/lib/comfy/ltx-package-selection";
import { ltxReferenceSlots } from "@/lib/comfy/ltx-reference-lane";
import { shotSongSlices, beatTimes, planBeatAlignedCut } from "@/lib/projects/project-song";

const ok = (s) => `[32m${s}[0m`;
const bad = (s) => `[31m${s}[0m`;
const warn = (s) => `[33m${s}[0m`;

/** A minimal Shot/Project that every compose function below accepts. */
const SHOT = Object.freeze({
  id: "shot-probe",
  label: "probe",
  section: "probe",
  index: 0,
  prompt: "A man stands under the lamps between the pillars of the underpass.",
  motionPrompt: "He shifts his weight and holds the look.",
  energy: "medium",
  cameraMove: "",
  seed: 70707,
  durationSeconds: 5,
  fps: 24,
  width: 1920,
  height: 1088,
  castMemberIds: [],
});
const PROJECT = Object.freeze({
  id: "project-probe",
  name: "probe",
  mood: "",
  colorWorld: "",
  visualRule: "",
  castDescriptors: {},
});

/**
 * Each probe varies ONE control across its own real enum and reports which
 * surfaces moved. Values come from the shipped registries, never retyped, so a
 * registry that grows is covered without editing this file.
 */
const PROBES = [
  {
    id: "energy",
    label: "Energy",
    control: "shot.energy",
    values: ENERGY_OPTIONS.map((o) => o.value),
    surfaces: (v) => ({
      "keyframe-composer": composeShotPrompt(PROJECT, { ...SHOT, energy: v }),
      clip: resolvedLtxMotionPrompt({ ...SHOT, energy: v }),
    }),
  },
  {
    id: "cameraMove",
    label: "Camera move (Shot)",
    control: "shot.cameraMove",
    /*
     * NOT A PRODUCER CONTROL, AND SETTING IT STOPS THE RENDER.
     *
     * Listing it as one was this report's own defect, found 2026-09-21 while
     * answering the owner's audit of the producer controls. Three facts, each
     * checked at HEAD rather than taken from a note:
     *
     *   - the picker was deleted on 2026-08-21 (f3161f1c); `shot-card` imports
     *     CAMERA_MOVES and never renders a menu from it;
     *   - `shot.cameraMove` BLOCKS BOTH keyframe lanes outright
     *     (project-keyframe-plain-policy.ts:214, -conditioned-policy.ts:242),
     *     so a value here disables keyframe rendering for that Shot;
     *   - `storyboard-shot-plan.ts:39` carries the invariant that the move must
     *     never be written here, for exactly that reason.
     *
     * The live camera vocabulary is `STORYBOARD_CAMERA_MOVES`, whose clipPhrase
     * has two real pickers and reaches the motion prompt. That is the row below.
     */
    blocks: "setting it blocks BOTH keyframe lanes; the picker was deleted 2026-08-21",
    values: CAMERA_MOVES.map((m) => m.id),
    surfaces: (v) => ({
      "keyframe-composer": composeShotPrompt(PROJECT, { ...SHOT, cameraMove: v }),
      clip: resolvedLtxMotionPrompt({ ...SHOT, cameraMove: v }),
    }),
  },
  {
    id: "boundaryMode",
    label: "Boundary before this shot",
    control: "shot.boundaryMode",
    /*
     * Not a TEXT control: it chooses which IMAGE opens the clip. The surface is
     * therefore the decision itself — `shouldUseJourneyHandoff` — because that
     * is what `render-job-server` reads when it picks between the prior clip's
     * final frame and this shot's own keyframe.
     */
    values: ["hard-cut", "match-cut", "continue-from-last-frame"],
    surfaces: (v) => ({
      "clip-opening-frame": shouldUseJourneyHandoff(PROJECT, { ...SHOT, boundaryMode: v })
        ? "the previous clip's final frame"
        : "this shot's own keyframe",
    }),
  },
  {
    id: "boardCamera",
    label: "Camera move (board panel)",
    control: "panel.camera",
    values: STORYBOARD_CAMERA_MOVES.map((m) => m.id),
    surfaces: (v) => ({
      "board-motion": composeStoryboardMotionPrompt("A man under the lamps.", v, [], "He shifts his weight."),
    }),
  },
  {
    id: "subjectPosture",
    label: "Subject posture (board panel)",
    control: "panel.subjectPosture",
    values: STORYBOARD_SUBJECT_POSTURES.map((p) => p.id),
    surfaces: (v) => ({
      "sketch-cast-view": String(
        projectKeyframeSketchWantedView({ shotSize: "close", subjectPosture: v }),
      ),
    }),
  },
  {
    /*
     * THE MOTION METHOD, probed by what each lane actually BINDS.
     *
     * The surface is not text: it is the set of extra inputs a package
     * conditions on. That is the right question for this tracer because the
     * four defects in its header are all the same shape — a lane offered in a
     * menu that reaches nothing — and because `bindsAudio`, `bindsEndImage` and
     * `bindsReferenceSheet` are BOOLEANS ON A REGISTRY, which no slot path and
     * no prose test can see. Flip one to false and this row goes flat.
     *
     * `ltxReferenceSlots` is the real binder, called with every extra value
     * supplied, so a lane that declares an input and never binds it shows up as
     * a lane whose inputs are indistinguishable from the plain one.
     */
    id: "motionPackage",
    label: "Motion method (which inputs the lane binds)",
    control: "shot.ltxPackageId",
    values: [...LTX_PACKAGE_IDS],
    surfaces: (v) => {
      const params = {
        prompt: "A man under the lamps.", negativePrompt: "",
        referenceImageName: "start.png", endImageName: "end.png",
        referenceSheetName: "sheet.png", msrReferenceNames: ["a.png", "b.png"],
        audioReferenceName: "song.mp3", audioStartSeconds: 12.5,
        seed: 1, outputPrefix: "o",
      };
      const timing = { width: 1920, height: 1088, fps: 24, durationSeconds: 5 };
      let bound;
      try {
        bound = ltxReferenceSlots(params, timing, {}, v);
      } catch (error) {
        return { "clip-inputs": `refused: ${error.message}` };
      }
      const inputs = bound
        .filter((slot) => ["referenceImage", "endImage", "referenceSheet", "msrReference1", "audioReference"].includes(slot.name))
        .map((slot) => slot.name)
        .sort();
      return { "clip-inputs": inputs.join(" + ") || "none" };
    },
  },
  {
    /*
     * THE CUT ITSELF, probed as an audio control.
     *
     * A shot's LENGTH is a producer control on every lane, but on `ltx25-a2v`
     * it also decides WHICH SECONDS OF THE SONG the model hears — and that is
     * the half nothing else here watches. If `shotSongSlices` ever stopped
     * being the rule the render reads, this row would go flat while every
     * video-side test stayed green.
     *
     * The values are seconds rather than a shipped enum because take length is
     * a free number; they are the three the render budgets actually see.
     */
    id: "songSlice",
    label: "Take length (which seconds of the song a shot hears)",
    control: "shot.durationSeconds",
    values: [3, 5, 8],
    surfaces: (v) => {
      const [, second] = shotSongSlices([
        { id: "a", audioStart: null, audioEnd: null, durationSeconds: v },
        { id: "b", audioStart: null, audioEnd: null, durationSeconds: 5 },
      ]);
      return { "song-slice": `${second.start.toFixed(2)}s - ${second.end.toFixed(2)}s` };
    },
  },
  {
    /*
     * THE BEAT DIVISOR, and this probe exists because the one above cannot see
     * it. `songSlice` pins `audioStart: null` in its stubs, so it measures the
     * CURSOR fallback and would go on reporting green however the beat planner
     * behaved — the shape of a probe that watches the branch nobody changed.
     *
     * This one varies the divisor the producer actually picks and reports where
     * the cuts land, so a planner that stopped snapping shows up as a row whose
     * every value is the same.
     */
    id: "beatDivisor",
    label: "Cut every N beats (timeline)",
    control: "beatCut.everyNBeats",
    values: [1, 2, 4, 8],
    surfaces: (v) => {
      const plan = planBeatAlignedCut({
        shots: [3, 5, 4].map((seconds, index) => ({
          id: `s${index}`, label: `0${index + 1}`, durationSeconds: seconds, sceneNumber: 1,
        })),
        beats: beatTimes({ bpm: 120, offsetSeconds: 0 }, 120, v),
        songDurationSeconds: 120,
      });
      return {
        "beat-cut": plan.ok
          ? plan.slots.map((slot) => `${slot.start}-${slot.end}`).join(" ")
          : `refused: ${plan.reason.slice(0, 40)}`,
      };
    },
  },
  {
    id: "shotSize",
    label: "Shot size (board panel)",
    control: "panel.shotSize",
    values: STORYBOARD_SHOT_SIZES.map((s) => s.id),
    surfaces: (v) => ({
      "sketch-cast-view": String(
        projectKeyframeSketchWantedView({ shotSize: v, subjectPosture: "facing-camera" }),
      ),
    }),
  },
];

/**
 * Origin kinds a still direction may carry, probed through the REAL parser.
 *
 * The role matters as much as the kind — `parseStillDirection` validates the
 * pair, and a composition input must sit at index 0 — so each kind is tried
 * under both roles and counts as accepted if either parses. Anything else would
 * report a kind as rejected for carrying the wrong label.
 */
const ORIGIN_PROBES = [
  // "source" not "front": the still direction's own view set is
  // source/body/side/back, which is itself the answer to whether side and back
  // are first-class reference views here. They are.
  { kind: "character", expect: "bindable", origin: { kind: "character", characterId: "c1", view: "source" } },
  { kind: "character-side", expect: "bindable", origin: { kind: "character", characterId: "c2", view: "side" } },
  { kind: "character-back", expect: "bindable", origin: { kind: "character", characterId: "c3", view: "back" } },
  { kind: "location", expect: "bindable", origin: { kind: "location", locationId: "l1" } },
  { kind: "plate", expect: "bindable", origin: { kind: "plate", shotId: "s1", runId: null } },
  /*
   * A LANDING's composition: the previous shot's accepted still, by that shot
   * and the Run that drew it (§8bw). The Director binds it for a planned
   * landing (`director-stills-server`), and the artist can choose it too.
   */
  { kind: "landing", expect: "bindable", origin: { kind: "landing", shotId: "s0", runId: "r0" } },
  { kind: "drawing", expect: "bindable", origin: { kind: "drawing", panelId: "p1", runId: "r1" } },
  /*
   * An ITEM renders a reference image, and is DELIBERATELY not bindable.
   *
   * This probe first called it a GAP, which was wrong and is worth recording:
   * #57 removed the id-based attachment surface on 2026-08-19 on purpose, and
   * `item-library.tsx` says so in its own header and empty state — "a prop is
   * prompt words now... nothing about them reaches a render by id". The picture
   * exists for the PRODUCER to look at while writing those words, not for a
   * graph to bind.
   *
   * Reading the UI before believing the probe is what caught it. A scanner that
   * reports a deliberate design as a defect is the one that gets suppressed.
   */
  { kind: "item", expect: "reference-shelf", origin: { kind: "item", itemId: "i1" } },
  /*
   * A STYLE is tags, not a picture: `StyleEntry` carries `tags`/`styleTags`
   * and is consumed as the board's `styleContract`, woven into sketch TEXT. It
   * is correctly not an image reference, so a rejection here is EXPECTED and
   * reporting it as a finding would be a false alarm — the kind that gets a
   * scanner bulk-suppressed.
   */
  { kind: "style", expect: "not-an-image-reference", origin: { kind: "style", styleId: "st1" } },
];

/** Kinds this repo KNOWS are live, so the probe is validated before it is read. */
const ORIGIN_CONTROL_GROUP = ["character", "location", "plate", "drawing"];

function directionWith(origin, role) {
  return {
    version: 1,
    revision: "a".repeat(64),
    acceptedAt: new Date().toISOString(),
    treatment: { mode: "reference", referenceInputIndex: 0, text: "" },
    compositionText: "A man under the lamps.",
    subjectText: "",
    exactInstruction: "A man under the lamps.",
    inputs: [
      {
        role,
        origin,
        ref: { filename: "a.png", subfolder: "", type: "output" },
        sha256: "b".repeat(64),
        byteLength: 1,
      },
    ],
  };
}

function probeControls() {
  console.log("PRODUCER CONTROLS — does changing this change what reaches a render?\n");
  let dead = 0;
  for (const probe of PROBES) {
    const runs = probe.values.map((value) => ({ value, out: probe.surfaces(value) }));
    const names = Object.keys(runs[0].out);
    const moved = names.filter(
      (surface) => new Set(runs.map((r) => r.out[surface])).size > 1,
    );
    const label = `${probe.label}  (${probe.control}, ${probe.values.length} values)`;
    if (moved.length === 0) {
      dead += 1;
      console.log(`${bad("CHANGES NOTHING")}  ${label}`);
      console.log(`    every value produces identical bytes on: ${names.join(", ")}`);
    } else {
      /*
       * A CONTROL THAT MOVES ONLY `keyframe-composer` DOES NOT REACH A PICTURE,
       * and printing it green as "reaches" said otherwise. The header above has
       * always carried the caveat; the OUTPUT is what anybody actually reads,
       * and on 2026-09-21 the owner's own question — "Energy · what does this
       * even do?" — was answered by this report saying `reaches` about a value
       * whose every live call site is `validatePromptText(...)` discarded
       * (render-job-server) or `telemetryPrompt` (render-stage-server).
       *
       * `shot-card` already tells the producer the truth in the Energy hint:
       * "Planning value... not the bound instruction". The instrument was the
       * thing that overstated, so it now says PLANNING and names where it lands.
       */
      const planningOnly = moved.length === 1 && moved[0] === "keyframe-composer";
      console.log(`${probe.blocks ? bad("BLOCKS") : planningOnly ? warn("planning") : ok("reaches")}  ${label}`);
      console.log(`    moves: ${moved.join(", ")}`);
      if (probe.blocks) console.log(`    ${bad(probe.blocks)}`);
      if (planningOnly && !probe.blocks) {
        console.log("    this is the critic and telemetry, NOT a picture: the sovereign");
        console.log("    keyframe lanes bind the artist's accepted instruction verbatim.");
      }
      const inert = names.filter((n) => !moved.includes(n));
      if (inert.length > 0) console.log(`    ${warn("does NOT move")}: ${inert.join(", ")}`);
      /*
       * WHICH VALUES ARE INDISTINGUISHABLE, which is a different question from
       * whether the control reaches a render and is the one a LABEL can lie
       * about. Found 2026-09-21 while auditing the producer controls: the
       * "Boundary before this shot" select offers "Match cut, carry
       * motif/framing rhythm" beside "Hard cut, new opening frame", and nothing
       * downstream tells them apart — the only consumer is
       * `shouldUseJourneyHandoff`, which asks `=== "continue-from-last-frame"`.
       *
       * A control can reach a render and still have two options that mean the
       * same thing. Reported rather than refused: two values landing together
       * can be deliberate (a planning distinction the producer wants recorded),
       * and this file's job is to make the reader decide rather than to guess.
       */
      const byOutput = new Map();
      for (const run of runs) {
        const key = names.map((n) => run.out[n]).join("\u0000");
        byOutput.set(key, [...(byOutput.get(key) ?? []), run.value]);
      }
      const twins = [...byOutput.values()].filter((group) => group.length > 1);
      /*
       * NAMED WITH ITS SURFACE, because a narrow surface groups values that
       * differ elsewhere and an alarm that cries wolf is one a reader learns to
       * skip -- the same failure this session fixed in the prompt advisories an
       * hour earlier. `subjectPosture` picking the same CHARACTER VIEW for five
       * postures is not a defect; they differ in the composed prose. The group
       * that matters is one where the surface IS the whole decision, as with
       * the boundary: hard-cut and match-cut choose the same opening frame and
       * nothing downstream tells them apart.
       */
      const sameLabel = warn("same on " + moved.join(" + "));
      for (const group of twins) {
        console.log(`    ${sameLabel}: ${group.join(", ")}`);
      }
    }
  }
  return dead;
}

function probeOrigins() {
  console.log("\nSTILL-DIRECTION INPUTS — which resources can be a reference at all?\n");
  const accepted = new Map();
  for (const { kind, origin } of ORIGIN_PROBES) {
    accepted.set(
      kind,
      ["identity", "composition"].some((role) => parseStillDirection(directionWith(origin, role)) !== null),
    );
  }

  // VALIDATE THE PROBE BEFORE READING IT. A fixture malformed in some way that
  // has nothing to do with the origin rejects every kind and would report the
  // whole library as dead — which is exactly what the first version of this did,
  // because it omitted `acceptedAt` and used a revision that is not a SHA.
  const controlFailed = ORIGIN_CONTROL_GROUP.filter((kind) => !accepted.get(kind));
  if (controlFailed.length > 0) {
    console.log(
      `${bad("PROBE INVALID")} — ${controlFailed.join(", ")} should be accepted and were not.`,
    );
    console.log("    The fixture is malformed, not the library. No verdict is reported.");
    return -1;
  }

  let gaps = 0;
  for (const { kind, expect } of ORIGIN_PROBES) {
    const isAccepted = accepted.get(kind);
    if (isAccepted) {
      const note = ORIGIN_CONTROL_GROUP.includes(kind) ? "  (control group)" : "";
      console.log(`${ok("accepted")}  ${kind}${note}`);
    } else if (expect === "not-an-image-reference") {
      console.log(`${ok("expected")}  ${kind} — not an image reference; it reaches a render as TEXT`);
    } else if (expect === "reference-shelf") {
      console.log(`${ok("expected")}  ${kind} — a reference shelf by design (#57); the producer types the words`);
    } else {
      gaps += 1;
      console.log(`${bad("GAP")}  ${kind} — renders a reference image, and no still direction can carry it`);
    }
  }
  return gaps;
}

const deadControls = probeControls();
const originGaps = probeOrigins();

console.log("");
console.log(
  `${PROBES.length} controls probed · ${deadControls} change nothing · `
  + `${ORIGIN_PROBES.length} resource kinds probed · ${originGaps} gaps`,
);
console.log(
  "\n'same on <surface>' means those values are indistinguishable ON THAT SURFACE.\n"
  + "Where the surface is the whole decision it is a real finding: the boundary's\n"
  + "hard-cut and match-cut choose the same opening frame and nothing downstream\n"
  + "separates them. Where the surface is one narrow choice it is expected: five\n"
  + "subject postures pick the same character view and still differ in the prose.\n"
  + "\nThis is a diagnostic, not a gate: a control that changes nothing may be\n"
  + "deliberate, and a resource the parser rejects may be offered for a lane that\n"
  + "is not the still direction. Read the list and decide \u2014 but decide, rather\n"
  + "than find out months later from a producer hitting a wall.",
);
