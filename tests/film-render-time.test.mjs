/**
 * HOW LONG A CLIP TAKES, SAID BEFORE IT IS PRESSED (owner, 2026-12-06: "we also should have UI UX that says yeah shots that
 * are 5.6 seconds take x time shot 8 10 16 20 seconds take this time... this is to be expected"). The times are the DGX
 * Spark's measured takes (MEASURED_REFERENCE §8dw, §8dx), said as that machine's; a shot's clip is what its render asks
 * for (the 0.6 s still start, its hold and the overlap) on the graph's frame grid, so the estimate reads that length.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { filmNextStep } from "@/lib/director/film-next-step";

const { FILM_CLIP_RENDER_MEASURED, filmClipRenderSeconds, filmShotClipSeconds, filmRenderTimeWords, filmClipRenderLine, filmClipsRenderLine, filmRenderTimeScale } =
  await import("@/lib/projects/film-render-time");

test("the measured takes read back exactly, and a length between two reads on the line between them", () => {
  for (const point of FILM_CLIP_RENDER_MEASURED) assert.equal(filmClipRenderSeconds(point.clipSeconds), point.wallSeconds);
  assert.ok(Math.abs(filmClipRenderSeconds(153 / 24) - (300 + 98 / 3)) < 1e-9, "a third of the way from 129 to 201 frames");
  assert.ok(filmClipRenderSeconds(25) > 1378, "past the 20 s take, it keeps growing on the last line");
  assert.equal(filmClipRenderSeconds(0), 0);
  assert.deepEqual([filmRenderTimeWords(20), filmRenderTimeWords(332), filmRenderTimeWords(3600), filmRenderTimeWords(11_400)], ["about 1 min", "about 6 min", "about 1 h", "about 3 h 10 min"]);
});

test("a Film shot's clip is its still start, its hold and the overlap on the frame grid; a shot outside a Film is its own length", () => {
  assert.equal(filmShotClipSeconds({ durationSeconds: 5, fps: 24, film: true }), 153 / 24);
  assert.equal(filmShotClipSeconds({ durationSeconds: 19, fps: 24, film: true }), 481 / 24, "a 19 s shot is the model's longest take");
  assert.equal(filmShotClipSeconds({ durationSeconds: 6, fps: 24 }), 145 / 24);
  assert.equal(filmRenderTimeScale(), "a 5 s shot about 6 min, 8 s about 8 min, 10 s about 10 min, 16 s about 17 min, 19 s about 23 min");
  assert.equal(filmClipRenderLine({ durationSeconds: 8, fps: 24, film: true }),
    "An 8 s shot renders a 9.4 s clip (the still start and the overlap the cut skips) and takes about 8 min on the DGX Spark. Longer shots take longer: a 5 s shot about 6 min, 8 s about 8 min, 10 s about 10 min, 16 s about 17 min, 19 s about 23 min. That is expected.");
  assert.match(filmClipRenderLine({ durationSeconds: 6, fps: 24 }), /^A 6 s shot takes about 5 min on the DGX Spark\./);
  assert.equal(filmClipsRenderLine([]), null);
  assert.match(filmClipsRenderLine([{ durationSeconds: 5, fps: 24, film: true }]), /^This clip renders in about 6 min on the DGX Spark: /);
});

test("the scene timing card says what rendering its clips will take", () => {
  const slots = [120, 192, 240].map((durationFrames, slot, all) => ({ slot, startFrame: all.slice(0, slot).reduce((a, b) => a + b, 0), durationFrames, placeId: "hall", intention: "She waits." }));
  const content = { version: 1, sourceSha256: "s", clockSha256: "c", castPolicySha256: "p", clock: { version: 1, fps: 24, targetDurationSeconds: 23 }, castPolicy: { version: 1, policy: "ensemble" },
    target: { decimalSeconds: "23", durationFrames: 552, fps: 24 }, totalFrames: 552, status: "ready", conflicts: [],
    scenes: [{ sourceSha256: "s", clockSha256: "c", castPolicySha256: "p", sceneId: "scene-1", sceneNumber: 1, startFrame: 0, durationFrames: 552,
      timing: { origin: "declared", conversion: { decimalSeconds: "23", durationFrames: 552, fps: 24 } }, intention: "She waits.", slots,
      sequences: [{ title: "The wait", intention: "She waits.", firstSlot: 0, slotCount: 3 }] }] };
  const key = (fields) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [], staleSummary: [],
    findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
  const row = (stage, keys) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: false, keysError: null, keys });
  const accepted = (id) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1 });
  const stages = [row("film-notes", [accepted("n")]), row("film-look", [accepted("l")]), row("film-design-style", [accepted("s")]), row("film-design-presence", [accepted("c")]),
    row("film-design-place", [accepted("p")]), row("film-design-props", [accepted("props")]), row("film-scenes", [key({ status: "draft", draftIds: ["scenes-1"] })]), row("film-shots", [])];
  const question = { binding: { messageId: "q", projectId: "film-p", stage: "film-scenes", key: "", artifactId: "scenes-1", artifactVersion: 1, contentSha: "c", inputsSha: "i" },
    options: [{ value: "accept", label: "Accept", detail: "", blockers: [] }], blocked: false, status: "draft", allowedCommands: ["accept-planning", "request-correction"], title: "Scene timing" };
  const view = filmNextStep({ stages, question, questionContent: content, tab: "board", placeNames: { hall: "Hall" } });
  assert.equal(view.phase, "review");
  /* 5, 8 and 10 s shots: about 5.5 + 7.7 + 9.7 minutes, one after another. */
  assert.match(view.body, / These 3 clips render one at a time, in about 23 min on the DGX Spark: a 5 s shot about 6 min, .* That is expected\.$/);
});
