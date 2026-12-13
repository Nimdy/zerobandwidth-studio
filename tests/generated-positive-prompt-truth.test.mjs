import { test } from "node:test";
import assert from "node:assert/strict";

import { parseStoryboard } from "@/lib/projects/storyboard";
import { LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";


const block = (range, line) => parseStoryboard(`
## ${range} — Crossing
${line}
Camera: slow lateral track
Mood: restrained tension
`);

test("Markdown storyboard prompts keep semantic progression without negative or split bookkeeping", () => {
  /*
   * A 45s block still needs three takes -- the model horizon forces that -- so
   * the three-phase progression is still what the importer must produce. This
   * used a 0:00-0:25 block, which split three ways only because the importer
   * chopped at the retired 10s `MAX_SCENE_SECONDS`.
   */
  const parsed = block("0:00–0:45", "She crosses the rain-soaked platform while the station lights pulse behind her.");

  assert.equal(parsed.shots.length, 3);
  assert.match(parsed.shots[0].prompt, /opening beat, settling into the moment/i);
  assert.match(parsed.shots[1].prompt, /mid beat, motion building/i);
  assert.match(parsed.shots[2].prompt, /final beat, resolving/i);
  for (const shot of parsed.shots) {
    assert.doesNotMatch(shot.prompt, /\bno (?:text|captions?|watermarks?|logos?)\b/i);
    assert.doesNotMatch(shot.prompt, /\(part \d+ of \d+\)/i);
  }
});

test("the importer splits an authored block only when the take ceiling forces it", () => {
  /*
   * The importer and the Scene Builder now share one ceiling, so the same song
   * described two ways produces the same shots. Before 2026-08-26 this importer
   * cut at 10s while the planner cut at 8, and neither matched the other.
   */
  assert.equal(block("0:00–0:16", "One held moment on the platform.").shots.length, 1,
    "a 16s block is ONE take -- what the producer wrote is what they get");
  assert.equal(block("0:00–0:25", "She crosses the platform.").shots.length, 2,
    "25s needs two takes, not the three the 10s cap used to make");
  assert.equal(block("0:00–0:45", "She crosses the platform.").shots.length, 3);

  // A single take carries no split bookkeeping at all: no suffix, no phase cue.
  const [only] = block("0:00–0:16", "One held moment on the platform.").shots;
  assert.doesNotMatch(only.label, /\(\d+\/\d+\)/, "an unsplit block must not be labelled as a part");
  assert.doesNotMatch(only.prompt, /opening beat|mid beat|final beat/i,
    "a phase cue is variation between parts; with no parts there is nothing to vary");
});

test("the song-storyboard Direction source stays parseable after its producer is gone", async () => {
  /*
   * Three tests here drove `buildScenesFromSong` and asserted the shape of the
   * Direction Intent it produced — positive-only prompt policy, and a
   * `direction.source` of "song-storyboard" carrying camera text as PLANNING
   * intent rather than a render binding. That builder was deleted on 2026-08-18
   * with the project music feature.
   *
   * The enum member must outlive it. `ShotDirectionV1.source` is a PERSISTED
   * union, so a Shot planned before today still carries "song-storyboard" on
   * disk, and a parser that rejected it would make that Shot unreadable. This is
   * the same rule that kept `chainSegmentStates` and `attached_project_id` alive
   * through their own features' deletion: readers outlive writers.
   */
  const { readShotDirectionV1 } = await import("@/lib/projects/shot-direction");
  const stored = {
    version: 1,
    source: "song-storyboard",
    beats: [{
      id: "beat-1",
      order: 1,
      timing: { basis: "shot-fraction", start: 0, end: 1 },
      actionText: "",
      cameraText: "push-in",
      moodText: "restrained tension",
    }],
  };
  const parsed = readShotDirectionV1(stored);
  assert.ok(parsed, "a Shot planned by the deleted builder must still parse");
  assert.equal(parsed.source, "song-storyboard");
  assert.equal(parsed.beats[0].cameraText, "push-in");
});

/*
 * A PRODUCER'S STORYBOARD TABLE.
 *
 * `public/sample-storypack/Producer-Storyboard.md` is a real production manifest
 * -- eleven tracks, 132 timed and named shots, each with its own visual-action
 * and animation-motion columns. It parsed to ZERO shots and said nothing,
 * because the importer knew only the heading form.
 *
 * Driven against that actual file rather than a fixture invented here: a fixture
 * would only prove the parser agrees with the shape I imagined for it.
 */
test("a real producer storyboard table becomes shots, with the two prompts kept apart", async () => {
  const fs = await import("node:fs/promises");
  const text = await fs.readFile(
    new URL("../public/sample-storypack/Producer-Storyboard.md", import.meta.url), "utf8");
  const parsed = parseStoryboard(text);

  assert.ok(parsed.shots.length > 0, "the table form must produce shots");
  assert.equal(parsed.shots[0].start, 0, "the first shot starts where the table says");
  assert.equal(parsed.shots.at(-1).end, 334, "and the last ends at the track's runtime");

  const first = parsed.shots[0];
  assert.match(first.label, /BEFORE EXISTENCE/, "the producer's own shot name is the label");
  assert.match(first.prompt, /No horizon, ground, direction, or identity/,
    "the Visual action column is the KEYFRAME text");
  assert.match(first.motionPrompt, /Sub-bass pressure expands the particle field/,
    "the Animation motion column is the CLIP text");
  assert.notEqual(first.prompt, first.motionPrompt,
    "the two columns must not collapse into one prompt -- that is the whole point of reading them");
  assert.match(first.camera, /Imperceptible drift/, "Camera is planning direction, kept off the prompt");
  assert.doesNotMatch(first.prompt, /Imperceptible drift/);

  // Every row is 28s, over the measured-safe take, so each becomes two.
  assert.ok(
    parsed.shots.every((shot) => shot.end - shot.start <= LTX25_MEASURED_SAFE_SECONDS + 0.001),
    "no imported shot may exceed the measured-safe take",
  );

  // ELEVEN tracks in one file, and each is its own song. Importing them end to
  // end would lay eleven runtimes over one timeline, so one is read and the rest
  // are reported rather than silently flattened or silently dropped.
  const tableWarning = parsed.warnings.find((text) => /storyboard tables/.test(text));
  assert.ok(tableWarning, `expected the multi-table warning, got ${JSON.stringify(parsed.warnings)}`);
  assert.match(tableWarning, /11 storyboard tables/);
  assert.match(tableWarning, /only the first was imported/i);
  /*
   * This asserted `warnings.length === 1` until the peopled-but-uncast warning
   * was added, which this document legitimately triggers -- it is parsed with no
   * character library, so every row with a person in it is uncast. Asserting the
   * whole array made an unrelated new warning look like a regression in table
   * parsing. AGENTS.md rule 8: assert what MUST be present, not what must be
   * absent.
   */
});

test("the importer is never quietly empty", () => {
  const nothing = parseStoryboard("Just some prose about a film. No times anywhere.");
  assert.equal(nothing.shots.length, 0);
  assert.equal(nothing.warnings.length, 1, "text in, no shots out, must say why");
  assert.match(nothing.warnings[0], /No shots were read/);
  // The advice names BOTH shapes it tried, or a producer with a table is told to
  // go and write headings.
  assert.match(nothing.warnings[0], /## 0:00-0:25/);
  assert.match(nothing.warnings[0], /table with a time column/);

  /*
   * A clean import raises no PARSE warning.
   *
   * This asserted `deepEqual(warnings, [])` and the sentence above it said "a
   * clean import warns about nothing". Both were true only while the parser had
   * nothing to say about cast: "She crosses the platform" reads as a person, and
   * parsed against no library it is a peopled shot with an empty cast, which is
   * now reported. The row parses perfectly -- what the warning is about is the
   * LIBRARY, not the document -- so the assertion narrows to the parse rather
   * than being satisfied by editing the fixture until it falls silent.
   */
  const clean = parseStoryboard(`
## 0:00–0:12 — Crossing
She crosses the platform.
Camera: slow lateral track
`);
  assert.equal(clean.shots.length, 1);
  assert.equal(
    clean.warnings.find((text) => /No shots were read|storyboard tables/.test(text)),
    undefined,
    "a document that parses cleanly must raise no parse warning",
  );
  assert.equal(clean.shots[0].motionPrompt, null,
    "the heading form has one body of prose, so the clip text falls back rather than duplicating");
});

test("a table is read only when the heading form found nothing", () => {
  /*
   * A document using headings for its timeline and a table for a legend or a
   * cast list must not gain shots from the table. Headings win; the table is the
   * fallback shape, not a second source.
   */
  const both = parseStoryboard(`
## 0:00–0:12 — Crossing
She crosses the platform.
Camera: slow lateral track

| Character | Time | Visual action |
| --- | --- | --- |
| Zero | 0:00–0:10 | a legend row that is not a shot |
`);
  assert.equal(both.shots.length, 1, "the heading timeline is the only timeline");
  assert.match(both.shots[0].label, /Crossing/);
});

test("column names are matched, not positions", () => {
  // Somebody else's table: different order, extra columns, different wording.
  const parsed = parseStoryboard(`
| Panel | Camera | When | Motion | Notes | Visual |
| --- | --- | --- | --- | --- | --- |
| The Pier | locked wide | 0:00–0:10 | gulls cross the frame | ignore me | a wet pier at dawn |
`);
  assert.equal(parsed.shots.length, 1);
  assert.equal(parsed.shots[0].label, "The Pier");
  assert.match(parsed.shots[0].prompt, /a wet pier at dawn/);
  assert.match(parsed.shots[0].motionPrompt, /gulls cross the frame/);
  assert.match(parsed.shots[0].camera, /locked wide/);
  assert.doesNotMatch(parsed.shots[0].prompt, /ignore me/);

  // A table with no time column is not a storyboard and must not become shots.
  const notAStoryboard = parseStoryboard(`
| Character | Colour |
| --- | --- |
| Zero | cyan |
| Bandwidth | violet |
`);
  assert.equal(notAStoryboard.shots.length, 0);
  assert.match(notAStoryboard.warnings[0], /No shots were read/);
});

/*
 * NAMING BEATS GUESSING.
 *
 * The importer answered only "is somebody in this shot" -- a pronoun regex over
 * the prose -- and on a real storyboard it was wrong in both directions:
 * "Geometric pressure crystallizes Zero's masculine wisp form" read as NOBODY,
 * while "a center before a body" read as somebody. And a boolean cannot say WHO,
 * so 24 imported shots arrived uncast and a producer bound them by hand.
 */
const CODING_REALITY_CAST = [
  { id: "char-zero", name: "Zero" },
  { id: "char-bandwidth", name: "Bandwidth" },
];

async function codingReality(options) {
  const fs = await import("node:fs/promises");
  const text = await fs.readFile(
    new URL("../public/sample-storypack/Producer-Storyboard.md", import.meta.url), "utf8");
  return parseStoryboard(text, options);
}

test("a storyboard that names its characters casts them from the library", async () => {
  const parsed = await codingReality({ characters: CODING_REALITY_CAST });
  const byLabel = (name) => parsed.shots.find((s) => s.label.startsWith(name));

  assert.deepEqual(byLabel("THE FIRST CORE").castMemberIds, ["char-zero"]);
  assert.deepEqual(byLabel("THE DISPERSED CURRENT").castMemberIds, ["char-bandwidth"]);

  // The POSSESSIVE case, which is how a storyboard usually names somebody.
  // `clean()` strips the apostrophe, so "Zero's wisp form" arrives as "Zeros";
  // before that was handled this shot -- which is ABOUT Zero -- cast nobody.
  assert.deepEqual(byLabel("COMPRESSION").castMemberIds, ["char-zero"]);

  // Two in one shot, in the order the document introduces them. This is exactly
  // what the two-character conditioned keyframe Recipe exists for (#69).
  assert.deepEqual(byLabel("DISTANT RECOGNITION").castMemberIds, ["char-zero", "char-bandwidth"]);

  // Naming somebody settles `featuresCharacter` without consulting the regex.
  assert.ok(byLabel("COMPRESSION").featuresCharacter);

  // And a shot that names NOBODY casts nobody. "They move toward one another"
  // is pronouns; a name matcher must not guess who "they" are.
  assert.deepEqual(byLabel("CAUTIOUS APPROACH").castMemberIds, []);
  assert.deepEqual(byLabel("BEFORE EXISTENCE").castMemberIds, []);
});

test("with no library, nothing is cast and the old prose heuristic still answers", async () => {
  const parsed = await codingReality({});
  assert.ok(parsed.shots.every((shot) => shot.castMemberIds.length === 0),
    "a project whose library holds nobody must cast nobody");
  assert.ok(parsed.shots.some((shot) => shot.featuresCharacter),
    "the prose fallback still reports that people are present");
});

test("the matcher is conservative about what counts as a name", async () => {
  const { storyboardCastMatches } = await import("@/lib/projects/storyboard");
  const cast = [{ id: "zero", name: "Zero" }, { id: "jo", name: "Jo" }];

  assert.deepEqual(storyboardCastMatches("Zero steps forward.", cast), ["zero"]);
  assert.deepEqual(storyboardCastMatches("zero steps forward.", cast), ["zero"],
    "a storyboard shouts its shot names, so matching is case-insensitive");
  assert.deepEqual(storyboardCastMatches("Zeros hand opens.", cast), ["zero"],
    "the possessive, with the apostrophe already stripped");
  assert.deepEqual(storyboardCastMatches("The counter was zeroed out.", cast), [],
    "a name must not fire inside a longer word");
  assert.deepEqual(storyboardCastMatches("Jo walks in. Jo turns.", cast), [],
    "names under three characters are skipped; they would match half a document");

  // Longest first: a library holding both must credit the specific one ONCE.
  const nested = [{ id: "z", name: "Zero" }, { id: "zb", name: "Zero Bandwidth" }];
  assert.deepEqual(storyboardCastMatches("Zero Bandwidth arrives.", nested), ["zb"]);

  // Order of the RESULT is order of first appearance, not library order.
  const two = [{ id: "a", name: "Bandwidth" }, { id: "b", name: "Zero" }];
  assert.deepEqual(storyboardCastMatches("Zero sees Bandwidth.", two), ["b", "a"]);
  assert.deepEqual(storyboardCastMatches("Bandwidth sees Zero.", two), ["a", "b"]);
});
