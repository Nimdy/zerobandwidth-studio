import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import * as store from "@/lib/projects/store";
import { readDirectorMessages } from "@/lib/projects/director";
import {
  requestDirectorQualityReview, readDirectorQualityReview, runNextDirectorQualityReview,
  hasPendingDirectorQualityReview, qualityReviewText,
} from "@/lib/director/quality-review-server";

async function prepare(projectId, scope) {
  const project = await store.getProjectReadOnly(projectId);
  if (!project) throw new Error("Missing isolated project");
  return { schema: "director-quality-packet-v1", projectId, projectUpdatedAt: project.updatedAt, scope,
    sourceSha: createHash("sha256").update(JSON.stringify(project)).digest("hex"), preparedAt: new Date().toISOString(),
    sources: [], shots: [], omissions: ["Synthetic no-media fixture; not a visual quality qualification."] };
}
function report(packet, input) {
  return { schema: "director-quality-review-v1", projectId: packet.projectId, requestId: input.requestId,
    scope: packet.scope, sourceSha: packet.sourceSha, status: "inconclusive", startedAt: "2026-10-22T12:00:00.000Z",
    completedAt: "2026-10-22T12:00:01.000Z", requirements: [], findings: [], frames: [], shots: [], sources: [], passes: [],
    limitations: ["No real footage in this isolated lifecycle test."], omissions: packet.omissions, artistAcceptance: "not-performed" };
}

test("quality request, completed evidence and conversation survive replay without changing project sources or repeating inference", async () => {
  const project = await store.createProject({ name: `Synthetic quality lifecycle ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  const before = await store.getProjectReadOnly(project.id);
  let inferences = 0, wakes = 0;
  const deps = { prepare, wake: async () => { wakes++; }, execute: async (packet, input) => {
    inferences++; input.onProgress?.("Comparing synthetic source-bound evidence"); return report(packet, input);
  } };
  const requestId = randomUUID();
  const first = await requestDirectorQualityReview(project.id, { requestId, scope: "movie" }, deps);
  assert.equal(first.status, "queued"); assert.equal(inferences, 0);
  await requestDirectorQualityReview(project.id, { requestId, scope: "movie" }, deps);
  assert.equal(hasPendingDirectorQualityReview(), true);
  const pass = await runNextDirectorQualityReview(deps);
  assert.equal(pass.worked, true); assert.equal(inferences, 1);
  const completed = await readDirectorQualityReview(project.id, { prepare }), wakeCount = wakes;
  assert.equal(completed.status, "inconclusive"); assert.equal(completed.stale, false);
  assert.equal(completed.report.artistAcceptance, "not-performed");
  assert.deepEqual(await readDirectorQualityReview(project.id, { prepare }), completed);
  assert.equal(wakes, wakeCount, "a GET projection never wakes inference");
  const messages = await readDirectorMessages(project.id);
  assert.equal(messages.length, 1); assert.deepEqual(messages[0].conversation.qualityReview, completed);
  assert.match(messages[0].text, /not edits, artistic acceptance or permission to rerender/i);
  assert.deepEqual(await store.getProjectReadOnly(project.id), before, "QA must not mutate creative sources, media, edits or approvals");
  const replay = await requestDirectorQualityReview(project.id, { requestId, scope: "movie" }, deps);
  assert.deepEqual(replay, completed);
  const cached = await requestDirectorQualityReview(project.id, { requestId: randomUUID(), scope: "movie" }, deps);
  assert.equal(cached.status, "inconclusive"); assert.equal(inferences, 1, "same-source request reuses immutable evidence");
  assert.equal(hasPendingDirectorQualityReview(), false);
  assert.equal((await runNextDirectorQualityReview(deps)).worked, false);
  assert.equal((await readDirectorMessages(project.id)).length, 1, "recovery cannot duplicate its terminal chat turn");
  assert.match(qualityReviewText(cached), /No movie is quality-qualified merely because the review completed/i);
  const changedBytes = async (id, scope) => ({ ...await prepare(id, scope), sourceSha: "b".repeat(64) });
  assert.equal((await readDirectorQualityReview(project.id, { prepare: changedBytes })).stale, true,
    "a changed source hash is stale even when project.updatedAt did not change");
  assert.equal((await requestDirectorQualityReview(project.id, { requestId, scope: "movie" }, { ...deps, prepare: changedBytes })).stale, true,
    "replay preserves the original identity and cannot claim byte-drifted sources are current");
});

test("request identity is source-bound after project changes, and changed pending inputs stop without inference", async () => {
  const project = await store.createProject({ name: `Synthetic stale quality ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  let inferences = 0;
  const deps = { prepare, wake: async () => {}, execute: async (packet, input) => { inferences++; return report(packet, input); } };
  const requestId = randomUUID(), original = await requestDirectorQualityReview(project.id, { requestId, scope: "coverage" }, deps);
  await store.addShot(project.id, { label: "Explicit isolated source change", prompt: "A blue wall." });
  const replay = await requestDirectorQualityReview(project.id, { requestId, scope: "coverage" }, deps);
  assert.equal(replay.sourceSha, original.sourceSha); assert.equal(replay.stale, true);
  await assert.rejects(requestDirectorQualityReview(project.id, { requestId, scope: "movie" }, deps), /different sources or scope/i);
  await runNextDirectorQualityReview(deps);
  const result = await readDirectorQualityReview(project.id, { prepare });
  assert.equal(result.status, "failed"); assert.equal(result.stale, true); assert.equal(inferences, 0);
  assert.match(result.error, /sources changed before this quality review/i);
  assert.equal(hasPendingDirectorQualityReview(), false);
});

test("shared reservation wait preserves the same request and never creates a generation grant or retry candidate", async () => {
  const project = await store.createProject({ name: `Synthetic busy quality ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  const before = await store.getProjectReadOnly(project.id), requestId = randomUUID();
  let modelCalls = 0, busy = true;
  const deps = { prepare, wake: async () => {}, execute: async (packet, input) => {
    if (busy) throw Object.assign(new Error("Existing shared reservation is busy."), { code: "quality-review-busy" });
    modelCalls++; return report(packet, input);
  } };
  await Promise.all([requestDirectorQualityReview(project.id, { requestId, scope: "movie" }, deps),
    requestDirectorQualityReview(project.id, { requestId, scope: "movie" }, deps)]);
  assert.equal((await runNextDirectorQualityReview(deps)).deferred, true);
  const waiting = await readDirectorQualityReview(project.id, { prepare });
  assert.equal(waiting.requestId, requestId); assert.equal(waiting.status, "queued"); assert.equal(modelCalls, 0);
  assert.equal((await readDirectorMessages(project.id)).length, 0);
  busy = false;
  await runNextDirectorQualityReview(deps);
  assert.equal(modelCalls, 1); assert.equal(hasPendingDirectorQualityReview(), false);
  assert.deepEqual(await store.getProjectReadOnly(project.id), before);
});

test("busy recovery carries completed pass evidence instead of buying the same model completion again", async () => {
  const project = await store.createProject({ name: `Synthetic checkpoint quality ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  let completions = 0;
  const deps = { prepare, wake: async () => {}, execute: async (packet, input) => {
    const completed = input.checkpoints.find(item => item.passId === "requirements-1" && item.state === "complete");
    if (!completed) {
      completions++;
      const bound = { sourceSha: packet.sourceSha, passId: "requirements-1", inputSha256: "c".repeat(64) };
      await input.onCheckpoint({ ...bound, state: "started" });
      await input.onCheckpoint({ ...bound, state: "complete", pass: { id: "requirements-1", kind: "requirements", shotIds: [],
        status: "complete", durationMs: 1, model: "synthetic", inputSha256: bound.inputSha256, rawResponse: '{"requirements":[],"findings":[]}',
        imageInputs: [], estimatedInputTokens: 0, tokenUsage: null, error: null, omissions: [] }, value: { requirements: [], findings: [] } });
      throw Object.assign(new Error("Another producer owns the next shared reservation."), { code: "quality-review-busy" });
    }
    assert.equal(completed.value.requirements.length, 0);
    return report(packet, input);
  } };
  await requestDirectorQualityReview(project.id, { requestId: randomUUID(), scope: "coverage" }, deps);
  assert.equal((await runNextDirectorQualityReview(deps)).deferred, true);
  await runNextDirectorQualityReview(deps);
  assert.equal(completions, 1);
  assert.equal((await readDirectorQualityReview(project.id, { prepare })).status, "inconclusive");
  assert.equal(hasPendingDirectorQualityReview(), false);
});

test("a review delivered after a separate source edit remains historical, without rewriting the report", async () => {
  const project = await store.createProject({ name: `Synthetic delayed quality delivery ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  const deps = { prepare, wake: async () => {}, execute: async (packet, input) => {
    const original = report(packet, input);
    await store.addShot(project.id, { label: "Separate explicit fixture edit during review", prompt: "The same blue wall." });
    return original;
  } };
  const queued = await requestDirectorQualityReview(project.id, { requestId: randomUUID(), scope: "movie" }, deps);
  await runNextDirectorQualityReview(deps);
  const delivered = (await readDirectorMessages(project.id))[0];
  assert.equal(delivered.conversation.qualityReview.stale, true);
  assert.equal(delivered.conversation.qualityReview.report.sourceSha, queued.sourceSha);
  assert.match(delivered.text, /earlier project sources/i);
  assert.equal((await readDirectorQualityReview(project.id, { prepare })).stale, true);
});

/*
 * ONE REVIEW PER MOVIE (Four Seasons take 3, 2026-11-20): the render hook runs as each clip's measurement finishes,
 * after the batch, so 32 measurements asked for 32 reviews of one finished movie, each due to post its own copy.
 */
test("render-hook requests for the same movie share one review, one inference and one chat turn", async () => {
  const project = await store.createProject({ name: `Synthetic one review per movie ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  let inferences = 0;
  const deps = { prepare, wake: async () => {}, execute: async (packet, input) => { inferences++; return report(packet, input); } };
  const first = await requestDirectorQualityReview(project.id, { requestId: `render-${randomUUID()}`, scope: "movie", oncePerSource: true }, deps);
  const second = await requestDirectorQualityReview(project.id, { requestId: `render-${randomUUID()}`, scope: "movie", oncePerSource: true }, deps);
  assert.equal(second.requestId, first.requestId, "the second measurement finds the queued review of the same movie");
  while ((await runNextDirectorQualityReview(deps)).worked) { /* drain */ }
  assert.equal(inferences, 1);
  assert.equal((await readDirectorMessages(project.id)).length, 1);
  const after = await requestDirectorQualityReview(project.id, { requestId: `render-${randomUUID()}`, scope: "movie", oncePerSource: true }, deps);
  assert.equal(after.requestId, first.requestId, "a completed review of the same movie answers it too");
  assert.equal((await runNextDirectorQualityReview(deps)).worked, false);
  assert.equal((await readDirectorMessages(project.id)).length, 1);
});

test("render-hook duplicates queued before the fix post nothing twice; an artist's own request is still answered", async () => {
  const project = await store.createProject({ name: `Synthetic queued duplicates ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  let inferences = 0;
  const deps = { prepare, wake: async () => {}, execute: async (packet, input) => { inferences++; return report(packet, input); } };
  for (let i = 0; i < 3; i++) await requestDirectorQualityReview(project.id, { requestId: `render-${randomUUID()}`, scope: "movie" }, deps);
  await requestDirectorQualityReview(project.id, { requestId: randomUUID(), scope: "movie", userMessageId: "artist-turn" }, deps);
  while ((await runNextDirectorQualityReview(deps)).worked) { /* drain */ }
  assert.equal(inferences, 1, "the same sources are reviewed once");
  assert.equal((await readDirectorMessages(project.id)).length, 2, "one render review turn and the artist's own answer");
  assert.equal(hasPendingDirectorQualityReview(), false, "the silent duplicates are settled, not left pending");
  const latest = await readDirectorQualityReview(project.id, { prepare });
  assert.equal(latest.status, "inconclusive");
});

test("when the movie changes under queued render duplicates, the first posts its stop and the rest settle without a turn each", async () => {
  // Take 3: the cut changed the sources while the first of 32 render requests ran; each would have stopped and said so.
  const project = await store.createProject({ name: `Synthetic stopped duplicates ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  let inferences = 0;
  const deps = { prepare, wake: async () => {}, execute: async (packet, input) => { inferences++; return report(packet, input); } };
  for (let i = 0; i < 3; i++) await requestDirectorQualityReview(project.id, { requestId: `render-${randomUUID()}`, scope: "movie" }, deps);
  const cut = { ...deps, prepare: async (id, scope) => ({ ...await prepare(id, scope), sourceSha: "c".repeat(64) }) };
  while ((await runNextDirectorQualityReview(cut)).worked) { /* drain */ }
  assert.equal(inferences, 0);
  const messages = await readDirectorMessages(project.id);
  assert.equal(messages.length, 1, "one stop in the conversation, not one per clip");
  assert.match(messages[0].text, /earlier project sources/i);
  assert.equal(hasPendingDirectorQualityReview(), false);
});
