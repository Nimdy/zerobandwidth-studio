import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/projects/store";

async function fixture() {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  const project = await store.createProject({ name: "Director proposal sandbox" });
  const a = await store.addShot(project.id, { label: "Arrival", prompt: "Arrival" });
  const b = await store.addShot(project.id, { label: "Departure", prompt: "Departure" });
  await store.updateShot(project.id, a.id, { audioStart: 0, audioEnd: 4, durationSeconds: 4, sceneNumber: 1 });
  await store.updateShot(project.id, b.id, { audioStart: 4, audioEnd: 11, durationSeconds: 7, sceneNumber: 2 });
  return { project: await store.getProject(project.id), a, b };
}
const issue = (f) => store.issueDirectorReorderProposal(f.project.id, { shotId: f.b.id, direction: "earlier" });
const ordered = p => [...p.shots].sort((a,b) => a.index-b.index).map(s => s.id);
const timeline = p => [...p.shots].sort((a,b) => a.index-b.index).map(s => [s.id,s.index,s.audioStart,s.audioEnd,s.durationSeconds,s.sceneNumber]);

test("issuance persists a complete pending preview without editing the project; absent old journal is readable", async () => {
  const f = await fixture();
  assert.deepEqual(await store.readDirectorReorderProposals(f.project.id), []);
  const proposal = await issue(f);
  assert.deepEqual(await store.getProject(f.project.id), f.project);
  assert.deepEqual(await store.readDirectorReorderProposals(f.project.id), [proposal]);
  assert.deepEqual(await issue(f), proposal, "retrying issuance with the same unchanged request returns the same pending authority");
});

test("accept is one atomic recorded reorder, matching the ordinary reorder owner and preserving restoration", async () => {
  const f = await fixture(); const proposal = await issue(f);
  const [one, retry] = await Promise.all([store.decideDirectorReorderProposal(proposal.id, "accept"), store.decideDirectorReorderProposal(proposal.id, "accept")]);
  assert.equal(one.proposal.decision.kind, "accepted");
  assert.deepEqual(retry.proposal, one.proposal);
  // The preview records 0-based positions (so recorded previews keep matching); the store writes the creation
  // convention, position + 1.
  assert.deepEqual(proposal.preview.shots.map(s => s.index), [0, 1]);
  assert.deepEqual(timeline(one.project), proposal.preview.shots.map(s => [s.id,s.index + 1,s.audioStart,s.audioEnd,s.durationSeconds,s.sceneNumber]));
  const normal = await fixture();
  const reordered = await store.reorderShots(normal.project.id, [normal.b.id, normal.a.id]);
  assert.deepEqual(timeline(one.project).map(s => s.slice(1)), timeline(reordered).map(s => s.slice(1)));
  assert.deepEqual(one.project.originalShotOrder, [f.a.id,f.b.id]);
  await store.restoreShotOrder(f.project.id);
  const restored = await store.getProject(f.project.id);
  assert.deepEqual(ordered(restored), [f.a.id,f.b.id]);
  const replay = await store.decideDirectorReorderProposal(proposal.id, "accept");
  assert.deepEqual(replay.project, restored, "accepted replay must never overwrite a later manual edit");
  assert.deepEqual(replay.proposal, one.proposal);
  await assert.rejects(store.decideDirectorReorderProposal(proposal.id, "refuse"), /already accepted/);
});

test("refuse is durable and edits neither shots nor project timestamps", async () => {
  const f = await fixture(); const proposal = await issue(f);
  const result = await store.decideDirectorReorderProposal(proposal.id, "refuse");
  assert.equal(result.proposal.decision.kind, "refused");
  assert.deepEqual(result.project, f.project);
  assert.deepEqual((await store.decideDirectorReorderProposal(proposal.id, "refuse")).proposal, result.proposal);
  await assert.rejects(store.decideDirectorReorderProposal(proposal.id, "accept"), /already refused/);
});

test("changed source and tampered complete preview refuse stale, never reinterpreting pending intent", async () => {
  for (const kind of ["source", "preview"]) {
    const f = await fixture(); const proposal = await issue(f);
    if (kind === "source") await store.updateShot(f.project.id, f.a.id, { durationSeconds: 5 });
    else {
      const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
      const db = JSON.parse(await readFile(file, "utf8"));
      db.directorProposals.find(p => p.id === proposal.id).preview.shots[0].durationSeconds = 99;
      await writeFile(file, JSON.stringify(db));
    }
    const before = await store.getProject(f.project.id);
    const result = await store.decideDirectorReorderProposal(proposal.id, "accept");
    assert.equal(result.proposal.decision.kind, "stale");
    assert.deepEqual(result.project, before);
  }
});

test("malformed or duplicate stored proposal records fail closed without erasing the journal", async () => {
  const f = await fixture(); const proposal = await issue(f);
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const original = await readFile(file, "utf8");
  try {
    const db = JSON.parse(original); db.directorProposals.push(proposal);
    await writeFile(file, JSON.stringify(db));
    const broken = await readFile(file, "utf8");
    await assert.rejects(store.readDirectorReorderProposals(f.project.id), /malformed/);
    await assert.rejects(store.decideDirectorReorderProposal(proposal.id, "accept"), /malformed/);
    assert.equal(await readFile(file, "utf8"), broken);
  } finally { await writeFile(file, original); }
});

test("commit preserves every non-reorder field, including media, takes and review; it writes once", async () => {
  const f = await fixture();
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const db = JSON.parse(await readFile(file, "utf8"));
  const shot = db.projects.find(p => p.id === f.project.id).shots.find(s => s.id === f.a.id);
  Object.assign(shot, { clip: { filename: "kept.mp4", subfolder: "takes", type: "output" }, keyframe: { filename: "start.png", subfolder: "stills", type: "output" }, clipRunId: "kept-run", review: { decision: "approved", note: "Keep the tail" }, clipTakes: [{ id: "take-a", filename: "kept.mp4" }] });
  await writeFile(file, JSON.stringify(db));
  const before = await store.getProject(f.project.id); const proposal = await issue(f);
  const audit = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db-writes.log");
  const count = (await readFile(audit, "utf8")).trim().split("\n").length;
  const result = await store.decideDirectorReorderProposal(proposal.id, "accept");
  assert.equal((await readFile(audit, "utf8")).trim().split("\n").length, count + 1, "one JSON commit carries both execution and decision");
  const untouched = ({ index, audioStart, audioEnd, durationSeconds, sceneNumber, updatedAt, ...fields }) => fields;
  for (const shot of before.shots) assert.deepEqual(untouched(result.project.shots.find(s => s.id === shot.id)), untouched(shot));
});

test("the in-lock active shot ownership recheck refuses pending acceptance without a decision", async () => {
  const f = await fixture(); const proposal = await issue(f);
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const db = JSON.parse(await readFile(file, "utf8"));
  db.projects.find(p => p.id === f.project.id).shots[0].status = "rendering";
  await writeFile(file, JSON.stringify(db));
  await assert.rejects(store.decideDirectorReorderProposal(proposal.id, "accept"), /active|render/i);
  assert.equal((await store.readDirectorReorderProposal(proposal.id)).decision, null);
});

test("a confirmed reorder preserves an original order saved by an earlier manual reorder", async () => {
  const f = await fixture();
  await store.reorderShots(f.project.id, [f.b.id, f.a.id]);
  const proposal = await store.issueDirectorReorderProposal(f.project.id, { shotId: f.a.id, direction: "earlier" });
  const result = await store.decideDirectorReorderProposal(proposal.id, "accept");
  assert.deepEqual(result.project.originalShotOrder, [f.a.id, f.b.id]);
});
