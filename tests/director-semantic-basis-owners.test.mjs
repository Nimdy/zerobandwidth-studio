/**
 * r14 — EVERY PARSE OWNER ALSO ACCEPTS THE SHARED SEMANTIC BASIS, AND NOTHING ELSE CHANGES (owner directive 2026-11-29).
 *
 * Each Director command owner verified authority by re-parsing the artist's recorded words with its family's typed
 * parser. A natural request validated by the Director's reading cannot pass that, and no typed phrase may be fabricated.
 * So each owner also accepts `directorSemanticBasisHolds` (lib/director/semantic-basis.ts): the request ledger carries a
 * `semanticAdmission` for this exact command sha and artist turn; "direct" only for the read/preview/draft kinds, "card"
 * only when the artist's turn is the press of the server-written proposal card naming the same command. The basis replaces
 * ONLY the re-parse; every binding, freeze, source and replay check still runs.
 *
 * For each owner: (a) the typed path still works; (b) natural words plus a matching admission are accepted; (c) a
 * mismatched command sha, another artist turn, a "direct" admission for a non-direct kind, a "card" admission without the
 * press or without the server-written proposal (or with a proposal naming another command), and natural words with no
 * admission are refused at the owner's own authority gate. And (d) create-film, which verified nothing, now refuses a
 * command with no typed request and no basis.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID, createHash } from "node:crypto";
import { register } from "node:module";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { artistDirection } from "./artist-direction-fixture.mjs";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-semantic-owners-")), data = path.join(sandbox, "data"), output = path.join(sandbox, "output");
process.env.ZB_TEST_PROJECT_DATA_DIR = data; process.env.ZB_TEST_INGREDIENTS_DATA_DIR = data; process.env.COCKPIT_DB_PATH = path.join(data, "cockpit.db"); process.env.COMFY_OUTPUT_DIR = output;
await fs.mkdir(data, { recursive: true }); await fs.mkdir(output, { recursive: true });
after(() => fs.rm(sandbox, { recursive: true, force: true }));
/* The cut owner's timeline server imports "next/server" (the cut test's own resolver). */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
/* A project write's maintenance check reads an idle ComfyUI queue; nothing else answers. */
function offline(context) {
  context.mock.method(globalThis, "fetch", async url => {
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    throw new TypeError("fetch failed");
  });
}

const store = await import("@/lib/projects/store"), director = await import("@/lib/projects/director");
const basis = await import("@/lib/director/semantic-basis");
const intake = await import("@/lib/director/film-intake-server");
const story = await import("@/lib/director/story-development-server");
const characters = await import("@/lib/director/character-reference-commands");
const board = await import("@/lib/director/board-production-commands");
const still = await import("@/lib/director/still-direction-commands");
const motion = await import("@/lib/director/motion-commands");
const cut = await import("@/lib/director/cut-commands");
const edit = await import("@/lib/director/edit-sequence-conversation");
const { directorStorySourceSha } = await import("@/lib/projects/director-story-source");
const { projectStillDirection, previewStillDirection, acceptStillDirection } = await import("@/lib/projects/artist-still-direction-server");
const { issueLtxI2vPromptCandidate } = await import("@/lib/projects/prompt-candidate-server");
const { CHARACTER_HEADSHOT_KLEIN_MANAGED_REFERENCE_RECIPE, CHARACTER_FULL_BODY_KLEIN_MANAGED_REFERENCE_RECIPE } = await import("@/lib/projects/character-managed-reference-recipe");
const { characterManagedReferencePackage } = await import("@/lib/comfy/character-managed-reference-package");
const { createCharacterManagedReferenceCandidate, createCharacterManagedReferenceCandidateAcceptance } = await import("@/lib/projects/character-managed-reference-candidate-record");
const { characterManagedReferenceAcceptanceProof } = await import("@/lib/projects/character-managed-reference-candidate");
const { createCharacterManagedReferenceWorkflowPackagePayload } = await import("@/lib/projects/character-managed-reference-workflow-package-contract");
const { resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");
const pure = await import("@/lib/projects/edit-sequence");

/* ── The shared admission writer: the artist's natural turn on a recorded request, and its semantic admission ─────── */

/**
 * One recorded artist turn, as the route records it, with a semantic admission bound to its request. `mode` "card" also
 * writes the server-written proposal message before the turn and marks the turn as its press; the request then carries
 * the command (the route sends it as body.command). Every variant below breaks exactly one link.
 */
async function semanticTurn(projectId, { text, command, mode = "card", body = {}, shotId = null, bodyCommand = mode === "card",
  proposal = true, proposalSha = null, press = true, admit = {}, admission = true }) {
  const sha = basis.directorCommandSha(command), proposalMessageId = randomUUID();
  if (mode === "card" && proposal) await director.appendDirectorMessage(projectId, { role: "assistant", shotId, shotLabel: null, text: "Shall I do this exactly?",
    conversation: { kind: "reply", source: "advisor", semanticProposal: { version: 1, kind: command.kind, command, commandSha: proposalSha ?? sha, title: "Proposal", lines: [], button: "Do it", roomPassId: null } } },
    undefined, { id: proposalMessageId });
  const requestId = randomUUID(), recorded = director.beginDirectorRequest(projectId, requestId, { requestId, text, ...(shotId ? { shotId } : {}), ...body, ...(bodyCommand ? { command } : {}) });
  const user = await director.appendDirectorMessage(projectId, { role: "user", shotId, shotLabel: null, text,
    conversation: { kind: "reply", source: "artist", ...(mode === "card" && press ? { semanticPress: { proposalMessageId, commandSha: sha } } : {}) } }, undefined, { id: `${recorded.id}:user` });
  if (admission) director.bindDirectorSemanticAdmission(projectId, requestId, { version: 1, kind: command.kind, commandSha: sha, userMessageId: user.id, mode,
    roomPassId: null, model: null, targets: {}, ...(mode === "card" ? { proposalMessageId } : {}), admittedAt: new Date().toISOString(), ...admit });
  return { projectId, requestId, userMessageId: user.id, assistantMessageId: `${recorded.id}:assistant`, command };
}
/** The artist's typed turn on a recorded request, with no admission at all. */
async function typedTurn(projectId, { text, command, body = {}, shotId = null }) {
  const requestId = randomUUID(), recorded = director.beginDirectorRequest(projectId, requestId, { requestId, text, ...(shotId ? { shotId } : {}), ...body });
  const user = await director.appendDirectorMessage(projectId, { role: "user", shotId, shotLabel: null, text, conversation: { kind: "reply", source: "agent" } }, undefined, { id: `${recorded.id}:user` });
  return { projectId, requestId, userMessageId: user.id, assistantMessageId: `${recorded.id}:assistant`, command };
}
/** Every way the basis must NOT hold for a non-direct (card) kind; each is refused at the owner's own authority gate. */
const BROKEN = {
  "another command sha": { admit: { commandSha: "f".repeat(64) } },
  "another artist turn": { admit: { userMessageId: randomUUID() } },
  "a direct admission for a kind that needs a card": { mode: "direct", bodyCommand: true },
  "a card admission without the artist's press": { press: false },
  "a card admission without the server-written proposal": { proposal: false },
  "a proposal naming another command": { proposalSha: "e".repeat(64) },
  "natural words with no admission": { admission: false },
};
async function refusedEverywhere(projectId, turn, run, gate) {
  for (const [name, variant] of Object.entries(BROKEN)) {
    const input = await semanticTurn(projectId, { ...turn, ...variant });
    await assert.rejects(run(input), error => { assert.match(error.message, gate, name); assert.equal(error.status, 409, name); return true; }, name);
  }
}

/* ── 1. configure-film-intake ──────────────────────────────────────────────────────────────────────────────────── */

const intakeGate = /do not match an explicit recorded user request/;
async function intakeProject() {
  const project = await store.createProject({ name: `Semantic intake ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  return { project, command: intake.typedDirectorFilmIntakeCommand("Make this a 40-second film with exactly two new characters.", project) };
}
test("film intake: the typed request still saves, unchanged", async context => {
  offline(context);
  const { project, command } = await intakeProject();
  const saved = await intake.executeDirectorFilmIntakeCommand(await typedTurn(project.id, { text: "Make this a 40-second film with exactly two new characters.", command }));
  assert.equal(saved.project.targetDurationSeconds, 40); assert.equal(saved.project.castPolicy, "ensemble");
});
test("film intake: natural words on a pressed card are accepted; every broken basis is refused at the gate and writes nothing", async context => {
  offline(context);
  const { project, command } = await intakeProject(), text = "Let's go for forty seconds and two brand-new people.";
  assert.equal(intake.typedDirectorFilmIntakeCommand(text, project), null, "precondition: the natural words do not re-parse");
  await refusedEverywhere(project.id, { text, command }, input => intake.executeDirectorFilmIntakeCommand(input), intakeGate);
  assert.deepEqual(await store.getProjectReadOnly(project.id), project, "no refusal wrote anything");
  const saved = await intake.executeDirectorFilmIntakeCommand(await semanticTurn(project.id, { text, command }));
  assert.equal(saved.project.targetDurationSeconds, 40); assert.equal(saved.project.directorCastsLibrary, false);
});
test("film intake: the basis replaces only the re-parse; the source CAS still refuses a stale command", async context => {
  offline(context);
  const { project, command } = await intakeProject();
  await store.updateProject(project.id, { name: `${project.name} renamed` });
  await assert.rejects(intake.executeDirectorFilmIntakeCommand(await semanticTurn(project.id, { text: "Make it forty seconds, two new people.", command })), error => !intakeGate.test(error.message) && error.status === 409);
});

/* ── 2. create-film (story owner): it verified nothing before ──────────────────────────────────────────────────── */

const createGate = /explicit recorded request to create it/;
const projectCount = async () => (await store.listProjectsReadOnly()).length;
async function createInput(p, input) { return story.executeDirectorStoryCommand(input); }
test("create-film: the typed request still creates exactly the named film", async () => {
  const p = await store.createProject({ name: `Semantic create ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const command = { kind: "create-film", name: "Winter Road", targetSeconds: 45 };
  const created = await createInput(p, await typedTurn(p.id, { text: "Create a new film project named Winter Road lasting 45 seconds.", command, body: { command } }));
  assert.equal(created.project.name, "Winter Road"); assert.equal(created.project.targetDurationSeconds, 45); assert.notEqual(created.createdProjectId, p.id);
});
test("create-film: a command with no typed request and no basis is now refused, and creates nothing", async () => {
  const p = await store.createProject({ name: `Semantic create ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 }), before = await projectCount();
  const command = { kind: "create-film", name: "Lake Jetty", targetSeconds: 45 };
  await assert.rejects(createInput(p, await typedTurn(p.id, { text: "Create a separate 45-second film called Lake Jetty.", command, body: { command } })), createGate);
  await assert.rejects(createInput(p, await typedTurn(p.id, { text: "Create a new film project named Lake Jetty lasting 50 seconds.", command, body: { command } })), createGate, "typed words naming another length");
  await assert.rejects(createInput(p, await typedTurn(p.id, { text: "Create a new film project named Other Name lasting 45 seconds.", command, body: { command } })), createGate, "typed words naming another film");
  assert.equal(await projectCount(), before);
});
test("create-film: natural words on a pressed card are accepted; every broken basis is refused and creates nothing", async () => {
  const p = await store.createProject({ name: `Semantic create ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const command = { kind: "create-film", name: "Lake Jetty", targetSeconds: 45 }, text = "I'd like a separate forty-five second film called Lake Jetty.", before = await projectCount();
  await refusedEverywhere(p.id, { text, command }, input => createInput(p, input), createGate);
  assert.equal(await projectCount(), before);
  const created = await createInput(p, await semanticTurn(p.id, { text, command }));
  assert.equal(created.project.name, "Lake Jetty"); assert.equal(await projectCount(), before + 1);
});

/* ── 3. character references ──────────────────────────────────────────────────────────────────────────────────── */

const characterGate = /differs from the actual recorded user request/;
const digest = value => createHash("sha256").update(value).digest("hex");
function characterFixture() {
  const headshot = CHARACTER_HEADSHOT_KLEIN_MANAGED_REFERENCE_RECIPE, body = CHARACTER_FULL_BODY_KLEIN_MANAGED_REFERENCE_RECIPE;
  const projectId = randomUUID(), characterId = randomUUID(), revision = "2026-10-21T13:00:00.000Z", sourceSha = digest("synthetic approved complete figure");
  const figure = { filename: "complete-figure.png", subfolder: "test-assets", type: "output" };
  const character = { id: characterId, name: "Mira", updatedAt: revision, description: "", castForm: { embodiment: "human", form: "a woman", pronoun: "she" },
    views: { front: figure }, sourceArtifact: { ref: figure, artifactId: `sha256:${sourceSha}`, artifactSha256: sourceSha, byteLength: 42,
      selectedFrom: { kind: "managed-view", view: "front" }, provenance: "generated-derivative", selectedAt: revision } };
  const reservedId = randomUUID(), calls = { issue: 0, admit: 0 };
  let candidate = null, acceptance = null, job = null;
  const deps = { profile: () => "dgx-spark", definition: view => view === "headshot" ? headshot : body,
    project: async () => ({ id: projectId, shots: [] }), character: async id => id === characterId ? character : null,
    assets: async () => ({ phaseId: "new-assets", error: null, cards: [{ kind: "character", cardId: "new-character-card", officialId: characterId, name: character.name, sourceArtifactSha256: sourceSha,
      reviewed: true, selectedConceptId: "approved-full-figure", candidates: [{ conceptId: "approved-full-figure", status: "completed", artSha256: sourceSha, runId: "source-concept-run" }] }] }),
    /* The real conversation and request records: the basis reads them, and so does the owner. */
    messages: director.readDirectorMessages, request: director.readDirectorMotionDraftRequest, uuid: () => reservedId,
    projection: async recipe => ({ characterId, targetView: recipe.targetView, state: candidate ? "candidate" : "ready", candidate, acceptance, run: null, reason: null }),
    issue: async (recipe, _characterId, _overrides, request = {}) => {
      calls.issue++;
      const pkg = characterManagedReferencePackage(recipe);
      candidate = createCharacterManagedReferenceCandidate(recipe, { id: randomUUID(), characterId, characterRevision: character.updatedAt, sourceArtifact: character.sourceArtifact,
        subjectDescription: null, ...(request.exactPrompt !== undefined ? { exactPrompt: request.exactPrompt } : {}), targetSlot: { state: "empty" }, packageEvidence: {
          artifactId: pkg.packageId, revisionId: pkg.packageRevision, rawSourceSha256: pkg.rawSourceSha256, sourceGraphSha256: pkg.sourceGraphSha256,
          modelManifestSha256: pkg.modelManifestSha256, operationalStatusAtIssue: "sovereign" } });
      return { candidate };
    },
    accept: async recipe => { acceptance = createCharacterManagedReferenceCandidateAcceptance(recipe, { id: randomUUID(), candidate, proof: characterManagedReferenceAcceptanceProof(candidate) }); return { acceptance }; },
    admit: async (recipe, input, options) => {
      calls.admit++;
      const runId = options.randomUuid(), selector = `zerobandwidth-runs/${runId}/source-image-0-${sourceSha}.png`;
      job = { id: runId, kind: "workflow-package", resourceType: recipe.resourceType, resourceId: characterId, status: "queued",
        payload: createCharacterManagedReferenceWorkflowPackagePayload(recipe, { runId, candidate, acceptance, referenceImageSelector: selector }),
        createdAt: revision, updatedAt: revision, startedAt: null, finishedAt: null, lastError: null };
      return { runId, status: "queued" };
    },
    job: id => job?.id === id ? job : null, receipt: id => ({ status: "available", run: { id } }), reconcile: async () => {}, wake: () => {},
  };
  return { projectId, characterId, calls, deps, reservedId };
}
async function showPreview(f, input, result) {
  await director.appendDirectorMessage(f.projectId, { role: "assistant", shotId: null, shotLabel: null, text: result.text, conversation: { kind: "reply", source: "advisor", characterReference: result.characterReference } },
    undefined, { id: input.assistantMessageId });
  return { messageId: result.characterReference.messageId, previewSha: result.characterReference.previewSha };
}
test("character references: the typed request still prepares, unchanged", async () => {
  const f = characterFixture(), reading = await characters.readDirectorCharacterReferences(f.projectId, f.deps), text = "Prepare Mira's Headshot reference.";
  const result = await characters.executeDirectorCharacterReferenceCommand(await typedTurn(f.projectId, { text, command: characters.typedDirectorCharacterReferenceCommand(text, reading) }), f.deps);
  assert.equal(result.characterReference.targetView, "headshot"); assert.equal(f.calls.issue, 1);
});
test("character references: a direct reading inspects; natural words on pressed cards prepare and then authorize exactly one image", async () => {
  const f = characterFixture(), reading = await characters.readDirectorCharacterReferences(f.projectId, f.deps);
  const ask = "Are we good on everyone's reference pictures?";
  assert.equal(characters.typedDirectorCharacterReferenceCommand(ask, reading), null, "precondition: the natural words do not re-parse");
  const inspected = await characters.executeDirectorCharacterReferenceCommand(await semanticTurn(f.projectId, { text: ask, command: { kind: "inspect-character-references" }, mode: "direct" }), f.deps);
  assert.match(inspected.text, /Mira/);
  const prepare = { kind: "prepare-character-reference", characterId: f.characterId, targetView: "headshot", characterRevision: reading.characters[0].characterRevision, sourceSha256: reading.characters[0].sourceSha256 };
  const words = "Could you get her face picture set up?";
  await refusedEverywhere(f.projectId, { text: words, command: prepare }, input => characters.executeDirectorCharacterReferenceCommand(input, f.deps), characterGate);
  assert.equal(f.calls.issue, 0, "no refusal issued a candidate");
  const input = await semanticTurn(f.projectId, { text: words, command: prepare }), prepared = await characters.executeDirectorCharacterReferenceCommand(input, f.deps);
  assert.equal(f.calls.issue, 1);
  const binding = await showPreview(f, input, prepared), authorize = { kind: "authorize-character-reference", binding, maxNewRuns: 1 };
  /* Words that name neither the character nor the view: the typed check refused them; the pressed card is the basis. */
  await assert.rejects(characters.executeDirectorCharacterReferenceCommand(await typedTurn(f.projectId, { text: "Yes, go ahead and draw it.", command: authorize, body: { command: authorize } }), f.deps), characterGate);
  await assert.rejects(characters.executeDirectorCharacterReferenceCommand(await semanticTurn(f.projectId, { text: "Yes, go ahead and draw it.", command: authorize, mode: "direct", bodyCommand: true }), f.deps), characterGate);
  assert.equal(f.calls.admit, 0);
  /* review r14 (finding 10): a GPU authorization keeps its own words check (the character and the view) even under a card
     basis; no semantic card authorizes a reference today, and a future one must name both on its press. */
  await assert.rejects(characters.executeDirectorCharacterReferenceCommand(await semanticTurn(f.projectId, { text: "Yes, go ahead and draw it.", command: authorize }), f.deps), /names a different character or reference view/);
  assert.equal(f.calls.admit, 0);
  const authorized = await characters.executeDirectorCharacterReferenceCommand(await semanticTurn(f.projectId, { text: "Yes, draw Mira's headshot.", command: authorize }), f.deps);
  assert.equal(f.calls.admit, 1); assert.equal(authorized.authorization.runId, f.reservedId);
});
test("character references: the basis replaces only the re-parse; an authorization still needs the request to freeze the displayed preview", async () => {
  const f = characterFixture(), reading = await characters.readDirectorCharacterReferences(f.projectId, f.deps), text = "Prepare Mira's Headshot reference.";
  const input = await typedTurn(f.projectId, { text, command: characters.typedDirectorCharacterReferenceCommand(text, reading) });
  const binding = await showPreview(f, input, await characters.executeDirectorCharacterReferenceCommand(input, f.deps));
  const authorize = { kind: "authorize-character-reference", binding, maxNewRuns: 1 };
  const unfrozen = await semanticTurn(f.projectId, { text: "Draw Mira's headshot.", command: authorize });
  await assert.rejects(characters.executeDirectorCharacterReferenceCommand(unfrozen, { ...f.deps, request: () => ({ input: { text: "Draw Mira's headshot." } }) }), /not source-bound on the recorded request/);
  assert.equal(f.calls.admit, 0);
});

/* ── 4. board production ──────────────────────────────────────────────────────────────────────────────────────── */

const boardGate = /differs from the actual recorded filmmaker request and displayed Board/;
async function boardFixture() {
  const project = await store.createProject({ name: `Semantic board ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 36 });
  await store.createStoryboardBoard(project.id, "Four connected panels");
  for (let index = 0; index < 4; index++) await store.addStoryboardPanel(project.id, { beat: `Panel ${index + 1}`, sketchPrompt: "An empty stone room with a dark glass bulb.", sceneNumber: index < 2 ? 1 : 2, holdSeconds: 9 });
  return store.getProjectReadOnly(project.id);
}
async function showBoard(project) {
  const messageId = randomUUID(), review = await board.readDirectorBoardProductionReview(project, messageId);
  await director.appendDirectorMessage(project.id, { role: "assistant", shotId: null, shotLabel: null, text: "The current Board.", conversation: { kind: "reply", source: "advisor", boardProductionReview: review } }, undefined, { id: messageId });
  return review;
}
test("board: the typed review still reads, unchanged; a direct reading reviews from natural words", async () => {
  const project = await boardFixture(), typedText = "Show current storyboard so I can review its four panels before we build the Shots or draw images.";
  const typed = await board.executeDirectorBoardProductionCommand(await typedTurn(project.id, { text: typedText, command: board.typedDirectorBoardProductionCommand(typedText) }));
  assert.equal(typed.boardProductionReview.panels.length, 4);
  const natural = await board.executeDirectorBoardProductionCommand(await semanticTurn(project.id, { text: "Can I look over the drawings so far?", command: { kind: "review-board-production" }, mode: "direct" }));
  assert.equal(natural.boardProductionReview.panels.length, 4);
  assert.deepEqual(await store.getProjectReadOnly(project.id), project);
});
test("board: natural words on a pressed card save the exact panel words; every broken basis is refused and writes nothing", async () => {
  const project = await boardFixture(), review = await showBoard(project), exact = "The small mechanical creature reaches the woman's knee.";
  const command = board.typedDirectorBoardProductionCommand(`Replace panel 3 picture words with these exact words: “${exact}”`, review), text = "Use that new wording for the third drawing.";
  assert.equal(command.kind, "edit-board-panel-words");
  await refusedEverywhere(project.id, { text, command }, input => board.executeDirectorBoardProductionCommand(input), boardGate);
  assert.deepEqual(await store.getProjectReadOnly(project.id), project);
  const saved = await board.executeDirectorBoardProductionCommand(await semanticTurn(project.id, { text, command }));
  assert.equal(saved.panel.sketchPrompt, exact);
  /* The Board changed: the same basis cannot save against the stale review (the content CAS still runs). */
  await assert.rejects(board.executeDirectorBoardProductionCommand(await semanticTurn(project.id, { text, command })), /Board changed/);
});

/* ── 5. still direction ───────────────────────────────────────────────────────────────────────────────────────── */

const stillGate = /differs from the actual recorded filmmaker request and displayed review/;
function stillHarness() {
  const shot = mkShot({ id: "opening", index: 1, prompt: "A keeper reaches toward the brass latch.", castMemberIds: [] });
  let project = mkProject([shot], { id: randomUUID() }), writes = 0;
  const directionDeps = { getProject: async () => project, readArtifact: async () => ({ sha256: "a".repeat(64), byteLength: 123 }), now: () => "2026-10-21T12:00:00Z",
    commit: async (_pid, _sid, _expected, direction, verify) => { await verify(); writes++; project = { ...project, shots: [{ ...project.shots[0], stillDirection: direction }] }; return { outcome: "saved", project }; } };
  const deps = { getProject: async () => project, projectDirection: (...a) => projectStillDirection(...a, directionDeps), previewDirection: (...a) => previewStillDirection(...a, directionDeps),
    acceptDirection: (...a) => acceptStillDirection(...a, directionDeps), maintain: async (_pid, _sid, _label, fn) => fn(), readArtifact: directionDeps.readArtifact,
    messages: director.readDirectorMessages, request: director.readDirectorMotionDraftRequest };
  return { deps, get project() { return project; }, get writes() { return writes; } };
}
test("still direction: the typed preview still works; a direct reading previews; natural words on a pressed card save; every broken basis is refused", async () => {
  const h = stillHarness(), id = h.project.id, typedText = "Show me Shot 1's opening still instruction.";
  const typed = await still.executeDirectorStillDirectionCommand(await typedTurn(id, { text: typedText, command: still.typedDirectorStillDirectionCommand(typedText) }), h.deps);
  assert.equal(typed.stillDirectionReview.shotNumber, 1);
  const ask = "What would the first shot's opening picture be?";
  assert.equal(still.typedDirectorStillDirectionCommand(ask), null, "precondition: the natural words do not re-parse");
  const input = await semanticTurn(id, { text: ask, command: { kind: "preview-still-direction", shotNumber: 1 }, mode: "direct" });
  const shown = await still.executeDirectorStillDirectionCommand(input, h.deps);
  await director.appendDirectorMessage(id, { role: "assistant", shotId: null, shotLabel: null, text: shown.text, conversation: { kind: "reply", source: "advisor", stillDirectionReview: shown.stillDirectionReview } }, undefined, { id: input.assistantMessageId });
  const save = { kind: "save-still-direction", binding: { messageId: shown.stillDirectionReview.messageId, shotId: "opening", previewSha256: shown.stillDirectionReview.preview.previewSha256 } };
  await refusedEverywhere(id, { text: "Keep that one.", command: save }, turn => still.executeDirectorStillDirectionCommand(turn, h.deps), stillGate);
  assert.equal(h.writes, 0);
  await still.executeDirectorStillDirectionCommand(await semanticTurn(id, { text: "Keep that one.", command: save }), h.deps);
  assert.equal(h.writes, 1); assert.equal(h.project.shots[0].stillDirection.exactInstruction, "A keeper reaches toward the brass latch.");
});

/* ── 6. motion (literal preview and save) ─────────────────────────────────────────────────────────────────────── */

const motionFields = { initialFraming: { mode: "source-owned" }, action: { mode: "text", text: "The human lowers into a crouch while extending one hand toward the crystal, stopping with a visible gap before contact." },
  interaction: { mode: "not-applicable" }, performance: { mode: "not-applicable" }, camera: { mode: "text", text: "The framing preserves both subjects and the central crystal." }, audio: { mode: "not-applicable" }, atmosphere: { mode: "source-owned" } };
async function motionFixture() {
  const projectId = randomUUID(), shotId = randomUUID(), keyframe = ref(`${shotId}.png`, "motion-save-sources"), file = path.join(output, keyframe.subfolder, keyframe.filename);
  await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, "Immutable synthetic opening bytes; no generation or visual approval.");
  const at = "2026-10-20T12:00:00.000Z", shot = { ...mkShot({ id: shotId, index: 3, label: "Synthetic crouch", prompt: "The accepted opening instruction.", keyframe }), motionPrompt: "The human stands separately.", stillDirection: artistDirection([], "The accepted arrangement."), updatedAt: at };
  const other = { ...mkShot({ id: randomUUID(), index: 4, label: "Synthetic following action", prompt: "Following source stays unchanged." }), motionPrompt: "The following physical action.", updatedAt: at };
  const project = mkProject([shot, other], { id: projectId, name: "Synthetic semantic motion test", kind: "visual", castPolicy: "none", updatedAt: at });
  await fs.writeFile(path.join(data, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  const issued = await issueLtxI2vPromptCandidate(projectId, shotId, { fields: motionFields }); assert.equal(issued.outcome, "issued");
  const message = await director.appendDirectorMessage(projectId, { role: "assistant", shotId, shotLabel: shot.label, text: "Review this exact motion proposal before saving.", conversation: { kind: "reply", source: "planner", motionCandidate: issued.candidate } });
  const binding = { messageId: message.id, candidateId: issued.candidate.id, candidateSha256: issued.candidate.candidateSha256, shotId };
  return { projectId, shotId, candidate: issued.candidate, binding, command: { kind: "save-motion-candidate", ...binding } };
}
test("motion save: the typed Save still saves; natural words on a pressed card save; every broken basis is refused at the explicit-Save gate", async () => {
  const typedFixture = await motionFixture();
  const typed = await motion.executeDirectorMotionCommand(await typedTurn(typedFixture.projectId, { text: "Yes, save this exact motion proposal.", command: typedFixture.command, shotId: typedFixture.shotId, body: { motionCandidate: typedFixture.binding } }));
  assert.equal(typed.outcome, "accepted");
  const f = await motionFixture(), text = "Keep this motion for the crouch.";
  assert.equal(motion.directorMotionSaveRequested(text), false, "precondition: the natural words are not an explicit Save");
  await refusedEverywhere(f.projectId, { text, command: f.command, shotId: f.shotId }, input => motion.executeDirectorMotionCommand(input), /does not explicitly request saving/);
  assert.equal((await store.getProjectReadOnly(f.projectId)).shots[0].motionPrompt, "The human stands separately.");
  const saved = await motion.executeDirectorMotionCommand(await semanticTurn(f.projectId, { text, command: f.command, shotId: f.shotId }));
  assert.equal(saved.outcome, "accepted"); assert.equal((await store.getProjectReadOnly(f.projectId)).shots[0].motionPrompt, f.candidate.motionPrompt);
});
test("motion save: the basis replaces only the predicate; a request still cannot save combined with a render", async () => {
  const f = await motionFixture();
  await assert.rejects(motion.executeDirectorMotionCommand(await semanticTurn(f.projectId, { text: "Keep this motion and render it.", command: f.command, shotId: f.shotId })), /separately from corrections or generation/);
});
test("literal motion preview: the typed request still issues; a semantic admission never stands in for the artist's literal words", async () => {
  const action = "The woman remains beside the mechanical body.", framing = "The view pulls slowly back from the glass globe, keeping both complete subjects visible.";
  const typedText = `Preview motion for Shot 3 using these exact action words: “${action}” and these exact framing words: “${framing}”. Do not save or render.`;
  const command = { kind: "preview-literal-motion", shotNumber: 3, actionText: action, cameraText: framing };
  const a = await motionFixture();
  const typed = await motion.executeDirectorMotionCommand(await typedTurn(a.projectId, { text: typedText, command, shotId: a.shotId }), { issue: issueLtxI2vPromptCandidate });
  assert.equal(typed.outcome, "issued");
  const b = await motionFixture(), text = "Have her stay beside the machine while the view eases back.";
  await assert.rejects(motion.executeDirectorMotionCommand(await semanticTurn(b.projectId, { text, command, shotId: b.shotId, mode: "direct", admit: { commandSha: "f".repeat(64) } })), /differs from the actual recorded artist request/);
  await assert.rejects(motion.executeDirectorMotionCommand(await semanticTurn(b.projectId, { text, command, shotId: b.shotId, mode: "direct", admit: { userMessageId: randomUUID() } })), /differs from the actual recorded artist request/);
  await assert.rejects(motion.executeDirectorMotionCommand(await semanticTurn(b.projectId, { text, command, shotId: b.shotId, mode: "direct", admission: false })), /differs from the actual recorded artist request/);
  /* review r14 (finding 10): a literal preview's words must be the artist's own, so it is not a direct kind; a direct
     admission of natural words is refused like no admission at all. */
  await assert.rejects(motion.executeDirectorMotionCommand(await semanticTurn(b.projectId, { text, command, shotId: b.shotId, mode: "direct" })), /differs from the actual recorded artist request/);
});

/* ── 7. cut ───────────────────────────────────────────────────────────────────────────────────────────────────── */

const cutGate = /differs from the actual persisted filmmaker request/;
const exec = promisify(execFile);
let sample;
async function sampleBytes() {
  if (!sample) sample = (async () => { const file = path.join(sandbox, "synthetic-cfr.mp4");
    await exec(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-nostdin", "-n", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=24", "-frames:v", "217", "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file], { timeout: 30000 });
    return fs.readFile(file); })();
  return sample;
}
async function cutFixture() {
  const projectId = randomUUID(), bytes = await sampleBytes(), shots = [];
  for (let index = 1; index <= 2; index++) {
    const id = randomUUID(), clip = ref(`${id}.mp4`, "synthetic-cut-takes"); await fs.mkdir(path.join(output, clip.subfolder), { recursive: true }); await fs.writeFile(path.join(output, clip.subfolder, clip.filename), bytes);
    shots.push({ ...mkShot({ id, index, label: `Synthetic take ${index}`, prompt: `Accepted instruction ${index}.`, clip }), clipRunId: randomUUID(), durationSeconds: 9, fps: 24, motionPrompt: `Existing motion ${index}.`, updatedAt: "2026-10-21T12:00:00.000Z" });
  }
  const project = mkProject(shots, { id: projectId, kind: "visual", castPolicy: "none", fps: 24, targetDurationSeconds: 18, finalCutApproved: false });
  await fs.writeFile(path.join(data, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  return projectId;
}
async function showCut(projectId) {
  const messageId = randomUUID(), value = await cut.readDirectorCutReview(await store.getProjectReadOnly(projectId), messageId);
  await director.appendDirectorMessage(projectId, { role: "assistant", shotId: null, shotLabel: null, text: "Review these exact decoded takes.", conversation: { kind: "reply", source: "system", cutReview: value } }, undefined, { id: messageId });
  return value;
}
test("cut: the typed review still reads; a direct reading reviews; natural words on a pressed card use the cut; every broken basis is refused", async () => {
  const projectId = await cutFixture();
  const typed = await cut.executeDirectorCutCommand(await typedTurn(projectId, { text: "Show me the current cut.", command: cut.typedDirectorCutCommand("Show me the current cut.") }));
  assert.equal(typed.cutReview.edits.length, 2);
  const ask = "How does the film run together at the moment?";
  assert.equal(cut.typedDirectorCutCommand(ask), null, "precondition: the natural words do not re-parse");
  const reviewed = await cut.executeDirectorCutCommand(await semanticTurn(projectId, { text: ask, command: { kind: "review-cut" }, mode: "direct" }));
  assert.equal(reviewed.cutReview.edits.length, 2);
  const shown = await showCut(projectId), command = { kind: "enable-exact-cut", reviewMessageId: shown.messageId, sourceSha256: shown.sourceSha256 }, text = "That edit works for me as it stands.";
  assert.equal(cut.typedDirectorCutCommand(text, shown), null, "precondition: the natural words do not re-parse");
  await refusedEverywhere(projectId, { text, command }, input => cut.executeDirectorCutCommand(input), cutGate);
  assert.equal((await store.getProjectReadOnly(projectId)).timelineEditMode, undefined);
  const enabled = await cut.executeDirectorCutCommand(await semanticTurn(projectId, { text, command }));
  assert.equal(enabled.project.timelineEditMode.fps, 24);
});
test("cut: the basis replaces only the re-parse; a pressed card whose request did not freeze the review is still refused", async () => {
  const projectId = await cutFixture(), shown = await showCut(projectId), command = { kind: "enable-exact-cut", reviewMessageId: shown.messageId, sourceSha256: shown.sourceSha256 };
  const input = await semanticTurn(projectId, { text: "That edit works for me.", command });
  await assert.rejects(cut.executeDirectorCutCommand(input, { request: () => ({ input: { text: "That edit works for me." } }) }), /does not freeze this exact displayed cut review/);
});

/* ── 8. edit sequence apply ───────────────────────────────────────────────────────────────────────────────────── */

const editGate = /does not confirm this exact edit proposal/;
const source = n => ({ id: `source${n}`, shotId: `shot-${n}`, kind: "video", label: `Shot ${n}`, hasAudio: true, ref: { filename: `source${n}.mp4`, subfolder: "video", type: "output" },
  clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, label) => ({ id, kind, order: 0, label, muted: false, solo: false, locked: false, gain: 1 });
const sequence = () => ({ version: 1, id: "seq", name: "Seasons", fps: 24, width: 1920, height: 1080, sources: [1, 2].map(source), tracks: [track("v1", "video", "V1 · Picture"), track("a1", "audio", "A1 · Clip sound")],
  instances: [1, 2].flatMap(n => [
    { id: `picture${n}`, sourceId: `source${n}`, trackId: "v1", startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` },
    { id: `sound${n}`, sourceId: `source${n}`, trackId: "a1", startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` }]) });
async function editFixture() {
  const projectId = randomUUID(), messageId = randomUUID();
  const shown = edit.createDirectorEditSequenceReview({ projectId, requestId: randomUUID(), userMessageId: randomUUID(), messageId, text: "Turn shot 2's clip sound down to half.",
    reading: { editor: null, sequence: sequence(), expected: "b".repeat(64), sources: [], plan: pure.planEditSequence(sequence()) }, commands: [{ kind: "update", instanceId: "sound2", patch: { gain: 0.5 } }] });
  await director.appendDirectorMessage(projectId, { role: "assistant", shotId: null, shotLabel: null, text: "Proposed edit.", conversation: { kind: "reply", source: "advisor", editSequenceReview: shown } }, undefined, { id: messageId });
  const binding = { messageId, sourceSha256: shown.sourceSha256 }, proposed = shown.commands.reduce(pure.applyEditSequenceCommand, shown.sequence), writes = [];
  const deps = { execute: async (_projectId, payload) => { writes.push(payload); return { sequence: proposed, replayed: false, editor: { requests: [{ id: payload.requestId, entryId: "applied" }] } }; } };
  return { projectId, shown, binding, writes, deps, command: { kind: "apply-edit-sequence-review", reviewMessageId: messageId, sourceSha256: shown.sourceSha256 } };
}
test("edit sequence: a typed yes right after the card still applies, unchanged", async () => {
  const f = await editFixture();
  const result = await edit.executeDirectorEditSequenceReview(await typedTurn(f.projectId, { text: "Yes", command: f.command, body: { editSequenceReview: f.binding } }), f.deps);
  assert.equal(f.writes.length, 1); assert.equal(result.editSequenceApplied.sourceSha256, f.shown.sourceSha256);
});
test("edit sequence: natural words on a pressed card apply exactly that review; every broken basis is refused and writes nothing", async () => {
  const f = await editFixture(), text = "Put the quieter sound version into the film.";
  assert.equal(edit.typedDirectorEditSequenceCommand(text, f.binding), null, "precondition: the natural words are not a confirmation");
  await refusedEverywhere(f.projectId, { text, command: f.command, body: { editSequenceReview: f.binding } }, input => edit.executeDirectorEditSequenceReview(input, f.deps), editGate);
  assert.equal(f.writes.length, 0);
  const result = await edit.executeDirectorEditSequenceReview(await semanticTurn(f.projectId, { text, command: f.command, body: { editSequenceReview: f.binding } }), f.deps);
  assert.equal(f.writes.length, 1); assert.deepEqual(f.writes[0].commands, f.shown.commands); assert.equal(result.editSequenceApplied.sourceSha256, f.shown.sourceSha256);
});
