import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

/**
 * A SONG WHOSE TEMPO MOVES, AND THE CUT THAT FOLLOWS IT ANYWAY.
 *
 * `Project.song.beatGrid` is one BPM and one offset, typed by the artist. That
 * model was built on the assumption that a song has A tempo, and measuring the
 * shelf 2026-09-22 (MEASURED_REFERENCE 8bt) showed that ELEVEN of the twenty-four
 * radio tracks do not:
 *
 *   Reality Bends   accelerates 124.5 -> 129.0 BPM across its length
 *   Wild Free       steps 120 -> 150 BPM at 0:30
 *
 * For those, the BEST POSSIBLE constant grid — the least-squares fit, not a
 * typed guess — is 1.07 s and 4.51 s from the beat at its worst, where a frame
 * at 24 fps is 0.042 s. This is the second cause of the owner's "the cuts are
 * way … off": the first was renderable-length quantisation accumulating
 * (fixed in 43d70fa7), and this is the one underneath it. No typed number fixes
 * a song with more than one tempo.
 *
 * So the fix is not a better tempo DETECTOR. It is to stop describing the song
 * with a tempo at all and store the beat TIMES, which every planner here
 * already consumes.
 *
 * What this file holds:
 *
 *   1. `measuredBeatTimes` reads a stored measurement, and refuses the junk
 *      that a JSON round-trip from a subprocess can deliver
 *   2. `projectBeatTimes` PREFERS a measurement over a typed grid — the one
 *      line where any of this reaches a cut — and falls back when there is none
 *   3. `everyNBeats` coarsens measured beats the same way it coarsens a grid
 *   4. the cap is enforced on the way IN, so the file cannot hold more than the
 *      reader will use
 *   5. AND THE ANALYSER ITSELF PASSES ITS OWN SELF-TEST, because everything
 *      above is arithmetic on numbers the analyser supplies, and this repo has
 *      shipped a green lane whose instrument was wrong before
 */

const REPO = process.cwd();
const read = (p) => readFileSync(path.join(REPO, p), "utf8");

const {
  measuredBeatTimes,
  projectBeatTimes,
  MAX_BEAT_GRID_POINTS,
  cleanBeatTimes,
} = await import("../lib/projects/project-song.ts");

const song = (extra = {}) => ({
  ref: { type: "output", subfolder: "songs", filename: "s.mp3" },
  name: "Reality Bends",
  durationSeconds: 283.2,
  source: "radio",
  attachedAt: "2026-09-22T00:00:00.000Z",
  ...extra,
});

const measured = (times, extra = {}) => ({
  version: 1,
  times,
  bpm: 126.05,
  steady: false,
  constantGridWorstErrorSeconds: 1.0665,
  confidence: 4.229,
  trackedFrom: "full mix",
  measuredAt: "2026-09-22T00:00:00.000Z",
  ...extra,
});

test("a stored measurement is read back as the beats it holds", () => {
  const times = [0.077, 0.553, 1.029, 1.505];
  assert.deepEqual(measuredBeatTimes(song({ measuredBeats: measured(times) })), times);
  assert.deepEqual(measuredBeatTimes(song()), [], "no measurement is no beats, not a throw");
  assert.deepEqual(measuredBeatTimes(null), []);
});

test("a measurement from a FUTURE version is ignored rather than half-read", () => {
  /*
   * The version is the contract. A v2 that changed what `times` means would
   * otherwise be read as v1 and silently cut a film against the wrong numbers,
   * which is the failure mode a version field exists to prevent.
   */
  const s = song({ measuredBeats: measured([1, 2, 3, 4], { version: 2 }) });
  assert.deepEqual(measuredBeatTimes(s), []);
});

test("junk in the stored array cannot reach a planner", () => {
  /*
   * These times cross a process boundary as JSON. ONE NaN in the array poisons
   * every distance the cut planner measures against it, and poisons it
   * SILENTLY — `Math.abs(NaN - x)` is NaN, every comparison is false, and the
   * planner quietly picks nothing rather than failing.
   */
  const s = song({ measuredBeats: measured([0.5, Number.NaN, 1.5, null, "2.5", -1, 3.5]) });
  const times = measuredBeatTimes(s);
  assert.ok(times.every((t) => typeof t === "number" && Number.isFinite(t) && t >= 0),
    `every surviving time must be a finite, non-negative number; got ${JSON.stringify(times)}`);
  assert.ok(times.includes(0.5) && times.includes(1.5) && times.includes(3.5));
  assert.ok(!times.some(Number.isNaN));
});

test("MEASURED BEATS WIN OVER A TYPED GRID — the one line that makes a drifting song cuttable", () => {
  const times = [0.077, 0.553, 1.029, 1.505, 1.981];
  const withBoth = {
    song: song({ beatGrid: { version: 1, bpm: 120, offsetSeconds: 0 }, measuredBeats: measured(times) }),
    voiceover: undefined,
    targetDurationSeconds: 283.2,
  };
  assert.deepEqual(projectBeatTimes(withBoth), times,
    "a typed 120 BPM grid must not override beats measured off the file");

  /* And the typed grid is NOT destroyed — clearing the measurement restores it,
   * which is how an artist says they want their own number back. */
  const typedOnly = {
    song: song({ beatGrid: { version: 1, bpm: 120, offsetSeconds: 0 } }),
    voiceover: undefined,
    targetDurationSeconds: 283.2,
  };
  const grid = projectBeatTimes(typedOnly);
  assert.ok(grid.length > 500, `a 120 BPM grid over 283 s is ~566 beats, got ${grid.length}`);
  assert.equal(grid[0], 0);
  assert.ok(Math.abs(grid[1] - 0.5) < 1e-9, "120 BPM is a beat every 0.5 s");
});

test("BREAK-TEST: without the preference, a drifting song is cut on the wrong grid", () => {
  /*
   * The deliberate mutation this repo asks for. `projectBeatTimes` is the only
   * place a measurement becomes a cut; delete the two lines that prefer it and
   * everything else in this file still passes, because everything else is
   * arithmetic that never reaches a planner.
   */
  const source = read("lib/projects/project-song.ts");
  const preference = source.includes("const measured = measuredBeatTimes(bed.track, everyNBeats);")
    && source.includes("if (measured.length) return measured;");
  assert.ok(preference,
    "projectBeatTimes must prefer measuredBeatTimes over beatTimes; without these two "
    + "lines a measured song is silently cut against its typed tempo and every other "
    + "assertion here still passes");

  /* Proven by consequence, not just by grep: on Reality Bends the two grids
   * disagree by more than a frame, so choosing wrong is visible. */
  const typed = projectBeatTimes({
    song: song({ beatGrid: { version: 1, bpm: 126.05, offsetSeconds: 0.077 } }),
    voiceover: undefined, targetDurationSeconds: 283.2,
  });
  const drifting = [];
  for (let i = 0, t = 0.077, p = 60 / 124.5; t < 283.2; i += 1) {
    drifting.push(t);
    p = 60 / (124.5 + (129.0 - 124.5) * (t / 283.2));
    t += p;
  }
  const worst = drifting.reduce((max, t) => {
    const nearest = typed.reduce((best, g) => (Math.abs(g - t) < Math.abs(best - t) ? g : best), typed[0]);
    return Math.max(max, Math.abs(nearest - t));
  }, 0);
  assert.ok(worst > 0.042,
    `a constant grid against the measured ramp must miss by more than a frame; missed by ${worst.toFixed(3)}s`);
});

test("everyNBeats coarsens a measurement the way it coarsens a grid", () => {
  const times = Array.from({ length: 16 }, (_, i) => 0.1 + i * 0.5);
  const s = song({ measuredBeats: measured(times) });
  assert.deepEqual(measuredBeatTimes(s, 4), [times[0], times[4], times[8], times[12]],
    "every 4th beat is a bar in common time");
  assert.deepEqual(measuredBeatTimes(s, 1), times);
  assert.deepEqual(measuredBeatTimes(s, 0), times, "a nonsense divisor falls back to every beat");
});

test("the cap is enforced on the way IN, so disk never holds more than the reader uses", () => {
  const many = Array.from({ length: MAX_BEAT_GRID_POINTS + 500 }, (_, i) => i * 0.1);
  const cleaned = cleanBeatTimes(many, 1_000_000);
  assert.equal(cleaned.length, MAX_BEAT_GRID_POINTS);
  assert.ok(cleaned.every((t, i) => i === 0 || t > cleaned[i - 1]), "ascending");
});

test("cleanBeatTimes refuses times outside the song and out of order", () => {
  assert.deepEqual(cleanBeatTimes([1, 1, 2], 10), [1, 2], "a repeated time is dropped, not kept twice");
  assert.deepEqual(cleanBeatTimes([3, 2, 4], 10), [3, 4], "a time that goes backwards is dropped");
  assert.deepEqual(cleanBeatTimes([1, 999], 10), [1], "a time past the end of the song is dropped");
  assert.deepEqual(cleanBeatTimes("not an array", 10), []);
});

test("the beat CUT admits a song whose beats are measured and whose tempo was never typed", () => {
  /*
   * THE WIRING DEFECT THIS LANE ALMOST SHIPPED WITH.
   *
   * `beat-cut-server` refused on `!bed.track.beatGrid` — the TYPED grid. With
   * 596 measured beats and no typed tempo, the real route answered "This song
   * has no beat grid. Type a tempo and the first beat on the timeline", while
   * `projectBeatTimes` three lines further down would have returned all 596.
   * Every unit here passed; the lane was dead.
   *
   * It is exactly the shape AGENTS.md warns about — a guard that was correct
   * for the world it was written in and silently wrong once there were two ways
   * to have a beat — and exactly the shape the five scanners cannot see, because
   * nothing is unreachable and nothing is untyped.
   *
   * Asserted against the SOURCE because the refusal is a server admission check
   * and a behavioural test here cannot reach it without a store.
   */
  const source = read("lib/projects/beat-cut-server.ts");
  assert.ok(source.includes("if (!projectBeatTimes(project).length) {"),
    "the beat cut must admit on whether BEATS exist, not on whether a tempo was typed");
  assert.ok(!/if \(!bed\.track\.beatGrid\) \{/.test(source),
    "admitting on beatGrid alone makes every measured-only song unuttable");
  assert.ok(!source.includes("bed.track.beatGrid!.bpm"),
    "reading the typed grid's bpm non-null throws for a measured-only song");
});

test("a song swapped DURING the analysis cannot inherit the old song's beats", () => {
  /*
   * The analysis is not instant — seconds for a mix, up to thirty minutes when
   * `--stem` runs Demucs over a full track — and an artist can swap the song
   * inside that window. The typed-tempo path has guarded this since it shipped
   * (`commitProjectBeatGrid` returns "stale" on a changed ref or attachedAt);
   * this one did not.
   *
   * Two things went wrong without it, and the second is the bad one. The new
   * song silently inherits the old song's beats, so every cut lands on nothing.
   * And the write was `{...song}` — a snapshot taken BEFORE the analysis — so it
   * would also put the OLD song back, undoing the artist's swap and pointing the
   * project at a file they may have already replaced. That is data loss, not a
   * stale read.
   *
   * Asserted against the source: the race needs a real store and a subprocess
   * that takes minutes, and a behavioural test cannot hold one open here.
   */
  const source = read("lib/projects/beat-measure-server.ts");
  assert.ok(source.includes("const current = await getProject(projectId);"),
    "the project must be re-read after the analysis, not trusted from before it");
  assert.ok(/nowSong\.attachedAt !== song\.attachedAt/.test(source),
    "the song's identity must be compared before the beats are written");
  assert.ok(source.includes("...nowSong,"),
    "the write must build on the CURRENT song; spreading the pre-analysis snapshot "
    + "would restore a song the artist had already replaced");
  assert.ok(!/setProjectSong\(projectId, \{\s*\.\.\.song,/.test(source),
    "the pre-analysis snapshot must not be the thing written back");
});

test("THE ANALYSER PASSES ITS OWN SELF-TEST, or none of the above means anything", () => {
  /*
   * Everything else here is arithmetic on numbers `beat_track.py` supplies. It
   * builds click tracks at known tempi — constant, accelerating, stepping, and
   * one hidden behind a beatless intro — and checks it recovers their beats. It
   * has caught four real defects in this instrument: a 79 ms constant offset in
   * the envelope's time origin, a 90 BPM track read as 180, a snap that made
   * its own metric worse, and a whole-song tempo search that returned chance on
   * a ramp.
   *
   * Skipped rather than failed where the audio venv is absent, because that is
   * a host fact and not a defect in this repo. It is NOT skipped where the venv
   * exists and the test fails.
   */
  const bin = process.env.COCKPIT_PYTHON
    ?? path.join(process.env.HOME ?? "", "cockpit-audio-venv", "bin", "python");
  let out;
  try {
    out = execFileSync(bin, [path.join(REPO, "lib/qa/beat_track.py"), "--selftest"],
      { encoding: "utf8", timeout: 600_000 });
  } catch (error) {
    if (error?.code === "ENOENT") {
      console.log("    (no cockpit audio venv on this host; analyser self-test not run)");
      return;
    }
    assert.fail(`beat_track.py self-test failed:\n${error.stdout ?? ""}${error.stderr ?? ""}`);
  }
  const result = JSON.parse(out);
  assert.equal(result.ok, true, `analyser self-test failures: ${JSON.stringify(result.failures)}`);
  assert.ok(result.checks >= 13, `expected at least 13 checks, got ${result.checks}`);
});
