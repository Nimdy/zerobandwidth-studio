/**
 * THE MEASUREMENT MUST BE ABLE TO REACH THE CUT (2026-09-23).
 *
 * `beat-cut-server.ts` was corrected on 2026-09-22 to admit EITHER source of
 * beats -- its own comment says "the question is the one the planner actually
 * asks: are there beats?" -- because gating on the typed grid made the measured
 * lane dead on arrival.
 *
 * The PANEL kept the older question. `components/timeline-beat-cut.tsx` returned
 * a single grey sentence ("Save a beat grid above to snap the cut to it.") and
 * no controls at all unless `song.beatGrid` existed. So a project whose beats
 * were MEASURED -- the accurate source, produced by the measure panel directly
 * above it, and the one this repo proved a typed BPM cannot match on 11 of 24
 * radio tracks (§8bt) -- could not reach the stage from the cockpit. No Preview,
 * no Snap, no divisor.
 *
 * Both guards were individually correct and asked different questions. That is
 * the same shape that let the still picker promise klein while z-image drew
 * (§8bv): two sides of one decision, each true in its own terms, never compared.
 *
 * This asserts the BEHAVIOUR -- that the controls exist for a measured-only
 * song -- rather than the sentence, because a test that asserts copy locks in
 * whichever answer was true the day it was typed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const SONG = {
  ref: ref("song.wav"),
  name: "Reality Bends",
  source: "radio",
  attachedAt: "2026-09-23T02:00:00.000Z",
  durationSeconds: 283.17,
};

/** Real numbers from the measured track, so the fixture cannot drift into fantasy. */
const MEASURED = {
  version: 1,
  times: [0.077, 0.5646, 1.0522, 1.5283, 2.0159, 2.5035, 2.9911, 3.4787],
  bpm: 126.05,
  steady: false,
  constantGridWorstErrorSeconds: 1.0665,
  confidence: 4.229,
  trackedFrom: "full mix",
  measuredAt: "2026-09-23T16:36:00.000Z",
};

async function panel(t, song) {
  const project = mkProject(
    [{ ...mkShot(), id: "shot-a", label: "one", durationSeconds: 6 }],
    { song },
  );
  t.mock.method(globalThis, "fetch", async () => Response.json({ project }));
  const runtime = await componentRuntime({ clientModules: ["@/components/timeline-beat-cut"] });
  t.after(() => runtime.dispose());
  const { TimelineBeatCut } = await runtime.load("@/components/timeline-beat-cut");
  return runtime.render(TimelineBeatCut, { project, onProjectUpdated: () => {} });
}

test("a measured-only song reaches the snap controls", async (t) => {
  const tree = await panel(t, { ...SONG, measuredBeats: MEASURED });
  const section = renderedNodes(tree, (node) => node.props?.["aria-label"] === "Snap the cut to the beat");
  assert.equal(section.length, 1, "the measured lane must render the panel, not a grey sentence");
  const buttons = renderedNodes(tree, (node) => node.type === "button");
  assert.ok(buttons.length > 0, "a measured-only song must be given something to press");
});

test("a typed grid still reaches them, unchanged", async (t) => {
  const tree = await panel(t, { ...SONG, beatGrid: { version: 1, bpm: 120, offsetSeconds: 0 } });
  const section = renderedNodes(tree, (node) => node.props?.["aria-label"] === "Snap the cut to the beat");
  assert.equal(section.length, 1, "the typed lane must be untouched by the fix");
});

test("a song with NEITHER source is refused, and the refusal names both ways out", async (t) => {
  const tree = await panel(t, SONG);
  const section = renderedNodes(tree, (node) => node.props?.["aria-label"] === "Snap the cut to the beat");
  assert.equal(section.length, 0, "with no beats at all there is nothing to snap to");
  /* A blocker a producer cannot act on is worse than none: name BOTH sources,
   * because the older sentence named only the one that is now the worse choice. */
  const text = renderedText(tree) ?? "";
  assert.match(text, /measure the beats/i);
  assert.match(text, /beat grid/i);
});

/*
 * AND AGAIN WITH THE THIRD SOURCE (2026-09-24). The Song Reader added
 * `beatSource: "reading"`; `projectBeatTimes` cut on the reading's beats while
 * this panel still asked "a typed grid or measured beats?" and showed nothing.
 * The panel now asks `projectSongBeatSource`, the function the server's cut
 * uses, so these two cases hold the pair together.
 */
const { buildSongReading } = await import("../lib/projects/song-reading.ts");
const { IDENTITY, readerOutput } = await import("./song-reading-fixture.mjs");
const READING = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z").reading;

test("a song whose READING is the chosen beat source reaches the snap controls", async (t) => {
  const tree = await panel(t, { ...SONG, reading: READING, beatSource: "reading" });
  const section = renderedNodes(tree, (node) => node.props?.["aria-label"] === "Snap the cut to the beat");
  assert.equal(section.length, 1, "the server cuts on the reading's beats, so the panel must offer the cut");
});

test("a reading nobody chose is not a beat source, here or in the cut", async (t) => {
  const tree = await panel(t, { ...SONG, reading: READING });
  const section = renderedNodes(tree, (node) => node.props?.["aria-label"] === "Snap the cut to the beat");
  assert.equal(section.length, 0, "with beatSource absent a reading alone has no beats to snap to");
});
