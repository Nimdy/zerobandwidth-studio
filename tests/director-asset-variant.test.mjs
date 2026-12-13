/**
 * A LIBRARY CHARACTER THE LOOK CANNOT CARRY, DRAWN IN ITS MEDIUM FROM HER OWN PICTURES (lib/director/
 * asset-development-server.ts; owner, 2026-11-16: "make a drawn Bandwidth").
 *
 * Held here, on injected owners (no GPU, no model, no Lab database):
 *   1. a drawn look's need for a photographed library character is a VARIANT, read before anything is prepared, and
 *      preparing it writes no casting card and admits nothing, with no Board style (the owner's film had none);
 *   2. drawing is an explicit press whose budget must equal exactly the three candidates, bound to the words and
 *      picture shown; it stages HER Full Body through the Canvas side and admits three Lab image edits whose prompts
 *      are the shown words byte for byte; a lane this machine does not offer refuses, nothing substituted;
 *   3. one batch at a time; clips only from finished candidates, each with its own shown motion;
 *   4. the artist's pick is recorded, never official; making official needs that exact pick and creates a NEW
 *      character with her drawn form and whom she was drawn from; the cast link carries forward.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkProject } from "./helpers.mjs";
import { filmLookFixture, filmStyleFixture } from "./film-design-fixture.mjs";
import { planningSha } from "@/lib/projects/planning/staleness";
import { planningCastDigest, planningCastableDigest, planningDigestSha } from "@/lib/projects/planning/sources";
import { directorStorySourceSha } from "@/lib/projects/director-story-source";
import { executeDirectorAssetCommand, readDirectorAssets, parseDirectorAssetCommand } from "@/lib/director/asset-development-server";
import { castVariantPoses } from "@/lib/director/cast-variant";

const clone = (value) => structuredClone(value), stamp = "2026-11-16T12:00:00.000Z";
const BODY = "a".repeat(64), HEAD = "e".repeat(64);
const MEDIUM = "Cel Animation, Glow Cel, Limited Palette";
const ref = (filename) => ({ filename, subfolder: "character-library/bw-1", type: "output" });

function fixture({ stills = true, clips = true, form = { embodiment: "human", form: "a woman", pronoun: "she" } } = {}) {
  const content = { title: "Bandwidth and the Pulse", outline: "Bandwidth walks the tunnels and finds the artifact.",
    characters: [{ name: "Bandwidth", role: "navigator", design: "A woman who moves through darkness.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" }, libraryId: "bw-1" }],
    locations: [{ name: "Matrix Underworld", description: "Data tunnels.", libraryId: "loc-1" }] };
  /* The owner's film: library cast on, and NO Board style (its style lock never reached the Board). */
  const project = { ...mkProject([]), id: "variant-project", name: content.title, kind: "visual", castPolicy: "ensemble", treatment: content.outline, storyboardBoard: { panels: [], concepts: [], casting: [] } };
  const story = { binding: { projectId: project.id, messageId: "story-proposal", revision: 1, contentSha: planningSha(content), sourceSha: directorStorySourceSha(project) }, content };
  const characters = new Map([["bw-1", { id: "bw-1", name: "Bandwidth", description: "mid 30s woman", castForm: form,
    sourceArtifact: { artifactId: `sha256:${HEAD}`, artifactSha256: HEAD, byteLength: 10, ref: ref("head.png"), selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: stamp },
    views: { headshot: ref("head.png"), body: ref("body.png") }, createdAt: stamp, updatedAt: stamp }]]);
  const locations = new Map([["loc-1", { id: "loc-1", name: "Matrix Underworld", image: null }]]);
  const library = () => planningCastDigest([...characters.values()]), castable = () => planningCastableDigest(project, library());
  const lookContent = filmLookFixture();
  for (const pitch of lookContent.pitches) {
    pitch.medium = { family: "drawn", phrase: MEDIUM }; pitch.castForm = "drawn"; pitch.capture = "clean linework over luminous fill, cyan-violet split";
    pitch.cast = [{ needs: "human (a woman)", why: "Source requires Bandwidth's recorded human form; drawn medium does not support it." }];
    pitch.keyFrames = pitch.keyFrames.map((frame) => ({ ...frame, presence: "anonymous", characterId: null }));
  }
  lookContent.chosen = "B";
  const inputs = { "source.cast:": planningDigestSha(library()), "source.castable:": planningDigestSha(castable()), "source.film-words:": "1".repeat(64) };
  const artifact = (id, kind, value, recorded) => ({ id, projectId: project.id, kind, key: "", version: 1, schemaVersion: 1, status: "accepted",
    inputs: recorded, inputsSha: planningSha(recorded), content: value, contentSha: planningSha(value), findings: [], metrics: {}, origin: "brain", passVersion: "test" });
  const look = artifact("look-2", "film.look", lookContent, inputs);
  const style = artifact("style-2", "film.design.style", { ...filmStyleFixture(), formatTags: MEDIUM }, { ...inputs, "film.look:": look.contentSha });
  const binding = { projectId: project.id, storyMessageId: story.binding.messageId, storyContentSha: story.binding.contentSha, sourceSha: directorStorySourceSha(project),
    lookArtifactId: look.id, lookContentSha: look.contentSha, lookInputsSha: look.inputsSha, styleArtifactId: style.id, styleContentSha: style.contentSha, styleInputsSha: style.inputsSha };
  const phases = new Map(), records = new Map(), picks = [], labRuns = new Map(), admissions = [], staged = [], carried = [];
  const lanes = { stills: stills ? { offered: true, label: "FLUX.2 klein base 4B", packageId: "flux2-klein-base-4b-edit", revisionId: "flux2-klein-base-4b-edit@sha256:" + "9".repeat(64), refusal: null }
    : { offered: false, label: "FLUX.2 klein base image edit", packageId: null, revisionId: null, refusal: "This machine has no image-edit lane that can draw her from her own pictures. Nothing was substituted." },
  clips: clips ? { offered: true, label: "LTX 2.5 two-stage · INT8 (production)", packageId: "ltx25-i2v-two-stage", refusal: null }
    : { offered: false, label: "LTX 2.5 Image → Video", packageId: null, refusal: "This machine offers no Image → Video lane, so she can only be seen in stills here." } };
  const save = (map, key, value, before) => {
    if (before ? JSON.stringify(map.get(key)) !== JSON.stringify(before) : map.has(key)) return false;
    map.set(key, clone(value)); return true;
  };
  let actor = true, request = 0;
  const deps = {
    project: async (id) => (id === project.id ? project : null),
    artifact: (id) => [look, style].find((row) => row.id === id) ?? null,
    accepted: (_p, kind) => (kind === "film.look" ? look : kind === "film.design.style" ? style : null),
    story: async () => story, library: async () => library(), castable: async () => castable(),
    inputs: async () => new Map([...Object.entries(inputs), ["source.cast:", planningDigestSha(library())], ["source.castable:", planningDigestSha(castable())], ["film.look:", look.contentSha]]),
    phases: (p) => [...phases.values()].filter((row) => !p || row.projectId === p).map(clone), grants: () => [],
    savePhase: (value, before) => save(phases, value.phaseId, value, before), saveGrant: () => { throw new Error("no card budget in this film"); },
    authorized: () => actor,
    setCards: async () => { throw new Error("a look that needs only a variant writes no casting card"); },
    character: async (id) => characters.get(id) ?? null, location: async (id) => locations.get(id) ?? null,
    identify: async () => ({ sha256: BODY, byteLength: 10 }), picks: () => [], savePick: () => {},
    active: () => null, latest: () => null, job: () => null,
    referenceOffers: async (character) => character.id === "bw-1" ? [
      { characterId: "bw-1", name: "Bandwidth", view: "headshot", authority: "identity-source", ref: ref("head.png"), sha256: HEAD, byteLength: 10 },
      { characterId: "bw-1", name: "Bandwidth", view: "body", authority: "upload", ref: ref("body.png"), sha256: BODY, byteLength: 10 }] : [],
    variantLanes: async () => lanes,
    variantClipRequest: async (start, prompt, seed) => (clips ? { request: { mode: "i2v", packageId: "ltx25-i2v-two-stage", prompt, inputs: [start.sha256], seeds: [seed] } } : { refusal: lanes.clips.refusal }),
    labRun: (id) => labRuns.get(id) ?? null,
    stageReference: async (characterId, view, sha) => { staged.push({ characterId, view, sha }); return { sha256: sha, width: 1086, height: 1448 }; },
    stageOutput: async (run) => ({ sha256: run.output.sha256, width: 1216, height: 1632 }),
    admitLab: async (body, tags) => {
      admissions.push({ body: clone(body), tags: [...tags] });
      const runId = `lab-${admissions.length}`; labRuns.set(runId, { runId, status: "queued", output: null, lastError: null, prompt: body.prompt }); return { runId, seed: body.seeds[0] };
    },
    seed: () => 7,
    variantRuns: (p) => [...records.values()].filter((row) => row.projectId === p).map(clone),
    saveVariantRuns: (value, before) => save(records, value.recordId, value, before),
    variantPicks: (p) => picks.filter((row) => row.projectId === p).map(clone), saveVariantPick: (pick) => picks.push(clone(pick)),
    variantOfficial: async ({ name, castForm, derivedFrom, output }) => {
      const id = "drawn-1";
      characters.set(id, { id, name, description: "", castForm, derivedFrom, views: { front: output.ref },
        sourceArtifact: { artifactId: `sha256:${output.sha256}`, artifactSha256: output.sha256, byteLength: output.byteLength, ref: output.ref, selectedFrom: { kind: "managed-view", view: "front" }, selectedAt: stamp } });
      return { officialId: id };
    },
    carry: async (input) => { carried.push(clone(input)); return { id: "look-3", status: "draft", content: { chosen: null } }; },
  };
  const execute = (command, requestId = `request-${++request}`) => executeDirectorAssetCommand({ projectId: project.id, requestId, userMessageId: "artist-turn", command }, deps);
  const read = () => readDirectorAssets(project.id, deps);
  const finish = (runId, status = "succeeded") => { const run = labRuns.get(runId); run.status = status;
    if (status === "succeeded") run.output = { ref: { filename: `${runId}.png`, subfolder: "lab", type: "output" }, sha256: runId.replace(/\D/g, "").repeat(64).slice(0, 64), byteLength: 99, mediaKind: "image" };
    else run.lastError = "The guardian refused this Run."; };
  return { project, binding, deps, characters, phases, records, picks, labRuns, admissions, staged, carried, execute, read, finish, revoke: () => { actor = false; } };
}

test("a drawn look's need for a photographed library character is read as her drawn variant, and preparing it writes no card and draws nothing", async () => {
  const h = fixture(), before = clone(h.project);
  const initial = await h.read();
  assert.deepEqual(initial.binding, h.binding, "no Board style is needed to read or prepare it");
  assert.equal(initial.variants.length, 1);
  const [variant] = initial.variants;
  assert.equal(variant.name, "Bandwidth (drawn)"); assert.equal(variant.sourceName, "Bandwidth"); assert.equal(variant.letter, "B");
  assert.deepEqual(variant.castForm, { embodiment: "drawn", form: "a woman", pronoun: "she" });
  assert.equal(variant.variantSha, null, "nothing can be drawn before the phase is prepared");
  assert.equal(variant.source.view, "body", "her whole figure, not her headshot");
  assert.deepEqual(variant.candidates.map((row) => row.instruction), castVariantPoses({ medium: MEDIUM, treatment: "clean linework over luminous fill", form: { embodiment: "drawn", form: "a woman", pronoun: "she" } }).map((pose) => pose.instruction));
  const prepared = await h.execute({ kind: "prepare-assets", binding: h.binding });
  assert.match(prepared.text, /Look B cannot carry Bandwidth's pictures, so I prepared Bandwidth \(drawn\)/);
  assert.deepEqual(h.project, before, "no casting card, Board or project write");
  assert.equal(h.admissions.length, 0); assert.equal(h.phases.size, 1);
  const reading = await h.read();
  assert.match(reading.variants[0].variantSha, /^[a-f0-9]{64}$/);
  assert.deepEqual(reading.castNeeds.map((row) => [row.index, row.linkedTo]), [[0, null]]);
});

test("drawing is an exact three-image press, bound to the shown words and her picture, through the Lab's admission only", async () => {
  const h = fixture();
  await h.execute({ kind: "prepare-assets", binding: h.binding });
  const shown = (await h.read()).variants[0];
  const draw = { kind: "draw-asset-variant", binding: h.binding, variantId: shown.variantId, variantSha: shown.variantSha, maxNewRuns: 3 };
  assert.ok(parseDirectorAssetCommand(draw), "a closed command the route parses");
  assert.throws(() => parseDirectorAssetCommand({ ...draw, maxNewRuns: 4 }), /one to 3/);
  await assert.rejects(h.execute({ ...draw, maxNewRuns: 2 }), /exactly 3 new Runs/);
  await assert.rejects(h.execute({ ...draw, variantSha: "f".repeat(64) }), /changed since you saw them/);
  assert.equal(h.admissions.length, 0); assert.equal(h.records.size, 0, "a refused press records nothing");
  const result = await h.execute(draw, "draw-press");
  assert.match(result.text, /^I queued 3 drawings of Bandwidth \(drawn\), each from Bandwidth's own Full Body picture/);
  assert.deepEqual(h.staged, [{ characterId: "bw-1", view: "body", sha: shown.source.sha256 }]);
  assert.equal(h.admissions.length, 3);
  for (const [index, admission] of h.admissions.entries()) {
    assert.deepEqual(admission.body, { mode: "image", packageId: "flux2-klein-base-4b-edit", expectedRevision: "flux2-klein-base-4b-edit@sha256:" + "9".repeat(64),
      prompt: shown.candidates[index].instruction, negativePrompt: null, inputs: [shown.source.sha256], slotValues: { width: 1216, height: 1632 }, seeds: [7] }, "the shown words, byte for byte");
    assert.deepEqual(admission.tags, ["Director", "cast variant", "Bandwidth (drawn)", `candidate ${index + 1}`]);
  }
  /* The same request id replays without a second admission; a new press while any is queued is refused. */
  await h.execute(draw, "draw-press");
  assert.equal(h.admissions.length, 3);
  await assert.rejects(h.execute({ ...draw, variantSha: (await h.read()).variants[0].redrawSha }), /already being drawn/);
  assert.equal(h.admissions.length, 3);
  const drawing = (await h.read()).variants[0];
  assert.deepEqual(drawing.candidates.map((row) => row.status), ["queued", "queued", "queued"]);
  assert.equal(drawing.variantSha, shown.variantSha, "after a drawing the reading binds what was drawn");
  /* Without the actor's recorded turn nothing runs. */
  h.revoke();
  await assert.rejects(h.execute({ ...draw, variantSha: shown.variantSha }, "request-9"), /explicit recorded project user turn/);
});

test("a machine without the image-edit lane refuses the draw by name, and none is substituted", async () => {
  const h = fixture({ stills: false });
  await h.execute({ kind: "prepare-assets", binding: h.binding });
  const shown = (await h.read()).variants[0];
  assert.equal(shown.stills.offered, false);
  await assert.rejects(h.execute({ kind: "draw-asset-variant", binding: h.binding, variantId: shown.variantId, variantSha: shown.variantSha, maxNewRuns: 3 }), /no image-edit lane that can draw her/);
  assert.equal(h.admissions.length, 0);
});

test("clips come only from finished candidates, each with its own shown motion, and never while a batch is still drawing", async () => {
  const h = fixture();
  await h.execute({ kind: "prepare-assets", binding: h.binding });
  const shown = (await h.read()).variants[0];
  await h.execute({ kind: "draw-asset-variant", binding: h.binding, variantId: shown.variantId, variantSha: shown.variantSha, maxNewRuns: 3 });
  const animate = { kind: "animate-asset-variant", binding: h.binding, variantId: shown.variantId, variantSha: shown.variantSha, maxNewRuns: 2 };
  await assert.rejects(h.execute(animate), /already being drawn/);
  h.finish("lab-1"); h.finish("lab-2"); h.finish("lab-3", "failed");
  const drawn = (await h.read()).variants[0];
  assert.deepEqual(drawn.candidates.map((row) => row.status), ["completed", "completed", "failed"]);
  assert.equal(drawn.candidates[2].error, "The guardian refused this Run.");
  await assert.rejects(h.execute({ ...animate, maxNewRuns: 3 }), /exactly 2 new Runs/);
  await h.execute(animate);
  assert.deepEqual(h.admissions.slice(3).map((row) => [row.body.prompt, row.body.inputs[0]]), [[shown.candidates[0].motion, h.labRuns.get("lab-1").output.sha256], [shown.candidates[1].motion, h.labRuns.get("lab-2").output.sha256]]);
  const clips = (await h.read()).variants[0].candidates.map((row) => row.clip?.status ?? null);
  assert.deepEqual(clips, ["queued", "queued", null]);
});

test("the artist's pick is recorded and never official; making official needs that exact pick and makes a NEW drawn character that remembers her", async () => {
  const h = fixture();
  await h.execute({ kind: "prepare-assets", binding: h.binding });
  const shown = (await h.read()).variants[0];
  await h.execute({ kind: "draw-asset-variant", binding: h.binding, variantId: shown.variantId, variantSha: shown.variantSha, maxNewRuns: 3 });
  h.finish("lab-1"); h.finish("lab-2"); h.finish("lab-3");
  const drawn = (await h.read()).variants[0];
  const pick = (index) => ({ kind: "pick-asset-variant", binding: h.binding, variantId: drawn.variantId, variantSha: drawn.variantSha, runId: drawn.candidates[index].runId, artSha256: drawn.candidates[index].artSha256 });
  const official = (index) => ({ ...pick(index), kind: "make-asset-variant-official" });
  await assert.rejects(h.execute(official(1)), /Pick this exact candidate/);
  await assert.rejects(h.execute({ ...pick(1), artSha256: "f".repeat(64) }), /finished candidate of this exact drawing/);
  await h.execute(pick(1));
  assert.equal(h.characters.size, 1, "a pick creates nothing");
  assert.equal((await h.read()).variants[0].selectedRunId, "lab-2");
  await assert.rejects(h.execute(official(0)), /Pick this exact candidate/, "the pick names which picture becomes her");
  const made = await h.execute(official(1));
  assert.equal(made.officialId, "drawn-1");
  const character = h.characters.get("drawn-1");
  assert.equal(character.name, "Bandwidth (drawn)"); assert.equal(character.description, "", "no prose describing what her picture shows");
  assert.deepEqual(character.castForm, { embodiment: "drawn", form: "a woman", pronoun: "she" });
  assert.deepEqual({ ...character.derivedFrom, createdAt: null }, { version: 1, characterId: "bw-1", name: "Bandwidth", reference: { view: "body", sha256: shown.source.sha256 },
    medium: MEDIUM, family: "drawn", projectId: h.project.id, labRunId: "lab-2", artifactSha256: drawn.candidates[1].artSha256, createdAt: null });
  assert.equal(h.characters.get("bw-1").name, "Bandwidth", "the source character is never written");
  const reading = await h.read();
  assert.equal(reading.variants[0].officialId, "drawn-1");
  assert.deepEqual(reading.castNeeds.map((row) => row.linkedTo), ["drawn-1"]);
  assert.equal((await h.execute(official(1))).officialId, "drawn-1", "a repeat recreates nothing");
  assert.equal(h.characters.size, 2);
  await assert.rejects(h.execute({ kind: "draw-asset-variant", binding: h.binding, variantId: drawn.variantId, variantSha: reading.variants[0].redrawSha ?? drawn.variantSha, maxNewRuns: 3 }), /already official/);
  /* The cast carries forward with the variant's link: its picked Run and whom she was drawn from. */
  await h.execute({ kind: "carry-forward-asset-cast", binding: h.binding });
  assert.deepEqual(h.carried[0].links, [{ cardId: drawn.variantId, officialId: "drawn-1", needIndex: 0, conceptId: "lab-2", sourceArtifactSha256: drawn.candidates[1].artSha256, decisionMessageId: "artist-turn", variantOf: "bw-1" }]);
  assert.equal((await h.read()).carryForwardArtifactId, "look-3");
});

test("a library character the look can carry, or a story with only library rows and no need, prepares nothing new", async () => {
  const h = fixture({ form: { embodiment: "drawn", form: "a woman", pronoun: "she" } });
  const reading = await h.read();
  assert.equal(reading.variants, undefined);
  assert.match(reading.unavailable ?? "", /neither new in your story nor in your library/, "a need nothing can fill is said, never guessed");
});

test("a phase prepared before its style reached the Board accepts that style landing later; a style the phase had may not change", async () => {
  const style = (tags) => ({ tags, filmLook: "cyan-violet split", world: "Data tunnels." });
  const h = fixture();
  await h.execute({ kind: "prepare-assets", binding: h.binding });
  h.project.storyboardBoard = { ...h.project.storyboardBoard, styleContract: style("Cel Animation") };
  assert.equal((await h.read()).error, null, "the accepted style landing on the Board is not a change");
  const g = fixture();
  g.project.storyboardBoard = { ...g.project.storyboardBoard, styleContract: style("Cel Animation") };
  await g.execute({ kind: "prepare-assets", binding: g.binding });
  assert.equal((await g.read()).error, null);
  g.project.storyboardBoard = { ...g.project.storyboardBoard, styleContract: style("Gouache Painting") };
  assert.equal((await g.read()).error, "The asset phase's bound style changed.");
});
