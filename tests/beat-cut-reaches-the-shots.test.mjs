import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

/**
 * THE BEAT CUT, DRIVEN THROUGH THE REAL STORE.
 *
 * `Shot.audioStart`/`audioEnd` have been declared, validated, patch-typed and
 * read by six consumers since before the first song lane was deleted, and
 * NOTHING HAS EVER WRITTEN THEM: `remapShotsToSlots` had no caller and the pair
 * is absent from `SHOT_EDIT_FIELDS`. Every consumer has been running its
 * fallback for a month. This is the first writer, so this test is about what
 * happens when those fields stop being null — not only about the arithmetic.
 *
 * What it holds:
 *
 *   1. the plan is COMPLETE or it is a refusal — never a partial map, because
 *      `planShotReorder` nulls the range of any shot landing on a position
 *      whose slot is null, so one drag through a half-ranged project destroys
 *      the placement of everything after it
 *   2. every duration written is inside 1..MAX_SHOT_SECONDS, because outside
 *      them the hashed keyframe snapshot is UNREADABLE and a Run issued before
 *      the remap is discarded at adoption after the GPU has already run
 *   3. `originalShotOrder` is taken, so the order can come back
 *   4. once the ranges are real, `shotSongSlices` returns THEM and not its
 *      cursor fallback — which is the whole point, and is what makes the a2v
 *      lane hear the beat-aligned seconds
 *   5. the route refuses without a song and without a grid
 */
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "beat-cut-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const { planBeatAlignedCut, beatTimes, shotSongSlices, projectBeatTimes } =
  await import("@/lib/projects/project-song");
const { MAX_SHOT_SECONDS } = await import("@/lib/projects/presets");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const GRID = { version: 1, bpm: 120, offsetSeconds: 0 };

async function projectWithShots(durations) {
  const project = await store.createProject({ name: `Beat ${randomUUID().slice(0, 8)}` });
  for (const [index, seconds] of durations.entries()) {
    await store.addShot(project.id, { label: `0${index + 1}-shot`, durationSeconds: seconds, fps: 24 });
  }
  return store.getProject(project.id);
}

/* ------------------------------------------------ the store writer's guards -- */

test("remapShotsToSlots refuses a partial map rather than clearing the rest", async () => {
  const project = await projectWithShots([5, 4, 6]);
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);

  await assert.rejects(
    () => store.remapShotsToSlots(project.id, [
      { shotId: ordered[0].id, start: 0, end: 5, scene: 1 },
    ]),
    /cover every shot/i,
    "a map naming one of three shots must refuse, not null the other two",
  );

  /* And nothing was written. */
  const after_ = await store.getProject(project.id);
  assert.ok(after_.shots.every((shot) => shot.audioStart === null), "a refused remap must write nothing");
});

test("remapShotsToSlots refuses a duration the hashed snapshot could not read", async () => {
  const project = await projectWithShots([5, 4]);
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);

  /*
   * Over MAX_SHOT_SECONDS the snapshot parse rejects `timeline.durationSeconds`
   * outright, which is worse than invalid: a keyframe Run issued before the
   * remap fails adoption and the image the GPU made is thrown away.
   */
  await assert.rejects(
    () => store.remapShotsToSlots(project.id, [
      { shotId: ordered[0].id, start: 0, end: MAX_SHOT_SECONDS + 5, scene: 1 },
      { shotId: ordered[1].id, start: MAX_SHOT_SECONDS + 5, end: MAX_SHOT_SECONDS + 9, scene: 1 },
    ]),
    /outside the 1-20s a take may be/i,
  );

  /* And under the floor, for the same reason at the other end. */
  await assert.rejects(
    () => store.remapShotsToSlots(project.id, [
      { shotId: ordered[0].id, start: 0, end: 0.5, scene: 1 },
      { shotId: ordered[1].id, start: 0.5, end: 4.5, scene: 1 },
    ]),
    /outside the 1-20s a take may be/i,
  );
});

test("a written remap takes the order snapshot, so the order can come back", async () => {
  const project = await projectWithShots([5, 4, 6]);
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);
  assert.equal(project.originalShotOrder?.length ?? 0, 0, "nothing snapshotted before the remap");

  const updated = await store.remapShotsToSlots(project.id, [
    { shotId: ordered[0].id, start: 0, end: 5, scene: 1 },
    { shotId: ordered[1].id, start: 5, end: 9, scene: 1 },
    { shotId: ordered[2].id, start: 9, end: 15, scene: 1 },
  ]);
  assert.deepEqual(
    updated.originalShotOrder,
    ordered.map((shot) => shot.id),
    "the pre-remap order must be recoverable; every other index writer takes this snapshot",
  );
});

/* ------------------------------------------------------ the plan reaches it -- */

test("the plan lands every shot on a beat, and the store keeps those seconds", async () => {
  const project = await projectWithShots([5, 4, 6, 3]);
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);

  const plan = planBeatAlignedCut({
    shots: ordered.map((shot) => ({
      id: shot.id, label: shot.label, durationSeconds: shot.durationSeconds, sceneNumber: shot.sceneNumber ?? null, fps: shot.fps,
    })),
    beats: beatTimes(GRID, 300),
    songDurationSeconds: 300,
  });
  assert.equal(plan.ok, true, plan.ok ? "" : plan.reason);

  const updated = await store.remapShotsToSlots(
    project.id,
    plan.slots.map((slot) => ({ shotId: slot.shotId, start: slot.start, end: slot.end, scene: slot.scene })),
  );

  const period = 60 / GRID.bpm;
  const FRAME = 1 / 24;
  const offBeatErrors = [];
  for (const shot of [...updated.shots].sort((a, b) => a.index - b.index)) {
    assert.ok(shot.audioStart !== null && shot.audioEnd !== null, `${shot.label} must carry a range`);

    /*
     * EVERY SLOT IS A LENGTH THE GRAPH CAN RENDER. This is the property the
     * first version of this feature did not have and the whole reason the cuts
     * were visibly off: a slot the graph cannot produce is a clip that arrives
     * short, passes the export's 0.15s tolerance unstretched, and drifts.
     */
    const frames = (shot.audioEnd - shot.audioStart) * 24;
    assert.ok(Math.abs(frames - Math.round(frames)) < 0.01, `${shot.label} is ${frames} frames, not a whole number`);
    assert.equal((Math.round(frames) - 1) % 8, 0, `${shot.label} is ${Math.round(frames)} frames, which the graph cannot render (needs 8k+1)`);

    offBeatErrors.push(Math.abs(shot.audioEnd - Math.round(shot.audioEnd / period) * period));

    assert.ok(shot.durationSeconds >= 1 && shot.durationSeconds <= MAX_SHOT_SECONDS);
  }

  const ordered2 = [...updated.shots].sort((a, b) => a.index - b.index);

  /*
   * THE CUT IS AS CLOSE TO THE BEAT AS THIS STACK ALLOWS — asserted as
   * OPTIMALITY, not as a threshold.
   *
   * An absolute bound would be measuring the tempo rather than the planner.
   * The reachable cut positions are sums of `8k+1` frames and the beats are a
   * different lattice, so how close one can get is a property of the pair. At
   * 120 BPM and 24 fps a beat is 12 frames and `8K + n` is the reachable set,
   * so the second cut can be no better than 2 frames out — `8K+2 mod 12` is
   * always one of {2, 10, 6}. No planner does better, and a test demanding one
   * frame there would be demanding the impossible.
   *
   * So this re-derives every candidate the planner could have taken and asserts
   * it took the closest. That holds at every tempo, and it fails the moment the
   * planner stops choosing by beat proximity.
   */
  let cursor = 0;
  for (const [index, shot] of ordered2.entries()) {
    const wanted = ordered[index].durationSeconds;
    let bestError = Infinity;
    for (let k = 0; ; k += 1) {
      const seconds = (1 + 8 * k) / 24;
      if (seconds > MAX_SHOT_SECONDS) break;
      if (seconds < 1) continue;
      if (Math.abs(seconds - wanted) / wanted > 0.25) continue;
      const end = cursor + seconds;
      bestError = Math.min(bestError, Math.abs(end - Math.round(end / period) * period));
    }
    /* A microsecond of slack: the planner picks its beat from the generated
     * grid array and this re-derivation computes it arithmetically, so the two
     * agree to float noise rather than to the bit. A microsecond is four orders
     * of magnitude below a frame. */
    assert.ok(
      offBeatErrors[index] <= bestError + 1e-6,
      `${shot.label} landed ${(offBeatErrors[index] * 1000).toFixed(1)}ms off when ${(bestError * 1000).toFixed(1)}ms was reachable`,
    );
    cursor = shot.audioEnd;
  }
  /* And on this fixture the planner is inside two frames, which is the floor
   * at 120 BPM rather than a target anyone chose. */
  assert.ok(Math.max(...offBeatErrors) <= 2 * FRAME + 1e-6,
    `worst cut ${(Math.max(...offBeatErrors) * 1000).toFixed(1)}ms off`);

  /*
   * NO ACCUMULATED DRIFT. The previous design lost up to 0.25s per shot and the
   * loss compounded — six shots ended 0.7s early. Slots are contiguous and
   * renderable, so the last cut is as accurate as the first.
   */
  for (const [index, shot] of ordered2.entries()) {
    if (index === 0) assert.equal(shot.audioStart, 0, "the film starts at the top of the track");
    else assert.equal(shot.audioStart, ordered2[index - 1].audioEnd, "slots must be contiguous, or the export invents the gap");
  }

  /*
   * THE CONSEQUENCE THAT MATTERS. `shotSongSlices` is what the timeline draws
   * and what the a2v render reads; until now every shot fell to its cursor
   * fallback. With real ranges it must return THEM.
   */
  const slices = shotSongSlices([...updated.shots].sort((a, b) => a.index - b.index));
  for (const [index, slice] of slices.entries()) {
    const shot = [...updated.shots].sort((a, b) => a.index - b.index)[index];
    assert.equal(slice.start, shot.audioStart, `${shot.label}: the slice must be the stored range, not the cursor`);
    assert.equal(slice.end, shot.audioEnd);
  }
});

/* --------------------------------------------------------- the server half -- */

test("the server refuses without a song, and without BEATS, and previews before it writes", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    assert.equal(new URL(String(url)).pathname, "/queue", "only the ComfyUI queue read is a fixture");
    assert.equal(options.method ?? "GET", "GET");
    return Response.json({ queue_running: [], queue_pending: [] });
  });
  const { previewProjectBeatCut, applyProjectBeatCut, BeatCutError } =
    await import("@/lib/projects/beat-cut-server");
  const project = await projectWithShots([5, 4]);

  await assert.rejects(() => previewProjectBeatCut(project.id), (error) => {
    assert.ok(error instanceof BeatCutError);
    assert.match(error.message, /no song/i);
    return true;
  }, "no song must refuse");

  /* A song with NO BEATS AT ALL is a different refusal, and says which. */
  await store.setProjectSong(project.id, {
    ref: { filename: "song_x.mp3", subfolder: "songs/x", type: "output" },
    name: "Reality Bends", durationSeconds: 283.17, source: "upload", attachedAt: new Date().toISOString(),
  });
  await assert.rejects(() => previewProjectBeatCut(project.id), /no beats to cut against/i,
    "a song with neither a typed tempo nor a measurement must refuse");

  /*
   * A MEASURED SONG WITH NO TYPED TEMPO MUST BE ADMITTED, and this nearly did
   * not happen: the admission check tested `!bed.track.beatGrid`, so a song
   * carrying 596 measured beats and no typed number was told to "type a tempo".
   * Every unit test passed and the lane was dead on the real route.
   *
   * Reality Bends is exactly that song — it accelerates 124.5 to 129.0 BPM, so
   * there is no tempo to type (MEASURED_REFERENCE 8bt).
   */
  const drifting = [];
  for (let t = 0.077, i = 0; t < 60; i += 1) {
    drifting.push(Math.round(t * 1e4) / 1e4);
    t += 60 / (124.5 + (129.0 - 124.5) * (t / 283.17));
  }
  await store.setProjectSong(project.id, {
    ref: { filename: "song_x.mp3", subfolder: "songs/x", type: "output" },
    name: "Reality Bends", durationSeconds: 283.17, source: "upload",
    attachedAt: new Date().toISOString(),
    measuredBeats: {
      version: 1, times: drifting, bpm: 126.05, steady: false,
      constantGridWorstErrorSeconds: 1.0665, confidence: 4.229,
      trackedFrom: "full mix", measuredAt: new Date().toISOString(),
    },
  });
  const measuredPreview = await previewProjectBeatCut(project.id);
  assert.equal(measuredPreview.plan.ok, true, "a measured song must be cuttable without a typed tempo");
  assert.equal(measuredPreview.beatSource, "measured");
  assert.equal(measuredPreview.rows.length, 2);
  for (const row of measuredPreview.rows) {
    const nearest = drifting.reduce((best, b) =>
      (Math.abs(b - row.toEnd) < Math.abs(best - row.toEnd) ? b : best), drifting[0]);
    assert.ok(Math.abs(nearest - row.toEnd) < 0.05,
      `every cut must land on a MEASURED beat; ${row.label} ends ${row.toEnd}, nearest beat ${nearest}`);
  }

  /* With both, the preview reports the seconds and writes nothing. */
  await store.setProjectSong(project.id, {
    ref: { filename: "song_x.mp3", subfolder: "songs/x", type: "output" },
    name: "Reality Bends", durationSeconds: 283.17, source: "upload",
    attachedAt: new Date().toISOString(), beatGrid: GRID,
  });
  const preview = await previewProjectBeatCut(project.id);
  assert.equal(preview.plan.ok, true);
  assert.equal(preview.rows.length, 2);
  assert.match(preview.undo, /does not restore the previous timing/i,
    "the preview must not imply a timing undo that does not exist");
  assert.ok(
    (await store.getProject(project.id)).shots.every((shot) => shot.audioStart === null),
    "a preview must write nothing",
  );

  /* Applying writes, and the ranges are the previewed ones. */
  const applied = await applyProjectBeatCut(project.id);
  const ordered = [...applied.shots].sort((a, b) => a.index - b.index);
  for (const [index, row] of preview.rows.entries()) {
    /* Six decimals, the same precision the store writes — see the note on
     * `round6` in `remapShotsToSlots` for why two would break the frame count. */
    assert.equal(ordered[index].audioStart, Math.round(row.toStart * 1e6) / 1e6,
      `${row.label} must land where the preview said`);
  }

  /* And the project's own derivation feeds the same beats the plan used. */
  assert.ok(projectBeatTimes(applied).length > 2);
});

test("a cut that cannot fit the song refuses by name rather than truncating", async () => {
  const plan = planBeatAlignedCut({
    shots: [
      { id: "a", label: "01-long", durationSeconds: 5, sceneNumber: 1, fps: 24 },
      { id: "b", label: "02-long", durationSeconds: 5, sceneNumber: 1, fps: 24 },
      { id: "c", label: "03-over", durationSeconds: 5, sceneNumber: 1, fps: 24 },
    ],
    beats: beatTimes({ bpm: 120, offsetSeconds: 0 }, 6),
    songDurationSeconds: 6,
  });
  assert.equal(plan.ok, false);
  /*
   * WHICH shot refuses depends on how the renderable lengths tile the song, so
   * this asserts that one IS named and that the reason is the song running out
   * — not a hardcoded label that would pin today's tiling as the contract.
   */
  assert.match(plan.reason, /0\d-\w+/, "the refusal must name the shot that could not be placed");
  assert.match(plan.reason, /song ends at|fits the song/i);
});
