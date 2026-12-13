/**
 * THE WORD CHECK (issue #241, Tier 1): every word an existing measured check flags, found where it stands.
 *
 * What is held, against the checks themselves rather than a copy of their words:
 *  - a span's code, reason and measured reference are the owning check's, and the span covers the words it quoted;
 *  - it flags exactly what the checks flag on those words: no code they do not raise, and none they raise is dropped;
 *  - a context rule is pinned to the place it meant ("the trough, holding a bowl" is no hand; "she ... holding a
 *    lantern" is), by asking the check again with the other place masked (break: return every occurrence from
 *    placesFlagged, and the HANDS test fails);
 *  - still and motion words are read by their own rules (STILL-CAMERA against MOTION-WORD, the composition advisories
 *    against the motion ones);
 *  - the continuity rules run only when the artist says what they need, and say so when they do not run;
 *  - the shot list's and the continuity's rule tables carry the severity their findings carry;
 *  - POST /api/word-check is a read: it sends nothing to any model or service and refuses a request it cannot read.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";

const { labWordRisks, parseWordCheckRequest, wordCheckSentences, wordCheckOccurrences } = await import("@/lib/projects/word-risks");
const { lintPlanningProse } = await import("@/lib/projects/planning/planning-findings");
const { motionLineForbiddenWord } = await import("@/lib/projects/planning/director-motion");
const { FILM_SHOT_WORD_RULES, filmShotRenderFindings, figureWordIn, stillCameraWordIn, angleWordIn } = await import("@/lib/projects/planning/film-shot-render-checks");
const { CONTINUITY_WORD_RULES, continuityFindings } = await import("@/lib/projects/planning/film-continuity");
const { applyAdvisories, COMPOSITION_RULES, MOTION_PROMPT_RULES } = await import("@/lib/projects/prompt-advisories");
const route = await import("@/app/api/word-check/route");

const at = (report, code) => report.spans.filter((span) => span.code === code);
const texts = (spans) => spans.map((span) => span.text);
const codesAt = (report, words) => report.spans.filter((span) => span.text === words).map((span) => span.code).sort();

let restoreFetch = null;
afterEach(() => { restoreFetch?.(); restoreFetch = null; });

test("each flagged word is marked where it stands, with its check's own code, reason and measured reference", () => {
  const text = "  She kneels by the frozen stream, her reflection in the ice.\n\nA tripod stands in the snow beside a figure.";
  const report = labWordRisks(text, { kind: "still" });
  for (const span of report.spans) assert.equal(text.slice(span.start, span.end), span.text, `${span.code} covers the words it names`);

  const copy = at(report, "COPY");
  assert.deepEqual(texts(copy), ["her reflection"]);
  assert.equal(copy[0].start, text.indexOf("her reflection"));
  const prose = lintPlanningProse([{ path: "s", text: "She kneels by the frozen stream, her reflection in the ice.", renderBound: true }], { artistWords: true }).find((row) => row.code === "COPY");
  assert.equal(copy[0].measuredRef, prose.measuredRef, "the planning check's own reference");
  assert.equal(copy[0].reason, prose.message.replace(/^"s"/, "This sentence"), "the planning check's own words, about this sentence");
  assert.equal(copy[0].source, "planning-findings");
  assert.ok(codesAt(report, "her reflection").includes("transformed-copy"), "the advisory flags the same words");

  const figure = at(report, "FIGURE");
  assert.deepEqual(texts(figure), ["figure"]);
  assert.equal(figure[0].reason, FILM_SHOT_WORD_RULES.FIGURE.reason);
  assert.equal(figure[0].measuredRef, FILM_SHOT_WORD_RULES.FIGURE.measuredRef);
  assert.equal(figure[0].severity, "block");
  const advised = at(report, "figure");
  assert.deepEqual(texts(advised), ["a figure"]);
  assert.equal(advised[0].reason, COMPOSITION_RULES.find((rule) => rule.code === "figure").message);
  assert.equal(advised[0].measuredRef, COMPOSITION_RULES.find((rule) => rule.code === "figure").measuredRef);
  assert.equal(advised[0].severity, "advice", "an advisory never blocks");

  assert.deepEqual(texts(at(report, "STILL-CAMERA")), ["tripod"]);
  assert.ok(codesAt(report, "tripod").includes("W2"), "the board's crew-jargon rule reaches it through the planning probe");
  assert.equal(at(report, "W2").find((span) => span.text === "tripod").source, "board-lint");
});

test("it flags exactly what the checks flag on those words: no code they do not raise, and none they raise dropped", () => {
  const corpus = [
    "She stands by the frozen stream, her reflection in the ice.",
    "A figure waits at the gate, seen from a low angle.",
    "The camera holds on her as she grips the railing.",
    "He walks barefoot, his hands resting on the wooden table.",
    "Rain beads on the glass like tiny stars.",
    "No one is in the frame except the old lighthouse.",
    "The motel sign glows #ff00aa above the road.",
    "A ring of light circles her head as the tripod falls.",
    "A locked-off tripod shot as she breathes and turns slowly toward the window.",
    "The view pushes in toward the lantern held below her chin.",
    "Image 1 shows the woman in a red coat hanging at her side.",
    "She stands still in the field of wheat, at twilight.",
  ];
  for (const kind of ["still", "motion"]) {
    for (const sentence of corpus) {
      const expected = new Set([
        ...lintPlanningProse([{ path: "s", text: sentence, renderBound: true }], { artistWords: true }).map((row) => row.code),
        ...(figureWordIn(sentence) ? ["FIGURE"] : []),
        ...(angleWordIn(sentence) ? ["ANGLE"] : []),
        ...(kind === "still" ? (stillCameraWordIn(sentence) ? ["STILL-CAMERA"] : []) : (motionLineForbiddenWord(sentence) ? ["MOTION-WORD"] : [])),
        ...applyAdvisories(sentence, kind === "still" ? COMPOSITION_RULES : MOTION_PROMPT_RULES).map((advisory) => advisory.code),
        /* The one sentence of the corpus a clip rule reads: a push-in with her in it. */
        ...(kind === "motion" && sentence.startsWith("The view pushes in") ? ["push-in-person"] : []),
      ]);
      const report = labWordRisks(sentence, { kind });
      const found = new Set([...report.spans, ...report.unplaced].map((risk) => risk.code));
      assert.deepEqual([...found].sort(), [...expected].sort(), `${kind}: ${sentence}`);
    }
  }
});

test("a context rule is pinned to the place it meant: the trough holding a bowl is no hand, she holding a lantern is", () => {
  const text = "Beside the door, an old stone trough sits low, holding a bowl of water, and she stands by it holding a lantern.";
  const hands = at(labWordRisks(text, { kind: "still" }), "HANDS");
  assert.deepEqual(hands.map((span) => [span.text, span.start]), [["holding a", text.lastIndexOf("holding a")]]);
  /* And alone, the trough's clause flags nothing: the place is found by the check, not by the words. */
  assert.deepEqual(at(labWordRisks("Beside the door, an old stone trough sits low, holding a bowl of water.", { kind: "still" }), "HANDS"), []);
});

/* The Director evaluation, 2026-11-23: "The scene holds a steady visual rhythm" was gated as a hand. */
test("the scene holding a rhythm is no hand, and her lantern in the same sentence is still marked where it stands", () => {
  const text = "The scene holds a steady rhythm while she holds a lantern.";
  assert.deepEqual(at(labWordRisks(text, { kind: "still" }), "HANDS").map((span) => [span.text, span.start]), [["holds a", text.lastIndexOf("holds a")]]);
});

test("a first-match check is asked again either side of each match, so every place it would flag is marked", () => {
  const text = "The camera drifts past a tripod and a gimbal.";
  assert.deepEqual(texts(at(labWordRisks(text, { kind: "still" }), "STILL-CAMERA")), ["camera", "tripod", "gimbal"]);
  assert.deepEqual(texts(at(labWordRisks(text, { kind: "motion" }), "MOTION-WORD")).sort(), ["camera", "gimbal", "tripod"]);
  assert.deepEqual(texts(at(labWordRisks("A bird's-eye view, then a LOW-ANGLE look.", { kind: "still" }), "ANGLE")), ["bird's-eye", "LOW-ANGLE"]);
});

test("still words and clip words are read by their own rules", () => {
  const text = "The camera pushes in toward the tripod.";
  const still = labWordRisks(text, { kind: "still" });
  const motion = labWordRisks(text, { kind: "motion" });
  assert.ok(codesAt(still, "tripod").includes("STILL-CAMERA") && !codesAt(still, "tripod").includes("MOTION-WORD"));
  assert.ok(codesAt(motion, "tripod").includes("MOTION-WORD") && !codesAt(motion, "tripod").includes("STILL-CAMERA"));
  assert.ok(codesAt(motion, "tripod").includes("camera-equipment"), "the motion advisories name equipment");
  assert.ok(!codesAt(still, "tripod").includes("camera-equipment"), "the composition advisories do not");
  assert.equal(still.kind, "still");
  assert.match(still.ran.join("\n"), /STILL-CAMERA/);
  assert.match(motion.ran.join("\n"), /MOTION-WORD/);
});

test("the continuity rules run only when the artist says what they need, and say so when they do not", () => {
  const text = "She walks up the path in her boots. The old stone gate stands at the meadow's edge. Mossy boulders line the path.";
  const plain = labWordRisks(text, { kind: "still" });
  assert.deepEqual(plain.spans.filter((span) => span.code.startsWith("CONT-") || span.code === "PLACE-DESCRIBED"), []);
  assert.deepEqual(plain.notRun.map((entry) => entry.code).filter((code) => /CONT|PLACE/.test(code)).sort(), ["CONT-FRAME-BODY", "CONT-UNSEEN", "PLACE-DESCRIBED"]);

  const medium = labWordRisks(text, { kind: "still", frame: "medium" });
  assert.deepEqual(texts(at(medium, "CONT-FRAME-BODY")), ["her boots"]);
  assert.equal(at(medium, "CONT-FRAME-BODY")[0].reason, CONTINUITY_WORD_RULES["CONT-FRAME-BODY"].reason);
  assert.deepEqual(at(labWordRisks(text, { kind: "still", frame: "wide" }), "CONT-FRAME-BODY"), [], "a wide still shows the feet anyway");
  assert.deepEqual(at(labWordRisks(text, { kind: "motion", frame: "medium" }), "CONT-FRAME-BODY"), [], "a still's rule");

  const described = labWordRisks(text, { kind: "still", place: { shows: ["stone gate", "path"], someoneInFrame: true } });
  assert.deepEqual(texts(at(described, "PLACE-DESCRIBED")), ["The old stone gate stands at the meadow's edge.", "Mossy boulders line the path."]);
  assert.equal(at(described, "PLACE-DESCRIBED")[0].severity, "gate");
  assert.deepEqual(at(labWordRisks(text, { kind: "still", place: { shows: ["stone gate"], someoneInFrame: false } }), "PLACE-DESCRIBED"), [], "with nobody in the picture, the place is described by its furniture");

  const unseen = labWordRisks(text, { kind: "motion", place: { shows: ["path"], lacks: ["mossy boulders"] } });
  assert.deepEqual(texts(at(unseen, "CONT-UNSEEN")), ["Mossy boulders"]);
  /* The picture's own furniture is masked first: a seen "lamp post" does not name an unseen "post"; "the post" does. */
  const post = "She waits by the lamp post. The post leans into the snow.";
  assert.deepEqual(at(labWordRisks(post, { kind: "still", place: { shows: ["lamp post"], lacks: ["post"] } }), "CONT-UNSEEN").map((span) => span.start), [post.lastIndexOf("post")]);
  const both = "She waits by the lamp post and the post beyond it.";
  assert.deepEqual(at(labWordRisks(both, { kind: "still", place: { shows: ["lamp post"], lacks: ["post"] } }), "CONT-UNSEEN").map((span) => span.start), [both.lastIndexOf("post")]);
});

test("the shot list's and the continuity's rule tables carry the severity, and the matchers the words, their findings carry", () => {
  const material = { places: [{ id: "p", furniture: ["iron railings"] }], props: { props: [] } };
  const proposal = (visual) => ({
    plan: { shots: [{ visual: { placeId: "p", facetId: null, props: [], ...visual, motion: { subject: null, envStems: [], move: "push-in", destination: null, ...visual.motion } } }] },
    preview: { notes: [], shots: [{ stillInstruction: visual.words }] },
  });
  const words = "A figure waits by the tripod, seen at a low angle.";
  const subject = "A figure turns as the camera holds still.";
  const findings = filmShotRenderFindings(proposal({ words, motion: { subject } }), material);
  const byCode = (code, path) => findings.find((row) => row.code === code && row.path.endsWith(path));
  for (const [code, path, match] of [["FIGURE", "visual.words", figureWordIn(words)], ["STILL-CAMERA", "visual.words", stillCameraWordIn(words)], ["ANGLE", "visual.words", angleWordIn(words)], ["MOTION-WORD", "motion.subject", motionLineForbiddenWord(subject)]]) {
    const row = byCode(code, path);
    assert.ok(row, `${code} on ${path}`);
    assert.equal(row.severity, FILM_SHOT_WORD_RULES[code].severity, code);
    assert.equal(row.match, match, `${code} quotes what its matcher returns`);
  }

  const zone = (zoneId) => ({ zone: zoneId, facing: null, holding: null, eyeline: null });
  const scene = { directorSceneId: "s", placeId: "study", locationId: null, timeOfDay: "night", firstSlot: 0, slotCount: 1,
    zones: [{ furniture: "oak desk", x: 0, depth: 1 }], axis: { a: "oak desk", b: "her" }, cameraSide: "near",
    setups: [{ id: "1A", kind: "wide", from: null, toward: "oak desk", facetId: null }], cast: [{ characterId: "her", entry: "oak desk", path: [], exit: null }], unseen: ["mossy boulders"] };
  const still = "The oak desk is cluttered. She stands at the oak desk in her boots past mossy boulders.";
  const plan = { shots: [{ slot: 0, visual: { placeId: "study", frame: { kind: "size", size: "medium" }, props: [], words: still, motion: { subject: null, envStems: [], destination: "oak desk" } },
    continuity: { purpose: "establish", cut: "scene-start", setupId: "1A", cast: [{ characterId: "her", inFrame: true, start: zone("oak desk"), end: zone("oak desk") }] } }] };
  const found = continuityFindings(plan, { version: 1, sceneId: "s", scenes: [scene] }, { placeFurniture: { study: ["oak desk"] } });
  for (const code of ["CONT-FRAME-BODY", "PLACE-DESCRIBED", "CONT-UNSEEN"]) {
    const row = found.find((entry) => entry.code === code);
    assert.ok(row, code);
    assert.equal(row.severity, CONTINUITY_WORD_RULES[code].severity, code);
  }
  const lab = labWordRisks(still, { kind: "still", frame: "medium", place: { shows: ["oak desk"], lacks: ["mossy boulders"], someoneInFrame: true } });
  assert.deepEqual(["CONT-FRAME-BODY", "PLACE-DESCRIBED", "CONT-UNSEEN"].map((code) => texts(at(lab, code))[0]),
    ["her boots", "The oak desk is cluttered.", "mossy boulders"], "the Word check marks what the continuity flags");
});

test("the sentences keep where they stand, and a quoted name is found the way the plain readers read it", () => {
  const text = "  One.\n\nTwo two!  Three";
  assert.deepEqual(wordCheckSentences(text).map((segment) => [segment.text, text.slice(segment.start, segment.end)]), [["One.", "One."], ["Two two!", "Two two!"], ["Three", "Three"]]);
  assert.deepEqual(wordCheckOccurrences("A bird's-eye view", "birds eye"), [{ start: 2, end: 12 }]);
  assert.deepEqual(wordCheckOccurrences("past fallen trunks", "the fallen trunks"), [{ start: 5, end: 18 }]);
  assert.deepEqual(wordCheckOccurrences("the waters", "water"), [{ start: 4, end: 9 }], "whole words first, then anywhere");
  assert.deepEqual(wordCheckOccurrences("water and water", "water").length, 2);
});

test("POST /api/word-check is a read: it answers with the spans, calls no model or service, and refuses what it cannot read", async () => {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => { calls.push(String(url)); throw new Error(`unexpected ${url}`); };
  restoreFetch = () => { globalThis.fetch = original; };
  const post = (body) => route.POST(new Request("http://localhost/api/word-check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

  const text = "A tripod stands beside her reflection.";
  const response = await post({ text, kind: "still" });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, JSON.parse(JSON.stringify(labWordRisks(text, { kind: "still" }))));
  assert.ok(body.spans.some((span) => span.code === "STILL-CAMERA" && span.text === "tripod"));
  assert.deepEqual(calls, [], "no model, no service");

  for (const [bad, why] of [
    [{ text, kind: "still", projectId: "x" }, /no field for projectId/],
    [{ text: " ", kind: "still" }, /no words/],
    [{ text, kind: "sound" }, /still or motion/],
    [{ text, kind: "still", frame: "extreme" }, /wide, medium or close/],
    [{ text, kind: "still", place: { shows: "gate" } }, /list of up to/],
    [{ text, kind: "still", place: { seen: [] } }, /shows, lacks, someoneInFrame/],
    [{ text: "x".repeat(6_001), kind: "still" }, /limited to 6000/],
  ]) {
    const refused = await post(bad);
    assert.equal(refused.status, 400, JSON.stringify(bad).slice(0, 80));
    assert.match((await refused.json()).error, why);
  }
  const broken = await route.POST(new Request("http://localhost/api/word-check", { method: "POST", body: "{" }));
  assert.equal(broken.status, 400);
  assert.deepEqual(parseWordCheckRequest({ text, kind: "motion", frame: null, place: { lacks: ["post"] } }).options, { kind: "motion", frame: null, place: { shows: [], lacks: ["post"], someoneInFrame: false } });
});

/* The Film composer's clip rules on words written by hand (§8dd, §8dg). The words are Four Seasons clips' own. */
const advice = (text, options = {}) => labWordRisks(text, { kind: "motion", ...options }).spans
  .filter((span) => span.source === "film-compose" || span.code === "MOTION-PLACEHOLDER").map((span) => [span.code, span.text]);

test("a push-in or a pull-back with a person in frame is advised on, with the finding and how far it was measured", () => {
  const [pull] = at(labWordRisks("She continues walking toward the far tree line. The view pulls slowly back from the far tree line.", { kind: "motion" }), "pull-back-person");
  assert.equal(pull.text, "The view pulls slowly back from the far tree line");
  assert.equal(pull.severity, "advice", "never a refusal");
  assert.match(pull.measuredRef, /§8dg.*One film, one woman, two seeds/);
  assert.deepEqual(advice("bndwdth walks on. The camera pushes slowly in toward the gate, dust rising.", { adapterTriggers: ["bndwdth"] }),
    [["push-in-person", "The camera pushes slowly in toward the gate"]], "an adapter's trigger names the person");
  assert.deepEqual(advice("The lanterns sway. Slow push in on the jetty.", { place: { someoneInFrame: true } }), [["push-in-person", "push in on the jetty"]], "or the artist says someone is there");
});

test("a view that moves with nobody in the words is not judged, and says what would judge it", () => {
  const alone = labWordRisks("The lanterns sway. The view pulls slowly back from the jetty.", { kind: "motion" });
  assert.deepEqual(at(alone, "pull-back-person"), []);
  assert.match(alone.notRun.find((row) => row.code.includes("pull-back-person")).why, /say someone is in this picture/);
  assert.deepEqual(advice("She pulls back from the edge and pushes in the drawer."), [["start-named", "from the edge"]], "a person's own pull and push is not the view's");
  assert.deepEqual(advice("She walks on as the view tilts up."), [], "only the moves that were measured");
  assert.deepEqual(labWordRisks("She waits at the gate. The view pulls back.", { kind: "still" }).spans.filter((span) => span.source === "film-compose"), [], "a clip's rules");
});

test("a start named in a person's line is advised on exactly where the composer takes it out", async () => {
  const { FILM_COMPOSER_VERSION, filmSubjectWithoutStart } = await import("@/lib/projects/planning/film-compose");
  const started = [];
  for (const subject of ["She walks from the weathered gate toward the dirt path.", "She waits at the heavy wooden door as morning dew glistens on the stone.", "She walks away from the house and looks at the lake."]) {
    const removed = filmSubjectWithoutStart({ version: FILM_COMPOSER_VERSION, presence: "cast", plan: { motion: { subject } } })?.removed ?? [];
    assert.deepEqual(advice(subject), removed.map((words) => ["start-named", words]), subject);
    started.push(...removed);
  }
  assert.deepEqual(started, ["from the weathered gate", "at the heavy wooden door"]);
  assert.deepEqual(advice("Snow falls from the branches."), [], "not a person's line");
});

test("MOTION-PLACEHOLDER marks a class where a thing belongs, and leaves a thing the place's picture shows", () => {
  const text = "She strides toward one of the lights.";
  assert.deepEqual(advice(text), [["MOTION-PLACEHOLDER", "one of the lights"]]);
  const [found] = at(labWordRisks(text, { kind: "motion" }), "MOTION-PLACEHOLDER");
  assert.match(found.measuredRef, /§8bo/);
  assert.equal(found.severity, "advice");
  assert.deepEqual(advice("She walks to the light over the door.", { place: { shows: ["the light over the door"] } }), []);
});

test("POST /api/word-check finds a clip's person by a library adapter's trigger", async () => {
  const { insertAdapter } = await import("@/lib/adapters/adapter-store");
  const { adapterLocator } = await import("@/lib/adapters/adapter-registry");
  const post = async () => (await (await route.POST(new Request("http://localhost/api/word-check", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "bndwdth walks on. The view pulls slowly back from the gate.", kind: "motion" }) }))).json());
  assert.deepEqual(at(await post(), "pull-back-person"), [], "no adapter, no known person");
  const sha256 = "a".repeat(64), when = "2026-09-28T12:00:00.000Z";
  insertAdapter({ sha256, byteLength: 1, locator: adapterLocator(sha256), subject: "Her", engineFamily: "ltx25-22b", baseSha256: "b".repeat(64), trigger: "bndwdth",
    licence: "ltx-2.x-community", state: "candidate", stateReason: "imported", stateChangedAt: when, importedAt: when,
    provenance: { path: "x.safetensors", trainingRunId: null, checkpointStep: null, datasetSha256: null, recipeSha256: null },
    header: { headerLength: 1, tensors: 1, ranks: [32], dtypes: ["BF16"], targets: 1, audioTargets: 0, metadata: {} }, keyMap: { source: "test", bases: [] } });
  assert.deepEqual(texts(at(await post(), "pull-back-person")), ["The view pulls slowly back from the gate"]);
});

test("W22 finds your library's character names in the words, as whole words in any case; with no names it says why it did not run", () => {
  const report = labWordRisks("Bandwidth waits at the gate; bandwidth turns. Zerobandwidth is the studio.", { kind: "motion", libraryNames: ["Bandwidth", "Zero"] });
  assert.deepEqual(texts(at(report, "W22")), ["Bandwidth", "bandwidth"], "a name in any case is found; \"Zero\" inside \"Zerobandwidth\" is not");
  assert.ok(at(report, "W22").every((span) => /drawn as a stranger or as lettering/.test(span.reason) && span.measuredRef && span.severity === "report"));
  assert.ok(report.ran.some((line) => /^W22 .*2 character names/.test(line)));
  assert.equal(report.notRun.some((row) => row.code === "W22"), false);
  const none = labWordRisks("bandwidth", { kind: "motion" });
  assert.equal(at(none, "W22").length, 0);
  assert.match(none.notRun.find((row) => row.code === "W22").why, /library has none/);
});

test("POST /api/word-check reads the library's character names, so a name the owner types is flagged (2026-11-23: \"bandwidth\" came back clean)", async () => {
  const { createCharacter } = await import("@/lib/projects/character-store");
  await createCharacter({ name: "Bandwidth", description: "" });
  const response = await route.POST(new Request("http://localhost/api/word-check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "bandwidth", kind: "motion" }) }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(texts(at(body, "W22")), ["bandwidth"]);
});
