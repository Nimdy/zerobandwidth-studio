/**
 * WHAT A CORRECTION CHANGED, SHOWN BEFORE ACCEPTANCE (wave 2 corr-3, 2026-11-24; fix round the same day). The evaluation
 * found every correction shown as new full text ("visible only to someone comparing JSON by hand"). The Director's
 * question now carries the version's `revision` against what it revised, read by the one scope owner; the card
 * (`changes`), the panel and the Planner's result line all say it from that one reading; a place's facets are on the
 * card's review, first version included; and the diff strikes removed words and marks added ones, the unasked parts
 * first. What it shows is the artist's words only: no id, slug, key or enum value, at any stage.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject } from "./helpers.mjs";
import { planningSha } from "@/lib/projects/planning/staleness";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";
import { projectDirectorConversation, readDirectorConversation, typedDirectorPlanningCommand } from "@/lib/director/project-conversation-server";
import { capRevisionScope, planningRevisionScope, revisionNamesFromVersions, revisionScopeSentence } from "@/lib/projects/planning/revision-scope";
import { FILM_FIX_NOTE_HEAD } from "@/lib/projects/planning/film-fix-note";
import { filmNextStep } from "@/lib/director/film-next-step";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

/* textContent: the browser joins sibling text with nothing between (the harness's renderedText adds spaces). */
function domText(node) {
  if (Array.isArray(node)) return node.map(domText).join("");
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  return domText(node.props?.children);
}
const trim = (node) => renderedText(node).trim();
/* What the artist reads, line by line: a block element starts its own line (textContent would run "Palette" into the next line's words). */
const BLOCKS = new Set(["p", "li", "ul", "section", "details", "summary", "div"]);
function visibleText(node) {
  if (Array.isArray(node)) return node.map(visibleText).join("");
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  const inner = visibleText(node.props?.children);
  return BLOCKS.has(node.type) ? `\n${inner}\n` : inner;
}

const ts = "2026-11-24T09:00:00.000Z", PROJECT = "revision-diff-project";
const hall = (paragraph, facet) => ({ id: "hall", name: "Hall", kind: "built", paragraph, practicalLights: ["ceiling lamp"], furniture: ["steel door"], timeOfDay: "night",
  paletteGroupId: "warm", surfaces: ["dry"], allowedSceneIds: ["scene-one"], facets: [{ id: "door-side", subject: "the steel door", paragraph: facet }] });
const V1 = hall("A concrete hall with a steel door. A lamp hangs from the ceiling. The floor is dry.", "The door is grey and heavy.");
const V2 = hall("A concrete hall with a steel door. A lamp hangs low over the floor. The floor is dry.", "The door is dark grey and heavy.");
function place(id, version, content, inputs = {}, extra = {}) {
  return { id, projectId: PROJECT, kind: "film.design.place", key: "hall", schemaVersion: 1, version, passVersion: "film-design-place@7", inputs: { "source.film-words:": "a".repeat(64), ...inputs },
    inputsSha: "b".repeat(64), content, contentSha: planningSha(content), findings: [], metrics: {}, origin: "brain", model: "Recorded", roomPassId: null, planningJobId: `job-${id}`,
    status: "draft", locked: false, decidedBy: null, decisionId: null, createdAt: ts, decidedAt: null, stale: false, ...extra };
}
function film(versions, notes = {}, revisionNames = undefined, keyFields = {}) {
  const jobs = versions.map((row) => ({ id: row.planningJobId, projectId: PROJECT, stage: "film-design-place", key: "hall", status: "done", artifactId: row.id, error: null,
    createdAt: row.createdAt, updatedAt: row.createdAt, note: notes[row.id] ?? null, inputsSha: row.inputsSha, passVersion: row.passVersion, runnerId: null, heartbeatAt: null, attempts: 1 }));
  const project = { ...mkProject([]), id: PROJECT, kind: "visual", song: null, storyboardBoard: { concepts: [], panels: [] } };
  return projectDirectorConversation({ project, messages: [], artifacts: versions, ...(revisionNames ? { revisionNames } : {}),
    stages: [{ stage: "film-design-place", kind: "film.design.place", applicable: true, keys: [{ key: "hall", orphaned: false, jobs, ...keyFields }], keysError: null }] });
}
const FIX = `${FILM_FIX_NOTE_HEAD}\n- "facets[0].paragraph" names a colour.`;
const v1 = place("hall-v1", 1, V1, {}, { findings: [{ severity: "block", code: "W", path: "facets[0].paragraph", match: "grey", message: "x" }] });
const v2 = place("hall-v2", 2, V2, { "source.planning-base:hall-v1": v1.contentSha, "source.planning-guidance:abc": "c".repeat(64) }, { createdAt: "2026-11-24T09:05:00.000Z" });

test("the question carries what its version changed from the one it read, counted by the one scope owner with the record's names", () => {
  const snapshot = film([v1, v2], { "hall-v2": FIX });
  const revision = snapshot.question.revision;
  assert.ok(revision, "a revised version carries its revision");
  assert.deepEqual([revision.baseId, revision.baseVersion, revision.readBase, revision.how], ["hall-v1", 1, true, "base"]);
  const expected = capRevisionScope(planningRevisionScope("film-design-place", V1, V2, { note: FIX, findings: v1.findings, pass: "correction", names: revisionNamesFromVersions([v1, v2]) }));
  assert.deepEqual(revision.scope, expected, "the counts are the scope owner's own");
  assert.deepEqual(revision.scope.units.map((unit) => [unit.id, unit.inTarget, unit.sentences]), [["field:paragraph", false, { changed: 1, total: 3 }], ["facets:door-side", true, { changed: 1, total: 1 }]]);
  /* The Planner's result line says the same thing, from the same reading. */
  const finished = snapshot.messages.find((row) => row.id === "director-planning:job-hall-v2");
  assert.equal(finished.text, `The creative Planner finished ${planningStageName("film-design-place")}: version 2. ${revision.sentence} The result is a proposal; it has not been accepted.`);
  assert.equal(revision.sentence, "It changed the place's words and facet · the steel door; the other 6 parts are exactly as version 1 had them. 1 of the changed parts was not asked for.");
});

test("a pass that read no version is compared with the version before it, as a new pass with no marks; a first version has none", () => {
  const unread = place("hall-v2", 2, V2, { "source.planning-guidance:abc": "c".repeat(64) });
  const snapshot = film([v1, unread], { "hall-v2": "Make the lamp hang low." });
  assert.deepEqual([snapshot.question.revision.baseVersion, snapshot.question.revision.readBase, snapshot.question.revision.how], [1, false, "guidance"]);
  assert.deepEqual([snapshot.question.revision.scope.target.kind, snapshot.question.revision.scope.units.map((unit) => unit.inTarget)], ["none", [null, null]]);
  assert.equal(snapshot.question.revision.sentence, "A new pass; it did not revise version 1, and 2 of 8 parts differ from it.");
  const first = film([v1]);
  assert.equal(first.question.revision, undefined, "a first version revised nothing");
  const line = first.messages.find((row) => row.id === "director-planning:job-hall-v1").text;
  assert.equal(line, `The creative Planner finished ${planningStageName("film-design-place")}: version 1. The result is a proposal; it has not been accepted. 1 validation blocks need review.`,
    "a first version's result line is exactly what it was");
  assert.equal(film([v1, place("hall-v2", 2, V2)]).question.revision, undefined, "a fresh take with no base, no guidance and no edit revised nothing");
});

test("the conversation's reader caps the question's scope and reuses one reading of a recorded pair across reads (fix round 3, part 1 item 7)", () => {
  /* Thirty facets, every paragraph reworded: the question carries 24 parts and counts the rest, never all of them. */
  const facets = (word) => Array.from({ length: 30 }, (_, index) => ({ id: `side-${index}`, subject: `wall ${index}`, paragraph: `The wall is ${word}.` }));
  const many = (word) => ({ ...V1, facets: facets(word) });
  const w1 = place("wide-v1", 1, many("grey")), w2 = place("wide-v2", 2, many("dark"), { "source.planning-base:wide-v1": w1.contentSha });
  const capped = film([w1, w2]).question.revision.scope;
  assert.equal(capped.counts.units.changed, 30, "the counts are the whole version's");
  assert.deepEqual([capped.units.length, capped.moreUnits], [24, 6], "the reader caps the parts the question carries");
  /* The same pair read twice is one reading: the memo hands back the reading it kept, not a fresh one. */
  const first = film([v1, v2], { "hall-v2": FIX }).question.revision, again = film([v1, v2], { "hall-v2": FIX }).question.revision;
  assert.equal(again, first, "a second conversation read reuses the kept reading");
  /* A different note is a different reading. */
  assert.notEqual(film([v1, v2], { "hall-v2": `${FIX}\n- "paragraph" names a lamp.` }).question.revision, first);
});

test("the reader says a library location by the name it was given, and by kind without one (finding 10)", () => {
  const linked = place("hall-v2", 2, { ...V2, locationId: "0b8e6a2c-1d3f-4e5a-9b7c-2d4e6f8a0b1c" }, { "source.planning-base:hall-v1": v1.contentSha }, { createdAt: "2026-11-24T09:05:00.000Z" });
  const changeOf = (snapshot) => snapshot.question.revision.scope.units.find((unit) => unit.id === "field:locationId").changes[0];
  const named = changeOf(film([v1, linked], { "hall-v2": "Link the old mill." }, { locations: { "0b8e6a2c-1d3f-4e5a-9b7c-2d4e6f8a0b1c": "Old Mill" } }));
  assert.deepEqual([named.show, named.before, named.after], ["value", "", "Old Mill"]);
  const unnamed = changeOf(film([v1, linked], { "hall-v2": "Link the old mill, again." }));
  assert.deepEqual([unnamed.show, unnamed.note], ["changed", "a library location was linked"]);
});

test("a fix waiting for its picture is said on the question, with what accepting does to it (fix round part 2, finding 3)", () => {
  const waitingRun = { for: "listing", requestedAt: ts, words: "Listing what Hall's picture shows…", placeNames: ["Hall"] };
  const question = film([v1, v2], { "hall-v2": "Make the lamp hang low, kept." }, undefined, { waitingRun }).question;
  assert.match(question.nextStep, /^A fix you asked for is waiting for Hall's picture to be listed; it starts by itself once the listing lands\. Accepting this version now drops that fix, which would otherwise correct a version you have accepted\./);
  assert.match(question.options.find((option) => option.value === "accept").detail, /Accepting this version now drops that fix/);
  assert.doesNotMatch(film([v1, v2], { "hall-v2": "Make the lamp hang low, kept." }).question.nextStep ?? "", /A fix you asked for/);
  /* A refresh or a new take is named as what it is (fix round 3, part 2 A): accepting drops it, with no word of a correction. */
  const refresh = film([v1, v2], { "hall-v2": "Make the lamp hang low, kept." }, undefined, { waitingRun: { ...waitingRun, what: "refresh" } }).question;
  assert.match(refresh.nextStep, /^A refresh you asked for is waiting for Hall's picture to be listed; it starts by itself once the listing lands\. Accepting this version now drops that refresh\./);
  assert.doesNotMatch(refresh.nextStep, /\bfix\b|correct a version/);
});

/* ------------------------------------------------------------------ the card */

const key = (fields = {}) => ({ key: "hall", status: "draft", acceptedId: null, acceptedVersion: null, draftIds: ["hall-v2"], locked: false, stale: false, staleReasons: [], orphaned: false, jobs: [], ...fields });
const row = (stage, keys) => ({ stage, applicable: true, kind: stage, keyed: true, keysError: null, keys });
const accepted = (stage) => row(stage, [key({ key: "", status: "accepted", acceptedId: `${stage}-a`, draftIds: [] })]);
const STAGES = [accepted("film-notes"), accepted("film-look"), accepted("film-design-style"), accepted("film-design-presence"), row("film-design-place", [key()])];

test("the card's review and its needs-change view carry the question's changes; a place's facets are on its review, first version included", () => {
  const snapshot = film([v1, v2], { "hall-v2": FIX });
  const question = snapshot.question;
  const review = filmNextStep({ stages: STAGES, question, questionContent: V2, tab: "references", placeNames: { hall: "Hall" } });
  assert.ok(["choose", "review"].includes(review.phase), review.phase);
  assert.equal(review.changes, question.revision);
  assert.deepEqual(review.lines, [V2.paragraph, "The steel door: The door is dark grey and heavy."], "the place's words and each facet");
  const blocked = { ...question, blocked: true, allowedCommands: ["request-correction"], options: [{ ...question.options[0], blockers: ["One thing to fix."] }] };
  const change = filmNextStep({ stages: STAGES, question: blocked, questionContent: V2, questionFindings: [{ severity: "block", code: "W", path: "paragraph", message: "One thing to fix." }], tab: "references" });
  assert.equal(change.phase, "needs-change");
  assert.equal(change.changes, question.revision);
  const firstQuestion = film([v1]).question;
  const first = filmNextStep({ stages: STAGES.map((entry) => entry.stage === "film-design-place" ? row("film-design-place", [key({ draftIds: ["hall-v1"] })]) : entry),
    question: { ...firstQuestion, blocked: false, allowedCommands: ["accept-planning", "request-correction"] }, questionContent: V1, tab: "references" });
  assert.equal(first.changes, undefined, "nothing to compare on a first version");
  assert.deepEqual(first.lines, [V1.paragraph, "The steel door: The door is grey and heavy."], "the facets are shown on a first version too");
});

/* ------------------------------------------------------------------ the diff itself */

const revisionOf = (scope, how = "base", baseVersion = 1) => ({ baseId: "x", baseVersion, readBase: how !== "guidance", how, scope, sentence: revisionScopeSentence(scope, baseVersion) });

test("the diff strikes removed words and marks added ones with real spaces between words, the unasked parts first (P1, finding 8)", async (context) => {
  const runtime = await componentRuntime();
  context.after(() => runtime.dispose());
  const { RevisionDiff } = await runtime.load("@/components/director/revision-diff");
  const scope = planningRevisionScope("film-design-place", V1, V2, { note: FIX, findings: v1.findings });
  const tree = runtime.render(() => ({ type: RevisionDiff, props: { revision: revisionOf(scope) } }), {});
  const units = renderedNodes(tree, (node) => node.props?.["data-revision-unit"]);
  assert.deepEqual(units.map((node) => [node.props["data-revision-unit"], node.props["data-in-target"]]), [["field:paragraph", "false"], ["facets:door-side", "true"]], "the part not asked for comes first");
  const removed = renderedNodes(units[0], (node) => node.props?.["data-diff"] === "del").map(trim);
  const added = renderedNodes(units[0], (node) => node.props?.["data-diff"] === "add").map(trim);
  assert.deepEqual([removed, added], [["from", "ceiling."], ["low over", "floor."]]);
  /* What the browser shows: no two words run together at a change. */
  assert.match(domText(units[0]), /A lamp hangs from low over the ceiling\. floor\. The floor is dry\./);
  assert.doesNotMatch(domText(tree), /[a-z.](?:from|low|ceiling|floor)[a-z]/);
  assert.match(domText(units[0]), /not asked for/);
  /* Beyond five parts, the rest are one press away; beyond three changes in a part, the rest of its changes too. */
  const many = { ...scope, units: Array.from({ length: 7 }, (_, index) => ({ ...scope.units[0], id: `field:part-${index}`, label: `Part ${index}` })) };
  const folded = runtime.render(() => ({ type: RevisionDiff, props: { revision: revisionOf(many) } }), {});
  assert.match(domText(renderedNodes(folded, (node) => node.props?.["data-revision-more"] === "")[0]), /^Show 2 more/);
  const busy = { ...scope, units: [{ ...scope.units[0], changes: Array.from({ length: 5 }, (_, index) => ({ ...scope.units[0].changes[0], path: `p${index}`, label: `Field ${index}` })), moreChanges: 4 }] };
  const crowded = runtime.render(() => ({ type: RevisionDiff, props: { revision: revisionOf(busy) } }), {});
  assert.match(domText(renderedNodes(crowded, (node) => node.props?.["data-revision-unit-more"] === "")[0]), /^2 more changes here/);
  assert.match(domText(crowded), /…and 4 more changes here, not listed\./);
});

test("a part with one change asked for and one not marks the unasked one; a new pass and Update say what they are and carry no marks", async (context) => {
  const runtime = await componentRuntime();
  context.after(() => runtime.dispose());
  const { RevisionDiff } = await runtime.load("@/components/director/revision-diff");
  const scene = (facetId, exit) => ({ directorSceneId: "s1", placeId: "hall", firstSlot: 0, slotCount: 1, zones: [{ furniture: "door" }], cast: [{ characterId: "c1", entry: "door", exit }], setups: [{ id: "1A", kind: "wide", facetId }] });
  const blocking = planningRevisionScope("film-blocking", { version: 2, scenes: [scene("door-side", null)] }, { version: 2, scenes: [scene(null, "door")] },
    { note: "Give her an exit in each place.", names: { places: { hall: "Hall" }, cast: { c1: "Mara" }, facets: { "hall\u001fdoor-side": "the steel door" } } });
  const mixed = runtime.render(() => ({ type: RevisionDiff, props: { revision: revisionOf(blocking) } }), {});
  const unit = renderedNodes(mixed, (node) => node.props?.["data-revision-unit"] === "scenes:s1|hall")[0];
  assert.match(domText(unit), /^Scene 1 · Hall · partly not asked for/);
  const changes = renderedNodes(unit, (node) => node.props?.["data-revision-change"] !== undefined);
  assert.deepEqual(changes.map((node) => [node.props["data-revision-change"], domText(node)]),
    [["true", "Mara · leaves by: door "], ["false", "Set-up 1A · part of the place (not asked for): the steel door → none"]]);
  const fresh = planningRevisionScope("film-blocking", { version: 2, scenes: [scene("door-side", null)] }, { version: 2, scenes: [scene(null, "door")] }, { note: "The brief.", pass: "fresh" });
  const freshText = domText(runtime.render(() => ({ type: RevisionDiff, props: { revision: revisionOf(fresh, "guidance") } }), {}));
  assert.match(freshText, /^What differs from version 1 · a new pass/);
  assert.doesNotMatch(freshText, /asked for/);
  const carried = planningRevisionScope("film-blocking", { version: 2, scenes: [scene("door-side", null)] }, { version: 2, scenes: [scene(null, "door")] }, { pass: "carried" });
  assert.match(domText(runtime.render(() => ({ type: RevisionDiff, props: { revision: revisionOf(carried, "carried", 3) } }), {})), /^What Update changed from version 3Update carried version 3 forward/);
});

/* ------------------------------------------------------------------ no internal id is ever visible (finding 1) */

/*
 * Every stage, with ids that cannot be mistaken for words: if any of them, any field key, a UUID or an "a:b" id
 * reaches the visible text, the artist would read it. Nothing is named, so every id has to be said by kind.
 */
const UUID_A = "3f2a9e1c-5b7d-4f1e-9a0c-1d2e3f4a5b6c", UUID_B = "7c1d2e3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f";
const IDS = ["mk-1q2w", "pl-7q2x", "pl-8w3v", "pg-3x8k", "pg-4y9m", "fc-9k1z", "fc-2m5r", "pr-5z1q", "pr-6a2w", "ln-4w7e", "ln-9q3t", "st-1x9p", "st-2y8n", "sc-8m2b", "sq-1a2c", "am-5x1d",
  UUID_A, UUID_B, "flux2-klein-base", "z-image-base", "graphite-spot-colour", "speaker-unresolved", "dialogue-unclassified", "match-on-action", "scene-start", "brain-proposal"];
const KEYS = ["mysteryKey", "facetId", "paletteGroupId", "locationId", "characterId", "placeId", "allowedPlaceIds", "setupId", "coverageLineIds", "sceneId", "styleId", "practicalLights", "headAngles", "renderedAs"];
const fixtures = () => {
  const placeOf = (palette, facet, location, through) => ({ id: "pl-7q2x", name: "Iron Hall", kind: "built", paragraph: "An iron hall.", practicalLights: ["one lamp"], furniture: ["iron gate"],
    timeOfDay: "night", paletteGroupId: palette, surfaces: ["dry"], allowedSceneIds: ["sc-8m2b"], ...(location ? { locationId: location } : {}),
    facets: [{ id: facet, subject: "the iron gate", paragraph: "Its bars are cold." }], passages: [{ placeId: "pl-8w3v", through }] });
  const blockingOf = (person, facet, zone) => ({ version: 2, sceneId: "sc-8m2b", scenes: [{ directorSceneId: "sc-8m2b", placeId: "pl-7q2x", locationId: UUID_A, timeOfDay: "night", firstSlot: 0, slotCount: 2,
    zones: [], unseen: [], reading: { pictureSha256: "a".repeat(64) }, axis: { a: "iron gate", b: person }, cameraSide: "near",
    setups: [{ id: "1A", kind: "wide", from: null, toward: "iron gate", facetId: facet }], cast: [{ characterId: person, entry: "iron gate", exit: null, path: [{ slot: 1, zone }] }] }] });
  const line = (id) => ({ status: "unvoiced", line: { id, sceneId: "sc-8m2b", speaker: null, speakerText: null, spoken: { start: 0, end: 3 }, text: "We go.", characterId: null },
    speakerBinding: { origin: "unresolved", characterId: null } });
  const shotsOf = (version, setup, person, prop, place, cover) => ({ version: 1, preview: { shots: [] }, plan: { version, sceneId: "sc-8m2b", fps: 24, startFrame: 0, durationFrames: 72, shots: [{
    id: "film-shot-1", sceneId: "sc-8m2b", slot: 0, title: "Arrival", startFrame: 0, durationFrames: 72, dialogue: [line("ln-4w7e")], coverageLineIds: cover,
    visual: { words: "She waits.", placeId: place, facetId: "fc-9k1z", placement: "left", presence: { kind: "cast", characterId: person }, props: [prop], frame: { kind: "single", size: "wide" },
      motion: { subject: "She waits.", move: "", envStems: [], destination: null }, lane: "subject-hold" },
    continuity: { purpose: "action", cut: setup === "1A" ? "scene-start" : "match-on-action", setupId: setup, cast: [{ characterId: person, inFrame: true,
      start: { zone: "iron gate", facing: person, holding: null, eyeline: UUID_B }, end: { zone: "iron gate", facing: null, holding: null, eyeline: null } }] } }] } });
  const styleOf = (engine, medium, angle) => ({ world: "A cold world.", lightLaw: "Low light.", grade: "cool", formatTags: "", treatment: "", styleName: "Iron",
    paletteGroups: [{ id: "pg-3x8k", names: ["slate"], groupPhrase: "slate greys" }], pieceRules: { maxPeoplePerShot: 2, headAngles: [{ turn: angle, weight: 1 }] },
    sketch: { medium, engine, fidelity: "loose", figures: "people" } });
  const presenceOf = (person, upper) => ({ embodiment: "human", people: [{ characterId: person, pronoun: "she", form: "a woman", wardrobe: { text: { upper, full: "", hand: "", back: "" }, origin: "brain-proposal" } }],
    nonPerson: [{ name: "Moth", renderedAs: "a moth", phrases: ["a moth"] }] });
  const propsOf = (where) => ({ props: [{ id: "pr-5z1q", phrase: "a brass key", sizeAnchor: "hand-sized", allowedPlaceIds: [where], maxShare: 0.2, kind: "object", nearHead: "never" }] });
  const anglesOf = (facet, toward) => ({ version: 1, places: [{ placeId: "pl-7q2x", angles: [{ id: "pl-7q2x:side", kind: "side", toward, from: "left", facetId: facet, why: "w", instruction: "i" }] }] });
  const lookOf = (style, person, place) => ({ version: 1, chosen: null, pitches: [{ letter: "A", title: "Iron", logline: "A walk.", places: [{ id: "pl-7q2x", name: "Iron Hall", paletteGroup: "pg-3x8k", locationId: place }],
    palette: [{ name: "slate", hex: "#445566", role: "base", group: "pg-3x8k" }], medium: { family: "drawn", phrase: "ink" }, styleId: style, castForm: "people",
    cast: [{ characterId: person, form: "a woman", why: "lead" }], story: [{ sceneId: "sc-8m2b", intention: "She arrives.", placeIds: ["pl-7q2x"] }],
    keyFrames: [{ title: "Arrival", sceneId: "sc-8m2b", placeId: "pl-7q2x", presence: "cast", characterId: person, size: "wide", words: "She waits." }], risks: [] }] });
  const scenesOf = (place, frames) => ({ version: 1, totalFrames: frames, status: "ready", conflicts: [], target: null, scenes: [{ sceneId: "sc-8m2b", sceneNumber: 1, startFrame: 0, durationFrames: frames,
    timing: { origin: "proposed", durationFrames: frames, reason: "r" }, intention: "x", slots: [{ slot: 0, startFrame: 0, durationFrames: frames, placeId: place, intention: "a" }],
    sequences: [{ id: "sq-1a2c", title: "Arrival", intention: "She arrives.", firstSlot: 0, slotCount: 1 }] }] });
  const notesOf = (person, code) => ({ version: 1, source: { words: "x" }, sourceSha256: "a".repeat(64), scenes: [{ id: "sc-8m2b", order: 1, source: { start: 0, end: 4 }, heading: null, duration: null,
    dialogue: [{ id: "ln-4w7e", sceneId: "sc-8m2b", speaker: null, speakerText: "MARA", spoken: { start: 0, end: 3 }, text: "We go.", characterId: person }] }],
    ambiguities: [{ id: "am-5x1d", status: "unresolved", code, reason: "Who speaks?", spans: [] }] });
  return [
    ["film-design-place", placeOf("pg-3x8k", "fc-9k1z", null, "iron gate"), { ...placeOf("pg-4y9m", "fc-2m5r", UUID_A, "the iron gate"), mysteryKey: "mk-1q2w" }],
    ["film-blocking", blockingOf(UUID_A, "fc-9k1z", "iron gate"), blockingOf(UUID_B, null, "far wall")],
    ["film-shots", shotsOf(2, "1A", UUID_A, "pr-5z1q", "pl-7q2x", []), shotsOf(2, "2B", UUID_B, "pr-6a2w", "pl-7q2x", ["ln-9q3t"])],
    ["film-shots", shotsOf(1, "1A", UUID_A, "pr-5z1q", "pl-7q2x", []), shotsOf(1, "1A", UUID_B, "pr-5z1q", "pl-8w3v", [])],
    ["film-design-style", styleOf("flux2-klein-base", "graphite-spot-colour", "three-quarter"), styleOf("z-image-base", "graphite", "profile")],
    ["film-design-presence", presenceOf(UUID_A, "She wears a coat."), presenceOf(UUID_A, "She wears a cloak.")],
    ["film-design-props", propsOf("pl-7q2x"), propsOf("pl-8w3v")],
    ["film-design-angles", anglesOf("fc-9k1z", "iron gate"), anglesOf("fc-2m5r", "far wall")],
    ["film-look", lookOf("st-1x9p", UUID_A, null), lookOf("st-2y8n", UUID_B, UUID_B)],
    ["film-scenes", scenesOf("pl-7q2x", 72), scenesOf("pl-8w3v", 96)],
    ["film-notes", notesOf(UUID_A, "speaker-unresolved"), notesOf(UUID_B, "dialogue-unclassified")],
  ];
};

test("a held prop, an eyeline, a facing and a line's end are said by their schema's table or by kind, whatever the id's shape (fix round 3, part 1 item 1)", async (context) => {
  const runtime = await componentRuntime();
  context.after(() => runtime.dispose());
  const { RevisionDiff } = await runtime.load("@/components/director/revision-diff");
  /* Real prop ids are word slugs with no digit; a person id can be one too. None of them may be shown as it is. */
  const ids = ["loose-cable", "fractal-gate", "ash-runner", "moss-walker"];
  const state = (holding, eyeline, facing) => ({ zone: "iron gate", facing, holding, eyeline });
  const shotsOf = (holding, eyeline, facing) => ({ version: 1, preview: { shots: [] }, plan: { version: 2, sceneId: "u", fps: 24, startFrame: 0, durationFrames: 72,
    blocking: { version: 2, sceneId: "u", scenes: [{ directorSceneId: "s", placeId: "p", zones: [{ furniture: "iron gate" }, { furniture: "far wall" }], unseen: [] }] },
    shots: [{ id: "x", sceneId: "u", slot: 0, title: "T", startFrame: 0, durationFrames: 72, dialogue: [], coverageLineIds: [], visual: { words: "She waits.", frame: {}, motion: {} },
      continuity: { purpose: "action", cut: "continuous", setupId: "1A", cast: [{ characterId: "ash-runner", inFrame: true, start: state(holding, eyeline, facing), end: state(null, null, null) }] } }] } });
  const before = shotsOf("loose-cable", "fractal-gate", "moss-walker"), after = shotsOf("fractal-gate", "loose-cable", "far wall");
  const blockingOf = (end) => ({ version: 2, sceneId: "u", scenes: [{ directorSceneId: "s", placeId: "p", zones: [{ furniture: "iron gate" }], unseen: [], axis: { a: "iron gate", b: end }, setups: [], cast: [] }] });
  for (const [stage, a, b] of [["film-shots", before, after], ["film-blocking", blockingOf("ash-runner"), blockingOf("moss-walker")]]) {
    for (const names of [{}, { props: { "loose-cable": "a loose cable", "fractal-gate": "a fractal gate" } }]) {
      const scope = planningRevisionScope(stage, a, b, { note: null, names });
      const text = visibleText(runtime.render(() => ({ type: RevisionDiff, props: { revision: revisionOf(scope) } }), {}));
      for (const id of ids) assert.ok(!text.includes(id), `${stage}: "${id}" visible in: ${text}`);
    }
  }
  const named = planningRevisionScope("film-shots", before, after, { note: null, names: { props: { "loose-cable": "a loose cable", "fractal-gate": "a fractal gate" } } });
  const said = named.units[0].changes.map((change) => [change.label, change.before, change.after, change.note]);
  assert.deepEqual(said, [["Person 1 · starts facing", null, null, "a different person or part of the place was chosen"], ["Person 1 · starts holding", "a loose cable", "a fractal gate", null],
    ["Person 1 · starts looking at", "a fractal gate", "a loose cable", null]], "a prop through its table; a zone by its own phrase; an unnamed person by kind");
});

test("no stage's diff shows an internal id, slug, key or enum value, as the artist reads it", async (context) => {
  const runtime = await componentRuntime();
  context.after(() => runtime.dispose());
  const { RevisionDiff } = await runtime.load("@/components/director/revision-diff");
  for (const [stage, before, after] of fixtures()) {
    for (const pass of ["correction", "fresh"]) {
      const scope = planningRevisionScope(stage, before, after, { note: "Change only the ending.", pass });
      assert.ok(scope.units.length > 0, `${stage}: the fixture changes something`);
      const text = visibleText(runtime.render(() => ({ type: RevisionDiff, props: { revision: revisionOf(scope, pass === "fresh" ? "guidance" : "base") } }), {}));
      for (const id of [...IDS, ...KEYS]) assert.ok(!text.includes(id), `${stage}: "${id}" is visible in: ${text}`);
      assert.doesNotMatch(text, /\b[0-9a-f]{8}-[0-9a-f]{4}-/i, `${stage}: a UUID`);
      assert.doesNotMatch(text, /\b[a-z]+[A-Z][A-Za-z]*\b/, `${stage}: a camelCase key in: ${text}`);
      assert.doesNotMatch(text, /\b[\w-]+:[\w-]+\b/, `${stage}: an a:b id in: ${text}`);
    }
  }
});

/* ------------------------------------------------------------------ fix round 3, part 2 */

test("a planning answer whose reply names a question that has changed gets a fixed reply: what it answered, that nothing was queued, the current question and its presses (fix round 3, part 2 C)", () => {
  const snapshot = film([v1, v2], { "hall-v2": FIX }), current = snapshot.question, name = planningStageName("film-design-place");
  const answered = `director-question:${v1.id}:${v1.contentSha}`;
  const presses = current.blocked ? "reply to it with what to change" : `press “Accept ${name}”, or reply to it with what to change`;
  const expected = `That reply answered ${name} · Hall version 1, which has changed since: nothing was queued. The current question is ${name} · Hall version 2: ${presses}.`;
  for (const text of ["Fix the door.", "Revise it: the lamp hangs low.", "Correct the floor to wet.", "Yes."]) {
    assert.throws(() => typedDirectorPlanningCommand(text, snapshot, answered), (error) => error.status === 409 && error.message === expected, text);
  }
  /* A reply to anything that is not a planning question (a story draft waiting) is no planning command and no fixed reply here. */
  assert.equal(typedDirectorPlanningCommand("Fix the ending.", snapshot, "story-draft-message"), null);
  /* Owned elsewhere: a camera move keeps its own fixed answer. */
  assert.equal(typedDirectorPlanningCommand("Fix the camera to a slow pan left across the water.", snapshot, answered), null);
  /* The current question's own reply is still its correction. */
  assert.equal(typedDirectorPlanningCommand("Fix the door.", snapshot, current.binding.messageId).kind, "request-correction");
  /* A version the record no longer holds is said as an earlier question. */
  assert.throws(() => typedDirectorPlanningCommand("Fix the door.", snapshot, "director-question:gone:abc"), (error) => /^That reply answered an earlier question, which has changed since: nothing was queued\./.test(error.message));
});

test("the libraries are read for names only when the question carries a revision, and read again only when their marker moves (fix round 3, part 2, cost)", async () => {
  const presence = { ...place("cast-v1", 1, { embodiment: "human", people: [], nonPerson: [] }, {}, { status: "accepted" }), kind: "film.design.presence", key: "", planningJobId: "job-cast-v1" };
  const stages = [{ stage: "film-design-presence", kind: "film.design.presence", applicable: true, keys: [{ key: "", orphaned: false, jobs: [] }], keysError: null },
    { stage: "film-design-place", kind: "film.design.place", applicable: true, keys: [{ key: "hall", orphaned: false, jobs: [] }], keysError: null }];
  const project = { ...mkProject([]), id: PROJECT, kind: "visual", song: null, storyboardBoard: { concepts: [], panels: [] } };
  let reads = 0;
  const read = (versions, marker) => readDirectorConversation(project, {
    messages: async () => [], table: async () => ({ body: { stages } }), proofAuthorizations: async () => [],
    stage: async (_id, name) => ({ body: { versions: name === "film-design-presence" ? [presence] : versions } }),
    characters: async () => { reads++; return [{ id: "c1", name: "Mara" }]; },
    locations: async () => [], locationSelection: async () => { throw new Error("no picture"); },
    ...(marker ? { revisionLibraryMarker: async () => marker } : {}) }, { mediaEvidence: false });
  const first = await read([v1]);
  assert.equal(first.question?.revision, undefined, "a first version carries no revision");
  assert.equal(reads, 0, "no revision to show: the character library is not read");
  const revised = await read([v1, v2]);
  assert.ok(revised.question.revision, "a revised version carries its revision");
  assert.equal(reads, 1, "a revision to show: read once");
  const marker = `marker-${Date.now()}-${Math.random()}`;
  await read([v1, v2], marker); await read([v1, v2], marker);
  assert.equal(reads, 2, "under one marker the names are read once and kept");
  await read([v1, v2], `${marker}-moved`);
  assert.equal(reads, 3, "a moved marker reads them again");
});
