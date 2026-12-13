import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";

/**
 * THE SONG READING: the record, the artist's layer, the effective map, and the
 * one line where a reading could change a cut.
 *
 * `lib/qa/song_reader.py` measures; `lib/projects/song-reading.ts` is what the
 * measurement becomes on `Project.song.reading`. What this file holds:
 *
 *   1. the analyser's output becomes a record only through the SAME validator
 *      every reader uses, and a malformed stored record is IGNORED (null, "not
 *      read yet"), never thrown — one bad field must not make a project
 *      unopenable
 *   2. the artist's overrides are applied in seconds, snap to bar lines, and
 *      are reported rather than thrown when they no longer find what they were
 *      about; against other audio they are stale and not applied at all
 *   3. `beatSource` ABSENT keeps today's precedence exactly — measured over
 *      typed — even when a reading exists, so no existing project cuts
 *      differently because the reader shipped
 *   4. the Python instrument passes its own self-test on audio it builds
 */

const REPO = process.cwd();
const {
  buildSongReading,
  parseSongReading,
  validateSongReadingOverrides,
  effectiveSongReading,
  effectiveSongSections,
  readingBeatTimes,
  SONG_READER_ANALYSER_VERSION,
} = await import("../lib/projects/song-reading.ts");
const { projectBeatTimes, projectSongBeatSource } = await import("../lib/projects/project-song.ts");

const READ_AT = "2026-09-24T01:00:00.000Z";
const reading = (output = readerOutput()) => {
  const built = buildSongReading(output, IDENTITY, READ_AT);
  assert.equal(built.ok, true, built.reason);
  return built.reading;
};
const song = (extra = {}) => ({
  ref: IDENTITY.ref, name: "Love Has a Shape", durationSeconds: 64.25, source: "radio",
  attachedAt: IDENTITY.attachedAt, ...extra,
});
const overrides = (extra) => ({ version: 1, forSha256: IDENTITY.sha256, updatedAt: READ_AT, ...extra });

/* ------------------------------------------------------------ the record -- */

test("the analyser's output becomes the stored record, and reads back unchanged", () => {
  const record = reading();
  assert.equal(record.version, 1);
  assert.equal(record.analyser.version, SONG_READER_ANALYSER_VERSION);
  assert.equal(record.identity.sha256, IDENTITY.sha256);
  assert.equal(record.sections.length, 4);
  assert.equal(record.tempo.bpm, 120);
  assert.equal(record.descriptors.vocals, "not measured");
  assert.deepEqual(record.layerRuns.sub, [[36, 64.25]]);
  /* Extra analyser fields (coverage, boundary evidence, phase scores) are not
   * part of the stored contract and are dropped rather than carried blind. */
  assert.equal("layerCoverage" in record.sections[1], false);
  assert.deepEqual(parseSongReading(JSON.parse(JSON.stringify(record))), record,
    "a stored record must survive a JSON round trip exactly");
});

test("a malformed stored reading is IGNORED, never thrown", () => {
  const good = JSON.parse(JSON.stringify(reading()));
  const broken = [
    null, "reading", 7, [],
    { ...good, version: 2 },
    { ...good, beats: [0.25, Number.NaN, 1.25] },
    { ...good, beats: [0.25, 0.2, 1.25] },
    { ...good, sections: [good.sections[0], { ...good.sections[1], start: 17 }, ...good.sections.slice(2)] },
    { ...good, sections: good.sections.slice(0, 3) },
    { ...good, identity: { ...good.identity, sha256: "not-a-sha" } },
    { ...good, descriptors: { ...good.descriptors, vocals: "female" } },
    { ...good, tempo: { ...good.tempo, bpm: -1 } },
    { ...good, tag: { ...good.tag, sections: [{ header: 3 }] } },
    { ...good, layerRuns: { drums: [[1, 2]] } },
    /* The first analyser's octave rule and layer name are not this contract. */
    { ...good, tempo: { ...good.tempo, decidedBy: "backbeat" } },
    { ...good, tempo: { ...good.tempo, octaveVotes: { slower: -1, faster: 2 } } },
    { ...good, sections: good.sections.map((s) => ({ ...s, layers: { drums: true, kick: true, sub: false } })) },
  ];
  for (const [index, raw] of broken.entries()) {
    assert.doesNotThrow(() => parseSongReading(raw));
    assert.equal(parseSongReading(raw), null, `case ${index} must read as "not read yet"`);
    assert.equal(effectiveSongReading({ reading: raw }), null, `case ${index}: no effective map, no throw`);
    assert.deepEqual(effectiveSongSections({ reading: raw }), []);
  }
});

test("the octave vote and the key's runner-up are kept on the record", () => {
  const voted = reading(readerOutput({
    tempo: { ...readerOutput().tempo, decidedBy: "snare", margin: 4, octaveVotes: { slower: 1, faster: 11 } },
  }));
  assert.deepEqual(voted.tempo.octaveVotes, { slower: 1, faster: 11 });
  assert.equal(voted.tempo.decidedBy, "snare");
  assert.deepEqual(voted.descriptors.keyAlternate, { key: "F", mode: "major" });
  assert.equal(reading().tempo.octaveVotes, null, "a range decision has no vote");
});

test("a stored tempo override of zero or less is not an override", () => {
  /*
   * PATCH validation already refuses these; a damaged or hand-edited record
   * must not get past the READER either. A stored 0 went through log2 as
   * -Infinity, passed the octave check (NaN > 0.02 is false) and halved the
   * 129 beats to 5; a negative one put NaN into the downbeat.
   */
  for (const tempoBpm of [0, -120]) {
    const effective = effectiveSongReading(song({ reading: reading(), readingOverrides: overrides({ tempoBpm }) }));
    assert.equal(effective.bpm, 120, `tempoBpm ${tempoBpm} must be ignored`);
    assert.equal(effective.beats.length, reading().beats.length);
    assert.equal(effective.overrides, null, "an unreadable override layer is absent");
  }
});

test("a refusal or a wrong analyser generation is never stored", () => {
  assert.match(buildSongReading({ ok: false, error: "this audio is silent" }, IDENTITY, READ_AT).reason, /silent/);
  const wrong = buildSongReading(readerOutput({ version: 99 }), IDENTITY, READ_AT);
  assert.equal(wrong.ok, false);
  assert.match(wrong.reason, /version 99/);
});

test("the TS contract and the Python reader agree on the analyser version", () => {
  const source = readFileSync(path.join(REPO, "lib/qa/song_reader.py"), "utf8");
  const match = /^READER_VERSION = (\d+)$/m.exec(source);
  assert.ok(match, "song_reader.py must declare READER_VERSION");
  assert.equal(Number(match[1]), SONG_READER_ANALYSER_VERSION,
    "a reader that changed what it measures without the cockpit knowing would be trusted as current");
});

/* ------------------------------------------------------------- overrides -- */

test("the effective map is the reading when there are no overrides", () => {
  const effective = effectiveSongReading(song({ reading: reading() }));
  assert.deepEqual(effective.sections.map((s) => [s.start, s.end, s.bars, s.origin]), [
    [0, 16.25, 8.13, "measured"], [16.25, 32.25, 8, "measured"], [32.25, 36.25, 2, "measured"],
    [36.25, 64.25, 14, "measured"],
  ]);
  assert.equal(effective.bpm, 120);
  assert.equal(effective.tempoChosenBy, "reading");
  assert.equal(effective.sections[1].suggestedLabel, "Verse 1");
  assert.equal(effective.sections[1].label, null, "a tag suggestion is not a name the artist gave");
});

test("moves, splits, merges and labels apply in seconds and snap to bar lines", () => {
  const effective = effectiveSongReading(song({
    reading: reading(),
    readingOverrides: overrides({
      merges: [32.4],                        // the 2-bar stop at 32.25 goes…
      moves: [{ from: 36.0, to: 38.9 }],     // …the boundary at 36.25 moves to the bar at 38.25
      splits: [49.1],                        // a new boundary on the bar at 48.25
      labels: [{ at: 50, name: "Drop" }],
    }),
  }));
  assert.deepEqual(effective.sections.map((s) => [s.start, s.end]), [
    [0, 16.25], [16.25, 38.25], [38.25, 48.25], [48.25, 64.25],
  ]);
  assert.deepEqual(effective.sections.map((s) => s.origin), ["measured", "artist", "artist", "artist"]);
  assert.equal(effective.sections[3].label, "Drop");
  assert.equal(effective.sections[2].confidence, 1, "a boundary the artist placed is not in doubt");
  assert.deepEqual(effective.unapplied, []);
  /* Layers stay measurements: the merged section mostly covers the drums section. */
  assert.deepEqual(effective.sections[1].layers, { drums: true, lowHits: true, sub: false });
});

test("an override that no longer finds its boundary is reported, not thrown", () => {
  const effective = effectiveSongReading(song({
    reading: reading(),
    readingOverrides: overrides({ merges: [25], moves: [{ from: 5, to: 7 }] }),
  }));
  assert.equal(effective.sections.length, 4, "nothing moved");
  assert.equal(effective.unapplied.length, 2);
  assert.match(effective.unapplied[0], /no boundary within a bar of 25\.00/);
});

test("overrides made against OTHER AUDIO are stale and not applied", () => {
  const effective = effectiveSongReading(song({
    reading: reading(),
    readingOverrides: overrides({ forSha256: "b".repeat(64), merges: [32.25], labels: [{ at: 1, name: "Intro" }] }),
  }));
  assert.equal(effective.overridesStale, true);
  assert.equal(effective.sections.length, 4);
  assert.equal(effective.sections[0].label, null);
});

test("the octave and the downbeat are the artist's to choose, and move the bars", () => {
  const doubled = effectiveSongReading(song({ reading: reading(), readingOverrides: overrides({ tempoBpm: 240 }) }));
  assert.equal(doubled.bpm, 240);
  assert.equal(doubled.tempoChosenBy, "artist");
  assert.equal(doubled.beats.length, reading().beats.length * 2 - 1, "a midpoint between every two beats");
  assert.ok(Math.abs(doubled.barSeconds - 1) < 1e-9, "four beats at 240 BPM is a one-second bar");
  assert.equal(doubled.sections[3].bars, 28, "the same 28 s now counts 28 bars");

  const shifted = effectiveSongReading(song({ reading: reading(), readingOverrides: overrides({ downbeatShiftBeats: 1 }) }));
  assert.equal(shifted.bars[0], 0.75, "one is now the second beat");
  assert.deepEqual(readingBeatTimes(song({ reading: reading(), readingOverrides: overrides({ downbeatShiftBeats: 1 }) }), 4).slice(0, 2),
    [0.75, 2.75], "every 4 beats is every BAR, counted from the chosen downbeat");
});

test("override validation refuses what it cannot apply, and says why", () => {
  const record = reading();
  const refuse = (input, pattern) => {
    const result = validateSongReadingOverrides(input, record, READ_AT);
    assert.equal(result.ok, false, JSON.stringify(input));
    assert.match(result.reason, pattern);
  };
  refuse(null, /object/);
  refuse({ colour: "red" }, /Unknown override "colour"/);
  refuse({ tempoBpm: 150 }, /one of the measured octaves: 60\.00, 120\.00, 240\.00/);
  refuse({ downbeatShiftBeats: 4 }, /-3 to 3/);
  refuse({ downbeatShiftBeats: 1.5 }, /whole number/);
  refuse({ moves: [{ from: 10, to: 99 }] }, /inside the song/);
  refuse({ splits: [0] }, /inside the song/);
  refuse({ merges: "32" }, /list of times/);
  refuse({ labels: [{ at: 5, name: "  " }] }, /name of 1-80/);
  refuse({ locked: "yes" }, /true or false/);

  const ok = validateSongReadingOverrides({ tempoBpm: 60.3, splits: [20], labels: [{ at: 1, name: " Intro " }], locked: false }, record, READ_AT);
  assert.equal(ok.ok, true);
  assert.equal(ok.overrides.forSha256, IDENTITY.sha256, "overrides are bound to the audio they were made against");
  assert.deepEqual(ok.overrides.labels, [{ at: 1, name: "Intro" }]);
});

/* ----------------------------------------------------------- beat source -- */

const bed = (extra) => ({ song: song(extra), voiceover: undefined, targetDurationSeconds: 64.25 });
const MEASURED = {
  version: 1, times: [0.3, 0.8, 1.3, 1.8, 2.3], bpm: 120, steady: true, constantGridWorstErrorSeconds: 0.01,
  confidence: 4, trackedFrom: "full mix", measuredAt: READ_AT,
};
const TYPED = { version: 1, bpm: 100, offsetSeconds: 0 };

test("BEAT SOURCE ABSENT KEEPS TODAY'S PRECEDENCE, even with a reading on the song", () => {
  /*
   * The guard this whole slice rests on (R16): every project written before
   * the Song Reader has no `beatSource`, and must cut exactly as it did. A
   * reading must not quietly become the grid because it exists.
   */
  const withAll = bed({ beatGrid: TYPED, measuredBeats: MEASURED, reading: reading() });
  assert.deepEqual(projectBeatTimes(withAll), MEASURED.times, "measured must still win with beatSource absent");
  assert.equal(projectSongBeatSource(withAll.song), "measured");

  const typedAndReading = bed({ beatGrid: TYPED, reading: reading() });
  const typed = projectBeatTimes(typedAndReading);
  assert.equal(typed[0], 0);
  assert.ok(Math.abs(typed[1] - 0.6) < 1e-9, "the typed 100 BPM grid, not the reading's 120");
  assert.equal(projectSongBeatSource(typedAndReading.song), "typed");

  assert.deepEqual(projectBeatTimes(bed({ reading: reading() })), [],
    "a reading alone is not a beat source until the artist names it");
});

test("a named beat source is followed, and falls back to the default when it has no beats", () => {
  const record = reading();
  const all = { beatGrid: TYPED, measuredBeats: MEASURED, reading: record };
  assert.deepEqual(projectBeatTimes(bed({ ...all, beatSource: "reading" })), record.beats);
  assert.equal(projectSongBeatSource(bed({ ...all, beatSource: "reading" }).song), "reading");
  assert.ok(Math.abs(projectBeatTimes(bed({ ...all, beatSource: "typed" }))[1] - 0.6) < 1e-9,
    "typed must beat a measurement when the artist says so");
  assert.deepEqual(projectBeatTimes(bed({ ...all, beatSource: "measured" })), MEASURED.times);

  /* Named but empty: the default rule, not an empty cut. */
  assert.deepEqual(projectBeatTimes(bed({ beatGrid: TYPED, measuredBeats: MEASURED, beatSource: "reading" })), MEASURED.times);
  assert.equal(projectSongBeatSource(bed({ beatGrid: TYPED, measuredBeats: MEASURED, beatSource: "reading" }).song), "measured");
  /* And junk in the field is the same as absent. */
  assert.deepEqual(projectBeatTimes(bed({ ...all, beatSource: "vibes" })), MEASURED.times);
  /* The reading's beats follow the artist's octave. */
  const doubled = projectBeatTimes(bed({ ...all, beatSource: "reading", readingOverrides: overrides({ tempoBpm: 240 }) }));
  assert.equal(doubled.length, record.beats.length * 2 - 1);
});

/* ------------------------------------------------------------ instrument -- */

test("THE READER PASSES ITS OWN SELF-TEST, or none of the above means anything", () => {
  /*
   * Everything above is bookkeeping on numbers `song_reader.py` supplies. It
   * builds songs whose answers are known and checks: the octave (a two-step
   * at 172 and at 188 BPM against their half-time, a pop groove at 100 and a
   * four-on-the-floor at 86 against their doubles, a tag BPM choosing among
   * measured octaves); every boundary to within HALF a bar; a two-bar sub
   * stop kept as its own section; a stop to ghost hats that only the drums'
   * surroundings can see; a timbre-only change found by novelty; fusion being
   * monotone; the downbeat after a one-beat pickup; energy rank; the key of an
   * F#-minor progression, exactly; a tempo ramp under loud off-beat open hats
   * whose beats must land on the kicks, with its bars still counted after a
   * drumless gap; tag alignment in order; headers against notes; ffmpeg's
   * escaping; and ID3v2.4 synchsafe sizes with a COMM frame before the lyrics.
   * Each of those was broken on purpose in a scratch copy (a mutation per
   * guard) and the self-test failed; what it does NOT hold is listed in the
   * reader's report, not here.
   *
   * Skipped rather than failed where the audio venv is absent, exactly as the
   * beat tracker's self-test is (`measured-beats-reach-the-cut.test.mjs`): a
   * host fact, not a defect. It is NOT skipped where the venv exists.
   */
  const bin = process.env.COCKPIT_PYTHON
    ?? path.join(process.env.HOME ?? "", "cockpit-audio-venv", "bin", "python");
  let out;
  try {
    out = execFileSync(bin, [path.join(REPO, "lib/qa/song_reader.py"), "--selftest"],
      { encoding: "utf8", timeout: 600_000, env: { ...process.env, CUDA_VISIBLE_DEVICES: "" } });
  } catch (error) {
    if (error?.code === "ENOENT") {
      console.log("    (no cockpit audio venv on this host; song reader self-test not run)");
      return;
    }
    assert.fail(`song_reader.py self-test failed:\n${error.stdout ?? ""}${error.stderr ?? ""}`);
  }
  const result = JSON.parse(out);
  assert.equal(result.ok, true, `song reader self-test failures: ${JSON.stringify(result.failures)}`);
  assert.ok(result.checks >= 39, `expected at least 39 checks, got ${result.checks}`);
});
