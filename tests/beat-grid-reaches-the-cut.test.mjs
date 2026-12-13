import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * THE BEAT GRID, FOLLOWED FROM THE ARTIST'S TYPED TEMPO TO THE PLANNED CUT.
 *
 * Measured 2026-09-22 (MEASURED_REFERENCE 8br): given the song as a real
 * conditioning input the model delivers the audio exactly and ignores its
 * timing. So synchronisation cannot come from the model and has to come from
 * the EDIT — shot boundaries landing on beats.
 *
 * The machinery for that was already here and switched off.
 * `planSceneBuilderShotSlots` has always snapped a planned boundary onto the
 * nearest point of a candidate grid, within bounds that respect the take floor
 * and the package budget; `candidateGrid` returned `[]` from the day the first
 * song lane went. The four song-driven planners — beat-sync, shots-from-sections,
 * auto-storyboard and audio-remap — were deleted in `efeeade` (2026-08-18
 * 22:36); `5ef86bd` twenty-six minutes later removed the DATA they ate and left
 * this helper returning nothing. Read `5ef86bd` alone and the loss looks
 * two-line; it was four libraries, four routes and ~204 lines of store.
 *
 * What the surviving note missed is that the SECOND song lane brought a grid
 * back by another road: `Project.song.beatGrid` is a tempo and an offset the
 * artist TYPES, needing no analysis at all.
 *
 * So the risk here is not the arithmetic. It is the same risk as every other
 * lane in this repo: a value that is computed, validated and never supplied.
 * `candidateGrid` was reachable, correct and fed nothing for a month. This test
 * walks the chain:
 *
 *   1. the extracted arithmetic is EXACTLY what the panel did inline
 *   2. a grid MOVES the planned boundaries onto beats, at EVERY tempo
 *   3. no grid is byte-identical to the behaviour before any of this
 *   4. both callers really pass it — read from the server source, because a
 *      behavioural test cannot see WHICH argument a server passed
 *   5. AND THE BOARD THROWS MOST OF IT AWAY. Adoption keeps only each slot's
 *      SPAN, rounds it to a quarter second and re-accumulates from zero, so a
 *      beat survives to a producer only when the BPM divides 240. Measured, not
 *      asserted: 0 ms at 120, 333 ms at 90. The planner is not the last word on
 *      where a cut lands, and this file says so rather than implying otherwise.
 */

const REPO = process.cwd();
const source = (relative) => readFileSync(path.join(REPO, relative), "utf8");

const GRID = { bpm: 120, offsetSeconds: 0.25 };   // a beat every 0.5 s, from 0.25
const PERIOD = 60 / 120;

const onGrid = (t) => Math.abs((t - GRID.offsetSeconds) / PERIOD - Math.round((t - GRID.offsetSeconds) / PERIOD)) < 1e-9;

/* ------------------------------------------------- 1. the extracted rule -- */

test("snapToBeat is exactly the arithmetic the timeline panel had inline", async () => {
  const { snapToBeat, beatPeriodSeconds } = await import("@/lib/projects/project-song");

  /*
   * The panel grew both of these for its two buttons and was the only place
   * beats reached a decision. Reproduced here from the pre-extraction source so
   * the port is held to the original rather than to itself.
   */
  const panelNearest = (t) =>
    GRID.offsetSeconds + Math.max(0, Math.round((t - GRID.offsetSeconds) / PERIOD)) * PERIOD;
  const panelNext = (t) =>
    GRID.offsetSeconds + Math.max(0, Math.floor((t - GRID.offsetSeconds) / PERIOD + 1e-9) + 1) * PERIOD;

  for (let i = 0; i < 1000; i += 1) {
    const t = i * 0.017;
    assert.ok(Math.abs(snapToBeat(GRID, t, "nearest") - panelNearest(t)) < 1e-12, `nearest at ${t}`);
    assert.ok(Math.abs(snapToBeat(GRID, t, "next") - panelNext(t)) < 1e-12, `next at ${t}`);
  }

  /*
   * The `1e-9` in the forward case is load-bearing and easy to "tidy" away: a
   * time already sitting on a beat must advance to the NEXT one, or a hold
   * snapped to the beat it already ends on would not move.
   */
  assert.equal(snapToBeat({ bpm: 120, offsetSeconds: 0 }, 2.0, "next"), 2.5);

  /* An unusable grid returns null rather than 0, so no caller can read an
   * unset tempo as "every cut at the origin". */
  for (const bad of [null, undefined, { bpm: 0, offsetSeconds: 0 }, { bpm: -1, offsetSeconds: 0 }, { bpm: 120, offsetSeconds: NaN }]) {
    assert.equal(beatPeriodSeconds(bad), null, JSON.stringify(bad));
    assert.equal(snapToBeat(bad, 3), null, JSON.stringify(bad));
  }
});

test("beatTimes walks from the artist's offset, honours a divisor and is bounded", async () => {
  const { beatTimes, MAX_BEAT_GRID_POINTS, snapToBeat } = await import("@/lib/projects/project-song");
  const snapToBeatAt = (grid, t) => snapToBeat(grid, t, "nearest");

  assert.deepEqual(beatTimes(GRID, 3), [0.25, 0.75, 1.25, 1.75, 2.25, 2.75]);

  /*
   * THE TWO HELPERS MUST AGREE ABOUT WHERE BEAT n IS, at every tempo.
   *
   * They did not. `beatTimes` rounded each point to the millisecond and
   * `snapToBeat` did not, so at any tempo whose period is not a round number of
   * milliseconds they answered differently — 0.48 ms apart at 174 BPM. One
   * feeds the Scene Builder's planner and the other feeds the timeline panel's
   * buttons, so the two surfaces would have placed the same beat in two places.
   * Caught by the audit, not by the first version of this test, which pinned
   * 120 BPM — the one tempo where the error is exactly zero.
   */
  for (const bpm of [120, 128, 140, 174, 90, 77, 143]) {
    for (const offsetSeconds of [0, 0.25, 1.1]) {
      const grid = { bpm, offsetSeconds };
      for (const t of beatTimes(grid, 20)) {
        assert.equal(snapToBeatAt(grid, t), t, `${bpm} BPM offset ${offsetSeconds}: beat ${t} disagrees`);
      }
    }
  }
  /* A divisor coarsens it; the grid carries no time signature, so the caller
   * names the number of beats per candidate rather than this guessing a bar. */
  assert.deepEqual(beatTimes(GRID, 6, 4), [0.25, 2.25, 4.25]);

  /* Beats before the artist's first beat are not beats they declared. */
  assert.equal(beatTimes({ bpm: 120, offsetSeconds: 1.1 }, 3)[0], 1.1);

  assert.deepEqual(beatTimes(null, 10), []);
  assert.deepEqual(beatTimes(GRID, 0), []);
  assert.ok(beatTimes({ bpm: 600, offsetSeconds: 0 }, 6000).length <= MAX_BEAT_GRID_POINTS);
});

/* ------------------------------------- 2 & 3. the grid moves the cut, or not -- */

const scene = (start, end) => ([{
  id: "s1", sceneNumber: 1, start, end,
  title: "", description: "", camera: "", mood: "", color: "", confidence: 1,
}]);

test("a beat grid puts planned boundaries on beats at EVERY tempo; no grid changes nothing", async () => {
  const { planSceneBuilderShotSlots } = await import("@/lib/projects/scene-builder-studio");
  const { beatTimes } = await import("@/lib/projects/project-song");
  const budget = { target: 5, max: 10 };

  /*
   * ACROSS TEMPOS, and that is the point of the list. The first version of this
   * test used 120 BPM alone — a beat of exactly 0.5 s, which is the one family
   * of tempos that survives everything downstream. It passed, and it was
   * measuring the tempo rather than the feature. 128, 90 and 174 are ordinary
   * dance, ballad and drum-and-bass tempos whose beats are not round numbers.
   *
   * THE TOLERANCE IS ONE MILLISECOND, and which rounding it is paying for
   * matters. It is NOT `beatTimes`, which no longer rounds at all — that was a
   * defect, because it made `beatTimes` and `snapToBeat` disagree about where
   * beat n is, and those two feed the planner and the panel respectively.
   *
   * It is `round3` (`lib/projects/scene-builder-studio.ts`), which the planner
   * applies to its OWN output and always has. Three decimals is this repo's
   * stated convention for a planned boundary, worth at most 0.5 ms, against a
   * frame of 41.7 ms at 24 fps. The helpers are held to exact equality above;
   * the planner is held to its own documented precision here.
   */
  for (const bpm of [120, 128, 140, 90, 100, 60, 240, 174]) {
    const grid = { bpm, offsetSeconds: 0 };
    const period = 60 / bpm;
    const plan = planSceneBuilderShotSlots(scene(0, 36), budget, beatTimes(grid, 36));
    const chosen = plan.flatMap((slot) => [slot.start, slot.end]).filter((t) => t !== 0 && t !== 36);
    assert.ok(chosen.length > 0, `${bpm} BPM must divide into several takes`);
    for (const t of chosen) {
      const error = Math.abs(t - Math.round(t / period) * period);
      assert.ok(error <= 0.001, `${bpm} BPM: boundary ${t}s is ${(error * 1000).toFixed(3)}ms off the beat`);
    }
  }

  /*
   * THE HALF THAT PROVES IT COSTS NOTHING. A project with no typed tempo is the
   * ordinary case and must plan exactly as it did before the grid existed.
   */
  const withoutGrid = planSceneBuilderShotSlots(scene(0, 24), budget, null);
  assert.deepEqual(
    withoutGrid.map((s) => [s.start, s.end]),
    [[0, 4.8], [4.8, 9.6], [9.6, 14.4], [14.4, 19.2], [19.2, 24]],
    "with no grid the planner must divide evenly, unchanged",
  );
  assert.notDeepEqual(
    planSceneBuilderShotSlots(scene(0, 24), budget, beatTimes({ bpm: 120, offsetSeconds: 0.25 }, 24)).map((s) => [s.start, s.end]),
    withoutGrid.map((s) => [s.start, s.end]),
    "and with a grid it must actually differ, or the grid reaches nothing",
  );

  /* The package ceiling holds at every tempo. */
  for (const bpm of [120, 128, 90, 174]) {
    for (const slot of planSceneBuilderShotSlots(scene(0, 36), budget, beatTimes({ bpm, offsetSeconds: 0 }, 36))) {
      assert.ok(slot.end - slot.start <= budget.max + 0.001, `${bpm} BPM: ${slot.id} over the budget`);
    }
  }
});

test("a beat below the take floor is REFUSED, not snapped to", async () => {
  const { planSceneBuilderShotSlots } = await import("@/lib/projects/scene-builder-studio");

  /*
   * ITS OWN TEST, WITH A FIXTURE WHERE THE FLOOR ACTUALLY BINDS.
   *
   * The first version of this asserted `slot.end - slot.start >= 1.5` over the
   * ordinary 36-second fixture and was VACUOUS: nothing there comes near the
   * floor, so lowering `MIN_TAKE_SECONDS` to 1.0 left every assertion green.
   * A bound that cannot be violated is not a guard, and this repo has shipped
   * that shape before.
   *
   * So the fixture is built to violate it: a five-second scene at a two-second
   * target wants its first boundary at 1.667 s, and the grid offers one at
   * 1.2 s — nearer the target, and BELOW the Scene Builder's 1.5 s floor. The
   * planner must leave it alone and fall back to its own clamped target.
   * Weaken the floor and the first take becomes 1.2 s, which is what makes
   * this an assertion rather than a decoration.
   *
   * The floor is the SCENE BUILDER'S OWN 1.5 s, not the 1 s that `validate.ts`
   * and `sceneLen` use. Three floors ship in this tree and this is the highest.
   */
  const tooEarly = planSceneBuilderShotSlots(scene(0, 5), { target: 2, max: 10 }, [1.2, 3.0]);
  assert.ok(
    tooEarly[0].end >= 1.5,
    `the planner took a ${tooEarly[0].end}s beat that is under the 1.5s floor`,
  );
  assert.notEqual(tooEarly[0].end, 1.2, "1.2s is below the floor and must not be chosen");

  /* The control: the same fixture with the grid point ABOVE the floor is taken,
   * so the refusal above is the floor and not the planner ignoring the grid. */
  const legal = planSceneBuilderShotSlots(scene(0, 5), { target: 2, max: 10 }, [1.6, 3.0]);
  assert.equal(legal[0].end, 1.6, "a legal beat must still be snapped to");
});

test("AND THE BOARD THROWS MOST OF IT AWAY — the quarter-second hold clamp, measured", async () => {
  const { planSceneBuilderShotSlots } = await import("@/lib/projects/scene-builder-studio");
  const { beatTimes } = await import("@/lib/projects/project-song");
  const { clampStoryboardHold } = await import("@/lib/projects/storyboard-board-types");

  /*
   * THIS TEST EXISTS TO STOP A TRUE CLAIM BEING READ AS A BIGGER ONE.
   *
   * The planner above lands on beats to the millisecond. What reaches a
   * producer does not. `adoptSceneBuilderShotPlanAsPanels` keeps only the SPAN
   * of each slot (`const seconds = item.end - item.start`), passes it through
   * `clampStoryboardHold` — which rounds to the nearest QUARTER SECOND — and
   * the board then re-derives absolute times by summing holds from zero
   * (`storyboardPanelClocks`). A beat survives that only when the beat period
   * is itself a multiple of 0.25 s, which is to say only when the BPM divides
   * 240.
   *
   * So this asserts the measured truth, tempo by tempo, rather than a sentence
   * about it. If someone later carries the absolute times through adoption, or
   * writes the shot's audio range directly, these numbers move and this test
   * fails — which is the point. Do not "fix" it by loosening the tolerance.
   */
  const budget = { target: 5, max: 10 };
  const FRAME_SECONDS = 1 / 24;
  const boardError = (bpm) => {
    const period = 60 / bpm;
    const plan = planSceneBuilderShotSlots(scene(0, 36), budget, beatTimes({ bpm, offsetSeconds: 0 }, 36));
    let cursor = 0;
    const times = plan.map((slot) => (cursor += clampStoryboardHold(slot.end - slot.start)));
    return Math.max(...times.slice(0, -1).map((t) => Math.abs(t - Math.round(t / period) * period)));
  };

  /* Tempos whose beat is a multiple of 0.25 s come through exactly. */
  for (const bpm of [240, 120, 60]) {
    assert.ok(boardError(bpm) < 1e-6, `${bpm} BPM should survive the clamp exactly`);
  }

  /* Every other tempo does not, and 90 BPM is out by a third of a second. */
  assert.ok(boardError(90) > FRAME_SECONDS, "90 BPM must be measurably off the beat on the board");
  assert.ok(boardError(128) > FRAME_SECONDS, "128 BPM must be measurably off the beat on the board");
  assert.ok(boardError(90) > 0.3, "90 BPM is about a third of a second out; if this shrinks, the path changed");
});

test("a grid too coarse for the scene still yields legal takes", async () => {
  const { planSceneBuilderShotSlots } = await import("@/lib/projects/scene-builder-studio");
  const { beatTimes } = await import("@/lib/projects/project-song");
  /*
   * Every 16th beat at 120 BPM is a candidate every 8 s, against a 5 s target.
   * The planner must fall back to its own bounded target where no candidate
   * fits rather than reaching for a boundary that would break the budget.
   */
  const plan = planSceneBuilderShotSlots(scene(0, 24), { target: 5, max: 10 }, beatTimes(GRID, 24, 16));
  for (const slot of plan) {
    assert.ok(slot.end - slot.start >= 1, `${slot.id} under the floor`);
    assert.ok(slot.end - slot.start <= 10.001, `${slot.id} over the budget`);
  }
});

/* ------------------------------------------- 4. the callers really supply it -- */

test("the project derivation reads the SONG's grid only, and only a real bed", async () => {
  const { projectBeatTimes } = await import("@/lib/projects/project-song");
  const song = (beatGrid) => ({
    ref: { filename: "a.mp3", subfolder: "", type: "output" },
    name: "t", durationSeconds: 12, source: "upload", attachedAt: "", ...(beatGrid ? { beatGrid } : {}),
  });

  assert.deepEqual(projectBeatTimes({ song: song({ version: 1, ...GRID }) }).slice(0, 3), [0.25, 0.75, 1.25]);
  assert.deepEqual(projectBeatTimes({ song: song(null) }), [], "a song with no typed tempo yields no grid");
  assert.deepEqual(projectBeatTimes({}), [], "no bed at all yields no grid");
  /*
   * A VOICEOVER bed has a measured length and no tempo. It must not inherit the
   * song's grid or invent one, or a narrated film would cut on nothing.
   */
  assert.deepEqual(
    projectBeatTimes({ voiceover: song({ version: 1, ...GRID }) }),
    [],
    "a voiceover bed carries no beat grid",
  );
});

test("both Scene Builder planners pass the grid, and pass the SAME one", () => {
  /*
   * READ FROM THE SOURCE, deliberately. `candidateGrid` was reachable, correct
   * and fed `null` by both of its callers for a month — that is this repo's
   * signature defect and a behavioural test cannot see WHICH argument a server
   * passed. These two assertions are the only witness that it is fed at all.
   */
  const worker = source("lib/projects/scene-builder-shot-plan-worker.ts");
  const route = source("app/api/projects/[projectId]/scene-builder/studio/[sessionId]/shot-plan/route.ts");

  for (const [name, text] of [["worker", worker], ["route", route]]) {
    assert.match(text, /planSceneBuilderShotSlots\(/, `${name} must plan slots`);
    assert.match(text, /projectBeatTimes\(project\)/, `${name} must pass the project's beat grid`);
    assert.doesNotMatch(
      text.slice(text.indexOf("planSceneBuilderShotSlots(")),
      /planSceneBuilderShotSlots\([\s\S]{0,400}?,\s*null,?\s*\)/,
      `${name} still passes null for the candidate grid`,
    );
  }

  /* ONE derivation, so a plan previewed by the route and built by the worker
   * cannot land on different seconds. */
  assert.match(worker, /projectBeatTimes/);
  assert.match(route, /projectBeatTimes/);
});

test("the panel's two beat buttons use the shared helper rather than a third copy", () => {
  const panel = source("components/timeline-edit-panel.tsx");
  assert.match(panel, /snapToBeat\(beatGrid, end, "nearest"\)/);
  assert.match(panel, /snapToBeat\(beatGrid, end, "next"\)/);
  assert.doesNotMatch(panel, /60 \/ beatGrid\.bpm/, "the inline period arithmetic must be gone");
});
