import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readDirectorCharacterReferences, executeDirectorCharacterReferenceCommand, typedDirectorCharacterReferenceCommand, parseDirectorCharacterReferenceCommand } from "@/lib/director/character-reference-commands";
import { CHARACTER_HEADSHOT_KLEIN_MANAGED_REFERENCE_RECIPE, CHARACTER_FULL_BODY_KLEIN_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";
import { characterManagedReferencePackage } from "@/lib/comfy/character-managed-reference-package";
import { createCharacterManagedReferenceCandidate, createCharacterManagedReferenceCandidateAcceptance } from "@/lib/projects/character-managed-reference-candidate-record";
import { characterManagedReferenceAcceptanceProof } from "@/lib/projects/character-managed-reference-candidate";
import { createCharacterManagedReferenceWorkflowPackagePayload } from "@/lib/projects/character-managed-reference-workflow-package-contract";
import { parseCharacterManagedReferenceHumanReviewInput } from "@/lib/projects/character-managed-reference-review-contract";

const digest = value => createHash("sha256").update(value).digest("hex");
const headshot = CHARACTER_HEADSHOT_KLEIN_MANAGED_REFERENCE_RECIPE, body = CHARACTER_FULL_BODY_KLEIN_MANAGED_REFERENCE_RECIPE;
function fixture(embodiment = "human", options = {}) {
  const projectId = options.projectId ?? randomUUID(), characterId = randomUUID(), revision = "2026-10-21T13:00:00.000Z", sourceSha = options.sourceSha ?? digest("synthetic approved complete figure");
  const ref = { filename: "complete-figure.png", subfolder: "test-assets", type: "output" };
  const character = { id: characterId, name: options.name ?? (embodiment === "human" ? "Mira" : "Tink"), updatedAt: revision, description: "",
    castForm: { embodiment, form: embodiment === "human" ? "a woman" : "a small mechanical creature", pronoun: embodiment === "human" ? "she" : "it" },
    views: { front: ref }, sourceArtifact: { ref, artifactId: `sha256:${sourceSha}`, artifactSha256: sourceSha, byteLength: 42,
      selectedFrom: { kind: "managed-view", view: "front" }, provenance: "generated-derivative", selectedAt: revision } };
  const messages = [], reservedId = randomUUID(), calls = { issue: 0, admit: 0, review: [], adopt: [], wake: 0, reconcile: 0, replace: 0 };
  let candidate = null, acceptance = null, job = null, output = null, requestBinding = null;
  const deps = { profile: () => "dgx-spark", definition: view => view === "headshot" ? headshot : body,
    project: async () => ({ id: projectId, shots: [] }), character: async id => id === characterId ? character : null,
    assets: async () => ({ phaseId: "new-assets", error: null, cards: [{ kind: "character", cardId: "new-character-card", officialId: characterId, name: character.name, sourceArtifactSha256: sourceSha,
      reviewed: true, selectedConceptId: "approved-full-figure", candidates: [{ conceptId: "approved-full-figure", status: "completed", artSha256: sourceSha, runId: options.sourceRunId ?? "source-concept-run" }] }] }),
    messages: async () => messages, request: () => ({ input: { characterReference: requestBinding } }), uuid: () => reservedId,
    projection: async recipe => ({ characterId, targetView: recipe.targetView, state: candidate ? "candidate" : "ready", candidate, acceptance, run: null, reason: null }),
    issue: async (recipe, _characterId, _overrides, request = {}) => {
      calls.issue++;
      const pkg = characterManagedReferencePackage(recipe);
      candidate = createCharacterManagedReferenceCandidate(recipe, { id: randomUUID(), characterId, characterRevision: character.updatedAt,
        sourceArtifact: character.sourceArtifact, subjectDescription: character.description || null, ...(request.exactPrompt !== undefined ? { exactPrompt: request.exactPrompt } : {}), targetSlot: { state: "empty" }, packageEvidence: {
          artifactId: pkg.packageId, revisionId: pkg.packageRevision, rawSourceSha256: pkg.rawSourceSha256, sourceGraphSha256: pkg.sourceGraphSha256,
          modelManifestSha256: pkg.modelManifestSha256, operationalStatusAtIssue: "sovereign" } });
      return { candidate };
    },
    accept: async recipe => { acceptance = createCharacterManagedReferenceCandidateAcceptance(recipe, { id: randomUUID(), candidate, proof: characterManagedReferenceAcceptanceProof(candidate) }); return { acceptance }; },
    admit: async (recipe, input, options) => {
      calls.admit++;
      const runId = options.randomUuid();
      assert.equal(runId, reservedId, "only the already recorded reservation may supply the UUID seam");
      const selector = `zerobandwidth-runs/${runId}/source-image-0-${sourceSha}.png`;
      job = { id: runId, kind: "workflow-package", resourceType: recipe.resourceType, resourceId: characterId, status: "queued",
        payload: createCharacterManagedReferenceWorkflowPackagePayload(recipe, { runId, candidate, acceptance, referenceImageSelector: selector }),
        createdAt: revision, updatedAt: revision, startedAt: null, finishedAt: null, lastError: null };
      return { runId, status: "queued" };
    },
    job: id => job?.id === id ? job : null, receipt: id => ({ status: "available", run: { id } }),
    reconcile: async options => { calls.reconcile++; assert.deepEqual(options.list().map(row => row.id), [reservedId]); job.status = "queued"; }, wake: () => { calls.wake++; },
    output: () => { if (!output) throw new Error("No synthetic output yet"); return output; },
    review: async (recipe, input) => {
      assert.ok(parseCharacterManagedReferenceHumanReviewInput(recipe, input), "the same existing review contract must accept these exact answers and derived verdict");
      calls.review.push(input); output.review = { actor: input.actor, verdict: input.verdict, disposition: input.verdict === "pass" ? "approved" : "rejected", eventId: digest("review"), payloadSha256: digest("review-payload") };
    },
    adopt: async (_recipe, proof) => { calls.adopt.push(proof); return { outcome: "adopted" }; },
    identify: async () => ({ sha256: sourceSha, byteLength: 42 }),
    readBytes: async () => ({ bytes: new Uint8Array(42) }), quality: async () => ({ blocker: null }),
    maintenance: async (_id, _label, action) => action(),
    replace: async (_id, input) => {
      assert.equal(input.expectedCharacterRevision, character.updatedAt); assert.equal(input.expectedSourceArtifactSha256, sourceSha);
      assert.deepEqual(input.expectedCurrent, character.views.body ?? null);
      calls.replace++; character.views.body = input.ref; character.updatedAt = "2026-10-21T13:01:00.000Z";
      return { character, changed: true };
    },
  };
  async function send(text, binding) {
    const reading = await readDirectorCharacterReferences(projectId, deps), command = typedDirectorCharacterReferenceCommand(text, reading, binding);
    const userMessageId = randomUUID(), assistantMessageId = randomUUID();
    messages.push({ id: userMessageId, role: "user", text }); requestBinding = binding ?? null;
    const result = await executeDirectorCharacterReferenceCommand({ projectId, requestId: randomUUID(), userMessageId, assistantMessageId, command }, deps);
    messages.push({ id: assistantMessageId, role: "assistant", conversation: { characterReference: result.characterReference }, text: result.text });
    return result;
  }
  function finish(recipe = headshot) {
    job.status = "succeeded"; job.finishedAt = revision;
    output = { version: 1, characterId, targetView: recipe.targetView, candidateId: candidate.id, candidateSha256: candidate.candidateSha256,
      acceptanceId: acceptance.id, acceptanceSha256: acceptance.acceptanceSha256, runId: reservedId, outputCandidateSha256: digest("output-candidate"),
      outputReceipt: { eventId: digest("output-receipt"), sha256: digest("rendered reference"), byteLength: 50, mediaKind: "image" },
      output: { href: "/synthetic-output", contentSha256: digest("rendered reference") }, review: null,
      humanReviewProtocol: { questions: recipe.review.questions, responses: recipe.review.responses, deterministicRule: recipe.review.deterministicRule } };
    return output;
  }
  return { projectId, character, messages, calls, deps, send, reservedId, finish, getJob: () => job };
}
const display = preview => ({ messageId: preview.messageId, previewSha: preview.previewSha });
const reviewed = (preview, output) => ({ ...display(preview), outputSha256: output.outputReceipt.sha256, outputReceiptEventId: output.outputReceipt.eventId });

test("castable new sources do not falsely complete managed onboarding, and nonhuman forms need no invented human headshot", async () => {
  const human = fixture(), nonhuman = fixture("other");
  const a = await readDirectorCharacterReferences(human.projectId, human.deps), b = await readDirectorCharacterReferences(nonhuman.projectId, nonhuman.deps);
  assert.equal(a.characters[0].castable, true);
  assert.equal(a.characters[0].managedViewsReady, false);
  assert.equal(a.characters[0].baselineInventoryReady, false);
  assert.deepEqual(a.characters[0].missing, ["headshot", "body"]);
  assert.deepEqual(b.characters[0].required, []);
  assert.deepEqual(b.characters[0].missing, []);
  assert.equal(b.characters[0].managedViewsReady, true, "the already reviewed complete-form source needs no invented extra render");
  assert.equal(b.characters[0].baselineInventoryReady, false, "optional managed slots remain truthfully absent");
  assert.equal(b.characters[0].sourceRunId, "source-concept-run");
  assert.equal(human.calls.issue + nonhuman.calls.issue, 0);
});

test("preparation preserves the approved full-figure source and enforces sequential human reference review", async () => {
  const f = fixture(), source = structuredClone(f.character.sourceArtifact);
  await assert.rejects(f.send("Prepare Mira's Full Body reference."), /Headshot first/);
  assert.equal(f.calls.issue, 0);
  const result = await f.send("As the simulated filmmaker, prepare Mira's Headshot reference.");
  assert.equal(result.characterReference.runId, f.reservedId);
  assert.equal(result.characterReference.candidate.sourceArtifact.artifactSha256, source.artifactSha256);
  assert.deepEqual(f.character.sourceArtifact, source);
  assert.equal(f.calls.admit, 0);
});

test("an explicit one-image request uses its reserved Run and exact-source replay never submits another", async () => {
  const f = fixture(), prepared = await f.send("Prepare Mira's Headshot reference."), binding = display(prepared.characterReference);
  const text = "As the simulated filmmaker, approve Mira's Headshot instructions and authorize one new image.";
  await f.send(text, binding);
  assert.equal(f.calls.admit, 1);
  await f.send(text, binding);
  assert.equal(f.calls.admit, 1);
  f.getJob().status = "admitting";
  await f.send(text, binding);
  assert.equal(f.calls.reconcile, 1);
  assert.equal(f.calls.wake, 1);
  assert.equal(f.calls.admit, 1);
  f.getJob().status = "failed";
  await f.send(text, binding);
  assert.equal(f.calls.admit, 1, "a failed Run is preserved rather than retried");
});

test("actual simulated review and adoption bind the displayed output without a human attestation", async () => {
  const f = fixture(), prepared = await f.send("Prepare Mira's Headshot reference."), p = prepared.characterReference;
  await f.send("Approve Mira's Headshot instructions and authorize one new image.", display(p));
  const output = f.finish(), binding = reviewed(p, output), source = structuredClone(f.character.sourceArtifact);
  await assert.rejects(f.send("As the simulated filmmaker, I reviewed Mira's Headshot image. All displayed checks pass; adopt this exact image.", { ...binding, outputSha256: "f".repeat(64) }), /exact displayed image hash/);
  assert.equal(f.calls.review.length, 0);
  await f.send("As the simulated filmmaker, I reviewed Mira's Headshot image. All displayed checks pass; adopt this exact image.", binding);
  assert.equal(f.calls.review.length, 1);
  assert.equal(f.calls.review[0].actor, "agent");
  assert.equal(f.calls.review[0].humanAttestation, false);
  assert.equal(f.calls.adopt[0].actor, "agent");
  assert.equal(f.calls.adopt[0].humanAdoptionAttestation, false);
  assert.equal(f.calls.adopt[0].runId, f.reservedId);
  assert.equal(f.calls.adopt[0].outputSha256, output.outputReceipt.sha256);
  assert.deepEqual(f.character.sourceArtifact, source);
  await assert.rejects(f.send("Adopt Mira's Headshot image.", binding), /same review actor/);
  assert.equal(f.calls.admit, 1);
});

test("ambiguous consent and unknown authority fields cannot grant a managed render", async () => {
  const f = fixture(), reading = await readDirectorCharacterReferences(f.projectId, f.deps);
  assert.equal(typedDirectorCharacterReferenceCommand("yes", reading), null);
  assert.equal(typedDirectorCharacterReferenceCommand("Should I authorize Mira's Headshot image?", reading), null);
  assert.equal(typedDirectorCharacterReferenceCommand("Do not prepare Mira's Headshot reference.", reading), null);
  for (const text of ["Approve this exact board and build its four Shots.", "Adopt this story.", "Prepare the next shot."]) {
    assert.equal(typedDirectorCharacterReferenceCommand(text, reading), null, "unrelated approvals remain with their existing owners");
  }
  const displayed = { messageId: "shown", previewSha: "a".repeat(64) };
  for (const text of [
    "Approve Mira's Headshot instructions and authorize one new image if it fits the budget.",
    "Approve Mira's Headshot instructions and authorize one new image when I confirm.",
    "Maybe approve Mira's Headshot instructions and authorize one new image.",
    "I reviewed Mira's Headshot image. All displayed checks pass; adopt it unless I change my mind.",
  ]) assert.equal(typedDirectorCharacterReferenceCommand(text, reading, displayed), null, "conditional consent cannot authorize or adopt");
  assert.equal(typedDirectorCharacterReferenceCommand("Approve Mira's Headshot instructions and authorize one new image; no variants or retries.", reading, displayed).maxNewRuns, 1);
  assert.throws(() => typedDirectorCharacterReferenceCommand("Approve Mira's Headshot instructions and authorize images.", reading, { messageId: "shown", previewSha: "a".repeat(64) }), /one new image/);
  assert.throws(() => parseDirectorCharacterReferenceCommand({ kind: "authorize-character-reference", binding: { messageId: "shown", previewSha: "a".repeat(64) }, maxNewRuns: 1, actor: "human" }), /Unsupported/);
  assert.equal(f.calls.admit, 0);
});

test("the actual explicit rejection records fail against the exact output without inventing positive findings or adopting", async () => {
  const f = fixture("human", { name: "Elira" }), prepared = await f.send("Prepare Elira's Headshot reference."), p = prepared.characterReference;
  await f.send("Approve Elira's Headshot instructions and authorize one new image.", display(p));
  const output = f.finish(), binding = reviewed(p, output), source = structuredClone(f.character.sourceArtifact);
  const text = `As the simulated filmmaker, I reviewed Elira's Headshot image from Run ${p.runId}, image SHA-256 ${output.outputReceipt.sha256}. It shows her complete figure rather than a head-and-shoulders portrait. The front-facing-head-and-shoulders check fails. Reject this Headshot output and preserve her approved original full-figure identity.`;
  const result = await f.send(text, binding);
  assert.match(result.text, /rejected/i);
  assert.equal(f.calls.review.length, 1);
  const review = f.calls.review[0];
  assert.equal(review.actor, "agent");
  assert.equal(review.humanAttestation, false);
  assert.equal(review.verdict, "fail");
  assert.equal(review.answers["acceptable-for-managed-headshot-role"], "no");
  assert.ok(Object.entries(review.answers).filter(([key]) => key !== "acceptable-for-managed-headshot-role").every(([,value]) => value === "unable"));
  assert.equal(review.outputSha256, output.outputReceipt.sha256);
  assert.equal(review.outputReceiptEventId, output.outputReceipt.eventId);
  assert.equal(review.runId, p.runId);
  assert.equal(review.note, text);
  assert.equal(f.calls.adopt.length, 0);
  assert.equal(f.calls.admit, 1, "review cannot create a replacement Run");
  assert.equal(f.calls.issue, 1);
  assert.deepEqual(f.character.sourceArtifact, source);
  const reading = await readDirectorCharacterReferences(f.projectId, f.deps);
  assert.equal(reading.characters[0].views[0].output.review.verdict, "fail");
  assert.equal(reading.characters[0].managedViewsReady, false);
  assert.equal(typedDirectorCharacterReferenceCommand("As the simulated filmmaker, reject Elira's Headshot output. Do not adopt it.", reading, binding).verdict, "fail");
  assert.equal(typedDirectorCharacterReferenceCommand("Do not reject Elira's Headshot output.", reading, binding), null);
  await assert.rejects(f.send("As the simulated filmmaker, adopt Elira's Headshot image.", binding), /passing exact-output review/);
});

test("quoted exact artist headshot instructions use the editable candidate authority verbatim without appended body prose or generation", async () => {
  const f = fixture("human", { name: "Elira" });
  f.character.description = "Her complete clothed figure, sturdy boots, windbreaker and satchel are visible.";
  const source = structuredClone(f.character.sourceArtifact), exact = "Front-facing head-and-shoulders portrait of the same woman. Her whole head and both shoulders fill the image; the lower edge of the frame falls at her upper chest. Preserve her face and jacket collar. Plain even grey background.";
  const result = await f.send(`As the simulated filmmaker, prepare Elira's Headshot using these exact words: “${exact}” Do not generate an image yet.`);
  assert.equal(result.characterReference.candidate.intent.exactPrompt, exact);
  assert.equal(result.characterReference.candidate.intent.exactPromptSha256, digest(exact));
  assert.equal(result.characterReference.candidate.intent.seed, 424242, "the existing recipe seed is preserved without requesting another variant");
  assert.equal(result.characterReference.candidate.recipe.promptOrigin, "artist-edited");
  assert.equal(result.characterReference.candidate.sourceArtifact.artifactSha256, source.artifactSha256);
  assert.deepEqual(f.character.sourceArtifact, source);
  assert.equal(f.calls.issue, 1);
  assert.equal(f.calls.admit, 0);
  assert.equal(f.calls.review.length + f.calls.adopt.length, 0);
  const reading = await readDirectorCharacterReferences(f.projectId, f.deps), spaced = ` \n${exact}\n `;
  assert.equal(typedDirectorCharacterReferenceCommand(`Prepare Elira's Headshot using these exact words: "${spaced}"`, reading).exactPrompt, spaced, "quoted artist bytes are not trimmed or normalized");
  assert.throws(() => typedDirectorCharacterReferenceCommand("Prepare Elira's Headshot using these exact words: unquoted instruction", reading), /quotation marks/);
});

test("the actual combined readiness and headshot request prepares one exact preview through Director Chat without generation", async context => {
  context.mock.method(globalThis, "fetch", async () => new Response("No external model or GPU is available in this isolated fixture", { status: 503 }));
  const store = await import("@/lib/projects/store"), director = await import("@/lib/projects/director");
  const project = await store.createProject({ name: `Managed onboarding ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 36 });
  const f = fixture("human", { projectId: project.id, name: "Elira" });
  f.deps.project = store.getProjectReadOnly;
  f.deps.messages = director.readDirectorMessages;
  const shared = await import("@/lib/director/character-reference-commands");
  context.mock.module("@/lib/director/character-reference-commands", { namedExports: {
    ...shared,
    readDirectorCharacterReferences: id => readDirectorCharacterReferences(id, f.deps),
    executeDirectorCharacterReferenceCommand: input => executeDirectorCharacterReferenceCommand(input, f.deps),
  } });
  const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
  const requestId = randomUUID(), text = "As the simulated filmmaker, is Elira ready for production now? Distinguish her selected complete-figure identity source from approved managed reference views. Please prepare her front headshot from that exact approved full-figure source for my review. Do not generate it yet. Do not spend another image Run until I approve the exact bounded headshot proposal.";
  const body = { text, requestId }, routeContext = { params: Promise.resolve({ projectId: project.id }) };
  const post = () => POST(new Request("http://sandbox/api/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), routeContext);
  const response = await post(), result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  const preview = result.assistantMessage.conversation?.characterReference;
  assert.ok(preview, "an actual preparation request must reach the existing managed candidate owner instead of generic proof-count advice");
  assert.equal(preview.characterId, f.character.id);
  assert.equal(preview.targetView, "headshot");
  assert.equal(preview.candidate.sourceArtifact.artifactSha256, f.character.sourceArtifact.artifactSha256);
  assert.equal(result.userMessage.conversation.source, "agent");
  assert.match(result.assistantMessage.text, /castable selected identity/);
  assert.match(result.assistantMessage.text, /onboarding incomplete/);
  assert.equal(f.calls.issue, 1);
  assert.equal(f.calls.admit, 0);
  assert.equal(f.calls.review.length + f.calls.adopt.length, 0);
  assert.deepEqual((await store.getProjectReadOnly(project.id)).shots, []);
  const refreshed = await (await GET(new Request("http://sandbox/api/director"), routeContext)).json();
  assert.equal(refreshed.messages.find(row => row.id === result.assistantMessage.id).conversation.characterReference.previewSha, preview.previewSha);
  assert.equal(refreshed.state.characterReferences.characters[0].managedViewsReady, false);
  const replay = await (await post()).json();
  assert.equal(replay.replayed, true);
  assert.equal(replay.assistantMessage.conversation.characterReference.previewSha, preview.previewSha);
  assert.equal(f.calls.issue, 1, "refresh and acknowledged replay cannot issue another candidate");
  assert.equal(f.calls.admit, 0);
  const reuseText = actualReuseText.replace("6209a34c6208dbeaa85c27f2f13462d198048e06c20464718f2f54820e9876e6", f.character.sourceArtifact.artifactSha256).replace("d18288e2-49bf-4b28-9582-3be140bbd8a0", "source-concept-run");
  const reuseBody = { text: reuseText, requestId: randomUUID() };
  const postReuse = () => POST(new Request("http://sandbox/api/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(reuseBody) }), routeContext);
  const reusedResponse = await postReuse(), reused = await reusedResponse.json();
  assert.equal(reusedResponse.status, 200, JSON.stringify(reused));
  assert.match(reused.assistantMessage.text, /Reused.*exact reviewed original image/);
  assert.equal(reused.userMessage.conversation.source, "agent"); assert.equal(f.calls.replace, 1); assert.equal(f.calls.admit, 0);
  const afterReuse = await (await GET(new Request("http://sandbox/api/director"), routeContext)).json();
  const bodyInventory = afterReuse.state.characterReferences.characters[0].views.find(row => row.targetView === "body");
  assert.equal(bodyInventory.reusedSource.actor, "agent"); assert.equal(bodyInventory.reusedSource.sourceRunId, "source-concept-run");
  assert.equal((await (await postReuse()).json()).replayed, true); assert.equal(f.calls.replace, 1);
});


const actualReuseText = "As the simulated filmmaker, use Elira's approved original complete-figure source as her Full Body reference instead of the rejected new render. I reviewed that original image from Run d18288e2-49bf-4b28-9582-3be140bbd8a0, SHA-256 6209a34c6208dbeaa85c27f2f13462d198048e06c20464718f2f54820e9876e6. I approve its mature face, clothed proportions, jacket, trousers, satchel, boots and complete head-to-boots framing for the Full Body reference. Its handheld lantern remains unapproved as a production prop. Reuse these exact existing bytes with zero new image Runs, preserving her selected identity and rejected history.";
const reuseFixture = () => fixture("human", { name: "Elira", sourceSha: "6209a34c6208dbeaa85c27f2f13462d198048e06c20464718f2f54820e9876e6", sourceRunId: "d18288e2-49bf-4b28-9582-3be140bbd8a0" });

test("actual Chat77 reuses the exact reviewed original figure as Body with truthful agent evidence and no generated Run", async () => {
  const f = reuseFixture(), original = structuredClone(f.character.sourceArtifact);
  f.character.views.headshot = { filename: "approved-headshot.png", subfolder: "test-assets", type: "output" };
  const head = structuredClone(f.character.views.headshot), reading = await readDirectorCharacterReferences(f.projectId, f.deps);
  const command = typedDirectorCharacterReferenceCommand(actualReuseText, reading);
  assert.equal(command.kind, "reuse-character-source-full-body");
  const userMessageId = randomUUID(), requestId = randomUUID(), input = { projectId: f.projectId, requestId, userMessageId, assistantMessageId: randomUUID(), command };
  f.messages.push({ id: userMessageId, role: "user", text: actualReuseText });
  const result = await executeDirectorCharacterReferenceCommand(input, f.deps);
  assert.match(result.text, /reused|reus/i); assert.match(result.text, /no new.*Run|zero.*Run/i);
  assert.deepEqual(f.character.views.body, original.ref); assert.deepEqual(f.character.sourceArtifact, original); assert.deepEqual(f.character.views.headshot, head);
  assert.equal(f.character.viewProvenance?.body, undefined, "a reused concept is not a fabricated managed-generation adoption");
  assert.equal(f.calls.replace, 1); assert.equal(f.calls.issue + f.calls.admit + f.calls.review.length + f.calls.adopt.length, 0);
  const refreshed = await readDirectorCharacterReferences(f.projectId, f.deps), bodyView = refreshed.characters[0].views.find(row => row.targetView === "body");
  assert.equal(bodyView.reusedSource.sourceSha256, original.artifactSha256); assert.equal(bodyView.reusedSource.sourceRunId, command.sourceRunId);
  assert.equal(bodyView.reusedSource.actor, "agent"); assert.equal(bodyView.reusedSource.userMessageId, userMessageId);
  assert.equal(bodyView.adopted, false); assert.equal(bodyView.run, null); assert.equal(bodyView.output, null);
  assert.deepEqual(refreshed.characters[0].missing, ["headshot"], "unreviewed manual Headshot inventory is not claimed as adopted");
  assert.equal(refreshed.characters[0].baselineInventoryReady, true);
  await executeDirectorCharacterReferenceCommand(input, f.deps); assert.equal(f.calls.replace, 1, "same request reconciles existing exact inventory without another mutation");
  f.deps.identify = async () => ({ sha256: "f".repeat(64), byteLength: 42 });
  await assert.rejects(executeDirectorCharacterReferenceCommand(input, f.deps), /source|bytes|image/i);
  assert.equal(f.calls.replace, 1);
});

test("source reuse refuses ambiguous approval, wrong source identity and headshot-only authority before writing inventory", async () => {
  const f = reuseFixture(), reading = await readDirectorCharacterReferences(f.projectId, f.deps);
  for (const text of [actualReuseText.replace("use Elira's", "maybe use Elira's"), actualReuseText.replace("use Elira's", "do not use Elira's"), actualReuseText.replace("I approve", "I might approve")]) {
    let command = null; try { command = typedDirectorCharacterReferenceCommand(text, reading); } catch (error) { assert.equal(error.status, 409); }
    assert.equal(command, null);
  }
  await assert.rejects(f.send(actualReuseText.replace("6209a34c6208dbeaa85c27f2f13462d198048e06c20464718f2f54820e9876e6", "f".repeat(64))), /exact|source|image/i);
  f.character.sourceArtifact.selectedFrom.view = "headshot"; f.character.views.headshot = f.character.sourceArtifact.ref;
  await assert.rejects(f.send(actualReuseText), /full.figure|complete.figure|headshot/i);
  assert.equal(f.calls.replace, 0); assert.equal(f.calls.admit, 0);
});

test("a lost source-reuse acknowledgement reconciles only its already-journaled operation and refuses later slot drift", async () => {
  const f = reuseFixture(), reading = await readDirectorCharacterReferences(f.projectId, f.deps), command = typedDirectorCharacterReferenceCommand(actualReuseText, reading);
  const userMessageId = randomUUID(), input = { projectId: f.projectId, requestId: randomUUID(), userMessageId, assistantMessageId: randomUUID(), command };
  f.messages.push({ id: userMessageId, role: "user", text: actualReuseText });
  const replace = f.deps.replace;
  f.deps.replace = async (...args) => { await replace(...args); throw new Error("Lost acknowledgement after the inventory owner committed"); };
  await assert.rejects(executeDirectorCharacterReferenceCommand(input, f.deps), /Lost acknowledgement/);
  assert.equal(f.calls.replace, 1);
  let readingAfter = await readDirectorCharacterReferences(f.projectId, f.deps);
  assert.equal(readingAfter.characters[0].views.find(row => row.targetView === "body").reusedSource, undefined, "a pending operation is not falsely reported complete");
  f.deps.replace = replace;
  await executeDirectorCharacterReferenceCommand(input, f.deps);
  assert.equal(f.calls.replace, 1, "the same journaled operation reconciles existing bytes rather than writing another inventory entry");
  readingAfter = await readDirectorCharacterReferences(f.projectId, f.deps);
  assert.equal(readingAfter.characters[0].views.find(row => row.targetView === "body").reusedSource.userMessageId, userMessageId);
  f.character.views.body = { filename: "someone-elses-body.png", subfolder: "test-assets", type: "output" };
  await assert.rejects(executeDirectorCharacterReferenceCommand(input, f.deps), /Body slot|image bytes changed/);
  assert.equal(f.calls.replace, 1); assert.equal(f.calls.admit, 0);
});

test("source reuse respects current revision and the existing image-quality refusal", async () => {
  const stale = reuseFixture(), reading = await readDirectorCharacterReferences(stale.projectId, stale.deps), command = typedDirectorCharacterReferenceCommand(actualReuseText, reading), userMessageId = randomUUID();
  stale.messages.push({ id: userMessageId, role: "user", text: actualReuseText }); stale.character.updatedAt = "later-character-edit";
  await assert.rejects(executeDirectorCharacterReferenceCommand({ projectId: stale.projectId, requestId: randomUUID(), userMessageId, assistantMessageId: randomUUID(), command }, stale.deps), /differs|revision/);
  assert.equal(stale.calls.replace, 0);
  const small = reuseFixture(); small.deps.quality = async () => ({ blocker: "The full-figure image is too small." });
  await assert.rejects(small.send(actualReuseText), /too small/);
  assert.equal(small.calls.replace, 0); assert.equal(small.calls.admit, 0);
});

test("actual Chat81 production-readiness question reads reference state without a creative completion", async () => {
  const f = fixture("human");
  const text = "As the simulated filmmaker, are the characters ready for production?";
  const reading = await readDirectorCharacterReferences(f.projectId, f.deps);
  assert.equal(typedDirectorCharacterReferenceCommand(text, reading)?.kind, "inspect-character-references");
  const result = await f.send(text);
  assert.deepEqual(result.characterReferences.characters[0].missing, ["headshot", "body"]);
  assert.equal(result.characterReferences.characters[0].castable, true);
  assert.equal(f.calls.issue + f.calls.admit + f.calls.replace, 0);
});
