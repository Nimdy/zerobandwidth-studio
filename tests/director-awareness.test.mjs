/**
 * DIRECTOR AWARENESS v1 (grounded-context milestone, unit 1, 2026-11-25): what a Director turn knew, recorded whole,
 * with no change to what any model reads.
 *
 * On the live evaluation's own test Film (`director-test-film-fixture.mjs`: a brief saying about 30 seconds, six shots
 * and two places; records holding 40 Shots, a 180-second target, 40 uploaded stills and no clip) and on isolated store
 * data (tests/setup.mjs). Five things are held here:
 *
 *   1. the contract: eleven fields in order, each with its standing and its sources, bound to the turn's stateSourceSha,
 *      stored once under its sha; every conversation answer's reading and its Room Pass carry only that binding, and
 *      the brief, the treatment and the catalogues are references the audit read expands;
 *   2. intent is never state: the artist's words and brief are only in `request`, marked intent, and the film's numbers
 *      are the records', never the brief's;
 *   3. model inference is never a field: an earlier Director reply, its reading and a story's reasoning never reach it;
 *   4. a film's idle is never the machine's: the machine line is said only from a whole-machine reading, stamped;
 *   5. the prompt bytes are main's: six recorded cells produce, byte for byte, the messages main (ea4334b) sent.
 *
 * No model is called; the Room Pass is a capture.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const { testFilm, TEST_FILM_BRIEF, TEST_FILM_PROBES } = await import("./director-test-film-fixture.mjs");
const { directorPromptCells, DIRECTOR_PROMPT_CELL_IDS } = await import("./director-awareness-prompt-cells.mjs");
const aw = await import("@/lib/director/awareness");
const { readDirectorAwarenessMachine } = await import("@/lib/director/awareness-machine-server");
const { readDirectorAwarenessRecord, recordDirectorAwareness } = await import("@/lib/director/awareness-store-server");
const { storyboardBoardContentSha256 } = await import("@/lib/projects/board-approval");
const { answerDirectorConversation, settleDirectorAnswer } = await import("@/lib/director/conversation-server");
const store = await import("@/lib/projects/store");
const planningJobs = await import("@/lib/projects/planning/job-store");
const { readDirectorConversation } = await import("@/lib/director/project-conversation-server");
const { readDirectorFilmStep } = await import("@/lib/director/film-step-server");

const { buildDirectorAwareness, directorAwarenessSentence, directorAwarenessSentences, directorAwarenessOf, directorNumberWords, expandDirectorAwareness,
  directorAwarenessBinding, directorAwarenessBindingOf, directorAwarenessSha, DIRECTOR_AWARENESS_FIELDS, DIRECTOR_AWARENESS_STANDING, DIRECTOR_AWARENESS_VERSION } = aw;
/** The contract's sentences with its references expanded, as the audit read gives them. */
const sentencesOf = (a, project) => directorAwarenessSentences(a, expandDirectorAwareness(a, { project }));

/**
 * THE PROMPTS MAIN SENT, CELL BY CELL: sha-256 over the JSON of the messages each cell's model call was given, produced
 * by `directorPromptCells()` on origin/main ea4334b (deploy 203) on the Spark, twice, identical both times. This unit
 * changes no prompt, so this branch must produce the same bytes. A later commit that MEANS to change the pack re-pins
 * these by running the same cells on its own parent, never by copying its own output.
 */
/*
 * RE-BASELINED ONCE, DELIBERATELY (r12, 2026-11-29). The general instruction "Do not claim to have edited, accepted, queued
 * or generated anything." became "Do not claim or promise to edit, accept, queue or generate anything." (live-229 and
 * live-230: the 35B promised "I will update the Film Notes accordingly"). Both prompts of all six cells were dumped and
 * compared: replacing that one sentence in main's bytes gives the new bytes exactly, in each of the five general cells
 * (first-conversation does not carry it and is unchanged). Main's ea4334b hashes before it: greet 9eae88d9…, warm-window
 * bb751bb5…, continuity 2bc38bde…, focus 40c0e7d8…, clips-views 9bc0972d…. Everything else this test pins still holds.
 */
/*
 * RE-BASELINED, DELIBERATELY (2026-12-01, the owner's production turns). The general path had offered "Would you like me
 * to queue this re-animation now?", so its two no-action sentences gained "or offer": "Do not claim, promise or offer to
 * edit, accept, queue or generate anything." and "…queued or fixed anything, or offer to." All six cells were dumped on
 * the Spark: putting the old words back in the new bytes gives the pinned bytes exactly in all five general cells (greet
 * bd5a6bb8…, warm-window 5bf4be4c…, continuity d131c9ed…, focus 5f207d9d…, clips-views 6c616d84…); first-conversation
 * does not carry them and is unchanged. (A whole added sentence was tried first and left out the selected Shot and two
 * lines of the Shots at a glance in the tight packs, so it was not kept.)
 */
/*
 * RE-BASELINED, DELIBERATELY (2026-12-04). The catalogue names every operation when asked outright, and gained the Look
 * step's two presses: ", continue from look, new looks". All six cells were dumped on the Spark: without those words the new
 * bytes are the pinned ones exactly (greet de7cd71a…, clips-views 27e98a00…); the other four do not list names and are unchanged.
 */
/*
 * RE-BASELINED, DELIBERATELY (2026-12-10, the owner: "wire it into the director chat"). Shooting shots as one take became a
 * Director operation in the production family, so the catalogue's list by name gained ", shoot shots as one take" after
 * "correct clip review attribution". All six cells were dumped on the Spark: removing those words from the new bytes gives
 * the pinned ones exactly (greet 7f102b16…, clips-views 1c63dbda…); the other four do not list names and are unchanged.
 */
const MAIN_EA4334B_PROMPT_SHA256 = Object.freeze({
  "general-greet": "269c2636858dde2ff5ead3082b903e22a86bb2784df86d44bbe92309987ae598",
  "general-warm-window": "fdcc287ad54c6f7dd044b0e18a18431fed9295bdd8e16cf0d221f405ca9e4271",
  "general-continuity": "5c91e22c5b6dab4fc88b8a08e7c9e9a0d380bb77baae2806ad725d9e06c9c133",
  "general-focus": "58e89dea98ac5a22381335f6248a67d30a53d7fbfc1f86abb6948cdb8a0b70b6",
  "general-clips-views": "381dd288182518aab5993219d54ea4aa75182b38ec8e98f9fef6de0ec64ff41d",
  "first-conversation": "d5ecf8e41562ce7f1978cd592e09302d3a90adf64e1da6717330df62fadd37c7",
});

const READ_AT = "2026-11-25T09:14:07.512Z";
const machine = (fields = {}) => ({ readAt: READ_AT, ledger: { active: 0, thisProject: 0, otherProjects: 0, kinds: [] },
  planning: { queued: 0, running: 0, thisProject: 0, otherProjects: 0 }, holds: [], planner: { workInFlight: false, stopping: false }, error: null, ...fields });
const BUSY_ELSEWHERE = machine({ ledger: { active: 2, thisProject: 0, otherProjects: 2, kinds: ["render-stage"] },
  planning: { queued: 1, running: 1, thisProject: 0, otherProjects: 2 }, holds: [{ kind: "passes-held", message: "A clip is rendering.", since: READ_AT }] });
const contract = (film, overrides = {}) => buildDirectorAwareness({ project: film.project, snapshot: film.production, message: TEST_FILM_PROBES["P1-S-queue"],
  history: [], machine: null, hardwareProfileId: "dgx-spark", ...overrides });
const json = (value) => JSON.stringify(value);

/* ── 1. the contract ─────────────────────────────────────────────────────────────────────────────────────────────── */

test("the contract has the eleven fields in order, each with its standing and its sources, and a sha over all of it", async () => {
  const film = await testFilm(), a = contract(film, { machine: machine() });
  assert.equal(a.version, DIRECTOR_AWARENESS_VERSION);
  assert.deepEqual(Object.keys(a.fields), [...DIRECTOR_AWARENESS_FIELDS]);
  assert.deepEqual([...DIRECTOR_AWARENESS_FIELDS], ["request", "proposals", "accepted", "superseded", "generated", "film", "running", "failures", "capabilities", "unverified", "next"]);
  for (const field of DIRECTOR_AWARENESS_FIELDS) {
    assert.equal(a.fields[field].standing, DIRECTOR_AWARENESS_STANDING[field], `${field}: its standing`);
    assert.ok(a.fields[field].sources.length > 0 || field === "next", `${field}: names its owners`);
    for (const row of a.fields[field].sources) {
      assert.equal(typeof row.owner, "string");
      assert.ok(row.sha === null || /^[0-9a-f]{64}$/.test(row.sha), `${field}: ${row.owner} reads a sha-256 or says none`);
      assert.ok(row.version === null || Number.isInteger(row.version));
    }
  }
  assert.equal(a.stateSourceSha, film.production.state.retrieval.sourceSha, "bound to the reading's stateSourceSha");
  assert.equal(a.recordsSha, film.production.state.retrieval.recordsSha);
  assert.equal(a.fields.generated.sources.find(row => row.owner === "retrieval:media").sha, a.stateSourceSha);
  const again = contract(film, { machine: machine() });
  assert.equal(again.sha256, a.sha256, "the same reads give the same contract");
  assert.notEqual(contract(film, { machine: BUSY_ELSEWHERE }).sha256, a.sha256, "and another reading another sha");
  assert.equal(directorAwarenessOf(a), a);
  assert.equal(directorAwarenessSha(a), a.sha256);
  for (const old of [undefined, null, {}, { version: 1 }, { ...a, version: "director-awareness-v0" }]) assert.equal(directorAwarenessOf(old), null, "a row before v1 reads null");
  for (const old of [undefined, null, {}, { version: DIRECTOR_AWARENESS_VERSION, sha256: "x" }]) assert.equal(directorAwarenessBindingOf(old), null, "a reading before v1 binds nothing");
  assert.deepEqual(directorAwarenessBindingOf(directorAwarenessBinding(a)), { version: DIRECTOR_AWARENESS_VERSION, sha256: a.sha256, stateSourceSha: a.stateSourceSha });
});

test("counts are numbers and words, and every field has its plain sentence", async () => {
  assert.deepEqual([0, 1, 13, 21, 40, 105, 999, 1040, 21_000].map(directorNumberWords),
    ["zero", "one", "thirteen", "twenty-one", "forty", "one hundred and five", "nine hundred and ninety-nine", "one thousand and forty", "twenty-one thousand"]);
  const film = await testFilm(), a = contract(film, { machine: machine() });
  assert.deepEqual(a.fields.film.shots, { n: 40, words: "forty" });
  assert.deepEqual(a.fields.generated.stills.made.count, { n: 40, words: "forty" });
  assert.deepEqual(a.fields.generated.clips.made.count, { n: 0, words: "zero" });
  assert.equal(a.fields.generated.clips.missing.shots, "1–40");
  assert.deepEqual(a.fields.unverified.unbound.stills.count, { n: 40, words: "forty" }, "uploaded stills are not bound to a render record");
  const sentences = sentencesOf(a, film.project);
  assert.deepEqual(Object.keys(sentences), [...DIRECTOR_AWARENESS_FIELDS]);
  for (const field of DIRECTOR_AWARENESS_FIELDS) assert.ok(sentences[field].trim().length > 20, `${field}: ${sentences[field]}`);
  assert.match(sentences.generated, /Of 40 \(forty\) Shots: 40 \(forty\) opening stills made \(Shots 1–40\); 0 \(zero\) clips made, 40 \(forty\) missing \(Shots 1–40\)\./);
  assert.match(sentences.film, /has 40 \(forty\) Shots in 3 \(three\) scenes/);
  assert.match(sentences.next, /^The one current step/);
  assert.doesNotMatch(Object.values(sentences).join("\n"), /\bdgx-spark\b|ltx25-|[0-9a-f]{64}|undefined|null|NaN/, "plain words: no host id, package id, sha or empty value");
  assert.match(sentences.capabilities, /Nowhere in this Studio: .*Music generation/, "the catalogue's lists, expanded");
  assert.match(directorAwarenessSentence(a, "capabilities"), /recorded by reference, not repeated here\.$/, "and by reference without the audit read");
});

test("every conversation answer stores its contract once under its sha; the reading and the Room Pass carry only the binding", async () => {
  for (const row of await directorPromptCells({ machine: () => machine() })) {
    const reading = row.answer.reading, a = row.answer.awareness;
    assert.ok(a, `${row.id}: the turn built its contract`);
    const binding = { version: DIRECTOR_AWARENESS_VERSION, sha256: a.sha256, stateSourceSha: a.stateSourceSha };
    assert.deepEqual(reading.awareness, binding, `${row.id}: the reading carries the binding and nothing more`);
    assert.deepEqual(Object.keys(reading.awareness), ["version", "sha256", "stateSourceSha"]);
    const { awareness: _binding, ...without } = reading, added = json(reading).length - json(without).length;
    assert.ok(added <= 220, `${row.id}: the binding (two shas and the version) adds ${added} characters to the reading, against a ${json(a).length}-character contract`);
    assert.equal(a.stateSourceSha, reading.stateSourceSha ?? null, `${row.id}: the same stateSourceSha as its reading`);
    assert.equal(a.stateSourceSha, reading.provenance.context.stateSourceSha, `${row.id}: and as its provenance`);
    assert.deepEqual(row.outcome.result.awareness, binding, `${row.id}: the Room Pass binds it`);
    assert.equal(a.fields.request.message.text, row.input.text.trim(), `${row.id}: the artist's words this turn`);
    const stored = readDirectorAwarenessRecord(a.sha256, row.film.project);
    assert.ok(stored, `${row.id}: the audit read finds the record by its sha`);
    assert.deepEqual(stored.contract, a, `${row.id}: the whole contract, as built`);
    assert.equal(readDirectorAwarenessRecord(a.sha256, { ...row.film.project, id: randomUUID() }), null, "never another project's");
  }
});

test("the audit read expands the brief and the catalogues from their owners, and says when an owner changed since", async () => {
  const film = await testFilm(), a = contract(film, { machine: machine() });
  assert.deepEqual(a.fields.request.brief, { owner: "project.brief", sha256: a.fields.request.brief.sha256, chars: TEST_FILM_BRIEF.length });
  assert.ok(!json(a).includes(TEST_FILM_BRIEF), "the brief is recorded by reference");
  assert.equal(a.fields.capabilities.unsupported, undefined, "the catalogues' lists are references too");
  recordDirectorAwareness(a);
  recordDirectorAwareness(a);
  const stored = readDirectorAwarenessRecord(a.sha256, film.project);
  assert.equal(stored.expansion.brief.text, TEST_FILM_BRIEF);
  assert.ok(stored.expansion.capabilities.unsupported.some(row => row.id === "music-generation"));
  const changed = readDirectorAwarenessRecord(a.sha256, { ...film.project, brief: "A different brief." });
  assert.equal(changed.expansion.brief, "changed", "a brief written since is never put in the record's place");
  assert.match(directorAwarenessSentence(changed.contract, "request", changed.expansion), /has changed since, so its words are not repeated here/);
  const moved = { ...a, fields: { ...a.fields, capabilities: { ...a.fields.capabilities, sources: a.fields.capabilities.sources.map(row => ({ ...row, sha: "0".repeat(64) })) } } };
  assert.equal(expandDirectorAwareness(moved, { project: film.project }).capabilities, "changed");
});

test("a records answer records its contract too, with the step it read, and asks no model", async () => {
  const film = await testFilm();
  let machineReads = 0;
  const deps = { listCharacters: async () => [], machine: (projectId) => { machineReads += 1; assert.equal(projectId, film.project.id); return machine(); },
    health: async () => { throw new Error("a records answer asks no model"); },
    filmStep: (project, snapshot) => readDirectorFilmStep(project, snapshot, { listCharacters: async () => [], staleSketchPanelIds: async () => [],
      planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null }) };
  const answer = await answerDirectorConversation({ project: film.project, production: film.production, productionSummary: "", focusShot: null,
    text: TEST_FILM_PROBES["P1-T-next"], fieldSummary: "", turns: [], history: [] }, deps);
  assert.equal(answer.source, "facts", answer.text);
  assert.equal(answer.roomPassId, null);
  assert.equal(machineReads, 1, "the machine is read once");
  const a = answer.awareness;
  assert.deepEqual(answer.reading.awareness, directorAwarenessBinding(a));
  assert.equal(a.stateSourceSha, answer.reading.stateSourceSha);
  assert.equal(a.fields.next.from, "film-card", "the step the records answer read from the card");
  assert.match(directorAwarenessSentence(a, "next"), /^The one current step, as the film's card says it: Step \d of \d · /);
});

test("the machine is read once per model turn, and a contract that cannot be built leaves the turn as it was", async () => {
  let reads = 0;
  const rows = await directorPromptCells({ machine: () => { reads += 1; return machine(); } });
  assert.equal(reads, rows.length, "one machine reading per turn");
  const thrown = await directorPromptCells({ machine: () => { throw new Error("ledger locked"); } });
  for (const row of thrown) {
    assert.equal(row.answer.source, "director", `${row.id}: answered`);
    assert.equal(row.answer.awareness.fields.running.machine, null, `${row.id}: the machine is unread, not invented`);
    assert.ok(row.answer.awareness.fields.unverified.unread.includes("the machine"));
  }
  const unrecorded = await directorPromptCells({ machine: () => machine(), recordAwareness: () => { throw new Error("ledger locked"); } });
  for (const row of unrecorded) {
    assert.equal(row.answer.source, "director", `${row.id}: answered`);
    assert.equal(row.answer.reading.awareness, undefined, `${row.id}: no binding to a contract that was not stored`);
    assert.equal(row.outcome.result.awareness, undefined);
  }
});

/* ── 2. intent is never state ────────────────────────────────────────────────────────────────────────────────────── */

test("the brief and the artist's words are intent, only in the request; the film's numbers are the records'", async () => {
  const film = await testFilm(), message = "Make it feel like the end of a long day; maybe 12 shots.";
  const history = [{ id: "u1", role: "user", text: "I want it quiet and unhurried, about a minute long.", conversation: { kind: "reply", source: "artist" } }];
  const a = contract(film, { message, history, machine: machine() });
  const request = a.fields.request;
  assert.equal(request.standing, "intent");
  assert.equal(request.brief.owner, "project.brief");
  assert.equal(expandDirectorAwareness(a, { project: film.project }).brief.text, TEST_FILM_BRIEF);
  assert.equal(request.message.text, message);
  assert.deepEqual(request.recent.map(row => row.text), [history[0].text]);
  assert.deepEqual(request.earlierTurns, { n: 1, words: "one" });
  for (const field of DIRECTOR_AWARENESS_FIELDS.filter(name => name !== "request")) {
    assert.notEqual(a.fields[field].standing, "intent", `${field} is not intent`);
    const said = json(a.fields[field]) + directorAwarenessSentence(a, field, expandDirectorAwareness(a, { project: film.project }));
    for (const words of [TEST_FILM_BRIEF, message, history[0].text, "About 30 seconds", "six shots"]) assert.ok(!said.includes(words), `${field} carries none of the artist's words: ${words}`);
  }
  assert.equal(a.fields.film.targetSeconds, 180, "the saved target, not the brief's 30 seconds");
  assert.equal(a.fields.film.shots.n, 40, "the Shots built, not the brief's six");
  assert.match(directorAwarenessSentence(a, "film"), /the target length is 3:00 \(180 seconds\)/);
  const words = directorAwarenessSentence(a, "request", expandDirectorAwareness(a, { project: film.project }));
  assert.match(words, /your intent, not the film's state/);
  assert.match(words, /Your original brief, also your intent and not the film's state: “Bandwidth leaves/);
});

/* ── 3. model inference is never a field ─────────────────────────────────────────────────────────────────────────── */

test("an earlier Director reply, its reading and a story's reasoning never reach the contract", async () => {
  const film = await testFilm(), marker = `MODEL-INFERENCE-${randomUUID()}`;
  const reply = { id: "d1", role: "assistant", text: `No images exist yet. ${marker}`, conversation: { kind: "reply", source: "advisor",
    reading: { mode: "creative", sources: [], timings: {}, modelInvoked: true, validation: [], status: "completed", answerPreview: marker,
      provenance: { version: 1, path: "general", why: marker } } } };
  const artist = { id: "u1", role: "user", text: "How does the ending feel?", conversation: { kind: "reply", source: "artist" } };
  const production = { ...film.production, messages: [artist, reply, { ...reply, id: "d2", conversation: { ...reply.conversation, kind: "milestone", source: "planner" } }] };
  const a = contract({ ...film, production }, { history: [artist, reply], machine: machine() });
  assert.ok(!json(a).includes(marker), "no field holds a word the model wrote");
  assert.ok(!Object.values(sentencesOf(a, film.project)).join("\n").includes(marker), "and no sentence says one");
  assert.deepEqual(a.fields.request.earlierTurns, { n: 1, words: "one" }, "only the artist's turn is counted");
  assert.deepEqual(a.fields.request.recent.map(row => row.text), [artist.text]);
});

/* ── 4. a film's idle is never the machine's ─────────────────────────────────────────────────────────────────────── */

const MACHINE_IDLE = /nothing is queued or running on (?:this machine|its job ledger)|machine is idle|GPU is (?:idle|free)/i;

test("a film with nothing running, and the machine unread, says nothing about the machine", async () => {
  const film = await testFilm(), a = contract(film, { machine: null }), running = a.fields.running;
  assert.equal(running.project.idle, true, "precondition: nothing of this film is queued or running");
  assert.equal(running.machineIdle, null);
  assert.equal(running.asOf, null);
  const said = directorAwarenessSentence(a, "running");
  assert.doesNotMatch(said, MACHINE_IDLE, said);
  assert.match(said, /nothing of this film's is queued or running/);
  assert.match(said, /Whether other work is running on this machine was not read/);
});

test("work for other projects is said as the machine's, stamped, beside this film's idle", async () => {
  const film = await testFilm(), a = contract(film, { machine: BUSY_ELSEWHERE }), running = a.fields.running;
  assert.equal(running.project.idle, true);
  assert.equal(running.machineIdle, false);
  assert.equal(running.asOf, "2026-11-25 09:14:07", "the stamp carries the date");
  const said = directorAwarenessSentence(a, "running");
  assert.doesNotMatch(said, MACHINE_IDLE, said);
  assert.match(said, /This machine, as of 2026-11-25 09:14:07 UTC: 2 \(two\) jobs on its ledger \(2 for other projects\) and 2 \(two\) planning passes queued or running \(2 for other projects\)\./);
  assert.match(directorAwarenessSentence(a, "failures"), /planning passes are held: A clip is rendering\./);
});

test("only a whole-machine reading that read cleanly says the machine is idle, with its time", async () => {
  const film = await testFilm();
  const failed = contract(film, { machine: machine({ error: "This machine's job ledger could not be read." }) });
  assert.equal(failed.fields.running.machineIdle, null);
  assert.doesNotMatch(directorAwarenessSentence(failed, "running"), MACHINE_IDLE);
  const idle = contract(film, { machine: machine() });
  assert.equal(idle.fields.running.machineIdle, true);
  assert.match(directorAwarenessSentence(idle, "running"), /This machine, as of 2026-11-25 09:14:07 UTC: nothing is queued or running on its job ledger or planning queue\./);
});

test("the machine reading reads the whole ledger and planning queue in process, split by project", async () => {
  const projectId = randomUUID(), other = randomUUID();
  planningJobs.createPlanningJob({ projectId: other, stage: "film-look", key: "", inputsSha: "1".repeat(64), passVersion: "film-look@awareness" });
  const read = readDirectorAwarenessMachine(projectId, () => new Date(READ_AT));
  assert.equal(read.readAt, READ_AT);
  assert.equal(read.error, null);
  assert.ok(read.planning.queued + read.planning.running >= 1);
  assert.equal(read.planning.thisProject, 0, "another project's pass is not this one's");
  assert.ok(read.planning.otherProjects >= 1);
  assert.deepEqual(read.planner, { workInFlight: false, stopping: false });
});

/* ── 5. the prompt bytes are main's ──────────────────────────────────────────────────────────────────────────────── */

test("six recorded cells send main's prompt bytes, whatever the machine reads", async () => {
  assert.deepEqual([...DIRECTOR_PROMPT_CELL_IDS], Object.keys(MAIN_EA4334B_PROMPT_SHA256));
  const plain = await directorPromptCells({ machine: () => machine() });
  for (const row of plain) {
    assert.equal(row.messages.length, 1, `${row.id}: one model call (${row.answer.source}: ${row.answer.reading?.error ?? ""})`);
    assert.equal(row.sha256, MAIN_EA4334B_PROMPT_SHA256[row.id], `${row.id}: the prompt main sent, byte for byte`);
    const prompt = json(row.messages), sentences = sentencesOf(row.answer.awareness, row.film.project);
    for (const field of DIRECTOR_AWARENESS_FIELDS) assert.ok(!prompt.includes(sentences[field]), `${row.id}: the ${field} sentence is not in the pack`);
    assert.ok(!prompt.includes(row.answer.awareness.sha256));
  }
  for (const variant of [() => BUSY_ELSEWHERE, () => null, () => { throw new Error("unreadable"); }]) {
    for (const row of await directorPromptCells({ machine: variant })) assert.equal(row.sha256, MAIN_EA4334B_PROMPT_SHA256[row.id], `${row.id}: unchanged by the machine reading`);
  }
});

/* ── the history and the settled re-read ─────────────────────────────────────────────────────────────────────────── */

test("superseded versions are history, accepted are decisions, a newer draft is a proposal", async () => {
  const film = await testFilm(), projectId = film.project.id;
  const version = (version, status, extra = {}) => ({ id: `notes-${version}`, projectId, kind: "film.notes", key: "", version, schemaVersion: 1, passVersion: "film-notes@1", inputs: {},
    inputsSha: "a".repeat(64), content: { version }, contentSha: `${version}`.repeat(64).slice(0, 64), findings: [], metrics: {}, origin: "brain", model: null, roomPassId: null,
    planningJobId: null, status, locked: false, decidedBy: status === "accepted" ? "artist" : null, decisionId: null, createdAt: READ_AT, decidedAt: status === "accepted" ? READ_AT : null,
    stale: false, ...extra });
  const production = { ...film.production, state: { ...film.production.state, artifacts: [version(1, "superseded"), version(2, "rejected"), version(3, "accepted"), version(4, "draft")] } };
  const a = contract({ ...film, production }, { machine: machine() });
  assert.equal(a.fields.superseded.standing, "history");
  assert.deepEqual(a.fields.superseded.planning.map(row => [row.stage, row.versions, row.replacedBy, row.superseded, row.rejected]), [["film-notes", [2, 1], 3, 1, 1]]);
  assert.deepEqual(a.fields.accepted.planning.map(row => [row.version, row.decidedBy]), [[3, "artist"]]);
  assert.deepEqual(a.fields.proposals.planning.map(row => [row.version, row.origin]), [[4, "brain"]]);
  assert.match(directorAwarenessSentence(a, "superseded"), /^History, not current \(2 \(two\) earlier versions\): Film notes: versions 2 and 1, replaced by version 3/);
  assert.ok(!json(a.fields.accepted).includes('"version":1') && !json(a.fields.proposals).includes('"version":1'), "an earlier version is never current");
});

test("a decision an agent or the retired autopilot made is recorded apart, never counted as the artist's", async () => {
  const film = await testFilm(), projectId = film.project.id;
  const accepted = (kind, key, decidedBy) => ({ id: `${kind}-${decidedBy}`, projectId, kind, key, version: 1, schemaVersion: 1, passVersion: "p@1", inputs: {}, inputsSha: "a".repeat(64),
    content: {}, contentSha: "c".repeat(64), findings: [], metrics: {}, origin: "brain", model: null, roomPassId: null, planningJobId: null, status: "accepted", locked: false,
    decidedBy, decisionId: null, createdAt: READ_AT, decidedAt: READ_AT, stale: false });
  const board = { panels: [], casting: [] }, withBoard = { ...film.project, storyboardBoard: board };
  const approval = (by, extra = {}) => ({ ...withBoard, storyboardBoard: { ...board, approval: { at: READ_AT, by, contentSha256: storyboardBoardContentSha256(withBoard),
    findingsSnapshotSha256: "b".repeat(64), acknowledged: [], ...extra } } });
  const production = { ...film.production, state: { ...film.production.state, artifacts: [accepted("film.notes", "", "agent"), accepted("film.look", "", "artist")] } };
  const read = (project) => contract({ project, production }, { machine: machine() }).fields.accepted;
  const byAutopilot = read(approval("autopilot"));
  assert.deepEqual(byAutopilot.planning.map(row => [row.stage, row.decidedBy]), [["film-look", "artist"]], "the artist's accept only");
  assert.deepEqual(byAutopilot.byAgent.planning.map(row => [row.stage, row.decidedBy]), [["film-notes", "agent"]]);
  assert.equal(byAutopilot.board.approved, true);
  assert.equal(byAutopilot.board.byArtist, false);
  assert.equal(byAutopilot.byAgent.board, true);
  assert.deepEqual(byAutopilot.count, { n: 1, words: "one" }, "one decision is the artist's: the look");
  assert.deepEqual(byAutopilot.byAgent.count, { n: 2, words: "two" });
  const agentReviewed = read(approval("artist", { decisionSource: { actor: "agent", requestId: "r", userMessageId: "u" } }));
  assert.equal(agentReviewed.board.byArtist, false, "an agent's review under the artist's role is the agent's");
  assert.equal(agentReviewed.byAgent.board, true);
  const own = read(approval("artist"));
  assert.equal(own.board.byArtist, true);
  assert.deepEqual(own.count, { n: 2, words: "two" }, "the look and the board");
  assert.equal(own.byAgent.board, false);
  const legacy = read({ ...withBoard, storyboardBoard: { ...board, approvedAt: READ_AT } });
  assert.equal(legacy.board.approved, true);
  assert.equal(legacy.board.byArtist || legacy.byAgent.board, false, "a legacy approval names no one, so it is counted for no one");
  const said = directorAwarenessSentence(contract({ project: approval("autopilot"), production }, { machine: machine() }), "accepted");
  assert.match(said, /^Your decisions \(1 \(one\) decision\): .*accepted: Three Film pitches version 1/);
  assert.match(said, /Decided, but not by you \(2 \(two\) decisions\): Film notes version 1; the board approval\.$/);
});

test("a story draft's title is marked as the model's words, or the artist's when they formatted it", async () => {
  const film = await testFilm(), projectId = film.project.id;
  const draft = (extra = {}) => ({ binding: { projectId, messageId: "m2", revision: 2, contentSha: "d".repeat(64), sourceSha: "e".repeat(64) },
    content: { title: "The Long Day", outline: "She walks.", characters: [], locations: [] }, roomPassId: null, ...extra });
  const story = (proposal) => ({ ...film.production, state: { ...film.production.state, story: { ...film.production.state.story, proposal } } });
  const model = contract({ ...film, production: story(draft()) }, { machine: machine() }).fields.proposals.story;
  assert.deepEqual([model.title, model.titleWrittenBy], ["The Long Day", "model"]);
  assert.match(directorAwarenessSentence(contract({ ...film, production: story(draft()) }, { machine: machine() }), "proposals"), /titled by the Director “The Long Day”/);
  const formatted = contract({ ...film, production: story(draft({ origin: "artist-formatting" })) }, { machine: machine() }).fields.proposals.story;
  assert.equal(formatted.titleWrittenBy, "artist");
});

test("a records answer read again after the records changed carries the current contract and the turn's one machine reading", async () => {
  const created = await store.createProject({ name: `Awareness ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty and watches the still water." });
  const project = await store.getProjectReadOnly(created.id), before = await readDirectorConversation(project);
  await store.updateProject(created.id, { name: `Renamed ${randomUUID()}` });
  const after = await store.getProjectReadOnly(created.id), current = await readDirectorConversation(after);
  let reads = 0;
  const deps = { listCharacters: async () => [], machine: () => { reads += 1; return machine(); } };
  const input = { project, text: "What project are we currently making?", focusShot: null, turns: [], fieldSummary: "", production: before };
  const answer = await answerDirectorConversation(input, deps);
  assert.equal(answer.source, "facts");
  assert.equal(answer.reading.awareness.stateSourceSha, before.state.retrieval.sourceSha);
  const settled = await settleDirectorAnswer({ answer, input, current: { project: after, reading: current } }, deps);
  assert.equal(settled.settled, "re-read");
  const a = settled.answer.awareness;
  assert.deepEqual(settled.answer.reading.awareness, directorAwarenessBinding(a));
  assert.deepEqual(readDirectorAwarenessRecord(a.sha256, after)?.contract, a, "the re-read's contract is stored too");
  assert.equal(a.stateSourceSha, current.state.retrieval.sourceSha, "the contract of the records it was read from");
  assert.equal(a.stateSourceSha, settled.answer.reading.stateSourceSha);
  assert.equal(a.fields.film.name, after.name);
  assert.deepEqual(a.fields.running.machine, answer.awareness.fields.running.machine, "the turn's own machine reading");
  assert.equal(reads, 1, "never read again");
});
