/**
 * THE SCOPE INSTRUMENT (wave 2 corr-2, 2026-11-24; fix round the same day): what a correction changed, aligned by
 * identity, without what code derives, in the artist's words, and whether each changed part was asked for. Synthetic
 * fixtures only; the evaluation's own counts are reproduced live by `scripts/revision-scope.mjs --check-eval`, never from
 * take data in Git. Several cases are the fix round's review probes (P1–P13), kept as regressions.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { capRevisionScope, planningRevisionScope, storyRevisionScope, revisionEvaluationCounts, revisionIndexLeaves, revisionNamedShots, revisionPairOf,
  revisionPassOf, revisionScopeSentence, revisionSentences } from "@/lib/projects/planning/revision-scope";
import { FILM_FIX_NOTE_HEAD } from "@/lib/projects/planning/film-fix-note";
import { wordDiff } from "@/lib/text/word-diff";

const place = (facets, paragraph = "A narrow path leads to the dock. The water is calm. Three lamps stand on the bank. The sky is pale.") => ({
  id: "lake-jetty", name: "Lake Jetty", kind: "natural", paragraph, furniture: ["path", "dock", "lamp on the left"], timeOfDay: "dawn", facets, allowedSceneIds: ["s1"] });
const facet = (id, paragraph) => ({ id, subject: `${id} subject`, paragraph });
const shot = (slot, words, extra = {}) => ({ id: `film-shot-${slot}`, slot, sceneId: "scene-1", startFrame: slot * 72, durationFrames: 72, sourceSha256: "a".repeat(64),
  title: `Shot title ${slot}`, continuity: { purpose: "action", cut: "continuous", setupId: "1A", cast: [] },
  visual: { words, placeId: "lake-jetty", facetId: null, placement: "centre", presence: { kind: "cast", characterId: "c1", wardrobe: "full" }, frame: { kind: "single", size: "wide" },
    motion: { subject: "She waits.", move: "none", envStems: [], destination: "dock" } }, dialogue: [], coverageLineIds: [], ...extra });
const shotList = (shots, previewSeed = 1, planVersion = 2) => ({ version: 1, plan: { version: planVersion, sceneId: "scene-1", fps: 24, startFrame: 0, durationFrames: shots.length * 72,
  blockingSha256: "b".repeat(64), blocking: { scenes: [] }, shots },
  preview: { composerVersion: "film-panel@12", runSeed: previewSeed, shots: shots.map((row) => ({ slot: row.slot, stillInstruction: `${row.visual.words} ${previewSeed}` })) } });
const pairs = (scope) => scope.units.map((unit) => [unit.label, unit.inTarget]);

test("(a) a list with its middle element removed is one changed part, aligned by identity", () => {
  const base = place([facet("platform", "Wood."), facet("water", "Water."), facet("light", "Light.")]);
  const proposal = place([facet("platform", "Wood."), facet("light", "Light.")]);
  const scope = planningRevisionScope("film-design-place", base, proposal);
  assert.deepEqual(scope.units.map((unit) => unit.id), ["facets:water"]);
  assert.equal(scope.counts.units.changed, 1);
  assert.equal(scope.units[0].label, "Facet · water subject", "a removed facet is named by what it was of");
  /* The evaluation's index count reads the same removal as two shifted elements and a missing third. */
  assert.ok(revisionIndexLeaves(base, proposal).changed > scope.counts.fields.changed);
});

test("(b) a shot list whose preview, shas and code-derived fields differ but whose answer is identical reports no change", () => {
  const shots = [shot(0, "She stands at the dock."), shot(1, "She looks at the water.")];
  const base = shotList(shots, 1);
  const rederived = shotList(shots.map((row) => ({ ...row, sourceSha256: "c".repeat(64),
    visual: { ...row.visual, placement: "left", presence: { ...row.visual.presence, wardrobe: "upper" }, motion: { ...row.visual.motion, destination: "path" } } })), 2);
  const proposal = { ...rederived, plan: { ...rederived.plan, blockingSha256: "d".repeat(64), blocking: { scenes: [{ directorSceneId: "x" }] } } };
  const scope = planningRevisionScope("film-shots", base, proposal, { note: "In shot 2 she looks away." });
  assert.deepEqual(scope.units, []);
  assert.equal(scope.counts.fields.changed, 0);
  assert.equal(scope.counts.units.total, 2, "the two shots are the parts counted");
  assert.ok(revisionIndexLeaves(base, proposal).changed > 0, "the derived fields did change");
});

test("(c) a paragraph with 1 of its 4 sentences changed reads as 1 of 4 sentences in 1 field; an id or enum counts no sentence", () => {
  const base = place([facet("light", "Light.")]);
  const proposal = { ...place([facet("light", "Light.")], "A narrow path leads to the dock. The water is still and dark. Three lamps stand on the bank. The sky is pale."), setting: "exterior" };
  const scope = planningRevisionScope("film-design-place", base, proposal);
  assert.deepEqual(scope.counts.sentences, { changed: 1, total: 4 }, "the setting is an enum and counts no sentence");
  assert.deepEqual(scope.units.map((unit) => [unit.id, unit.label, unit.sentences]),
    [["field:paragraph", "The place's words", { changed: 1, total: 4 }], ["field:setting", "Inside or outside", { changed: 0, total: 0 }]]);
  assert.deepEqual(scope.units[1].changes.map((change) => [change.show, change.before, change.after]), [["value", "", "outside"]]);
  assert.deepEqual(revisionSentences("One. Two? Three! Four"), ["One.", "Two?", "Three!", "Four"]);
});

test("(d) a Fix targets what its block and gate findings name; a typed note what it names; 'every shot' is unknown", () => {
  const base = shotList([shot(0, "A."), shot(1, "B."), shot(2, "C."), shot(3, "D."), shot(4, "E.")]);
  const proposal = shotList([shot(0, "A2."), shot(1, "B2."), shot(2, "C."), shot(3, "D."), shot(4, "E2.")]);
  const findings = [{ severity: "block", code: "CONT", path: "shots[1].visual.words", message: "x" }, { severity: "report", code: "R", path: "shots[0].visual.words", message: "y" }];
  const fix = planningRevisionScope("film-shots", base, proposal, { note: `${FILM_FIX_NOTE_HEAD}\n- Shot 2 (slot 1) …`, findings });
  assert.equal(fix.target.kind, "fix");
  assert.deepEqual(fix.target.units, ["shots:1"]);
  assert.deepEqual(pairs(fix), [["Shot 1", false], ["Shot 5", false], ["Shot 2", true]], "the parts not asked for come first");
  assert.equal(fix.counts.outsideTarget, 2);
  /* A check that names no part of the version (takes 4 and 6: a style's checks name "style") could be about any part,
     so the Fix's reach is unknown rather than every change outside it; so is a Fix with no checks recorded. */
  const whole = planningRevisionScope("film-shots", base, proposal, { note: `${FILM_FIX_NOTE_HEAD}\n- …`, findings: [...findings, { severity: "block", code: "S5", path: "style", message: "z" }] });
  assert.deepEqual([whole.target.kind, whole.counts.outsideTarget], ["unknown", null]);
  assert.equal(planningRevisionScope("film-shots", base, proposal, { note: `${FILM_FIX_NOTE_HEAD}\n- …`, findings: [] }).target.kind, "unknown");
  const typed = planningRevisionScope("film-shots", base, proposal, { note: "In shot 5 she stands on the path. Change nothing else." });
  assert.equal(typed.target.kind, "named");
  assert.deepEqual(typed.target.units, ["shots:4"]);
  assert.equal(typed.counts.outsideTarget, 2);
  const every = planningRevisionScope("film-shots", base, proposal, { note: "Make every shot calmer." });
  assert.equal(every.target.kind, "unknown");
  assert.equal(every.counts.outsideTarget, null);
  assert.ok(every.units.every((unit) => unit.inTarget === null));
  assert.equal(revisionScopeSentence(typed, 1), "It changed shot 1, shot 2 and shot 5; the other 2 shots are exactly as version 1 had them. 2 of the changed shots were not asked for.");
});

test("shot numbers: ranges inside lists are read whole, and a number the list does not have makes the target unknown (P4, P12)", () => {
  const read = (note, last = 10) => revisionNamedShots(note, last);
  assert.deepEqual(read("Make shots 2 to 4 and 6 quieter."), { shots: [2, 3, 4, 6], unknown: false });
  assert.deepEqual(read("Make shots 2, 3 and 4-6 quieter."), { shots: [2, 3, 4, 5, 6], unknown: false });
  assert.deepEqual(read("In shot 7 she turns."), { shots: [7], unknown: false });
  /* Open-ended ranges run to the list's last shot (fix round 3, part 1 item 3). */
  assert.deepEqual(read("From shot 4 to the end, keep her calm.", 6), { shots: [4, 5, 6], unknown: false });
  assert.deepEqual(read("Shots 4 onwards should be slower.", 6), { shots: [4, 5, 6], unknown: false });
  assert.deepEqual(read("Shot 4 onward is too fast.", 6), { shots: [4, 5, 6], unknown: false });
  assert.deepEqual(read("From shot 5 on she is alone.", 6), { shots: [5, 6], unknown: false });
  assert.deepEqual(read("After shot 4 the light fades.", 6), { shots: [5, 6], unknown: false });
  assert.deepEqual(read("Make the last 2 shots darker.", 6), { shots: [5, 6], unknown: false });
  /* A shot number beside a range word it does not read is unknown, never a partial target. */
  for (const note of ["Until shot 3 she waits.", "Shots 2 until shot 4.", "Before shot 4 she waits.", "The first 3 shots are too bright.", "Shot 4 and after.", "Up to shot 3 keep it."]) {
    assert.equal(read(note, 6).unknown, true, note);
  }
  assert.equal(revisionNamedShots("From shot 4 to the end.").unknown, true, "an open-ended range with no known last shot is unknown");
  const six = shotList([0, 1, 2, 3, 4, 5].map((n) => shot(n, `W${n}.`))), late = shotList([0, 1, 2, 3, 4, 5].map((n) => shot(n, n >= 3 ? `X${n}.` : `W${n}.`)));
  const tail = planningRevisionScope("film-shots", six, late, { note: "From shot 4 to the end, make it quieter." });
  assert.deepEqual([tail.target.kind, tail.target.units, tail.counts.outsideTarget], ["named", ["shots:3", "shots:4", "shots:5"], 0], "shots 4, 5 and 6, not shot 4 alone");
  assert.equal(planningRevisionScope("film-shots", six, late, { note: "Until shot 4, make it quieter." }).target.kind, "unknown");
  const base = shotList([0, 1, 2, 3, 4, 5].map((n) => shot(n, `W${n}.`)));
  const proposal = shotList([0, 1, 2, 3, 4, 5].map((n) => shot(n, [1, 2, 3, 5].includes(n) ? `X${n}.` : `W${n}.`)));
  const ranged = planningRevisionScope("film-shots", base, proposal, { note: "Make shots 2 to 4 and 6 quieter." });
  assert.deepEqual([ranged.target.kind, ranged.counts.outsideTarget], ["named", 0], "shots 2, 3, 4 and 6 were all asked for");
  const small = shotList([0, 1, 2].map((n) => shot(n, `W${n}.`))), changed = shotList([0, 1, 2].map((n) => shot(n, n === 1 ? "X." : `W${n}.`)));
  const elsewhere = planningRevisionScope("film-shots", small, changed, { note: "In shot 14 she should look back." });
  assert.deepEqual([elsewhere.target.kind, elsewhere.counts.outsideTarget, pairs(elsewhere)], ["unknown", null, [["Shot 2", null]]],
    "shot 14 is not this list's: never a false 'not asked for'");
});

test("(e) a flagged word is looked for in prose only: the facet whose words hold it, never an id or a code field (finding 11)", () => {
  const base = place([{ id: "f1", subject: "the dawn light", paragraph: "Soft light at first sun." }, facet("water", "Calm water.")]);
  const proposal = place([{ id: "f1", subject: "the dusk light", paragraph: "Soft light at last sun." }, facet("water", "Still water.")]);
  const scope = planningRevisionScope("film-design-place", base, proposal, { note: FILM_FIX_NOTE_HEAD, findings: [{ severity: "block", code: "PLACE-PICTURE-TIME", match: "dawn", path: "timeOfDay" }] });
  assert.deepEqual(scope.target.units.sort(), ["facets:f1", "field:timeOfDay"]);
  assert.deepEqual(pairs(scope), [["Facet · water subject", false], ["Facet · the dusk light", true]]);
  /* A shot list whose flagged word is only in a code field (a set-up id): nothing the check read can be placed. */
  const shots = shotList([shot(0, "She waits."), shot(1, "She turns.")]), moved = shotList([shot(0, "She waits."), shot(1, "She turns back.")]);
  const coded = planningRevisionScope("film-shots", shots, moved, { note: FILM_FIX_NOTE_HEAD, findings: [{ severity: "block", code: "C", match: "1A", message: "m" }] });
  assert.deepEqual([coded.target.kind, coded.counts.outsideTarget], ["unknown", null]);
});

test("a flagged word found only in a zone, a held prop or a set-up makes a Fix's reach unknown: a zone never widens it (fix round 3, part 1 item 4)", () => {
  const cast = (zone) => [{ characterId: "c1", inFrame: true, start: { zone, facing: null, holding: null, eyeline: null }, end: { zone, facing: null, holding: null, eyeline: null } }];
  const shotsAt = (wordsOf) => shotList(Array.from({ length: 8 }, (_, n) => shot(n, wordsOf(n), { continuity: { purpose: "action", cut: "continuous", setupId: "1A", cast: cast("steel door") } })));
  const base = shotsAt((n) => `She waits ${n}.`), proposal = shotsAt((n) => n === 2 ? "She turns." : `She waits ${n}.`);
  const finding = { severity: "block", code: "CONT-STATE", path: "shots[2].continuity.cast", match: "steel door", message: "x" };
  const zoneOnly = planningRevisionScope("film-shots", base, proposal, { note: FILM_FIX_NOTE_HEAD, findings: [finding] });
  assert.deepEqual([zoneOnly.target.kind, zoneOnly.counts.outsideTarget], ["unknown", null], "the zone is in every shot's continuity: never all eight in the target");
  /* Where the shots' own words name it, those shots are the target, and no others. */
  const spoken = (n) => n === 2 ? "She turns at the steel door." : `She waits ${n}.`;
  const prose = planningRevisionScope("film-shots", shotsAt(spoken), shotsAt((n) => n === 2 ? "She turns back at the steel door." : `She waits ${n}.`), { note: FILM_FIX_NOTE_HEAD, findings: [finding] });
  assert.deepEqual([prose.target.kind, prose.target.units], ["fix", ["shots:2"]]);
});

test("(f) the telemetry dashboard's word diff is the moved owner, unchanged", () => {
  assert.deepEqual(wordDiff("a b c", "a x c"), [{ op: "same", text: "a" }, { op: "del", text: "b" }, { op: "add", text: "x" }, { op: "same", text: "c" }]);
});

test("what a version revised: its edit, Update's carry-forward from its real base, its recorded base, else a pass that read none (P7)", () => {
  const v = (version, inputs = {}, extra = {}) => ({ id: `v${version}`, projectId: "p", kind: "film.design.place", key: "jetty", version, inputs, ...extra });
  const v1 = v(1), v2 = v(2, { "source.planning-base:v1": "a".repeat(64), "source.planning-guidance:abc": "b" }),
    v3 = v(3, { "source.planning-base:v1": "a".repeat(64) }, { origin: "artist-edit", metrics: { editedFrom: "v2" } }),
    v4 = v(4, { "source.planning-guidance:def": "c" }), v5 = v(5, {});
  const all = [v1, v2, v3, v4, v5];
  assert.equal(revisionPairOf(v1, all), null, "a first version revised nothing");
  assert.deepEqual(revisionPairOf(v2, all), { base: v1, readBase: true, how: "base" });
  assert.deepEqual(revisionPairOf(v3, all), { base: v2, readBase: true, how: "edit" }, "an edit is compared with what it edited, not its copied base");
  assert.deepEqual(revisionPairOf(v4, all), { base: v3, readBase: false, how: "guidance" });
  assert.equal(revisionPairOf(v5, all), null, "a fresh take revised nothing");
  /* Update's carry-forward copies its base's inputs, base input included; it is built from editedFrom, never "without reading". */
  const c3 = v(3, { ...v2.inputs, "library.x": "d" }, { origin: "code", metrics: { editedFrom: "v2" } });
  assert.deepEqual(revisionPairOf(c3, [v1, v2, c3]), { base: v2, readBase: true, how: "carried" });
  const w2 = v(2, { "source.planning-guidance:h": "c" }), w3 = v(3, { ...v1.inputs }, { origin: "code", metrics: { editedFrom: "v2" } });
  assert.deepEqual(revisionPairOf(w3, [v1, w2, w3]), { base: w2, readBase: true, how: "carried" });
  assert.deepEqual(["base", "edit", "carried", "guidance", "story"].map(revisionPassOf), ["correction", "edit", "carried", "fresh", "correction"]);
});

test("a pass that was not a correction carries no marks, and says what it was (finding 5, finding 6)", () => {
  const base = shotList([shot(0, "A."), shot(1, "B.")]), proposal = shotList([shot(0, "A2."), shot(1, "B.")]);
  const fresh = planningRevisionScope("film-shots", base, proposal, { note: "The brief: a quiet walk through four seasons.", pass: "fresh" });
  assert.deepEqual([fresh.pass, fresh.target.kind, fresh.counts.outsideTarget, pairs(fresh)], ["fresh", "none", null, [["Shot 1", null]]]);
  assert.equal(revisionScopeSentence(fresh, 1), "A new pass; it did not revise version 1, and 1 of 2 shots differs from it.");
  const carried = planningRevisionScope("film-shots", base, proposal, { pass: "carried" });
  assert.deepEqual([carried.target.kind, carried.counts.outsideTarget], ["none", null]);
  assert.equal(revisionScopeSentence(carried, 2), "Update carried version 2 forward: it changed shot 1, and everything else is version 2 word for word.");
  const edit = planningRevisionScope("film-shots", base, proposal, { pass: "edit" });
  assert.deepEqual([edit.target.kind, edit.counts.outsideTarget], ["edit", 0]);
  assert.equal(revisionScopeSentence(edit, 1), "Your edit changed shot 1; the other 1 shot is exactly as version 1 had it.");
});

test("blocking: set-ups that lost their part of the place, furniture the words stopped naming, and the exit asked for alone", () => {
  const scene = (facetId, exit) => ({ directorSceneId: "s1", placeId: "stone-farmhouse", firstSlot: 0, slotCount: 2,
    cast: [{ characterId: "c1", entry: "gate", exit, path: [{ slot: 1, zone: "path" }] }], setups: [{ id: "1A", kind: "wide", toward: "gate", facetId }],
    zones: [{ furniture: "gate", x: 0 }, { furniture: "path", x: 1 }], reading: { sha256: "a".repeat(64) } });
  const base = { version: 2, sceneId: "u1", scenes: [scene("mossy-entrance", null)] }, proposal = { version: 2, sceneId: "u1", scenes: [{ ...scene(null, "path"), zones: [{ furniture: "gate", x: 1 }, { furniture: "path", x: 1 }] }] };
  const names = { places: { "stone-farmhouse": "Stone Farmhouse" }, cast: { c1: "Bandwidth" }, facets: { [`stone-farmhouse\u001fmossy-entrance`]: "the mossy entrance" } };
  const scope = planningRevisionScope("film-blocking", base, proposal, { note: "Give her an exit in each place.", names });
  assert.deepEqual(scope.unanchoredSetups, ["1A"]);
  assert.equal(scope.units[0].id, "scenes:s1|stone-farmhouse", "a blocking scene is its Director scene at its place");
  assert.equal(scope.units[0].label, "Scene 1 · Stone Farmhouse");
  assert.equal(scope.counts.fields.changed, 2, "the zones are code's and are not counted");
  /* The note asked for exits: the exit is asked for, the set-up the same scene lost its facet on is not. */
  assert.deepEqual(scope.units[0].changes.map((change) => [change.label, change.show, change.before, change.after, change.inTarget]),
    [["Bandwidth · leaves by", "words", "", "path", true], ["Set-up 1A · part of the place", "value", "the mossy entrance", "", false]]);
  assert.equal(scope.units[0].inTarget, false, "a part with one unasked change is not wholly asked for");
  assert.equal(scope.counts.outsideTarget, 1);
  const lost = planningRevisionScope("film-design-place", place([], "A low stone bench sits by the path."), place([], "The path runs on."));
  assert.deepEqual(lost.lostFurniture, []);
  const bench = planningRevisionScope("film-design-place", { ...place([], "A low stone bench sits by the path."), furniture: ["path", "low stone bench"] },
    { ...place([], "The path runs on."), furniture: ["path", "low stone bench"] });
  assert.deepEqual(bench.lostFurniture, ["low stone bench"]);
});

test("blocking labels: a path is numbered from 1, a set-up keeps its case, a removed scene is named from the earlier version (P2, P3, P13)", () => {
  const at = (placeId, firstSlot, extra = {}) => ({ directorSceneId: "s1", placeId, firstSlot, slotCount: 2, zones: ["gate", "lawn", "path"].map((furniture) => ({ furniture })), cast: [{ characterId: "c1", entry: "gate", exit: null, path: [{ slot: firstSlot + 1, zone: "lawn" }] }],
    setups: [{ id: `${firstSlot + 1}A`, kind: "wide", toward: "gate", from: null, facetId: null }], ...extra });
  const names = { places: { "stone-farmhouse": "Stone Farmhouse", "blossom-meadow": "Blossom Meadow" }, cast: { c1: "Bandwidth" } };
  const moved = planningRevisionScope("film-blocking", { version: 2, scenes: [at("stone-farmhouse", 0)] },
    { version: 2, scenes: [at("stone-farmhouse", 0, { cast: [{ characterId: "c1", entry: "gate", exit: null, path: [{ slot: 1, zone: "path" }] }], setups: [{ id: "1A", kind: "side", toward: "gate", from: "left", facetId: null }] })] }, { names });
  assert.deepEqual(moved.units[0].changes.map((change) => [change.label, change.show, change.before, change.after]),
    [["Bandwidth · by shot 2 · where they are", "words", "lawn", "path"], ["Set-up 1A · kind", "value", "wide view", "side view"], ["Set-up 1A · from", "value", "", "from the left"]]);
  const removed = planningRevisionScope("film-blocking", { version: 2, scenes: [at("stone-farmhouse", 0), at("blossom-meadow", 2)] }, { version: 2, scenes: [at("stone-farmhouse", 0)] }, { names });
  assert.deepEqual(removed.units.map((unit) => unit.label), ["Scene 2 · Blossom Meadow"], "never 'Scene ?'");
  /* A three-scene blocking has three scenes, whatever its version and unit id say (P13). */
  const three = (exit) => ({ version: 2, sceneId: "u1", scenes: ["a", "b", "c"].map((id, index) => ({ directorSceneId: `s-${id}`, placeId: id, firstSlot: index, slotCount: 1,
    cast: [{ characterId: "c1", entry: "gate", exit: index === 0 ? exit : null, path: [] }], setups: [] })) });
  const one = planningRevisionScope("film-blocking", three(null), three("gate"), { note: null });
  assert.deepEqual(one.counts.units, { changed: 1, total: 3 });
  assert.equal(revisionScopeSentence(one, 1), "It changed scene 1; the other 2 scenes are exactly as version 1 had them.");
});

test("every part changed is not 'nothing was kept' unless every field changed (fix round 3, part 1 item 2)", () => {
  const scene = (exit, entry = "gate") => ({ version: 2, scenes: [{ directorSceneId: "s1", placeId: "p", firstSlot: 0, slotCount: 2, zones: [{ furniture: "gate" }, { furniture: "door" }],
    cast: [{ characterId: "c1", entry, exit, path: [{ slot: 1, zone: "gate" }] }], setups: [{ id: "1A", kind: "wide", toward: "gate", from: null, facetId: null }] }] });
  const one = planningRevisionScope("film-blocking", scene(null), scene("door"), { note: null });
  assert.equal(revisionScopeSentence(one, 1), "It changed 1 field of the 7 in scene 1; the rest of it is exactly as version 1 had it.");
  const all = planningRevisionScope("story", { title: "A", outline: "One." }, { title: "B", outline: "Two." }, { note: null });
  assert.equal(revisionScopeSentence(all, 1), "It changed the title and the story; nothing of version 1 was kept as it was.");
  const fresh = planningRevisionScope("film-blocking", scene(null), scene("door"), { pass: "fresh" });
  assert.equal(revisionScopeSentence(fresh, 1), "A new pass; it did not revise version 1, and 1 of 1 scene differs from it.");
});

test("an artist's own edit is all asked for; words a note quotes to keep are never read as targets", () => {
  const before = { version: 2, scenes: [{ directorSceneId: "s1", placeId: "lake-jetty", firstSlot: 0, slotCount: 1, cast: [{ characterId: "c1", entry: "gate", exit: null }], setups: [] },
    { directorSceneId: "s2", placeId: "stone-farmhouse", firstSlot: 1, slotCount: 1, cast: [{ characterId: "c1", entry: "door", exit: null }], setups: [] }] };
  const after = { ...before, scenes: [{ ...before.scenes[0], cast: [{ characterId: "c1", entry: "gate", exit: "jetty end" }] }, before.scenes[1]] };
  const edit = planningRevisionScope("film-blocking", before, after, { note: null, pass: "edit" });
  assert.equal(edit.target.kind, "edit");
  assert.deepEqual([edit.units.map((unit) => unit.inTarget), edit.counts.outsideTarget], [[true], 0], "what the artist typed is what the artist asked for");
  const names = { places: { "lake-jetty": "Lake Jetty", "stone-farmhouse": "Stone Farmhouse" } };
  const kept = planningRevisionScope("film-blocking", before, after,
    { note: "Give her an exit at the Lake Jetty, keeping these exact words: Bandwidth leaves the Stone Farmhouse at dawn.", names });
  assert.deepEqual([kept.target.kind, kept.target.units], ["named", ["scenes:s1|lake-jetty"]], "the farmhouse is only in the quoted words");
  const read = planningRevisionScope("film-blocking", before, after,
    { note: "Give her an exit at the Lake Jetty and keep Bandwidth leaving the Stone Farmhouse at dawn.", names });
  assert.deepEqual(read.target.units, ["scenes:s1|lake-jetty", "scenes:s2|stone-farmhouse"], "outside a quotation the farmhouse is named");
});

test("a Director scene listed once per place is aligned place by place, and a note about where she goes asks for her entry, path and exit", () => {
  /* Takes 4 and 6: one Director scene spans the farmhouse and the meadow, so its id is listed twice. */
  const at = (placeId, firstSlot, cast, setups) => ({ directorSceneId: "s1", placeId, firstSlot, slotCount: 2, cast, setups,
    zones: ["gate", "lawn", "heavy wooden door", "stone step", "wooden gate", "door", "hedge", "grass", "stile"].map((furniture) => ({ furniture })) });
  const her = (entry, path, exit) => [{ characterId: "c1", entry, exit, path: [{ slot: 1, zone: path }] }];
  const farmhouse = at("stone-farmhouse", 0, her("gate", "lawn", null), [{ id: "1A", kind: "wide", toward: "gate" }]);
  const meadow = at("blossom-meadow", 2, her("hedge", "grass", "stile"), [{ id: "2A", kind: "wide", toward: "stile" }]);
  const before = { version: 2, scenes: [farmhouse, meadow] };
  const after = { version: 2, scenes: [at("stone-farmhouse", 0, her("heavy wooden door", "stone step", "wooden gate"), [{ id: "1A", kind: "wide", toward: "door" }]), meadow] };
  const names = { places: { "stone-farmhouse": "Stone Farmhouse", "blossom-meadow": "Blossom Meadow" }, cast: { c1: "Bandwidth" } };
  const scope = planningRevisionScope("film-blocking", before, after,
    { note: "Stone Farmhouse: she starts at the heavy wooden door, comes down the stone step and leaves through the wooden gate.", names });
  assert.deepEqual(scope.units.map((unit) => [unit.id, unit.label]), [["scenes:s1|stone-farmhouse", "Scene 1 · Stone Farmhouse"]], "the meadow is unchanged and is not counted");
  assert.deepEqual(scope.units[0].changes.map((change) => [change.label, change.inTarget]), [["Bandwidth · comes in by", true], ["Bandwidth · leaves by", true],
    ["Bandwidth · by shot 2 · where they are", true], ["Set-up 1A · looks toward", false]], "where she goes is asked for; where the camera looks is not");
  /* A correction that drops the meadow from the scene still aligns the farmhouse with itself. */
  const merged = planningRevisionScope("film-blocking", before, { version: 2, scenes: [after.scenes[0]] }, { note: null, names });
  assert.deepEqual(merged.units.map((unit) => unit.id).sort(), ["scenes:s1|blossom-meadow", "scenes:s1|stone-farmhouse"]);
  assert.equal(merged.units.find((unit) => unit.id === "scenes:s1|stone-farmhouse").changes.length, 4, "the farmhouse's own four changes, not every leaf of it");
});

/* ------------------------------------------------------------------ what code derives, stage by stage (finding 3) */

test("a change only code makes is never a change, stage by stage: zero parts, zero 'not asked for'", () => {
  const check = (stage, before, after, why) => {
    const scope = planningRevisionScope(stage, before, after, { note: "Change only the ending.", names: {} });
    assert.deepEqual([scope.counts.units.changed, scope.counts.outsideTarget ?? 0], [0, 0], `${stage}: ${why}`);
  };
  /* film-scenes: planResult's totals, numbers, starts, status and conflicts; a scene's derived frames; a sequence's first slot and id. */
  const plan = (total, status, start) => ({ version: 1, clock: { fps: 24 }, castPolicy: {}, target: null, totalFrames: total, status, conflicts: status === "ready" ? [] : ["x"],
    scenes: [{ sceneId: "s1", sceneNumber: 1, startFrame: start, durationFrames: total, timing: { origin: "proposed", durationFrames: 120, reason: "r" }, intention: "x",
      slots: [{ slot: 0, startFrame: start, durationFrames: 120, placeId: "p", intention: "a" }], sequences: [{ id: "q-1", title: "T", intention: "I", firstSlot: start, slotCount: 1 }] }] });
  check("film-scenes", plan(120, "ready", 0), plan(144, "conflict", 24), "planResult's fields");
  /* film-blocking: code's place, slots, library location, time of day, reading, unseen and (v2) zones. */
  const scene = (timeOfDay, unseen, firstSlot, locationId) => ({ directorSceneId: "s1", placeId: "p", locationId, timeOfDay, firstSlot, slotCount: 2, zones: [{ furniture: "gate", x: firstSlot, depth: 0 }],
    unseen, reading: { pictureSha256: "a".repeat(64), marks: [firstSlot] }, axis: { a: "gate", b: "door" }, cameraSide: "near", setups: [], cast: [] });
  check("film-blocking", { version: 2, sceneId: "u1", scenes: [scene("dawn", ["bench"], 0, null)] }, { version: 2, sceneId: "u2", scenes: [scene("dusk", [], 1, "loc-1")] }, "FilmSceneBlockingV1/V2's code fields");
  /* film-shots: the preview, the plan's own fields, a shot's id and frames, and the owned lines' copied text. */
  const line = (text) => ({ status: "unvoiced", line: { id: "ln-1", sceneId: "s1", speaker: null, speakerText: null, spoken: { start: 0, end: 4 }, text, characterId: null }, speakerBinding: { origin: "unresolved", characterId: null } });
  const shots = (seed, text, frames) => shotList([shot(0, "She waits.", { dialogue: [line(text)], startFrame: frames, durationFrames: 72 + frames, id: `film-shot-${seed}` })], seed);
  check("film-shots", shots(1, "Hello.", 0), shots(2, "Hello there.", 24), "the preview, frames and the line copies");
  /* film-design-place: its id, kind and the scenes it is allowed in. */
  check("film-design-place", place([]), { ...place([]), id: "lake-jetty-2", kind: "built", allowedSceneIds: ["s1", "s2"] }, "bookkeeping");
  /* film-design-angles: an angle's instruction is composed by code. */
  const angles = (instruction) => ({ version: 1, places: [{ placeId: "p", angles: [{ id: "p:side", kind: "side", toward: "gate", from: "left", facetId: null, why: "w", instruction }] }] });
  check("film-design-angles", angles("Move left."), angles("Move to the left."), "the composed instruction");
  /* film-look: a colour's hex is looked up by code. */
  const look = (hex) => ({ version: 1, chosen: null, pitches: [{ letter: "A", title: "T", places: [{ id: "hall", name: "Hall" }], palette: [{ name: "ochre", hex, role: "r", group: "g" }] }] });
  check("film-look", look("#aa0000"), look("#bb0000"), "the colour's hex");
});

test("a version-1 shot list's visual fields are the planner's answer and count (P6, finding 4)", () => {
  const base = shotList([0, 1].map((n) => shot(n, `W${n}.`)), 1, 1);
  const changed = shotList([0, 1].map((n) => ({ ...shot(n, `W${n}.`), visual: { ...shot(n, `W${n}.`).visual, placement: n ? "left" : "centre", presence: n ? { kind: "none" } : shot(n, "").visual.presence } })), 1, 1);
  const scope = planningRevisionScope("film-shots", base, changed, { note: "In shot 2 nobody is in frame." });
  assert.deepEqual(pairs(scope), [["Shot 2", true]]);
  assert.deepEqual(scope.units[0].changes.map((change) => [change.label, change.show]),
    [["Where they stand in frame", "value"], ["Who is in frame", "value"], ["Who", "changed"], ["Who is in frame", "changed"]]);
  /* The same change on a version-2 list is code's, derived from the continuity. */
  const v2 = planningRevisionScope("film-shots", shotList([0, 1].map((n) => shot(n, `W${n}.`))), { ...changed, plan: { ...changed.plan, version: 2 } }, { note: "In shot 2 nobody is in frame." });
  assert.deepEqual(v2.units, []);
});

test("people are named, and two of the cast never read alike (P10, finding 10)", () => {
  const person = (id, upper) => ({ characterId: id, pronoun: "she", form: "a woman", wardrobe: { text: { upper, full: "", hand: "", back: "" }, origin: "brain-proposal" } });
  const before = { embodiment: "human", people: [person("a", "She wears red."), person("b", "She wears blue.")], nonPerson: [] };
  const after = { embodiment: "human", people: [person("a", "She wears green."), person("b", "She wears grey.")], nonPerson: [] };
  const named = planningRevisionScope("film-design-presence", before, after, { note: "Dress Mara in green.", names: { cast: { a: "Mara", b: "Bandwidth" } } });
  assert.deepEqual(pairs(named), [["Bandwidth", false], ["Mara", true]], "a note naming a person targets that person");
  assert.equal(named.units[1].changes[0].label, "Wardrobe, upper body");
  const unnamed = planningRevisionScope("film-design-presence", before, after, { note: null });
  assert.deepEqual(unnamed.units.map((unit) => unit.label), ["Person 1", "Person 2"]);
});

test("a timing's scenes are aligned by their scene, and a Fix of one scene leaves code's totals out of it (P5)", () => {
  const plan = (d1) => ({ version: 1, totalFrames: 120 + d1, status: "ready", conflicts: [], target: null,
    scenes: [{ sceneId: "s1", sceneNumber: 1, startFrame: 0, durationFrames: 120 + d1, intention: "x", timing: { origin: "proposed", durationFrames: 120 + d1, reason: "r" },
      slots: [{ slot: 0, startFrame: 0, durationFrames: 60, placeId: "p", intention: "a" }, { slot: 1, startFrame: 60, durationFrames: d1, placeId: "p", intention: "b" }] }] });
  const scope = planningRevisionScope("film-scenes", plan(60), plan(84), { note: `${FILM_FIX_NOTE_HEAD}\n- x`, findings: [{ severity: "block", code: "T", path: "scenes[0]", message: "m" }],
    names: { places: { p: "Lake Jetty" } } });
  assert.deepEqual([scope.target.units, pairs(scope), scope.counts.outsideTarget], [["scenes:s1"], [["Scene 1 · Lake Jetty", true]], 0]);
  assert.deepEqual(scope.units[0].changes.map((change) => change.label), ["Length in frames", "Its shot 2 · frames"]);
});

test("a story revision: its sentences, each person and place by name, the ending as the story's target", () => {
  const before = { title: "Still Water", outline: "She leaves. She walks. She stops. She turns back.", characters: [{ name: "Bandwidth", role: "lead", design: "x" }],
    locations: [{ name: "Stone Farmhouse", description: "A farmhouse." }, { name: "Lake Jetty", description: "A jetty." }] };
  const after = { ...before, outline: "She leaves. She walks. She stops. She stays.", locations: [{ name: "Stone Farmhouse", description: "A farmhouse of stone." }, before.locations[1]] };
  const scope = storyRevisionScope(before, after, "Change only the ending: she stays at the jetty. Keep every other sentence word for word.");
  assert.deepEqual(scope.units.map((unit) => [unit.label, unit.inTarget, unit.sentences]), [["Stone Farmhouse", false, { changed: 1, total: 1 }], ["The story", true, { changed: 1, total: 4 }]]);
  assert.equal(scope.counts.outsideTarget, 1);
});

test("a question carries a bounded scope, with what it left off counted (finding 13)", () => {
  const base = shotList(Array.from({ length: 30 }, (_, n) => shot(n, `W${n}.`, { title: `T${n}` })));
  const proposal = shotList(Array.from({ length: 30 }, (_, n) => shot(n, `X${n}.`, { title: `U${n}`, visual: { ...shot(n, "").visual, words: `X${n}.`, action: `A${n}`, gazeTarget: `G${n}` } })));
  const full = planningRevisionScope("film-shots", base, proposal, { note: null });
  const capped = capRevisionScope(full, { units: 24, changes: 2 });
  assert.deepEqual([capped.units.length, capped.moreUnits, capped.units[0].changes.length, capped.units[0].moreChanges], [24, 6, 2, 2]);
  assert.deepEqual(capped.counts, full.counts, "the counts are the whole version's");
});

test("the evaluation's own counts are kept by the method that reproduced them", () => {
  const base = place([facet("light", "Light.")]), proposal = { ...place([facet("light", "Light.")]), id: "x", furniture: ["path", "dock"] };
  const counts = revisionEvaluationCounts("film-design-place", base, proposal);
  assert.deepEqual([counts.fields.changed, counts.unitIds], [2, ["field:id", "field:furniture"]], "the evaluation counted ids and each list element");
  assert.deepEqual(planningRevisionScope("film-design-place", base, proposal).units.map((unit) => unit.id), ["field:furniture"], "the artist's reading does not");
});

test("a Film notes version stored as its reading is read as its notes: an added open question is named, never \"another detail\"", () => {
  const notes = (ambiguities) => ({ version: 1, source: { treatment: "She waits by the lamp." }, sourceSha256: "a".repeat(64), scenes: [{ id: "s1", order: 0,
    source: { field: "treatment", start: 0, end: 22 }, heading: null, duration: null, dialogue: [{ id: "ln-1", sceneId: "s1", speaker: null, speakerText: "SHE", spoken: { start: 0, end: 3 }, text: "Wait.", characterId: null }] }], ambiguities });
  const question = { id: "am-1", status: "unresolved", code: "unassigned-source", reason: "The lanterns on the boats contradict the artist's note.", spans: [] };
  const reading = (value) => ({ coverage: { pageChars: 6000, pages: [] }, notes: value });
  const stored = planningRevisionScope("film-notes", reading(notes([])), reading(notes([question])));
  assert.deepEqual(stored, planningRevisionScope("film-notes", notes([]), notes([question])), "the reading and its notes give one scope");
  assert.deepEqual(stored.units.map((unit) => unit.label), ["Open question 1"]);
  assert.ok(stored.units[0].changes.some((change) => change.after === question.reason), "its words are readable");
  assert.doesNotMatch(revisionScopeSentence(stored, 1), /another detail/i);
});
