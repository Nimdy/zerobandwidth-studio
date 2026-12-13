/**
 * A FILM'S STEP, SAID ONCE IN THE DIRECTOR'S PACK (director architecture gap analysis P1a, 2026-11-24).
 *
 * The blind grade of deploy 200 found the pack saying "2 of 9 steps done. Current step: Motion" for the live
 * evaluation's test Film, whose card says "Step 6 of 7 · Motion", and its records listing the style lock and the cast as
 * the next stages over that Motion step, for a Film that never entered planning. On the story breakdown the same list
 * left out the story breakdown and the three looks, so it named the style lock and the cast as "next" there too. A
 * Film's step in the pack is now the card's, read by `readDirectorFilmStep` from the one decision in `film-walk.ts`, and
 * the open stages are the card's walk: none once the card goes to production.
 *
 * These read what the pack presents and what the conversation hands the model; no model is called.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.BRAIN_URL = "http://brain.test";
/* The Spark's reading: its compact tier is what lets a 40-Shot Film's records fit the 4B's budget (tests/setup.mjs pins the 5090). */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const { testFilm, testFilmInput, TEST_FILM_PROBES } = await import("./director-test-film-fixture.mjs");
const { qwenPromptTokens } = await import("./qwen-token-estimate.mjs");
const { buildDirectorContextPack } = await import("@/lib/director/context-pack");
const { DIRECTOR_PACK_HEADINGS: H, DIRECTOR_RECORDS_DATA_LEAD } = await import("@/lib/director/pack-labels");
const { readDirectorFilmStep, directorProgramFromReads } = await import("@/lib/director/film-step-server");
const { filmStepWords } = await import("@/lib/director/film-next-step");
const { planningStageName } = await import("@/lib/projects/planning/planning-card-model");
const { answerDirectorConversation } = await import("@/lib/director/conversation-server");

const BUDGET = 4096;
const keyRow = (fields) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [],
  staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const stageRow = (stage, kind, keys) => ({ stage, kind, applicable: true, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: false, keysError: null, keys });
const waiting = (stage, kind) => stageRow(stage, kind, [keyRow({ status: "waiting-upstream", missingSummary: "Film notes" })]);
/* Deploy 200's P1 stage table, read off its pre-turn snapshot: notes ready, the rest waiting, three stages with no key yet. */
const DEPLOY_200_STAGES = () => [stageRow("film-notes", "film.notes", [keyRow({ status: "ready" })]), waiting("film-look", "film.look"),
  waiting("film-design-style", "film.design.style"), waiting("film-design-presence", "film.design.presence"), stageRow("film-design-place", "film.design.place", []),
  waiting("film-design-props", "film.design.props"), waiting("film-design-angles", "film.design.angles"), waiting("film-scenes", "film.scenes"),
  stageRow("film-blocking", "film.blocking", []), stageRow("film-shots", "film.shots", [])];

/** A Film with these Shots and this stage table, its program read as the conversation reads it. */
async function filmWith({ stages, shots = true } = {}) {
  const film = await testFilm();
  const project = shots ? film.project : { ...film.project, shots: [] };
  const production = { ...film.production, state: { ...film.production.state, planningStages: stages ?? film.production.state.planningStages,
    ...(shots ? {} : { production: { shots: [], stillCount: 0, clipCount: 0, nextStep: "" }, retrieval: { ...film.production.state.retrieval, shots: [] } }) } };
  const program = directorProgramFromReads(project, [], { staleSketchPanelIds: [], planningStages: production.state.planningStages, planningBuild: null, planningError: null });
  return { ...film, project, production, program };
}
/** The card's own step, read by the real reader with its stores answered (no board, no place picture). */
const cardStep = (film) => readDirectorFilmStep(film.project, film.production, { listCharacters: async () => [], staleSketchPanelIds: async () => [],
  planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null });
async function pack(film, message, { withStep = true } = {}) {
  const reading = withStep ? await cardStep(film) : null;
  const input = { ...testFilmInput({ ...film, program: reading?.program ?? film.program }, message), filmStep: reading?.step ?? null };
  return { reading, pack: await buildDirectorContextPack(input, { countTokens: qwenPromptTokens, budgetTokens: BUDGET }) };
}
const system = (built) => built.messages[0].content;
function stepsText(built) {
  const text = system(built), start = text.indexOf(`## ${H.program.heading}\n`);
  assert.ok(start >= 0, "the pack has its steps section");
  const body = text.slice(start + `## ${H.program.heading}\n`.length), end = body.indexOf("\n\n## ");
  return end < 0 ? body : body.slice(0, end);
}
const records = (built) => {
  const text = system(built);
  return JSON.parse(text.slice(text.indexOf(DIRECTOR_RECORDS_DATA_LEAD) + DIRECTOR_RECORDS_DATA_LEAD.length).split("\n")[0]);
};
/** Every statement of a step count in the pack: the card's "Step N of M", and any "N of M steps". */
const stepCounts = (built) => [...system(built).matchAll(/\bStep \d+ of \d+\b|\b\d+ of \d+ steps\b/gi)].map(match => match[0]);

test("the live evaluation's P1 Film (Shots, no planning) says the card's step once, and no planning stage comes next", async () => {
  for (const [shape, stages] of [["deploy 198", undefined], ["deploy 200", DEPLOY_200_STAGES()]]) {
    const film = await filmWith({ stages });
    for (const probe of ["P1-X-continuity", "P1-X-fixplan", "P1-T-greet", "P1-C-warm", "P1-O-longer"]) {
      const { reading, pack: built } = await pack(film, TEST_FILM_PROBES[probe]);
      assert.equal(filmStepWords(reading.step), "Step 6 of 7 · Motion", `${shape}: the card's own step`);
      assert.deepEqual(stepCounts(built), ["Step 6 of 7"], `${shape} ${probe}: one step count in the whole pack, the card's`);
      const steps = stepsText(built);
      /* v1's words, the card's title and body included: the A2 blind ablation measured them (28 of 38 correct against 14 compact). */
      assert.ok(steps.startsWith(`Where the film is: Step 6 of 7 · Motion — ${reading.step.title}.\n${reading.step.body}\n`), `${shape} ${probe}: ${steps}`);
      assert.match(steps, /\nFilm planning never ran for this film, so no planning stage comes next\./);
      assert.doesNotMatch(steps, /checklist|Film notes|Film look and style|Film cast/, `${shape} ${probe}: no planning step is listed for a film that never entered planning`);
      assert.deepEqual(records(built).nextStages, [], `${shape} ${probe}: no planning stage is next`);
    }
  }
});

test("a Film being planned lists the card's open stages in its walk, the story breakdown and the three looks included", async () => {
  const film = await filmWith({ shots: false, stages: [stageRow("film-notes", "film.notes", [keyRow({ status: "draft", draftIds: ["notes-1"] })]),
    waiting("film-look", "film.look"), waiting("film-design-style", "film.design.style"), waiting("film-design-presence", "film.design.presence")] });
  const { reading, pack: built } = await pack(film, "What should this film feel like when she reaches the jetty?");
  assert.equal(reading.step.step.name, "Story", "the card is on the story");
  assert.deepEqual(records(built).nextStages.map(row => row.stage), ["film-notes", "film-look"].map(planningStageName),
    "the story breakdown and the three looks lead, as the card walks them");
  assert.deepEqual(stepCounts(built), [filmStepWords(reading.step).replace(/ · .*/, "")]);
  assert.ok(stepsText(built).startsWith(`Where the film is: ${filmStepWords(reading.step)} — `), stepsText(built));
  assert.doesNotMatch(stepsText(built), /planning never ran/);
});

test("a Film being planned that has Shots stays in planning: the card's planning step, never production", async () => {
  const film = await filmWith({ stages: [stageRow("film-notes", "film.notes", [keyRow({ status: "accepted", acceptedId: "notes-1", acceptedVersion: 1 })]),
    stageRow("film-look", "film.look", [keyRow({ status: "ready" })]), waiting("film-design-style", "film.design.style"), waiting("film-design-presence", "film.design.presence")] });
  const { reading, pack: built } = await pack(film, TEST_FILM_PROBES["P1-X-continuity"]);
  assert.equal(filmStepWords(reading.step), "Step 2 of 7 · Look");
  assert.deepEqual(stepCounts(built), ["Step 2 of 7"]);
  assert.deepEqual(records(built).nextStages.map(row => row.stage), ["film-look", "film-design-style"].map(planningStageName), "the accepted notes are never next");
  const steps = stepsText(built);
  assert.ok(steps.startsWith("Where the film is: Step 2 of 7 · Look — "), steps);
  assert.match(steps, /Done: Film clock; Film notes; Stills\./, "the checklist names what is done, planning and production alike");
});

test("a Film whose step could not be read says the program's current step, and no count", async () => {
  const film = await filmWith();
  const { pack: built } = await pack(film, TEST_FILM_PROBES["P1-X-continuity"], { withStep: false });
  assert.deepEqual(stepCounts(built), []);
  assert.ok(stepsText(built).startsWith("The film's current step: Motion, worked on the Motion stage.\n"), stepsText(built));
});

test("the conversation hands the model the card's step, read beside the program from the same stage table", async () => {
  const film = await filmWith();
  const captured = [];
  const deps = { health: async () => true, contextTokens: async () => 16_384, countTokens: async (messages) => qwenPromptTokens(messages),
    brain: async (messages) => { captured.push(messages); return "Shots 28 to 40 are labelled Lake Jetty."; },
    startPass: (_input, d) => ({ id: "film-step-pass", pass: "director", projectId: film.project.id, calls: [], attempt() {}, finish() {}, chat: (messages, options) => d.brain(messages, options) }),
    listCharacters: async () => [], staleSketchPanelIds: async () => [],
    planningTable: async () => ({ body: { stages: film.production.state.planningStages } }), planningBuild: async () => ({ outcome: "missing" }),
    filmStep: (project, snapshot) => readDirectorFilmStep(project, snapshot, { listCharacters: async () => [], staleSketchPanelIds: async () => [],
      planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null }) };
  const answer = await answerDirectorConversation({ project: film.project, text: TEST_FILM_PROBES["P1-X-continuity"], focusShot: null, turns: [], fieldSummary: "",
    productionSummary: film.production.summary, production: film.production }, deps);
  assert.equal(captured.length, 1, `the model was asked once (${answer.source}: ${answer.reading?.error ?? ""})`);
  const prompt = captured[0][0].content;
  assert.match(prompt, /Where the film is: Step 6 of 7 · Motion — /);
  assert.deepEqual([...prompt.matchAll(/\bStep \d+ of \d+\b|\b\d+ of \d+ steps\b/gi)].map(match => match[0]), ["Step 6 of 7"]);
});

/*
 * THE PROGRAM'S CURRENT STEP SPEAKS ONLY WHERE IT IS THE CARD'S. The card can stop on another step than the program's
 * (a pass at work, the cast the look needs, the places' views); the program's lines about its own step are then left
 * out, so the pack never says two current steps.
 */
test("where the card's step is not the program's, the program's own lines about its step are left out", async () => {
  const film = await filmWith({ stages: [stageRow("film-notes", "film.notes", [keyRow({ status: "accepted", acceptedId: "notes-1", acceptedVersion: 1 })]),
    stageRow("film-look", "film.look", [keyRow({ status: "ready" })]), waiting("film-design-style", "film.design.style"), waiting("film-design-presence", "film.design.presence")] });
  const reading = await cardStep(film);
  assert.equal(reading.program.current.stage, "look");
  const elsewhere = { ...reading.step, tab: "references", step: { number: 3, of: 7, name: "Cast and places" } };
  const input = { ...testFilmInput({ ...film, program: reading.program }, TEST_FILM_PROBES["P1-X-continuity"]), filmStep: elsewhere };
  const built = await buildDirectorContextPack(input, { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
  const steps = stepsText(built);
  assert.ok(steps.startsWith("Where the film is: Step 3 of 7 · Cast and places — "), steps);
  for (const line of reading.program.current.say) assert.ok(!steps.includes(line), `the program's line about its own step is left out: ${line}`);
  assert.doesNotMatch(steps, /The ask:/, "and its ask");
  const here = await buildDirectorContextPack({ ...input, filmStep: reading.step }, { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
  for (const line of reading.program.current.say) assert.ok(stepsText(here).includes(line), "on its own step the program speaks");
});

/* The section the pack had before P1a, for the same program: what the compact form may not exceed. */
const STAGE_WORDS = { brief: "Brief", look: "Look", references: "References", board: "Board", still: "Still", motion: "Motion", edit: "Edit" };
const formerSteps = (program, input) => {
  const current = program.current;
  return `## ${H.program.heading}\n${program.done} of ${program.total} steps done. Current step: ${current.label}${current.of ? ` (${current.of.done} of ${current.of.total})` : ""}, worked on the ${STAGE_WORDS[current.stage]} stage.\n`
    + [...current.say, input.productionSummary ? `The current artist question and permitted actions are recorded in ${H.production.inline}. Keep the interaction in this conversation.` : `The ask: ${current.ask}`].join("\n");
};

/*
 * THE REVIEW'S TIGHT CASE: the test Film being planned (notes accepted, looks ready), a treatment and eight turns, at
 * 4,096. The former pack's sections, read on main d07e241 with this same fixture and counter (grounding unit A evidence,
 * `checks/tight-case-base.txt`), are the floor: no section the pack carried before reads less than it did there.
 */
const TIGHT_TURNS = Array.from({ length: 8 }, (_, at) => at % 2
  ? { role: "assistant", text: "The film is planned from its story first: the story breakdown is accepted and three looks are ready to be written. Each look is a different way the film could feel. ".repeat(3) }
  : { role: "user", text: `What happens next with part ${at + 1} of the film?` });
const TIGHT_FLOOR = {
  3: { "P1-X-continuity": { treatment: ["whole", 428], "film-now": ["whole", 1], operations: ["shortened", 2], conversation: ["whole", 8], production: ["shortened", 1] },
    "P1-O-longer": { treatment: ["whole", 428], "film-now": ["whole", 1], operations: ["whole", 2], conversation: ["whole", 8], production: ["shortened", 1] } },
  4: { "P1-X-continuity": { treatment: ["whole", 571], "film-now": ["whole", 1], operations: ["shortened", 1], conversation: ["whole", 8], production: ["shortened", 1] },
    "P1-O-longer": { treatment: ["whole", 571], "film-now": ["whole", 1], operations: ["shortened", 1], conversation: ["whole", 8], production: ["shortened", 1] } },
};
test("on the review's tight case no section reads less than it did before the step was said once", async () => {
  const stages = [stageRow("film-notes", "film.notes", [keyRow({ status: "accepted", acceptedId: "notes-1", acceptedVersion: 1 })]), stageRow("film-look", "film.look", [keyRow({ status: "ready" })]),
    waiting("film-design-style", "film.design.style"), waiting("film-design-presence", "film.design.presence")];
  for (const [repeat, probes] of Object.entries(TIGHT_FLOOR)) for (const [probe, floor] of Object.entries(probes)) {
    const film = await filmWith({ stages });
    const project = { ...film.project, treatment: "Bandwidth leaves the Stone Farmhouse before the light comes up. She stops at the heavy wooden door and listens to the house settle behind her. ".repeat(Number(repeat)) };
    const production = { ...film.production, summary: "Film planning: the story breakdown is accepted." };
    const reading = await readDirectorFilmStep(project, production, { listCharacters: async () => [], staleSketchPanelIds: async () => [], planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null });
    const input = { ...testFilmInput({ ...film, project, production, program: reading.program }, TEST_FILM_PROBES[probe], { turns: TIGHT_TURNS }), filmStep: reading.step };
    const built = await buildDirectorContextPack(input, { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
    /* The full steps would cut the operations here, so the pack carries the compact form, no longer than the former section. */
    assert.ok(stepsText(built).startsWith("Film step: Step 2 of 7 · Look. Accepted planning stages: 1 of 4.\n"), `treatment x${repeat}, ${probe}: ${stepsText(built)}`);
    assert.ok(built.sections.find(row => row.id === "program").tokens <= qwenPromptTokens([{ role: "system", content: formerSteps(reading.program, input) }]));
    const rank = { omitted: 0, shortened: 1, whole: 2 };
    for (const [id, [status, shown]] of Object.entries(floor)) {
      const row = built.sections.find(section => section.id === id);
      assert.ok(rank[row.status] > rank[status] || rank[row.status] === rank[status] && row.shown >= shown,
        `treatment x${repeat}, ${probe}: ${id} reads ${row.status} ${row.shown}, the former pack ${status} ${shown}`);
    }
  }
});

/*
 * THE COMPACT FORM ONLY WHERE THE OPERATIONS WOULD BE CUT (guard 2). With room the pack is v1's, the card's title and
 * body and the checklist included; the tight case above is where the compact form is used.
 */
test("the compact steps are used only when the full ones would cut the operations", async () => {
  const stages = [stageRow("film-notes", "film.notes", [keyRow({ status: "accepted", acceptedId: "notes-1", acceptedVersion: 1 })]), stageRow("film-look", "film.look", [keyRow({ status: "ready" })]),
    waiting("film-design-style", "film.design.style"), waiting("film-design-presence", "film.design.presence")];
  const film = await filmWith({ stages });
  const production = { ...film.production, summary: "Film planning: the story breakdown is accepted." };
  const reading = await readDirectorFilmStep(film.project, production, { listCharacters: async () => [], staleSketchPanelIds: async () => [], planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null });
  const roomy = await buildDirectorContextPack({ ...testFilmInput({ ...film, production, program: reading.program }, TEST_FILM_PROBES["P1-X-continuity"]), filmStep: reading.step },
    { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
  assert.equal(roomy.sections.find(row => row.id === "operations").status, "whole");
  assert.ok(stepsText(roomy).startsWith(`Where the film is: Step 2 of 7 · Look — ${reading.step.title}`), "with room, v1's words");
  assert.match(stepsText(roomy), /\nThe Director's checklist says what is accepted or made, not where the film is\. Done: Film clock; Film notes; Stills\./);
});
