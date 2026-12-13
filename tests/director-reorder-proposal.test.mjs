import assert from "node:assert/strict";
import { test } from "node:test";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { createDirectorReorderProposal, parseDirectorReorderProposal, directorReorderProposalMatches } from "@/lib/director/reorder-proposal";

const stamp = "2026-09-07T20:00:00.000Z";

test("edited Director reorder freezes exact take edits and preserves generation timing instead of slot reflow", () => {
  const { project } = proposalFixture();
  project.timelineEditMode = { version: 1, fps: 24 };
  project.shots = project.shots.map((shot, index) => ({ ...shot, clip: ref(`${shot.id}.mp4`), clipRunId: `run-${index}`,
    clipEdit: { version: 1, source: { ref: ref(`${shot.id}.mp4`), clipRunId: `run-${index}`, sha256: "a".repeat(64), byteLength: 100,
      frameCount: 120, fpsNumerator: 24, fpsDenominator: 1 }, inFrame: 24, outFrame: 48 + index * 24, holdFrames: 24, outputFps: 24 } }));
  const proposal = createDirectorReorderProposal(project, { shotId: "b", direction: "earlier" }, "edited-reorder", stamp);
  assert.deepEqual(proposal.source.timelineEditMode, project.timelineEditMode);
  assert.deepEqual(proposal.preview.shots.map(row => [row.id, row.audioStart, row.audioEnd, row.durationSeconds, row.sceneNumber]),
    [["b", 4, 11, 7, 2], ["a", 0, 4, 4, 1], ["c", null, null, 3, 3]]);
  assert.deepEqual(proposal.preview.shots[0].clipEdit, project.shots[1].clipEdit);
  assert.deepEqual(parseDirectorReorderProposal(proposal), proposal);
  assert.equal(directorReorderProposalMatches(project, proposal), true);
  for (const mutate of [
    p => { p.shots[0].clipEdit.holdFrames++; },
    p => { p.shots[0].clipRunId = "new-run-same-file"; },
    p => { p.timelineEditMode.fps = 30; },
  ]) {
    const changed = structuredClone(project); mutate(changed);
    assert.equal(directorReorderProposalMatches(changed, proposal), false, "edit/take/mode drift must reject the reviewed source even with unchanged project timestamp");
  }
  for (const mutate of [
    p => { delete p.source.timelineEditMode; },
    p => { p.source.timelineEditMode = null; },
    p => { p.source.timelineEditMode = null; for (const row of [...p.source.shots, ...p.preview.shots]) delete row.clipEdit; },
    p => { p.source.timelineEditMode.future = true; },
    p => { delete p.source.shots[0].clipEdit; },
    p => { delete p.preview.shots[0].clipEdit; },
    p => { p.preview.shots[0].clipEdit.outFrame = 121; },
    p => { p.source.shots[0].clipEdit.outputFps = 30; },
  ]) {
    const changed = structuredClone(proposal); mutate(changed);
    assert.equal(parseDirectorReorderProposal(changed), null, "edited proposal parser requires a complete closed mode and exact valid take facts");
  }
});
export function proposalFixture() {
  const project = mkProject([
    mkShot({ id: "a", label: "Arrival", index: 0, audioStart: 0, audioEnd: 4, durationSeconds: 4, sceneNumber: 1 }),
    mkShot({ id: "b", label: "Departure", index: 1, audioStart: 4, audioEnd: 11, durationSeconds: 7, sceneNumber: 2 }),
    mkShot({ id: "c", label: "Coda", index: 2, audioStart: null, audioEnd: null, durationSeconds: 3, sceneNumber: 3 }),
  ]);
  project.updatedAt = stamp;
  return { project, proposal: createDirectorReorderProposal(project, { shotId: "b", direction: "earlier" }, "proposal-1", stamp) };
}

test("preview freezes the full slot reflow, scene change, duration and restoration order", () => {
  const { project, proposal } = proposalFixture();
  assert.deepEqual(proposal.source.shots.map(s => [s.id, s.audioStart, s.audioEnd, s.durationSeconds, s.sceneNumber]), [["a", 0, 4, 4, 1], ["b", 4, 11, 7, 2], ["c", null, null, 3, 3]]);
  assert.deepEqual(proposal.preview.shots.map(s => [s.id, s.index, s.audioStart, s.audioEnd, s.durationSeconds, s.sceneNumber]), [["b", 0, 0, 4, 4, 1], ["a", 1, 4, 11, 7, 2], ["c", 2, null, null, 3, 3]]);
  assert.deepEqual(proposal.preview.originalShotOrder, ["a", "b", "c"]);
  assert.equal(proposal.source.originalShotOrder, null);
  assert.equal(proposal.source.projectRevision, project.updatedAt);
  assert.match(proposal.reason, /Departure.*earlier/);
  assert.equal(proposal.decision, null);
  project.shots[0].label = "edited later";
  assert.equal(proposal.source.shots[0].label, "Arrival");
});

test("existing restoration order survives; explicit targets and boundaries cannot be guessed", () => {
  const { project } = proposalFixture();
  project.originalShotOrder = ["deleted", "c", "a", "b"];
  assert.deepEqual(createDirectorReorderProposal(project, { shotId: "b", direction: "later" }, "p", stamp).preview.originalShotOrder, project.originalShotOrder);
  for (const request of [{ shotId: "missing", direction: "earlier" }, { shotId: "a", direction: "earlier" }, { shotId: "c", direction: "later" }]) {
    assert.throws(() => createDirectorReorderProposal(project, request, "p", stamp));
  }
});

test("stored proposal parser is closed and rejects malformed authority and incomplete previews", () => {
  const { proposal } = proposalFixture();
  assert.deepEqual(parseDirectorReorderProposal(proposal), proposal);
  for (const mutate of [
    p => { p.version = 2; }, p => { p.action = "retake"; }, p => { p.order = ["b", "a"]; },
    p => { p.requested.direction = "guess"; }, p => { p.source.shots[1].id = "a"; },
    p => { p.preview.shots.pop(); }, p => { p.preview.shots[0].audioStart = "0"; },
    p => { p.preview.shots[0].index = 4; }, p => { p.createdAt = "tomorrow"; },
    p => { p.decision = { kind: "accepted", actor: "brain", at: stamp }; },
  ]) {
    const broken = structuredClone(proposal); mutate(broken);
    assert.equal(parseDirectorReorderProposal(broken), null, JSON.stringify(broken));
  }
});
