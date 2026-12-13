/**
 * A DIRECTOR PITCH'S KEY-FRAME PROOFS (design §4.8, S7; 2026-09-25).
 *
 * The reduced compiler composes a key frame from the pitch's own words and
 * nothing else; the prepare route writes the four frames onto the board as
 * concept-lane concepts and queues nothing; a proof is found again by its
 * letter, frame and composed blocks, so it survives the choice and an edited
 * frame shows "not drawn" rather than a picture of the old words. The route
 * refuses a key frame that names a library character, and an engine this
 * machine cannot run. "Draw the looks" never admits a proof, and the proofs'
 * own draw loop stops at the first refusal. In Director mode the older
 * Direction A, B or C card shows only on a board that holds directions;
 * Film retains those manual controls in Advanced.
 *
 * The planner brain is the canned stub; every route is the actual handler
 * against a sandboxed store. No GPU runs: where a picture must land, it is
 * settled through the store's own claim and adoption.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { register } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { CAST_IDS, DEFAULT_ANSWERS, installPlannerStub, lookAnswer, pitchA, pitchB, pitchC } from "./director-planner-stub.mjs";
import { mountedArtistWorkspace } from "./artist-workspace-harness.mjs";
import { mkProject } from "./helpers.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

/* The DGX Spark, where the concept lane draws with klein by default. */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "look-proof-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const planner = installPlannerStub(DEFAULT_ANSWERS);

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const { buildSongReading } = await import("@/lib/projects/song-reading");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const look = await import("@/lib/projects/planning/look-types");
const { namedColour } = await import("@/lib/projects/planning/named-colours");
const { worldConceptBlocks } = await import("@/lib/projects/world-concepts");
const conceptContract = await import("@/lib/projects/storyboard-concept-contract");
const { storyboardConceptEngineHardwareRefusal } = await import("@/lib/projects/storyboard-board-types");
const gpuJobs = await import("@/lib/projects/gpu-job-store");
const proofsRoute = await import("../app/api/projects/[projectId]/planning/[stage]/proofs/route.ts");

// This suite stubs planner HTTP; host service residency is outside its proof/route scope.
runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3, plannerResidency: { configured: () => false } });

after(async () => {
  planner.restore();
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
});

const made = [];
afterEach(async () => {
  while (made.length) await store.deleteProject(made.pop());
});

const human = await characters.createCharacter({ name: "Wren", description: "" });
await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
const wisp = await characters.createCharacter({ name: "Wren Wisp", description: "" });
await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
CAST_IDS.human = human.id;
CAST_IDS.wisp = wisp.id;

/* ------------------------------------------------------------ fixtures -- */

/**
 * A FICTIONAL PITCH, NOT THE OWNER'S WORDS: a salt works in three colour
 * groups, with object-named colours (bone, pearl) in one of them, a capture
 * of its own, and an arc that skips a section a key frame falls in.
 */
function saltPitch() {
  return {
    ...pitchA(),
    title: "Salt Works",
    logline: "A salt works dries its pans one by one under a white sun.",
    idea: "The film stays on the salt pans; every section rakes one more pan dry.",
    visualLaw: "Every frame holds a line of raked salt.",
    worldSentence: "Shallow salt pans divided by low clay walls, a rake shed and a pump house.",
    anchors: ["salt pans", "rake shed"],
    places: [
      { name: "The salt pans", oneLine: "Shallow square pans of brine divided by low clay walls.", kind: "natural", timeOfDay: "noon", paletteGroup: "brine" },
      { name: "The rake shed", oneLine: "A timber shed of long wooden rakes hung in rows.", kind: "built", timeOfDay: "dusk", paletteGroup: "timber" },
      { name: "The pump house", oneLine: "A brick pump house with one iron wheel.", kind: "built", timeOfDay: "night", paletteGroup: "iron" },
    ],
    palette: [
      { name: "bone", role: "the dry salt", group: "brine" },
      { name: "teal", role: "the brine", group: "brine" },
      { name: "burnt sienna", role: "the rakes", group: "timber" },
      { name: "pearl", role: "the crusted rims", group: "brine" },
      { name: "charcoal", role: "the pump wheel", group: "iron" },
    ],
    paletteArc: [{ sectionIndex: 2, group: "timber" }, { sectionIndex: 0, group: "brine" }, { sectionIndex: 1, group: "brine" }],
    medium: { family: "photographic", phrase: "photographic film still, bleached daylight, medium format." },
    capture: "coarse grain, lifted blacks",
    castForm: "human",
    cast: [{ characterId: CAST_IDS.human, form: "a woman", why: "she rakes the pans" }],
    keyFrames: [
      { title: "First pan", sectionIndex: 0, placeId: "The salt pans", presence: "none", characterId: null, size: "wide", words: "A row of shallow salt pans at noon, the nearest one raked into white furrows, low clay walls running to the horizon." },
      { title: "Raker", sectionIndex: 1, placeId: "The salt pans", presence: "cast", characterId: CAST_IDS.human, size: "medium", words: "The woman at the left third of the frame drawing a long rake through wet salt, her shadow short under the noon sun." },
      { title: "Rakes", sectionIndex: 2, placeId: "The rake shed", presence: "none", characterId: null, size: "medium", words: "Long wooden rakes hung in rows inside the timber shed, dusk light through the slats." },
      { title: "The wheel", sectionIndex: 3, placeId: "The pump house", presence: "none", characterId: null, size: "detail", words: "The iron wheel of the pump house fills the frame, rust flaking at its rim." },
    ],
    risks: [{ what: "Bleached daylight may flatten the salt into white paper.", axis: "medium" }],
    /* Its set pieces happen in its own places. */
    setPieces: pitchA().setPieces.map((piece, index) => ({ ...piece, placeName: ["The salt pans", "The rake shed", "The pump house"][index % 3] })),
  };
}

function parsedSalt() {
  const parsed = look.parseLookV1(lookAnswer({ pitches: [saltPitch(), pitchB(), pitchC()] }));
  assert.equal(parsed.ok, true, parsed.error);
  return parsed.value.pitches[0];
}

async function projectWithNotes() {
  const project = await store.createProject({ name: `Proof ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-25T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Test Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment: "A slow song about keeping watch until the signal comes." });
  await routes.acceptPlanningStageArtifact(project.id, "song-notes", { artifactId: (await settle(project.id, "song-notes")).id });
  return store.getProject(project.id);
}

async function settle(projectId, stage, body = { key: "" }) {
  const queued = await routes.queuePlanningRun(projectId, stage, body);
  for (let tick = 0; tick < 1500; tick += 1) {
    const row = jobs.getPlanningJob(queued.body.planningJobId);
    if (row && !["queued", "running"].includes(row.status)) {
      assert.equal(row.status, "done", row.error ?? "");
      return artifacts.getPlanningArtifact(row.artifactId);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out on ${stage}`);
}

/* The actual route handler, as the card calls it. */
async function post(projectId, body, stage = "look") {
  const response = await proofsRoute.POST(
    new Request(`http://sandbox/api/projects/${projectId}/planning/${stage}/proofs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId, stage }) },
  );
  return { status: response.status, body: await response.json() };
}

/** Settle a concept's picture the way the worker would: claimed under a Run against its digest, then adopted. */
async function drawConcept(projectId, conceptId, { adopt = true } = {}) {
  const concept = (await store.getProject(projectId)).storyboardBoard.concepts.find((entry) => entry.id === conceptId);
  const runId = randomUUID();
  const sha = conceptContract.storyboardConceptSourceSha256(conceptContract.storyboardConceptSourceSnapshot(projectId, concept));
  assert.equal((await store.claimStoryboardConceptRender(projectId, conceptId, runId, sha)).outcome, "claimed");
  if (adopt) assert.equal((await store.adoptStoryboardConceptRender(projectId, conceptId, runId, sha, { ref: { filename: `${conceptId}-${runId}.png`, subfolder: "x", type: "output" }, width: 1344, height: 768 })).outcome, "adopted");
}

const concepts = async (projectId) => (await store.getProject(projectId)).storyboardBoard?.concepts ?? [];

/* ------------------------------------------------------------ composer -- */

test("a pitch key frame is composed from the pitch's own words: its medium, its capture, the colours of its place by name, and its words verbatim, nothing else", () => {
  const pitch = parsedSalt();
  const library = ["Wren", "Wren Wisp"];
  for (const [index, frame] of pitch.keyFrames.entries()) {
    const blocks = look.pitchProofBlocks(pitch, index);
    assert.equal(blocks.design, frame.words, "the frame's words, byte for byte");
    assert.deepEqual(blocks.tags, ["photographic film still", "bleached daylight", "medium format"], "the medium phrase at its commas");
    assert.deepEqual(blocks.target, [frame.title]);
    const group = pitch.places.find((place) => place.id === frame.placeId).paletteGroup;
    const names = pitch.palette.filter((entry) => entry.group === group).map((entry) => entry.name);
    const clause = names.length === 1 ? `palette of ${names[0]}` : `palette of ${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
    assert.deepEqual(blocks.style, ["coarse grain", "lifted blacks", clause], "the capture, then ONE colour clause of the frame's place's group, in palette order");
    const composed = worldConceptBlocks(blocks);
    assert.doesNotMatch(composed, /#/, "never a hex");
    for (const entry of pitch.palette) assert.equal(composed.includes(entry.role), false, `never a colour's role ("${entry.role}")`);
    for (const field of [pitch.title, pitch.logline, pitch.idea, pitch.visualLaw, blocks.title]) assert.equal(composed.includes(field), false, `never "${field}"`);
    for (const name of library) assert.doesNotMatch(composed, new RegExp(`\\b${name}\\b`), "never a name");
  }
  assert.deepEqual(look.pitchProofBlocks(pitch, 0).style.at(-1), "palette of bone, teal and pearl", "three names read as one list of colours");
  assert.equal(look.pitchProofBlocks(pitch, 2).style.at(-1), "palette of burnt sienna");
  assert.deepEqual(look.pitchProofBlocks({ ...pitch, capture: null }, 3).style, ["palette of charcoal"], "no capture: the colour clause alone");
  assert.equal(look.pitchProofBlocks(pitch, 1).title, "A · Raker", "the card's title is the letter and the frame's, and it is never composed");
});

test("the colour script runs in song order, one cell per section the arc colours with that group's colours from the vocabulary, and every key frame marked where it falls", () => {
  const pitch = parsedSalt();
  const cells = look.pitchColourScript(pitch);
  assert.deepEqual(cells.map((cell) => cell.sectionIndex), [0, 1, 2, 3], "sorted by section; the arc was written 2, 0, 1");
  assert.deepEqual(cells.map((cell) => cell.group), ["brine", "brine", "timber", null], "section 3 only a key frame names: a cell with no colour");
  const hexes = (...names) => names.map((name) => ({ name, hex: namedColour(name).hex }));
  assert.deepEqual(cells[0].colours, hexes("bone", "teal", "pearl"));
  assert.deepEqual(cells[2].colours, hexes("burnt sienna"));
  assert.deepEqual(cells[3].colours, []);
  assert.deepEqual(cells.map((cell) => cell.keyFrames), [[0], [1], [2], [3]], "each of the four key frames at its section");

  const orphan = lookAnswer({ pitches: [{ ...saltPitch(), paletteArc: [{ sectionIndex: 0, group: "copper" }] }, pitchB(), pitchC()] });
  const parsed = look.parseLookV1(orphan);
  assert.equal(parsed.ok, false, "an arc naming a group no colour belongs to never parses");
  assert.match(parsed.error, /copper/);
});

/* ------------------------------------------------------- route and store -- */

test("preparing a pitch's proofs writes its four key frames onto the board as concepts drawn with klein on the Spark, queues nothing, reuses them when asked again, and draws again on fresh seeds", async () => {
  const project = await projectWithNotes();
  const draft = await settle(project.id, "look");
  assert.equal(project.storyboardBoard ?? null, null, "no board yet");

  const first = await post(project.id, { artifactId: draft.id, letter: "B" });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.engine, "flux2-klein-card", "klein base at high quality by default where it runs");
  const board = await concepts(project.id);
  assert.equal(board.length, 4, "the board was created and holds the four proofs");
  const B = look.parseLookV1(draft.content).value.pitches[1];
  for (const [index, id] of first.body.conceptIds.entries()) {
    const concept = board.find((entry) => entry.id === id);
    assert.deepEqual([concept.role, concept.pitchLetter, concept.pitchFrameIndex, concept.engine], ["pitch", "B", index, "flux2-klein-card"]);
    assert.equal(conceptContract.storyboardConceptPrompt(concept), worldConceptBlocks(look.pitchProofBlocks(B, index)), "the prompt is the composed blocks, exactly");
    assert.equal(look.pitchProofConcept(board, B, index).id, id, "found again by its words");
  }
  assert.deepEqual(gpuJobs.listActiveGpuJobs(), [], "preparing queues nothing on the GPU");
  assert.deepEqual(gpuJobs.listActiveWorkflowPackageJobs(), [], "and admits no Run");

  const again = await post(project.id, { artifactId: draft.id, letter: "B" });
  assert.deepEqual(again.body.conceptIds, first.body.conceptIds, "asked again, the same concepts");
  assert.deepEqual((await concepts(project.id)).map((concept) => concept.seed), board.map((concept) => concept.seed), "on the same seeds");

  await drawConcept(project.id, first.body.conceptIds[0]);
  const redrawn = await post(project.id, { artifactId: draft.id, letter: "B", redraw: true });
  assert.deepEqual(redrawn.body.conceptIds, first.body.conceptIds, "drawn again: the same concepts");
  const redrawnBoard = await concepts(project.id);
  for (const concept of redrawnBoard) {
    assert.notEqual(concept.seed, board.find((entry) => entry.id === concept.id).seed, "on fresh seeds");
    assert.equal(concept.art, null, "the old picture is gone");
  }

  const engines = await proofsRoute.GET(new Request(`http://sandbox/api/projects/${project.id}/planning/look/proofs`), { params: Promise.resolve({ projectId: project.id, stage: "look" }) });
  assert.deepEqual(await engines.json(), { engines: ["z-image-turbo", "flux2-klein", "flux2-klein-card"], defaultEngine: "flux2-klein-card" });
});

test("proofs are the look's alone: another stage, a rejected version and another project's look are not found", async () => {
  const project = await projectWithNotes();
  const other = await projectWithNotes();
  const draft = await settle(project.id, "look");
  const foreign = await settle(other.id, "look");

  assert.equal((await post(project.id, { artifactId: draft.id, letter: "A" }, "song-notes")).status, 404);
  assert.equal((await post(project.id, { artifactId: foreign.id, letter: "A" })).status, 404, "another project's look");
  await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: draft.id, choice: "C" });
  assert.equal(artifacts.getPlanningArtifact(draft.id).status, "rejected", "choosing writes a new accepted version and retires the draft");
  const refused = await post(project.id, { artifactId: draft.id, letter: "A" });
  assert.equal(refused.status, 404, "a rejected version has no proofs");
  assert.deepEqual(await concepts(project.id), [], "nothing was written");
  assert.equal((await post(project.id, { artifactId: draft.id, letter: "D" })).status, 400);
});

test("a key frame that names a library character is refused, naming the frame, and nothing is written; the artist's edit bypasses the pass's lint, so the route holds it", async () => {
  const project = await projectWithNotes();
  const draft = await settle(project.id, "look");
  const content = structuredClone(draft.content);
  content.pitches[0].keyFrames[0].words = "Wren at the left third of the frame, her eyes on the open shutter, cold starlight across one cheek.";
  const edit = await routes.savePlanningArtistEdit(project.id, "look", { key: "", content: { ...content, chosen: "A" } });
  const before = await concepts(project.id);

  const refused = await post(project.id, { artifactId: edit.body.artifact.id, letter: "A" });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Pitch A's key frame 1, "Watching", names Wren\b/);
  assert.deepEqual(await concepts(project.id), before, "the board is unchanged");

  const unnamed = await post(project.id, { artifactId: edit.body.artifact.id, letter: "B" });
  assert.equal(unnamed.status, 200, "a pitch whose frames name no one is drawn");
});

test("a proof survives the choice, and a proof whose words no draft or accepted look still holds is removed, unless a Run is drawing it", async () => {
  const project = await projectWithNotes();
  const draft = await settle(project.id, "look");
  const prepared = await post(project.id, { artifactId: draft.id, letter: "A" });
  for (const id of prepared.body.conceptIds) await drawConcept(project.id, id);

  const chosen = (await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: draft.id, choice: "A" })).body.artifact;
  const acceptedA = look.parseLookV1(chosen.content).value.pitches[0];
  const board = await concepts(project.id);
  assert.deepEqual(acceptedA.keyFrames.map((_, index) => look.pitchProofConcept(board, acceptedA, index)?.id), prepared.body.conceptIds, "the accepted version shows the same drawn proofs");
  assert.ok(acceptedA.keyFrames.every((_, index) => look.pitchProofConcept(board, acceptedA, index).art), "with their pictures");

  /* A new take rewrites A's first two frames, and the artist chooses A from it. */
  const take = pitchA();
  take.keyFrames[0].words = "The instrument hall before dawn, every telescope turned to the same patch of sky.";
  take.keyFrames[1].words = "Rows of telescopes on iron stands, one bulb burning over the far door.";
  planner.queue("look", lookAnswer({ pitches: [take, pitchB(), pitchC()] }));
  const second = await settle(project.id, "look", { key: "", fresh: true });
  await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: second.id, choice: "A" });
  const [oldFirst, oldSecond, oldThird, oldFourth] = prepared.body.conceptIds;
  await drawConcept(project.id, oldSecond, { adopt: false });

  const renewed = await post(project.id, { artifactId: second.id, letter: "A" });
  assert.equal(renewed.status, 404, "the chosen draft is retired; the accepted version is what is shown");
  const current = artifacts.currentAcceptedPlanningArtifact(project.id, "look", "");
  const redrawn = await post(project.id, { artifactId: current.id, letter: "A" });
  assert.equal(redrawn.status, 200, JSON.stringify(redrawn.body));
  const ids = new Set((await concepts(project.id)).map((concept) => concept.id));
  assert.equal(ids.has(oldFirst), false, "a proof of words no look holds any more is removed");
  assert.equal(ids.has(oldSecond), true, "one a Run is drawing stays, or the worker would settle onto nothing");
  assert.deepEqual(redrawn.body.conceptIds.slice(2), [oldThird, oldFourth], "unchanged frames keep their proofs");
  assert.ok(!redrawn.body.conceptIds.includes(oldFirst) && !redrawn.body.conceptIds.includes(oldSecond), "changed frames get new ones");
});

test("off the Spark an omitted engine draws with Z-Image, and klein is refused by name", async () => {
  const project = await projectWithNotes();
  const draft = await settle(project.id, "look");
  await assert.rejects(
    routes.preparePitchProofs(project.id, "look", { artifactId: draft.id, letter: "C", engine: "flux2-klein" }, { hardwareProfileId: "rtx5090" }),
    (error) => error.status === 409 && error.message === storyboardConceptEngineHardwareRefusal("flux2-klein", "rtx5090"),
  );
  assert.deepEqual(await concepts(project.id), [], "refused before anything is written");
  const drawn = await routes.preparePitchProofs(project.id, "look", { artifactId: draft.id, letter: "C" }, { hardwareProfileId: "rtx5090" });
  assert.equal(drawn.body.engine, "z-image-turbo");
  assert.ok((await concepts(project.id)).every((concept) => !("engine" in concept)), "stored as no engine, as every Z-Image concept is");
  assert.deepEqual((await routes.readPitchProofEngines(project.id, "look", { hardwareProfileId: "rtx5090" })).body, { engines: ["z-image-turbo"], defaultEngine: "z-image-turbo" });
});

/* ------------------------------------------------------------ the client -- */

/** The planning actions, mounted; the concept preview answered by the store (claim and adopt), or refused when told to. */
async function mountedActions(context, project, { refuseAfter = Infinity } = {}) {
  const seen = [];
  const params = (extra = {}) => ({ params: Promise.resolve({ projectId: project.id, ...extra }) });
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const method = init.method ?? "GET";
    const pathname = new URL(String(url), "http://sandbox").pathname.replace(`/api/projects/${project.id}`, "");
    seen.push(`${method} ${pathname}`);
    if (pathname === "/storyboard-board") return Response.json({ board: (await store.getProject(project.id)).storyboardBoard, staleSketchPanelIds: [] });
    if (pathname === "/planning/look/proofs") return proofsRoute.POST(new Request(`http://sandbox${url}`, { method, headers: { "content-type": "application/json" }, body: init.body }), params({ stage: "look" }));
    const preview = pathname.match(/^\/storyboard-board\/concepts\/([^/]+)\/preview$/);
    if (preview) {
      const concept = (await concepts(project.id)).find((entry) => entry.id === preview[1]);
      if (method === "POST") {
        if (seen.filter((entry) => /^POST .*\/preview$/.test(entry)).length > refuseAfter) {
          return Response.json({ error: "The guardian is holding the GPU for another job." }, { status: 503 });
        }
        await drawConcept(project.id, concept.id);
        return Response.json({ phase: "queued", concept, runId: (await concepts(project.id)).find((entry) => entry.id === concept.id).art.runId, error: null }, { status: 202 });
      }
      return Response.json({ phase: "completed", concept, runId: concept.art?.runId ?? null, error: null });
    }
    throw new Error(`unexpected ${method} ${pathname}`);
  });
  const runtime = await componentRuntime({ mountEffects: false });
  context.after(() => runtime.dispose());
  const { usePlanningActions } = await runtime.load("@/components/director/use-planning-actions");
  const state = { project, planning: null };
  function Harness() {
    state.planning = usePlanningActions({ project: state.project, onProjectUpdated: (next) => { state.project = next; } });
    return null;
  }
  runtime.render(Harness, {});
  return { state, seen, draw: () => runtime.render(Harness, {}) };
}

test("Draw the looks admits the worlds only: never a pitch's proof, a direction's frame or a casting card's picture", async (context) => {
  const project = await projectWithNotes();
  const draft = await settle(project.id, "look");
  await store.createStoryboardBoard(project.id, "Board");
  await store.setStoryboardConcepts(project.id, [{ title: "A world", tags: ["dusk"], target: ["a harbour"], design: "A harbour at dusk.", style: ["soft light"], thinking: "", angle: "one", words: "a harbour" }]);
  const proof = await post(project.id, { artifactId: draft.id, letter: "C" });
  const world = (await concepts(project.id)).find((concept) => concept.role === undefined);
  const client = await mountedActions(context, await store.getProject(project.id));

  const result = await client.state.planning.actions.drawConcepts();
  assert.equal(result.total, 1, "one world to draw");
  const admitted = client.seen.filter((entry) => /^POST .*\/preview$/.test(entry));
  assert.deepEqual(admitted, [`POST /storyboard-board/concepts/${world.id}/preview`], "the world alone");
  for (const id of proof.body.conceptIds) assert.equal((await concepts(project.id)).find((concept) => concept.id === id).art, null, "the proofs were not drawn");
});

test("a pitch's proofs are drawn one Run at a time, each after the last one's picture landed, and the first refusal stops the loop and is reported", async (context) => {
  const project = await projectWithNotes();
  const draft = await settle(project.id, "look");
  const client = await mountedActions(context, await store.getProject(project.id), { refuseAfter: 1 });

  const outcome = await client.state.planning.actions.drawPitchProofs(draft.id, "A");
  assert.equal(outcome.total, 4);
  assert.equal(outcome.drawn, 1, "the first landed");
  assert.match(outcome.stopped ?? "", /^A · The hall: The guardian is holding the GPU for another job\.$/, "the refusal, named by its frame");
  const admitted = client.seen.filter((entry) => /^POST .*\/preview$/.test(entry));
  assert.equal(admitted.length, 2, "nothing was admitted after the refusal, and it was not retried");
  const between = client.seen.slice(client.seen.indexOf(admitted[0]) + 1, client.seen.indexOf(admitted[1]));
  assert.ok(between.some((entry) => entry === admitted[0].replace(/^POST/, "GET")), "the second was admitted only after the first one's picture was read back");
  assert.deepEqual(client.state.planning.drawing, [], "nothing is left marked next in line");
  assert.equal((await concepts(project.id)).filter((concept) => concept.art).length, 1);
});

/* ------------------------------------------------------ the Look stage -- */

const LOOK_BOARD = { version: 1, title: "Board", panels: [], updatedAt: "2026-09-25T00:00:00.000Z", createdAt: "2026-09-25T00:00:00.000Z" };
const DIRECTIONS = { version: 1, options: [], note: "", bibleSha256: "x", createdAt: "2026-09-25T00:00:00.000Z", chosenOptionId: null, chosenAt: null };
const directionsCard = (tree) => renderedNodes(tree, (node) => node.props.component === "@/components/storyboard/direction-options:DirectionOptions");
const planningCard = (tree) => renderedNodes(tree, (node) => node.props.component === "@/components/director/planning-card:PlanningCard");

/** The workspace on its Look stage, holding this board; only the reads the stage makes are answered. */
async function lookStage(context, board, piece = {}, stage = "look", clientModules = []) {
  const project = { ...mkProject([]), castPolicy: "single", storyboardBoard: board, ...piece };
  const client = await mountedArtistWorkspace(context, {
    search: `?stage=${stage}`,
    clientModules,
    handle: async (url, init = {}) => {
      assert.equal(init.method ?? "GET", "GET", "opening the Look stage writes nothing");
      if (String(url).endsWith("/active-work")) return Response.json({ shots: [] });
      if (String(url).endsWith("/storyboard-board")) return Response.json({ board, staleSketchPanelIds: [] });
      throw new Error(`unexpected ${url}`);
    },
  });
  client.draw(project); await client.runtime.flushEffects();
  return { client, draw: () => client.draw(project) };
}

test("in Director mode the Look stage is the planning card's pitches, handed the proofs' draw, and no empty Direction A, B or C card sits beside them; Advanced keeps that card", async (context) => {
  const { draw } = await lookStage(context, LOOK_BOARD);
  let tree = draw();
  assert.equal(planningCard(tree).length, 1, "the pitches are on the planning card");
  assert.equal(typeof planningCard(tree)[0].props.planning?.actions?.drawPitchProofs, "function", "handed the workspace's planning actions, the proofs' draw among them");
  assert.equal(directionsCard(tree).length, 0, "no Direction A, B or C card on a board that holds none");
  renderedButton(renderedNodes(tree, (node) => node.props["aria-label"] === "Workspace mode")[0], "Advanced").props.onClick();
  tree = draw();
  assert.equal(directionsCard(tree).length, 1, "Advanced keeps the card and every hand control");
});

test("in Director mode a board that already holds Direction A, B and C still shows them on the Look stage", async (context) => {
  const { draw } = await lookStage(context, { ...LOOK_BOARD, directions: DIRECTIONS });
  assert.equal(directionsCard(draw()).length, 1);
});

/* Film has its complete source-specific planning path; Advanced retains previous Direction histories. */
const FILM = { kind: "visual", song: null, treatment: "## 1. The way in\nThey walk in." };

test("in Director mode a Film with no song gets its source-specific planning card", async (context) => {
  const { draw } = await lookStage(context, LOOK_BOARD, FILM);
  const tree = draw();
  assert.equal(directionsCard(tree).length, 0);
  assert.equal(planningCard(tree).length, 1, "the table offers Film stages for this source mode");
});

test("a visual piece with a song attached is planned by the passes again", async (context) => {
  const { draw } = await lookStage(context, LOOK_BOARD, { ...FILM, song: { name: "bed.mp3" } });
  const tree = draw();
  assert.equal(planningCard(tree).length, 1);
  assert.equal(directionsCard(tree).length, 0);
});

test("a Film's previous accepted Direction A/B/C remains available in Advanced alongside its Film planning path", async (context) => {
  const { draw } = await lookStage(context, {...LOOK_BOARD,directions:DIRECTIONS}, FILM);
  assert.equal(directionsCard(draw()).length, 0);
  assert.equal(planningCard(draw()).length, 1);
  renderedButton(renderedNodes(draw(), (node) => node.props["aria-label"] === "Workspace mode")[0], "Advanced").props.onClick();
  assert.equal(directionsCard(draw()).length, 1);
  assert.deepEqual(directionsCard(draw())[0].props.project.storyboardBoard.directions, DIRECTIONS, "historical choices remain intact");
});
