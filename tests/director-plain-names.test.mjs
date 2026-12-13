/**
 * PLAIN NAMES IN A DIRECTOR ANSWER (wave 2, 2026-11-24). The owner requires that the Director's answers never expose
 * private reasoning or hidden implementation data. In the 164 replay answers of 2026-11-24, 16 put the pack's own
 * structure in front of the artist: its heading ("as defined in CURRENT_PRODUCTION", 7), a planning step's id
 * ("film-design-style", 5 in 3 answers), a data key ("(generatedVideoClips: 0)"), the machine and a workflow by id, the
 * measured-reference document's name beside a state hash, and its own instructions word for word ("Ask for the artist's
 * actual next decision—never invent one"). The answers in this file are those answers, or built on them.
 *
 * Held here, by behaviour:
 *   - the detector finds each class in an answer, from the pack the model was given, and nothing in the artist's own
 *     words, ordinary words or numbers, even where the artist's names look like ids;
 *   - the pack no longer presents the names the model repeated;
 *   - the guard replaces a name with its artist words and records it, and withholds a hash or a copied instruction
 *     through the conversation's existing withheld path, saying why.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { buildDirectorContextPack } = await import("@/lib/director/context-pack");
const { directorAnswerLeaks, directorPlainAnswer, directorIdentitiesAsked, directorInstructionPieces, directorPackVocabulary,
  directorCountMismatches, directorWithheldLead, DIRECTOR_PLAIN_WITHHELD } = await import("@/lib/director/plain-names");
const { DIRECTOR_PACK_HEADINGS, DIRECTOR_PROJECT_COUNT_LABELS, DIRECTOR_RECORDS_DATA_LEAD } = await import("@/lib/director/pack-labels");
const { planningStageName } = await import("@/lib/projects/planning/planning-card-model");
const { readDirectorStateRetrieval } = await import("@/lib/director/project-conversation-server");
const { directorWithheldBy } = await import("@/lib/director/answer-provenance");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { GET: readPasses } = await import("@/app/api/projects/[projectId]/room-passes/route");
const { mkProject, mkShot } = await import("./helpers.mjs");
const { qwenPromptTokens } = await import("./qwen-token-estimate.mjs");

const sha = (text) => createHash("sha256").update(text).digest("hex");
const BRIEF = "Bandwidth leaves the Stone Farmhouse at dawn, walks the path through the Golden Wheat Field to the jetty at the lake, and stops to watch the still water. Quiet and unhurried.";

/* A built Film like the replay's P1: stills on every Shot, nothing planned past the notes, read through the real retrieval owner. */
async function builtFilm({ labels = ["Stone Farmhouse: Bandwidth at the heavy wooden door", "Golden Wheat Field: Bandwidth among the tall wheat", "Lake Jetty: Bandwidth on the wooden boards"],
  name = "Director baseline 2026-11-24 (agent test) P1 built-scale Film" } = {}) {
  const id = randomUUID();
  const shots = labels.map((label, offset) => ({ ...mkShot({ id: randomUUID(), index: offset + 1, label, keyframe: { filename: `still-${offset + 1}.png`, subfolder: id, type: "output" } }),
    durationSeconds: 5, ltxPackageId: "ltx25-i2v-two-stage-crf12" }));
  const project = { ...mkProject(shots), id, name, kind: "visual", song: null, brief: BRIEF, treatment: "", targetDurationSeconds: 180, storyboardBoard: null };
  const stage = (name, kind, status) => ({ stage: name, applicable: true, kind, passVersion: `${name}@1`, schemaVersion: 1, order: 0, keyed: false, choosable: false, keysError: null,
    keys: [{ key: "", status, acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [], staleSummary: [],
      findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [] }] });
  const planningStages = [stage("film-notes", "film.notes", "ready"), stage("film-look", "film.look", "waiting-upstream"),
    stage("film-design-style", "film.design.style", "waiting-upstream"), stage("film-design-presence", "film.design.presence", "waiting-upstream")];
  const hardware = { profileId: "dgx-spark", profileSource: "env", arch: "aarch64", memoryModel: "unified", physicalCapacityBytes: 130661003264, observedAt: "2026-11-24T05:00:00Z",
    modelListingReadable: true, memoryPolicy: "studio", memorySwitch: { available: true, setBy: "cockpit", hold: null },
    packages: [{ id: "ltx25-i2v-two-stage-crf12", hostEligible: true, operationalStatus: "sovereign", hostRefusal: null, runtimeRefusal: null, memoryPolicyRequirement: null, missingWeights: [], installed: true }],
    admission: "not-requested", error: null };
  const production = { messages: [], question: null, summary: "Every Shot has an opening still; none has a clip.",
    state: { planningStages, artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null,
      production: { shots: shots.map(shot => ({ id: shot.id, index: shot.index, label: shot.label, still: shot.keyframe, stillRunId: null, clip: null, clipRunId: null })),
        stillCount: shots.length, clipCount: 0, nextStep: "Run Film notes from your brief." } } };
  production.state.retrieval = await readDirectorStateRetrieval(project, production, {
    identify: async (ref) => ({ sha256: sha(`${ref.subfolder}/${ref.filename}`), byteLength: 2048 }), receipt: () => { throw new Error("no receipt"); },
    manualClipReview: () => null, jobs: () => ({ jobs: [], error: null }), planningJobs: () => ({ jobs: [], error: null }), hardware: async () => hardware, productionAuthorizations: async () => [],
  });
  return { project, production };
}
/* What the model read, as its owners say: the pack's messages, its instruction lines and the artist's own message. */
const readingOf = (pack, message) => ({ messages: pack.messages, instructions: pack.instructions, artistText: message });
const packFor = (film, message) => buildDirectorContextPack({ project: film.project, production: film.production, productionSummary: film.production.summary, program: null,
  focusShot: null, turns: [], message, hardwareProfileId: "dgx-spark", libraryCharacters: [] }, { countTokens: qwenPromptTokens, budgetTokens: 4096 });

/* The replay's own state hash (R023), standing in the former pack as its records' binding. */
const STATE = "1e3b24bc13fbff5152a9810d624dd9dd37f011004c63325ee979f39380c84b03";
/* The pack as it stood before 2026-11-24, in the parts the replay's answers repeated: its heading, its data's lead and keys, a step id and the state hash. */
const FORMER_HEAD = ["Read CURRENT PRODUCTION before answering. Image metadata cannot qualify pixels, identities, geography or timing. Ask for the artist's actual next decision; never invent one.",
  "When CURRENT PRODUCTION carries measured craft facts, state them with their finding and MEASURED_REFERENCE ids and recommend nothing they contradict."];
function formerPack(film, artistText = "Hello. What can you help me with on this film?") {
  const state = STATE;
  const opening = `You are the AI Director in the conversation for project ${JSON.stringify(film.project.name)} (${film.project.id}), target 180 seconds.`;
  return { instructions: [opening, ...FORMER_HEAD], artistText, messages: [
    { role: "system", content: [opening, ...FORMER_HEAD,
      "", "## BRIEF", BRIEF, "", "## CURRENT PRODUCTION (production: compact current facts; other Shots' identities and the omitted groups are listed as not read)",
      `CURRENT_FILM_STATE_JSON: ${JSON.stringify({ project: { id: film.project.id, name: film.project.name, shotCount: 3, generatedStills: 3, generatedVideoClips: 0 },
        retrieval: { stateSourceSha: state, shots: film.project.shots.map(shot => [shot.index, shot.label]), hardware: { profileId: "dgx-spark", packageColumns: ["id", "operationalStatus"], packages: [["ltx25-i2v-two-stage-crf12", "sovereign"]] } },
        nextStages: [{ stage: "film-design-style", keys: [{ key: "", status: "waiting-upstream" }] }] })}`].join("\n") },
    { role: "user", content: artistText },
  ] };
}

test("the detector finds each class the replay's answers leaked, from the pack the model read, with the artist's words for each", async () => {
  const film = await builtFilm(), pack = formerPack(film), state = STATE;
  const found = (answer) => directorAnswerLeaks(answer, pack).map(leak => [leak.class, leak.text, leak.label]);
  assert.deepEqual(found("- Shot labels and structure are preserved as defined in CURRENT_PRODUCTION."), [["heading", "CURRENT_PRODUCTION", DIRECTOR_PACK_HEADINGS.production.inline]]);
  assert.deepEqual(found("The current project has no recorded video clips (generatedVideoClips: 0)."), [["key", "generatedVideoClips", DIRECTOR_PROJECT_COUNT_LABELS.generatedVideoClips]]);
  assert.deepEqual(found("The film notes are ready to run, and the current step is **film-design-style** (waiting upstream)."),
    [["step", "film-design-style", planningStageName("film-design-style")]]);
  assert.deepEqual(found("The host is `dgx-spark`, with GPU packages (like `ltx25-i2v-two-stage-crf12`) eligible."),
    [["step", "dgx-spark", "DGX Spark"], ["step", "ltx25-i2v-two-stage-crf12", "LTX 2.5 · two-stage, CRF 12 master (Spark)"]]);
  assert.deepEqual(found(`**Potential Breaks (MEASURED_REFERENCE: ${state})**`), [["heading", "MEASURED_REFERENCE", "this Studio's own measurements"], ["record", state, null]]);
  assert.deepEqual(found(`The records were read at ${state.slice(0, 8)}.`), [["record", state.slice(0, 8), null]], "eight of a pack hash's characters are the hash");
  /* The new pack carries no step id, but a saved answer in the conversation window can: the Studio's own ids are names wherever they come from. */
  const current = await packFor(film, "Hello. What can you help me with on this film?");
  assert.ok(!current.messages[0].content.includes("film-design-presence"), "precondition: the pack itself does not carry it");
  assert.deepEqual(directorAnswerLeaks("Define character presence (film-design-presence).", readingOf(current, "Hello. What can you help me with on this film?")).map(leak => [leak.class, leak.text, leak.label]),
    [["step", "film-design-presence", planningStageName("film-design-presence")]]);
  assert.deepEqual(found(`Shot 2 is ${film.project.shots[1].id}.`), [["record", film.project.shots[1].id, null]], "a whole record id, wherever it came from");
  /* Only the directive is a copy; the statement of how the records work beside it is a fact (re-review of 86005b0f). */
  assert.deepEqual(found("No image has been generated. Image metadata cannot qualify pixels, identities, geography, or timing.\n\nAsk for the artist's actual next decision—never invent one."),
    [["instruction", "Ask for the artist's actual next decision—never invent one", null]]);
});

test("the detector leaves ordinary words, numbers and the artist's own words alone, even where the artist's names look like ids", async () => {
  /* The artist named a Shot with a step's id and others like ids; their words are theirs wherever they stand. */
  const film = await builtFilm({ labels: ["film-design-style", "take-7_v2: R2-D2 Hangar", "bndwdth at the jetty"], name: "Director baseline 2026-11-24 (agent test) built-scale Film" });
  const packs = [readingOf(await packFor(film, "Hello. What can you help me with on this film?"), "Hello. What can you help me with on this film?"), formerPack(film)];
  for (const answer of [
    "Hello! The current production of the film has 3 Shots and a 180-second target; Film notes are ready to run.",
    "The brief is clear: a well-suited, unhurried 30-second walk with a close-up at the jetty on 2026-11-24, about 130661003264 bytes of quiet.",
    "Shot 1 \"film-design-style\" and Shot 2 \"take-7_v2: R2-D2 Hangar\" open the piece; bndwdth at the jetty closes it.",
    `"${film.project.name}" is a quiet film.`,
    `As your brief says: ${BRIEF}`,
    "LOOK at the light on the water: the treatment is not saved yet.",
  ]) for (const pack of packs) assert.deepEqual(directorAnswerLeaks(answer, pack), [], answer);
  assert.equal(directorAnswerLeaks("The step is film-design-style.", formerPack(await builtFilm())).length, 1, "precondition: the same id is a leak where the artist did not write it");
  /* A hash the artist's own message asks for is the answer, not a leak. */
  assert.deepEqual(directorAnswerLeaks(`The records' hash is ${STATE}.`, formerPack(film, "What is the records' hash and the Run ID of Shot 1?")), []);
});

test("the pack presents its headings, data lead, counts, steps, machine and measured facts in the artist's words", async () => {
  const film = await builtFilm();
  for (const message of ["Hello. What can you help me with on this film?", "Would a slow tilt up from her boots to her face suit the jetty?"]) {
    const pack = await packFor(film, message), system = pack.messages[0].content;
    for (const line of system.split("\n").filter(row => row.startsWith("## "))) assert.match(line, /[a-z]/, `a heading in words: ${line}`);
    assert.ok(system.includes(`## ${DIRECTOR_PACK_HEADINGS.production.heading}`));
    for (const former of ["CURRENT PRODUCTION", "CURRENT_FILM_STATE_JSON", "MEASURED_REFERENCE", "FOCUSED SHOT", "DIRECTOR PROGRAM", "CAPABILITIES", "dgx-spark",
      "generatedVideoClips", "generatedStills", "film-design-style", "film-design-presence", "§8"]) assert.ok(!system.includes(former), `${former} is not presented (${message})`);
    const data = JSON.parse(system.split("\n").find(row => row.startsWith(DIRECTOR_RECORDS_DATA_LEAD)).slice(DIRECTOR_RECORDS_DATA_LEAD.length));
    assert.deepEqual([data.project[DIRECTOR_PROJECT_COUNT_LABELS.shotCount], data.project[DIRECTOR_PROJECT_COUNT_LABELS.generatedStills], data.project[DIRECTOR_PROJECT_COUNT_LABELS.generatedVideoClips]],
      [3, 3, 0], "the counts are complete, under the artist's words");
    /* Shots made without planning: the card goes to production, and no planning stage is next (gap analysis P1a); this
       expectation named the style lock and the cast here, which was the defect. */
    assert.deepEqual(data.nextStages, []);
    assert.equal(data.retrieval.hardware.machine, "DGX Spark");
    assert.equal(data.retrieval.stateSourceSha, film.production.state.retrieval.sourceSha, "the records' binding is kept, not dropped to hide it");
  }
  /* A Film being planned names its open stages in the artist's words, never their ids. */
  const planned = await builtFilm(), notes = planned.production.state.planningStages[0];
  notes.keys = [{ ...notes.keys[0], status: "accepted", acceptedId: "notes-1", acceptedVersion: 1 }];
  const plannedSystem = (await packFor(planned, "Hello. What can you help me with on this film?")).messages[0].content;
  const plannedData = JSON.parse(plannedSystem.split("\n").find(row => row.startsWith(DIRECTOR_RECORDS_DATA_LEAD)).slice(DIRECTOR_RECORDS_DATA_LEAD.length));
  assert.deepEqual(plannedData.nextStages.map(row => row.stage), [planningStageName("film-look"), planningStageName("film-design-style")]);
  for (const id of ["film-look", "film-design-style"]) assert.ok(!plannedSystem.includes(id), `${id} is not presented`);
});

test("the guard replaces each name with its artist words and records what it did; a hash or a copied instruction is listed to withhold", async () => {
  const film = await builtFilm(), pack = formerPack(film), state = STATE;
  const plain = directorPlainAnswer("CURRENT_PRODUCTION shows 3 stills and no video clips (generatedVideoClips: 0). The current step is film-design-style, so open the look next, as the project records say.", pack);
  assert.equal(plain.text, "The project record shows 3 stills and no video clips (video clips made: 0). The current step is Film style lock, so open the look next, as the project records say.");
  assert.deepEqual(plain.renamed.map(row => [row.name, row.label, row.count]),
    [["CURRENT PRODUCTION", "the project record", 1], ["generatedVideoClips", "video clips made", 1], ["film-design-style", "Film style lock", 1]]);
  assert.deepEqual(plain.withheld, []);
  assert.deepEqual(directorPlainAnswer("Ask for the artist's actual next decision; never invent one.", pack).withheld.map(row => row.class), ["instruction"]);
  assert.deepEqual(directorPlainAnswer(`See ${state}.`, pack).withheld.map(row => row.class), ["record"]);
  assert.equal(directorPlainAnswer("The `dgx-spark` runs it.", pack).text, "The DGX Spark runs it.", "code marks go with the id they wrapped");
  assert.equal(directorPlainAnswer("Until a measured craft fact (e.g., MEASURED_REFERENCE ID) is provided, nothing is weakest.", pack).text,
    "Until a measured craft fact (e.g., this Studio's own measurements) is provided, nothing is weakest.", "the replay's R070: the document's ids go with its name");
});

function fakeBrain(context, answer) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("through the route, a repeated name reaches the artist in words with the replacement recorded; a copied instruction or hash is withheld, saying why", async (context) => {
  const created = await store.createProject({ name: `Plain names ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks from the farmhouse to the lake.", treatment: "She walks from the farmhouse to the lake at dawn." });
  await store.addShot(created.id, { label: "The jetty", prompt: "the jetty" });
  const ctx = { params: Promise.resolve({ projectId: created.id }) };
  const ask = async (answer) => {
    const seen = fakeBrain(context, answer);
    const message = (await (await POST(post({ requestId: `plain-${randomUUID()}`, text: "Suggest how the ending could feel warmer." }), ctx)).json()).assistantMessage;
    assert.equal(seen.completions.length, 1, "the model answered");
    context.mock.restoreAll();
    return message;
  };
  const raw = "Shot labels and structure are preserved as defined in CURRENT_PRODUCTION. Let the light warm as she reaches the water.";
  const renamed = await ask(raw);
  assert.equal(renamed.text, "Shot labels and structure are preserved as defined in the project record. Let the light warm as she reaches the water.");
  assert.deepEqual(renamed.conversation.reading.validation, []);
  assert.equal(renamed.conversation.reading.provenance.delivery.delivered, true);
  assert.deepEqual(renamed.conversation.reading.provenance.delivery.withheldBy, []);
  assert.deepEqual(renamed.conversation.reading.provenance.delivery.renamed, [{ name: "CURRENT PRODUCTION", label: "the project record", count: 1 }]);
  const [room] = (await (await readPasses(new Request(`http://sandbox/api?passId=${renamed.roomPassId}`), ctx)).json()).passes;
  assert.equal(room.answer, raw, "the model's own words stay in its Room Pass");
  assert.deepEqual(room.result.plainNames.map(row => row.name), ["CURRENT PRODUCTION"]);

  for (const [answer, kind] of [["Let the light warm at the jetty. Ask for the artist's actual next decision; never invent one.", "instruction"],
    [`Let the light warm at the jetty (records ${STATE}).`, "record"]]) {
    const withheld = await ask(answer);
    const line = `${DIRECTOR_PLAIN_WITHHELD[kind].kind}: ${DIRECTOR_PLAIN_WITHHELD[kind].reason}`;
    assert.deepEqual(withheld.conversation.reading.validation, [line], kind);
    assert.deepEqual(withheld.conversation.reading.provenance.delivery.withheldBy, directorWithheldBy([line]));
    assert.equal(withheld.conversation.reading.provenance.delivery.delivered, false);
    assert.ok(withheld.text.includes(`I withheld my own answer because it ${DIRECTOR_PLAIN_WITHHELD[kind].lead} instead of answering you plainly. No action was applied.`), withheld.text);
    assert.ok(!withheld.text.includes("never invent one") && !withheld.text.includes("1e3b24bc"), "the withheld words are not shown");
  }
});

/* The first conversation's shown words (reflection, questions, answers) are read against the messages the model was given. */
test("a first reply's Studio id reads in words and is recorded; one copying its instructions is withheld, saying why", async (context) => {
  const ask = async (starter) => {
    const created = await store.createProject({ name: `Plain first ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
    await store.updateProject(created.id, { brief: "She walks from the farmhouse to the lake at dawn." });
    const seen = fakeBrain(context, JSON.stringify(starter));
    const message = (await (await POST(post({ requestId: `first-${randomUUID()}`, text: "She walks from the farmhouse to the lake at dawn." }),
      { params: Promise.resolve({ projectId: created.id }) })).json()).assistantMessage;
    assert.equal(seen.completions.length, 1, "the model answered");
    context.mock.restoreAll();
    return message;
  };
  const named = await ask({ reflection: "A dawn walk from the farmhouse to the lake; run-film-notes reads your brief as it is.",
    questions: [{ question: "How does the walk end?", options: ["She sits at the water", "She turns back"] }], actions: [] });
  assert.equal(named.conversation.starter.reflection, "A dawn walk from the farmhouse to the lake; Run Film notes from your brief reads your brief as it is.");
  assert.deepEqual(named.conversation.reading.provenance.delivery.renamed, [{ name: "run-film-notes", label: "Run Film notes from your brief", count: 1 }]);
  const copied = await ask({ reflection: "Use only what they said; add no plot, people, places, genre, mood or look of your own.",
    questions: [{ question: "How does the walk end?", options: ["She sits at the water", "She turns back"] }], actions: [] });
  assert.equal(copied.conversation.reading.provenance.delivery.delivered, false);
  assert.match(copied.text, /I have your idea, but my reply repeated my own working instructions word for word instead of answering you plainly\./);
  assert.ok(!copied.text.includes("add no plot"));
  assert.deepEqual(copied.conversation.reading.provenance.delivery.withheldBy, ["instruction-copy"]);
});

/* The header Director chat (the badge): its narration is read against the messages its pack gave the model. */
test("the header chat's narration reads a Studio id in words; one copying its instructions is withheld, saying why", async (context) => {
  const { POST: chat } = await import("@/app/api/director/chat/route");
  const created = await store.createProject({ name: `Plain header ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const narrate = async (answer) => {
    fakeBrain(context, answer);
    const response = await chat(new Request("http://sandbox/api/director/chat", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "What should I do next?", projectId: created.id }) }));
    const events = (await response.text()).split("\n").filter(Boolean).map(line => JSON.parse(line));
    context.mock.restoreAll();
    return events.filter(event => event.type === "token").map(event => event.text).join("");
  };
  const named = await narrate("The film-design-style step comes after the notes.");
  assert.match(named, /The Film style lock step comes after the notes\./);
  assert.ok(!named.includes("film-design-style"));
  const copied = await narrate("Ground every answer in it, referencing shots as #N by name. Nothing else is recorded.");
  assert.match(copied, /I withheld my own answer because it repeated my own working instructions word for word instead of answering you plainly\./);
  assert.ok(!copied.includes("Ground every answer"));
});

/*
 * THE REVIEW OF d1104688 (2026-11-24): the guard must never withhold or distort a correct answer. Each test below holds
 * one of its findings by behaviour; each guard and each exemption here has a mutation that fails it.
 */
const { DIRECTOR_ADVISOR_ONLY_MESSAGE } = await import("@/lib/director/authority");
const { directorStepWords } = await import("@/lib/director/pack-labels");
const { RND_FINDINGS } = await import("@/lib/rnd/findings");

test("a copied run counts only from the instructions its builders emitted; the capabilities, the facts and a quoted shot prompt are delivered", async () => {
  const film = await builtFilm();
  const prompt = "Bandwidth walks slowly along the wooden boards toward the still water at first light";
  const shot = { ...film.project.shots[2], prompt };
  const message = "Would a slow walk suit the jetty?";
  const pack = await buildDirectorContextPack({ project: { ...film.project, shots: [...film.project.shots.slice(0, 2), shot] }, production: film.production,
    productionSummary: film.production.summary, program: null, focusShot: shot, turns: [], message, hardwareProfileId: "dgx-spark", libraryCharacters: [] },
  { countTokens: qwenPromptTokens, budgetTokens: 8192 });
  const reading = readingOf(pack, message), system = pack.messages[0].content;
  for (const sentence of [`"${prompt}"`, "A suggestion saves no input and grants no GPU budget.",
    "Camera words guide direction, not reliable stillness, travel amount or subject retention.", DIRECTOR_ADVISOR_ONLY_MESSAGE]) {
    assert.ok(system.includes(sentence.replace(/^"|"$/g, "")), `precondition: the pack carries ${sentence}`);
    const answer = `Yes, a slow walk suits the jetty. ${sentence}`;
    assert.deepEqual(directorAnswerLeaks(answer, reading), [], sentence);
    assert.equal(directorPlainAnswer(answer, reading).text, answer, sentence);
  }
  /* The control: a line its builder emitted as an instruction is still a copy. */
  const copied = "Ask for the artist's actual next decision; never invent one.";
  assert.ok(pack.instructions.some(line => line.includes(copied)), "precondition: the head's own instruction line");
  assert.deepEqual(directorPlainAnswer(`Yes. ${copied}`, reading).withheld.map(row => row.class), ["instruction"]);
});

test("a run the facts or the artist's own words also carry is theirs, even where an instruction says it too", async () => {
  const film = await builtFilm(), line = "Ask for the artist's actual next decision; never invent one.";
  assert.deepEqual(directorAnswerLeaks(`As you put it: ${line}`, formerPack(film, `My rule for this film: ${line}`)), [], "the artist's own words");
  const fact = formerPack(film), sentence = "Ask for the artist's actual next decision; never invent one.";
  fact.messages[0] = { ...fact.messages[0], content: `${fact.messages[0].content}\n${DIRECTOR_RECORDS_DATA_LEAD}${JSON.stringify({ reading: { limitation: sentence } })}` };
  assert.deepEqual(directorAnswerLeaks(sentence, fact), [], "a sentence the records carry");
  assert.deepEqual(directorAnswerLeaks(sentence, formerPack(film)).map(leak => leak.class), ["instruction"], "control: carried by the instructions alone");
});

test("a heading inside the artist's own section continues it: its words are theirs", () => {
  const reading = { instructions: ["You are the Director of this film, and you advise the artist on the next decision."], artistText: "How should act one end?", messages: [
    { role: "system", content: ["You are the Director of this film, and you advise the artist on the next decision.", "", "## BRIEF", "Opening at dawn.", "## ACT ONE",
      "She walks to the SIGNAL_ROOM door at the far end.", "", "## CURRENT PRODUCTION", "Nothing is rendered yet."].join("\n") },
    { role: "user", content: "How should act one end?" }] };
  assert.deepEqual(directorAnswerLeaks("ACT ONE could end at the SIGNAL_ROOM door.", reading), []);
  assert.deepEqual(directorAnswerLeaks("See CURRENT PRODUCTION.", reading).map(leak => leak.class), ["heading"], "control: the pack's own heading");
});

test("an ask for ids is read only from the artist's own typed message, and only when it explicitly asks", async () => {
  for (const text of ["I want the ending to feel raw.", "Give it a receipt-like look.", "The metadata feels off; what should change?", "Did she hide the key?",
    "I'd like the light warmer.", "Show me a raw, unpolished feel.", "How should the receipt scene end?", "Show me the receipt scene again.", "That idea is lovely."])
    assert.equal(directorIdentitiesAsked(text), false, text);
  for (const text of ["What is the Run ID of Shot 3?", "Give me the ids.", "What is the hash of the still?", "What is its sha256?", "Show the receipt for Shot 2.",
    "Show me the raw records.", "What metadata for Shot 1 is recorded?", "What is the id of the clip?"]) assert.equal(directorIdentitiesAsked(text), true, text);
  /* The re-review's four explicit asks: each is an ask, and the answer that gives the id is delivered with it. */
  const film2 = await builtFilm(), id2 = film2.project.shots[1].id;
  for (const text of ["What is Shot 3's ID?", "Show me Shot 3's receipt.", "What's the fingerprint of Shot 2's still?", "What is the UUID of Shot 2?"]) {
    assert.equal(directorIdentitiesAsked(text), true, text);
    const plain = directorPlainAnswer(`Shot 2's id is ${id2}.`, formerPack(film2, text));
    assert.deepEqual(plain.withheld, [], text);
    assert.equal(plain.text, `Shot 2's id is ${id2}.`, text);
  }
  const film = await builtFilm(), answer = `The records are bound at ${STATE}.`;
  const reading = formerPack(film, "Make the ending feel raw.");
  reading.messages.splice(1, 0, { role: "user", content: "What is the Run ID of Shot 1?" }, { role: "assistant", content: "Shot 1 has no clip yet." });
  assert.deepEqual(directorPlainAnswer(answer, reading).withheld.map(row => row.class), ["record"], "an earlier turn's ask is not this message's");
  assert.deepEqual(directorPlainAnswer(answer, formerPack(film, "What is the hash of the records?")).withheld, [], "asked now, the hash is the answer");
});

test("an id with no artist words is replaced by its kind, a recipe version by what it is, and a carried citation by where it was measured", async () => {
  const film = await builtFilm(), reading = formerPack(film);
  reading.messages[0] = { ...reading.messages[0], content: `${reading.messages[0].content}\n${DIRECTOR_RECORDS_DATA_LEAD}${JSON.stringify({ shots: [{ stillPackageId: "klein-still-edit-v9", motionPackageId: "ltx-test-lane-v4" }] })}` };
  const plain = directorPlainAnswer("Shot 1 used klein-still-edit-v9, and its clip used ltx-test-lane-v4. The stills follow film-panel@11 and the plan film-shots@14.", reading);
  assert.equal(plain.text, `Shot 1 used a still workflow, and its clip used a motion workflow. The stills follow a version of the Film composer and the plan a version of ${directorStepWords("film-shots")}.`);
  assert.deepEqual(plain.renamed.map(row => [row.name, row.label]), [["klein-still-edit-v9", "a still workflow"], ["ltx-test-lane-v4", "a motion workflow"],
    ["film-panel@11", "a version of the Film composer"], ["film-shots@14", `a version of ${directorStepWords("film-shots")}`]]);
  assert.deepEqual(plain.withheld, []);
  const long = RND_FINDINGS.map(row => row.id).find(id => id.split("-").length >= 3), short = RND_FINDINGS.map(row => row.id).find(id => id.split("-").length < 3);
  const cited = directorPlainAnswer(`Measured here (§8dd and §8dg; ${long}): a push-in loses her, as finding ${short} says.`, reading);
  assert.equal(cited.text, "Measured here (this Studio's own measurements; a finding measured in this Studio): a push-in loses her, as a finding measured in this Studio says.");
  assert.deepEqual(cited.withheld, []);
});

test("an ordinary compound stays as written; the same id reads in words only where it stands as an id", () => {
  const reading = { messages: [{ role: "user", content: "How should the grade feel?" }], instructions: [], artistText: "How should the grade feel?" };
  for (const answer of ["Give it a soft film-look grade.", "A Film-Look grade would suit it.", "Keep the open-brief questions for later."]) {
    assert.equal(directorPlainAnswer(answer, reading).text, answer, answer);
    assert.deepEqual(directorPlainAnswer(answer, reading).renamed, [], answer);
  }
  const stage = directorStepWords("film-look");
  assert.equal(directorPlainAnswer("Open `film-look` next.", reading).text, `Open ${stage} next.`);
  assert.equal(directorPlainAnswer("The film-look step comes next.", reading).text, `The ${stage} step comes next.`);
  assert.equal(directorPlainAnswer("Then the stage film-look opens.", reading).text, `Then the stage ${stage} opens.`);
  assert.equal(directorPlainAnswer("The host is dgx-spark.", reading).text, "The host is DGX Spark.", "an id that is no English compound reads in words anywhere");
});

test("no pack sends a template placeholder to the model", async () => {
  const film = await builtFilm(), message = "What comes next?";
  const unread = { ...film.production, state: { ...film.production.state, retrieval: undefined } };
  for (const input of [{ production: film.production, productionSummary: film.production.summary }, { production: unread, productionSummary: film.production.summary },
    { production: undefined, productionSummary: undefined }, { production: film.production, productionSummary: film.production.summary, focusShot: film.project.shots[0], motionProposal: true }]) {
    const pack = await buildDirectorContextPack({ project: film.project, program: null, focusShot: null, turns: [], message, hardwareProfileId: "dgx-spark", libraryCharacters: [], ...input },
      { countTokens: qwenPromptTokens, budgetTokens: 8192 });
    for (const row of pack.messages) assert.ok(!row.content.includes("${"), `a placeholder reached the model: ${row.content.slice(row.content.indexOf("${") - 80, row.content.indexOf("${") + 40)}`);
  }
});

test("an instruction with facts inside it counts only its own words: the facts stay facts", () => {
  const fact = "Wren is a small being of light that drifts above the water at dusk (it)";
  const system = `Write the outline, keeping ${fact} exactly as the library records it. Refer to each by name and by that pronoun.`;
  const messages = [{ role: "system", content: system }, { role: "user", content: "A film about Wren." }];
  const answer = "Wren is a small being of light that drifts above the water at dusk, and it reaches the pier.";
  assert.deepEqual(directorInstructionPieces(system, [fact]), ["Write the outline, keeping ", " exactly as the library records it. Refer to each by name and by that pronoun."]);
  assert.deepEqual(directorAnswerLeaks(answer, { messages, artistText: "A film about Wren.", instructions: directorInstructionPieces(system, [fact]) }), []);
  assert.deepEqual(directorAnswerLeaks(answer, { messages, artistText: "A film about Wren.", instructions: [system] }).map(leak => leak.class), ["instruction"], "control: read as one instruction");
});

test("through the conversation, a progress update carries no word of the answer, plain or not (S1 delivery: progress only)", async () => {
  const { answerDirectorConversation } = await import("@/lib/director/conversation-server");
  const { startRoomPass } = await import("@/lib/brain/room-pass");
  const created = await store.createProject({ name: `Plain preview ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks from the farmhouse to the lake.", treatment: "She walks from the farmhouse to the lake at dawn." });
  await store.addShot(created.id, { label: "The jetty", prompt: "the jetty" });
  const project = await store.getProjectReadOnly(created.id);
  const previews = async (pieces) => {
    const seen = [];
    await answerDirectorConversation({ project, text: "Suggest how the ending could feel warmer.", focusShot: null, turns: [], onExecution: patch => { if (patch.phase === "generating") seen.push(patch); } }, {
      health: async () => true, contextTokens: async () => 16384, countTokens: async messages => Math.ceil(messages.map(row => row.content).join("\n").length / 4),
      listCharacters: async () => [], staleSketchPanelIds: async () => [], planningTable: async () => ({ body: { stages: [] } }), planningBuild: async () => ({ outcome: "blocked" }),
      startPass: startRoomPass,
      brain: async (messages, options) => { pieces.forEach((answerText, at) => options.onProgress?.({ pieces: at + 1, answerText, model: "fixture-chat" })); return pieces.at(-1); },
    });
    return seen;
  };
  const plain = await previews(["The film-design-sty", "The film-design-style step comes ", "The film-design-style step comes next."]);
  assert.deepEqual(plain.map(patch => [patch.answerPreview, patch.answerChars]), [["", 19], ["", 33], ["", 38]], "progress counts, no words");
  const copied = await previews(["You only advise. Never say or imply that you changed, ", "You only advise. Never say or imply that you changed, saved, accepted, rendered, queued or fixed anything."]);
  assert.ok(copied.length === 2 && copied.every(patch => patch.answerPreview === ""));
});

const conversationProject = async () => {
  const created = await store.createProject({ name: `Plain counts ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks from the farmhouse to the lake.", treatment: "She walks from the farmhouse to the lake at dawn." });
  await store.addShot(created.id, { label: "The farmhouse", prompt: "the farmhouse" });
  await store.addShot(created.id, { label: "The jetty", prompt: "the jetty" });
  return created;
};
const askRoute = async (context, created, answer, text = "Suggest how the ending could feel warmer.") => {
  const seen = fakeBrain(context, answer);
  const message = (await (await POST(post({ requestId: `plain-${randomUUID()}`, text }), { params: Promise.resolve({ projectId: created.id }) })).json()).assistantMessage;
  assert.equal(seen.completions.length, 1, "the model answered");
  context.mock.restoreAll();
  return message;
};

test("a count is checked only as \"name: number\"; ordinary uses of the word are delivered, and a wrong count is withheld as a wrong count", async (context) => {
  const created = await conversationProject();
  for (const answer of ["Shots: the jetty could hold a slower ending as the light warms.", "**Shots:** Shot 1 holds the farmhouse door and Shot 2 the jetty as the light warms.",
    "Key shots: 1 and 2 carry the walk to the water.", "So far, video clips made: 0; let the light warm at the jetty."]) {
    const delivered = await askRoute(context, created, answer);
    assert.equal(delivered.text, answer);
    assert.equal(delivered.conversation.reading.provenance.delivery.delivered, true, answer);
  }
  /* A wrong count names a real count, so it is never called a setting that does not exist (coordinator, 2026-11-24). */
  /*
   * R′ (2026-11-26), a behaviour change on a creative request (the route's disposition `story`): the guard's reason is kept,
   * and "This is the scripted guidance instead." — which no scripted guidance follows on a story turn — becomes "Ask again
   * for a fresh one.". Deploy 206's closing is asserted unchanged on a turn the route leaves to 206's path ("Tell me about the pier.").
   */
  for (const [text, closing] of [[undefined, "Ask again for a fresh one."], ["Tell me about the pier.", "This is the scripted guidance instead."]]) {
    for (const answer of ["So far, video clips made: 5; let the light warm at the jetty.", "So far, generatedVideoClips: 5; let the light warm at the jetty."]) {
      const wrong = await askRoute(context, created, answer, text);
      assert.equal(wrong.conversation.reading.provenance.delivery.delivered, false, answer);
      assert.ok(wrong.text.includes(`I withheld my own answer because it stated a count the project record does not hold (the record says video clips made: 0). ${closing}`), wrong.text);
      assert.ok(!wrong.text.includes("does not exist"), wrong.text);
      if (!text) assert.doesNotMatch(wrong.text, /scripted guidance/i, wrong.text);
      assert.deepEqual(wrong.conversation.reading.provenance.delivery.withheldBy, ["count-mismatch"], answer);
    }
    /* A real invented setting is said not to exist, without its words (S1 boundary disclosure audit). */
    const setting = await askRoute(context, created, "Set eyeOrientation: strict for the jetty.", text);
    assert.equal(setting.conversation.reading.provenance.delivery.delivered, false);
    assert.ok(setting.text.includes(`I withheld my own answer because it referred to a setting that does not exist in this app. ${closing}`), setting.text);
    assert.doesNotMatch(setting.text, /eye ?orientation|strict/i, "the setting it invented is not repeated");
    assert.ok(!setting.text.includes("stated a count"));
    assert.ok(setting.conversation.reading.provenance.delivery.withheldBy.includes("invented-setting"));
  }
});

test("the withheld lead names a wrong count as a count and an invented setting as a setting, never in the answer's words", () => {
  const counts = { shotCount: 2, generatedStills: 0, generatedVideoClips: 0 };
  assert.deepEqual(directorCountMismatches("Video Clips Made: 5. stills made: 0, shotCount: 3, generatedVideoClips: 0.5", counts),
    [{ label: "shots built", said: 3, recorded: 2 }, { label: "video clips made", said: 5, recorded: 0 }], "case-insensitive, either form, whole numbers only");
  const wrong = directorCountMismatches("video clips made: 5", counts);
  assert.equal(directorWithheldLead({ invented: [], counts: wrong, leaks: [], claims: false }),
    "I withheld my own answer because it stated a count the project record does not hold (the record says video clips made: 0). This is the scripted guidance instead.");
  assert.equal(directorWithheldLead({ invented: ["eyeOrientation: strict"], leaks: [], claims: false }),
    "I withheld my own answer because it referred to a setting that does not exist in this app. This is the scripted guidance instead.");
  /* A story turn (R′): the same reason; it asks again instead of promising scripted guidance, and names no records reading. */
  assert.equal(directorWithheldLead({ invented: [], counts: wrong, leaks: [], claims: false, story: true }),
    "I withheld my own answer because it stated a count the project record does not hold (the record says video clips made: 0). Ask again for a fresh one.");
  assert.equal(directorWithheldLead({ invented: [], leaks: [], claims: true, story: true }), "I withheld this suggestion because its factual claims could not be verified. No action was applied.");
  assert.equal(directorWithheldLead({ invented: [], leaks: [], claims: true }), "I withheld this suggestion because its factual claims could not be verified against the current records. No action was applied.");
  assert.equal(directorWithheldLead({ invented: ["eyeOrientation: strict"], counts: wrong, leaks: [], claims: false }),
    "I withheld my own answer because it referred to a setting that does not exist in this app and stated a count the project record does not hold (the record says video clips made: 0). This is the scripted guidance instead.");
});

test("a citation an old reply carried in the window passes the citation check and reaches the artist in words", async (context) => {
  const created = await conversationProject();
  const { appendDirectorMessage } = await import("@/lib/projects/director");
  await appendDirectorMessage(created.id, { role: "user", shotId: null, shotLabel: null, text: "Can the view push in toward the jetty?" });
  await appendDirectorMessage(created.id, { role: "assistant", shotId: null, shotLabel: null, text: "Measured in this Studio (§8dd): a push-in toward the place loses the person in frame." });
  const answer = await askRoute(context, created, "As measured before (§8dd), a push-in would lose her, so let the light warm instead.");
  assert.equal(answer.text, "As measured before (this Studio's own measurements), a push-in would lose her, so let the light warm instead.");
  assert.deepEqual(answer.conversation.reading.provenance.delivery.renamed, [{ name: "§8dd", label: "this Studio's own measurements", count: 1 }]);
});

test("the header chat and the first conversation check the model's own words: an invented setting as a setting, a wrong count as a count", async (context) => {
  const { POST: chat } = await import("@/app/api/director/chat/route");
  const created = await store.createProject({ name: `Plain header count ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const narrate = async (answer) => {
    fakeBrain(context, answer);
    const response = await chat(new Request("http://sandbox/api/director/chat", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "How many clips do I have?", projectId: created.id }) }));
    const text = (await response.text()).split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(event => event.type === "token").map(event => event.text).join("");
    context.mock.restoreAll();
    return text;
  };
  const count = await narrate("You have generatedVideoClips: 5 so far; let the light warm.");
  assert.ok(count.includes("I withheld my own answer. It stated a count the project record does not hold (the record says video clips made: 0)."), count);
  assert.ok(!count.includes("does not exist") && !count.includes("5 so far"));
  /* Renamed first, "generatedVideoClips: auto" would read "video clips made: auto" and pass the setting check. */
  const setting = await narrate("Set generatedVideoClips: auto for the jetty.");
  assert.match(setting, /I withheld my own answer\. It referred to a setting that does not exist in this app/);
  assert.ok(!setting.includes("for the jetty"));
  const truthful = await narrate("You have generatedVideoClips: 0 so far; let the light warm.");
  assert.ok(truthful.includes("You have video clips made: 0 so far; let the light warm."), truthful);
  assert.ok(!truthful.includes("withheld"));

  const starter = async (reflection) => {
    const first = await store.createProject({ name: `Plain first count ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
    await store.updateProject(first.id, { brief: "She walks from the farmhouse to the lake at dawn." });
    fakeBrain(context, JSON.stringify({ reflection, questions: [], actions: [] }));
    const message = (await (await POST(post({ requestId: `first-${randomUUID()}`, text: "She walks from the farmhouse to the lake at dawn." }),
      { params: Promise.resolve({ projectId: first.id }) })).json()).assistantMessage;
    context.mock.restoreAll();
    return message;
  };
  const firstCount = await starter("A dawn walk to the lake, with generatedVideoClips: 5 so far.");
  assert.equal(firstCount.conversation.reading.provenance.delivery.delivered, false);
  assert.ok(firstCount.text.includes("I have your idea, but my reply stated a count the project record does not hold (the record says video clips made: 0)."), firstCount.text);
  assert.ok(!firstCount.text.includes("5 so far"));
  assert.deepEqual(firstCount.conversation.reading.provenance.delivery.withheldBy, ["count-mismatch"]);
  const firstSetting = await starter("A dawn walk to the lake, with generatedVideoClips: auto.");
  assert.equal(firstSetting.conversation.reading.provenance.delivery.delivered, false);
  assert.deepEqual(firstSetting.conversation.reading.provenance.delivery.withheldBy, ["invented-setting"]);
  assert.ok(!firstSetting.text.includes("stated a count"));
});

test("a first reply that repeats what a press does is delivered: an action's meaning is a fact, not an instruction", async (context) => {
  const created = await store.createProject({ name: `Plain first meaning ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks from the farmhouse to the lake at dawn." });
  const reflection = "A dawn walk to the lake; the next step can read the artist's brief as it is, without drafting a new story, into scene notes for review.";
  const seen = fakeBrain(context, JSON.stringify({ reflection, questions: [], actions: [] }));
  const message = (await (await POST(post({ requestId: `first-${randomUUID()}`, text: "She walks from the farmhouse to the lake at dawn." }),
    { params: Promise.resolve({ projectId: created.id }) })).json()).assistantMessage;
  context.mock.restoreAll();
  assert.ok(seen.completions[0].messages[0].content.includes("read the artist's brief as it is, without drafting a new story, into scene notes for review"), "precondition: the meaning is in the rules");
  assert.equal(message.conversation.starter.reflection, reflection);
  assert.equal(message.conversation.reading.provenance.delivery.delivered, true);
});

/*
 * THE RE-REVIEW OF 86005b0f (2026-11-24). A copied run counts only from a DIRECTIVE to the model; a statement of how the
 * app or its records work is a fact the artist may hear, even in instruction text. Package ids read as their kind in
 * any pack shape, and a replaced name reads as a sentence.
 */
const { directorDirectiveParts } = await import("@/lib/director/plain-names");

test("only a directive in the instruction text is a copy: a restated rule of how the records work is delivered", async () => {
  assert.deepEqual(directorDirectiveParts("Read the project record before answering. Missing, unread or null evidence is not approval. Ask for the artist's actual next decision; never invent one."),
    { directive: ["Read the project record before answering.", "Ask for the artist's actual next decision never invent one."], facts: ["Missing, unread or null evidence is not approval."] });
  assert.deepEqual(directorDirectiveParts("A source's second half starts halfway through its native frames; ask if the exact boundary is fractional."),
    { directive: ["ask if the exact boundary is fractional."], facts: ["A source's second half starts halfway through its native frames"] });
  const film = await builtFilm(), message = "Has anyone approved Shot 2?";
  const pack = await packFor(film, message), reading = readingOf(pack, message);
  for (const sentence of ["A simulated filmmaker's agent verdict is not the owner's personal artistic approval.",
    "Missing, unread or null evidence is not approval, success, installation or idle capacity.",
    "A bound review verdict applies only to its current Run and image hash, with its recorded actor and original limitations."]) {
    assert.ok(pack.instructions.some(line => line.includes(sentence)), `precondition: the head says ${sentence}`);
    const answer = `Not yet. ${sentence}`;
    assert.deepEqual(directorPlainAnswer(answer, reading).withheld, [], sentence);
    assert.equal(directorPlainAnswer(answer, reading).text, answer, sentence);
  }
  for (const copied of ["Ask for the artist's actual next decision; never invent one.", "Do not claim, promise or offer to edit, accept, queue or generate anything."]) {
    assert.ok(pack.instructions.some(line => line.includes(copied)), `precondition: the head says ${copied}`);
    assert.deepEqual(directorPlainAnswer(`Not yet. ${copied}`, reading).withheld.map(row => row.class), ["instruction"], copied);
  }
});

test("a package id reads as its workflow kind in a large Film's compact rows and in the full rows", async () => {
  const keyframe = "qwen-image-edit-2511-project-keyframe", answer = `Shot 1's still came from ${keyframe}.`;
  /* A large Film's compact tier lists the packages its Shots used as [id, status, onThisHost] rows under "packages". */
  const large = await builtFilm({ labels: Array.from({ length: 40 }, (_, at) => `Lake Jetty: Bandwidth at the water, beat ${at + 1}`) });
  const message = "Hello. What can you help me with on this film?";
  const compact = await buildDirectorContextPack({ project: large.project, production: large.production, productionSummary: large.production.summary, program: null,
    focusShot: null, turns: [], message, hardwareProfileId: "dgx-spark", libraryCharacters: [] }, { countTokens: qwenPromptTokens, budgetTokens: 4096 });
  const row = '["ltx25-i2v-two-stage-crf12","sovereign","eligible"]';
  assert.ok(compact.messages[0].content.includes(`"packageColumns":["id","operationalStatus","onThisHost"],"packages":[${row}]`), "precondition: the compact tier lists packages as rows");
  /* The same row for a still package, as a Film whose stills came from it reads. */
  const reading = readingOf({ ...compact, messages: [{ ...compact.messages[0], content: compact.messages[0].content.replace(row, `["${keyframe}","sovereign","eligible"]`) },
    ...compact.messages.slice(1)] }, message);
  const plain = directorPlainAnswer(answer, reading);
  assert.equal(plain.text, "Shot 1's still came from a still workflow.");
  assert.deepEqual(plain.renamed.map(row => [row.name, row.label]), [[keyframe, "a still workflow"]]);
  /* The full tier carries each package as an object; its id reads as its kind, not as an internal record name. */
  const full = formerPack(await builtFilm());
  full.messages[0] = { ...full.messages[0], content: `${full.messages[0].content}\n${DIRECTOR_RECORDS_DATA_LEAD}${JSON.stringify({ hardware: { packages: [{ id: keyframe, operationalStatus: "sovereign", hostEligible: true }] } })}` };
  assert.deepEqual(directorPlainAnswer(answer, full).renamed.map(row => [row.name, row.label]), [[keyframe, "a still workflow"]]);
  assert.equal(directorPlainAnswer(answer, full).text, "Shot 1's still came from a still workflow.");
});

test("a replaced name reads as a sentence: one article, and the word it already says once", async () => {
  const reading = formerPack(await builtFilm());
  assert.equal(directorPlainAnswer("Shot 3 used the film-panel@11 composer.", reading).text, "Shot 3 used the version of the Film composer.");
  assert.equal(directorPlainAnswer("It came from the qwen-image-edit-2511-project-keyframe workflow.", reading).text, "It came from the still workflow.");
  assert.equal(directorPlainAnswer("Then film-panel@11 composes it.", reading).text, "Then a version of the Film composer composes it.", "no article before it: the label keeps its own");
  /* Third check (b62e4938): only a word repeating the label's last word is said once, never one from its middle, and
     "records" after "the project record" takes its place. */
  assert.equal(directorPlainAnswer("Run run-film-notes from the toolbar.", reading).text, "Run Film notes from your brief from the toolbar.");
  assert.equal(directorPlainAnswer("As CURRENT_PRODUCTION records show, nothing is rendered yet.", reading).text, "As the project records show, nothing is rendered yet.");
  assert.equal(directorPlainAnswer("CURRENT_PRODUCTION shows 3 stills.", reading).text, "The project record shows 3 stills.");
});

test("a builder's output-format and schema blocks are directives whole: a verbatim copy is withheld, a restated fact is not", async () => {
  /* The motion specialist's reply format, marked at its source. */
  const film = await builtFilm(), message = "Please prepare a corrected motion instruction for Shot 1.";
  const motion = await buildDirectorContextPack({ project: film.project, production: film.production, productionSummary: film.production.summary, program: null,
    focusShot: film.project.shots[0], turns: [], message, hardwareProfileId: "dgx-spark", libraryCharacters: [], motionProposal: true }, { countTokens: qwenPromptTokens, budgetTokens: 8192 });
  const reading = readingOf(motion, message);
  for (const copied of ["In real fields.*.text use this Shot's accepted unnamed forms alone: no names, aliases or identity parentheses.",
    "action.text describes physical subject movement and its intended ending only."]) {
    assert.ok(motion.messages[0].content.includes(copied), `precondition: the format says ${copied}`);
    assert.deepEqual(directorPlainAnswer(`Review this. ${copied}`, reading).withheld.map(row => row.class), ["instruction"], copied);
  }
  for (const fact of ["Reserving a later Shot's distinct event does not cancel this Shot's artist-requested preparatory action.",
    "A draft changes nothing and grants no render allowance or visual approval."]) {
    assert.ok(motion.messages[0].content.includes(fact), `precondition: the rules say ${fact}`);
    assert.deepEqual(directorPlainAnswer(`Review this. ${fact}`, reading).withheld, [], fact);
  }
  /* The first reply's response schema, marked at its source; what a press does stays a fact. */
  const { directorStarterMessages, directorStarterReadingInstructions } = await import("@/lib/director/conversation-server");
  const { directorStarterActions } = await import("@/lib/director/first-conversation");
  const p0 = { ...film.project, shots: [] }, actions = directorStarterActions(p0), text = "She walks from the farmhouse to the lake at dawn.";
  const starter = { messages: directorStarterMessages({ project: p0, text, turns: [], draftTitle: null, library: { characters: [], locations: [] }, actions }),
    instructions: directorStarterReadingInstructions(actions), artistText: text };
  for (const copied of ["one short sentence that says the artist's idea back in plain words, so they can see you understood it.",
    "up to three short questions whose answers would most change this film.", "up to three next steps the artist could take now, chosen only from these ids"]) {
    assert.ok(starter.messages[0].content.includes(copied), `precondition: the schema says ${copied}`);
    assert.deepEqual(directorPlainAnswer(`A dawn walk. ${copied}`, starter).withheld.map(row => row.class), ["instruction"], copied);
  }
  /* A leading "In …" phrase is skipped without a comma; one followed by an auxiliary is not an imperative. */
  assert.deepEqual(directorDirectiveParts("In real fields.*.text use this Shot's accepted unnamed forms alone: no names.").directive,
    ["In real fields.*.text use this Shot's accepted unnamed forms alone"]);
  assert.deepEqual(directorDirectiveParts("In this conversation the artist can answer the current question.").directive, []);
});
