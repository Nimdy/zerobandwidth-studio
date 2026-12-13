/**
 * r15 — THE DIRECTOR PROPOSES A STILL INSTRUCTION; THE FILMMAKER SAVES IT (owner, 2026-11-29: "Make Shot 1's still more
 * moody, but keep her outfit and the composition." must not require the filmmaker to write the image prompt).
 *
 * The 35B is stubbed (a planner answer with the 35B's model name, as the motion specialist's tests stub it). What is tested is
 * the Studio's side: the current direction is read from the records without any displayed message; the deterministic checks
 * reject a dropped outfit, picture talk, camera equipment, a substrate, an unchanged or ballooned text; one focused rewrite,
 * then nothing offered; the words are labelled the Director's everywhere; nothing is saved by the preview; the existing Save
 * saves them and records the Director as author and the filmmaker as the one who accepted them. Not a measure of the model.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkProject, mkShot } from "./helpers.mjs";

const director = await import("@/lib/projects/director");
const basis = await import("@/lib/director/semantic-basis");
const still = await import("@/lib/director/still-direction-commands");
const check = await import("@/lib/director/still-proposal");
const server = await import("@/lib/director/still-proposal-server");
const studio = await import("@/lib/director/semantic-studio");
const { DIRECTOR_STUDIO_NO_ARGS } = await import("@/lib/director/semantic-shot-intent");
const { projectStillDirection, previewStillDirection, acceptStillDirection } = await import("@/lib/projects/artist-still-direction-server");

const OUTFIT = "black denim jacket over a grey tee, dark jeans and brown leather boots";
const CURRENT = `Photographic wide view. The woman in a ${OUTFIT} stands beside the knee-high mechanical creature under a pale morning sky.`;
const MOODY = `Photographic wide view. The woman in a ${OUTFIT} stands beside the knee-high mechanical creature under a low, heavy dusk sky, cold blue shadows pooling around them.`;
const PLACE = "Use Image 1 for the place: keep its layout, light, and surfaces.", SAVED = `${PLACE}\n\n${CURRENT}`, PROPOSED = `${PLACE}\n\n${MOODY}`;
const CHANGES = ["make the still more moody"], KEEP = ["her outfit", "the composition"];
const MODEL = "Qwen3.6-35B-A3B-UD-Q4_K_XL.gguf";

/* ── the stubbed 35B ────────────────────────────────────────────────────────────────────────────────────────────────── */
const draft = (instruction, kept = OUTFIT) => ({ instruction, keptWords: [{ keep: "her outfit", words: kept }, { keep: "the composition", words: "" }],
  changed: [{ asked: "make the still more moody", edit: "pale morning sky became a low, heavy dusk sky with cold blue shadows" }] });
const VERIFIED = { changes: [{ asked: "make the still more moody", addressed: true, how: "a low, heavy dusk sky, cold blue shadows" }],
  keeps: [{ asked: "her outfit", kept: true, how: "the outfit words are unchanged" }, { asked: "the composition", kept: true, how: "nothing about placement changed" }], contradictions: [], added: [] };
/** A planner stub: drafts in order for draft/rewrite calls, the verification for check calls; every call recorded. */
function brain({ drafts, verify = VERIFIED, model = MODEL, role = "planner" }) {
  const calls = [];
  const fn = async (messages, options = {}) => {
    const isDraft = !!options.jsonSchema?.properties?.instruction;
    const answer = isDraft ? drafts[Math.min(calls.filter(row => row.isDraft).length, drafts.length - 1)] : verify;
    calls.push({ isDraft, messages, options });
    const text = typeof answer === "string" ? answer : JSON.stringify(answer);
    options.onResult?.({ text, role, endpoint: "fixture", model, finishReason: "stop", truncated: null, reasoning: null, reasoningTokens: 0 });
    return text;
  };
  return { fn, calls };
}

/* ── a Shot with an accepted direction: a place and two people, in order ────────────────────────────────────────────── */
async function harness() {
  const refs = Object.fromEntries(["elira", "morn", "outer"].map(name => [name, { filename: `${name}.png`, subfolder: "fixture", type: "output" }]));
  const shas = { elira: "a".repeat(64), morn: "b".repeat(64), outer: "c".repeat(64) };
  const source = name => ({ ref: refs[name], artifactId: `sha256:${shas[name]}`, artifactSha256: shas[name], byteLength: 123, provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "body" }, selectedAt: "2026-10-21T00:00:00Z" });
  const shot = { ...mkShot({ id: "opening", index: 1, label: "Arrival", prompt: CURRENT, castMemberIds: ["elira", "morn"] }), stillEngine: "flux2-klein-base" };
  let project = mkProject([shot], { id: randomUUID(), castDescriptors: { elira: { name: "Elira", sourceArtifact: source("elira") }, morn: { name: "Morn", sourceArtifact: source("morn") } },
    locationDescriptors: { outer: { name: "Outer Landing", image: refs.outer, artifactSha256: shas.outer, byteLength: 123 } },
    storyboardBoard: { panels: [], casting: [{ kind: "place", officialId: "outer", name: "Outer Landing" }] } });
  let writes = 0;
  const direct = { getProject: async () => project, readArtifact: async ref => ({ sha256: shas[ref.filename.slice(0, -4)], byteLength: 123 }), now: () => "2026-11-29T12:00:00Z",
    commit: async (_pid, _sid, _expected, direction, verify) => { await verify(); writes++; project = { ...project, shots: [{ ...project.shots[0], stillDirection: direction }] }; return { outcome: "saved", project }; } };
  /* The accepted direction, saved the ordinary way before the request: Outer Landing, then Elira, then Morn. */
  const projected = await projectStillDirection(project.id, "opening", direct);
  const first = { ...projected.draft, composition: { source: "location", text: projected.draft.composition.text, locationId: "outer" }, identities: [{ characterId: "elira", view: "source" }, { characterId: "morn", view: "source" }] };
  const { preview } = await previewStillDirection(project.id, "opening", { expected: projected.expected, draft: first }, direct);
  await acceptStillDirection(project.id, "opening", { expected: preview.expected, draft: first, previewSha256: preview.previewSha256 }, direct);
  writes = 0;
  const deps = (stub) => ({ getProject: direct.getProject, projectDirection: (...a) => projectStillDirection(...a, direct), previewDirection: (...a) => previewStillDirection(...a, direct),
    acceptDirection: (...a) => acceptStillDirection(...a, direct), maintain: async (_pid, _sid, _label, fn) => fn(), readArtifact: direct.readArtifact,
    messages: director.readDirectorMessages, request: director.readDirectorMotionDraftRequest, propose: input => server.proposeDirectorStillInstruction(input, { brain: stub.fn }) });
  return { deps, get project() { return project; }, get writes() { return writes; }, set project(value) { project = value; } };
}
/** The adapter's command, built from the records exactly as the route builds it (the reading's changes and keeps). */
function proposalCommand(project, guidance = { changes: CHANGES, keep: KEEP }) {
  const built = studio.directorStudioBuild("preview-still-direction", { ...DIRECTOR_STUDIO_NO_ARGS, shotNumber: 1 },
    { project: { ...project, kind: "visual", song: null }, snapshot: {}, history: [], selectedShot: null, text: "Make Shot 1's still more moody, but keep her outfit and the composition.", guidance });
  assert.ok("command" in built, JSON.stringify(built));
  return built.command;
}
/** A recorded artist turn admitted on the semantic basis (direct for the preview; card, with its press, for a Save). */
async function turn(projectId, { text, command, mode = "direct", proposalMessageId = null }) {
  const sha = basis.directorCommandSha(command), requestId = randomUUID();
  const recorded = director.beginDirectorRequest(projectId, requestId, { requestId, text, ...(mode === "card" ? { command } : {}) });
  const user = await director.appendDirectorMessage(projectId, { role: "user", shotId: null, shotLabel: null, text,
    conversation: { kind: "reply", source: "artist", ...(mode === "card" ? { semanticPress: { proposalMessageId, commandSha: sha } } : {}) } }, undefined, { id: `${recorded.id}:user` });
  director.bindDirectorSemanticAdmission(projectId, requestId, { version: 1, kind: command.kind, commandSha: sha, userMessageId: user.id, mode, roomPassId: null, model: null, targets: {},
    ...(mode === "card" ? { proposalMessageId } : {}), admittedAt: new Date().toISOString() });
  return { projectId, requestId, userMessageId: user.id, assistantMessageId: `${recorded.id}:assistant`, command };
}

/* ── the deterministic checks ───────────────────────────────────────────────────────────────────────────────────────── */
test("the outfit words are found as written, and every forbidden addition is rejected while a light-and-mood edit passes", () => {
  assert.deepEqual(check.directorStillOutfitPhrases(CURRENT), [OUTFIT]);
  const run = (proposed, extra = {}) => check.directorStillProposalChecks({ current: CURRENT, proposed, draft: draft(proposed), changes: CHANGES, keep: KEEP, ...extra });
  assert.deepEqual(run(MOODY), [], "a light-and-mood edit that keeps the outfit word for word passes");
  const dropped = MOODY.replace(OUTFIT, "dark coat");
  assert.ok(run(dropped, { draft: draft(dropped, "") }).some(row => /outfit words “black denim jacket/.test(row)), "the outfit may not be reworded or dropped");
  assert.ok(run(MOODY.replace("cold blue shadows", "cold blue shadows and a wool scarf")).some(row => /adds clothing/.test(row)), "no new garment");
  assert.ok(run(`${MOODY} Use Image 1 for the place.`).some(row => /images, pictures or references/.test(row)), "no picture talk");
  assert.ok(run(MOODY.replace("cold blue", "a tripod in the cold blue")).some(row => /camera or camera equipment/.test(row)), "no camera equipment");
  assert.ok(run(MOODY.replace("Photographic", "Gouache on toned paper,")).some(row => /made on/.test(row)), "no substrate");
  assert.ok(run(MOODY.replace("cold blue shadows pooling around them", "with no sunlight anywhere")).some(row => /negation|negative channel/i.test(row)), "no negation");
  assert.ok(run(MOODY.replace("The woman", "A lone figure")).some(row => /figure/.test(row)), "no \"a figure\"");
  assert.ok(run(CURRENT).some(row => /same as the current instruction/.test(row)), "an unchanged text is no proposal");
  assert.ok(run(`${MOODY} ${"The dusk deepens over the stones and the sea beyond them. ".repeat(6)}`).some(row => /much longer/.test(row)), "a ballooned text is not a small edit");
  /* A keep the draft names must be current words, kept word for word. */
  assert.ok(run(MOODY, { draft: draft(MOODY, "a jacket she always wears") }).some(row => /not in the current instruction/.test(row)));
  const creature = MOODY.replace("knee-high mechanical creature", "small creature"), keptCreature = { instruction: creature, changed: [], keptWords: [{ keep: "the creature beside her", words: "the knee-high mechanical creature" }] };
  assert.ok(check.directorStillProposalChecks({ current: CURRENT, proposed: creature, draft: keptCreature, changes: CHANGES, keep: ["the creature beside her"] })
    .some(row => /does not keep, word for word, “the knee-high mechanical creature” \(you asked to keep the creature beside her\)/.test(row)), "any keep the draft names stays word for word, not only the outfit");
  /* A composition keep holds the framing words. */
  const framed = "A close-up of the woman at the gate in morning light.";
  assert.ok(check.directorStillProposalChecks({ current: framed, proposed: "The woman at the gate in heavy dusk light, the foreground in shadow.", draft: { instruction: "", keptWords: [], changed: [] }, changes: CHANGES, keep: KEEP })
    .some(row => /drops the framing words “close-up”/.test(row)));
  /* A change that IS about clothes may change them (the artist asked). */
  assert.deepEqual(check.directorStillProposalChecks({ current: CURRENT, proposed: MOODY.replace(OUTFIT, "long dark coat"), draft: draft(MOODY.replace(OUTFIT, "long dark coat"), ""), changes: ["put her in a long dark coat"], keep: [] }), []);
});

/* ── the specialist, stubbed ────────────────────────────────────────────────────────────────────────────────────────── */
test("one focused rewrite after a rejected draft; a second failure is not offered; another model is not used", async () => {
  const projectId = randomUUID(), input = { projectId, current: CURRENT, changes: CHANGES, keep: KEEP };
  const good = brain({ drafts: [draft(MOODY)] });
  const offered = await server.proposeDirectorStillInstruction(input, { brain: good.fn });
  assert.equal(offered.status, "offered"); assert.equal(offered.draft.instruction, MOODY); assert.equal(offered.assessment.verdict, "satisfies"); assert.equal(offered.firstAttemptFailures, null);
  assert.equal(good.calls.length, 2, "a draft and its meaning check");
  assert.ok(good.calls[0].messages[1].content.includes(JSON.stringify(CURRENT)), "the 35B is given the current instruction verbatim");
  assert.deepEqual([good.calls[0].options.role, good.calls[1].options.role], ["planner", "planner"]);
  const dropped = MOODY.replace(OUTFIT, "dark coat");
  const rewrite = brain({ drafts: [draft(dropped, ""), draft(MOODY)] });
  const second = await server.proposeDirectorStillInstruction(input, { brain: rewrite.fn });
  assert.equal(second.status, "offered"); assert.equal(second.draft.instruction, MOODY);
  assert.ok(second.firstAttemptFailures.some(row => /outfit words/.test(row)));
  assert.match(rewrite.calls[2].messages[1].content, /WHY IT WAS REJECTED:[\s\S]*outfit words/, "the rewrite is told exactly why");
  const twice = brain({ drafts: [draft(dropped, ""), draft(`${MOODY} The tripod stands in Image 1.`)] });
  const refused = await server.proposeDirectorStillInstruction(input, { brain: twice.fn });
  assert.equal(refused.status, "refused");
  assert.ok(refused.failures.some(row => /camera or camera equipment/.test(row)) && refused.failures.some(row => /images, pictures/.test(row)));
  assert.equal(twice.calls.filter(row => row.isDraft).length, 2, "exactly one rewrite, never more");
  /* The meaning check finds what no rule sees (a re-described place): rejected too. */
  const added = brain({ drafts: [draft(MOODY)], verify: { ...VERIFIED, added: ["a description of the landing's wet stones"] } });
  assert.equal((await server.proposeDirectorStillInstruction(input, { brain: added.fn })).status, "refused");
  /* A meaning check that cannot answer leaves the words unverified (offered, said so), never passed. */
  const mute = brain({ drafts: [draft(MOODY)], verify: "not json" });
  const unverified = await server.proposeDirectorStillInstruction(input, { brain: mute.fn });
  assert.equal(unverified.status, "offered"); assert.equal(unverified.assessment.verdict, "unverified");
  /* Not the 35B: nothing stands in. */
  const other = brain({ drafts: [draft(MOODY)], model: "chat-4b.gguf" });
  assert.equal((await server.proposeDirectorStillInstruction(input, { brain: other.fn })).status, "unavailable");
});

/* ── the owner ──────────────────────────────────────────────────────────────────────────────────────────────────────── */
test("the current direction is read from the records with no displayed message; the preview is the Director's, labelled so, its images unchanged, nothing saved", async () => {
  const h = await harness(), accepted = h.project.shots[0].stillDirection, stub = brain({ drafts: [draft(MOODY)] });
  const command = proposalCommand(h.project);
  assert.deepEqual(command.proposal.basis, { shotId: "opening", revision: accepted.revision, instructionSha256: (await import("@/lib/comfy/template-parity")).sha256Hex(SAVED) });
  assert.deepEqual([command.proposal.origin, command.proposal.changes, command.proposal.keep], ["director-proposal", CHANGES, KEEP]);
  assert.equal(studio.directorStudioMode("preview-still-direction"), "direct", "a preview, admitted directly; it saves nothing");
  assert.deepEqual(await director.readDirectorMessages(h.project.id), [], "no message showed the instruction first");
  const input = await turn(h.project.id, { text: "Make Shot 1's still more moody, but keep her outfit and the composition.", command });
  const result = await still.executeDirectorStillDirectionCommand(input, h.deps(stub));
  const review = result.stillDirectionReview;
  assert.equal(h.writes, 0, "a preview saves nothing");
  assert.equal(h.project.shots[0].stillDirection.revision, accepted.revision);
  assert.equal(accepted.exactInstruction, SAVED, "precondition: the saved direction carries the Studio's place line before the words");
  assert.equal(review.preview.direction.exactInstruction, PROPOSED, "the Studio's place line is put back as it was; only the other words are proposed");
  assert.ok(stub.calls[0].messages[1].content.includes(JSON.stringify(CURRENT)), "the 35B was given the Shot's own current words, read from the records");
  assert.doesNotMatch(stub.calls[0].messages[1].content, /Image 1/, "the Studio's picture line is never handed to the model to rewrite or imitate");
  assert.deepEqual(review.preview.direction.inputs, accepted.inputs, "composition source and ordered identity images exactly as they were");
  assert.deepEqual([review.preview.direction.treatment, review.preview.direction.compositionText, review.preview.direction.subjectText], [accepted.treatment, accepted.compositionText, accepted.subjectText]);
  assert.deepEqual(review.orderedInputLabels, ["Outer Landing", "Elira", "Morn"]);
  /* The Director's words, everywhere, never the artist's. */
  assert.equal(review.instructionOrigin, "director-proposal");
  assert.deepEqual([review.proposal.origin, review.proposal.author, review.proposal.model], ["director-proposal", "director", MODEL]);
  assert.deepEqual([review.proposal.previousInstruction, review.proposal.proposedInstruction], [SAVED, PROPOSED]);
  assert.deepEqual(review.proposal.guidance, { changes: CHANGES, keep: KEEP });
  assert.equal(review.proposal.roomPassIds.length, 2);
  assert.match(result.text, /the Director's proposed words for Shot 1/); assert.match(result.text, /not your words/);
  assert.match(result.text, new RegExp(`Current instruction: “${SAVED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}”`));
  assert.doesNotMatch(result.text, /Only your exact quoted instruction|your exact words are/i);
  assert.match(result.text, /What stays: her outfit, by “black denim jacket/);
  assert.ok(review.proposal.limitations.some(row => /No still is rendered/.test(row)));
  assert.ok(review.proposal.limitations.some(row => /Input 1 \(Outer Landing\) stays bound/.test(row)));
  /* Review r15, finding 9: a stated limitation, shown on the card (never a block). */
  assert.ok(review.proposal.limitations.some(row => /^Colour and time-of-day words can relight the place picture itself.*in this Studio's own test renders\.$/.test(row)));
  /* The artist reads these lines: no internal document sections (owner's production turn, 2026-12-01). */
  assert.ok(review.proposal.limitations.every(row => !/MEASURED_REFERENCE|§\d/.test(row)));
  assert.match(result.text, /Colour and time-of-day words can relight the place picture itself/);
  /* The save card beside it names the exact Save of this preview, labelled as the Director's words. */
  const card = studio.directorStillProposalSaveCard(review, h.project);
  assert.deepEqual(card.command, { kind: "save-still-direction", binding: { messageId: review.messageId, shotId: "opening", previewSha256: review.preview.previewSha256 } });
  assert.equal(card.button, "Save the Director's proposed words");
  assert.match(card.lines[0], /The Director's proposed words in the preview shown \(not your words\)/);
});

test("the outfit keep is enforced by the Studio, forbidden words are refused, and nothing is offered after one rewrite", async () => {
  const h = await harness(), command = proposalCommand(h.project), text = "Make Shot 1's still more moody, but keep her outfit and the composition.";
  const dropped = MOODY.replace(OUTFIT, "dark coat");
  const outfit = brain({ drafts: [draft(dropped, ""), draft(MOODY)] });
  const rewritten = await still.executeDirectorStillDirectionCommand(await turn(h.project.id, { text, command }), h.deps(outfit));
  assert.equal(rewritten.stillDirectionReview.proposal.proposedInstruction, PROPOSED);
  assert.ok(rewritten.stillDirectionReview.proposal.check.firstAttemptFailures.some(row => /outfit words “black denim jacket over a grey tee, dark jeans and brown leather boots”/.test(row)));
  const bad = brain({ drafts: [draft(dropped, ""), draft(`${MOODY} Use Image 1 for the place; a tripod stands in the dusk.`)] });
  const refused = await still.executeDirectorStillDirectionCommand(await turn(h.project.id, { text, command }), h.deps(bad));
  assert.equal(refused.stillDirectionReview, undefined, "nothing is offered to save");
  assert.match(refused.text, /do not do what you asked, so I am not offering them to save/);
  assert.match(refused.text, /images, pictures or references/); assert.match(refused.text, /camera or camera equipment/);
  assert.match(refused.text, /Current instruction \(unchanged\): “Use Image 1 for the place: keep its layout, light, and surfaces\.\n\nPhotographic wide view/);
  assert.equal(h.writes, 0);
});

test("the proposal is bound to the current direction: a changed instruction, a missing admission and a hand-made command are refused", async () => {
  const h = await harness(), command = proposalCommand(h.project), text = "Make it moodier but keep her outfit.";
  /* No semantic admission: the natural words never re-parse into a proposal, so the owner's gate refuses. */
  const requestId = randomUUID(), recorded = director.beginDirectorRequest(h.project.id, requestId, { requestId, text, command });
  const user = await director.appendDirectorMessage(h.project.id, { role: "user", shotId: null, shotLabel: null, text, conversation: { kind: "reply", source: "artist" } }, undefined, { id: `${recorded.id}:user` });
  await assert.rejects(still.executeDirectorStillDirectionCommand({ projectId: h.project.id, requestId, userMessageId: user.id, assistantMessageId: `${recorded.id}:assistant`, command }, h.deps(brain({ drafts: [draft(MOODY)] }))),
    /differs from the actual recorded filmmaker request/);
  /* The Shot's words change after the request was read: refused, no model call. */
  const stub = brain({ drafts: [draft(MOODY)] });
  const input = await turn(h.project.id, { text, command });
  h.project = { ...h.project, shots: [{ ...h.project.shots[0], stillDirection: null, prompt: "Someone else's new words." }] };
  await assert.rejects(still.executeDirectorStillDirectionCommand(input, h.deps(stub)), /changed since your request was read/);
  assert.equal(stub.calls.length, 0);
  /* The contract: a proposal carries only its Shot, its basis and the guidance; never exact words or sources. */
  assert.throws(() => still.parseDirectorStillDirectionCommand({ ...command, exactInstruction: MOODY }), /guidance only/);
  assert.throws(() => still.parseDirectorStillDirectionCommand({ ...command, proposal: { ...command.proposal, origin: "artist-words" } }), /guidance only/);
  assert.throws(() => still.parseDirectorStillDirectionCommand({ ...command, proposal: { ...command.proposal, changes: [] } }), /guidance only/);
  /* With no recorded change, the adapter does not propose (the current words are shown). */
  const none = studio.directorStudioBuild("preview-still-direction", { ...DIRECTOR_STUDIO_NO_ARGS, shotNumber: 1 }, { project: { ...h.project, kind: "visual", song: null }, snapshot: {}, history: [], selectedShot: null, text: "Show me shot 1's still." });
  assert.deepEqual(none.command, { kind: "preview-still-direction", shotNumber: 1 });
});

test("the existing Save saves the Director's words and records the Director as author and the filmmaker as the one who accepted them", async () => {
  const h = await harness(), command = proposalCommand(h.project), stub = brain({ drafts: [draft(MOODY)] });
  const asked = await turn(h.project.id, { text: "Make Shot 1's still more moody, but keep her outfit and the composition.", command });
  const shown = await still.executeDirectorStillDirectionCommand(asked, h.deps(stub)), review = shown.stillDirectionReview;
  const card = studio.directorStillProposalSaveCard(review, h.project);
  await director.appendDirectorMessage(h.project.id, { role: "assistant", shotId: "opening", shotLabel: "Arrival", text: shown.text,
    conversation: { kind: "reply", source: "system", stillDirectionReview: review, semanticProposal: card } }, undefined, { id: asked.assistantMessageId });
  assert.equal(h.writes, 0);
  const press = await turn(h.project.id, { text: card.button, command: card.command, mode: "card", proposalMessageId: asked.assistantMessageId });
  const saved = await still.executeDirectorStillDirectionCommand(press, h.deps(stub));
  assert.equal(h.writes, 1);
  assert.equal(h.project.shots[0].stillDirection.exactInstruction, PROPOSED);
  assert.equal(h.project.shots[0].stillDirection.revision, review.preview.direction.revision);
  assert.deepEqual(h.project.shots[0].stillDirection.inputs, review.preview.direction.inputs);
  assert.deepEqual(saved.stillDirectionProvenance, { version: 1, instructionOrigin: "director-proposal", instructionAuthor: "director", acceptedBy: "artist",
    acceptedOnMessageId: press.userMessageId, reviewMessageId: review.messageId, previewSha256: review.preview.previewSha256, revision: review.preview.direction.revision,
    model: MODEL, roomPassIds: review.proposal.roomPassIds });
  assert.match(saved.text, /the Director's proposed words, which you accepted with this Save\. The Director wrote them; they are not your words/);
  /* A replay of the same Save writes nothing again and keeps the same record. */
  const replay = await still.executeDirectorStillDirectionCommand({ ...press, recovering: true }, h.deps(stub));
  assert.equal(replay.replayed, true); assert.equal(h.writes, 1); assert.equal(replay.stillDirectionProvenance.instructionAuthor, "director");
  assert.equal(stub.calls.length, 2, "the Save calls no model");
});

/* ── review r15 fixes ──────────────────────────────────────────────────────────────────────────────────────────────── */
test("review r15 (finding 9): a plain “not”, “never” or “no” the current words did not have is refused; one already there is not", () => {
  const run = (proposed, current = CURRENT) => check.directorStillProposalChecks({ current, proposed, draft: draft(proposed), changes: CHANGES, keep: KEEP });
  for (const [proposed, word] of [[MOODY.replace("cold blue shadows pooling", "the sky never clears, cold blue shadows pooling"), "never"],
    [MOODY.replace("cold blue shadows pooling", "the light is not warm, cold blue shadows pooling"), "not"],
    [MOODY.replace("cold blue shadows pooling", "no sun, cold blue shadows pooling"), "no"]]) {
    assert.ok(run(proposed).some(row => row.startsWith(`it adds a negation (“${word}”)`)), `${word}: ${JSON.stringify(run(proposed))}`);
  }
  /* The same negation already in the current words is not an addition. */
  const had = CURRENT.replace("under a pale morning sky", "under a sky that is not bright");
  assert.ok(!run(had.replace("not bright", "not bright, heavy and dark"), had).some(row => /adds a negation/.test(row)));
});

test("review r15 (finding 11): a proposal that is not an object is a 400 refusal, never a TypeError", () => {
  assert.equal(still.parseDirectorStillProposalRequest(null), null);
  assert.equal(still.parseDirectorStillProposalRequest("x"), null);
  for (const proposal of [null, "words", 3]) {
    assert.throws(() => still.parseDirectorStillDirectionCommand({ kind: "preview-still-direction", shotNumber: 1, proposal }),
      error => error?.constructor?.name !== "TypeError" && error.status === 400, String(proposal));
  }
});

test("review r15 (trace): the meaning-check Room Pass finishes with its own summary, parsed or not, never the draft's", async () => {
  const { readRoomPasses } = await import("@/lib/brain/room-pass");
  const summaries = (projectId) => readRoomPasses(projectId, 20).map(row => row.summary);
  const ok = randomUUID();
  assert.equal((await server.proposeDirectorStillInstruction({ projectId: ok, current: CURRENT, changes: CHANGES, keep: KEEP }, { brain: brain({ drafts: [draft(MOODY)] }).fn })).status, "offered");
  assert.ok(summaries(ok).includes("still proposal meaning check: 1 change and 2 keeps judged; no problem found. Nothing was saved or drawn."), JSON.stringify(summaries(ok)));
  assert.ok(summaries(ok).includes("still proposal draft: one unsaved proposal; nothing was saved or drawn."));
  const garbled = randomUUID();
  await server.proposeDirectorStillInstruction({ projectId: garbled, current: CURRENT, changes: CHANGES, keep: KEEP }, { brain: brain({ drafts: [draft(MOODY)], verify: "not json" }).fn });
  assert.ok(summaries(garbled).includes("still proposal meaning check: the answer could not be read as a check; nothing was saved or drawn."), JSON.stringify(summaries(garbled)));
  assert.ok(!summaries(garbled).some(row => /meaning check: one unsaved proposal/.test(row ?? "")));
});

/* ── SIZE IN THE FRAME, AND A REQUEST TO CHANGE ONE THING KEEPS THE REST (owner's production turn, 2026-12-01) ────────── */
const SHOT11 = "naturalistic documentary photography. The woman is small in the frame, with the space around her filling most of the picture. The woman is at the left third of the frame, seen from behind. She stands at the foot of the path, looking out toward the wooden jetty as the wind stirs the tall golden wheat stalks along the bank.\n\nShe wears an olive canvas field jacket over a cream knit sweater, dark jeans and brown leather walking boots.";
/* The words the live 35B drafted for "She looks like a giant. Make her realistically proportioned to the environment". */
const LIVE_DRAFT = SHOT11.replace("The woman is small in the frame,", "The woman is realistically proportioned to the environment,");
const checksOf = (proposed, guidance) => check.directorStillProposalChecks({ current: SHOT11, proposed, draft: { instruction: proposed, keptWords: [], changed: [] }, ...guidance });
const GIANT = { changes: ["character scale is too large (looks like a giant/50 feet tall)"], keep: [], request: "Shot 11's opening still is bad. She looks like a giant. Make her realistically proportioned to the environment and regenerate it. Keep everything else the same." };

test("a size-down request may not remove words that already ask for her small, nor any framing word it is not about; the live draft is refused", () => {
  const found = checksOf(LIVE_DRAFT, GIANT);
  assert.ok(found.some(row => /removes “small in the frame”, which already asks for the person smaller in the picture/.test(row)), found.join("\n"));
  /* Removing a framing word the size request is not about is refused too. */
  assert.ok(checksOf(LIVE_DRAFT.replace(" at the left third of the frame,", ""), GIANT).some(row => /drops the framing words “left third”/.test(row)));
  /* Kept and added to: no size or framing finding. */
  const better = SHOT11.replace("The woman is small in the frame,", "The woman is small and distant in the frame, far down the path,");
  assert.deepEqual(checksOf(better, GIANT).filter(row => /small in the frame|framing words/.test(row)), []);
});

test("framing words stay through an unrelated change, leave only on a framing change, and a request for her bigger may replace “small in the frame”", () => {
  const mood = { changes: ["make the light moodier"], keep: [], request: "Make it moodier." };
  const moved = SHOT11.replace(" at the left third of the frame,", "");
  assert.ok(checksOf(moved, mood).some(row => /drops the framing words “left third”/.test(row)));
  assert.deepEqual(checksOf(SHOT11.replace("the wind stirs", "a cold dusk wind stirs"), mood).filter(row => /framing words|small in the frame/.test(row)), []);
  const move = { changes: ["move her to the right third"], keep: [], request: "Move her to the right third." };
  assert.deepEqual(checksOf(SHOT11.replace("left third", "right third"), move).filter(row => /framing words/.test(row)), []);
  const bigger = { changes: ["make her bigger and nearer"], keep: [], request: "Make her bigger and nearer." };
  assert.deepEqual(checksOf(SHOT11.replace("The woman is small in the frame,", "The woman is near, large in the frame,"), bigger).filter(row => /small in the frame/.test(row)), []);
});

test("the drafting and checking rules say size in the frame, the body's proportions and the place's scale apart", () => {
  const draft = check.directorStillProposalMessages({ current: SHOT11, ...GIANT })[0].content;
  assert.match(draft, /SIZE IN THE FRAME .* BODY'S PROPORTIONS .* SCALE OF THE PLACE are three different things/);
  assert.match(draft, /never remove or weaken them, and add words that ask for it more strongly/);
  assert.doesNotMatch(draft, /by editing or adding words about light, shadow, colour, weather, time of day and mood\./, "a change is no longer steered to light and mood only");
  const verify = check.directorStillProposalVerifyMessages({ current: SHOT11, proposed: LIVE_DRAFT, ...GIANT })[0].content;
  assert.match(verify, /words that only echo the request \("realistically proportioned"\) do not address it/);
});
