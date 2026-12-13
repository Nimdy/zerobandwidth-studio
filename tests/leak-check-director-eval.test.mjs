/**
 * THE LEAK CHECK, HELD TO THE INSTALL'S OWN LIBRARY AND TO THE DIRECTOR EVALUATION (2026-11-23).
 *
 * The leak check (`leak-check.ts`; NO BLEED 3, owner 2026-09-24; design §4.7 B4) excuses a run that is in this piece's
 * own words or the library's (`libraryWordTexts`, #205). Since the evaluation it also excuses a run that leaves one of
 * their words out (`LEAK_OWN_GAP`): Stone Farmhouse v1's facet was gated against take 5 for the library's own
 * "damp earth scattered cherry blossom" (eval defect #15, turn P6). Excusing more must not excuse a borrowed sentence.
 * The stage kit measures every pass with the whole library as `own`, so every recorded leak is measured that way here.
 *
 * `fixtures/director-eval-leak-texts.json` was read by GET from the Spark on 2026-11-23 and copied as it was:
 *   - the library: every location's name, description and world look, and every character's name and description, as
 *     `libraryWordTexts` reads them;
 *   - Four Seasons takes 4 and 5: their panels' sketch prompts, as `otherProjectLeakSources` reads them;
 *   - the evaluation's own words, and version 1 of its Film look and its three Film places, with the findings each
 *     stored.
 *
 * Break-tested on the Spark, one mutation at a time, each restored before the next:
 *   - `LEAK_OWN_GAP = 0` (and main's leak-check.ts) fails the evaluation test and film-shot-false-blocks test 5: Stone
 *     Farmhouse's facet is gated again.
 *   - `LEAK_OWN_GAP = 2`, or 8, fails film-shot-false-blocks test 5: two words left out is read as the library's.
 *   - `own` left empty in `leakIndex` fails the evaluation test, test 5 and director-no-bleed's two library tests.
 *   - the other pieces' runs read with a word left out as well fails the evaluation test and test 5.
 *   - the own side read with this piece's names left in (`ownNgrams` without the vocabulary) fails test 5 on the gate
 *     sentence (the review of 2026-11-23; before it, no test noticed).
 *   - another piece's texts added to `own` in the stage kit fails director-no-bleed's two NO BLEED 3 leak tests.
 * The recorded leaks below fire at every one of those gaps, so they say what a change must keep, not where the gap is.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lookAnswer } from "./director-planner-stub.mjs";

const { LEAK_NGRAM, contentNgrams, leakFindings, leakIndex, leakVocabulary } = await import("@/lib/projects/planning/leak-check");
const { lookProseFields, parseLookV1 } = await import("@/lib/projects/planning/look-types");
const { exemplarTexts, SPECTACLE_PITCH } = await import("@/lib/projects/planning/prompts/exemplar");
const { filmPlaceStage } = await import("@/lib/projects/planning/stages/film-design");
const { filmLookStageDefinition } = await import("@/lib/projects/planning/stages/film-look");

const { library, boards, evaluation } = JSON.parse(readFileSync(new URL("./fixtures/director-eval-leak-texts.json", import.meta.url), "utf8"));
const written = (text) => typeof text === "string" && text.trim().length > 0;
/* What `libraryWordTexts` holds. */
const LIBRARY = [
  ...library.locations.flatMap((row) => [row.name, row.description, row.worldLook ?? ""]),
  ...library.characters.flatMap((row) => [row.name, row.description]),
].filter(written);
/* What `otherProjectLeakSources` makes of a board, label included. */
const board = (row, texts = row.sketchPrompts) => ({ label: `project "${row.name}" (${row.projectId.slice(0, 8)}) storyboard panels`, kind: "project", texts });
const [take4, take5] = boards;
const leaksOf = (fields, index) => leakFindings(fields, index).map((row) => [row.path, row.code, row.match]);

test("the evaluation's three leak gates, measured again on what they read: the rule before stores all three, and now only the two borrowed runs gate", () => {
  assert.deepEqual([take4.name, take5.name], ["Bandwidth: Four Seasons (take 4)", "Bandwidth: Four Seasons (take 5)"]);
  const own = [evaluation.treatment, evaluation.brief, ...LIBRARY].filter(written);
  const index = leakIndex([board(take4), board(take5)], { own });
  /* The rule before this change, rebuilt from the module's exports: the own side's runs exact, like the other pieces'. */
  const before = { ...index, own: new Set(own.flatMap((text) => [...contentNgrams(text, LEAK_NGRAM, index.vocabulary)])) };
  const drafts = [
    ["film.look", filmLookStageDefinition.leakFields(evaluation.look.content), evaluation.look.findings],
    ...Object.entries(evaluation.places).map(([key, row]) => [`film.design.place:${key}`, filmPlaceStage.leakFields(row.content), row.findings]),
  ];
  const measured = (measure) => drafts.flatMap(([artifact, fields]) => leakFindings(fields, measure).map((row) => [artifact, row.path, row.code, row.source, row.match]));
  const stored = drafts.flatMap(([artifact, , findings]) => findings.filter((row) => row.code.startsWith("LEAK")).map((row) => [artifact, row.path, row.code, row.source, row.match]));
  assert.equal(stored.length, 3, "the look's pitch C, Lake Jetty and Stone Farmhouse each stored one");
  assert.deepEqual(measured(before), stored, "measured as before, the drafts give exactly the findings they stored");
  assert.deepEqual(measured(index), [
    ["film.look", "pitches[2].keyFrames[1].words", "LEAK-PROJECT", board(take4).label, "narrow dirt path cuts through"],
    ["film.design.place:lake-jetty", "paragraph", "LEAK-PROJECT", board(take4).label, "weathered wooden platform extending still"],
  ], "only Stone Farmhouse's facet, the library's own sentence, clears");
});

test("the evaluation's undisputed leaks still fire with every library text as this piece's own (fix plan C1, test (d))", () => {
  const lakeJetty = [{ path: "paragraph", text: evaluation.places["lake-jetty"].content.paragraph }];
  assert.deepEqual(leaksOf(lakeJetty, leakIndex([board(take4, [take4.sketchPrompts[13]])], { own: LIBRARY })),
    [["paragraph", "LEAK-PROJECT", "weathered wooden platform extending still"]], "Lake Jetty v1 against take 4's panel 13");
  const pitchC = [{ path: "pitches[2].keyFrames[1].words", text: evaluation.look.content.pitches[2].keyFrames[1].words }];
  assert.deepEqual(leaksOf(pitchC, leakIndex([board(take4, [take4.sketchPrompts[16]])], { own: LIBRARY })),
    [["pitches[2].keyFrames[1].words", "LEAK-PROJECT", "narrow dirt path cuts through"]], "the look's pitch C against take 4's panel 16");
});

/*
 * Every leak the check was built for or kept through a fix, with the install's whole library as `own`. The texts are the
 * ones their own tests use; each test still holds its own rule.
 */
test("every recorded leak still fires with the install's whole library as this piece's own", () => {
  const take6and5 = [
    { label: 'project "Bandwidth: Four Seasons (take 6)" storyboard panels', kind: "project", texts: [
      "She stands at the heavy wooden door, looking out toward the wooden gate. Weathered blocks form the walls, their gray surfaces textured by time and exposure.",
      "She walks from the weathered stone step toward the wooden gate. Weathered blocks form the walls, their gray surfaces textured by time and exposure.",
    ] },
    { label: 'project "Bandwidth: Four Seasons (take 5)" storyboard panels', kind: "project", texts: [
      "She moves from the heavy timber entrance toward the wooden gate. Dawn light spills across a meadow of wildflowers, catching on damp earth scattered with cherry blossom petals.",
    ] },
  ];
  const take7Names = leakVocabulary(["heavy wooden door", "wooden gate", "weathered stone step", "single iron lantern", "wooden bench"]);
  const take3 = [{ label: "project 'take 3' storyboard panels", kind: "project", texts: ["She walks from the heavy wooden door toward the wooden gate, the old slate roofs quiet."] }];
  const field = (text, path = "f") => [{ path, text }];
  const cases = [
    /* film-shot-false-blocks test 4 (#250): take 7's three gates, measured with the names in the run. */
    ["take 7, door (#250)", take6and5, undefined, field("She stands at the heavy wooden door, looking toward the wooden gate as dawn light spills across the damp earth."),
      ["stands heavy wooden door wooden", "wooden gate dawn spills across"]],
    ["take 7, step (#250)", take6and5, undefined, field("She walks from the weathered stone step toward the wooden gate, her movements deliberate against the damp earth."),
      ["walks weathered stone step wooden"]],
    /* film-shot-false-blocks test 4 (#250): take 6's own sentence about the walls, with take 7's names left out. */
    ["take 6's walls (#250)", take6and5, take7Names, field("At the wooden gate, weathered blocks form the walls, their gray surfaces textured by time."), ["blocks form walls gray surfaces"]],
    /* film-shot-false-blocks test 3 (#229). */
    ["take 3's roofs (#229)", take3, leakVocabulary(["heavy wooden door", "wooden gate", "stone lantern"]), field("Beyond the wooden gate she walks, the old slate roofs quiet."), ["walks old slate roofs quiet"]],
    /* director-no-bleed "a library place's own words are shared material" (#205). */
    ["the orchard (#205)", [{ label: 'project "Take three" storyboard panels', kind: "project",
      texts: ["She stands before a weathered stone farmhouse with a heavy wooden door beneath climbing ivy, and the orchard burns copper in the dusk wind."] }],
    undefined, field("The orchard burns copper in the dusk wind."), ["orchard burns copper dusk wind"]],
    /* film-shot-false-blocks test 5: take 5's own writing, no library text holds "timber". */
    ["take 5's timber (C1)", take6and5.slice(1), undefined, field("She moves from the heavy timber entrance toward the wooden gate."), ["moves heavy timber entrance wooden"]],
    /* director-planning-checks: the leak whose retake note names no other piece. */
    ["the quarry", [{ label: 'project "Other" (12345678) design.place:x', kind: "project", texts: ["granite quarry terraces under humming winches and dust"] }],
      undefined, field("The granite quarry terraces under humming winches and dust at noon."), ["granite quarry terraces humming winches"]],
  ];
  for (const [name, sources, vocabulary, fields, matches] of cases) {
    const found = leakFindings(fields, leakIndex(sources, { own: LIBRARY, vocabulary }));
    assert.deepEqual(found.map((row) => row.match), matches, name);
    assert.ok(found.every((row) => row.code === "LEAK-PROJECT" && row.severity === "gate"), name);
  }

  /* NO BLEED 3 (director-no-bleed): B's look copies A's accepted pitch C. */
  const copied = parseLookV1(lookAnswer()).value;
  const pitchC = copied.pitches.find((pitch) => pitch.letter === "C");
  const aLook = [{ label: 'project "A" (aaaaaaaa) look (pitch C)', kind: "project", texts: lookProseFields({ version: 1, pitches: [pitchC], chosen: "C" }).map((row) => row.text) }];
  const bOwn = ["A night ferry crosses a black lake with one lantern lit. The ferryman counts the stars reflected in the oars.", ...LIBRARY];
  const copiedLeaks = leakFindings(lookProseFields(copied), leakIndex(aLook, { own: bOwn }));
  assert.ok(copiedLeaks.some((row) => row.code === "LEAK-PROJECT" && row.source.includes("look (pitch C)")), "the copied look still leaks A's pitch C");

  /* NO BLEED 3 (director-no-bleed) and the spectacle pole (director-spectacle-asks): an answer repeating the prompt's examples. */
  const examples = [{ label: "the examples", kind: "exemplar", texts: exemplarTexts() }];
  for (const text of ["held breath before weather: one bowed note, a hiss on glass", SPECTACLE_PITCH.setPieces[1].change]) {
    assert.deepEqual(leakFindings(field(text), leakIndex(examples, { own: LIBRARY })).map((row) => row.code), ["LEAK-EXEMPLAR"], text);
  }
});
