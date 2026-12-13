/**
 * THE AI OPERATIONS IN THE CUT, READ BEFORE ANY PRESS (spec §4.4, P7). Pure readings over a cut of four shots:
 *
 *   - the bridge is offered as CONTINUOUS only where the landing's still is an edit of the opening's (the Event Edit
 *     record `Shot.keyframeOpening`, live and unchanged) or the plan's same view reframed; between separately drawn
 *     pictures it says it will cut or dissolve and carries no bridge request; across a scene boundary it is refused;
 *   - a bridge lands on the plan's next shot of its scene, so a cut that plays another shot after it is refused;
 *   - the lane is offered only where this machine runs it (never substituted) and the Director's plan does not own it;
 *   - every press's exact requests: the shot's settings PATCH first when its lane or size must change, then ONE
 *     admission (`shots/render-all`), and nothing else;
 *   - Render at quality takes each pick once, below master size only, and says a lane change per shot;
 *   - Range Retake is listed as not in the product (Extend is built: "Make this shot longer"); a longer take goes to 20 s;
 *     holding the last frame ripples what follows.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { planEditSequence, applyEditSequenceCommand } from "@/lib/projects/edit-sequence";
import { renderPressCost } from "@/lib/projects/render-cost";
import { motionSeedOf, withPinnedMotionSeed } from "@/lib/projects/shot-seeds";
import {
  EDIT_AI_UNAVAILABLE, EDIT_UPSCALE_LIMIT, editAiTakeKind, editBridgeReading, editEffectsReading, editHoldCommands, editLandingDraft, editLandingFormNote,
  editNewTakeReading, editNewTakeRequests, editQualityPlan, editQualityRequests, editSlowMotionReading,
} from "@/lib/projects/edit-ai-operations";

const HASH = "a".repeat(64);
const source = (id, shotId, file, run) => ({ id, label: `${shotId} take`, kind: "video", shotId, hasAudio: true, ref: ref(file, "video"), clipRunId: run, sha256: HASH, byteLength: 100, frameCount: 96, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order) => ({ id, kind, label: id, order, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame: 96, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });

/** Four shots: 02 is an edit of 01's still (its Event Edit record), 03 drawn separately, 04 in the next scene. */
function shots(patch = {}) {
  const shot = (n, fields = {}) => ({ ...mkShot({ id: `s${n}`, index: n, label: ["Opening", "Landing", "Elsewhere", "Next scene"][n - 1], sceneNumber: n === 4 ? 2 : 1,
    keyframe: ref(`k${n}.png`, "kf"), clip: ref(`c${n}.mp4`, "video"), clipRunId: `run-${n}`, status: "completed", stage: "done", castMemberIds: ["bw"], durationSeconds: 4,
    prompt: `Shot ${n} words.` }), keyframeRunId: `kr${n}`, ...fields, ...(patch[`s${n}`] ?? {}) });
  return [shot(1, { prompt: "She lifts the lamp from the console." }), shot(2, { keyframeOpening: { keyframeRunId: "kr2", shotId: "s1", runId: "kr1", keyframe: ref("k1.png", "kf") } }), shot(3), shot(4)];
}
function context(options = {}) {
  const { patch, edited = [], project: extra = {}, instances } = options;
  /* Undefined is a state of its own (the machine not read yet), so it is never defaulted away. */
  const host = Object.hasOwn(options, "host") ? options.host : "dgx-spark";
  const project = { ...mkProject(shots(patch), { id: "p7" }), ...extra };
  const sources = [1, 2, 3, 4].map((n) => source(`src${n}`, `s${n}`, `c${n}.mp4`, `run-${n}`));
  const sequence = { version: 1, id: "cut", name: "Cut", fps: 24, width: 1920, height: 1080, sources, tracks: [track("v1", "video", 0), track("a1", "audio", 0)],
    instances: instances ?? [1, 2, 3, 4].flatMap((n) => [clip(`i${n}`, `src${n}`, "v1", (n - 1) * 96, { linkedId: `g${n}` }), clip(`i${n}-snd`, `src${n}`, "a1", (n - 1) * 96, { linkedId: `g${n}` })]) };
  return { project, sequence, plan: planEditSequence(sequence), hostProfileId: host, handEditedPanelIds: edited };
}

test("a bridge across a scene boundary is refused, with the reason and no request", () => {
  const reading = editBridgeReading(context(), "i3", "bridge");
  assert.match(reading.refusal, /A bridge works within one scene\. 03 is in Scene 1 and 04 in Scene 2: a scene boundary is a hard cut and is never bridged/);
  assert.deepEqual(reading.requests, []);
  assert.equal(reading.continuity, null);
});

test("between separately drawn pictures the bridge says it will cut or dissolve, sends nothing, and offers the landing-still path", () => {
  const reading = editBridgeReading(context(), "i2", "bridge");
  assert.equal(reading.refusal, null, "the lane runs here; only continuity stops the press");
  assert.equal(reading.continuity.kind, "cut-or-dissolve");
  assert.match(reading.continuity.words, /03's still was drawn separately from 02's\. .*hard cut or a dissolve\./);
  assert.deepEqual(reading.requests, [], "no bridge request where it would cut or dissolve");
  assert.deepEqual(reading.landingEdit, { offered: true, refusal: null });
});

test("a landing whose still is an edit of the opening is continuous: one lane PATCH, then the shot's own admission", () => {
  const reading = editBridgeReading(context(), "i1", "bridge");
  assert.equal(reading.continuity.kind, "landing-edit");
  assert.equal(reading.to.id, "s2");
  assert.equal(reading.words, "She lifts the lamp from the console.", "the shot's own words, verbatim");
  assert.deepEqual(reading.requests, [
    { kind: "patch-shot", shotId: "s1", body: { ltxPackageId: "ltx25-i2v-bridge" } },
    { kind: "render", phase: "clips", shotIds: ["s1"] },
  ]);
  /* Already on the bridge lane: no PATCH, the admission alone. */
  const pinned = editBridgeReading(context({ patch: { s1: { ltxPackageId: "ltx25-i2v-bridge" } } }), "i1", "bridge");
  assert.deepEqual(pinned.requests, [{ kind: "render", phase: "clips", shotIds: ["s1"] }]);
});

test("an Event Edit record of an opening redrawn since is not continuous, and says why", () => {
  const reading = editBridgeReading(context({ patch: { s1: { keyframe: ref("k1-redrawn.png", "kf"), keyframeRunId: "kr1b" } } }), "i1", "bridge");
  assert.equal(reading.continuity.kind, "cut-or-dissolve");
  assert.match(reading.continuity.words, /edited from an earlier still of “Opening”/);
  assert.deepEqual(reading.requests, []);
});

test("a bridge lands on the plan's next shot of its scene: a cut that plays another shot after it is refused", () => {
  const order = ["i1", "i3", "i2", "i4"];
  const instances = order.map((id, at) => clip(id, `src${id.slice(1)}`, "v1", at * 96));
  const reading = editBridgeReading(context({ instances }), "i1", "bridge");
  assert.match(reading.refusal, /lands on the next shot of its scene in the plan, 02 · Landing\. This cut plays 03 · Elsewhere after it/);
  assert.deepEqual(reading.requests, []);
});

test("the bridge is offered only where this machine runs it, and never where the Director's plan owns the lane", () => {
  const off = editBridgeReading(context({ host: "rtx5090" }), "i1", "bridge");
  assert.match(off.refusal, /"A bridge" runs only on the DGX Spark.*Nothing else is offered in its place/);
  assert.deepEqual(off.requests, []);
  assert.equal(editBridgeReading(context({ host: undefined }), "i1", "bridge").refusal, "Reading which machine this is…");
  const panel = { id: "panel-1", order: 0, sceneNumber: 1, sketchPrompt: "words", plan: { lane: "i2v", composedSha256: "x" } };
  const owned = editBridgeReading(context({ patch: { s1: { storyboardPanelId: "panel-1" } }, project: { storyboardBoard: { panels: [panel] } } }), "i1", "bridge");
  assert.match(owned.refusal, /renders on the lane the Director planned for it from its board panel/);
  assert.deepEqual(owned.requests, []);
  /* A panel whose words a person edited is the artist's again: the lane may be pinned. */
  const edited = editBridgeReading(context({ patch: { s1: { storyboardPanelId: "panel-1" } }, project: { storyboardBoard: { panels: [panel] } }, edited: ["panel-1"] }), "i1", "bridge");
  assert.equal(edited.refusal, null);
});

test("Land on… reads the same lane from a clip: the picture is the amount, and the last shot of a scene has nothing to land on", () => {
  const land = editBridgeReading(context(), "i1", "land");
  assert.equal(land.mode, "land");
  assert.equal(land.continuity.kind, "landing-edit");
  assert.deepEqual(land.requests.at(-1), { kind: "render", phase: "clips", shotIds: ["s1"] });
  assert.match(editBridgeReading(context(), "i4", "land").refusal, /is the last shot of Scene 2, so there is nothing to land on/);
});

test("slow motion: one lane PATCH and the shot's admission on the Spark, refused elsewhere, with the speed said", () => {
  const reading = editSlowMotionReading(context(), "i1");
  assert.deepEqual(reading.requests, [
    { kind: "patch-shot", shotId: "s1", body: { ltxPackageId: "ltx25-i2v-speed" } },
    { kind: "render", phase: "clips", shotIds: ["s1"] },
  ]);
  assert.match(reading.speedWords, /speed 0\.2 \(the lane's own value\) · measured: 0\.2 renders roughly half speed, not a fifth/);
  assert.match(editSlowMotionReading(context({ host: "rtx5090" }), "i1").refusal, /"Slow motion" runs only on the DGX Spark/);
  const empty = editSlowMotionReading(context({ patch: { s1: { castMemberIds: [] } } }), "i1");
  assert.match(empty.warnings.join(" "), /Nobody is cast in this shot/);
  const words = editSlowMotionReading(context({ patch: { s1: { prompt: "She walks in slow motion." } } }), "i1");
  assert.match(words.warnings.join(" "), /The words talk about speed/);
});

test("clip effects: offered where the machine runs them, on the shot's own take, and Upscale ×2 states its ceiling", () => {
  const here = editEffectsReading(context(), "i1", ["deblur", "pixel-upscaler-x2"]);
  assert.equal(here.refusal, null);
  assert.deepEqual(here.offered.map((effect) => effect.id), ["deblur", "pixel-upscaler-x2"]);
  assert.match(editEffectsReading(context(), "i1", []).refusal, /run on the DGX Spark only/);
  assert.match(EDIT_UPSCALE_LIMIT, /tops out at a 1088 short side/);
  const earlier = context();
  const sequence = { ...earlier.sequence, sources: earlier.sequence.sources.map((row) => row.id === "src1" ? { ...row, clipRunId: "run-old", ref: ref("old.mp4", "video") } : row) };
  assert.match(editEffectsReading({ ...earlier, sequence, plan: planEditSequence(sequence) }, "i1", ["deblur"]).notes.join(" "), /works on 01's own take \(Run run-1\), not the earlier take the cut plays/);
});

test("render at quality: each pick once, below master size only, its size (and a lane change) said per shot, one admission", () => {
  const base = context({ patch: { s2: { ltxRenderBudgetId: "native" }, s3: { ltxPackageId: "ltx25-i2v", ltxRenderBudgetId: "native" } } });
  const plan = editQualityPlan(base);
  assert.deepEqual(plan.rows.map((row) => [row.shot.id, row.atMaster]), [["s1", true], ["s2", false], ["s3", false], ["s4", true]]);
  assert.deepEqual(plan.offered, ["s2", "s3"]);
  assert.deepEqual(plan.rows[1].patch, { ltxRenderBudgetId: "upscaled-2x" });
  assert.deepEqual(plan.rows[2].patch, { ltxRenderBudgetId: "upscaled-2x", ltxPackageId: "ltx25-i2v-two-stage" });
  assert.match(plan.rows[2].laneChange, /moves from ltx25-i2v to ltx25-i2v-two-stage/);
  assert.deepEqual(editQualityRequests(plan, ["s2", "s3"]), [
    { kind: "patch-shot", shotId: "s2", body: { ltxRenderBudgetId: "upscaled-2x" } },
    { kind: "patch-shot", shotId: "s3", body: { ltxRenderBudgetId: "upscaled-2x", ltxPackageId: "ltx25-i2v-two-stage" } },
    { kind: "render", phase: "clips", shotIds: ["s2", "s3"] },
  ]);
  assert.deepEqual(editQualityRequests(plan, ["s1"]), [], "a pick already at master size is never re-rendered");
  /* A shot that is rendering, or has no still, is listed with its reason and left out. */
  const busy = editQualityPlan(context({ patch: { s2: { ltxRenderBudgetId: "native", status: "rendering" } } }));
  assert.match(busy.rows[1].refusal, /is rendering now/);
  assert.deepEqual(busy.offered, []);
});

test("Range Retake is listed as not in the product, beside the working alternative, and a longer take goes to the model's 20 s", () => {
  /* Extend left the list on 2026-12-06: "Make this shot longer" (tests/shot-extend-take.test.mjs). */
  assert.deepEqual(EDIT_AI_UNAVAILABLE.map((row) => row.id), ["range-retake"]);
  assert.ok(EDIT_AI_UNAVAILABLE.every((row) => /Not in the product\./.test(row.why) && row.instead.length > 0));
  assert.deepEqual(editNewTakeRequests("s1", 77), [{ kind: "patch-shot", shotId: "s1", body: { motionSeed: 77 } }, { kind: "render", phase: "clips", shotIds: ["s1"] }]);
  assert.deepEqual(editNewTakeRequests("s1", 77, 8), [{ kind: "patch-shot", shotId: "s1", body: { motionSeed: 77, durationSeconds: 8 } }, { kind: "render", phase: "clips", shotIds: ["s1"] }]);
  const reading = editNewTakeReading(context(), "i1");
  /* The shot route's own bound (MAX_SHOT_SECONDS) and the model's (LTX25_MAX_SECONDS); the Spark rendered a 20 s take on the shot lane (§8dw). */
  assert.equal(reading.longest, 20);
  assert.equal(reading.longerRefusal, null);
  assert.equal(editNewTakeReading(context({ patch: { s1: { durationSeconds: 16.04 } } }), "i1").longerRefusal, null, "16.04 s, the 5090's longest measured take, is no longer the ceiling");
  assert.match(editNewTakeReading(context({ patch: { s1: { durationSeconds: 20 } } }), "i1").longerRefusal, /the longest take LTX 2\.5 makes/);
  assert.equal(editAiTakeKind("ltx25-extend"), "a longer take");
});

test("holding the last frame on the spine ripples what follows, with its linked sound, as one valid batch", () => {
  const { sequence } = context();
  const commands = editHoldCommands(sequence, "i2", 24);
  const after = commands.reduce(applyEditSequenceCommand, sequence);
  const plan = planEditSequence(after), v1 = plan.tracks.find((row) => row.track.id === "v1").entries;
  assert.deepEqual(v1.map((entry) => [entry.instance.id, entry.startFrame, entry.endFrame]), [["i1", 0, 96], ["i2", 96, 216], ["i3", 216, 312], ["i4", 312, 408]]);
  const a1 = plan.tracks.find((row) => row.track.id === "a1").entries;
  assert.deepEqual(a1.map((entry) => [entry.instance.id, entry.startFrame]), [["i1-snd", 0], ["i2-snd", 96], ["i3-snd", 216], ["i4-snd", 312]], "02's own sound stays; what follows moves with its picture");
  assert.deepEqual(editHoldCommands(sequence, "i2-snd", 24), [], "a hold is a picture's");
});

test("the landing still's draft is the artist's words verbatim, and the event's measured form is said when missing", () => {
  const words = "The lamp on the console is now lit. The console and the chair stay exactly as they are.";
  assert.deepEqual(editLandingDraft(words), { version: 1, composition: { source: "landing", text: words }, identities: [], subjectText: "", treatment: { mode: "custom", text: "" }, exactInstruction: words });
  assert.equal(editLandingFormNote(words), null);
  assert.match(editLandingFormNote("The lamp is lit."), /Say what the opening is NOW/);
});

test("a clip effect's cost never borrows a shot clip's measured time: it says the lane has none here", () => {
  const measured = { seconds: 240, count: 5 };
  assert.equal(renderPressCost({ medium: "clip", count: 1, lengthSeconds: 4, measured }).text, "GPU · 1 clip · 4.0 s · about 4 min");
  const effect = renderPressCost({ medium: "clip", count: 1, lengthSeconds: 4, measured, unmeasuredLane: "a clip effect" });
  assert.equal(effect.text, "GPU · 1 clip · 4.0 s · time not measured on this machine yet");
  assert.equal(effect.measured, false);
  assert.match(effect.basis, /No time is measured for a clip effect on this machine/);
});

test("a take's kind is read from its Run's package: a bridge, slow motion, or the effect's name", () => {
  assert.equal(editAiTakeKind("ltx25-i2v-bridge"), "a bridge");
  assert.equal(editAiTakeKind("ltx25-i2v-speed-crf12"), "slow motion");
  assert.equal(editAiTakeKind("ltx25-ic-lora-pixel-upscaler-x2"), "Upscale x2");
  assert.equal(editAiTakeKind("ltx25-i2v-two-stage"), null);
  assert.equal(editAiTakeKind(null), null);
});

test("a new take animates with the seed it names: its patch moves the clip's seed, never the still's", () => {
  /* A Shot from before the split (no motionSeed) and one after: the new take's patch, landed as the store lands it, must
     leave the clip on the drawn seed. Patching `seed` pinned the clip's seed at its old value, so the take re-rendered the
     one it replaced. */
  for (const shot of [{ seed: 5 }, { seed: 5, motionSeed: 9 }]) {
    const [patch] = editNewTakeRequests("s1", 77);
    const landed = { ...shot, ...withPinnedMotionSeed(shot, patch.body) };
    assert.equal(motionSeedOf(landed), 77);
    assert.equal(landed.seed, 5, "the still's seed is untouched");
  }
});
