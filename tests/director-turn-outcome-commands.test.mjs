/**
 * THE REMAINING COMMAND FAMILIES' OUTCOME, AT THE OWNERS' EDGE (S1 boundary, 2026-11-27).
 *
 * Each family's statements are built from the owner's result and kept only when the post-command reread holds that very
 * fact (`command-evidence.ts`, fact-keyed entities). Per family: the result's fact in the records ⇒ the statement; the
 * result perturbed ⇒ not said (no-entity); the reread unread ⇒ "could not be read", never done or nothing. Refusals: the
 * family's writes outside the records sha (the project, its Runs, the library, the asset and reference readings) decide
 * "saved nothing" against "could not be confirmed". Real stores in the test sandbox; no model, GPU or network.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const store = await import("@/lib/projects/store");
const { createLocation } = await import("@/lib/projects/location-store");
const { projectTimelineEditExpected } = await import("@/lib/projects/timeline-edit-authority");
const { directorCommandEvidence } = await import("@/lib/director/command-evidence");
const { directorCommandOutcomeAfter, directorCommandWrites, directorOwnedRefusalOutcome, directorQualityReviewOutcomeAfter, directorCommandFamily, DIRECTOR_COMMAND_WRITES }
  = await import("@/lib/director/command-outcome-server");
const T = await import("@/lib/director/turn-outcome-commands");
const { DIRECTOR_UNCHANGED_WORDS, DIRECTOR_UNCONFIRMED_WORDS, directorTurnOutcomeLines } = await import("@/lib/director/turn-outcome");

const claims = outcome => outcome.statements.map(row => [row.claim, row.text]);
const turn = { owner: "director_ledger:request", ref: "director-request:test" };
const SHA = c => c.repeat(64);
/** A reread conversation reading: only what the projection reads (the retrieval, assets, character references). */
const reading = (projectId, extra = {}) => ({ messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null,
  retrieval: { projectId, observedAt: "2026-11-27T10:00:00.000Z", recordsSha: SHA("1"), shots: [], budgets: [], jobs: [], ...extra.retrieval }, ...extra.state } });
const unread = projectId => directorCommandEvidence({ projectId, project: null, reread: null });

/* ── (1) production ──────────────────────────────────────────────────────────────────────────────────────────────── */

test("production: a clip verdict is said only when the reread holds that verdict on those bytes; by the simulated filmmaker it says so; unread says so", () => {
  const projectId = randomUUID(), project = { id: projectId, shots: [] }, verdict = (value, actor) => reading(projectId, { retrieval: { shots: [{ shotId: "s1", index: 3,
    still: null, clip: { ref: {}, runId: "r1", sha256: SHA("a"), receiptBound: true, error: null,
      verdict: { eventId: SHA("e"), artifactSha256: SHA("a"), verdict: value, actor, recordedAt: "2026-11-27T10:00:00.000Z", note: null } } }] } });
  const result = value => ({ verdict: { shotId: "s1", runId: "r1", artifactSha256: SHA("a"), verdict: value } });
  const outcome = (r, reread) => T.directorProductionCommandOutcome({ projectId, command: { kind: "record-clip-verdict" }, result: r,
    evidence: directorCommandEvidence({ projectId, project, reread }) });
  assert.deepEqual(claims(outcome(result("approved"), verdict("approved", "human"))), [["accepted", "Your KEEP decision on Shot 3's clip is recorded."]]);
  assert.deepEqual(claims(outcome(result("rejected"), verdict("rejected", "human"))), [["accepted", "Your REJECT decision on Shot 3's clip is recorded."]]);
  /* The result perturbed: the records hold another verdict, so nothing is said. */
  const perturbed = outcome(result("rejected"), verdict("approved", "human"));
  assert.deepEqual(perturbed.statements, []);
  assert.equal(perturbed.unsupported[0].reason, "no-entity");
  assert.deepEqual(claims(outcome(result("approved"), verdict("approved", "agent"))), [["current", "The simulated filmmaker's KEEP decision on Shot 3's clip is recorded, not yours."]]);
  const blind = T.directorProductionCommandOutcome({ projectId, command: { kind: "record-clip-verdict" }, result: result("approved"), evidence: unread(projectId) });
  assert.deepEqual(claims(blind), [["unknown", "The records could not be read to confirm that the clip decision was recorded."]]);
});

test("production: allowances and Runs are stated as their records hold them now, never from the request's numbers", () => {
  const projectId = randomUUID(), project = { id: projectId, shots: [] };
  const budget = (id, max, used) => ({ authorizationId: id, authorizationSha: SHA("b"), scope: "production-stills", status: "active", maxNewRuns: 2, effectiveMaxNewRuns: max, usedRuns: used,
    remainingNewRuns: max - used, targets: ["t1", "t2"], runIds: [], error: null });
  const evidence = (budgets, runs = []) => directorCommandEvidence({ projectId, project, reread: reading(projectId, { retrieval: { budgets } }), runs });
  assert.deepEqual(claims(T.directorProductionCommandOutcome({ projectId, command: { kind: "authorize-production-stills" }, result: { authorization: { authorizationId: "g1" } },
    evidence: evidence([budget("g1", 2, 0)]) })), [["current", "Recorded at most 2 new still Runs for 2 exact Shot sources."]]);
  assert.deepEqual(claims(T.directorProductionCommandOutcome({ projectId, command: { kind: "extend-generation-budget", authorizationId: "g1" }, result: {},
    evidence: evidence([budget("g1", 5, 1)]) })), [["current", "This allowance now allows 5 new Runs; 1 used, 4 remaining."]]);
  const wrong = T.directorProductionCommandOutcome({ projectId, command: { kind: "authorize-production-stills" }, result: { authorization: { authorizationId: "g2" } }, evidence: evidence([budget("g1", 2, 0)]) });
  assert.deepEqual(wrong.statements, []);
  const job = status => ({ id: "run-1", projectId, status, stage: "keyframe", resourceType: null, updatedAt: "2026-11-27T10:00:00.000Z" });
  for (const [status, words] of [["queued", "is queued"], ["running", "is running"], ["succeeded", "finished"], ["failed", "failed"], ["stopped", "was stopped"]])
    assert.deepEqual(claims(T.directorProductionCommandOutcome({ projectId, command: { kind: "render-authorized-still" }, result: { runId: "run-1" },
      evidence: evidence([], [{ id: "run-1", job: job(status), error: null }]) })), [[status === "succeeded" ? "completed" : status === "stopped" ? "cancelled" : status, `The authorized still Run ${words}.`]]);
  const blind = T.directorProductionCommandOutcome({ projectId, command: { kind: "render-authorized-still" }, result: { runId: "run-1" },
    evidence: evidence([], [{ id: "run-1", job: null, error: "The ledger is busy." }]) });
  assert.deepEqual(claims(blind), [["unknown", "The records could not be read to confirm that the authorized still Run was recorded."]]);
  const foreign = T.directorProductionCommandOutcome({ projectId, command: { kind: "render-authorized-still" }, result: { runId: "run-1" },
    evidence: evidence([], [{ id: "run-1", job: { ...job("queued"), projectId: randomUUID() }, error: null }]) });
  assert.deepEqual(foreign.statements, [], "a Run another project owns is missing here");
});

/* ── (2) the cut ─────────────────────────────────────────────────────────────────────────────────────────────────── */

test("cut: the saved cut, a trim and an export are stated from the reread project; a result reporting another cut is not said", () => {
  const projectId = randomUUID(), clip = { filename: "c.mp4", subfolder: "x", type: "output" };
  const edit = (inFrame, outFrame) => ({ inFrame, outFrame, holdFrames: 0 });
  const saved = { id: projectId, fps: 24, timelineEditMode: { fps: 24 }, shots: [{ id: "s1", index: 2, clip, clipRunId: "r", clipEdit: edit(0, 48) }],
    finalCut: { ref: { filename: "movie.mp4", subfolder: "exports", type: "output" }, createdAt: "2026-11-27T10:00:00.000Z", clipCount: 1, timeline: [{ start: 0, seconds: 2 }] } };
  const evidence = directorCommandEvidence({ projectId, project: saved, reread: reading(projectId) });
  const trimmed = T.directorCutCommandOutcome({ projectId, command: { kind: "trim-exact-take", shotId: "s1", inFrame: 0, outFrame: 48, holdFrames: 0 }, result: { replayed: false },
    resultCut: projectTimelineEditExpected(saved), evidence });
  assert.deepEqual(claims(trimmed), [["current", "The exact reviewed frame cut is saved."], ["current", "Shot 2 now keeps source frames [0, 48) at 1×, with no hold."]]);
  const other = { ...saved, shots: [{ ...saved.shots[0], clipEdit: edit(0, 24) }] };
  const perturbed = T.directorCutCommandOutcome({ projectId, command: { kind: "trim-exact-take", shotId: "s1", inFrame: 0, outFrame: 24, holdFrames: 0 }, result: { replayed: false },
    resultCut: projectTimelineEditExpected(other), evidence });
  assert.deepEqual(perturbed.statements, []);
  assert.deepEqual(perturbed.unsupported.map(row => row.reason), ["no-entity", "no-entity"]);
  assert.deepEqual(claims(T.directorCutCommandOutcome({ projectId, command: { kind: "export-exact-cut" }, result: { export: { ref: saved.finalCut.ref } }, resultCut: null, evidence })),
    [["completed", "The 2.000-second provisional movie export is saved, with 1 selected take."]]);
  assert.deepEqual(T.directorCutCommandOutcome({ projectId, command: { kind: "export-exact-cut" }, result: { export: { ref: { ...saved.finalCut.ref, filename: "other.mp4" } } },
    resultCut: null, evidence }).statements, []);
  assert.deepEqual(claims(T.directorCutCommandOutcome({ projectId, command: { kind: "enable-exact-cut" }, result: {}, resultCut: projectTimelineEditExpected(saved), evidence: unread(projectId) })),
    [["unknown", "The records could not be read to confirm that the cut was saved."]]);
});

test("cut and the other read-only commands say they saved nothing, through the server owner", async () => {
  const project = await store.createProject({ name: `Outcome read-only ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const before = { project, snapshot: reading(project.id) };
  for (const kind of ["review-cut", "preview-still-direction", "review-board-production", "inspect-character-references"])
    assert.deepEqual(claims(await directorCommandOutcomeAfter({ projectId: project.id, turn, command: { kind }, result: {}, before })), [["unchanged", DIRECTOR_UNCHANGED_WORDS]], kind);
  assert.deepEqual(claims(await directorCommandOutcomeAfter({ projectId: project.id, turn, command: { kind: "edit-board-panel-words" }, result: { boardPictureEditReview: {} }, before })),
    [["unchanged", DIRECTOR_UNCHANGED_WORDS]], "a Film panel's picture change is a preview");
});

/* ── (3)–(9) still direction, Board, film intake, character references, motion, assets, proofs ──────────────────── */

test("still direction, motion save and film intake: the saved revision, candidate and settings must be the reread project's", async () => {
  const project = await store.createProject({ name: `Outcome saves ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 40, directorCastsLibrary: false });
  const shot = await store.addShot(project.id, { label: "The rail", prompt: "the rail" });
  const now = { ...(await store.getProjectReadOnly(project.id)) };
  now.shots = now.shots.map(row => ({ ...row, stillDirection: { revision: SHA("d") }, promptAuthorship: { version: 1, authorship: "guided", candidateId: "cand-1", candidateSha256: SHA("c"),
    acceptedPromptSha256: SHA("p"), acceptedAt: "2026-11-27T10:00:00.000Z" } }));
  const evidence = directorCommandEvidence({ projectId: project.id, project: now, reread: reading(project.id) });
  assert.deepEqual(claims(T.directorStillDirectionOutcome({ projectId: project.id, shotId: shot.id, revision: SHA("d"), replayed: false, evidence })),
    [["current", "Shot 1's exact opening still instruction is saved."]]);
  assert.deepEqual(T.directorStillDirectionOutcome({ projectId: project.id, shotId: shot.id, revision: SHA("0"), replayed: false, evidence }).statements, []);
  assert.deepEqual(claims(T.directorMotionSaveOutcome({ projectId: project.id, shotId: shot.id, candidateId: "cand-1", evidence })), [["current", "Shot 1's exact motion instruction is saved."]]);
  assert.deepEqual(T.directorMotionSaveOutcome({ projectId: project.id, shotId: shot.id, candidateId: "cand-2", evidence }).statements, []);
  assert.deepEqual(claims(T.directorFilmIntakeOutcome({ projectId: project.id, settings: { seconds: 40, castPolicy: "ensemble", library: false }, evidence })),
    [["current", "This film is saved at 40 seconds, with existing-library casting off."]]);
  assert.deepEqual(T.directorFilmIntakeOutcome({ projectId: project.id, settings: { seconds: 60, castPolicy: "ensemble", library: false }, evidence }).statements, []);
  assert.deepEqual(claims(T.directorMotionSaveOutcome({ projectId: project.id, shotId: shot.id, candidateId: "cand-1", evidence: unread(project.id) })),
    [["unknown", "The records could not be read to confirm that the motion instruction was saved."]]);
});

test("Board: approval by the artist or the simulated filmmaker, every panel built, saved panel words and a sketch Run, each from the reread", async () => {
  const projectId = randomUUID(), panels = [{ id: "p1", order: 0, sketchPrompt: "a" }, { id: "p2", order: 1, sketchPrompt: "b" }];
  const board = (actor) => ({ id: "b1", panels, approval: { at: "2026-11-27T10:00:00.000Z", by: "artist", decisionSource: { actor, requestId: "r", userMessageId: "u" },
    contentSha256: SHA("c"), findingsSnapshotSha256: SHA("f"), acknowledged: [] } });
  const project = (actor, built) => ({ id: projectId, shots: built.map((panel, index) => ({ id: `s${index}`, index: index + 1, storyboardPanelId: panel })), storyboardBoard: board(actor) });
  const outcome = (actor, built) => T.directorBoardCommandOutcome({ projectId, command: { kind: "approve-build-board-production" }, result: {}, board: { id: "b1", contentSha256: SHA("c") },
    evidence: directorCommandEvidence({ projectId, project: project(actor, built), reread: reading(projectId) }) });
  assert.deepEqual(claims(outcome("human", ["p1", "p2"])), [["accepted", "This exact Board is approved."], ["current", "Every panel of this Board has its production Shot (2 Shots)."]]);
  assert.deepEqual(claims(outcome("agent", ["p1"])), [["current", "This exact Board is approved by a simulated filmmaker, not by you."]], "a partial build is not said as built");
  const { directorBoardProductionPanelSha } = await import("@/lib/director/board-production-commands");
  const words = sha => T.directorBoardCommandOutcome({ projectId, command: { kind: "edit-board-panel-words" }, result: {}, board: { id: "b1", contentSha256: null },
    panel: { id: "p2", sha, number: 2 }, evidence: directorCommandEvidence({ projectId, project: project("human", []), reread: reading(projectId) }) });
  assert.deepEqual(claims(words(directorBoardProductionPanelSha(panels[1]))), [["current", "Panel 2's exact quoted picture words are saved."]]);
  assert.deepEqual(words(directorBoardProductionPanelSha({ ...panels[1], sketchPrompt: "c" })).statements, []);
});

test("character references, assets and proofs: picks, official records, reviews, adoptions and allowances as the readings hold them", () => {
  const projectId = randomUUID(), project = { id: projectId, shots: [] };
  const references = { projectId, error: null, characters: [{ characterId: "c1", name: "Bandwidth", views: [
    { targetView: "headshot", adopted: true, actor: "human", output: { review: { verdict: "pass" } } }, { targetView: "body", adopted: false, actor: "agent", output: { review: { verdict: "fail" } }, reusedSource: {} }] }] };
  const assets = { error: null, phaseId: "ph1", cards: [{ cardId: "k1", name: "Stone Farmhouse", kind: "place", selectedConceptId: "con1", officialId: "loc-9", candidates: [] }],
    variants: [{ variantId: "v1", name: "Bandwidth (drawn)", selectedRunId: "run-3", officialId: null, candidates: [{ runId: "run-3" }, { runId: null }] }], authorizations: [] };
  const evidence = directorCommandEvidence({ projectId, project, reread: reading(projectId, { state: { characterReferences: references, assets },
    retrieval: { budgets: [{ authorizationId: "pa", authorizationSha: SHA("a"), scope: "proofs", status: "cancelled", maxNewRuns: 3, effectiveMaxNewRuns: 3, usedRuns: 1, remainingNewRuns: 2, targets: [], runIds: [], error: null }] } }) });
  const preview = view => ({ characterReference: { characterId: "c1", targetView: view, name: "Bandwidth" } });
  assert.deepEqual(claims(T.directorCharacterReferenceOutcome({ projectId, command: { kind: "review-character-reference", adopt: true }, result: preview("headshot"), evidence })),
    [["accepted", "Your pass review of Bandwidth's Headshot output is recorded."], ["accepted", "Bandwidth's Headshot is adopted."]]);
  assert.deepEqual(claims(T.directorCharacterReferenceOutcome({ projectId, command: { kind: "review-character-reference", verdict: "fail" }, result: preview("body"), evidence })),
    [["current", "The simulated filmmaker's fail review of Bandwidth's Full Body output is recorded, not yours."]]);
  assert.deepEqual(T.directorCharacterReferenceOutcome({ projectId, command: { kind: "review-character-reference", verdict: "fail" }, result: preview("headshot"), evidence }).statements, [],
    "a fail review the records do not hold is not said");
  assert.deepEqual(claims(T.directorCharacterReferenceOutcome({ projectId, command: { kind: "reuse-character-source-full-body", characterId: "c1" }, result: {}, evidence })),
    [["current", "Bandwidth's reviewed original image is reused as Full Body inventory."]]);
  assert.deepEqual(claims(T.directorAssetCommandOutcome({ projectId, command: { kind: "pick-asset-candidate", cardId: "k1", conceptId: "con1" }, result: {}, evidence })),
    [["current", "Your pick for Stone Farmhouse is recorded; it is not official yet."]]);
  assert.deepEqual(T.directorAssetCommandOutcome({ projectId, command: { kind: "pick-asset-candidate", cardId: "k1", conceptId: "con2" }, result: {}, evidence }).statements, []);
  assert.deepEqual(claims(T.directorAssetCommandOutcome({ projectId, command: { kind: "make-asset-official", cardId: "k1" }, result: { officialId: "loc-9" }, evidence })),
    [["current", "Stone Farmhouse is an official Canvas location."]]);
  assert.deepEqual(claims(T.directorAssetCommandOutcome({ projectId, command: { kind: "pick-asset-variant", variantId: "v1", runId: "run-3" }, result: {}, evidence })),
    [["current", "Your pick of Bandwidth (drawn) is recorded; it is not official yet."]]);
  assert.deepEqual(claims(T.directorAssetCommandOutcome({ projectId, command: { kind: "draw-asset-variant", variantId: "v1" }, result: {}, evidence })),
    [["current", "Bandwidth (drawn) has 1 drawn candidate Run recorded."]]);
  assert.deepEqual(claims(T.directorProofCommandOutcome({ projectId, command: { kind: "cancel-proofs", authorizationId: "pa" }, result: { authorizationId: "pa" }, evidence })),
    [["current", "This proof allowance is cancelled."]]);
});

/* ── (10)–(12) locations, the quality review, issued proposals ──────────────────────────────────────────────────── */

test("locations: the created place and the draft are said from the library and the planning records; quality review and issued proposals", async () => {
  const projectId = randomUUID();
  const outcome = location => T.directorLocationCommandOutcome({ projectId, command: { kind: "create-location", binding: { key: "lake" } }, label: "Lake Jetty",
    result: { operation: { artifact: { id: "a1", version: 2 }, createdLocationId: "loc-1" } }, evidence: directorCommandEvidence({ projectId, project: null, reread: null, location }) });
  assert.deepEqual(claims(outcome({ id: "loc-1", name: "Lake Jetty", read: true })).slice(0, 1), [["current", "Lake Jetty is in Canvas Locations."]]);
  assert.deepEqual(claims(outcome({ id: "loc-1", name: null, read: true })), [], "a place the library does not hold is not said");
  assert.deepEqual(claims(outcome({ id: "loc-1", name: null, read: false }))[0], ["unknown", "The records could not be read to confirm that the location was created."]);
  const reviewed = async read => claims(await directorQualityReviewOutcomeAfter({ projectId, requestId: "q1" }, read));
  const reading_ = status => async () => ({ requestId: "q1", projectId, sourceSha: SHA("s"), scope: "movie", status, requestedAt: "2026-11-27T10:00:00.000Z", completedAt: null,
    report: status === "complete" ? { findings: [{}], frames: [{}, {}] } : null });
  assert.deepEqual(await reviewed(reading_("queued")), [["queued", "The quality review is queued."]]);
  assert.deepEqual(await reviewed(reading_("complete")), [["completed", "The quality review finished: 1 finding from 2 sampled frames."]]);
  assert.deepEqual(await reviewed(async () => null), [], "a request the ledger does not hold is not said");
  assert.deepEqual(await reviewed(async () => { throw new Error("busy"); }), [["unknown", "The records could not be read to confirm that the quality review was requested."]]);
  const proposed = T.directorIssuedProposalOutcome({ projectId, kind: "motion-candidate", id: "cand-1", sha256: SHA("c"), origin: "human", owner: "prompt_candidates",
    words: "Shot 1: your exact motion words are proposed; they are not saved." });
  assert.deepEqual(claims(proposed), [["proposed", "Shot 1: your exact motion words are proposed; they are not saved."]]);
});

/* ── refusals: the family's writes outside the records sha ──────────────────────────────────────────────────────── */

test("refusals: equal records and writes say nothing was saved; a created location, a changed project or an unread component could not be confirmed", async () => {
  const project = await store.createProject({ name: `Outcome refusal ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const snapshot = reading(project.id);
  const refusal = (kind, before, after) => claims(directorOwnedRefusalOutcome({ projectId: project.id, turn, kind, pressesWritten: [],
    before: { project, snapshot, writes: before }, after: { project: after.project ?? project, snapshot, writes: after.writes } }));
  /* Locations: the library marker is the family's write; a real createLocation moves it (the partial write before a failed draft link). */
  const libraryBefore = await directorCommandWrites("location", { projectId: project.id, project, snapshot });
  assert.deepEqual(refusal("create-location", libraryBefore, { writes: await directorCommandWrites("location", { projectId: project.id, project, snapshot }) }),
    [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  await createLocation({ name: `Outcome place ${randomUUID().slice(0, 8)}`, description: "A jetty." });
  assert.deepEqual(refusal("create-location", libraryBefore, { writes: await directorCommandWrites("location", { projectId: project.id, project, snapshot }) }),
    [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
  /* The project record (a cut, the Board, the asset cards) outside the records sha. */
  const changed = { ...project, aspect: "9:16" };
  assert.deepEqual(refusal("export-exact-cut", { project }, { project: changed, writes: { project: changed } }), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
  assert.deepEqual(refusal("export-exact-cut", { project }, { writes: { project } }), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  /* Runs: a Run admitted and refused leaves the project's ledger rows changed. */
  assert.deepEqual(refusal("render-authorized-still", { project, runs: [] }, { writes: { project, runs: [{ id: "r1", status: "failed", updatedAt: "x" }] } }), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
  assert.deepEqual(refusal("render-authorized-still", { project, runs: null }, { writes: { project, runs: null } }), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]], "unread is never nothing");
  /* A literal motion preview issues into a store no read covers: never nothing once its owner ran. */
  assert.deepEqual(refusal("preview-literal-motion", { project }, { writes: { project } }), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
  for (const kind of ["record-clip-verdict", "export-exact-cut", "save-still-direction", "approve-build-board-production", "configure-film-intake", "adopt-character-reference",
    "save-motion-candidate", "make-asset-official", "authorize-proofs", "create-location", "create-film"]) assert.ok(DIRECTOR_COMMAND_WRITES[directorCommandFamily(kind)], kind);
});

test("the Recorded line repeats nothing a server confirmation already says, and never hides what it does not", () => {
  const outcome = { version: 1, changed: true, evidence: [], unsupported: [], statements: [{ claim: "current", text: "Shot 1's exact motion instruction is saved.", evidence: [], subject: {} }] };
  assert.equal(directorTurnOutcomeLines(outcome, null, "Shot 1's exact motion instruction is saved. Next, review a bounded test.").recorded, "Recorded · confirmed in the records");
  assert.equal(directorTurnOutcomeLines(outcome, null, "Something else.").recorded, "Recorded: Shot 1's exact motion instruction is saved.");
  assert.equal(directorTurnOutcomeLines(outcome, "model", "Shot 1's exact motion instruction is saved.").recorded, "Recorded: Shot 1's exact motion instruction is saved.",
    "model-written text never stands in for the record");
});
