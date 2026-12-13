/**
 * r15 WAVE 3 — THE REMAINING EXISTING OWNERS AS SEMANTIC CARDS (owner directive 2026-11-29, Studio-wide semantic Director).
 *
 * Character references (prepare, reuse the source as the Full Body, authorize one image), assets (prepare, candidates, a
 * batch, a pick, make official, link the cast), concept proofs (authorize, stop), the Board (approve and build, one panel
 * sketch, accept a picture change), production stills (an allowance, one authorized render) and an allowance's increment.
 * Every one is a CARD: the command is built from the records the artist has on screen (the displayed reference preview, the
 * asset cards, the planning question, the Board review, the Shots' accepted still sources, the recorded allowances) through
 * the family's own parser; nothing is written, admitted or queued before the artist's press of the server-written card; the
 * press runs the existing owner, which keeps every check it had (the reference owner's words check is met by the card's own
 * button naming the character and the view). A press after the records changed is refused; an ambiguous request is one
 * question. GPU kinds are driven at the owner's existing seam (`overrides`) and never render. The reader is stubbed; the
 * model's own reading is measured live, never here. Not a qualification measure.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { artistDirection } from "./artist-direction-fixture.mjs";
import { planningRoute, flagOn as planningFlagOn } from "./semantic-planning-fixture.mjs";
import { drawEveryPanelThroughStore } from "./board-drawn-fixture.mjs";

process.env.BRAIN_URL = process.env.BRAIN_URL ?? "http://brain.test";
const intent = await import("@/lib/director/semantic-shot-intent");
const server = await import("@/lib/director/semantic-shot-server");
const studio = await import("@/lib/director/semantic-studio");
const basis = await import("@/lib/director/semantic-basis");
const store = await import("@/lib/projects/store");
const director = await import("@/lib/projects/director");
const characters = await import("@/lib/director/character-reference-commands");
const board = await import("@/lib/director/board-production-commands");
const production = await import("@/lib/director/production-commands");
const proofOwner = await import("@/lib/director/proof-authorization-server");
const { directorArtifactBinding } = await import("@/lib/director/project-conversation-server");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { storyboardBoardContentSha256 } = await import("@/lib/projects/board-approval");
const { stillDirectionExpected } = await import("@/lib/projects/artist-still-direction-authority");
const { readDirectorProductionStillAuthorizations } = await import("@/lib/director/execution-budget");
const { DIRECTOR_PROOF_CARD_MAX_NEW_RUNS } = await import("@/lib/director/conversation-types");
const { CHARACTER_HEADSHOT_KLEIN_MANAGED_REFERENCE_RECIPE, CHARACTER_FULL_BODY_KLEIN_MANAGED_REFERENCE_RECIPE } = await import("@/lib/projects/character-managed-reference-recipe");
const { characterManagedReferencePackage } = await import("@/lib/comfy/character-managed-reference-package");
const { createCharacterManagedReferenceCandidate, createCharacterManagedReferenceCandidateAcceptance } = await import("@/lib/projects/character-managed-reference-candidate-record");
const { characterManagedReferenceAcceptanceProof } = await import("@/lib/projects/character-managed-reference-candidate");
const { createCharacterManagedReferenceWorkflowPackagePayload } = await import("@/lib/projects/character-managed-reference-workflow-package-contract");
after(() => server.setDirectorSemanticForTests(null));

const SHA = (c) => c.repeat(64);
const NO_ARGS = intent.DIRECTOR_STUDIO_NO_ARGS;
const WAVE3 = ["prepare-character-reference", "reuse-character-source-full-body", "authorize-character-reference", "prepare-assets", "authorize-asset-candidates",
  "authorize-asset-batch", "pick-asset-candidate", "make-asset-official", "carry-forward-asset-cast", "authorize-proofs", "cancel-proofs", "approve-build-board-production",
  "authorize-board-panel-sketch", "accept-board-picture-edit", "authorize-production-stills", "render-authorized-still", "extend-generation-budget"];
const P = "p-wave3";
const film = (fields = {}) => ({ id: P, name: "Home", kind: "visual", song: null, shots: [], brief: "", treatment: "", targetDurationSeconds: 60, castPolicy: "ensemble", updatedAt: "2026-11-30T00:00:00.000Z", fps: 24, ...fields });
const snap = (fields = {}, state = {}) => ({ messages: [], question: null, summary: "", ...fields,
  state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, ...state } });
const ctx = (fields = {}) => ({ project: film(), snapshot: snap(), history: [], selectedShot: null, text: "", ...fields });
const assistant = (id, conversation) => ({ id, ts: "2026-11-30T00:00:00.000Z", role: "assistant", shotId: null, shotLabel: null, text: "", conversation: { kind: "reply", source: "system", ...conversation } });
const build = (kind, args, c) => studio.directorStudioBuild(kind, { ...NO_ARGS, ...args }, c);
/** The card for a built command, and the press's rebuild against the records `later` (the same records when omitted). */
const cardOf = (built, c) => studio.directorStudioCard(built.command, c);
const stillMatches = (built, c) => studio.directorStudioRebuild(built.command, c).commandSha === basis.directorCommandSha(built.command);

/* ── the registry ──────────────────────────────────────────────────────────────────────────────────────────────────── */

test("registry: every wave 3 kind is a catalogue Studio kind with a card and a rebuild, offered only as a card; human-only decisions stay out", () => {
  for (const kind of WAVE3) {
    assert.ok(intent.DIRECTOR_STUDIO_KINDS.includes(kind), kind);
    assert.equal(studio.directorStudioMode(kind), "card", `${kind} is a card, never direct`);
    assert.ok(!basis.DIRECTOR_SEMANTIC_DIRECT_KINDS.has(kind), kind);
    assert.ok(studio.directorStudioHasCard(kind), `${kind} has its card and its press rebuild`);
  }
  for (const never of ["record-clip-verdict", "record-image-verdict", "correct-clip-review-attribution", "review-character-reference", "adopt-character-reference",
    "cancel-asset-candidates", "draw-asset-variant", "animate-asset-variant", "pick-asset-variant", "make-asset-variant-official"]) assert.ok(!intent.DIRECTOR_STUDIO_KINDS.includes(never), never);
  /* Concept proofs are the Film Notes / Pitches question's own decision, so the planning-phase reading may name them. */
  assert.ok(intent.DIRECTOR_PLANNING_STUDIO_KINDS.includes("authorize-proofs"));
  /* Every unavailable wave 3 kind is listed for the reading as not possible, with why. */
  const lines = studio.directorStudioCapabilities(ctx({ project: film({ shots: [] }) }));
  for (const kind of WAVE3) assert.ok(lines.find(row => row.kind === kind)?.notNow, `${kind} is not possible in an empty film, with why`);
});

/* ── character references ──────────────────────────────────────────────────────────────────────────────────────────── */

function referenceReading({ headshot = {}, body = {}, error = null, sourceRunId = "source-run" } = {}) {
  const view = (targetView, fields) => ({ targetView, projection: null, preview: null, run: null, output: null, adopted: false, actor: null, error: null, ...fields });
  return { projectId: P, error, characters: [{ characterId: "mira", name: "Mira", characterRevision: "2026-11-30T01:00:00.000Z", sourceSha256: SHA("5"), sourceReviewed: true,
    sourceRunId, castable: true, baselineInventoryReady: false, baselineIdentityConfirmed: true, managedViewsReady: false, missing: ["headshot", "body"], required: ["headshot", "body"],
    views: [view("headshot", headshot), view("body", body)] }] };
}
const preview = (messageId, targetView = "headshot") => ({ schema: "director-character-reference-v1", projectId: P, messageId, characterId: "mira", name: "Mira", targetView,
  runId: randomUUID(), candidate: { id: "cand" }, previewSha: SHA("7") });

test("character references: prepare and reuse are built from the character's records; the view is asked when unsaid; no exact words are ever composed", () => {
  const c = (text, reading = referenceReading()) => ctx({ snapshot: snap({}, { characterReferences: reading }), text });
  const prepared = build("prepare-character-reference", { characterName: "mira", view: "face" }, c(`Get her face picture going, using these exact words: "a smiling woman".`));
  assert.deepEqual(prepared.command, { kind: "prepare-character-reference", characterId: "mira", targetView: "headshot", characterRevision: "2026-11-30T01:00:00.000Z", sourceSha256: SHA("5") },
    "the character's revision and source sha from the records; never an exactPrompt, even when the words quote one");
  const card = cardOf(prepared, c(""));
  assert.equal(card.button, "Prepare Mira's headshot");
  assert.match(card.lines.join(" "), /Cost: no GPU run and no image\./);
  assert.match(build("prepare-character-reference", { characterName: "Mira" }, c("Set up Mira's reference.")).clarify, /^Which reference should I prepare for Mira: the headshot or the full body\?$/);
  assert.match(build("prepare-character-reference", { characterName: "Ada", view: "headshot" }, c("Ada's headshot")).clarify, /no character called “Ada”/);
  assert.match(build("prepare-character-reference", { characterName: "Mira", view: "full body" }, c("Mira's full body")).clarify, /Headshot has to be reviewed and adopted first/,
    "the owner's own order is said before any card");
  /* The press is refused when the character's revision moved after the card was shown. */
  const moved = referenceReading(); moved.characters[0].characterRevision = "2026-11-30T02:00:00.000Z";
  assert.ok(stillMatches(prepared, c("")));
  assert.equal(stillMatches(prepared, c("", moved)), false);
  const reused = build("reuse-character-source-full-body", { characterName: "Mira" }, c("Just use her original picture for the full body."));
  assert.deepEqual(reused.command, { kind: "reuse-character-source-full-body", characterId: "mira", characterRevision: "2026-11-30T01:00:00.000Z", sourceSha256: SHA("5"), sourceRunId: "source-run" });
  assert.match(cardOf(reused, c("")).lines.join(" "), /Cost: zero new image runs; nothing is drawn\./);
  assert.match(build("reuse-character-source-full-body", { characterName: "Mira" }, c("", referenceReading({ sourceRunId: null }))).unsupported ?? "", /No new official character has an original/);
});

test("character references: an authorization binds the preview shown in THIS conversation (one image), and its button names the character and the view", () => {
  const shown = preview("prev-1");
  const reading = referenceReading({ headshot: { preview: shown } });
  const c = (history, text = "Go ahead and draw it.", r = reading) => ctx({ snapshot: snap({}, { characterReferences: r }), history, text });
  const built = build("authorize-character-reference", {}, c([assistant("prev-1", { characterReference: shown })]));
  assert.deepEqual(built.command, { kind: "authorize-character-reference", binding: { messageId: "prev-1", previewSha: SHA("7") }, maxNewRuns: 1 });
  const card = cardOf(built, c([assistant("prev-1", { characterReference: shown })]));
  assert.equal(card.button, "Draw Mira's headshot");
  /* The owner's unchanged words check (character-reference-commands.ts): the press's turn names the character and the view. */
  assert.ok(card.button.toLowerCase().includes("mira") && /headshot/i.test(card.button));
  assert.match(card.lines.join(" "), /Cost: 1 GPU run \(one image\); no variants and no automatic retries\./);
  /* The displayed binding: a preview the reading knows but this conversation never showed is not offered. */
  assert.match(build("authorize-character-reference", {}, c([])).unsupported, /No reference instructions shown in this conversation are waiting to be drawn/);
  const historical = { ...assistant("prev-1", { characterReference: shown }), conversation: { kind: "reply", source: "system", historical: true, characterReference: shown } };
  assert.ok(!("command" in build("authorize-character-reference", {}, c([historical]))));
  /* A Run already admitted for it: the press is refused (one image per preview). */
  const ran = referenceReading({ headshot: { preview: shown, run: { id: shown.runId, status: "queued", createdAt: "", startedAt: null, finishedAt: null, error: null } } });
  assert.equal(stillMatches(built, c([assistant("prev-1", { characterReference: shown })], "", ran)), false);
  /* Two waiting previews: one question naming both. */
  const both = referenceReading({ headshot: { preview: shown }, body: { preview: preview("prev-2", "body") } });
  const two = build("authorize-character-reference", {}, c([assistant("prev-1", { characterReference: shown }), assistant("prev-2", { characterReference: both.characters[0].views[1].preview })], "draw it", both));
  assert.match(two.clarify, /^Which one should be drawn: Mira's headshot or Mira's full body\?$/);
});

/* The owner's seam: the character-reference owner with a stubbed recipe host and admission (no render). */
const digest = (value) => createHash("sha256").update(value).digest("hex");
function characterFixture() {
  const headshot = CHARACTER_HEADSHOT_KLEIN_MANAGED_REFERENCE_RECIPE, body = CHARACTER_FULL_BODY_KLEIN_MANAGED_REFERENCE_RECIPE;
  const projectId = randomUUID(), characterId = randomUUID(), revision = "2026-10-21T13:00:00.000Z", sourceSha = digest("synthetic approved complete figure");
  const figure = { filename: "complete-figure.png", subfolder: "test-assets", type: "output" };
  const character = { id: characterId, name: "Mira", updatedAt: revision, description: "", castForm: { embodiment: "human", form: "a woman", pronoun: "she" },
    views: { front: figure }, sourceArtifact: { ref: figure, artifactId: `sha256:${sourceSha}`, artifactSha256: sourceSha, byteLength: 42,
      selectedFrom: { kind: "managed-view", view: "front" }, provenance: "generated-derivative", selectedAt: revision } };
  const reservedId = randomUUID(), calls = { issue: 0, admit: 0, admitted: [] };
  let candidate = null, acceptance = null, job = null;
  const deps = { profile: () => "dgx-spark", definition: view => view === "headshot" ? headshot : body,
    project: async () => ({ id: projectId, shots: [] }), character: async id => id === characterId ? character : null,
    assets: async () => ({ phaseId: "new-assets", error: null, cards: [{ kind: "character", cardId: "new-character-card", officialId: characterId, name: character.name, sourceArtifactSha256: sourceSha,
      reviewed: true, selectedConceptId: "approved-full-figure", candidates: [{ conceptId: "approved-full-figure", status: "completed", artSha256: sourceSha, runId: "source-concept-run" }] }] }),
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
      calls.admit++; calls.admitted.push({ recipe: recipe.targetView, ...input });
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
/**
 * One recorded artist turn as the route records a card press: the server-written proposal before it, the request carrying
 * the pressed command (body.command), the turn marked as the press, and the semantic admission bound to it. `variant`
 * breaks one link at a time.
 */
async function pressTurn(projectId, { text, command, variant = {} }) {
  const sha = basis.directorCommandSha(command), proposalMessageId = randomUUID();
  if (variant.proposal !== false) await director.appendDirectorMessage(projectId, { role: "assistant", shotId: null, shotLabel: null, text: "The card.",
    conversation: { kind: "reply", source: "system", semanticProposal: { version: 1, kind: command.kind, command, commandSha: variant.proposalSha ?? sha, title: "Card", lines: [], button: text, roomPassId: null } } },
    undefined, { id: proposalMessageId });
  const requestId = randomUUID(), recorded = director.beginDirectorRequest(projectId, requestId, { requestId, text, command });
  const user = await director.appendDirectorMessage(projectId, { role: "user", shotId: null, shotLabel: null, text,
    conversation: { kind: "reply", source: "artist", ...(variant.press === false ? {} : { semanticPress: { proposalMessageId, commandSha: sha } }) } }, undefined, { id: `${recorded.id}:user` });
  if (variant.admission !== false) director.bindDirectorSemanticAdmission(projectId, requestId, { version: 1, kind: command.kind, commandSha: sha, userMessageId: user.id, mode: variant.mode ?? "card",
    roomPassId: null, model: null, targets: {}, ...((variant.mode ?? "card") === "card" ? { proposalMessageId } : {}), admittedAt: new Date().toISOString(), ...(variant.admit ?? {}) });
  return { projectId, requestId, userMessageId: user.id, assistantMessageId: `${recorded.id}:assistant`, command };
}
const BROKEN = {
  "another command sha": { admit: { commandSha: SHA("f") } },
  "a direct admission for a card kind": { mode: "direct" },
  "no press on the artist's turn": { press: false },
  "no server-written proposal": { proposal: false },
  "a proposal naming another command": { proposalSha: SHA("e") },
  "no admission at all": { admission: false },
};

test("character references, at the owner: the card built from the shown preview, pressed with its own button, admits exactly that one image; a press naming another view is still refused", async () => {
  const f = characterFixture();
  let reading = await characters.readDirectorCharacterReferences(f.projectId, f.deps);
  const c = async (text = "") => ctx({ project: film({ id: f.projectId }), snapshot: snap({}, { characterReferences: reading }), history: await director.readDirectorMessages(f.projectId, 1000), text });
  /* Prepare through its card: the owner issues the candidate only on the press. */
  const prepare = build("prepare-character-reference", { characterName: "Mira", view: "headshot" }, await c("Set up her face picture."));
  assert.equal(f.calls.issue, 0, "nothing issued before the press");
  const prepInput = await pressTurn(f.projectId, { text: cardOf(prepare, await c()).button, command: prepare.command });
  const prepared = await characters.executeDirectorCharacterReferenceCommand(prepInput, f.deps);
  assert.equal(f.calls.issue, 1);
  await director.appendDirectorMessage(f.projectId, { role: "assistant", shotId: null, shotLabel: null, text: prepared.text, conversation: { kind: "reply", source: "system", characterReference: prepared.characterReference } },
    undefined, { id: prepInput.assistantMessageId });
  reading = await characters.readDirectorCharacterReferences(f.projectId, f.deps);
  const built = build("authorize-character-reference", {}, await c("Looks right, draw it."));
  assert.deepEqual(built.command.binding, { messageId: prepared.characterReference.messageId, previewSha: prepared.characterReference.previewSha }, "bound to the displayed preview");
  const card = cardOf(built, await c());
  assert.equal(f.calls.admit, 0, "nothing admitted before the press");
  /* The press's turn is the card's button; the owner's words check is unchanged and passes on it. */
  for (const [name, variant] of Object.entries(BROKEN)) {
    await assert.rejects(characters.executeDirectorCharacterReferenceCommand(await pressTurn(f.projectId, { text: "Go ahead.", command: built.command, variant }), f.deps), name);
  }
  await assert.rejects(characters.executeDirectorCharacterReferenceCommand(await pressTurn(f.projectId, { text: "Draw Mira's full body", command: built.command }), f.deps),
    /names a different character or reference view/, "the owner's own words check still refuses a press naming another view");
  assert.equal(f.calls.admit, 0);
  const authorized = await characters.executeDirectorCharacterReferenceCommand(await pressTurn(f.projectId, { text: card.button, command: built.command }), f.deps);
  assert.equal(f.calls.admit, 1);
  assert.deepEqual([f.calls.admitted[0].recipe, f.calls.admitted[0].characterId, f.calls.admitted[0].candidateId], ["headshot", f.characterId, prepared.characterReference.candidate.id]);
  assert.equal(authorized.authorization.runId, f.reservedId);
  assert.deepEqual(authorized.authorization, { maxNewRuns: 1, usedRuns: 1, runId: prepared.characterReference.runId });
});

/* ── assets ────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const ASSET_BINDING = { projectId: P, storyMessageId: "story-1", storyContentSha: SHA("1"), sourceSha: SHA("2"), lookArtifactId: "look-1", lookContentSha: SHA("3"),
  lookInputsSha: SHA("4"), styleArtifactId: "style-1", styleContentSha: SHA("5"), styleInputsSha: SHA("6") };
function assetReading({ phaseId = "phase-1", miraOfficial = null, authorizations = [], carry = null } = {}) {
  const candidate = (conceptId, index, status = "completed") => ({ conceptId, index, runId: `run-${conceptId}`, status, ref: null, sourceSha: SHA("8"), artSha256: status === "completed" ? digest(conceptId) : null, byteLength: 10, error: null });
  return { binding: ASSET_BINDING, phaseId, error: null, authorizations, carryForwardArtifactId: carry,
    cards: phaseId ? [
      { cardId: "card-mira", cardSha: SHA("a"), kind: "character", name: "Mira", role: "the daughter", proposedCastForm: { embodiment: "human", form: "a woman", pronoun: "she" },
        description: "", picture: "", officialId: miraOfficial, selectedConceptId: "m2", reviewed: true, sourceArtifactSha256: null, candidates: [candidate("m1", 0), candidate("m2", 1)] },
      { cardId: "card-harbour", cardSha: SHA("b"), kind: "place", name: "Harbour Wall", role: "Story location", description: "", picture: "", officialId: null,
        selectedConceptId: null, reviewed: false, sourceArtifactSha256: null, candidates: [] },
    ] : [],
    castNeeds: [{ index: 0, needs: "the returning daughter", why: "", embodiment: "human" }, { index: 1, needs: "the ferryman", why: "", embodiment: "human", linkedTo: "someone-else" }] };
}
test("assets: every command is built from the displayed cards and the phase binding, with a count only the artist's words state; ambiguity is one question", () => {
  const c = (text, reading = assetReading()) => ctx({ snapshot: snap({}, { assets: reading }), text });
  /* prepare: only before the phase exists. */
  assert.deepEqual(build("prepare-assets", {}, c("Set up the new people and places.", assetReading({ phaseId: null }))).command, { kind: "prepare-assets", binding: ASSET_BINDING });
  assert.ok("unsupported" in build("prepare-assets", {}, c("Set up the new people and places.")));
  /* candidates for one card: the card's id and sha, and the stated number. */
  const two = build("authorize-asset-candidates", { placeName: "the harbour wall" }, c("Draw two candidates for the harbour wall."));
  assert.deepEqual(two.command, { kind: "authorize-asset-candidates", binding: ASSET_BINDING, cardId: "card-harbour", cardSha: SHA("b"), maxNewRuns: 2 });
  assert.match(cardOf(two, c("")).lines.join(" "), /Cost: at most 2 GPU runs \(2 images\)/);
  assert.match(build("authorize-asset-candidates", { placeName: "Harbour Wall" }, c("Draw some options for the harbour wall.")).clarify, /How many candidate images should I draw for “Harbour Wall”/);
  assert.match(build("authorize-asset-candidates", {}, c("Draw two candidates.")).clarify, /^Which asset should get candidates: “Mira” or “Harbour Wall”\?$/);
  assert.match(build("authorize-asset-candidates", { placeName: "Harbour Wall" }, c("Draw five candidates for the harbour wall.")).clarify, /one to three candidate images/);
  /* a batch: every unofficial card, one each unless a number each is said. */
  const batch = build("authorize-asset-batch", {}, c("Draw candidates for all the new assets."));
  assert.deepEqual(batch.command.cards, [{ cardId: "card-mira", cardSha: SHA("a"), candidateCount: 1 }, { cardId: "card-harbour", cardSha: SHA("b"), candidateCount: 1 }]);
  assert.equal(batch.command.maxNewRuns, 2);
  assert.match(cardOf(batch, c("")).lines.join(" "), /Cost: at most 2 GPU runs \(2 images\) in one budget/);
  assert.equal(build("authorize-asset-batch", {}, c("Three candidates each for the new assets.")).command.maxNewRuns, 6);
  assert.match(build("authorize-asset-batch", {}, c("Draw five images for the new assets.")).clarify, /How many candidate images each/);
  /* An active budget: no second one is offered. */
  const busy = assetReading({ authorizations: [{ authorizationId: "g", cardId: "*", cards: [], status: "running", maxNewRuns: 2, usedRuns: 1, completedImages: 0, reusedImages: 0, activeRunIds: [], error: null }] });
  assert.ok("unsupported" in build("authorize-asset-batch", {}, c("Draw them all.", busy)));
  /* a pick: the candidate the words name, with its exact image hash. */
  const pick = build("pick-asset-candidate", { characterName: "Mira" }, c("I'll take the second one for Mira."));
  assert.deepEqual(pick.command, { kind: "pick-asset-candidate", binding: ASSET_BINDING, cardId: "card-mira", cardSha: SHA("a"), conceptId: "m2", artSha256: digest("m2") });
  assert.match(cardOf(pick, c("")).lines.join(" "), /not made official by this/);
  assert.match(build("pick-asset-candidate", { characterName: "Mira" }, c("Pick one for Mira.")).clarify, /^Which candidate for “Mira”: candidate 1 or candidate 2\?$/);
  /* official: the picked, reviewed image, the story's proposed form, and the one open role; the card says it is irreversible. */
  const official = build("make-asset-official", { characterName: "Mira" }, c("Make Mira official."));
  assert.deepEqual(official.command, { kind: "make-asset-official", binding: ASSET_BINDING, cardId: "card-mira", cardSha: SHA("a"), conceptId: "m2", artSha256: digest("m2"),
    castForm: { embodiment: "human", form: "a woman", pronoun: "she" }, pitchNeedIndex: 0 });
  assert.match(cardOf(official, c("")).lines.join(" "), /irreversible acceptance/);
  assert.match(build("make-asset-official", { placeName: "Harbour Wall" }, c("Make the harbour wall official.")).clarify, /Pick and review one finished image for “Harbour Wall”/);
  /* The card changed after it was shown (a new card sha): the press is refused. */
  const changed = assetReading(); changed.cards[0] = { ...changed.cards[0], cardSha: SHA("c") };
  assert.ok(stillMatches(official, c("")));
  assert.equal(stillMatches(official, c("", changed)), false);
  /* linking the cast: only once a new character is official. */
  assert.ok("unsupported" in build("carry-forward-asset-cast", {}, c("Link the new cast.")));
  assert.deepEqual(build("carry-forward-asset-cast", {}, c("Link the new cast.", assetReading({ miraOfficial: "char-1" }))).command, { kind: "carry-forward-asset-cast", binding: ASSET_BINDING });
});

/* ── concept proofs ────────────────────────────────────────────────────────────────────────────────────────────────── */

function pitchesQuestion({ blocked = false, proofs = [], authorizations = [] } = {}) {
  const frames = (n) => Array.from({ length: n }, (_, index) => ({ index }));
  const content = { pitches: [{ letter: "A", keyFrames: frames(3) }, { letter: "B", keyFrames: frames(2) }, { letter: "C", keyFrames: frames(2) }] };
  const artifact = { id: "look-1", projectId: P, kind: "film.look", key: "", version: 1, status: "draft", stale: false, content, contentSha: SHA("d"), inputsSha: SHA("e"), findings: [] };
  const binding = directorArtifactBinding(P, "film-look", artifact);
  const option = (value) => ({ value, label: `Pitch ${value}`, blockers: [] });
  const question = { binding, options: ["A", "B", "C"].map(option), blocked, status: "draft", title: "Film Pitches", allowedCommands: ["choose-pitch", "request-correction", ...(blocked ? [] : ["authorize-proofs"])] };
  return snap({ question }, { artifacts: [artifact], proofs, proofAuthorizations: authorizations });
}
test("proofs: letters from the artist's words; the budget they state or the frames still missing, bound to the question; ambiguity asks", () => {
  const ready = [{ conceptId: "x", letter: "A", frameIndex: 0, art: {}, runId: "r", status: "completed", error: null, current: true }];
  const c = (text, snapshot = pitchesQuestion({ proofs: ready })) => ctx({ snapshot, text });
  const ab = build("authorize-proofs", {}, c("Let's see proofs for A and B."));
  assert.deepEqual(ab.command, { kind: "authorize-proofs", binding: pitchesQuestion().question.binding, letters: ["A", "B"], maxNewRuns: 4 }, "5 planned frames, 1 already drawn");
  const card = cardOf(ab, c(""));
  assert.match(card.lines.join(" "), /Cost: at most 4 GPU runs \(4 new images\); they plan 5 frames and 1 already has a matching current image, which is reused\./);
  assert.match(card.button, /^Draw A and B proofs \(at most 4 images\)$/);
  assert.deepEqual(build("authorize-proofs", {}, c("Draw pitch C with at most 2 images.")).command.letters, ["C"]);
  assert.equal(build("authorize-proofs", {}, c("Draw pitch C with at most 2 images.")).command.maxNewRuns, 2);
  assert.deepEqual(build("authorize-proofs", {}, c("Proofs for all three, please.")).command.letters, ["A", "B", "C"]);
  assert.match(build("authorize-proofs", {}, c("Draw some proofs.")).clarify, /^Which directions should get concept proofs: A, B or C, or all of them\?$/);
  assert.match(build("authorize-proofs", {}, c("Draw A's proofs.", pitchesQuestion({ proofs: [0, 1, 2].map(i => ({ ...ready[0], frameIndex: i })) }))).clarify, /already has a matching current image/);
  assert.ok("unsupported" in build("authorize-proofs", {}, c("Draw A.", pitchesQuestion({ blocked: true }))), "a blocked question takes no proofs");
  /* The question moved (a newer Pitches version): the press is refused. */
  const moved = pitchesQuestion({ proofs: ready }); moved.question = { ...moved.question, binding: { ...moved.question.binding, messageId: "director-question:look-2:x" } };
  assert.ok(stillMatches(ab, c("")));
  assert.equal(stillMatches(ab, c("", moved)), false);
  /* Stop: only an active group, by its id. */
  const active = [{ authorizationId: "proofs-1", maxNewRuns: 4, usedRuns: 1, status: "running", letters: ["A"] }];
  const stop = build("cancel-proofs", {}, c("Stop drawing the proofs.", pitchesQuestion({ authorizations: active })));
  assert.deepEqual(stop.command, { kind: "cancel-proofs", authorizationId: "proofs-1" });
  assert.match(cardOf(stop, c("", pitchesQuestion({ authorizations: active }))).lines.join(" "), /\(1 of 4 images committed\).*Completed proof images stay\./);
  assert.ok("unsupported" in build("cancel-proofs", {}, c("Stop the proofs.")));
});

test("proofs on the real route: a request on the Pitches question is a card bound to it; nothing is recorded before the press; a stale press is refused", async (context) => {
  const restore = planningFlagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const question = (await r.snapshot()).question;
    const authorizations = () => proofOwner.readDirectorProofAuthorizations(r.id).length;
    r.set({ studioKind: "authorize-proofs" });
    const before = await r.state();
    const { json } = await r.say("Let's see concept proofs for B, at most 3 images.");
    const card = json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "authorize-proofs", json.assistantMessage.text);
    assert.deepEqual(card.command, { kind: "authorize-proofs", binding: question.binding, letters: ["B"], maxNewRuns: 3 });
    assert.deepEqual(card.question, { messageId: question.binding.messageId, status: question.status });
    assert.match(card.lines.join(" "), /Cost: at most 3 GPU runs/);
    assert.deepEqual([await r.state(), authorizations()], [before, 0], "nothing recorded or queued before the press");
    /* A typed yes does not authorize anything. */
    r.set({ operation: "confirm", agreesToPending: true });
    await r.say("Yes.");
    assert.equal(authorizations(), 0);
    /* The question changed (pitch B chosen through its own card): the proofs card's press is refused, nothing recorded. */
    r.set({ studioKind: "choose-pitch" });
    const choose = await r.say("Go with pitch B.");
    assert.equal((await r.press(choose.json.assistantMessage)).status, 200);
    const stale = await r.press(json.assistantMessage);
    assert.equal(stale.status, 409, JSON.stringify(stale.json.error ?? null));
    assert.match(stale.json.error, /changed since the card was shown|newer proposal/);
    assert.equal(authorizations(), 0);
  } finally { restore(); }
});

test("proofs at the owner: the command the card names is what the proof owner records (letters, budget, binding), and nothing is admitted by it", async () => {
  const snapshot = pitchesQuestion();
  const built = build("authorize-proofs", {}, ctx({ snapshot, text: "Draw A and C, at most 5 images." }));
  const records = new Map(), artifact = snapshot.state.artifacts[0];
  let woke = 0;
  const result = await proofOwner.executeDirectorProofCommand({ projectId: P, requestId: "req-proofs", userMessageId: "user-1", binding: built.command.binding, command: built.command }, {
    records: () => [...records.values()], read: id => records.get(id) ?? null, save: next => { records.set(next.authorizationId, next); return true; }, authorized: () => true,
    artifact: id => id === artifact.id ? { ...artifact, projectId: P } : null, validate: async () => {}, wake: async () => { woke += 1; } });
  const recorded = [...records.values()][0];
  assert.deepEqual([recorded.letters, recorded.maxNewRuns, recorded.binding, recorded.usedRuns, recorded.members], [["A", "C"], 5, snapshot.question.binding, 0, []]);
  assert.match(result.text, /at most 5 new GPU Runs/);
  assert.equal(woke, 1, "the existing worker is only woken; it admits under the recorded budget");
});

/* ── the Board ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * A Board on a Film the semantic reading DOES reach: no Shots, no adopted story and no planning record (the setup state the
 * route's early gate reads). It exercises the adapters and the Board owner through the card and its press. It is NOT a real
 * Board phase: there the Film has an adopted story and planning artifacts, the early gate does not read it and the planning
 * branch offers only the planning question's decisions, so the Board kinds are not offered (review r15, finding 5; pinned by
 * the "planning-phase Film with a Board" test below and recorded in docs/DIRECTOR_SEMANTIC_COVERAGE.md, Reachability).
 */
async function setupStateBoardFixture() {
  const project = await store.createProject({ name: `Wave 3 board ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 36 });
  await store.createStoryboardBoard(project.id, "Four connected panels");
  for (let index = 0; index < 4; index++) await store.addStoryboardPanel(project.id, { beat: `Panel ${index + 1}`, sketchPrompt: "An empty stone room with a dark glass bulb.", sceneNumber: index < 2 ? 1 : 2, holdSeconds: 9 });
  const current = await store.getProjectReadOnly(project.id);
  const review = await board.readDirectorBoardProductionReview(current, `board-${randomUUID()}`);
  return { project: current, review };
}
test("the Board: approval, a sketch and a picture change are built from the Board shown; a changed Board refuses the press", async () => {
  const { project, review } = await setupStateBoardFixture();
  assert.equal(review.buildError, null, "precondition: this Board can be built");
  const shown = [assistant(review.messageId, { boardProductionReview: review })];
  const c = (history, p = project, text = "") => ctx({ project: p, history, text });
  assert.match(build("approve-build-board-production", {}, c([])).unsupported, /No current Board shown/);
  const approve = build("approve-build-board-production", {}, c(shown));
  assert.deepEqual(approve.command, { kind: "approve-build-board-production", binding: { messageId: review.messageId, contentSha256: review.contentSha256, findingsSha256: review.findingsSha256 } });
  assert.match(cardOf(approve, c(shown)).lines.join(" "), /Cost: no GPU run; no sketch, still or motion is drawn\./);
  assert.ok(!("command" in build("approve-build-board-production", {}, c([assistant(review.messageId, { boardProductionReview: { ...review, buildError: "Not ready." } })]))), "an unbuildable Board is never offered");
  /* One panel's sketch: the panel named, its source sha from the review; one image. */
  const sketch = build("authorize-board-panel-sketch", { shotNumber: 2 }, c(shown, project, "Draw panel 2."));
  const panel = review.panels.find(row => row.number === 2);
  assert.match(panel.sourceSha256 ?? "", /^[a-f0-9]{64}$/, "precondition: the panel's source is readable");
  assert.deepEqual(sketch.command, { kind: "authorize-board-panel-sketch", binding: approve.command.binding, panelId: panel.panelId, sourceSha256: panel.sourceSha256, maxNewRuns: 1 });
  assert.match(cardOf(sketch, c(shown)).lines.join(" "), /Cost: 1 GPU run \(one image\)/);
  assert.match(build("authorize-board-panel-sketch", { shotNumber: 9 }, c(shown, project, "Draw panel 9.")).clarify, /no panel 9/);
  assert.match(build("authorize-board-panel-sketch", {}, c(shown, project, "Draw the next panel.")).command.panelId, new RegExp(`^${review.panels[0].panelId}$`), "unnamed: the next panel without a sketch");
  /* The Board changes after it was shown: the build says so, and the press's rebuild is refused. */
  await store.updateStoryboardPanel(project.id, panel.panelId, { sketchPrompt: "A different room." });
  const changed = await store.getProjectReadOnly(project.id);
  assert.match(build("approve-build-board-production", {}, c(shown, changed)).unsupported, /No current Board shown/);
  assert.equal(stillMatches(approve, c(shown, changed)), false);
  assert.equal(stillMatches(sketch, c(shown, changed)), false);
  /* A picture-change preview shown for the current Board: accepted only as shown. */
  const packet = { schema: "director-board-picture-edit-v1", messageId: "edit-1", projectId: changed.id, board: { messageId: review.messageId, contentSha256: storyboardBoardContentSha256(changed), findingsSha256: review.findingsSha256 },
    panelId: panel.panelId, panelNumber: 2, panelSha256: SHA("9"), shotId: "s", key: "", expectedBase: { id: "b", contentSha: SHA("1"), inputsSha: SHA("2") }, content: {},
    original: { words: "old", sketchPrompt: "", stillInstruction: "", motionInstruction: "" }, proposed: { words: "The new words.", sketchPrompt: "", stillInstruction: "", motionInstruction: "" } };
  const edit = { ...packet, previewSha256: stableJsonSha256(JSON.parse(JSON.stringify(packet))) };
  const accepted = build("accept-board-picture-edit", {}, c([assistant("edit-1", { boardPictureEditReview: edit })], changed));
  assert.deepEqual(accepted.command, { kind: "accept-board-picture-edit", binding: { messageId: "edit-1", previewSha256: edit.previewSha256 } });
  assert.match(cardOf(accepted, c([assistant("edit-1", { boardPictureEditReview: edit })], changed)).lines.join(" "), /its words become “The new words\.”.*Cost: no GPU run/);
  assert.ok(!("command" in build("accept-board-picture-edit", {}, c([assistant("edit-1", { boardPictureEditReview: { ...edit, previewSha256: SHA("0") } })], changed))), "a tampered preview is not the one shown");
});

test("the Board at the owner: the sketch card, pressed, reaches the existing admission with exactly that panel and source and the request's reserved Run; nothing before", async () => {
  const { project, review } = await setupStateBoardFixture();
  await director.appendDirectorMessage(project.id, { role: "assistant", shotId: null, shotLabel: null, text: "The current Board.", conversation: { kind: "reply", source: "system", boardProductionReview: review } }, undefined, { id: review.messageId });
  const panel = review.panels.find(row => !row.current && row.sourceSha256);
  assert.ok(panel, "precondition: a panel with a readable source and no sketch");
  const built = build("authorize-board-panel-sketch", {}, ctx({ project, history: await director.readDirectorMessages(project.id, 1000), text: "Draw the next panel." }));
  assert.equal(built.command.panelId, panel.panelId);
  const admitted = [];
  const overrides = { sketch: async (args, options) => { const id = options.newRunId(); options.createAdmitting({ id, projectId: args.projectId, resourceId: args.panelId, payload: { resource: { sourceSha256: built.command.sourceSha256 } } }); return { runId: id, phase: "queued" }; },
    createAdmitting: args => { admitted.push(args); return { id: args.id }; } };
  for (const [name, variant] of Object.entries(BROKEN)) {
    await assert.rejects(board.executeDirectorBoardProductionCommand(await pressTurn(project.id, { text: "Go.", command: built.command, variant }), overrides), /differs from the actual recorded filmmaker request/, name);
  }
  assert.equal(admitted.length, 0, "no refused press admitted anything");
  const input = await pressTurn(project.id, { text: cardOf(built, ctx({ project, history: await director.readDirectorMessages(project.id, 1000) })).button, command: built.command });
  const result = await board.executeDirectorBoardProductionCommand(input, overrides);
  assert.equal(admitted.length, 1);
  assert.deepEqual([admitted[0].id, admitted[0].projectId, admitted[0].resourceId, admitted[0].payload.resource.sourceSha256],
    [board.directorBoardProductionRunId(project.id, input.requestId), project.id, panel.panelId, panel.sourceSha256]);
  assert.equal(result.runId, admitted[0].id);
});

/* ── production stills and allowances ──────────────────────────────────────────────────────────────────────────────── */

function retrievalSnapshot({ budgets = [], sourceSha = SHA("a") } = {}) {
  return snap({}, { retrieval: { projectId: P, budgetsRead: true, budgets, shots: [
    { shotId: "s1", index: 1, label: "Opening", sourceSha, directionRevision: SHA("b"), sourceError: null },
    { shotId: "s2", index: 2, label: "Walk", sourceSha: null, directionRevision: null, sourceError: null }] } });
}
const shots = [{ id: "s1", index: 1, label: "Opening" }, { id: "s2", index: 2, label: "Walk" }];
const grant = (fields) => ({ authorizationId: "grant-1", authorizationSha: SHA("c"), scope: "production-stills", status: "authorized", maxNewRuns: 2, effectiveMaxNewRuns: 2, usedRuns: 1,
  remainingNewRuns: 1, targets: [`s1:${SHA("a")}:${SHA("b")}`], runIds: [], error: null, ...fields });
test("stills: an allowance is bound to each named Shot's accepted still source; a render binds the one grant covering it; an increment the stated number", () => {
  const c = (text, snapshot = retrievalSnapshot(), selected = null) => ctx({ project: film({ shots }), snapshot, text, selectedShot: selected });
  const one = build("authorize-production-stills", { shotNumber: 1 }, c("Authorize a new opening still for shot 1."));
  assert.deepEqual(one.command, { kind: "authorize-production-stills", targets: [{ shotId: "s1", sourceSha: SHA("a"), directionRevision: SHA("b") }], maxNewRuns: 1 });
  assert.match(cardOf(one, c("")).lines.join(" "), /Cost: at most 1 GPU run, spent only when a still is rendered/);
  assert.equal(build("authorize-production-stills", { shotNumber: 1 }, c("Allow three stills for shot 1.")).command.maxNewRuns, 3);
  assert.match(build("authorize-production-stills", {}, c("Authorize stills for shots 1 and 2.")).clarify, /Shot 2 \(“Walk”\) has no accepted opening still direction/);
  assert.match(build("authorize-production-stills", {}, c("Authorize a still.")).clarify, /^Which Shot do you mean\?/);
  /* The Shot's source changes after the card: the press is refused. */
  assert.ok(stillMatches(one, c("")));
  assert.equal(stillMatches(one, c("", retrievalSnapshot({ sourceSha: SHA("d") }))), false);
  /* One render under the one recorded grant that covers the exact source. */
  const render = build("render-authorized-still", { shotNumber: 1 }, c("Render shot 1's still now.", retrievalSnapshot({ budgets: [grant()] })));
  assert.deepEqual(render.command, { kind: "render-authorized-still", authorizationId: "grant-1", authorizationSha: SHA("c"), shotId: "s1", sourceSha: SHA("a"), directionRevision: SHA("b") });
  assert.match(cardOf(render, c("", retrievalSnapshot({ budgets: [grant()] }))).lines.join(" "), /\(1 of 2 left\).*Cost: 1 GPU run \(one image\) from that allowance\./);
  assert.ok("unsupported" in build("render-authorized-still", { shotNumber: 1 }, c("Render it.", retrievalSnapshot({ budgets: [grant({ remainingNewRuns: 0 })] }))));
  assert.match(build("render-authorized-still", { shotNumber: 1 }, c("Render it.", retrievalSnapshot({ budgets: [grant(), grant({ authorizationId: "grant-2" })] }))).clarify, /More than one allowance covers/);
  /* An increment: the used-up allowance and the number the words state. */
  const spent = retrievalSnapshot({ budgets: [grant({ usedRuns: 2, remainingNewRuns: 0 })] });
  const extend = build("extend-generation-budget", {}, c("Add two more stills to it.", spent));
  assert.deepEqual(extend.command, { kind: "extend-generation-budget", budgetKind: "production-stills", authorizationId: "grant-1", authorizationSha: SHA("c"), additionalNewRuns: 2 });
  assert.match(cardOf(extend, c("", spent)).lines.join(" "), /raised by 2 new runs, to 4\..*Cost: up to 2 GPU runs more/);
  assert.match(build("extend-generation-budget", {}, c("Give it some more.", spent)).clarify, /How many more runs/);
  const two = retrievalSnapshot({ budgets: [grant({ usedRuns: 2, remainingNewRuns: 0 }), grant({ authorizationId: "proofs-9", scope: "proofs", usedRuns: 4, effectiveMaxNewRuns: 4, remainingNewRuns: 0, status: "budget-exhausted" })] });
  assert.match(build("extend-generation-budget", {}, c("Add two more.", two)).clarify, /^Which allowance should get more: the opening still allowance \(2 of 2 used\) or the concept proof allowance \(4 of 4 used\)\?$/);
  assert.equal(build("extend-generation-budget", {}, c("Add two more proofs.", two)).command.authorizationId, "proofs-9");
});

async function stillFixture() {
  const project = await store.createProject({ name: `Wave 3 stills ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 10 });
  const shot = await store.addShot(project.id, { label: "Synthetic opening", prompt: "Stone surfaces." });
  const current = await store.getProjectReadOnly(project.id);
  assert.equal((await store.commitStillDirection(project.id, shot.id, stillDirectionExpected(current, current.shots[0]), artistDirection([], "Angular stone surfaces."))).outcome, "saved");
  return { projectId: project.id, shotId: shot.id };
}
test("stills at the owner: a pressed render card reaches the still admission with exactly its Shot, source and grant; every broken basis is refused before it", async () => {
  const f = await stillFixture();
  const { readDirectorConversation } = await import("@/lib/director/project-conversation-server");
  const read = async (text = "") => { const project = await store.getProjectReadOnly(f.projectId); return ctx({ project, snapshot: await readDirectorConversation(project), history: await director.readDirectorMessages(f.projectId, 1000), text }); };
  /* The allowance through its own card's press (no GPU: it records the allowance). */
  const allow = build("authorize-production-stills", { shotNumber: 1 }, await read("Let me have two stills for shot 1."));
  assert.equal(allow.command.maxNewRuns, 2);
  assert.equal(readDirectorProductionStillAuthorizations(f.projectId).length, 0, "nothing recorded before the press");
  const granted = await production.executeDirectorProductionCommand(await pressTurn(f.projectId, { text: cardOf(allow, await read()).button, command: allow.command }));
  assert.deepEqual([granted.authorization.maxNewRuns, granted.authorization.targets], [2, allow.command.targets]);
  /* The render card, from the recorded grant now in the records. */
  const render = build("render-authorized-still", { shotNumber: 1 }, await read("Render shot 1 now."));
  assert.deepEqual([render.command.authorizationId, render.command.authorizationSha], [granted.authorization.authorizationId, granted.authorization.authorizationSha]);
  const admitted = [];
  const overrides = { admitStill: async (input) => { admitted.push(input); return { runId: "run-stub" }; } };
  for (const [name, variant] of Object.entries(BROKEN)) {
    await assert.rejects(production.executeDirectorProductionCommand(await pressTurn(f.projectId, { text: "Go.", command: render.command, variant }), overrides), /recorded natural render request/, name);
  }
  /* Review r15, finding 1: with the basis holding, a press whose words name ANOTHER Shot is still refused (the words check
     is kept under the basis, as the reference owner keeps it for a GPU authorization). */
  for (const words of ["Render Shot 2's opening still", "Render shot 1 and shot 2"]) {
    await assert.rejects(production.executeDirectorProductionCommand(await pressTurn(f.projectId, { text: words, command: render.command }), overrides), /recorded natural render request/, words);
  }
  assert.equal(admitted.length, 0, "no refused press reached the admission");
  const input = await pressTurn(f.projectId, { text: cardOf(render, await read()).button, command: render.command });
  assert.equal(production.directorProductionStillRenderRequested(cardOf(render, await read()).button), false, "the button is not a typed render phrase: the basis carries it");
  const result = await production.executeDirectorProductionCommand(input, overrides);
  assert.deepEqual(admitted, [{ projectId: f.projectId, shotId: f.shotId, expectedDirectionRevision: render.command.directionRevision,
    directorAuthorization: { authorizationId: render.command.authorizationId, authorizationSha: render.command.authorizationSha, requestId: input.requestId } }]);
  assert.equal(result.runId, "run-stub");
  /* The typed path is unchanged: the exact typed request still reaches the same admission. */
  const typedRequest = randomUUID(), text = "Render the authorized opening still for Shot 1.";
  director.beginDirectorRequest(f.projectId, typedRequest, { text, requestId: typedRequest, command: render.command });
  const typedUser = await director.appendDirectorMessage(f.projectId, { role: "user", shotId: null, shotLabel: null, text });
  await production.executeDirectorProductionCommand({ projectId: f.projectId, requestId: typedRequest, userMessageId: typedUser.id, command: render.command }, overrides);
  assert.equal(admitted.length, 2);
  /* The increment through its card: the owner adds exactly the stated runs to that grant. */
  const extend = { kind: "extend-generation-budget", budgetKind: "production-stills", authorizationId: granted.authorization.authorizationId, authorizationSha: granted.authorization.authorizationSha, additionalNewRuns: 2 };
  await production.executeDirectorProductionCommand(await pressTurn(f.projectId, { text: "Add 2 more to the opening still allowance", command: extend }));
  assert.equal(readDirectorProductionStillAuthorizations(f.projectId)[0].effectiveMaxNewRuns, 4);
});

/* ── the real route: the Shots phase ───────────────────────────────────────────────────────────────────────────────── */

async function route(context, projectId) {
  const { POST } = await import("@/app/api/projects/[projectId]/director/route");
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) return Response.json({ choices: [{ message: { content: "A plain answer." }, finish_reason: "stop" }] });
    throw new Error(`unexpected request ${href}`);
  });
  const reading = (fields) => ({ agreesToPending: false, operation: "studio", studioKind: null, args: { ...NO_ARGS }, shot: null, shotEvidence: "none", targetWords: "", candidates: [],
    changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields });
  const prompts = [];
  const set = (fields) => server.setDirectorSemanticForTests({ select: async () => ({ role: "planner", basis: "planner-idle", reason: "" }), sleep: async () => undefined, waitMs: 10,
    brain: async (messages) => { prompts.push(messages); return JSON.stringify(reading(fields)); } });
  const call = async (body) => { const response = await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId }) }); return { status: response.status, json: await response.json() }; };
  const say = async (text) => (await call({ text, shotId: null, requestId: `w3-${randomUUID()}` })).json;
  const press = async (message, requestId = `w3-${randomUUID()}`) => { const card = message.conversation.semanticProposal;
    return call({ text: card.button, requestId, command: card.command, semanticPress: { proposalMessageId: message.id, commandSha: card.commandSha } }); };
  return { set, say, press, prompts: () => prompts };
}
const flagOn = () => { const before = process.env.ZB_DIRECTOR_SEMANTIC; process.env.ZB_DIRECTOR_SEMANTIC = "on"; return () => { if (before === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = before; }; };

test("stills on the real route: an allowance asked naturally is a card built from the Shot's source; only its press records it; after the Shot changed a press is refused", async (context) => {
  const restore = flagOn();
  try {
    const f = await stillFixture(), r = await route(context, f.projectId);
    r.set({ studioKind: "authorize-production-stills", args: { ...NO_ARGS, shotNumber: 1 } });
    const offered = await r.say("Can you get me two opening stills for shot 1?");
    const card = offered.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "authorize-production-stills", offered.assistantMessage.text);
    assert.equal(card.command.maxNewRuns, 2);
    assert.deepEqual(card.command.targets.map(row => row.shotId), [f.shotId]);
    assert.match(card.lines.join(" "), /Cost: at most 2 GPU runs/);
    /* The reading was told the operation, one line. */
    assert.match(r.prompts().at(-1)[0].content, /- authorize-production-stills: /);
    assert.equal(readDirectorProductionStillAuthorizations(f.projectId).length, 0, "nothing recorded before the press");
    const pressed = await r.press(offered.assistantMessage);
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    const recorded = readDirectorProductionStillAuthorizations(f.projectId);
    assert.deepEqual([recorded.length, recorded[0].maxNewRuns, recorded[0].targets], [1, 2, card.command.targets]);
    /* A second card, then the Shot's still source changes: its press is refused and records nothing. */
    const again = await r.say("And one more allowance of two for shot 1.");
    const project = await store.getProjectReadOnly(f.projectId);
    await store.updateShot(f.projectId, f.shotId, { seed: project.shots[0].seed + 1 });
    const stale = await r.press(again.assistantMessage);
    assert.equal(stale.status, 409);
    assert.match(stale.json.error, /This changed since the card was shown, so nothing was done\./);
    assert.equal(readDirectorProductionStillAuthorizations(f.projectId).length, 1);
    /* An ambiguous request is one question, and no card. */
    r.set({ studioKind: "authorize-production-stills", args: { ...NO_ARGS } });
    await store.addShot(f.projectId, { label: "Second", prompt: "x" });
    const asked = await r.say("Authorize some stills.");
    assert.equal(asked.assistantMessage.conversation.semanticProposal, undefined);
    assert.match(asked.assistantMessage.text, /^Which Shot do you mean\?/);
  } finally { restore(); }
});

test("the Board on the real route: a sketch asked naturally is a card naming one panel and one image; nothing is admitted before the press; a changed Board refuses the press", async (context) => {
  const restore = flagOn();
  try {
    const { project } = await setupStateBoardFixture(), r = await route(context, project.id);
    /* The Board is shown first through its existing direct read. */
    r.set({ studioKind: "review-board-production" });
    const shown = await r.say("Let me look at the drawings.");
    const review = shown.assistantMessage.conversation.boardProductionReview;
    assert.ok(review, shown.assistantMessage.text);
    r.set({ studioKind: "authorize-board-panel-sketch", args: { ...NO_ARGS, shotNumber: 3 } });
    const offered = await r.say("Can you sketch the third panel?");
    const card = offered.assistantMessage.conversation.semanticProposal;
    const panel = review.panels.find(row => row.number === 3);
    assert.match(panel.sourceSha256 ?? "", /^[a-f0-9]{64}$/, "precondition: the panel's source is readable");
    assert.deepEqual(card.command, { kind: "authorize-board-panel-sketch", binding: { messageId: review.messageId, contentSha256: review.contentSha256, findingsSha256: review.findingsSha256 },
      panelId: panel.panelId, sourceSha256: panel.sourceSha256, maxNewRuns: 1 });
    assert.equal(card.button, "Draw panel 3's sketch");
    assert.match(card.lines.join(" "), /Cost: 1 GPU run \(one image\)/);
    const { getJob } = await import("@/lib/projects/gpu-job-store");
    /* The Board changes: the press is refused before the owner, and the press's reserved Run never exists. */
    await store.updateStoryboardPanel(project.id, panel.panelId, { sketchPrompt: "Another room entirely." });
    const requestId = `w3-${randomUUID()}`;
    const stale = await r.press(offered.assistantMessage, requestId);
    assert.equal(stale.status, 409);
    assert.match(stale.json.error, /This changed since the card was shown, so nothing was done\./);
    assert.ok(!getJob(board.directorBoardProductionRunId(project.id, requestId)), "no Run after the refused press");
    assert.ok(!(await store.getProjectReadOnly(project.id)).storyboardBoard.panels.some(row => row.art), "no sketch was drawn");
  } finally { restore(); }
});

test("the Board on the real route: approval asked naturally is a card bound to the Board shown; only its press approves and builds the Shots, once", async (context) => {
  const restore = flagOn();
  try {
    const { project } = await setupStateBoardFixture(), r = await route(context, project.id);
    // Drawn first, because a board is approved only once every panel is sketched.
    await drawEveryPanelThroughStore(store, project.id);
    r.set({ studioKind: "approve-build-board-production" });
    const early = await r.say("The board looks good, build it.");
    assert.equal(early.assistantMessage.conversation.semanticProposal, undefined, "no Board shown yet: no card");
    assert.match(early.assistantMessage.text, /No current Board shown in this conversation/);
    r.set({ studioKind: "review-board-production" });
    const shown = (await r.say("Show me the board.")).assistantMessage.conversation.boardProductionReview;
    r.set({ studioKind: "approve-build-board-production" });
    const offered = await r.say("The board looks good, build it.");
    const card = offered.assistantMessage.conversation.semanticProposal;
    assert.deepEqual(card.command, { kind: "approve-build-board-production", binding: { messageId: shown.messageId, contentSha256: shown.contentSha256, findingsSha256: shown.findingsSha256 } });
    assert.equal(card.button, "Approve the Board and build 4 Shots");
    const before = await store.getProjectReadOnly(project.id);
    assert.deepEqual([before.shots.length, !!before.storyboardBoard.approval], [0, false], "nothing approved or built before the press");
    const pressed = await r.press(offered.assistantMessage);
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    const after = await store.getProjectReadOnly(project.id);
    assert.equal(after.shots.length, 4, "the existing builder built the Board's four Shots");
    assert.equal(after.storyboardBoard.approval?.contentSha256, shown.contentSha256, "approved exactly as shown");
    assert.equal((await r.press(offered.assistantMessage)).status, 409, "a card is pressed once");
    assert.equal((await store.getProjectReadOnly(project.id)).shots.length, 4);
  } finally { restore(); }
});

/* ── review r15 fixes ──────────────────────────────────────────────────────────────────────────────────────────────── */

test("review r15 (finding 2): a named go-ahead whose target differs from the wave 3 card waiting is one question; the same target or none is that card", async () => {
  const mismatch = (built, c, args, text, shot = null) => studio.directorStudioTargetMismatch(built.command, studio.directorStudioNamedTarget({ ...NO_ARGS, ...args }, text, shot), c);
  /* render-authorized-still and authorize-production-stills: Shot ids. */
  const stills = (text = "", budgets = [grant()]) => ctx({ project: film({ shots }), snapshot: retrievalSnapshot({ budgets }), text });
  const render = build("render-authorized-still", { shotNumber: 1 }, stills("Render shot 1's still now."));
  assert.match(mismatch(render, stills(), { shotNumber: 2 }, "yes, render shot 2", 2), /^The card waiting is to render the opening still for Shot 1 \(“Opening”\), but your words name Shot 2\. Which Shot do you mean\?/);
  assert.equal(mismatch(render, stills(), { shotNumber: 1 }, "yes, shot 1", 1), null);
  assert.equal(mismatch(render, stills(), {}, "yes, go ahead"), null, "nothing named: the waiting card");
  const allowance = build("authorize-production-stills", { shotNumber: 1 }, stills("Authorize a new opening still for shot 1."));
  assert.match(mismatch(allowance, stills(), {}, "yes, the stills for shots 1 and 2"), /^The card waiting is the still allowance for Shot 1, but your words name Shots 1 and 2\./);
  assert.match(mismatch(allowance, stills(), { shotNumber: 2 }, "yes, for shot 2", 2), /your words name Shot 2\./);
  assert.equal(mismatch(allowance, stills(), { shotNumber: 1 }, "yes, for shot 1", 1), null);
  /* authorize-board-panel-sketch: the panel number. */
  const { project, review } = await setupStateBoardFixture();
  const shown = ctx({ project, history: [assistant(review.messageId, { boardProductionReview: review })], text: "Draw panel 2." });
  const sketch = build("authorize-board-panel-sketch", { shotNumber: 2 }, shown);
  assert.match(mismatch(sketch, shown, { shotNumber: 3 }, "yes, panel 3"), /^The card waiting is to draw panel 2's sketch, but your words name panel 3\. Which panel do you mean\?/);
  assert.equal(mismatch(sketch, shown, { shotNumber: 2 }, "yes, panel 2"), null);
  /* authorize-character-reference: the character's name and the view. */
  const shownPreview = preview("prev-1");
  const refs = ctx({ snapshot: snap({}, { characterReferences: referenceReading({ headshot: { preview: shownPreview } }) }), history: [assistant("prev-1", { characterReference: shownPreview })], text: "Draw it." });
  const draw = build("authorize-character-reference", {}, refs);
  assert.match(mismatch(draw, refs, { characterName: "Ada" }, "yes, draw Ada"), /^The card waiting is to draw Mira's headshot, but your words name “Ada”'s headshot\. Which reference do you mean\?/);
  assert.match(mismatch(draw, refs, {}, "yes, draw her full body"), /^The card waiting is to draw Mira's headshot, but your words name Mira's full body\./);
  assert.equal(mismatch(draw, refs, { characterName: "Mira" }, "yes, draw Mira's headshot"), null);
  assert.equal(mismatch(draw, refs, {}, "yes, draw it"), null);
  /* the asset kinds: the card's name. */
  const assets = ctx({ snapshot: snap({}, { assets: assetReading() }), text: "Draw two candidates for the harbour wall." });
  const candidates = build("authorize-asset-candidates", { placeName: "the harbour wall" }, assets);
  assert.match(mismatch(candidates, assets, { characterName: "Mira" }, "yes, for Mira"), /^The card waiting is for the asset “Harbour Wall”, but your words name “Mira”\. Which asset do you mean\?/);
  assert.equal(mismatch(candidates, assets, { placeName: "harbour wall" }, "yes, the harbour wall"), null);
  const pick = build("pick-asset-candidate", { characterName: "Mira" }, ctx({ snapshot: snap({}, { assets: assetReading() }), text: "I'll take the second one for Mira." }));
  assert.match(mismatch(pick, assets, { placeName: "Harbour Wall" }, "yes, the harbour wall"), /for the asset “Mira”, but your words name “Harbour Wall”/);
  /* authorize-proofs: the letters. */
  const proofsCtx = (text = "") => ctx({ snapshot: pitchesQuestion(), text });
  const ab = build("authorize-proofs", {}, proofsCtx("Let's see proofs for A and B."));
  assert.match(mismatch(ab, proofsCtx(), {}, "yes, proofs for C"), /^The card waiting is to draw proofs for A and B, but your words name pitch C\. Which directions do you mean\?/);
  assert.equal(mismatch(ab, proofsCtx(), {}, "yes, A and B"), null);
  assert.equal(mismatch(ab, proofsCtx(), {}, "yes, draw them"), null);
  assert.match(mismatch(ab, proofsCtx(), {}, "yes, B and the first one"), /both by letter and by position/);
});

test("review r15 (finding 3): a proof's letters count an ordinal only as a position among the pitches, and a letter beside an ordinal is asked about", () => {
  const c = (text) => ctx({ snapshot: pitchesQuestion(), text });
  assert.deepEqual(build("authorize-proofs", {}, c("Proofs for B first, then C.")).command.letters, ["B", "C"], "“first” here is an order, not pitch A");
  assert.deepEqual(build("authorize-proofs", {}, c("Draw proofs for the second one.")).command.letters, ["B"]);
  assert.deepEqual(build("authorize-proofs", {}, c("Proofs for the third pitch.")).command.letters, ["C"]);
  assert.match(build("authorize-proofs", {}, c("Proofs for A and the second one.")).clarify, /^Your words name the pitches both by letter and by position, so I can't tell which you mean\. Which directions should get concept proofs: A, B or C, or all of them\?$/);
});

test("review r15 (finding 4): a proof card never asks for more images than the question card's own cap; more missing frames with no stated count is asked about", () => {
  assert.equal(DIRECTOR_PROOF_CARD_MAX_NEW_RUNS, 18, "the planning question card's own maximum");
  const big = pitchesQuestion();
  big.state.artifacts[0].content = { pitches: ["A", "B", "C"].map(letter => ({ letter, keyFrames: Array.from({ length: 8 }, (_, index) => ({ index })) })) };
  const c = (text) => ctx({ snapshot: big, text });
  assert.match(build("authorize-proofs", {}, c("Proofs for all three, please.")).clarify, /^Pitches A, B and C still miss 24 planned frames, more than one proof budget draws \(at most 18 new images\)\. How many new concept proof images at most \(1–18\)\?$/);
  assert.equal(build("authorize-proofs", {}, c("Proofs for all three, at most 18 images.")).command.maxNewRuns, 18);
  assert.match(build("authorize-proofs", {}, c("Proofs for all three, at most 20 images.")).clarify, /^A proof budget is one to 18 new images; “20” is outside that\./);
  /* Within the cap the missing frames are still the default budget. */
  assert.equal(build("authorize-proofs", {}, c("Proofs for pitch A.")).command.maxNewRuns, 8);
});

test("r16 (owner priority 4; was review r15 finding 5): on a real planning-phase Film with a Board shown, the Board's card operations its own owners allow are reachable as cards; the others get the plain sentence; nothing is written before a press", async (context) => {
  const BOARD = ["approve-build-board-production", "authorize-board-panel-sketch", "accept-board-picture-edit"];
  const restore = planningFlagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    await store.createStoryboardBoard(r.id, "Four connected panels");
    for (let index = 0; index < 4; index++) await store.addStoryboardPanel(r.id, { beat: `Panel ${index + 1}`, sketchPrompt: "An empty stone room with a dark glass bulb.", sceneNumber: 1, holdSeconds: 9 });
    const project = await store.getProjectReadOnly(r.id);
    const review = await board.readDirectorBoardProductionReview(project, `board-${randomUUID()}`);
    await director.appendDirectorMessage(r.id, { role: "assistant", shotId: null, shotLabel: null, text: "The current Board.", conversation: { kind: "reply", source: "system", boardProductionReview: review } }, undefined, { id: review.messageId });
    const snapshot = await r.snapshot();
    assert.deepEqual([project.shots.length, snapshot.state.artifacts.length > 0, !!snapshot.question], [0, true, true], "precondition: a planning-phase Film with a Board, a question waiting");
    const told = studio.directorStudioPlanningReading({ project, snapshot, history: await director.readDirectorMessages(r.id, 1000), selectedShot: null, text: "" });
    const open = BOARD.filter(kind => told.planning.kinds.includes(kind));
    /* The Board shown makes its approval and its sketches available; no picture change is previewed, so accepting one is not. */
    assert.ok(open.length >= 1, `at least one Board card is reachable: ${told.planning.kinds.join(", ")}`);
    assert.ok(!open.includes("accept-board-picture-edit"), "no picture change previewed: not available");
    assert.match(told.planning.state, /The film's Board \(its storyboard panels\) is open beside this question/);
    for (const kind of BOARD) {
      if (open.includes(kind)) assert.equal(told.capabilities.find(row => row.kind === kind)?.notNow, undefined, `${kind}: told as available`);
      else assert.ok(told.capabilities.find(row => row.kind === kind)?.notNow, `${kind}: told why not`);
    }
    for (const kind of BOARD) {
      r.set({ studioKind: kind, args: { ...NO_ARGS, shotNumber: 2 } });
      const { status, json } = await r.say("Let's get the board panels moving now.");
      assert.equal(status, 200, JSON.stringify(json.error ?? null));
      if (open.includes(kind)) {
        assert.equal(json.assistantMessage.conversation.semanticProposal?.kind, kind, `${kind}: its own card: ${json.assistantMessage.text}`);
        assert.equal(json.assistantMessage.conversation.semanticProposal.question, undefined, `${kind}: a Board card is not bound to the planning question`);
      } else {
        assert.equal(json.assistantMessage.conversation.semanticProposal, undefined, `${kind}: no card`);
        assert.match(json.assistantMessage.text, /^Planning is under way and .* is waiting for a decision; this is not one of its decisions\./, `${kind}: ${json.assistantMessage.text}`);
      }
    }
    const after = await store.getProjectReadOnly(r.id);
    assert.deepEqual([after.shots.length, !!after.storyboardBoard.approval, after.storyboardBoard.panels.some(row => row.art)], [0, false, false], "nothing approved, built or drawn before a press");
  } finally { restore(); }
});
