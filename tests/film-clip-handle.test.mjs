import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FILM_CLIP_HANDLE_SECONDS, FILM_CLIP_LEAD_SECONDS, FILM_SCENE_DISSOLVE_FRAMES,
  filmClipLeadSeconds, filmCutPlacement, shotClipInSeconds, shotClipLeadSeconds, shotClipRequestSeconds,
} from "@/lib/projects/film-clip-handle";
import { LTX25_MAX_SECONDS, ltx25Frames } from "@/lib/comfy/ltx-timing";

/*
 * Owner, 2026-11-20: "most videos need .5 seconds added for continuous looking motions... and not stop to movement", and
 * shots that overlap in the editor. Take 3's 5.5 s slots rendered 129 frames (5.375 s): the graph rounds DOWN to 8n+1,
 * and the cut froze each clip's last frame for the 3 frames it lacked.
 *
 * Owner, 2026-12-06: "there is always about .6 seconds before motion of a char... or anything in all the shots... this
 * is why we add .6 seconds to any shot". Whole seconds on screen: the clip is rendered 0.6 s longer at its START and the
 * cut starts it 0.6 s in.
 */
const film = { kind: "film" };
const maxFrames = (fps) => ltx25Frames(LTX25_MAX_SECONDS, fps);

test("a Film shot's clip is asked for its lead, its slot and at least half a second more, exactly on the graph's frame grid", () => {
  for (const fps of [24, 25]) for (let slot = 3; slot <= 8.01; slot += 0.125) {
    const seconds = shotClipRequestSeconds({ durationSeconds: slot, fps, film });
    const frames = ltx25Frames(seconds, fps), wanted = fps * (FILM_CLIP_LEAD_SECONDS + slot + FILM_CLIP_HANDLE_SECONDS);
    assert.equal((frames - 1) % 8, 0, `${slot}s at ${fps}: an 8n+1 take`);
    assert.ok(frames >= wanted, `${slot}s at ${fps}: ${frames} frames cover the lead, the slot and the handle`);
    assert.ok(frames - wanted < 9, `${slot}s at ${fps}: no more than one 8-frame step past it`);
  }
  assert.equal(ltx25Frames(shotClipRequestSeconds({ durationSeconds: 5.5, fps: 24, film }), 24), 161, "5.5 s: 0.6 s lead + slot + handle = 161 frames");
  assert.equal(ltx25Frames(shotClipRequestSeconds({ durationSeconds: 5, fps: 24, film }), 24), 153, "the shortest 5 s hold: 153 frames");
  assert.equal(filmClipLeadSeconds({ durationSeconds: 5, fps: 24, film }), FILM_CLIP_LEAD_SECONDS);
  assert.equal(shotClipRequestSeconds({ durationSeconds: 5.04, fps: 24 }), 5.04, "a shot that is not a Film's is asked for its own duration");
  assert.equal(filmClipLeadSeconds({ durationSeconds: 5.04, fps: 24 }), 0, "and has no lead");
});

test("every whole-second hold up to 19 s fits under the model's longest take with its lead and slot whole: the tail gives way first", () => {
  for (const fps of [24, 25]) for (let hold = 5; hold <= 19; hold += 1) {
    const shot = { durationSeconds: hold, fps, film };
    const seconds = shotClipRequestSeconds(shot), frames = ltx25Frames(seconds, fps);
    assert.equal(filmClipLeadSeconds(shot), FILM_CLIP_LEAD_SECONDS, `${hold}s at ${fps}: rendered with its lead`);
    assert.ok(seconds <= LTX25_MAX_SECONDS && frames <= maxFrames(fps), `${hold}s at ${fps}: ${frames} frames, within the model's longest take`);
    assert.ok(frames >= Math.ceil(fps * (FILM_CLIP_LEAD_SECONDS + hold)), `${hold}s at ${fps}: the lead and the whole hold are rendered`);
    /* No stretch (§8bu): starting past the lead leaves at least the slot, so the cut holds no frame and slows nothing. */
    const placed = filmCutPlacement({ source: { frameCount: frames, fpsNumerator: fps, fpsDenominator: 1 }, fps, slotSeconds: hold,
      startSeconds: FILM_CLIP_LEAD_SECONDS, sceneChange: false });
    assert.equal(placed.holdFrames, 0, `${hold}s at ${fps}: nothing held`);
    assert.equal(placed.outFrame - placed.inFrame, Math.round(hold * fps), `${hold}s at ${fps}: exactly the hold plays`);
  }
  const nineteen = shotClipRequestSeconds({ durationSeconds: 19, fps: 24, film });
  assert.equal(ltx25Frames(nineteen, 24), 481, "19 s at 24 fps: the 481-frame cap");
  assert.ok(481 - 24 * (FILM_CLIP_LEAD_SECONDS + 19) < 24 * FILM_CLIP_HANDLE_SECONDS, "its tail shrank to fit");
  /* A hold the lead cannot fit beside keeps the request it had before the lead. */
  assert.equal(filmClipLeadSeconds({ durationSeconds: 20, fps: 24, film }), 0);
  assert.equal(ltx25Frames(shotClipRequestSeconds({ durationSeconds: 20, fps: 24, film }), 24), 497, "20 s: its handle request, unchanged");
});

test("the cut skips a lead only on the take that was rendered with it", () => {
  const leads = { "run-new": FILM_CLIP_LEAD_SECONDS };
  assert.equal(shotClipLeadSeconds({ clipRunId: "run-new", clipLeads: leads }), FILM_CLIP_LEAD_SECONDS);
  assert.equal(shotClipInSeconds({ clipRunId: "run-new", clipLeads: leads }), FILM_CLIP_LEAD_SECONDS, "a new clip starts 0.6 s in");
  assert.equal(shotClipInSeconds({ clipRunId: "run-old", clipLeads: leads }), 0, "an older take put back plays from its first frame");
  assert.equal(shotClipInSeconds({ clipRunId: "run-old" }), 0, "a clip rendered before the lead plays from its first frame");
  assert.equal(shotClipInSeconds({ clipRunId: null, clipLeads: leads }), 0);
  assert.equal(shotClipInSeconds({ clipRunId: "run-old", clipStartSeconds: 1.5 }), 1.5, "an artist's slip is unchanged");
  assert.equal(shotClipInSeconds({ clipRunId: "run-new", clipLeads: leads, clipStartSeconds: 1.5 }), 2.1, "a slip counts from past the lead");
});

test("the cut plays a handle clip for its slot and leaves the rest under the next shot; at a scene change it dissolves in from its own opening", () => {
  const source = (frameCount) => ({ frameCount, fpsNumerator: 24, fpsDenominator: 1 });
  assert.deepEqual(filmCutPlacement({ source: source(145), fps: 24, slotSeconds: 5.5, sceneChange: false }),
    { inFrame: 0, outFrame: 132, holdFrames: 0, overlapFrames: 0 }, "trimmed to its slot: nothing held, 13 frames covered");
  assert.deepEqual(filmCutPlacement({ source: source(145), fps: 24, slotSeconds: 5.5, sceneChange: true }),
    { inFrame: FILM_SCENE_DISSOLVE_FRAMES, outFrame: 132 + FILM_SCENE_DISSOLVE_FRAMES, holdFrames: 0, overlapFrames: FILM_SCENE_DISSOLVE_FRAMES }, "its first frames dissolve over the scene before");
  assert.deepEqual(filmCutPlacement({ source: source(129), fps: 24, slotSeconds: 5.5, sceneChange: false }),
    { inFrame: 0, outFrame: 129, holdFrames: 3, overlapFrames: 0 }, "a clip rendered before the handle holds as it did");
  assert.deepEqual(filmCutPlacement({ source: source(129), fps: 24, slotSeconds: 5.5, sceneChange: true }),
    { inFrame: 0, outFrame: 129, holdFrames: 3, overlapFrames: 0 }, "too short to give the dissolve its frames: a hard cut");
  assert.deepEqual(filmCutPlacement({ source: source(240), fps: 24, slotSeconds: null, startSeconds: 0.5, sceneChange: false }),
    { inFrame: 12, outFrame: 240, holdFrames: 0, overlapFrames: 0 }, "a non-Film cut keeps its slip and its whole take");
  const at25 = filmCutPlacement({ source: { frameCount: 161, fpsNumerator: 25, fpsDenominator: 1 }, fps: 24, slotSeconds: 6, sceneChange: true });
  assert.equal(at25.overlapFrames, FILM_SCENE_DISSOLVE_FRAMES); assert.equal(at25.holdFrames, 0);
  assert.equal(at25.inFrame, Math.ceil(FILM_SCENE_DISSOLVE_FRAMES * 25 / 24), "pre-roll counted in the take's own frames");
});

test("a clip with its lead starts 0.6 s in, and a scene-change dissolve takes its pre-roll from inside the lead", () => {
  const source = { frameCount: 161, fpsNumerator: 24, fpsDenominator: 1 }, lead = Math.round(FILM_CLIP_LEAD_SECONDS * 24);
  assert.deepEqual(filmCutPlacement({ source, fps: 24, slotSeconds: 5.5, startSeconds: FILM_CLIP_LEAD_SECONDS, sceneChange: false }),
    { inFrame: lead, outFrame: lead + 132, holdFrames: 0, overlapFrames: 0 }, "the lead is cut away, the slot plays whole");
  assert.deepEqual(filmCutPlacement({ source, fps: 24, slotSeconds: 5.5, startSeconds: FILM_CLIP_LEAD_SECONDS, sceneChange: true }),
    { inFrame: lead, outFrame: lead + 132, holdFrames: 0, overlapFrames: FILM_SCENE_DISSOLVE_FRAMES },
    "the dissolve's frames are the lead's last ones: the shot's first motion is still where the hold begins");
  assert.ok(lead >= FILM_SCENE_DISSOLVE_FRAMES, "the lead is long enough to carry the whole dissolve");
});
