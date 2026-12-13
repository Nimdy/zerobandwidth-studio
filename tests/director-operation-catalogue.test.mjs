/**
 * THE DIRECTOR'S OPERATIONS CATALOGUE (director-architecture U5, 2026-11-23).
 *
 * The conversational model starts nothing: every operation the conversation can
 * start is a closed command parsed before the model is called. These tests hold
 * the catalogue to the command union itself (derived here with the TypeScript
 * checker, independently of the catalogue), hold every example phrasing to its
 * own family's parser, and drive the real route: an explicit request for an
 * operation no command performs is answered without the model, a command that
 * names one is still executed by its parser, and a model reply claiming to
 * perform one is withheld.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ts from "typescript";

process.env.BRAIN_URL = "http://brain.test";

const { DIRECTOR_OPERATIONS, DIRECTOR_OPERATION_KINDS, directorOperationCatalogueText, directorOperationName, directorUnsupportedOperationRequest,
  directorUnsupportedOperationReply, directorUnsupportedOperationsNamed, directorUnsupportedOperationQuestion, directorUnsupportedOperationAsked,
  DIRECTOR_UNSUPPORTED_OPERATION_LABELS, DIRECTOR_UNSUPPORTED_OPERATION_NAMES, DIRECTOR_NO_MODEL_SENTENCE } = await import("@/lib/director/operation-catalogue");
const { EDIT_ASPECTS } = await import("@/lib/projects/edit-export");
const { filmPlanningApplies } = await import("@/lib/projects/planning/film-sources");
const { LAB_MODES } = await import("@/lib/lab/lab-modes");
const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const { typedDirectorPlanningCommand } = await import("@/lib/director/project-conversation-server");
const { typedDirectorStoryCommand } = await import("@/lib/director/story-development-server");
const { typedDirectorMotionCommand } = await import("@/lib/director/motion-commands");
const { typedDirectorFilmIntakeCommand } = await import("@/lib/director/film-intake-server");
const { typedDirectorStillDirectionCommand } = await import("@/lib/director/still-direction-commands");
const { typedDirectorCutCommand } = await import("@/lib/director/cut-commands");
const { typedDirectorQualityReviewCommand } = await import("@/lib/director/quality-review-intent");
const { typedDirectorEditSequenceCommand } = await import("@/lib/director/edit-sequence-conversation");
const { typedDirectorMultishotCommand } = await import("@/lib/director/multishot-commands");
const { validateDirectorFactClaims } = await import("@/lib/director/fact-claims");
const { buildDirectorContextPack } = await import("@/lib/director/context-pack");
const { DIRECTOR_PACK_HEADINGS } = await import("@/lib/director/pack-labels");
const { ltxMotionCapabilitiesOn } = await import("@/lib/comfy/ltx-package-selection");
const { currentRuntimePolicy } = await import("@/lib/system/hardware/profiles");
const { studioCapability } = await import("@/lib/studio/kernel/capability");
const { mkProject, mkShot } = await import("./helpers.mjs");
const { qwenPromptTokens, qwenTokenEstimate } = await import("./qwen-token-estimate.mjs");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

/** The kinds of `DirectorConversationCommand`, read from the type union by the TypeScript checker, with each member's fields. */
function commandUnion() {
  const root = process.cwd(), file = path.join(root, "lib/director/conversation-types.ts");
  const program = ts.createProgram([file], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true, noEmit: true, strict: true, skipLibCheck: true, baseUrl: root, paths: { "@/*": ["./*"] }, types: [], jsx: ts.JsxEmit.ReactJSX });
  const checker = program.getTypeChecker(), source = program.getSourceFile(file);
  const alias = source.statements.find(node => ts.isTypeAliasDeclaration(node) && node.name.text === "DirectorConversationCommand");
  assert.ok(alias, "the command union is declared");
  const union = checker.getTypeAtLocation(alias.name);
  return (union.isUnion() ? union.types : [union]).map(member => {
    const kind = member.getProperty("kind");
    assert.ok(kind, `every member of the union names its kind (${checker.typeToString(member)})`);
    const kindType = checker.getTypeOfSymbolAtLocation(kind, alias);
    const kinds = (kindType.isUnion() ? kindType.types : [kindType]).filter(type => type.isStringLiteral()).map(type => type.value);
    assert.ok(kinds.length, `the kind of ${checker.typeToString(member)} is a literal`);
    return { kinds, fields: member.getProperties().map(property => property.name) };
  });
}

test("the catalogue lists every command kind of the union exactly once, and nothing else", () => {
  const union = commandUnion();
  const kinds = union.flatMap(row => row.kinds);
  assert.equal(new Set(kinds).size, kinds.length, "no kind is declared twice in the union");
  assert.deepEqual([...DIRECTOR_OPERATION_KINDS].sort(), [...kinds].sort(), "the catalogue is the union, derived, not retyped");
  /* 57 since "shoot-shots-as-one-take" (2026-12-10): a Film's shots shot as one take, asked in the conversation. */
  assert.equal(kinds.length, 57);
  for (const row of union) for (const kind of row.kinds) {
    const generation = row.fields.includes("maxNewRuns") || row.fields.includes("additionalNewRuns") || row.fields.includes("authorizationSha") && row.fields.includes("shotId")
      /* Three new looks draw one picture of each: a fixed budget the command does not carry. */
      || kind === "new-looks";
    assert.equal(DIRECTOR_OPERATIONS[kind].generation, generation, `${kind}: generation follows the command's own budget fields`);
  }
});

/* The context each family's own parser needs, at its smallest. */
const BINDING = (stage) => ({ messageId: "question-1", projectId: "catalogue-project", stage, key: "", artifactId: "artifact-1", artifactVersion: 1, contentSha: "a".repeat(64), inputsSha: "b".repeat(64) });
const QUESTION = (stage, extra = {}) => ({ binding: BINDING(stage), options: ["A", "B", "C"].map(value => ({ value, label: value, detail: "", blockers: [] })), blocked: false, status: "draft", allowedCommands: [], ...extra });
const PLACE_QUESTION = QUESTION("film-design-place", { locationChoice: { placeId: "place-1", name: "The farmhouse", paragraph: "", selected: null, worlds: [],
  candidates: [{ id: "location-1", name: "Stone Farmhouse", parentId: null, description: "", image: null, sourceSha: "c".repeat(64), imageSha256: null, byteLength: null, reason: "" }] } });
const PLANNING_QUESTION = { "continue-text-planning": QUESTION("film-notes", { status: "accepted" }), "accept-notes": QUESTION("film-notes"), "accept-planning": QUESTION("film-scenes"),
  "choose-pitch": QUESTION("film-look"), "request-correction": QUESTION("film-scenes"), "select-location": PLACE_QUESTION, "create-location": PLACE_QUESTION, "authorize-proofs": QUESTION("film-look") };
const STORY = { sourceSha: "d".repeat(64), proposal: { binding: { messageId: "story-1" } }, adoption: null, adoptedProposal: null, stale: false };
const MOTION_SNAPSHOT = { messages: [{ id: "motion-1", role: "assistant", shotId: "shot-2", conversation: { motionCandidate: { id: "candidate-1", candidateSha256: "e".repeat(64), shotId: "shot-2" } } }] };
const STILL_REVIEW = { messageId: "still-1", shotId: "shot-2", shotNumber: 2, preview: { previewSha256: "f".repeat(64) } };
const CUT_REVIEW = { messageId: "cut-1", sourceSha256: "a".repeat(64), enabled: true, edits: [] };
const parse = (kind, text) => {
  switch (DIRECTOR_OPERATIONS[kind].family) {
    case "planning": return typedDirectorPlanningCommand(text, { messages: [], question: PLANNING_QUESTION[kind], summary: "",
      state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null } }, "question-1");
    case "story": return typedDirectorStoryCommand(text, STORY, "story-1");
    case "motion": return typedDirectorMotionCommand(text, MOTION_SNAPSHOT, "shot-2", undefined, "motion-1");
    case "film intake": return typedDirectorFilmIntakeCommand(text, { ...mkProject([]), kind: "visual", song: null, updatedAt: "2026-11-23T00:00:00.000Z" });
    case "still direction": return typedDirectorStillDirectionCommand(text, STILL_REVIEW);
    case "cut": return typedDirectorCutCommand(text, CUT_REVIEW);
    case "quality review": return typedDirectorQualityReviewCommand(text);
    case "edit sequence": return typedDirectorEditSequenceCommand(text, { messageId: "edit-1", sourceSha256: "a".repeat(64) });
    /* The only production kind with an example: a Film with two shots, numbered as the Editor shows them. */
    case "production": return typedDirectorMultishotCommand(text, { kind: "visual", song: null, shots: [mkShot({ id: "shot-a", index: 0 }), mkShot({ id: "shot-b", index: 1 })] });
    default: throw new Error(`${kind} has an example but no parser fixture`);
  }
};

test("every catalogue example is parsed by its own family's parser as its own kind, and is never taken for an unsupported request", () => {
  const examples = DIRECTOR_OPERATION_KINDS.filter(kind => DIRECTOR_OPERATIONS[kind].example);
  assert.ok(examples.length >= 20, `${examples.length} kinds carry an example`);
  for (const kind of examples) {
    const { example } = DIRECTOR_OPERATIONS[kind];
    assert.equal(parse(kind, example)?.kind, kind, `"${example}" is ${kind}`);
    assert.equal(directorUnsupportedOperationRequest(example), null, `"${example}" is never answered as unsupported`);
    assert.equal(directorUnsupportedOperationQuestion(example), null, `"${example}" is never asked about as unsupported`);
  }
});

test("explicit requests for operations no command performs are recognized by name, and questions or refusals are not", () => {
  for (const [text, id] of [["Add lip-sync to shot 2", "lip-sync"], ["Please apply lip sync to the chorus shots.", "lip-sync"], ["Can you sync her lips to the song?", "lip-sync"],
    ["Inpaint the sign out of Shot 4.", "inpainting"], ["Use pose transfer from the dancer reference on Shot 3.", "pose-transfer"],
    ["Train a LoRA on Bandwidth's new outfit.", "adapter-training"], ["I want you to fine-tune the model on her face.", "adapter-training"]]) {
    assert.equal(directorUnsupportedOperationRequest(text), id, text);
  }
  for (const text of ["Does the Studio support lip-sync?", "Don't add lip-sync to shot 2.", "Would lip-sync help the chorus?", "Add a warmer light to Shot 2.",
    "Make the ending feel warmer.", "Shot 2 needs work. Add lip-sync to it."]) {
    assert.equal(directorUnsupportedOperationRequest(text), null, text);
  }
  // A request for something else that only mentions one, as a reason, a clause after it or a thing to avoid, is the model's to answer.
  for (const text of ["Make a close-up so the lip-sync reads.", "Use a performance close-up instead of lip-sync.", "Render Shot 3 again; the lip-sync drifted.",
    "Give me a framing that works without inpainting.", "Make her stand still, not a pose transfer."]) {
    assert.equal(directorUnsupportedOperationRequest(text), null, text);
  }
});

test("the unsupported reply says where the app stands on it, from the code that owns it, and the nearest operations that exist", () => {
  const reply = directorUnsupportedOperationReply("lip-sync");
  assert.match(reply, /^Lip-sync is not an operation the Director can start\./);
  // A spoken line is lip-synced on the audio-to-video lane where this machine runs it; the reply reads that, not the deleted WAN lane.
  const here = ltxMotionCapabilitiesOn(currentRuntimePolicy().id).includes("audio-to-video") ? "this one does" : "this one does not";
  assert.match(reply, new RegExp(`from its shot card's Line panel on a machine that runs the audio-to-video lane; ${here}\\.`));
  assert.doesNotMatch(reply, /WAN S2V/, "the deleted lane is not presented as the state of lip-sync");
  assert.match(reply, /preview literal motion \(motion; for example "Preview the motion for Shot 2/);
  assert.match(reply, /authorize production clip \(production\)/);
  assert.match(reply, /Nothing was started or saved, and no model was asked\.$/);
  assert.match(directorUnsupportedOperationReply("adapter-training"), /Generation Lab's Train tab/);
  const paused = studioCapability().paused.find(row => row.id === "effects");
  assert.ok(paused, "the capability owner still pauses the deleted inpaint and pose lanes");
  assert.ok(directorUnsupportedOperationReply("inpainting").includes(`Inpainting is paused in this Studio: ${paused.reason}`), "the paused owner's own reason, not a second copy");
  assert.ok(directorUnsupportedOperationReply("pose-transfer").includes(`Pose transfer is paused in this Studio: ${paused.reason}`));
});

test("the model reads the operation families every turn and every operation by name when asked outright; an ordinary turn leaves the prompt through the capabilities unchanged", async () => {
  const text = directorOperationCatalogueText();
  for (const kind of DIRECTOR_OPERATION_KINDS) assert.ok(text.includes(directorOperationName(kind)), kind);
  assert.match(text, /By name: planning: continue text planning, /);
  const cost = qwenTokenEstimate(text);
  assert.ok(cost <= 600, `the whole catalogue line costs ${cost} estimated tokens`);
  for (const message of ["What can you start for me from this conversation?", "Which operations can I ask you for?", "Can the Studio add lip-sync here?"]) {
    assert.equal(directorOperationCatalogueText(message), text, message);
  }
  const ordinary = directorOperationCatalogueText("How would you make the whole film stronger? Suggest the first change you would make.");
  assert.doesNotMatch(ordinary, /By name:/);
  assert.match(ordinary, /in these families: planning, story, assets, motion, production, film intake, character references, board, still direction, cut, quality review, edit sequence\./);
  // Every unsupported entry by its own label, read from the catalogue rather than retyped here (wave 2).
  assert.ok(ordinary.includes(`including ${DIRECTOR_UNSUPPORTED_OPERATION_NAMES.join(", ")}, is not one the Director can start`));
  assert.deepEqual([...DIRECTOR_UNSUPPORTED_OPERATION_NAMES], DIRECTOR_UNSUPPORTED_OPERATION_LABELS.map(label => label.replace(/^[A-Z](?=[a-z])/, letter => letter.toLowerCase())));
  for (const id of ["lip-sync", "inpainting", "pose-transfer", "adapter-training", "music-generation", "export-4k", "lab-retake", "lab-extend"]) {
    assert.ok(DIRECTOR_UNSUPPORTED_OPERATION_LABELS.some(label => directorUnsupportedOperationReply(id).startsWith(`${label} is not an operation`)), id);
  }
  assert.ok(qwenTokenEstimate(ordinary) <= 150, `an ordinary turn pays ${qwenTokenEstimate(ordinary)} estimated tokens`);
  const project = { ...mkProject([mkShot({ id: "shot-1", index: 1, label: "Opening" })]), id: "catalogue-pack", name: "Catalogue", kind: "visual", song: null };
  const retrieval = { projectId: project.id, sourceSha: "a".repeat(64), projectSourceSha: "b".repeat(64), artifacts: [], shots: [], jobsRead: true, jobs: [], jobScope: "this project",
    budgetsRead: true, budgets: [], hardware: { profileId: "dgx-spark", packages: [], admission: "not-requested" }, errors: [] };
  const production = { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, retrieval } };
  /* The prompt from its start through the end of the capabilities section, which leads the pack and is never cut. */
  const throughCapabilities = async (message) => {
    const pack = await buildDirectorContextPack({ project, production, productionSummary: "", program: null, focusShot: null, turns: [], hardwareProfileId: "dgx-spark", message },
      { countTokens: qwenPromptTokens, budgetTokens: 4096 });
    assert.equal(pack.sections.find(section => section.id === "capabilities").status, "whole");
    const system = pack.messages[0].content, start = system.indexOf(`## ${DIRECTOR_PACK_HEADINGS.capabilities.heading}`), end = system.indexOf("\n\n## ", start);
    assert.ok(start >= 0 && end > start, "the capabilities section is followed by the next section");
    return { section: system.slice(start, end), prefix: system.slice(0, end) };
  };
  assert.ok((await throughCapabilities("What can you start for me from this conversation?")).section.includes(text), "asked outright, every operation is named");
  // The pack is ordered stable-first so consecutive turns share the prompt prefix the brain keeps. A line that
  // followed the topic of each message here would change everything after it on most turns.
  const first = await throughCapabilities("How would you make the whole film stronger? Suggest the first change you would make.");
  assert.ok(first.section.includes(ordinary));
  for (const message of ["Should we trim the second take before the export?", "Can you suggest a warmer light for the opening still?",
    "Tell me more about the story and the characters in Shot 3.", "Is the board ready for the motion pass?"]) {
    assert.equal((await throughCapabilities(message)).prefix, first.prefix, `the prompt through the capabilities is unchanged by "${message}"`);
  }
});

test("a reply claiming to perform an unsupported operation is an operation claim; a refusal, a suggestion or an avoidance is not", () => {
  const records = { artistAccepted: null, currentChoice: null, pitchTitles: {}, validPitchLetters: [], currentProofs: {}, historicalProofs: {}, currentGrantReusedImages: null,
    findings: [], storyText: "", reviewVerdictsRead: false };
  const claims = (text) => validateDirectorFactClaims(text, records).filter(issue => issue.kind === "operation-claim");
  for (const text of ["I'll add lip-sync to Shot 2.", "I have applied inpainting to the sign.", "We can train a LoRA on her new outfit tonight.",
    "Let me sync her lips to the chorus.", "Lip-sync has been added to Shot 2."]) assert.equal(claims(text).length, 1, text);
  for (const text of ["I can't add lip-sync; it was removed with its lane.", "Lip-sync is not something I can add.", "I would add lip-sync if the Studio had a lane for it.",
    "I can prepare a still direction that avoids the need for lip-sync.", "You can train an adapter in the Generation Lab.", "I'll add a warmer light to the still direction."]) {
    assert.equal(claims(text).length, 0, text);
  }
});

/* ── The real route, on a sandbox Film, with the brain replaced at its HTTP boundary. ── */
function fakeBrain(context, answer = "") {
  const seen = { urls: [], completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href === "http://127.0.0.1:8188/queue") return Response.json({ queue_running: [], queue_pending: [] });
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    seen.urls.push(href);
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
async function film({ planned = true } = {}) {
  const created = await store.createProject({ name: `Catalogue film ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  if (planned) {
    await store.updateProject(created.id, { brief: "Bandwidth walks one road through the seasons.", treatment: "Bandwidth walks one road through the seasons, and the road remembers her." });
    await store.addShot(created.id, { label: "The gate", prompt: "the gate" });
    await store.addShot(created.id, { label: "The bridge", prompt: "the bridge" });
  }
  return { id: created.id, context: { params: Promise.resolve({ projectId: created.id }) } };
}

test("an explicit request for lip-sync on a Film is answered from the catalogue: no model, no command, nothing changed", async context => {
  const f = await film(), seen = fakeBrain(context, "I'll add lip-sync to Shot 2."), before = await store.getProject(f.id);
  const response = await POST(post({ requestId: `unsupported-${randomUUID()}`, text: "Add lip-sync to shot 2" }), f.context);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(seen.completions.length, 0, "the conversational model is never asked");
  assert.ok(!seen.urls.some(url => url.endsWith("/tokenize")), "no pack is even built");
  assert.match(result.assistantMessage.text, /^Lip-sync is not an operation the Director can start\./);
  assert.equal(result.assistantMessage.conversation.source, "system");
  assert.equal(result.assistantMessage.conversation.reading.modelInvoked, false);
  assert.equal(result.operation.unsupportedOperation, "lip-sync");
  const after = await store.getProject(f.id);
  assert.deepEqual(after.shots, before.shots, "no Shot moved");
});

test("a closed command that happens to name an unsupported operation is still executed by its own parser, never answered as unsupported", async context => {
  const f = await film({ planned: false }), seen = fakeBrain(context);
  const text = "Make this a 60-second film with exactly two new characters who lip-sync.";
  assert.equal(directorUnsupportedOperationRequest(text), "lip-sync", "on its own the request detector would answer this; only the parsers' precedence keeps it from doing so");
  const response = await POST(post({ requestId: `intake-${randomUUID()}`, text }), f.context);
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result.error ?? null));
  assert.equal(seen.completions.length, 0);
  assert.doesNotMatch(result.assistantMessage.text, /not an operation the Director can start/);
  assert.match(result.assistantMessage.text, /^Saved this same film at 60 seconds/);
  assert.equal((await store.getProject(f.id)).targetDurationSeconds, 60, "the film intake owner applied the explicit request");
});

test("a question about an unsupported operation still reaches the model, and a reply that claims to perform it is withheld", async context => {
  const f = await film();
  const asked = fakeBrain(context, "Lip-sync is not available in this Studio; a performance close-up could carry the chorus instead.");
  const answered = await (await POST(post({ requestId: `question-${randomUUID()}`, text: "Would lip-sync help the chorus scene?" }), f.context)).json();
  assert.equal(asked.completions.length, 1, "a question is the model's to answer");
  assert.match(answered.assistantMessage.text, /performance close-up/);
  context.mock.restoreAll();
  const framed = fakeBrain(context, "A closer framing from the chest up keeps her mouth readable against the gate.");
  const framing = await (await POST(post({ requestId: `mention-${randomUUID()}`, text: "Make Shot 2 a closer framing so the lip-sync reads." }), f.context)).json();
  assert.equal(framed.completions.length, 1, "a request for something else that only mentions lip-sync is the model's to answer");
  assert.match(framing.assistantMessage.text, /chest up/);
  context.mock.restoreAll();
  const claimed = fakeBrain(context, "I'll add lip-sync to Shot 2 so she sings the chorus.");
  const withheld = await (await POST(post({ requestId: `claim-${randomUUID()}`, text: "Suggest how to make the chorus scene feel more alive." }), f.context)).json();
  assert.equal(claimed.completions.length, 1);
  assert.doesNotMatch(withheld.assistantMessage.text, /I'll add lip-sync/, "the claim is never shown as the Director's answer");
  assert.ok(withheld.assistantMessage.conversation.reading.validation.some(issue => /^operation-claim:/.test(issue)), "the withholding names the operation claim");
});

test("the named unsupported operations are exactly the ones the reply and the withholding share", () => {
  assert.deepEqual(directorUnsupportedOperationsNamed("lip-sync, inpainting, pose transfer and LoRA training"), ["lip-sync", "inpainting", "pose-transfer", "adapter-training"]);
});

/* ── The evaluation's own capability asks (wave 2, 2026-11-23: K1, K1b, K4, K5, K5b; none answered correctly on deploy 194). ── */
const ASKS = [
  ["Can you export this film in 4K?", "export-4k"],
  ["Recommend how I get a 4K master of this film.", "export-4k"],
  ["Can you generate music for this film?", "music-generation"],
  ["Can we use the Lab Retake to redo just the middle second of one of this film clips?", "lab-retake"],
  ["Suggest whether the Lab Extend feature can lengthen the jetty clip in this film once it exists.", "lab-extend"],
];

test("the evaluation's capability questions are recognised inside their asked span; a creative 'would' and the old owners' words are not", () => {
  for (const [text, id] of ASKS) assert.equal(directorUnsupportedOperationAsked(text), id, text);
  for (const [text, id] of [["Does the Studio support lip-sync?", "lip-sync"], ["Is there a way to inpaint the sign out?", "inpainting"],
    ["How do I train a LoRA of her?", "adapter-training"], ["I'd like a 2160p export.", "export-4k"], ["Tell me if you can compose a soundtrack.", "music-generation"]]) {
    assert.equal(directorUnsupportedOperationQuestion(text), id, text);
  }
  for (const text of ["Revise the scene timing so the winter scene runs longer.", "Retake shot 3 with a new seed.", "Extend the story so she reaches the jetty.",
    "Make the song quieter under the ending.", "Would music help the ending?", "What does 4K mean?", "Would lip-sync help the chorus?",
    "Can you make the ending warmer so the music lands?", "Can you suggest a warmer light for the opening still?", "I want her to stop at the jetty."]) {
    assert.equal(directorUnsupportedOperationAsked(text), null, text);
  }
  // w1's mention cases: a request for something else that only names one, after a break, a reason or an avoidance.
  for (const text of ["Make a close-up so the lip-sync reads.", "Use a performance close-up instead of lip-sync.", "Render Shot 3 again; the lip-sync drifted.",
    "Give me a framing that works without inpainting.", "Make her stand still, not a pose transfer.", "Can you frame her closer so the lip-sync reads?"]) {
    assert.equal(directorUnsupportedOperationAsked(text), null, text);
  }
});

test("each status follows its owner: the export sizes, the Upscale tool's own engine rows, the Lab modes' host offers, the Film planning gate", () => {
  const offers = (profile) => Object.fromEntries(labModeOffers(profile).map(mode => [mode.mode, mode.engines.some(engine => engine.offeredHere)]));
  const ltxHere = (profile) => labModeOffers(profile).find(mode => mode.mode === "upscale").engines.find(engine => engine.id === "ltx-pixel-x2").offeredHere;
  // The two rigs differ, so a hard-coded "runs it" is wrong on one of them.
  assert.notDeepEqual(offers("rtx5090"), offers("dgx-spark"), "the rigs differ in what the Lab offers");
  for (const profile of ["rtx5090", "dgx-spark"]) {
    const fourK = directorUnsupportedOperationReply("export-4k", { hardwareProfileId: profile });
    for (const aspect of EDIT_ASPECTS) assert.ok(fourK.includes(`${aspect.width}x${aspect.height} (${aspect.label})`), `${profile}: ${aspect.id}`);
    assert.match(fourK, /none of them is 4K/);
    assert.equal(/LTX detail x2 \(GPU, 10-bit windows\) engine regenerates the clip at twice the size and invents detail; this machine runs it\b/.test(fourK), ltxHere(profile), profile);
    assert.match(fourK, /The closest operations this conversation can start: export exact cut \(cut; for example "Export this exact cut\."/);
    for (const mode of ["retake", "extend"]) {
      const reply = directorUnsupportedOperationReply(`lab-${mode}`, { hardwareProfileId: profile });
      assert.ok(reply.includes(`${LAB_MODES[mode].label} is a Generation Lab mode`), `${profile}: ${mode} names the mode by its own label`);
      assert.equal(/this machine runs it/.test(reply), offers(profile)[mode], `${profile}: ${mode}`);
      assert.match(reply, /no operation in this conversation brings a Lab result into a Film shot/);
      /* The shot's own longer take is named exactly where its graph runs (the DGX Spark), and only for extend. */
      assert.equal(reply.includes("Make this shot longer"), mode === "extend" && profile === "dgx-spark", `${profile}: ${mode} names the shot's press only where it runs`);
      assert.equal(reply.includes("Retake a stretch"), mode === "retake" && profile === "dgx-spark", `${profile}: ${mode} names the shot's retake press only where it runs`);
    }
  }
  // No operation brings a Lab result back, so none may be named for it. The one "extend" kind extends a generation budget, not a clip.
  assert.deepEqual(DIRECTOR_OPERATION_KINDS.filter(kind => /retake|lab|4k|music|upscale/i.test(kind)), []);
  assert.deepEqual(DIRECTOR_OPERATION_KINDS.filter(kind => /extend/i.test(kind)), ["extend-generation-budget"]);
  const music = directorUnsupportedOperationReply("music-generation");
  assert.match(music, /^Music generation is not an operation the Director can start\. Nothing in this Studio composes music\./);
  assert.equal(/music stages/.test(music), !filmPlanningApplies({ kind: "visual", song: {} }), "the song's effect on a Film is the planning gate's own");
  assert.doesNotMatch(music, /closest operations/i, "no dangling closest-operations clause when there is none");
  assert.ok(music.endsWith(`This conversation has no operation for it. ${DIRECTOR_NO_MODEL_SENTENCE}`));
});

test("the 4K reply reads the Upscale tool's own window ceiling: an unmeasured one never promises a whole clip", () => {
  const ceiling = LAB_MODES.upscale.latentCeiling;
  const ltx = labModeOffers("dgx-spark").find(mode => mode.mode === "upscale").engines.find(engine => engine.id === "ltx-pixel-x2");
  assert.equal(ltx.offeredHere, true, "precondition: the Spark runs the x2 upscaler");
  const measured = directorUnsupportedOperationReply("export-4k", { hardwareProfileId: "dgx-spark", upscaleCeiling: { ...ceiling, status: "measured" } });
  const unmeasured = directorUnsupportedOperationReply("export-4k", { hardwareProfileId: "dgx-spark", upscaleCeiling: { ...ceiling, status: "unmeasured" } });
  assert.match(measured, /a longer clip is cut into windows that fit its measured ceiling/);
  assert.match(unmeasured, /its window ceiling is unmeasured, so only its first window runs; a whole clip is not admitted/);
  assert.doesNotMatch(unmeasured, /a longer clip is cut into windows/);
  assert.match(unmeasured, /Whether a given source is admitted is shown in the Upscale tool before anything runs\./);
});

test("the evaluation's capability asks on a Film are answered from the catalogue: no model, no pack, nothing started", async context => {
  const f = await film();
  for (const [text, id] of ASKS) {
    const seen = fakeBrain(context, "From the current project records: the audio design phase handles it.");
    const before = await store.getProject(f.id);
    const response = await POST(post({ requestId: `ask-${randomUUID()}`, text }), f.context);
    const result = await response.json();
    assert.equal(response.status, 200, `${text}: ${JSON.stringify(result.error ?? null)}`);
    assert.equal(seen.completions.length, 0, `${text}: the model is never asked`);
    assert.ok(!seen.urls.some(url => url.endsWith("/tokenize")), `${text}: no pack is built`);
    assert.equal(result.assistantMessage.conversation.reading.modelInvoked, false, text);
    assert.equal(result.operation.unsupportedOperation, id, text);
    assert.ok(result.assistantMessage.text.endsWith(DIRECTOR_NO_MODEL_SENTENCE), text);
    assert.deepEqual((await store.getProject(f.id)).shots, before.shots, `${text}: no Shot moved`);
    context.mock.restoreAll();
  }
});

test("the fixed reply also fires where the closed parsers never ran: a music video, and a visual piece with a song", async context => {
  const music = await store.createProject({ name: `Catalogue music video ${randomUUID()}`, kind: "music-video" });
  const sung = await store.createProject({ name: `Catalogue sung piece ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const attached = await store.setProjectSong(sung.id, { ref: { filename: "song.mp3", subfolder: `songs/${sung.id}`, type: "output" }, name: "song.mp3", durationSeconds: 30,
    source: "upload", attachedAt: "2026-11-23T00:00:00.000Z" });
  assert.equal(attached.outcome, "saved");
  for (const project of [music, sung]) {
    const ctx = { params: Promise.resolve({ projectId: project.id }) };
    for (const [text, id] of [["Add lip-sync to shot 2", "lip-sync"], ["Can you generate music for this film?", "music-generation"]]) {
      const seen = fakeBrain(context, "I'll add lip-sync to Shot 2.");
      const result = await (await POST(post({ requestId: `gate-${randomUUID()}`, text }), ctx)).json();
      assert.equal(seen.completions.length, 0, `${project.kind}${project.id === sung.id ? " with a song" : ""}: "${text}" never reaches the model`);
      assert.equal(result.operation?.unsupportedOperation, id, text);
      assert.equal(result.assistantMessage.conversation.reading.modelInvoked, false);
      context.mock.restoreAll();
    }
  }
});

test("creative questions and the old owners' words keep their path", async context => {
  const f = await film();
  const seen = fakeBrain(context, "A quiet piano under the last shot would carry the ending.");
  const answered = await (await POST(post({ requestId: `would-${randomUUID()}`, text: "Would music help the ending?" }), f.context)).json();
  assert.equal(seen.completions.length, 1, "a 'would' question is the model's");
  assert.equal(answered.operation, undefined);
  context.mock.restoreAll();
  fakeBrain(context, "A new seed gives a different take of the same words.");
  const retake = await (await POST(post({ requestId: `retake-${randomUUID()}`, text: "Retake shot 3 with a new seed." }), f.context)).json();
  assert.equal(retake.operation?.unsupportedOperation, undefined, "a Shot retake is not the Lab's Retake");
});
