/**
 * THE DIRECTOR'S CONTEXT PACK (#154): a token-budgeted read of the project,
 * stable sections first, capabilities always kept, and every shortened or
 * left-out section saying so with its counts inside the pack itself.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject, mkShot } from "./helpers.mjs";
import { artistDirection, artistIdentityInput } from "./artist-direction-fixture.mjs";
import {
  buildDirectorContextPack,
  directorPackBudgetTokens,
  directorRetrievedStateReading,
  DIRECTOR_MAX_TURNS,
} from "@/lib/director/context-pack";
import { directorProgram } from "@/lib/director/program";
import { DIRECTOR_ADVISOR_ONLY_MESSAGE } from "@/lib/director/authority";
import { directorMessages } from "@/lib/brain/prompts";
import { filmLookFixture } from "./film-design-fixture.mjs";
import { DIRECTOR_PACK_HEADINGS as H, DIRECTOR_RECORDS_DATA_LEAD } from "@/lib/director/pack-labels";

/* The project records as data, read off the pack by the lead the pack writes before them. */
const RECORDS_DATA = new RegExp(`${DIRECTOR_RECORDS_DATA_LEAD}([^\\n]+)`);

/* The brain's own counting rule, as `brainPromptTokens` applies it: content joined, a template charge per message. */
const countTokens = (messages) => Math.ceil(messages.map((message) => message.content).join("\n").length / 4) + messages.length * 8;

const REF = (filename) => ({ filename, subfolder: "tests", type: "output" });
const drawingInput = { role: "composition", origin: { kind: "drawing", panelId: "p2", runId: "run-1" }, ref: REF("drawing.png"), sha256: "b".repeat(64), byteLength: 10 };
const identityInput = { ...artistIdentityInput, origin: { ...artistIdentityInput.origin, view: "body" } };
const INSTRUCTION = "Use Image 1 for the composition, viewpoint, placement and pose.\n\nUse Image 2 for the subject's identity.\n\nZero stands at the far rail, lit from below by the rings; the water holds still.";
const MOTION = "The rings turn slowly behind her while the water stays glass-still; the camera holds its framing throughout.";
const LONG_BEAT = "She steps to the rail and waits while the first ring rises out of the water behind her, turning once before it settles into the sky above the pier.";

function panel(order, sceneNumber, beat, camera = "static") {
  return { id: `p${order + 1}`, order, sceneNumber, beat, sketchPrompt: beat, seed: 1, camera, subjectArrows: [], art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: "", updatedAt: "" };
}

function fixture({ panels = 3, treatment = "Zero waits at the Ocean of Rings. The rings rise one by one; nothing else moves.", brief = "One being of light, one place, one long held breath.", turns = 2 } = {}) {
  const shot = {
    ...mkShot({ id: "s1", index: 1, label: "The rail", sceneNumber: 1, prompt: "legacy words", castMemberIds: ["c1"] }),
    stillDirection: artistDirection([drawingInput, identityInput], INSTRUCTION),
    motionPrompt: MOTION,
  };
  const project = {
    ...mkProject([shot], { brief }),
    id: "project-pack",
    name: "Ocean of Rings",
    treatment,
    castDescriptors: { c1: { name: "Zero", description: "a figure of luminous filaments with a ribbon lower body" } },
    storyboardBoard: {
      version: 1, id: "b", title: "Rings", createdAt: "", updatedAt: "", approvedAt: null,
      styleContract: { version: 3, world: "a flat night sea under floating rings", staging: "one figure alone, wide", light: "rings glow from below", filmLook: "deep teal and gold", tags: "Anime", styleTags: "clean cel line", finish: "unset" },
      styleConfirmedCandidate: "Glass night",
      treatmentCard: { version: 1, logline: "A being of light waits for the rings to rise.", frames: [{ title: "Rail", picture: "Zero at the rail" }], arc: [{ movement: "Wait", emotion: "held breath", seconds: 0 }], palette: [{ hex: "#0a3a4a", role: "the sea at night" }], thinking: "", sourceSha256: "x", createdAt: "" },
      casting: [
        { id: "k1", kind: "character", name: "Zero", role: "The one who waits.", description: "Luminous filaments, a ribbon lower body.", picture: "", status: "kept", proofConceptId: null, officialId: "c1", createdAt: "", updatedAt: "" },
        { id: "k2", kind: "place", name: "The Pier", role: "Where the waiting happens.", description: "A long wooden pier over black water.", picture: "", status: "kept", proofConceptId: null, officialId: "loc1", createdAt: "", updatedAt: "" },
        { id: "k3", kind: "place", name: "Proposed only", role: "Not official.", description: "Should not appear.", picture: "", status: "proposed", proofConceptId: null, officialId: null, createdAt: "", updatedAt: "" },
      ],
      panels: Array.from({ length: panels }, (_, index) => panel(index, 1 + Math.floor(index / 3), index === 1 ? LONG_BEAT : `beat ${index + 1}`, index % 2 ? "push-in" : "static")),
    },
  };
  const history = Array.from({ length: turns }, (_, index) => ({ role: index % 2 ? "assistant" : "user", text: `turn ${index + 1}: ${"words ".repeat(20)}` }));
  return { project, shot, history };
}

const systemOf = (pack) => pack.messages[0].content;
const section = (pack, id) => pack.sections.find((entry) => entry.id === id);

test("settled generation allowance history cannot evict current editorial state", async () => {
  const { project } = fixture();
  const hash = "d".repeat(64);
  const spent = Array.from({length: 24}, (_, index) => ({authorizationId:`spent-${index}-${hash}`,scope:"production-clips",status:"exhausted",
    effectiveMaxNewRuns:1,usedRuns:1,remainingNewRuns:0,targets:[`${project.shots[0].id}:${hash}:${hash}`],runIds:[`old-run-${index}-${hash}`],error:null}));
  const current = {authorizationId:"remaining-allowance",scope:"production-clips",status:"authorized",effectiveMaxNewRuns:2,usedRuns:1,
    remainingNewRuns:1,targets:["current-shot:exact-source"],runIds:["current-run"],error:null};
  const retrieval = {projectId:project.id,sourceSha:hash,projectSourceSha:hash,artifacts:[],shots:[],jobsRead:true,jobs:[],jobScope:"this project",budgetsRead:true,
    budgets:[...spent,current],hardware:{profileId:"dgx-spark",packages:[],admission:"not-requested"},errors:[]};
  const production={question:null,summary:"Existing footage is available for editing.",state:{planningStages:[],artifacts:[],proofs:[],proofAuthorizations:[],preference:null,error:null,retrieval,
    production:{shots:[],stillCount:0,clipCount:0,nextStep:"Review the provisional cut."}}};
  const input={project,production,productionSummary:production.summary,program:null,focusShot:null,turns:[],hardwareProfileId:"dgx-spark",
    message:"Suggest one editorial improvement using the existing footage. Do not generate or change anything."};
  const before=structuredClone(input);
  const pack=await buildDirectorContextPack(input,{countTokens,budgetTokens:4096});
  const read=directorRetrievedStateReading(input);
  assert.equal(read.budgets.length,1,"the model reads current allowance rather than spending its budget on exhausted grants");
  assert.equal(read.budgets[0].authorizationId,current.authorizationId);
  assert.equal(read.budgetHistory.omitted,spent.length,"unread historical rows are disclosed, never interpreted as absent");
  assert.equal(pack.messages.at(-1).content,input.message);
  assert.notEqual(section(pack,"production").status,"omitted");
  assert.ok(pack.promptTokens<=4096);
  assert.deepEqual(input,before,"context projection changes no permission, receipt or saved input");
});

test("bounded operational advice discloses unread identity detail while preserving focused bytes and verdict actors", async () => {
  const {project}=fixture();
  const hash="e".repeat(64), focus=project.shots[0];
  const media={runId:"exact-current-run",sha256:hash,receiptBound:true,verdict:{eventId:"verdict-event",verdict:"approved",actor:"agent",
    note:"Keep only the first 4.5 seconds; the remainder loses the subject."},error:null};
  const manualReview={source:"director-clip-review",status:"current",verdict:"approved",preferenceId:"exact-review",runId:media.runId,
    artifactSha256:hash,note:media.verdict.note,error:null};
  const cut={edit:{enabled:true,fps:24,sourceSha:hash,seconds:31.625,error:null},
    master:{ref:REF("original-master.mp4"),createdAt:"2026-10-22T01:47:19.749Z",sha256:hash,byteLength:32114680,clipCount:4,
      seconds:31.625,approved:false,sourceMatch:"current",sourceMatchReason:"Exact recorded export inputs and current bytes match.",error:null}};
  const read={projectId:project.id,sourceSha:hash,projectSourceSha:hash,artifacts:[],shots:[{shotId:focus.id,index:1,label:focus.label,still:media,clip:media,manualReview},
    {shotId:"other-shot",index:2,label:"Other source",still:media,clip:media,manualReview}],jobsRead:true,jobs:[],jobScope:"project",budgetsRead:true,budgets:[],cut,
    hardware:{profileId:"dgx-spark",packages:[],admission:"not-requested"},errors:[]};
  const production={question:null,summary:"Existing footage.",state:{planningStages:[],artifacts:[],proofs:[],proofAuthorizations:[],preference:null,error:null,retrieval:read,
    production:{shots:[],stillCount:2,clipCount:2,nextStep:"Review the saved cut."}}};
  const input={project,production,productionSummary:production.summary,program:null,focusShot:focus,turns:[],hardwareProfileId:"dgx-spark",message:"Suggest an edit using current footage."};
  const before=structuredClone(input);
  const pack=await buildDirectorContextPack(input,{budgetTokens:4096,countTokens:messages=>countTokens(messages)
    +(messages.some(row=>row.content.includes('"artifactColumns"')) ? 8192 : 0)});
  const state=JSON.parse(RECORDS_DATA.exec(systemOf(pack))[1]);
  assert.equal(state.retrieval.cryptographicDetailRead.focusedShotId,focus.id);
  assert.equal(state.retrieval.shots[0][3][1],hash,"focused current byte identity remains exact");
  assert.equal(state.retrieval.shots[1][3][1],"not-read","an omitted hash cannot masquerade as a missing one");
  for(const row of state.retrieval.shots)assert.deepEqual(row[4][3].slice(1),["approved","agent",media.verdict.note]);
  for(const row of state.retrieval.shots){
    assert.equal(row[5].runIdFromClip,true);assert.equal(row[5].runId,undefined);
    assert.equal(row[4][0],manualReview.runId,"a shared reference preserves the exact Run once");
    assert.equal(row[5].noteFromClipVerdict,true);assert.equal(row[4][3][3],manualReview.note);
  }
  assert.equal(state.retrieval.shots[0][5].artifactSha256FromClip,true);
  assert.equal(state.retrieval.shots[0][4][1],manualReview.artifactSha256,"focused manual review still resolves its exact complete hash");
  assert.deepEqual(state.retrieval.cut,cut,"saved frame cut, master identity and pending approval survive operational compaction");
  assert.equal(state.productionReview.nextStepRead,false);
  assert.ok(state.omittedGroups.includes("derivedNextStepParagraph"));
  assert.equal(state.retrieval.artifactSummary.detailsRead,false);
  assert.equal(pack.messages.at(-1).content,input.message);
  assert.deepEqual(input,before);
});

test("the pack reads the brief, the treatment, the look, the card, the official cast and places and the board whole when they fit", async () => {
  const { project, shot, history } = fixture();
  const program = directorProgram(project, []);
  const pack = await buildDirectorContextPack(
    { project, focusShot: shot, program, turns: history, message: "Does the rail shot fit the brief?" },
    { countTokens, budgetTokens: 8000 },
  );
  const system = systemOf(pack);
  assert.ok(pack.promptTokens <= 8000);
  assert.ok(system.includes(project.brief), "the brief, verbatim");
  assert.ok(system.includes(project.treatment), "the treatment, verbatim");
  for (const words of ["Confirmed look: Glass night", "World: a flat night sea under floating rings", "Rendering treatment: clean cel line"]) {
    assert.ok(system.includes(words), `the look carries ${words}`);
  }
  assert.match(system, /Logline: A being of light waits for the rings to rise\./, "the treatment card");
  assert.match(system, /Zero \(person\): The one who waits\. Luminous filaments/);
  assert.match(system, /The Pier \(place\): Where the waiting happens\./);
  assert.doesNotMatch(system, /Proposed only/, "only official cards are the cast and places");
  assert.ok(system.includes(LONG_BEAT), "a board beat is never cut at 80 characters");
  assert.match(system, /panel 2 \| scene 1 \| slow push-in \|/);
  assert.ok(pack.sections.every((entry) => entry.status === "whole"), JSON.stringify(pack.sections.map((entry) => [entry.id, entry.status])));
  assert.deepEqual(pack.messages.slice(1, -1).map((message) => message.content), history.map((turn) => turn.text), "the turns follow the pack as messages");
  assert.deepEqual(pack.messages.at(-1), { role: "user", content: "Does the rail shot fit the brief?" });

  /* Stable first: the order the sections appear in the pack. */
  const order = [`## ${H.capabilities.heading}`, `## ${H.look.heading}`, `## ${H.brief.heading}`, `## ${H.treatment.heading}\n`, `## ${H["treatment-card"].heading}`,
    `## ${H["cast-places"].heading}`, `## ${H.board.heading}`, `## ${H.focus.heading}`, `## ${H.program.heading}`, `## ${H.conversation.heading}`];
  const positions = order.map((heading) => system.indexOf(heading));
  assert.ok(positions.every((position) => position >= 0), `every heading is present: ${positions}`);
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, "sections are ordered stable-first");
});

test("the focused Shot's accepted still instruction is included verbatim, with its ordered images and motion text", async () => {
  const { project, shot } = fixture();
  const pack = await buildDirectorContextPack(
    { project, focusShot: shot, program: null, turns: [], message: "What will the next still use?" },
    { countTokens, budgetTokens: 8000 },
  );
  const system = systemOf(pack);
  assert.ok(system.includes(`"""\n${INSTRUCTION}\n"""`), "the exact instruction, byte for byte");
  assert.match(system, /Image 1: composition, the board drawing of panel 2 \(scene 1\)/);
  assert.match(system, /Image 2: identity, Zero, Full Body view/);
  assert.ok(system.includes(`"""\n${MOTION}\n"""`), "the motion text, byte for byte");
  assert.doesNotMatch(system, /legacy words/, "the legacy still text is not presented when a direction is accepted");
  assert.doesNotMatch(system, /keyframe prompt/i);
  assert.ok(system.includes(`## ${H.program.heading}\nThe step list could not be read.`), "an unreadable program is said, not skipped");
});

test("the program's current step and ask are in the pack", async () => {
  const { project } = fixture();
  const program = directorProgram(project, []);
  assert.ok(program.current, "the fixture has a step to do");
  const pack = await buildDirectorContextPack({ project, focusShot: null, program, turns: [], message: "What next?" }, { countTokens, budgetTokens: 8000 });
  const system = systemOf(pack);
  assert.ok(system.includes(`Current step: ${program.current.label}`));
  assert.ok(system.includes(`The ask: ${program.current.ask}`));
  assert.ok(system.includes(`## ${H.focus.heading}\nNo Shot is selected or named.`));
});

test("a pack past its budget stays within it, and every cut says what it left out, with the counts", async () => {
  const treatment = "The rings rise over the black water, one at a time. ".repeat(600).trim();
  const { project, shot, history } = fixture({ panels: 60, treatment, turns: 20 });
  const budget = 2200;
  const pack = await buildDirectorContextPack(
    { project, focusShot: shot, program: directorProgram(project, []), turns: history, message: "Where does the second ring rise?" },
    { countTokens, budgetTokens: budget },
  );
  assert.ok(pack.promptTokens <= budget, `the pack ran to ${pack.promptTokens} tokens of ${budget}`);
  assert.equal(countTokens(pack.messages), pack.promptTokens, "the reported count is the whole prompt's");
  const system = systemOf(pack);

  const cut = pack.sections.filter((entry) => entry.status === "shortened" || entry.status === "omitted");
  assert.ok(cut.some((entry) => entry.id === "treatment"), "the longest text gives way first");
  for (const entry of cut) {
    assert.ok(entry.note, `${entry.id} was cut and must say so`);
    /* A section that fills last (the film as it is now) says so only when its heading fits after everything above it. */
    if (entry.silent) { assert.equal(entry.id, "film-now", "only a last-filled section yields silently"); continue; }
    assert.ok(system.includes(entry.note), `${entry.id}'s omission is stated inside the pack`);
  }
  const treatmentNote = section(pack, "treatment").note;
  const [, shown, total] = /^treatment: read (\d+) of (\d+) characters/.exec(treatmentNote) ?? [];
  assert.equal(Number(total), treatment.length, "the treatment's total is its real length");
  if (Number(shown) > 0) assert.ok(system.includes(treatment.slice(0, Number(shown))), "exactly the stated characters are the ones shown");

  const board = section(pack, "board");
  if (board.status !== "whole") assert.match(board.note, new RegExp(`^board: ${board.shown} of 60 panels shown; ${60 - board.shown} left out`));
  const conversation = section(pack, "conversation");
  assert.equal(conversation.total, 20);
  assert.ok(conversation.shown <= DIRECTOR_MAX_TURNS, "never more than the recent window");
  assert.match(conversation.note, new RegExp(`^conversation: the ${conversation.shown} most recent of 20 saved turns follow; ${20 - conversation.shown} earlier turns are not in this pack`));
  assert.equal(pack.messages.length, 2 + conversation.shown, "the kept turns, and only them, are messages");

  assert.equal(section(pack, "focus").status, "whole", "the focused Shot is spent on before the long texts");
  assert.ok(system.includes(INSTRUCTION));
});

test("the assembled prompt is counted again, so a count that disagrees with its parts still ends within the budget", async () => {
  /*
   * `brainPromptTokens` falls back to three characters a token when the brain
   * cannot tokenize, so one build can count its parts by the tokenizer and the
   * whole by the estimate. Modelled here: the whole reads a third heavier.
   */
  const disagreeing = (messages) => messages.length > 1
    ? Math.ceil(messages.map((message) => message.content).join("\n").length / 3) + messages.length * 8
    : countTokens(messages);
  const treatment = "The rings rise over the black water, one at a time. ".repeat(200).trim();
  const { project, shot, history } = fixture({ panels: 30, treatment, turns: 6 });
  const budget = 3000;
  const pack = await buildDirectorContextPack(
    { project, focusShot: shot, program: directorProgram(project, []), turns: history, message: "Where does the second ring rise?" },
    { countTokens: disagreeing, budgetTokens: budget },
  );
  assert.ok(pack.promptTokens <= budget, `the whole ran to ${pack.promptTokens} tokens of ${budget}`);
  assert.equal(disagreeing(pack.messages), pack.promptTokens);
  assert.equal(section(pack, "capabilities").status, "whole");
  for (const entry of pack.sections.filter((item) => item.note && !item.silent)) assert.ok(systemOf(pack).includes(entry.note), `${entry.id} states its cut`);
  assert.ok(pack.sections.every((entry) => !entry.silent || entry.id === "film-now"), "only a last-filled section yields silently");
});

test("the capabilities block is kept even when nothing else fits", async () => {
  const { project, shot, history } = fixture({ panels: 30, turns: 10 });
  const pack = await buildDirectorContextPack(
    { project, focusShot: shot, program: directorProgram(project, []), turns: history, message: "Anything?" },
    { countTokens, budgetTokens: 10 },
  );
  const system = systemOf(pack);
  assert.equal(section(pack, "capabilities").status, "whole");
  assert.ok(system.includes(`## ${H.capabilities.heading}`));
  assert.ok(system.includes(DIRECTOR_ADVISOR_ONLY_MESSAGE), "the Director only advises, always said");
  assert.match(system, /Typed messages run nothing/);
  for (const entry of pack.sections.filter((item) => item.id !== "capabilities" && item.status !== "absent")) {
    assert.equal(entry.status, "omitted", `${entry.id} gives way to the capabilities`);
    /* The film as it is now fills last: when not even its heading fits, its omission is recorded here, not in the prompt. */
    if (entry.silent) { assert.equal(entry.id, "film-now"); assert.ok(entry.note && !system.includes(entry.note)); continue; }
    assert.ok(system.includes(entry.note), `${entry.id} still says it was left out`);
  }
});

test("a section the project does not have says so, and is not an omission", async () => {
  const project = { ...mkProject([]), id: "empty", name: "Empty" };
  const pack = await buildDirectorContextPack({ project, focusShot: null, program: null, turns: [], message: "Where do I start?" }, { countTokens, budgetTokens: 4000 });
  const system = systemOf(pack);
  for (const [id, words] of [["brief", "No brief is written yet."], ["treatment", "No treatment is saved."], ["look", "No look is set yet."], ["board", "No board yet."], ["conversation", "This is the first message of the conversation."]]) {
    assert.equal(section(pack, id).status, "absent", id);
    assert.equal(section(pack, id).note, null, id);
    assert.ok(system.includes(words), `${id}: ${words}`);
  }
});

test("neither Director prompt offers the model a command to type, since typed commands run nothing", async () => {
  const { project, shot } = fixture();
  const pack = await buildDirectorContextPack({ project, focusShot: shot, program: null, turns: [], message: "hi" }, { countTokens, budgetTokens: 8000 });
  const header = directorMessages("PACK", [], "hi")[0].content;
  for (const [name, prompt] of [["sidebar", systemOf(pack)], ["header", header]]) {
    assert.doesNotMatch(prompt, /@Shot N|re-render (keyframe|clip)|commands? (that exist )?to suggest|suggest exact commands/i, `${name} prompt lists a command`);
    assert.match(prompt, /never (suggest a command|tell the artist to type a command)/i, `${name} prompt says commands are not a thing to offer`);
  }
});

test("the prompt budget is half the brain's shared context, less the answer and the margin", () => {
  assert.equal(directorPackBudgetTokens(16_384, 600, 64), 8192 - 600 - 64);
  assert.equal(directorPackBudgetTokens(100, 600, 64), 0);
});

test("DGX Director conversation caps its prompt without changing other hardware budgets", () => {
  const chat = (hardwareProfileId) => ({ role: "chat", hardwareProfileId });
  assert.equal(directorPackBudgetTokens(16_384,600,64,chat("dgx-spark")),4096);
  assert.equal(directorPackBudgetTokens(8192,600,64,chat("dgx-spark")),3432,"a smaller shared context keeps its existing reservation bound");
  for(const profile of [undefined,"rtx5090","generic-nvidia"])
    assert.equal(directorPackBudgetTokens(16_384,600,64,profile ? chat(profile) : undefined),7528,"the established non-DGX budget stays unchanged");
});

test("DGX refuses an oversized complete artist message before a context can be submitted", async () => {
  const {project}=fixture(),message="Preserve this complete artist request. ".repeat(1000);
  const input={project,focusShot:null,program:null,turns:[],message,hardwareProfileId:"dgx-spark"},before=structuredClone(input);
  await assert.rejects(buildDirectorContextPack(input,{countTokens,budgetTokens:4096}),error=>{
    assert.match(error.message,/exceeds.*4096|above.*4096/i);
    assert.match(error.message,/complete artist message.*preserved/i);
    return true;
  });
  assert.deepEqual(input,before,"refusal cannot truncate the artist's message or change project data");
  const unchanged=await buildDirectorContextPack({...input,hardwareProfileId:"rtx5090"},{countTokens,budgetTokens:4096});
  assert.equal(unchanged.messages.at(-1).content,message,"the protected hardware path retains its established complete-message behavior");
});

test("DGX opening review reads saved Shot inputs separately from the artist's unsaved suggestion", async () => {
  const saved=Array.from({length:7},(_,index)=>({
    ...mkShot({id:`saved-shot-${index+1}`,index:index+1,label:index===3?"Guided Alignment":index===4?"Steady Rhythm":`Opening ${index+1}`,keyframe:REF(`saved-${index+1}.png`)}),
    stillDirection:artistDirection([],`Saved opening ${index+1}: the light form remains beside the crystal. ${"Stone and light remain distinct. ".repeat(12)}`),
    motionPrompt:index===3?"The light form guides the reaching hand until alignment is achieved.":index===4?"The light form stabilizes its rhythm beside the wanderer.":`The light form moves through opening ${index+1}.`,
  }));
  const project={...mkProject(saved),id:"saved-input-review",kind:"visual",song:null,treatment:"A light form guides a wanderer's hand, stabilizes a crystal, and leaves."};
  const production={messages:[],question:null,summary:"Seven opening images; no clips.",state:{planningStages:[],artifacts:[],proofs:[],proofAuthorizations:[],preference:null,error:null,
    production:{shots:saved.map(shot=>({id:shot.id,index:shot.index,label:shot.label,still:shot.keyframe,clip:null})),stillCount:7,clipCount:0,nextStep:"Review the selected opening images."}}};
  const message="Proposal only, not a saved edit: move the light form to chest height in Shot 5. How should we review this before animation?";
  const input={project,production,productionSummary:production.summary,program:null,focusShot:null,turns:[],message,hardwareProfileId:"dgx-spark"};
  const before=structuredClone(input),pack=await buildDirectorContextPack(input,{countTokens,budgetTokens:4096});
  const read=JSON.parse(RECORDS_DATA.exec(systemOf(pack))?.[1]??"null");
  assert.equal(read.productionReview.shots.length,7);
  const fourth=read.productionReview.shots.find(shot=>shot.index===4),fifth=read.productionReview.shots.find(shot=>shot.index===5);
  assert.equal(fourth.label,"Guided Alignment");assert.match(fourth.savedMotionInstruction.text,/guides the reaching hand/);
  assert.match(fifth.savedMotionInstruction.text,/stabilizes its rhythm/);assert.doesNotMatch(fifth.savedMotionInstruction.text,/guides/);
  assert.deepEqual(read.productionReview.instructionSources,{savedStillInstruction:"accepted still direction excerpt",savedMotionInstruction:"saved motion prompt excerpt"});
  for(const row of read.productionReview.shots){
    const actual=saved.find(shot=>shot.index===row.index),still=row.savedStillInstruction,motion=row.savedMotionInstruction;
    assert.equal(still.text,actual.stillDirection.exactInstruction.slice(0,still.shown));assert.equal(still.total,actual.stillDirection.exactInstruction.length);
    assert.equal(motion.text,actual.motionPrompt.slice(0,motion.shown));assert.equal(motion.total,actual.motionPrompt.length);
    assert.doesNotMatch(still.text,/chest height/,'an unsaved current-message suggestion cannot replace saved input evidence');
  }
  assert.equal(read.productionReview.imageReviewVerdictsRead,false);assert.equal(read.productionReview.changesAppliedByThisReply,false);
  assert.equal(pack.messages.at(-1).content,message);assert.deepEqual(input,before);
  const crowded={...input,message:"Please preserve this complete proposed framing instruction and treat it as unsaved advice. ".repeat(70)},crowdedBefore=structuredClone(crowded);
  await assert.rejects(buildDirectorContextPack(crowded,{countTokens,budgetTokens:4096}),/current production review.*budget/i,
    'a smaller returned pack cannot hide the absence of authoritative current production');
  assert.deepEqual(crowded,crowdedBefore,'a budget refusal preserves the whole proposed message and saved inputs');
});

test("a bounded DGX post-planning pack preserves current production and the complete artist message before bulky optional findings", async () => {
  const story="Kael enters the Hollow Spire and meets Vire. They align a cracked crystal in the Resonance Chamber, synchronize its light, and part after the structure stabilizes.";
  const project={...mkProject(Array.from({length:7},(_,index)=>({...mkShot({id:`echo-${index+1}`,index:index+1,label:`Echo opening ${index+1}`,keyframe:REF(`echo-${index+1}.png`)}),keyframeRunId:`echo-run-${index+1}`}))),
    id:"echo-budget",name:"The Echo in the Hollow",kind:"visual",song:null,treatment:story};
  const content=filmLookFixture();content.chosen="A";
  const look={id:"accepted-echo-direction",projectId:project.id,kind:"film.look",key:"",version:6,status:"accepted",stale:false,content,
    contentSha:"a".repeat(64),inputsSha:"b".repeat(64),findings:Array.from({length:100},(_,index)=>({code:"P15",severity:"report",path:`pitches[0].historical-${index}`,
      message:"Earlier framing and wardrobe findings remain recorded for historical review; their presence is not a current render instruction."}))};
  const production={messages:[],question:null,summary:"Seven opening images exist; no clips exist.",state:{planningStages:[],artifacts:[look],proofs:[],proofAuthorizations:[],preference:null,error:null,
    production:{shots:project.shots.map(shot=>({id:shot.id,index:shot.index,label:shot.label,still:shot.keyframe,stillRunId:shot.keyframeRunId,clip:null,clipRunId:null})),stillCount:7,clipCount:0,
      nextStep:"Which opening images need changes? No image approval or new render authorization has been recorded."}}};
  const message="Please review the proposed corrections, source story, risks, findings and image budget. "+"This is a discussion of spatial staging, not acceptance or permission to render. ".repeat(28);
  const input={project,production,productionSummary:production.summary,program:null,focusShot:null,turns:[],message,hardwareProfileId:"dgx-spark"};
  const before=structuredClone(input),pack=await buildDirectorContextPack(input,{countTokens,budgetTokens:4096});
  const read=JSON.parse(RECORDS_DATA.exec(systemOf(pack))?.[1]??"null");
  assert.ok(read,"optional findings cannot evict the authoritative production core");
  assert.equal(pack.messages.at(-1).content,message,"the artist's complete current message is never trimmed");
  assert.ok(pack.promptTokens<=4096);
  assert.equal(read.project.id,project.id);assert.equal(read.project.name,project.name);assert.equal(read.project.story.text,story);
  assert.deepEqual([read.productionReview.stillCount,read.productionReview.clipCount,read.productionReview.shotCount],[7,0,7]);
  assert.deepEqual(read.productionReview.shots.map(shot=>[shot.index,shot.label]),project.shots.map(shot=>[shot.index,shot.label]));
  assert.equal(read.pitches.chosen,"A");assert.equal(read.pitches.status,"accepted");assert.equal(read.pitches.artistAccepted,true);
  assert.equal(read.currentQuestion,null);assert.deepEqual(read.nextStages,[]);
  assert.ok(read.omittedGroups.includes("findings"));assert.ok(read.omittedGroups.includes("directionDetails"));
  assert.match(section(pack,"production").note,/essential.*omitted groups/i);
  assert.match(read.detailOmission,/not read|not included/i);
  assert.match(read.productionReview.nextStep,/No image approval or new render authorization/);
  assert.deepEqual(input,before,"pure context packing cannot accept media, edit history or submit work");
  const roomy=await buildDirectorContextPack(input,{countTokens,budgetTokens:30000});
  const detailed=JSON.parse(RECORDS_DATA.exec(systemOf(roomy))[1]);
  assert.equal(detailed.findings[0].findings.length,100,"requested details remain available when they fit");
  assert.ok(detailed.pitches.proposals.length===3);
});
