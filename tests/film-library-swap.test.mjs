/**
 * SWAP OR REMOVE ANYTHING IN YOUR WORLD WITHOUT STARTING OVER (owner, 2026-11-16, after choosing a look: "what happens
 * if we need to delete something does it need to redo it again... like if I removed bandwidth because it was the wrong
 * one... make it optional but also make sure it doesnt impact anything down the road").
 *
 * Held here, against a whole accepted Film chain (notes, look A, style, cast, the place "hall", props, scene timing,
 * shot lists) whose versions were all recorded BEFORE swaps existed, so every reading below is an old record read
 * migration-safely, never rewritten:
 *   1. the project PATCH validates a swap or removal: it names a record the film uses, and a replacement of the same
 *      kind the film does not use yet; a refused one writes nothing;
 *   2. the preview says exactly what would go out of date and what stays, from what each version recorded, and writes
 *      nothing;
 *   3. removing a picked place no accepted version uses puts NOTHING out of date;
 *   4. removing the place the chosen look stages a scene in stales exactly the look and that place's design now, and
 *      the scene timing and shot lists once the look is updated; the style, cast and props stay;
 *   5. swapping the cast character stales exactly the look and the cast now; Update copies the accepted look with only
 *      the binding replaced (letter, title, palette, rule, places, frames), as a draft the artist accepts with one press;
 *      after that press the style, the place and the props are still current, and the cast carries forward the same way;
 *   6. a locked look is never carried forward;
 *   7. a pass admitted before a swap refuses to plan from the swapped library.
 */
import { register } from "node:module";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);
const { fixture, store, artifacts, sources, accepted } = await import("./film-projection-writer-fixture.mjs");
const characters = await import("@/lib/projects/character-store");
const locations = await import("@/lib/projects/location-store");
const projectRoute = await import("@/app/api/projects/[projectId]/route");
const libraryRoute = await import("@/app/api/projects/[projectId]/film-library/route");
const previewRoute = await import("@/app/api/projects/[projectId]/film-library/preview/route");
const carryRoute = await import("@/app/api/projects/[projectId]/film-library/carry-forward/route");
const routes = await import("@/lib/projects/planning/planning-route-server");
const { validateProjectPatch } = await import("@/lib/projects/validate");
const { planningArtifactStaleness } = await import("@/lib/projects/planning/staleness");
const { currentFilmStageContext } = await import("@/lib/projects/planning/film-stage-kit");
const { filmLookStageDefinition, registerFilmLookStage } = await import("@/lib/projects/planning/stages/film-look");
const { filmStyleStage, filmPresenceStage, filmPlaceStage, filmPropsStage, filmAnglesStage, registerFilmDesignStages } = await import("@/lib/projects/planning/stages/film-design");
const { filmSceneStage, filmShotDecisionInputs, registerFilmPlanStages } = await import("@/lib/projects/planning/stages/film-plan");
const { registerFilmNotesStage } = await import("@/lib/projects/planning/stages/film-notes");
const offs = [registerFilmNotesStage(), registerFilmLookStage(), registerFilmDesignStages(), registerFilmPlanStages()];
after(() => offs.forEach((off) => off()));

const json = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (projectId) => ({ params: Promise.resolve({ projectId }) });
const patch = (projectId, body) => projectRoute.PATCH(new Request("http://sandbox/api/projects", { ...json(body), method: "PATCH" }), ctx(projectId));
const preview = async (projectId, filmLibrary) => { const response = await previewRoute.POST(new Request("http://sandbox/api", json({ filmLibrary })), ctx(projectId)); return { status: response.status, body: await response.json() }; };
const carry = async (projectId, stage) => { const response = await carryRoute.POST(new Request("http://sandbox/api", json({ stage })), ctx(projectId)); return { status: response.status, body: await response.json() }; };
const libraryView = async (projectId) => (await libraryRoute.GET(new Request("http://sandbox/api"), ctx(projectId))).json();
const KINDS = ["film.notes", "film.look", "film.design.style", "film.design.presence", "film.design.place", "film.design.props", "film.scenes", "film.shots"];
const allVersions = (projectId) => KINDS.flatMap((kind) => artifacts.listPlanningArtifactsOfKind(projectId, kind));
const keyOf = (row) => `${row.stage}${row.key ? `:${row.key}` : ""}`;

/**
 * The fixture's whole accepted chain, recorded again against a film whose library holds: the cast character and two
 * library places picked, the chosen look's "hall" staged in one of them (`used`), the other (`unused`) bound by
 * nothing; plus a second character (`zero`) and place (`spare`) in the library to swap for. Every record is made
 * before the chain is recorded, so nothing is out of date to begin with.
 */
async function world({ editTitle = null } = {}) {
  const f = await fixture();
  const used = await locations.createLocation({ name: `Deep Core ${randomUUID()}`, description: "A round chamber of humming server pillars." });
  const unused = await locations.createLocation({ name: `Glitch Vault ${randomUUID()}`, description: "A vault of broken screens." });
  const spare = await locations.createLocation({ name: `Neon Gutter ${randomUUID()}`, description: "A wet alley of signs." });
  const zero = await characters.createCharacter({ name: `Zero ${randomUUID()}`, description: "" });
  await characters.updateCharacter(zero.id, { castForm: { embodiment: "human", form: "a man in a long coat", pronoun: "he" } });
  await store.updateProject(f.project.id, { filmLibrary: { locationIds: [used.id, unused.id], characterIds: [f.character.id] } });
  let project = await store.getProject(f.project.id);
  const look = structuredClone(f.rows.find((row) => row.kind === "film.look").content);
  look.pitches[0].places[0].locationId = used.id;
  if (editTitle) look.pitches[0].title = editTitle;
  const put = async (kind, key, content, inputs) => { const row = accepted(project.id, kind, key, content, inputs); project = await store.getProject(f.project.id); return row; };
  const lookRow = await put("film.look", "", look, await filmLookStageDefinition.inputs(project, ""));
  await put("film.design.style", "", f.material.style, await filmStyleStage.inputs(project, ""));
  await put("film.design.presence", "", f.material.presence, await filmPresenceStage.inputs(project, ""));
  await put("film.design.place", "hall", { ...f.material.places[0], locationId: used.id }, await filmPlaceStage.inputs(project, "hall"));
  await put("film.design.props", "", f.material.props, await filmPropsStage.inputs(project, ""));
  await put("film.design.angles", "", { version: 1, places: [{ placeId: "hall", angles: [] }] }, await filmAnglesStage.inputs(project, ""));
  await put("film.scenes", "", f.scenePlan, await filmSceneStage.inputs(project, ""));
  /* These are version-1 shot lists, which read no blocking: they record what a version-1 list reads (film-shots@5 adds the blocking). */
  for (const shot of f.shots) await put("film.shots", shot.key, shot.content, await filmShotDecisionInputs(shot.content)(project, shot.key));
  return { f, project: await store.getProject(f.project.id), used, unused, spare, zero, look: lookRow };
}

async function table(projectId) {
  const read = await routes.readPlanningStageTable(projectId);
  return read.body.stages.filter((row) => row.stage.startsWith("film-")).flatMap((row) => row.keys.filter((key) => !key.orphaned).map((key) => ({ ...key, stage: row.stage })));
}
const outOfDate = async (projectId) => (await table(projectId)).filter((key) => key.stale).map(keyOf).sort();

test("the starting chain is current: every Film version accepted, nothing out of date", async () => {
  const w = await world();
  /*
   * This film's shot lists are version 1, planned before blockings existed: its blocking keys are offered, never run. Its
   * place is kept in the library with no picture yet, so a blocking (film-blocking@2) waits for one to read, and says so.
   */
  const all = await table(w.project.id), rows = all.filter((row) => row.stage !== "film-blocking");
  assert.deepEqual(all.filter((row) => row.stage === "film-blocking").map((row) => [row.status, row.acceptedId, row.missingSummary]),
    w.f.shots.map(() => ["waiting-upstream", null, "Hall has no picture yet; draw it in References and the Director reads where things stand in it"]));
  assert.deepEqual(rows.filter((row) => row.status !== "accepted").map((row) => [keyOf(row), row.status, row.inputsError]), []);
  assert.equal(rows.length, 8 + w.f.shots.length);
});

test("the PATCH takes a swap or removal of a record the film uses, refuses one it does not, and a refusal writes nothing", async () => {
  const w = await world();
  const base = { locationIds: [w.used.id, w.unused.id], characterIds: [w.f.character.id] };
  for (const [overrides, pattern] of [
    [{ locations: { [w.spare.id]: null } }, /not in this film/],
    [{ characters: { [w.f.character.id]: w.used.id } }, /No library character has the id/],
    [{ locations: { [w.unused.id]: w.used.id } }, /already in this film/],
  ]) {
    const refused = await patch(w.project.id, { filmLibrary: { ...base, overrides } });
    assert.equal(refused.status, 400, JSON.stringify(overrides));
    assert.match((await refused.json()).error, pattern);
  }
  assert.deepEqual((await store.getProject(w.project.id)).filmLibrary, base, "a refused change wrote nothing");
  for (const [overrides, pattern] of [
    [{ locations: { a: "a" } }, /for itself/], [{ locations: { a: "x", b: "x" } }, /same one/], [{ locations: { "../a": null } }, /not a library id/],
    [{ worlds: {} }, /only hold locations and characters/], [{ characters: { a: 7 } }, /library id or null/], [[], /must be an object/],
  ]) assert.match(validateProjectPatch({ filmLibrary: { ...base, overrides } }), pattern, JSON.stringify(overrides));

  const saved = await patch(w.project.id, { filmLibrary: { ...base, overrides: { characters: { [w.f.character.id]: w.zero.id }, locations: { [w.unused.id]: null } } } });
  assert.equal(saved.status, 200, await saved.clone().text());
  const view = await libraryView(w.project.id);
  assert.deepEqual(view.characters.map((row) => [row.id, row.source, row.replaces ?? null]), [[w.zero.id, "picked", w.f.character.id]], "the replacement stands where the record was");
  assert.deepEqual(view.locations.map((row) => row.id), [w.used.id], "a removed record is not listed");
  assert.deepEqual(view.changed.map((row) => [row.kind, row.id, row.to]), [["location", w.unused.id, null], ["character", w.f.character.id, w.zero.id]]);
  assert.deepEqual(view.picks.locationIds, base.locationIds, "the picks themselves stay exactly as stored");
});

test("removing a picked place no accepted version uses: the preview says nothing goes out of date, writes nothing, and nothing does", async () => {
  const w = await world();
  const next = { locationIds: [w.used.id, w.unused.id], characterIds: [w.f.character.id], overrides: { locations: { [w.unused.id]: null } } };
  const before = { project: await store.getProject(w.project.id), versions: allVersions(w.project.id).map((row) => row.id).sort() };
  const read = await preview(w.project.id, next);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.deepEqual(read.body.impact.affected, []);
  assert.match(read.body.impact.sentence, /^Removing Glitch Vault [^ ]+ puts nothing you accepted out of date\./);
  assert.match(read.body.impact.sentence, /Look A stay|Look A,/);
  assert.deepEqual({ project: await store.getProject(w.project.id), versions: allVersions(w.project.id).map((row) => row.id).sort() }, before, "the preview wrote nothing");

  assert.equal((await patch(w.project.id, { filmLibrary: next })).status, 200);
  assert.deepEqual(await outOfDate(w.project.id), [], "look A never staged a scene there, so it and everything after it stay current");
});

test("removing the place the chosen look stages a scene in stales exactly the look and that place's design now, and the timing and shots once the look updates", async () => {
  const w = await world();
  const next = { locationIds: [w.used.id, w.unused.id], characterIds: [w.f.character.id], overrides: { locations: { [w.used.id]: null } } };
  const read = await preview(w.project.id, next);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  const shots = w.f.shots.map((row) => `film-shots:${row.key}`);
  assert.deepEqual(read.body.impact.affected.map((row) => [`${row.stage}${row.key ? `:${row.key}` : ""}`, row.when, row.update]).sort(), [
    ["film-design-place:hall", "now", "pass"], ["film-look", "now", "carry-forward"], ["film-scenes", "after-look", "pass"],
    ...shots.map((key) => [key, "after-look", "pass"]),
  ].sort());
  assert.deepEqual(read.body.impact.stays.map((row) => `${row.stage}${row.key ? `:${row.key}` : ""}`).sort(), ["film-design-angles", "film-design-presence", "film-design-props", "film-design-style", "film-notes"]);
  assert.match(read.body.impact.affected.find((row) => row.stage === "film-look").why, /^Look A stages Hall in Deep Core/);

  assert.equal((await patch(w.project.id, { filmLibrary: next })).status, 200);
  assert.deepEqual(await outOfDate(w.project.id), ["film-design-place:hall", "film-look"]);
  const look = (await table(w.project.id)).find((row) => row.stage === "film-look");
  assert.deepEqual([look.staleCause, look.update], ["library", "carry-forward"]);

  const carried = await carry(w.project.id, "film-look");
  assert.equal(carried.status, 200, JSON.stringify(carried.body));
  const draft = carried.body.artifact;
  assert.equal(Object.hasOwn(draft.content.pitches[0].places[0], "locationId"), false, "the place stays, unbound from the removed record");
  const expected = structuredClone(w.look.content); delete expected.pitches[0].places[0].locationId; expected.chosen = null;
  assert.deepEqual(draft.content, expected, "nothing else in the look moved");
  assert.match(carried.body.diff[0], /^Hall: no longer one of your library places\./);
  const accept = await routes.acceptPlanningStageArtifact(w.project.id, "film-look", { artifactId: draft.id, choice: "A" });
  assert.equal(accept.body.stale, false);
  assert.deepEqual(await outOfDate(w.project.id), ["film-design-place:hall", "film-scenes", ...shots].sort(), "the style, cast and props still read the same look");
});

test("swapping the cast character: look and cast now; Update copies look A with only the binding replaced, one press accepts it, and the style, place and props stay current", async () => {
  const w = await world({ editTitle: "The artist's own title" });
  const next = { locationIds: [w.used.id, w.unused.id], characterIds: [w.f.character.id], overrides: { characters: { [w.f.character.id]: w.zero.id } } };
  const read = await preview(w.project.id, next);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  const shots = w.f.shots.map((row) => `film-shots:${row.key}`);
  assert.deepEqual(read.body.impact.affected.map((row) => [`${row.stage}${row.key ? `:${row.key}` : ""}`, row.when, row.update]).sort(), [
    ["film-design-presence", "now", "carry-forward"], ["film-look", "now", "carry-forward"], ["film-scenes", "after-look", "pass"],
    ...shots.map((key) => [key, "after-look", "pass"]),
  ].sort());
  assert.deepEqual(read.body.impact.stays.map((row) => `${row.stage}${row.key ? `:${row.key}` : ""}`).sort(), ["film-design-angles", "film-design-place:hall", "film-design-props", "film-design-style", "film-notes"]);
  assert.equal(read.body.impact.frames, 1);
  assert.match(read.body.impact.sentence, /^Swapping Actor [^ ]+ for Zero [^ ]+ affects: Look A \(its cast and the 1 key frame it touches\), Cast/);
  assert.match(read.body.impact.sentence, /Look A: its title, palette, rule, places and frame words, Visual style, Places: Hall, Props, Locations plan stay\./);

  assert.equal((await patch(w.project.id, { filmLibrary: next })).status, 200);
  assert.deepEqual(await outOfDate(w.project.id), ["film-design-presence", "film-look"]);
  const before = artifacts.currentAcceptedPlanningArtifact(w.project.id, "film.look", "");

  const carried = await carry(w.project.id, "film-look");
  assert.equal(carried.status, 200, JSON.stringify(carried.body));
  const draft = carried.body.artifact;
  assert.deepEqual([draft.status, draft.origin, draft.metrics.carriedChoice, draft.metrics.libraryCarryForward.fromVersion], ["draft", "code", "A", before.version]);
  const expected = structuredClone(before.content);
  for (const pitch of expected.pitches) {
    pitch.cast = pitch.cast.map((member) => ({ characterId: w.zero.id, form: "a man in a long coat", why: member.why }));
    pitch.keyFrames = pitch.keyFrames.map((frame) => frame.characterId === w.f.character.id ? { ...frame, characterId: w.zero.id } : frame);
  }
  expected.chosen = null;
  assert.deepEqual(draft.content, expected, "only the binding moved: the artist's title, the palette, rule, places and frame words are word for word");
  assert.equal(draft.content.pitches[0].title, "The artist's own title");
  assert.match(carried.body.diff.join(" "), /Zero [^ ]+ plays the part Actor [^ ]+ played/);
  assert.equal(artifacts.currentAcceptedPlanningArtifact(w.project.id, "film.look", "").id, before.id, "Update accepts nothing");
  assert.equal((await carry(w.project.id, "film-look")).body.artifact.id, draft.id, "pressing Update again returns the same draft");

  const keyed = (await table(w.project.id)).find((row) => row.stage === "film-look");
  assert.deepEqual([keyed.carriedForward.draftId, keyed.carriedForward.choice], [draft.id, "A"]);
  const decided = await routes.acceptPlanningStageArtifact(w.project.id, "film-look", { artifactId: draft.id, choice: "A" });
  assert.equal(decided.body.artifact.content.chosen, "A");
  assert.equal(decided.body.stale, false);
  assert.deepEqual(await outOfDate(w.project.id), ["film-design-presence", "film-scenes", ...shots].sort(), "the style, the place and the props read the same look");
  for (const stage of ["film-design-style", "film-design-place"]) {
    const row = (await table(w.project.id)).find((entry) => entry.stage === stage);
    assert.equal(row.inputsError, null, `${stage} can still be decided and read downstream: ${row.inputsError}`);
  }
  assert.match((await table(w.project.id)).find((entry) => entry.stage === "film-design-props").inputsError, /film\.design\.presence: is missing or stale/,
    "the props read the cast design, so they wait for it without going out of date themselves");

  const cast = await carry(w.project.id, "film-design-presence");
  assert.equal(cast.status, 200, JSON.stringify(cast.body));
  assert.deepEqual(cast.body.artifact.content.people.map((person) => [person.characterId, person.form, person.pronoun, person.wardrobe]), [[w.zero.id, "a man in a long coat", "he", null]]);
  await routes.acceptPlanningStageArtifact(w.project.id, "film-design-presence", { artifactId: cast.body.artifact.id });
  assert.deepEqual(await outOfDate(w.project.id), ["film-scenes", ...shots].sort(), "what casts the people follows the cast, by its own pass; the props stay");
  const props = (await table(w.project.id)).find((entry) => entry.stage === "film-design-props");
  assert.deepEqual([props.stale, props.inputsError], [false, null], "the props read who is present, never which record plays them");
  const scenes = (await table(w.project.id)).find((entry) => entry.stage === "film-scenes");
  assert.deepEqual([scenes.staleCause, scenes.update], ["library", "pass"], "the scene timing reads the whole cast: the Director writes just it again");
});

test("a locked look is never carried forward: Update refuses and writes nothing", async () => {
  const w = await world();
  await routes.lockPlanningStage(w.project.id, "film-look", { key: "", locked: true });
  assert.equal(artifacts.currentAcceptedPlanningArtifact(w.project.id, "film.look", "").locked, true);
  const next = { locationIds: [w.used.id, w.unused.id], characterIds: [w.f.character.id], overrides: { characters: { [w.f.character.id]: w.zero.id } } };
  const read = await preview(w.project.id, next);
  assert.equal(read.body.impact.affected.find((row) => row.stage === "film-look").update, "locked");
  assert.match(read.body.impact.sentence, /Look is locked, so it stays as accepted until you unlock it\./);
  assert.equal((await patch(w.project.id, { filmLibrary: next })).status, 200);
  const count = artifacts.listPlanningArtifactVersions(w.project.id, "film.look", "").length;
  const refused = await carry(w.project.id, "film-look");
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /locked/);
  assert.equal(artifacts.listPlanningArtifactVersions(w.project.id, "film.look", "").length, count);
});

test("a pass admitted before a swap refuses to plan from the swapped library", async () => {
  const w = await world();
  const admitted = await currentFilmStageContext(w.project, "", "film-look", filmLookStageDefinition.inputs);
  assert.equal((await patch(w.project.id, { filmLibrary: { locationIds: [w.used.id, w.unused.id], characterIds: [w.f.character.id], overrides: { characters: { [w.f.character.id]: w.zero.id } } } })).status, 200);
  const later = { ...admitted, project: await store.getProject(w.project.id) };
  await assert.rejects(filmLookStageDefinition.gather(later), /swaps or removals changed after this pass was admitted/);
  const fresh = await currentFilmStageContext(await store.getProject(w.project.id), "", "film-look", filmLookStageDefinition.inputs);
  const material = await filmLookStageDefinition.gather(fresh);
  assert.deepEqual(material.cast.characters.map((row) => row.id).includes(w.f.character.id), false, "the swapped-away record is not castable in this film");
  assert.equal(material.cast.characters.some((row) => row.id === w.zero.id), true);
  assert.deepEqual(material.library.characters.map((row) => row.characterId), [w.zero.id]);
  assert.equal(planningArtifactStaleness(w.look, await sources.currentPlanningInputShas(await store.getProject(w.project.id))).stale, true);
});

test("Update never carries a look that is out of date for anything but Your world: that needs the Director, and nothing is written", async () => {
  const w = await world();
  const styles = await import("@/lib/projects/style-store");
  await styles.createStyle({ name: `Kiln Grain ${randomUUID()}`, tags: ["Gouache Painting"], styleTags: ["flat pigment"] });
  assert.equal((await patch(w.project.id, { filmLibrary: { locationIds: [w.used.id, w.unused.id], characterIds: [w.f.character.id], overrides: { characters: { [w.f.character.id]: w.zero.id } } } })).status, 200);
  const look = (await table(w.project.id)).find((row) => row.stage === "film-look");
  assert.deepEqual([look.stale, look.staleCause, look.update ?? null], [true, "other", null], "the style library moved too: this is not a swap alone");
  const count = artifacts.listPlanningArtifactVersions(w.project.id, "film.look", "").length;
  const refused = await carry(w.project.id, "film-look");
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /out of date for more than Your world \(source\.styles:\)/);
  assert.equal(artifacts.listPlanningArtifactVersions(w.project.id, "film.look", "").length, count);
});
