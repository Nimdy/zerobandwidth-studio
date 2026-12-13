/**
 * THE CAPTURED AWARENESS AS EVIDENCE, AND THE RECORDS ANSWERS THAT CITE IT (#290 P2; docs/DIRECTOR_FOUNDATION.md
 * "P2 awareness → evidence mapping").
 *
 * The projection (`directorAwarenessEvidence`) is pure: each mapping row keeps the owner's own standing, origin, actor,
 * revision and sha, and an absent sha stays null. A records answer cites, per answered aspect, exactly the items that
 * aspect read (`directorAnswerEvidence`), with the model offline; the settling re-read cites the re-read records; a
 * withheld answer cites none. On the live evaluation's own 40-Shot test Film (`director-test-film-fixture.mjs`) and
 * isolated store data (tests/setup.mjs). No model is reachable here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const { testFilm } = await import("./director-test-film-fixture.mjs");
const { buildDirectorAwareness } = await import("@/lib/director/awareness");
const view = await import("@/lib/director/evidence-view");
const { directorAwarenessEvidence, directorAnswerEvidence, directorEvidenceRefIds, directorReadingEvidenceLines, DIRECTOR_AWARENESS_ENTITY: E, DIRECTOR_ANSWER_EVIDENCE_MAX } = view;
const { decodeEvidenceItem, evidenceSupports } = await import("@/lib/studio/kernel/evidence");
const { answerDirectorConversation, settleDirectorAnswer } = await import("@/lib/director/conversation-server");
const { readDirectorFilmStep } = await import("@/lib/director/film-step-server");
const { readDirectorStateRetrieval } = await import("@/lib/director/project-conversation-server");
const { DIRECTOR_PROJECT_JOBS_UNREAD } = await import("@/lib/director/project-facts");
const { directorRecordsAnswer } = await import("@/lib/director/records-answer");

const READ_AT = "2026-11-27T09:14:07.512Z";
const hex = (text) => createHash("sha256").update(text).digest("hex");
const machine = (fields = {}) => ({ readAt: READ_AT, ledger: { active: 0, thisProject: 0, otherProjects: 0, kinds: [] },
  planning: { queued: 0, running: 0, thisProject: 0, otherProjects: 0 }, holds: [], planner: { workInFlight: false, stopping: false }, error: null, ...fields });
const UNREADABLE = machine({ error: "This machine's job ledger could not be read." });

const hardware = { profileId: "dgx-spark", profileSource: "env", arch: "aarch64", memoryModel: "unified", physicalCapacityBytes: 130661003264,
  observedAt: READ_AT, modelListingReadable: true, memoryPolicy: "studio", memorySwitch: null, packages: [], admission: "not-requested", error: null };
/** The state retrieval read again from a changed reading, through its real owner, as the fixture reads it. */
const retrievalOf = (project, production) => readDirectorStateRetrieval(project, production, {
  identify: async (ref) => ({ sha256: hex(`${ref.subfolder}/${ref.filename}`), byteLength: 2048 }), receipt: () => { throw new Error("no Run"); },
  manualClipReview: () => null, jobs: () => ({ jobs: [], error: null }), planningJobs: () => ({ jobs: [], error: null }), hardware: async () => hardware, productionAuthorizations: async () => [] });

/**
 * The test Film with records behind every mapping row: Film notes v1 superseded, v2 set aside, v3 accepted by the artist
 * and v4 a model draft; the look accepted by a simulated filmmaker; story draft 1 adopted by the artist's own turn and
 * draft 2 waiting (model-titled); the retrieval read again from those records.
 */
async function richFilm({ notesAccepted = 3 } = {}) {
  const film = await testFilm(), projectId = film.project.id;
  const notes = (version, status) => ({ id: `notes-${version}`, projectId, kind: "film.notes", key: "", version, schemaVersion: 1, passVersion: "film-notes@1", inputs: {},
    inputsSha: "a".repeat(64), content: { version }, contentSha: hex(`notes-${version}`), findings: [], metrics: {}, origin: "brain", model: null, roomPassId: null,
    planningJobId: null, status, locked: false, decidedBy: status === "accepted" ? "artist" : null, decisionId: null, createdAt: READ_AT, decidedAt: status === "accepted" ? READ_AT : null, stale: false });
  const statusOf = (version) => version === notesAccepted ? "accepted" : version > notesAccepted ? "draft" : version === 2 ? "rejected" : "superseded";
  const look = { ...notes(1, "accepted"), id: "look-1", kind: "film.look", decidedBy: "agent", contentSha: hex("look-1") };
  const binding = (revision) => ({ projectId, messageId: `story-msg-${revision}`, revision, contentSha: hex(`story-${revision}`), sourceSha: hex("story-source") });
  const content = (title) => ({ title, outline: `${title}: she crosses the jetty at dawn.`, characters: [], locations: [] });
  const adopted = { binding: binding(1), content: content("First Light"), roomPassId: null }, waiting = { binding: binding(2), content: content("Second Light"), roomPassId: null };
  const story = { sourceSha: hex("story-source"), proposal: waiting, adoption: { kind: "adopt", proposalMessageId: "story-msg-1", contentSha: hex("story-1"), sourceSha: hex("story-source"), planningJobId: null },
    adoptedProposal: adopted, stale: false };
  const messages = [
    { id: "story-msg-1", role: "assistant", text: "Story draft 1.", shotId: null, shotLabel: null, ts: READ_AT, conversation: { kind: "reply", source: "advisor", story: adopted } },
    { id: "artist-adopt-1", role: "user", text: "Adopt draft 1.", shotId: null, shotLabel: null, ts: READ_AT, conversation: { kind: "reply", source: "artist" } },
    { id: "story-msg-2", role: "assistant", text: "Story draft 2.", shotId: null, shotLabel: null, ts: READ_AT, conversation: { kind: "reply", source: "advisor", story: waiting } },
  ];
  const project = { ...film.project, directorStoryAdoption: { version: 1, proposalMessageId: "story-msg-1", contentSha: hex("story-1"), sourceSha: hex("story-source"),
    userMessageId: "artist-adopt-1", requestId: "adopt-1", adoptedAt: READ_AT, planningJobId: null } };
  const versions = Array.from({ length: Math.max(4, notesAccepted) }, (_, at) => notes(at + 1, statusOf(at + 1)));
  const state = { ...film.production.state, artifacts: [...versions, look], story };
  const production = { ...film.production, messages, state: { ...state, retrieval: await retrievalOf(project, { ...film.production, messages, state }) } };
  return { ...film, project, production, messages };
}
const contractOf = (film, fields = {}) => buildDirectorAwareness({ project: film.project, snapshot: film.production, message: "Which Film Notes version is accepted?",
  history: film.messages ?? [], machine: machine(), hardwareProfileId: "dgx-spark", ...fields });
const captured = (film) => ({ snapshot: film.production, messages: film.messages, adoption: film.project.directorStoryAdoption });
const find = (items, kind, id, version) => items.filter(row => row.entity.kind === kind && (id === undefined || row.entity.id === id) && (version === undefined || row.entity.version === version));
const one = (items, kind, id, version, itemKind) => {
  const rows = find(items, kind, id, version).filter(row => !itemKind || row.kind === itemKind);
  assert.equal(rows.length, 1, `exactly one ${itemKind ?? ""} ${kind} ${id ?? ""}@${version ?? "any"}: ${JSON.stringify(rows.map(row => row.id))}`);
  return rows[0];
};

/* ── the projection: one row at a time ───────────────────────────────────────────────────────────────────────────── */

test("planning versions keep who decided, who wrote, which is current and which replaced, with the owner's sha or none", async () => {
  const film = await richFilm(), a = contractOf(film), items = directorAwarenessEvidence(a, captured(film));
  for (const row of items) assert.deepEqual(decodeEvidenceItem(JSON.parse(JSON.stringify(row))), { ok: true, item: row }, `${row.id} decodes strictly`);
  const accepted = one(items, E.planning, "film-notes:", 3, "decision");
  assert.deepEqual([accepted.standing, accepted.origin, accepted.actor, accepted.source.owner, accepted.source.revision, accepted.source.sha256],
    ["current", "human", "artist", "planning_artifacts", 3, hex("notes-3")]);
  assert.ok(evidenceSupports("accepted", items, view.directorEvidenceScope(film.project.id), { kind: E.planning, id: "film-notes:", version: 3 }).ok);
  const look = one(items, E.planning, "film-look:", 1, "decision");
  assert.deepEqual([look.origin, look.actor], ["system", "agent"], "a simulated filmmaker's accept is the system's, with its actor");
  assert.equal(evidenceSupports("accepted", [look], view.directorEvidenceScope(film.project.id)).ok, false, "and supports no artist acceptance");
  const draft = one(items, E.planning, "film-notes:", 4, "proposal");
  assert.deepEqual([draft.standing, draft.origin, draft.source.sha256], ["current", "model", hex("notes-4")]);
  for (const version of [1, 2]) {
    const earlier = one(items, E.planning, "film-notes:", version);
    assert.deepEqual([earlier.kind, earlier.standing, earlier.source.sha256], ["state", "superseded", null], `v${version}: history, and the awareness kept no sha for it, so none`);
  }
  assert.equal(find(items, E.planning, "film-notes:", 1).some(row => row.kind === "decision"), false, "a replaced version is never a current decision");
});

test("the story's adoption is the artist's only by the adopting turn's own record; the waiting draft titled by the model is the model's", async () => {
  const film = await richFilm(), a = contractOf(film);
  const items = directorAwarenessEvidence(a, captured(film));
  const adopted = one(items, E.story, "story", 1, "decision");
  assert.deepEqual([adopted.standing, adopted.origin, adopted.actor, adopted.source.owner, adopted.source.ref, adopted.source.sha256],
    ["current", "human", "artist", "story:adoption", "story-msg-1", hex("story-1")]);
  const waiting = one(items, E.story, "story", 2, "proposal");
  assert.deepEqual([waiting.standing, waiting.origin, waiting.actor], ["current", "model", null]);
  /* NEVER MANUFACTURED: without the adopting turn's record, or with a simulated filmmaker's, it is not the artist's. */
  const bare = one(directorAwarenessEvidence(a), E.story, "story", 1, "decision");
  assert.deepEqual([bare.origin, bare.actor], ["system", null], "no adopting turn read: who adopted is not recorded");
  const agentMessages = film.messages.map(row => row.id === "artist-adopt-1" ? { ...row, conversation: { kind: "reply", source: "agent" } } : row);
  const byAgent = one(directorAwarenessEvidence(a, { ...captured(film), messages: agentMessages }), E.story, "story", 1, "decision");
  assert.deepEqual([byAgent.origin, byAgent.actor], ["system", "agent"]);
  const otherMarker = one(directorAwarenessEvidence(a, { ...captured(film), adoption: { proposalMessageId: "story-msg-9", userMessageId: "artist-adopt-1" } }), E.story, "story", 1, "decision");
  assert.equal(otherMarker.origin, "system", "a marker for another draft names no one");
});

test("an unread machine or unread jobs is unread, never idle; a clean read says what it read, each with its own read time", async () => {
  const film = await richFilm(), scope = view.directorEvidenceScope(film.project.id);
  for (const reading of [null, UNREADABLE]) {
    const items = directorAwarenessEvidence(contractOf(film, { machine: reading }), captured(film));
    const row = one(items, E.machine, "ledger");
    assert.equal(row.standing, "unread");
    assert.ok(!("idle" in row.payload) && !("active" in row.payload), "an unread machine carries no counts and no idle");
    assert.equal(evidenceSupports("current", items, scope, { kind: E.machine, id: "ledger" }).ok, false);
    assert.ok(evidenceSupports("unknown", items, scope, { kind: E.machine, id: "ledger" }).ok);
  }
  const clean = one(directorAwarenessEvidence(contractOf(film), captured(film)), E.machine, "ledger");
  assert.deepEqual([clean.standing, clean.payload.idle, clean.readAt], ["current", true, READ_AT]);
  const unread = { ...film, production: { ...film.production, state: { ...film.production.state, retrieval: { ...film.production.state.retrieval, jobsRead: false, jobs: [] } } } };
  const jobs = one(directorAwarenessEvidence(contractOf(unread), captured(unread)), E.projectJobs, film.project.id);
  assert.equal(jobs.standing, "unread");
  assert.ok(!("idle" in jobs.payload), "unread jobs are never this film's idle");
  assert.equal(find(directorAwarenessEvidence(contractOf(unread), captured(unread)), E.job).length, 0, "and name no job");
});

test("this film's jobs are cited by their run ids when the reading holds them; the overlapping machine count is a different time, not a conflict", async () => {
  const film = await richFilm(), shots = film.project.shots;
  const jobs = [{ runId: "run-1", shotId: shots[0].id, kind: "workflow-package", stage: "keyframe", status: "running", stopRequested: false, startedAt: READ_AT, updatedAt: READ_AT, error: null },
    { runId: "plan-7", shotId: null, kind: "planning", stage: "film-notes", status: "queued", stopRequested: false, startedAt: null, updatedAt: READ_AT, error: null }];
  const busy = { ...film, production: { ...film.production, state: { ...film.production.state, retrieval: { ...film.production.state.retrieval, jobs, jobsRead: true } } } };
  /* The machine, read at another moment, says this film had nothing: kept as its own reading, never resolved or merged. */
  const items = directorAwarenessEvidence(contractOf(busy, { machine: machine({ readAt: "2026-11-27T09:14:09.000Z" }) }), captured(busy));
  assert.deepEqual(one(items, E.job, "run-1").payload, { status: "running", kind: "workflow-package", stage: "keyframe", shot: 1, stopRequested: false });
  assert.equal(one(items, E.job, "plan-7").source.owner, "planning_jobs");
  assert.equal(one(items, E.projectJobs, film.project.id).payload.idle, false);
  assert.equal(one(items, E.machine, "ledger").payload.thisProject, 0);
  assert.ok(items.every(row => row.standing !== "conflicting"), "different read times are not a contradiction (§4.3)");
  /* A snapshot that is not the contract's own reading is never read for identities. */
  const other = await richFilm();
  const foreign = { ...other.production, state: { ...other.production.state, retrieval: { ...other.production.state.retrieval, projectId: "another-project", jobs, jobsRead: true } } };
  assert.equal(find(directorAwarenessEvidence(contractOf(film), { snapshot: foreign }), E.job).length, 0, "another project's reading names no job here");
});

test("the projection is deterministic and scoped to its own project: two films with the same name never share an item", async () => {
  const film = await richFilm(), twinId = "twin-of-the-test-film", state = film.production.state;
  /* The same film, name and records under another project id: its own reading, so its contract holds the same rows. */
  const twin = { ...film, project: { ...film.project, id: twinId }, production: { ...film.production, state: { ...state,
    artifacts: state.artifacts.map(row => ({ ...row, projectId: twinId })), retrieval: { ...state.retrieval, projectId: twinId } } } };
  const a = contractOf(film), b = contractOf(twin);
  assert.equal(b.fields.accepted.planning.length, a.fields.accepted.planning.length, "precondition: the twin holds the same decisions");
  assert.deepEqual(directorAwarenessEvidence(a, captured(film)), directorAwarenessEvidence(a, captured(film)), "the same contract, the same items");
  const mine = directorAwarenessEvidence(a, captured(film)), theirs = directorAwarenessEvidence(b, captured(twin));
  assert.ok(find(theirs, E.planning, "film-notes:").length > 0, "precondition: the twin's items name the same entities");
  assert.ok(mine.every(row => row.scope.containerId === film.project.id) && theirs.every(row => row.scope.containerId === "twin-of-the-test-film"));
  assert.equal(new Set(mine.map(row => row.id)).size, mine.length, "ids are unique");
  assert.ok(!theirs.some(row => mine.some(other => other.id === row.id)), "no id is shared across projects");
  /* An answer cites only its own project's items, whatever it is handed. */
  const cited = directorAnswerEvidence(a, [...theirs, ...mine], [{ aspect: "versions", uses: [{ kind: E.planning, id: "film-notes:" }] }]);
  assert.ok(cited.refs.length > 0);
  assert.equal(cited.scope.containerId, film.project.id);
  assert.ok(directorEvidenceRefIds(cited).every(id => mine.some(row => row.id === id)), "every cited id is this project's");
  assert.equal(directorAnswerEvidence(a, theirs, [{ aspect: "versions", uses: [{ kind: E.planning, id: "film-notes:" }] }]).refs.length, 0, "another project's items are never cited");
});

test("the remaining rows: verdicts, board, media, saved instructions, the film, its cut and step, catalogues, and what was not read", async () => {
  const film = await richFilm(), a = contractOf(film, { machine: null }), items = directorAwarenessEvidence(a, captured(film));
  const verdicts = one(items, E.verdicts, film.project.id);
  assert.deepEqual([verdicts.kind, verdicts.origin, verdicts.actor], ["state", "system", null], "no verdict recorded: no decision is cited");
  const stills = one(items, E.media, "stills");
  assert.deepEqual([stills.standing, stills.payload.made, stills.payload.unbound], ["current", 40, 40], "40 uploaded stills, none bound to a Run");
  assert.equal(one(items, E.instructions, "still-directions").kind, "state", "a saved instruction is the project's state, not an artist decision the contract cannot attribute");
  assert.equal(one(items, E.pixels, film.project.id).standing, "unverified", "pictures are never an observation from metadata");
  assert.ok(items.every(row => row.kind !== "observation"), "no observation evidence is made from the awareness");
  const project = one(items, E.film, film.project.id);
  assert.deepEqual([project.payload.shots, project.payload.targetSeconds], [40, 180]);
  assert.equal(one(items, E.brief, film.project.id).origin, "system", "who typed the brief is not recorded: never the artist's own record");
  assert.ok(find(items, E.catalogue).length >= 4 && find(items, E.catalogue).every(row => row.standing === "current" && row.payload.host === "dgx-spark"));
  const step = one(items, E.step, film.project.id);
  assert.deepEqual([step.standing, step.source.owner, step.payload.from], ["current", "production:next", "production"], "the step from the owner the contract read it from");
  const notRead = find(items, E.reading).map(row => [row.entity.id, row.standing]);
  assert.ok(notRead.some(([what, standing]) => what === "the planner" && standing === "unread"), "what was not read is named");
  assert.ok(!notRead.some(([what]) => what === "the machine"), "the machine is its own item, not repeated");
  assert.equal(one(items, E.machine, "ledger").standing, "unread");
  const missing = find(items, E.planning, "film-design-style:");
  assert.deepEqual(missing.map(row => row.standing), ["missing"], "a key the stage table lists with no version: read, and none");
});

/* ── the consumer: a records answer cites what its aspects used, and nothing else ────────────────────────────────── */

const filmStepDeps = { listCharacters: async () => [], staleSketchPanelIds: async () => [], planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null };
/** Model OFFLINE: health says no, and any brain, pass or network call fails the test. */
const offline = (film, reading = machine()) => ({ health: async () => false, contextTokens: async () => { throw new Error("no tokenizer"); }, countTokens: async () => { throw new Error("no tokenizer"); },
  listCharacters: async () => [], staleSketchPanelIds: async () => [], listLocations: async () => [],
  planningTable: async () => ({ body: { stages: film.production.state.planningStages } }), planningBuild: async () => ({ outcome: "missing" }),
  filmStep: (project, snapshot) => readDirectorFilmStep(project, snapshot, filmStepDeps), selectModel: async () => null,
  machine: () => reading, recordAwareness: () => {},
  brain: async () => { throw new Error("the model is offline"); }, startPass: () => { throw new Error("the model is offline"); } });
const ask = (film, text, deps = offline(film)) => answerDirectorConversation({ project: film.project, production: film.production, productionSummary: "", focusShot: null,
  text, fieldSummary: "", turns: film.messages.map(row => ({ role: row.role, text: row.text })), history: film.messages }, deps);
const cited = (answer) => directorEvidenceRefIds(answer.reading.evidence).map(id => id.replace(/^ev1:studio-film\/[^/]+\//, ""));

test("“Which Film Notes version is accepted?”, model offline: the answer cites the Film notes records it used, by version, origin and sha, and nothing else", async () => {
  const film = await richFilm(), answer = await ask(film, "Which Film Notes version is accepted?");
  assert.equal(answer.source, "facts");
  assert.equal(answer.reading.modelInvoked, false);
  assert.match(answer.text, /Film notes: version 3 is accepted/);
  const evidence = answer.reading.evidence;
  assert.equal(evidence.awareness, answer.reading.awareness.sha256, "bound to the contract the turn recorded");
  assert.deepEqual(evidence.aspects.map(row => row.aspect), ["versions"]);
  assert.ok(evidence.refs.every(row => row.entity.kind === E.planning && row.entity.id === "film-notes:"), `only Film notes: ${JSON.stringify(cited(answer))}`);
  assert.deepEqual(evidence.refs.map(row => [row.entity.version, row.kind, row.standing, row.origin, row.actor, row.source.sha256]), [
    [3, "decision", "current", "human", "artist", hex("notes-3")], [4, "proposal", "current", "model", null, hex("notes-4")],
    [2, "state", "superseded", "system", null, null], [1, "state", "superseded", "system", null, null]]);
  assert.deepEqual(evidence.aspects[0], { aspect: "versions", refs: [0, 1, 2, 3], omitted: 0, uncovered: 0, unread: false });
  const words = directorReadingEvidenceLines(evidence);
  assert.equal(words[0].aspect, "Versions and decisions");
  assert.deepEqual(words[0].lines.map(row => row.label), ["Film notes version 3 · accepted, by you", "Film notes version 4 · draft, not accepted, written by the Director's model",
    "Film notes version 2 · replaced", "Film notes version 1 · replaced"]);
  assert.match(words[0].lines[3].source, /planning_artifacts film-notes:@1 · no sha recorded/, "an absent sha is said, never invented");
});

test("“Which story version is adopted?” cites the adoption by the artist's turn and the waiting draft, and no planning record", async () => {
  const film = await richFilm(), answer = await ask(film, "Which story version is adopted?");
  assert.equal(answer.source, "facts");
  assert.match(answer.text, /Draft 1 \(“First Light”\) is the adopted story/);
  const refs = answer.reading.evidence.refs;
  assert.ok(refs.every(row => row.entity.kind === E.story || row.entity.kind === E.storyHistory), JSON.stringify(cited(answer)));
  assert.deepEqual(refs.filter(row => row.entity.kind === E.story).map(row => [row.entity.version, row.kind, row.origin, row.actor]),
    [[1, "decision", "human", "artist"], [2, "proposal", "model", null]]);
});

test("“What is running?”: the film's jobs by run id; an unread ledger is said in its owner's sentence and cited unread, never as idle", async () => {
  const film = await richFilm(), shots = film.project.shots;
  const jobs = [{ runId: "run-1", shotId: shots[0].id, kind: "workflow-package", stage: "keyframe", status: "running", stopRequested: false, startedAt: READ_AT, updatedAt: READ_AT, error: null }];
  const busy = { ...film, production: { ...film.production, state: { ...film.production.state, retrieval: { ...film.production.state.retrieval, jobs, jobsRead: true } } } };
  const answer = await ask(busy, "Is anything running or queued for this film right now?");
  assert.match(answer.text, /Shot 1's still render is running/);
  assert.deepEqual(answer.reading.evidence.refs.map(row => [row.entity.kind, row.entity.id, row.standing]), [[E.projectJobs, film.project.id, "current"], [E.job, "run-1", "current"]],
    "this film's jobs only: the machine said nothing here, so it is not cited");
  const elsewhere = await ask(busy, "Is anything running or queued for this film right now?", offline(busy, machine({ ledger: { active: 2, thisProject: 0, otherProjects: 2, kinds: [] } })));
  assert.ok(elsewhere.reading.evidence.refs.some(row => row.entity.kind === E.machine && row.standing === "current"), "the machine is cited when the answer says what it read");

  const unread = { ...film, production: { ...film.production, state: { ...film.production.state, retrieval: { ...film.production.state.retrieval, jobs: [], jobsRead: false } } } };
  const blind = await ask(unread, "Is anything running or queued for this film right now?", offline(unread, UNREADABLE));
  assert.equal(blind.source, "facts");
  assert.doesNotMatch(blind.text, /Nothing of this film's is running/, "an unread ledger is never said to be idle");
  assert.equal(blind.text.split(DIRECTOR_PROJECT_JOBS_UNREAD).length - 1, 1, "its owner's sentence, once");
  assert.deepEqual(blind.reading.provenance.aspects, { asked: ["running"], answered: [], declined: null, unread: ["running"] });
  assert.deepEqual(blind.reading.evidence.aspects, [{ aspect: "running", refs: [0], omitted: 0, uncovered: 0, unread: true }]);
  assert.deepEqual(blind.reading.evidence.refs.map(row => [row.entity.kind, row.standing]), [[E.projectJobs, "unread"]]);
  assert.match(directorReadingEvidenceLines(blind.reading.evidence)[0].note, /not read this turn/);
});

test("a records question that asks no aspect, and a model answer, carry no evidence: nothing is attached that the answer did not use", async () => {
  const film = await richFilm();
  const plain = await ask(film, "What is the target length of this film?");
  assert.equal(plain.source, "facts");
  assert.equal(plain.reading.evidence, undefined);
  const records = directorRecordsAnswer({ text: "Which Film Notes version is accepted?", request: { topics: ["acceptance"], letter: null, latest: false, historical: false },
    awareness: contractOf(film), facts: (await import("@/lib/director/project-facts")).readDirectorFacts(film.project, film.production), filmStep: null, history: film.messages, recorded: null });
  assert.deepEqual(records.evidence, [{ aspect: "versions", uses: [{ kind: E.planning, id: "film-notes:" }] }], "the versions aspect names the one key it answered");
});

test("replaced versions beyond the six the contract lists are counted as read but not cited, never dropped silently", async () => {
  const film = await richFilm({ notesAccepted: 8 }), answer = await ask(film, "Which Film Notes version is accepted?");
  assert.match(answer.text, /version 8 is accepted/);
  const evidence = answer.reading.evidence, versions = evidence.refs.filter(row => row.standing === "superseded").map(row => row.entity.version);
  assert.deepEqual(versions, [7, 6, 5, 4, 3, 2], "the newest six replaced versions");
  assert.equal(evidence.aspects[0].uncovered, 1, "version 1 was read by the answer and is not in the contract");
  assert.match(directorReadingEvidenceLines(evidence)[0].note, /1 record it read is not in this turn's captured state/);
});

/* ── freshness: the settled answer cites what it was settled from ────────────────────────────────────────────────── */

test("a records answer read again because the records changed cites the re-read records; a withheld one cites none", async () => {
  const before = await richFilm(), after = await richFilm({ notesAccepted: 5 });
  assert.notEqual(before.production.state.retrieval.recordsSha, after.production.state.retrieval.recordsSha, "precondition: the records changed");
  const input = { project: before.project, production: before.production, productionSummary: "", focusShot: null, text: "Which Film Notes version is accepted?", fieldSummary: "",
    turns: before.messages.map(row => ({ role: row.role, text: row.text })), history: before.messages };
  const answer = await answerDirectorConversation(input, offline(before));
  assert.ok(answer.reading.evidence.refs.some(row => row.entity.version === 3 && row.kind === "decision"), "precondition: version 3 was accepted when asked");
  const settled = await settleDirectorAnswer({ answer, input, current: { project: after.project, reading: after.production } }, offline(after));
  assert.equal(settled.settled, "re-read");
  assert.match(settled.answer.text, /version 5 is accepted/);
  const evidence = settled.answer.reading.evidence;
  assert.equal(evidence.awareness, settled.answer.reading.awareness.sha256, "bound to the re-read contract");
  assert.equal(evidence.awareness, settled.answer.awareness.sha256);
  assert.notEqual(evidence.awareness, answer.reading.evidence.awareness);
  assert.deepEqual(evidence.refs.filter(row => row.kind === "decision").map(row => [row.entity.version, row.standing]), [[5, "current"]], "the re-read acceptance, not the earlier one");
  assert.ok(evidence.refs.some(row => row.entity.version === 3 && row.standing === "superseded"), "the earlier acceptance is cited as replaced");
  const withheld = await settleDirectorAnswer({ answer, input, current: { project: null, reading: null } }, offline(after));
  assert.equal(withheld.settled, "withheld");
  assert.equal(withheld.answer.reading.evidence, undefined, "a withheld answer cites none of the records it no longer shows");
});

/* ── bounds and overhead ─────────────────────────────────────────────────────────────────────────────────────────── */

test("bounded: at most the cap per answer, the rest counted; the projection's cost on the 40-Shot Film is measured", async context => {
  const film = await richFilm(), a = contractOf(film);
  const items = directorAwarenessEvidence(a, captured(film));
  const many = directorAnswerEvidence(a, items, [{ aspect: "steps", uses: items.map(row => ({ kind: row.entity.kind, id: row.entity.id })) }]);
  assert.equal(many.refs.length, DIRECTOR_ANSWER_EVIDENCE_MAX);
  assert.equal(many.aspects[0].omitted, new Set(items).size - DIRECTOR_ANSWER_EVIDENCE_MAX, "what the bound left out is counted");
  const bytes = Buffer.byteLength(JSON.stringify(many));
  assert.ok(bytes <= 4096, `a full answer's evidence is ${bytes} bytes, within 4 KiB`);
  const times = [], answerTimes = [];
  for (let at = 0; at < 300; at++) {
    const started = performance.now();
    const projected = directorAwarenessEvidence(a, captured(film));
    const middle = performance.now();
    directorAnswerEvidence(a, projected, [{ aspect: "versions", uses: [{ kind: E.planning, id: "film-notes:" }] }]);
    times.push(performance.now() - started); answerTimes.push(performance.now() - middle);
  }
  const p = (rows, q) => [...rows].sort((x, y) => x - y)[Math.floor(rows.length * q)];
  const versions = await ask(film, "Which Film Notes version is accepted?");
  const typical = Buffer.byteLength(JSON.stringify(versions.reading.evidence));
  context.diagnostic(`P2-OVERHEAD items=${items.length} itemsBytes=${Buffer.byteLength(JSON.stringify(items))} projection+select ms: cold=${times[0].toFixed(3)} p50=${p(times, 0.5).toFixed(3)} p95=${p(times, 0.95).toFixed(3)} max=${Math.max(...times).toFixed(3)}; select-only p95=${p(answerTimes, 0.95).toFixed(3)}; bytes: full-cap=${bytes} versions-answer=${typical}`);
  assert.ok(p(times, 0.95) < 50, "p95 within the 50 ms budget");
});
