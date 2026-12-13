/**
 * OUTFITS BY PLACE (owner, 2026-12-06: "based on the location make a recommendation for the outfit to be added and show
 * the preview and also make sure if approved for use it saves to the chars canvas"). What these hold:
 *   1. A shot's still names its one cast person's outfit AT ITS PLACE when one is set, else the film's, with the size
 *      rule unchanged; mounted, the Still step previews exactly that.
 *   2. The Director's suggestion is told the place and its season and never the person's name; an answer naming the
 *      person or the place, or copying the place's colours back, is refused.
 *   3. PUT film-outfits keeps an outfit per place of the chosen look, refuses a place that is not one, and leaves the
 *      film-wide outfit as it was.
 *   4. Preview: one Run through the existing worker admission (stubbed here): library-scoped, the place's pictures in
 *      order, the preview's own words with the outfit last, a klein still package; it lands on the preview, never a shot.
 *   5. Approve: a Look on her Canvas named for the place with the preview as its picture and its receipt provenance,
 *      then the place's outfit naming it; a Look picked from the Canvas, or approved twice, is never duplicated.
 *   6. Mounted, the card shows each place with the Director's outfit and its presses, and Approve sends what it shows.
 * Hermetic: isolated stores, no brain, no GPU.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fixture, projectAll, store, characters } from "./film-projection-writer-fixture.mjs";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";

const { filmShotOutfit, filmStillWords } = await import("@/lib/director/film-still-step");
const { filmPlaceOutfitMessages, filmPlaceOutfitSuggestion } = await import("@/lib/brain/prompts");
const { filmPlaceSeason, filmPlaceOutfitLabel } = await import("@/lib/projects/film-outfit-words");
const outfits = await import("@/lib/projects/planning/film-place-outfits-server");
const contract = await import("@/lib/projects/film-outfit-preview-workflow-package-contract");
const { kleinStillModelManifest } = await import("@/lib/projects/project-keyframe-artist-workflow-package-contract");
const { DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS } = await import("@/lib/projects/workflow-package-resource-adapter");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64");
const words = node => renderedText(node).replace(/\s+/g, " ").trim();
const button = (tree, pattern) => renderedNodes(tree, node => node.type === "button" && pattern.test(words(node)))[0];
const HER = { form: "a woman", pronoun: "she" };

/* ------------------------------------------------------------------------------------- 1. the still names the place's */

test("a shot's still names its one cast person's outfit at the shot's place, else the film's; never with two people", () => {
  const board = { panels: [{ id: "p-fjord", plan: { placeId: "fjord" } }, { id: "p-cabin", plan: { placeId: "cabin" } }, { id: "p-loose" }] };
  const project = { storyboardBoard: board, filmOutfits: { c1: { version: 1, text: "a grey coat", source: { kind: "artist" }, updatedAt: "t" } },
    filmPlaceOutfits: { c1: { fjord: { version: 1, text: "a yellow rain jacket, dark jeans, rubber boots", source: { kind: "artist" }, updatedAt: "t" } } } };
  assert.deepEqual(filmShotOutfit(project, { castMemberIds: ["c1"], storyboardPanelId: "p-fjord" }), { text: "a yellow rain jacket, dark jeans, rubber boots", placeId: "fjord" });
  assert.deepEqual(filmShotOutfit(project, { castMemberIds: ["c1"], storyboardPanelId: "p-cabin" }), { text: "a grey coat", placeId: null }, "no outfit at the cabin: the film's");
  assert.deepEqual(filmShotOutfit(project, { castMemberIds: ["c1"], storyboardPanelId: "p-loose" }), { text: "a grey coat", placeId: null }, "a panel with no place: the film's");
  assert.equal(filmShotOutfit(project, { castMemberIds: ["c1", "c2"], storyboardPanelId: "p-fjord" }), null, "two people: no outfit sentence");
  assert.equal(filmShotOutfit({ ...project, filmOutfits: {} }, { castMemberIds: ["c2"], storyboardPanelId: "p-fjord" }), null, "another person's place outfit is not hers");
  /* The size rule is unchanged: a close shot at the fjord names the jacket and says what it left out. */
  const close = filmStillWords("She skips a stone across the water.", HER, filmShotOutfit(project, { castMemberIds: ["c1"], storyboardPanelId: "p-fjord" }).text, "close");
  assert.equal(close.added, "She wears a yellow rain jacket."); assert.equal(close.left, "dark jeans and rubber boots");
});

test("mounted, the Still step previews a shot's words ending with the outfit set for its place, at the board's planned size", async t => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-still-step"] });
  t.after(() => runtime.dispose());
  const { FilmStillStep } = await runtime.load("@/components/director/film-still-step");
  const shot = { ...mkShot({ id: "s2", index: 2, label: "Stone" }), castMemberIds: ["c1"], storyboardPanelId: "pan-2" };
  const base = "/api/projects/p/shots/s2/still-direction", requests = [];
  const draft = { version: 1, composition: { source: "location", text: "x" }, identities: [{ characterId: "c1", view: "source" }], subjectText: "", treatment: { mode: "reference", referenceInputIndex: 1, text: "" }, exactInstruction: "She skips a stone across the water." };
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body) : null;
    requests.push({ method, url, body });
    if (url === base && method === "GET") return Response.json({ draft, expected: "exp-1" });
    if (url === base && method === "POST") return Response.json({ preview: { expected: "exp-1", draft: body.draft, previewSha256: "sha-1", direction: { exactInstruction: body.draft.exactInstruction, inputs: [] } } });
    return Response.json({ error: "not in this test" }, { status: 404 });
  });
  const project = { ...mkProject([mkShot({ id: "s1", index: 1 }), shot]),
    storyboardBoard: { panels: [{ id: "pan-2", shotSize: "medium", plan: { placeId: "fjord" } }] },
    filmOutfits: { c1: { version: 1, text: "a grey coat", source: { kind: "artist" }, updatedAt: "t" } },
    filmPlaceOutfits: { c1: { fjord: { version: 1, text: "a yellow rain jacket, dark jeans, rubber boots", source: { kind: "artist" }, updatedAt: "t" } } } };
  const props = { project, characters: [{ id: "c1", name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }],
    selectedShotId: "s2", onSelectShot() {}, onProjectUpdated() {}, onOpenStage() {} };
  for (let tick = 0; tick < 200 && !requests.some(row => row.method === "POST" && row.url === base); tick += 1) {
    runtime.render(FilmStillStep, props); await runtime.flushEffects(); await new Promise(resolve => setTimeout(resolve, 10));
  }
  const previewed = requests.find(row => row.method === "POST" && row.url === base)?.body.draft.exactInstruction;
  assert.equal(previewed, "She skips a stone across the water.\n\nShe wears a yellow rain jacket and dark jeans.", "the fjord's outfit, a medium leaving out the feet; never the film's grey coat");
});

/* -------------------------------------------------------------------------------------------- 2. the Director's words */

test("the suggestion is asked with the place, its season, setting, light and the film's look, and never the person's name", () => {
  assert.equal(filmPlaceSeason(["Fjord of Sildal", "Spring rain over the water"]), "Spring");
  assert.equal(filmPlaceSeason(["Hall", null, "the fall of the year"]), "Autumn");
  assert.equal(filmPlaceSeason(["Hall", "A concrete hall"]), null);
  assert.equal(filmPlaceOutfitLabel("Spring", "Fjord of Sildal"), "Spring · Fjord of Sildal");
  assert.equal(filmPlaceOutfitLabel("Winter", "Winter Cabin"), "Winter Cabin", "a place already named for its season is not named twice");
  const messages = filmPlaceOutfitMessages({ form: "a woman", place: "Fjord of Sildal", season: "Spring", setting: "exterior", timeOfDay: "morning",
    placeLine: "Rain on still water under low cloud", light: "grey daylight", medium: "35 mm film", world: "A quiet northern coast.", palette: ["slate grey", "moss green", "rust"],
    direction: "practical for the weather and the ground here", avoid: "a red parka" });
  const all = messages.map(row => row.content).join("\n");
  for (const fact of ["Fjord of Sildal", "Spring", "outdoors", "morning", "Rain on still water", "grey daylight", "35 mm film", "a woman", "a red parka"]) assert.ok(all.includes(fact), fact);
  assert.doesNotMatch(all, /\bBandwidth\b/, "the person's name is never sent");
  assert.match(messages[0].content, /never a name/); assert.match(messages[0].content, /from head to toe/);
});

test("a suggestion naming the person or the place, copying the place's colours back, or on two lines is refused; a good one is kept as written", () => {
  const guard = { name: "Bandwidth", place: "Fjord of Sildal", palette: ["slate grey", "moss green", "rust"] };
  assert.deepEqual(filmPlaceOutfitSuggestion({ outfit: "a yellow rain jacket over a grey knit sweater, dark jeans, rubber boots.", reason: "Spring rain on the fjord." }, guard),
    { ok: true, text: "a yellow rain jacket over a grey knit sweater, dark jeans, rubber boots", reason: "Spring rain on the fjord." });
  assert.equal(filmPlaceOutfitSuggestion({ outfit: "Bandwidth's yellow jacket", reason: "" }, guard).ok, false);
  assert.equal(filmPlaceOutfitSuggestion({ outfit: "a jacket for the Fjord of Sildal", reason: "" }, guard).ok, false);
  assert.equal(filmPlaceOutfitSuggestion({ outfit: "a slate grey coat, a moss green scarf, rust boots", reason: "" }, guard).ok, false, "three of the place's colours");
  assert.equal(filmPlaceOutfitSuggestion({ outfit: "a slate grey coat, black boots", reason: "" }, guard).ok, true, "one colour of the place is a garment's colour");
  /* The owner's film, 2026-12-06: summer's pick ended "soft leather boots; no accessory", and a negation draws what it names. */
  for (const outfit of ["a white tunic, dark green pants, soft leather boots; no accessory", "a grey coat without a hood", "a wool coat, not buttoned"])
    assert.match(filmPlaceOutfitSuggestion({ outfit, reason: "" }, guard).error ?? "", /what not to wear/, outfit);
  assert.equal(filmPlaceOutfitSuggestion({ outfit: "a knotted silk scarf, a nordic sweater, snow boots", reason: "" }, guard).ok, true, "words merely containing no, not or none are not negations");
  assert.equal(filmPlaceOutfitSuggestion({ outfit: "a coat\nboots", reason: "" }, guard).ok, false);
  assert.equal(filmPlaceOutfitSuggestion({ reason: "nothing" }, guard).ok, false);
});

/* ------------------------------------------------------------------------------------------- the fixture film, dressed */

async function dressedFilm() {
  const f = await fixture(); await projectAll(f);
  const project = await store.getProject(f.project.id);
  const panel = project.storyboardBoard.panels.find(row => row.plan?.placeId === "hall");
  assert.ok(panel, "the fixture film places a panel in the hall");
  const shot = await store.addShot(project.id, { label: "In the hall" });
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), db = JSON.parse(await fs.readFile(file, "utf8"));
  const row = db.projects.find(candidate => candidate.id === project.id);
  Object.assign(row.shots.find(candidate => candidate.id === shot.id), { castMemberIds: [f.character.id], storyboardPanelId: panel.id });
  row.castDescriptors = { ...(row.castDescriptors ?? {}), [f.character.id]: { name: f.character.name, description: "" } };
  await fs.writeFile(file, JSON.stringify(db));
  return { ...f, shotId: shot.id, panel };
}

/* ---------------------------------------------------------------------------------------------------- 3. PUT by place */

test("PUT film-outfits keeps an outfit per place of the chosen look, refuses a place that is not one, and leaves the film's outfit alone", async () => {
  const f = await dressedFilm();
  const { PUT, GET } = await import("@/app/api/projects/[projectId]/film-outfits/route");
  const put = body => PUT(new Request(`http://sandbox/api/projects/${f.project.id}/film-outfits`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId: f.project.id }) });
  assert.equal((await put({ characterId: f.character.id, text: "a grey coat" })).status, 200);
  let response = await put({ characterId: f.character.id, placeId: "hall", text: "  a black wool coat, dark trousers, leather boots ", source: { kind: "artist" } });
  assert.equal(response.status, 200, await response.clone().text());
  let saved = await store.getProject(f.project.id);
  assert.equal(saved.filmPlaceOutfits[f.character.id].hall.text, "a black wool coat, dark trousers, leather boots");
  assert.equal(saved.filmOutfits[f.character.id].text, "a grey coat", "the film-wide outfit is unchanged");
  assert.equal((await put({ characterId: f.character.id, placeId: "moon", text: "a space suit" })).status, 409, "not a place of this film");
  assert.equal((await put({ characterId: f.character.id, placeId: "hall", text: `${f.character.name}'s coat` })).status, 400, "the name rule holds at a place");
  assert.equal((await put({ characterId: f.character.id, placeId: "hall", text: "a coat\nboots" })).status, 400, "one line");
  const card = await (await GET(new Request(`http://sandbox/api/projects/${f.project.id}/film-outfits?characterId=${f.character.id}`), { params: Promise.resolve({ projectId: f.project.id }) })).json();
  assert.deepEqual(card.places.map(place => [place.placeId, place.label, place.shotIds, place.outfit?.text]), [["hall", "Hall", [f.shotId], "a black wool coat, dark trousers, leather boots"]]);
  response = await put({ characterId: f.character.id, placeId: "hall", text: null });
  assert.equal(response.status, 200);
  saved = await store.getProject(f.project.id);
  assert.equal(saved.filmPlaceOutfits[f.character.id], undefined, "cleared"); assert.equal(saved.filmOutfits[f.character.id].text, "a grey coat");
});

test("the suggestion route asks the brain with the film's place and look, never her name, and asks once more when the answer names her", async () => {
  const f = await dressedFilm();
  const asked = [], replies = [
    JSON.stringify({ outfit: `${f.character.name}'s black coat`, reason: "x" }),
    JSON.stringify({ outfit: "a black wool coat over a grey sweater, dark trousers, leather boots", reason: "A cold concrete hall at night." }),
  ];
  const { suggestion } = await outfits.suggestFilmPlaceOutfit(f.project.id, { characterId: f.character.id, placeId: "hall" },
    { chat: async messages => { asked.push(messages); return replies.shift(); }, random: () => 0 });
  assert.deepEqual([suggestion.text, suggestion.reason], ["a black wool coat over a grey sweater, dark trousers, leather boots", "A cold concrete hall at night."]);
  assert.equal(asked.length, 2, "the answer naming her was asked again");
  const sent = asked[0].map(row => row.content).join("\n");
  for (const fact of ["The place: Hall", "Time of day: night", "a man"]) assert.ok(sent.includes(fact), fact);
  assert.ok(!sent.includes(f.character.name), "her name is never sent");
  assert.match(asked[1].at(-1).content, /named the person/);
  replies.push("{}", "{}");
  await assert.rejects(outfits.suggestFilmPlaceOutfit(f.project.id, { characterId: f.character.id, placeId: "hall" }, { chat: async () => replies.shift() }), /one line of clothes/);
  await assert.rejects(outfits.suggestFilmPlaceOutfit(f.project.id, { characterId: f.character.id, placeId: "moon" }, { chat: async () => assert.fail("never asked") }), /not one where/);
});

/* --------------------------------------------------------------------------------------------------------- 4. preview */

test("Preview admits one library-scoped Run through the worker admission with the place's pictures in order and the outfit last; it never touches a shot", async () => {
  const f = await dressedFilm();
  const place = await saveOutputFile(`film-outfit-test/${randomUUID()}`, "place.png", Buffer.concat([PNG, Buffer.from(randomUUID())]));
  const her = await saveOutputFile(`film-outfit-test/${randomUUID()}`, "her.png", Buffer.concat([PNG, Buffer.from(randomUUID())]));
  const inputs = [{ ref: place, sha256: "a".repeat(64), byteLength: 80 }, { ref: her, sha256: "b".repeat(64), byteLength: 81 }];
  const calls = { admitting: [], staged: [], receipts: [], previewed: [] };
  let activeId = null;
  const before = await store.getProject(f.project.id);
  const result = await outfits.admitFilmOutfitPreview(f.project.id, { characterId: f.character.id, placeId: "hall", text: "a black wool coat, dark trousers, leather boots" }, {
    projectDirection: async () => ({ expected: "e".repeat(64), draft: { version: 1, exactInstruction: "Use Image 1 for the place: keep its layout, light, and surfaces.\n\nA man stands by the door." } }),
    previewDirection: async (_project, shotId, request) => { calls.previewed.push([shotId, request.draft.exactInstruction]); return { preview: { direction: { exactInstruction: request.draft.exactInstruction, inputs } } }; },
    compile: async ({ artifactId }) => ({ artifactId, modelManifest: kleinStillModelManifest("flux2-klein-base") }),
    stageInput: async input => { calls.staged.push(input); return { role: input.role, mediaKind: "image", sha256: input.expectedSource.sha256, byteLength: input.expectedSource.byteLength, locator: `run-inputs/${input.role}` }; },
    discardInputs: async () => {},
    prepareReceipt: input => { calls.receipts.push(input); return { events: [] }; },
    registerInputBundle: () => {},
    createAdmitting: input => { calls.admitting.push(input); input.initialize({ id: input.id }); return { id: input.id, status: "admitting" }; },
    activate: identity => { activeId = identity.resourceId; return { id: identity.id, status: "queued" }; },
    failAdmission: () => assert.fail("nothing fails here"),
    activeJob: id => id === activeId ? { status: "queued" } : null,
    ensureWorker: () => {}, hardwareProfileId: () => "dgx-spark", seed: () => 1234,
  });
  assert.equal(calls.admitting.length, 1);
  const admitted = calls.admitting[0];
  assert.equal(admitted.resourceType, "film-outfit-preview"); assert.equal(admitted.projectId, undefined, "library scope: no project column");
  assert.equal(admitted.shotId, undefined); assert.equal(admitted.stage, undefined);
  const payload = contract.assertFilmOutfitPreviewPayload(admitted.payload, { runId: admitted.id });
  const prompt = payload.bindings.find(binding => binding.slotId === "prompt").value;
  assert.equal(prompt, "Use Image 1 for the place: keep its layout, light, and surfaces.\n\nHe walks toward the camera.\n\nHe wears a black wool coat, dark trousers, leather boots.",
    "the studio's place line, the preview's own words, the whole outfit last (a wide shows it head to toe)");
  assert.doesNotMatch(prompt, /stands by the door/, "the shot's own action is not the preview's");
  assert.deepEqual(payload.bindings.filter(binding => /ReferenceImage$|^referenceImage$/.test(binding.slotId)).map(binding => binding.slotId), ["referenceImage", "secondReferenceImage"]);
  assert.match(payload.package.artifactId, /klein/); assert.equal(payload.engine, "z-image");
  assert.deepEqual(calls.staged.map(row => [row.role, row.expectedSource.sha256]), [["source-image", "a".repeat(64)], ["second-source-image", "b".repeat(64)]]);
  assert.deepEqual(calls.receipts[0].preparedInputArtifacts.map(row => row.slotId), ["referenceImage", "secondReferenceImage"]);
  assert.equal(calls.previewed[0][0], f.shotId, "the pictures are read from her shot at this place");
  const preview = result.card.places[0].preview;
  assert.equal(preview.phase, "queued"); assert.equal(preview.runId, admitted.id); assert.equal(preview.text, "a black wool coat, dark trousers, leather boots");
  const after = await store.getProject(f.project.id);
  assert.deepEqual(after.shots, before.shots, "no shot, still direction or keyframe changed");
  /* The worker's registry knows the lane, and its claim proves the preview still names this Run. */
  const adapter = DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve("film-outfit-preview");
  const run = { id: admitted.id, projectId: "__library__", shotId: null, stage: null, resourceType: "film-outfit-preview", resourceId: admitted.resourceId };
  assert.deepEqual(await adapter.claim({ payload, run }), { outcome: "already-owned" });
  assert.throws(() => adapter.assertRunIdentity(payload, { ...run, projectId: f.project.id }), /library scope/);
  const failed = await adapter.fail({ payload, run, reason: "The card ran out of memory." });
  assert.equal(failed.outcome, "failed"); assert.equal((await store.getProject(f.project.id)).filmOutfitPreviews[f.character.id].hall.error, "The card ran out of memory.");
  /* A preview still drawing refuses a second. */
  activeId = admitted.resourceId;
  await assert.rejects(outfits.admitFilmOutfitPreview(f.project.id, { characterId: f.character.id, placeId: "hall", text: "a coat" }, { activeJob: () => ({ status: "running" }) }), /still being drawn/);
});

/* --------------------------------------------------------------------------------------------------------- 5. approve */

test("Approve saves a Look named for the place with the preview as its picture and receipt provenance, then the place's outfit names it; never a duplicate", async () => {
  const f = await dressedFilm();
  const image = await saveOutputFile(`film-outfit-test/${randomUUID()}`, "preview.png", Buffer.concat([PNG, Buffer.from(randomUUID())]));
  const text = "a black wool coat, dark trousers, leather boots", runId = randomUUID(), previewId = randomUUID();
  await store.claimFilmOutfitPreview(f.project.id, { id: previewId, characterId: f.character.id, placeId: "hall", text, words: "He wears a black wool coat.", sourceSha256: "c".repeat(64), runId });
  await store.adoptFilmOutfitPreview(f.project.id, { characterId: f.character.id, placeId: "hall", previewId }, runId, "c".repeat(64), { ref: image, sha256: "d".repeat(64), byteLength: 99 });
  const verdicts = [];
  const stubs = {
    readCheckpoint: () => ({ outputs: [{ state: "present", identity: { sha256: "d".repeat(64), byteLength: 99 }, latestEvent: { eventId: "out-event" } }] }),
    identifyArtifact: async () => ({ sha256: "d".repeat(64), byteLength: 99 }),
    appendEvidence: input => { verdicts.push(input); return { inserted: verdicts.length === 1, event: { eventId: "verdict-event", recordedAt: "2026-12-06T00:00:00.000Z" } }; },
  };
  const lookCount = async () => ((await characters.getCharacter(f.character.id)).looks ?? []).length;
  const first = await outfits.approveFilmPlaceOutfit(f.project.id, { characterId: f.character.id, placeId: "hall", text }, stubs);
  assert.equal(first.created, true);
  const look = (await characters.getCharacter(f.character.id)).looks.find(row => row.id === first.lookId);
  assert.equal(look.name, "Hall"); assert.equal(look.description, text); assert.deepEqual(look.image, image);
  assert.deepEqual([look.imageProvenance.runId, look.imageProvenance.outputReceiptEventId, look.imageProvenance.humanVerdictEventId, look.imageProvenance.artifactSha256],
    [runId, "out-event", "verdict-event", "d".repeat(64)]);
  assert.equal(verdicts[0].link, "human-verdict"); assert.equal(verdicts[0].runId, runId); assert.equal(verdicts[0].payload.verdict, "pass");
  assert.deepEqual(first.project.filmPlaceOutfits[f.character.id].hall.source, { kind: "canvas-look", lookId: first.lookId });
  const count = await lookCount();
  const again = await outfits.approveFilmPlaceOutfit(f.project.id, { characterId: f.character.id, placeId: "hall", text }, stubs);
  assert.equal(again.created, false); assert.equal(again.lookId, first.lookId); assert.equal(await lookCount(), count, "approved twice: one Look");
  /* A Look picked from her Canvas is the outfit: nothing new is made. */
  const canvas = await characters.addLook(f.character.id, { name: "Rain gear", description: "a yellow rain jacket, , rubber boots," });
  const picked = canvas.looks.at(-1), withPicked = await lookCount();
  const chosen = await outfits.approveFilmPlaceOutfit(f.project.id, { characterId: f.character.id, placeId: "hall", lookId: picked.id }, stubs);
  assert.equal(chosen.created, false); assert.equal(chosen.lookId, picked.id); assert.equal(await lookCount(), withPicked, "a picked Look is not copied");
  assert.deepEqual(chosen.project.filmPlaceOutfits[f.character.id].hall, { ...chosen.project.filmPlaceOutfits[f.character.id].hall, text: "a yellow rain jacket, rubber boots", source: { kind: "canvas-look", lookId: picked.id } });
  /* Words with no preview of them still save a Look, with no picture. */
  const plain = await outfits.approveFilmPlaceOutfit(f.project.id, { characterId: f.character.id, placeId: "hall", text: "a white linen shirt, grey trousers" }, stubs);
  const plainLook = (await characters.getCharacter(f.character.id)).looks.find(row => row.id === plain.lookId);
  assert.equal(plain.created, true); assert.equal(plainLook.image, null); assert.equal(plainLook.imageProvenance, undefined);
  await assert.rejects(outfits.approveFilmPlaceOutfit(f.project.id, { characterId: f.character.id, placeId: "hall", lookId: "no-such-look" }, stubs), /not on this person's Canvas/);
});

/* -------------------------------------------------------------------------------------------------------- 6. the card */

test("mounted, the card shows each place with the Director's outfit and why, its presses, and Approve sends what it shows", async t => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-place-outfits"] });
  t.after(() => runtime.dispose());
  const { FilmPlaceOutfits } = await runtime.load("@/components/director/film-place-outfits");
  const place = { placeId: "fjord", name: "Fjord of Sildal", season: "Spring", label: "Spring · Fjord of Sildal", setting: "exterior", timeOfDay: "morning",
    placeLine: "Rain on still water", picture: { filename: "fjord.png", subfolder: "x", type: "output" }, shotIds: ["s1", "s2"], outfit: null, preview: null };
  const card = { characterId: "c1", name: "Bandwidth", pronoun: "she", filmOutfit: null, places: [place],
    looks: [{ id: "look-a", name: "Rain gear", description: "a yellow rain jacket, , rubber boots,", image: null }] };
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body) : null;
    requests.push({ method, url, body });
    if (method === "GET" && url.startsWith("/api/projects/p/film-outfits?characterId=c1")) return Response.json(card);
    if (url === "/api/projects/p/film-outfits/suggest") return Response.json({ suggestion: { text: "a waxed green rain jacket over a cream sweater, dark jeans, rubber boots", reason: "Spring rain on the water." } });
    if (url === "/api/projects/p/film-outfits/approve") return Response.json({ card, project: mkProject([]) });
    return Response.json({ error: `unexpected ${method} ${url}` }, { status: 404 });
  });
  const updates = [];
  const props = { project: mkProject([]), characterId: "c1", onProjectUpdated: next => updates.push(next) };
  const draw = () => runtime.render(FilmPlaceOutfits, props);
  async function until(pattern) {
    for (let tick = 0; tick < 200; tick += 1) { draw(); await runtime.flushEffects(); if (pattern.test(words(draw()))) return draw(); await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.match(words(draw()), pattern);
  }
  let tree = await until(/Director's pick/);
  const shown = words(tree);
  for (const part of ["Spring · Fjord of Sildal", "2 shots · outdoors · morning", "a waxed green rain jacket over a cream sweater, dark jeans, rubber boots", "Why: Spring rain on the water."]) assert.ok(shown.includes(part), part);
  for (const label of [/^Preview · 1 still on the GPU$/, /^Use this outfit · saves to Bandwidth ?'s Canvas$/, /^Change$/]) assert.ok(button(tree, label), `${label} among: ${renderedNodes(tree, node => node.type === "button").map(words).join(" | ")}`);
  assert.deepEqual(requests.find(row => row.url.endsWith("/suggest")).body, { characterId: "c1", placeId: "fjord" }, "the Director recommends on its own, nothing written");
  async function settled(count) {
    for (let tick = 0; tick < 200 && updates.length < count; tick += 1) { draw(); await runtime.flushEffects(); await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.equal(updates.length, count);
  }
  assert.equal(button(tree, /^Another suggestion$/), undefined, "one press leads; the rest wait under Change");
  await clickRendered(button(tree, /^Use this outfit · saves to Bandwidth ?'s Canvas$/));
  await settled(1);
  assert.deepEqual(requests.filter(row => row.url.endsWith("/approve")).map(row => row.body),
    [{ characterId: "c1", placeId: "fjord", text: "a waxed green rain jacket over a cream sweater, dark jeans, rubber boots" }], "the words on screen");
  await clickRendered(button(draw(), /^Change$/));
  await clickRendered(button(draw(), /^Rain gear$/));
  await clickRendered(button(draw(), /^Use this outfit · saves to Bandwidth ?'s Canvas$/));
  await settled(2);
  assert.deepEqual(requests.filter(row => row.url.endsWith("/approve")).at(-1).body, { characterId: "c1", placeId: "fjord", lookId: "look-a" }, "a picked Canvas Look is sent as itself");
  /* Another suggestion asks again with the outfit on screen to avoid, and nothing is written. */
  await clickRendered(button(draw(), /^Change$/));
  await clickRendered(button(draw(), /^Another suggestion$/));
  assert.deepEqual(requests.filter(row => row.url.endsWith("/suggest")).at(-1).body, { characterId: "c1", placeId: "fjord", avoid: "a yellow rain jacket, rubber boots" });
  await until(/Director's pick/);
  /* Preview sends the words on screen. */
  await clickRendered(button(draw(), /^Change$/));
  assert.ok(renderedNodes(draw(), node => node.type === "textarea" || node.props?.["aria-label"] === "Bandwidth's outfit at Fjord of Sildal").length > 0, "the words open for editing");
  await clickRendered(button(draw(), /^Preview · 1 still on the GPU$/));
  assert.deepEqual(requests.filter(row => row.url.endsWith("/preview")).at(-1).body, { characterId: "c1", placeId: "fjord", text: "a waxed green rain jacket over a cream sweater, dark jeans, rubber boots" });
});

/* ------------------------------------------------------------------------------------- 7. dress first, then draw */

test("the Still step dresses the film's person first: before any still, while a place has no outfit and the film none", async () => {
  const { filmStillStep, filmStillDressing } = await import("@/lib/director/film-still-step");
  const shots = [1, 2, 3].map(index => ({ ...mkShot({ id: `s${index}`, index, label: `Shot ${index}` }), castMemberIds: ["c1"], storyboardPanelId: `p${index}` }));
  const board = { panels: [{ id: "p1", plan: { placeId: "fjord" } }, { id: "p2", plan: { placeId: "crag" } }, { id: "p3", plan: { placeId: "fjord" } }] };
  const outfit = text => ({ version: 1, text, source: { kind: "artist" }, updatedAt: "t" });
  const project = { ...mkProject(shots), storyboardBoard: board, castDescriptors: { c1: { name: "Bandwidth" } } };
  assert.deepEqual(filmStillDressing(project), { characterId: "c1", name: "Bandwidth", dressed: 0, total: 2 });
  const step = filmStillStep(project, "s1");
  assert.equal(step.kind, "dress"); assert.equal(step.title, "First, dress Bandwidth for each place");
  const half = { ...project, filmPlaceOutfits: { c1: { fjord: outfit("a rain jacket") } } };
  assert.deepEqual(filmStillDressing(half), { characterId: "c1", name: "Bandwidth", dressed: 1, total: 2 });
  assert.equal(filmStillStep({ ...project, filmPlaceOutfits: { c1: { fjord: outfit("a rain jacket"), crag: outfit("a wool coat") } } }, "s1").kind, "direct", "every place dressed: the shot");
  assert.equal(filmStillStep({ ...project, filmOutfits: { c1: outfit("a grey coat") } }, "s1").kind, "direct", "one outfit everywhere: the shot");
  assert.equal(filmStillStep({ ...project, shots: shots.map((shot, index) => index === 1 ? { ...shot, keyframe: { filename: "k.png", subfolder: "x", type: "output" } } : shot) }, "s1").kind, "direct",
    "a still already drawn: the artist has started, never sent back to dress");
  assert.equal(filmStillDressing({ ...project, shots: shots.map(shot => ({ ...shot, castMemberIds: ["c1", "c2"] })) }), null, "two people in every shot: no outfit sentence, nothing to dress");
});

test("mounted, the dress step is the outfits side by side and nothing else asks for a press", async t => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-still-step", "@/components/director/film-place-outfits"] });
  t.after(() => runtime.dispose());
  const { FilmStillStep } = await runtime.load("@/components/director/film-still-step");
  const place = (placeId, name, season) => ({ placeId, name, season, label: `${season} · ${name}`, setting: "exterior", timeOfDay: "dawn", placeLine: "", picture: null, shotIds: ["s1"], outfit: null, preview: null });
  const card = { characterId: "c1", name: "Bandwidth", pronoun: "she", filmOutfit: null, places: [place("fjord", "Fjord", "Spring"), place("crag", "Crag", "Winter")], looks: [] };
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    requests.push({ method, url });
    if (method === "GET" && url.startsWith("/api/projects/p/film-outfits?")) return Response.json(card);
    if (url === "/api/projects/p/film-outfits/suggest") return Response.json({ suggestion: { text: "a waxed rain jacket, dark jeans, rubber boots", reason: "Rain." } });
    return Response.json({ error: `unexpected ${method} ${url}` }, { status: 404 });
  });
  const shots = [1, 2].map(index => ({ ...mkShot({ id: `s${index}`, index, label: `Shot ${index}` }), castMemberIds: ["c1"], storyboardPanelId: `p${index}` }));
  const project = { ...mkProject(shots), storyboardBoard: { panels: [{ id: "p1", plan: { placeId: "fjord" } }, { id: "p2", plan: { placeId: "crag" } }] }, castDescriptors: { c1: { name: "Bandwidth" } } };
  const props = { project, characters: [{ id: "c1", name: "Bandwidth", castForm: { form: "a woman", pronoun: "she" } }], selectedShotId: "s1", onSelectShot() {}, onProjectUpdated() {}, onOpenStage() {} };
  let tree;
  for (let tick = 0; tick < 300; tick += 1) {
    tree = runtime.render(FilmStillStep, props); await runtime.flushEffects();
    if (renderedNodes(tree, node => node.props?.["data-place-outfit-state"] === "proposed").length === 2) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const text = words(tree);
  assert.match(text, /First, dress Bandwidth for each place/); assert.match(text, /0 of 2 places dressed/);
  assert.equal(renderedNodes(tree, node => node.props?.["data-place-outfit-state"] === "proposed").length, 2, "both places carry the Director's pick");
  const labels = renderedNodes(tree, node => node.type === "button").map(words);
  assert.ok(!labels.some(label => /draw it|Skip to shot|Review all/.test(label)), `no shot presses while dressing: ${labels.join(" | ")}`);
  assert.ok(!requests.some(row => row.url.includes("/still-direction")), "no shot is read while dressing");
});

test("mounted, a suggestion the Director's own check refused is asked again by itself, and only after three tries said as its own", async t => {
  const card = { characterId: "c1", name: "Bandwidth", pronoun: "she", filmOutfit: null, looks: [],
    places: [{ placeId: "fjord", name: "Fjord", season: "Spring", label: "Spring · Fjord", setting: "exterior", timeOfDay: "dawn", placeLine: "", picture: null, shotIds: ["s1"], outfit: null, preview: null }] };
  for (const [failures, expected] of [[2, "proposed"], [3, "gave-up"]]) {
    const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-place-outfits"] });
    const { FilmPlaceOutfits } = await runtime.load("@/components/director/film-place-outfits");
    let asked = 0;
    t.mock.restoreAll();
    t.mock.method(globalThis, "fetch", async (url, options = {}) => {
      if ((options.method ?? "GET") === "GET") return Response.json(card);
      asked += 1;
      return asked <= failures ? Response.json({ error: "The suggestion listed the place's colours back. Ask for another." }, { status: 502 })
        : Response.json({ suggestion: { text: "a waxed rain jacket, dark jeans, rubber boots", reason: "Rain." } });
    });
    const props = { project: mkProject([]), characterId: "c1", onProjectUpdated() {} };
    let tree;
    for (let tick = 0; tick < 300; tick += 1) {
      tree = runtime.render(FilmPlaceOutfits, props); await runtime.flushEffects();
      if (expected === "proposed" ? /a waxed rain jacket/.test(words(tree)) : /couldn.t settle/.test(words(tree))) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const text = words(tree);
    assert.doesNotMatch(text, /colours back|Ask for another/, "the Director's own refusal is never handed to the artist");
    if (expected === "proposed") { assert.match(text, /a waxed rain jacket/); assert.equal(asked, 3); }
    else { assert.match(text, /I couldn.t settle on an outfit for this place/); assert.equal(asked, 3, "three tries, then it stops asking"); assert.ok(button(tree, /^Another suggestion$/)); }
    runtime.dispose();
  }
});
