/**
 * THE CAST'S CHECKS, FIXED WITHOUT A LOOP (owner, 2026-11-17: "i keep trying to fix with director thrid try not
 * working"). Four cast versions in a row came back flagged: "Fix this with the Director" sent a fresh pass a note that
 * named the flagged part by its path ("nonPerson[0].phrases[0]") and asked it to "keep everything else as it is", but
 * a fresh pass never sees the version it corrects, so each one wrote the cast again from the story, whose own words
 * ("pulsing with internal light") are what the checks flag. Now the note carries the flagged words and the correction
 * names the draft as its base, which the planner reads whole (2026-11-20; until then the draft rode in the note, and
 * only when it fitted), the card reads findings in the draft's own words, and the artist can reword a flagged part
 * themselves: saved as the next draft, checked again by the cast's own checks, never accepted by the save.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { filmFindingLine, filmFindingTarget, filmFixNote, filmNextStep, filmSetFindingText } from "@/lib/director/film-next-step";
import { PLANNING_NOTE_MAX_CHARS } from "@/lib/projects/planning/staleness";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
/* The owner's cast version 5, as recorded. */
const V5 = { embodiment: "photographic", people: [{ characterId: "bw-1", form: "a woman", pronoun: "she", relativeScale: "human", wardrobe: null }],
  nonPerson: [{ name: "LTX 2.5 Artifact", renderedAs: "a smooth, obsidian cylinder", phrases: ["pulsing with internal light", "shining out through splits across its surface"] }] };
const MUSIC = "\"nonPerson[0].phrases[0]\" writes the music into the picture (pulsing). A sound draws nothing, or is drawn as a screen, a graphic or a thing that shares the word; show what the music does to the world's matter.";
const FINDING = { code: "MUSICWORD", match: "pulsing", message: MUSIC, path: "nonPerson[0].phrases[0]", severity: "gate" };

test("a finding reads in the draft's own words, and rewording one part changes that part only", () => {
  assert.deepEqual(filmFindingTarget(V5, "nonPerson[0].phrases[0]"), { text: "pulsing with internal light", owner: "LTX 2.5 Artifact" });
  assert.deepEqual(filmFindingTarget(V5, "nonPerson[0].renderedAs"), { text: "a smooth, obsidian cylinder", owner: "LTX 2.5 Artifact" });
  assert.equal(filmFindingTarget(V5, "people"), null, "a path to a list is not words to reword");
  assert.equal(filmFindingTarget(V5, "nonPerson[3].phrases[0]"), null);
  assert.equal(filmFindingTarget(V5, "constructor.name"), null, "only the draft's own fields are read");
  assert.equal(filmFindingLine(MUSIC, V5).slice(0, 70), "“pulsing with internal light” (LTX 2.5 Artifact) writes the music into");
  assert.equal(filmFindingLine("The cast must name the pitch's cast.", V5), "The cast must name the pitch's cast.", "a finding with no path reads as written");
  const changed = filmSetFindingText(V5, "nonPerson[0].phrases[0]", "glowing from deep inside");
  assert.deepEqual(changed, { ...V5, nonPerson: [{ ...V5.nonPerson[0], phrases: ["glowing from deep inside", V5.nonPerson[0].phrases[1]] }] });
  assert.equal(V5.nonPerson[0].phrases[0], "pulsing with internal light", "the recorded draft is never changed in place");
  assert.equal(filmSetFindingText(V5, "people", "x"), null);
});

/*
 * The draft no longer rides in the note (2026-11-20): a correction names it as its base and the planner reads it whole as
 * "the version being revised" (tests/planning-correction-base.test.mjs). On Four Seasons take 2 no place or shot list
 * fitted the note, so the fix rewrote from scratch.
 */
test("the Director's fix says what the checks found and the flagged words to leave out, and leaves the draft to its base", () => {
  const note = filmFixNote([MUSIC], { content: V5, words: ["pulsing"] });
  assert.equal(note, "Correct the version being revised. Change only what the checks found, and keep every other part of it exactly as written:"
    + `\n- ${filmFindingLine(MUSIC, V5)}\nUse none of these words anywhere in it, even where the story does: “pulsing”.`);
  assert.match(note, /\n- “pulsing with internal light” \(LTX 2\.5 Artifact\) writes the music into the picture/);
  assert.doesNotMatch(note, /The current version:|"nonPerson"/, "the draft travels as the correction's base, never squeezed into the note");
  const huge = { ...V5, nonPerson: Array.from({ length: 40 }, (_, at) => ({ name: `Thing ${at}`, renderedAs: "a long description of a thing ".repeat(3), phrases: ["glowing"] })) };
  const many = Array.from({ length: 60 }, (_, at) => `Finding ${at}: ${"a flagged sentence ".repeat(4)}`);
  assert.ok(filmFixNote(many, { content: huge, words: ["pulsing"] }).length <= PLANNING_NOTE_MAX_CHARS, "the note stays under the cap");
  assert.equal(filmFixNote(["A plain finding."]), "Fix what the checks found, and keep everything else as it is:\n- A plain finding.", "without a draft the note is as before");
});

const key = (fields = {}) => ({ key: "", status: "draft", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: ["cast-5"], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 1 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: false, keysError: null, keys });
const accepted = (id) => key({ status: "accepted", acceptedId: id, acceptedVersion: 3, draftIds: [] });
const STAGES = [row("film-notes", [accepted("n")]), row("film-look", [accepted("l")]), row("film-design-style", [accepted("s")]), row("film-design-presence", [key()])];
const QUESTION = { binding: { messageId: "q", projectId: "film-p", stage: "film-design-presence", key: "", artifactId: "cast-5", artifactVersion: 5, contentSha: "c", inputsSha: "i" },
  options: [{ value: "accept", label: "Accept Film cast", detail: "", blockers: [MUSIC] }], blocked: true, status: "draft", allowedCommands: ["request-correction"], title: "Film cast · version 5 · your review" };
const step = (fields = {}) => filmNextStep({ stages: STAGES, question: QUESTION, questionContent: V5, questionFindings: [FINDING], tab: "references", ...fields });

test("the owner's version 5: the card names the phrase, offers it to reword, and its Director fix names the draft it revises", () => {
  const view = step();
  assert.equal(view.phase, "needs-change");
  assert.equal(view.body, "The checks found one thing to fix before you can accept it. The Director can fix it: this is its own writing, and nothing you did.");
  assert.deepEqual(view.lines, [filmFindingLine(MUSIC, V5)]);
  assert.doesNotMatch(view.lines[0], /nonPerson\[/, "no path in front of the artist");
  assert.deepEqual(view.reword.targets, [{ path: "nonPerson[0].phrases[0]", text: "pulsing with internal light", owner: "LTX 2.5 Artifact",
    why: "writes the music into the picture (pulsing). A sound draws nothing, or is drawn as a screen, a graphic or a thing that shares the word; show what the music does to the world's matter." }]);
  assert.deepEqual([view.reword.stage, view.reword.key, view.reword.artifactId], ["film-design-presence", "", "cast-5"]);
  assert.equal(view.primary.action.kind, "director-fix");
  assert.equal(view.primary.action.note, filmFixNote([MUSIC], { content: V5, words: ["pulsing"] }));
  assert.equal(view.primary.action.revises, "cast-5", "the fix names version 5 as the version being revised");
  assert.equal(step({ stages: [...STAGES.slice(0, 3), row("film-design-presence", [key({ locked: true })])] }).reword, null, "a locked key is not reworded");
  assert.equal(step({ questionFindings: [{ ...FINDING, path: "people" }] }).reword, null, "a finding that points at no words offers nothing to reword");
});

/* ------------------------------------------------------------------ mounted */

test("mounted, the artist rewords the phrase and saves it as the next draft of exactly that version, with only that phrase changed and nothing accepted", async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const project = { ...mkProject([]), id: "film-p", name: "Bandwidth and the Pulse", kind: "visual", targetDurationSeconds: 180 };
  const snapshot = { messages: [], question: QUESTION, summary: "", state: { planningStages: STAGES, proofs: [], proofAuthorizations: [], preference: null, error: null, story: null, assets: null,
    artifacts: [{ id: "cast-5", kind: "film.design.presence", key: "", status: "draft", version: 5, stale: false, content: V5, findings: [FINDING] }] } };
  const writes = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if ((init.method ?? "GET") !== "GET") { writes.push({ method: init.method, path, body: JSON.parse(init.body) }); return Response.json({ artifact: { id: "cast-6" }, projection: { status: "none" } }); }
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-next-step", "@/components/director/film-cast-gallery"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const { directorProgram } = await import("@/lib/director/program");
  let refreshed = 0;
  const table = { current: true, stages: STAGES, error: null, build: null, refresh: async () => { refreshed++; } };
  const draw = () => runtime.render(() => ({ type: FilmNextStep, props: { project, table, program: directorProgram(project, [], { planningStages: STAGES }), tab: "references", onNavigate() {} } }), {});
  const settle = async () => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };
  let tree = await settle();
  const button = (label) => renderedNodes(tree, (node) => node.type === "button" && flat(node) === label)[0];
  assert.match(flat(tree), /“pulsing with internal light” \(LTX 2\.5 Artifact\) writes the music into the picture/);
  assert.ok(button("Fix this with the Director") && button("Tell the Director"));
  button("Change the words yourself").props.onClick();
  tree = await settle();
  const form = renderedNodes(tree, (node) => node.props?.["data-film-reword"] !== undefined)[0];
  assert.ok(form, "the reword form opens");
  const field = renderedNodes(form, (node) => node.type === "textarea")[0];
  assert.equal(field.props.value, "pulsing with internal light");
  assert.ok(field.props.rows >= 3, "a flagged part is edited whole, in a box that grows with it, never a one-line field that cuts it off");
  assert.equal(button("Save my words · no GPU").props.disabled, true, "nothing to save until the words change");
  field.props.onChange({ target: { value: "glowing from deep inside" } });
  tree = await settle();
  button("Save my words · no GPU").props.onClick();
  tree = await settle();
  assert.deepEqual(writes, [{ method: "PUT", path: "/api/projects/film-p/planning/film-design-presence",
    body: { key: "", content: filmSetFindingText(V5, "nonPerson[0].phrases[0]", "glowing from deep inside"), baseArtifactId: "cast-5", mode: "draft" } }]);
  assert.ok(refreshed >= 1, "the stage table is read again after the save");
  assert.equal(renderedNodes(tree, (node) => node.props?.["data-film-reword"] !== undefined).length, 0, "the form closes once saved");
});

/* ------------------------------------------------------------------ the server */

test("the real cast PUT records the artist's words as the next unlocked draft, checked by the cast's own checks, and accepts nothing", async (t) => {
  const { fixture, store, artifacts } = await import("./film-projection-writer-fixture.mjs");
  const route = await import("@/app/api/projects/[projectId]/planning/[stage]/route");
  const { filmPresenceStage } = await import("@/lib/projects/planning/stages/film-design");
  const { cockpitDb } = await import("@/lib/server/sqlite");
  t.mock.method(globalThis, "fetch", async () => { throw new Error("A draft edit must not contact a model, renderer or service."); });
  const f = await fixture();
  const project = await store.getProject(f.project.id);
  const flagged = { ...structuredClone(f.material.presence), nonPerson: [{ name: "Brass Lamp", renderedAs: "a brass desk lamp", phrases: ["pulsing with internal light"] }] };
  const base = artifacts.createPlanningDraft({ projectId: project.id, kind: filmPresenceStage.kind, key: "", schemaVersion: filmPresenceStage.schemaVersion ?? 1,
    passVersion: filmPresenceStage.passVersion, origin: "brain", inputs: await filmPresenceStage.inputs(project, ""), content: flagged });
  const accepted = artifacts.currentAcceptedPlanningArtifact(project.id, filmPresenceStage.kind, "");
  const work = () => Object.fromEntries(["planning_jobs", "cockpit_jobs", "room_passes"].map((table) => [table, Number(cockpitDb().prepare(`SELECT count(*) AS count FROM ${table}`).get().count)]));
  const put = async (body) => {
    const response = await route.PUT(new Request("http://film.test/api", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ projectId: project.id, stage: "film-design-presence" }) });
    return { status: response.status, body: await response.json() };
  };
  const before = work();
  const still = await put({ mode: "draft", key: "", baseArtifactId: base.id, content: flagged });
  assert.equal(still.status, 200, JSON.stringify(still.body));
  assert.ok(still.body.artifact.findings.some((finding) => finding.code === "MUSICWORD" && finding.path === "nonPerson[0].phrases[0]"), "the artist's words meet the same checks");
  const reworded = { ...flagged, nonPerson: [{ ...flagged.nonPerson[0], phrases: ["glowing from deep inside"] }] };
  const saved = await put({ mode: "draft", key: "", baseArtifactId: still.body.artifact.id, content: reworded });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const artifact = saved.body.artifact;
  assert.deepEqual([artifact.status, artifact.origin, artifact.locked, artifact.version], ["draft", "artist-edit", false, still.body.artifact.version + 1]);
  assert.deepEqual(artifact.content, reworded, "recorded exactly as the artist wrote it");
  assert.equal(artifact.findings.some((finding) => finding.code === "MUSICWORD"), false);
  assert.equal(artifact.metrics.editedFrom, still.body.artifact.id);
  assert.deepEqual(saved.body.projection, { status: "none" });
  assert.equal(artifacts.currentAcceptedPlanningArtifact(project.id, filmPresenceStage.kind, "")?.id, accepted?.id, "the accepted cast is unchanged");
  assert.deepEqual(work(), before, "no pass, job or room ran");
  const stale = await put({ mode: "draft", key: "", baseArtifactId: base.id, content: reworded });
  assert.ok(stale.status >= 400 && stale.status < 500, "an edit of a version that is no longer the newest is refused");
});

/* Four Seasons take 4, 2026-11-20: "Shot 2" (counted from 1) was read as slot 2, and shot 2's door was written into shot 3. */
test("the Fix note names each flagged shot by the slot the planner's rows carry, as well as its number", async () => {
  const { filmFixNote, filmFindingWithSlot } = await import("@/lib/director/film-next-step");
  const note = filmFixNote([
    'Shot 2 shows "heavy wooden door" (set-up 1A looks toward it), but its still\'s words never name it.',
    "Shot 9 repeats shot 8's set-up 2A and size with nothing changed between them.",
    'In shot 12, the camera ends on "stone bridge", which the shot\'s picture never shows.',
  ], { content: { version: 2, shots: [] } });
  assert.match(note, /- Shot 2 \(slot 1\) shows "heavy wooden door"/);
  assert.match(note, /- Shot 9 \(slot 8\) repeats shot 8 \(slot 7\)'s set-up 2A/);
  assert.match(note, /- In shot 12 \(slot 11\), the camera ends on/);
  assert.equal(filmFindingWithSlot("Shot 2 (slot 1) shows it."), "Shot 2 (slot 1) shows it.", "never twice");
  assert.equal(filmFindingWithSlot("Three shots hold."), "Three shots hold.");
});
