/**
 * THE SHOT ORDER PROPOSAL (spec §2.4, §9.3, P3). Every change to the order of built Shots is a reviewed proposal the
 * artist accepts; the accept applies Shots, the "Out of the film" bin and the board's panels in ONE write; a Shot that
 * leaves the film keeps every still, clip, take and Run id and comes back whole; and the reorder fence is the
 * project's own, so a render of another project refuses nothing while a render of this project's Shot still refuses.
 *
 * Held on isolated data (tests/setup.mjs), through the real routes and the real store.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { mkProject, mkShot } from "./helpers.mjs";
import * as store from "@/lib/projects/store";
import { cockpitDb } from "@/lib/server/sqlite";
import { createDirectorReorderProposal, parseDirectorReorderProposal, planShotOrderChange } from "@/lib/director/reorder-proposal";
import { POST as proposalsPost } from "@/app/api/projects/[projectId]/director/proposals/route";
import { POST as execute } from "@/app/api/director/execute/route";
import { POST as shotsReorder } from "@/app/api/projects/[projectId]/shots/reorder/route";
import { POST as scenesReorder } from "@/app/api/projects/[projectId]/scenes/reorder/route";
import { POST as beatCut } from "@/app/api/projects/[projectId]/beat-cut/route";

const DB = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
const AUDIT = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db-writes.log");
const writes = async () => (await readFile(AUDIT(), "utf8")).trim().split("\n").length;
const request = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (projectId) => ({ params: Promise.resolve({ projectId }) });
const order = (project) => [...project.shots].sort((a, b) => a.index - b.index).map((shot) => shot.id);
const ref = (filename, subfolder = "fixture") => ({ filename, subfolder, type: "output" });

/** Edit the stored record directly, the way a render that already settled left it. */
async function patchStored(projectId, edit) {
  const db = JSON.parse(await readFile(DB(), "utf8"));
  edit(db.projects.find((project) => project.id === projectId));
  await writeFile(DB(), JSON.stringify(db));
}
/** Three Shots on a board of three panels (not a Film's), each built from its panel, the middle one with media. */
async function fixture(name = "Shot order sandbox") {
  const project = await store.createProject({ name });
  const shots = [];
  for (const [label, seconds] of [["Arrival", 4], ["Door", 6], ["Departure", 8]]) shots.push(await store.addShot(project.id, { label, prompt: `${label} prompt`, motionPrompt: `${label} moves`, durationSeconds: seconds, sceneNumber: 1 }));
  await store.createStoryboardBoard(project.id, "Board");
  const panels = [];
  for (const shot of shots) panels.push(await store.addStoryboardPanel(project.id, { beat: shot.label, sketchPrompt: `${shot.label} sketch` }));
  await patchStored(project.id, (stored) => {
    stored.shots.forEach((shot, at) => { shot.storyboardPanelId = panels[at].id; });
    Object.assign(stored.shots[1], {
      keyframe: ref("door-still.png"), keyframeRunId: "run-door-still", clip: ref("door.mp4"), clipRunId: "run-door-clip",
      takes: [{ id: "take-1", clip: ref("door-take-1.mp4"), clipRunId: "run-door-take-1", createdAt: "2026-11-18T10:00:00.000Z" }],
      review: { decision: "approved", note: "keep the tail" },
    });
  });
  return { id: project.id, shots: shots.map((shot) => shot.id), panels: panels.map((panel) => panel.id) };
}
async function propose(projectId, ops, origin = "artist") {
  const response = await proposalsPost(request({ ops, origin }), ctx(projectId));
  return { status: response.status, body: await response.json() };
}
async function decide(proposalId, decision = "accept") {
  const response = await execute(request({ proposalId, decision }));
  return { status: response.status, body: await response.json() };
}
function activeJob(projectId, shotId, id) {
  const stamp = new Date().toISOString();
  cockpitDb().prepare("INSERT INTO cockpit_jobs (id,kind,job_class,status,project_id,shot_id,stage,payload_json,result_json,created_at,updated_at) VALUES (?,'render-stage','gpu','running',?,?,'clip','{}','{}',?,?)")
    .run(id, projectId, shotId, stamp, stamp);
  return () => cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE id=?").run(id);
}
/** Only an expected read may reach the network: the narrower fence never asks ComfyUI's queue. */
function noNetwork(context) {
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url) => { calls.push(String(url)); throw new Error(`no network in this test: ${url}`); });
  return calls;
}

test("a drag's proposal writes nothing; its accept moves the Shots and the panels they were built from, together, in one write", async (context) => {
  noNetwork(context);
  const f = await fixture(), [a, b, c] = f.shots;
  const before = await store.getProject(f.id);
  const issued = await propose(f.id, [{ op: "move", shot: c, index: 0 }]);
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  const { proposal } = issued.body;
  assert.deepEqual([proposal.version, proposal.action, proposal.origin, proposal.decision], [2, "shot-order", "artist", null]);
  assert.deepEqual(proposal.preview.shots.map((row) => row.id), [c, a, b]);
  assert.deepEqual(proposal.preview.panels, [f.panels[2], f.panels[0], f.panels[1]], "the review says the panels follow");
  assert.ok(proposal.preview.consequences.some((row) => row.kind === "panels"));
  assert.deepEqual(await store.getProject(f.id), before, "a proposal is not an edit");

  const count = await writes();
  const accepted = await decide(proposal.id);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.proposal.decision.kind, "accepted");
  assert.equal(await writes(), count + 1, "Shots, panels and the decision share one write");
  const project = await store.getProject(f.id);
  assert.deepEqual(order(project), [c, a, b]);
  assert.deepEqual([...project.storyboardBoard.panels].sort((x, y) => x.order - y.order).map((panel) => panel.id), [f.panels[2], f.panels[0], f.panels[1]], "the board plays the same order");
  const untouched = ({ index, audioStart, audioEnd, durationSeconds, sceneNumber, updatedAt, ...rest }) => rest;
  for (const shot of before.shots) assert.deepEqual(untouched(project.shots.find((row) => row.id === shot.id)), untouched(shot), "no media, take, review or word changes");
  assert.deepEqual(project.originalShotOrder, [a, b, c], "the order before stays restorable");
});

test("a Shot taken out of the film goes to the bin whole, and Put back returns it whole", async (context) => {
  noNetwork(context);
  const f = await fixture(), [a, b, c] = f.shots;
  const record = (await store.getProject(f.id)).shots.find((shot) => shot.id === b);
  const out = await propose(f.id, [{ op: "remove", shot: b }]);
  assert.equal(out.status, 201, JSON.stringify(out.body));
  assert.deepEqual(out.body.proposal.preview.bin.map((row) => [row.id, row.place, row.still, row.clip, row.takes, row.leftAt]), [[b, 2, true, true, 1, null]]);
  assert.match(out.body.proposal.preview.consequences.find((row) => row.kind === "leaves").text, /leaves the film for the Out of the film bin, with its still, its clip and 1 earlier take\. Nothing is deleted/);
  assert.equal((await decide(out.body.proposal.id)).status, 200);
  let project = await store.getProject(f.id);
  assert.deepEqual(order(project), [a, c]);
  assert.equal(project.outOfFilm.length, 1);
  assert.deepEqual(project.outOfFilm[0].shot, record, "the record is kept exactly as it left: every still, clip, take, Run id and review");
  assert.deepEqual([project.outOfFilm[0].place, project.outOfFilm[0].proposalId], [2, out.body.proposal.id]);
  assert.deepEqual([...project.storyboardBoard.panels].map((panel) => panel.id).sort(), [...f.panels].sort(), "its panel stays on the board");

  const back = await propose(f.id, [{ op: "restore", shot: b, index: 1 }]);
  assert.equal(back.status, 201, JSON.stringify(back.body));
  assert.ok(back.body.proposal.preview.consequences.some((row) => row.kind === "returns"));
  assert.equal((await decide(back.body.proposal.id)).status, 200);
  project = await store.getProject(f.id);
  assert.deepEqual(order(project), [a, b, c]);
  assert.equal(project.outOfFilm, undefined, "an empty bin is no key at all, as on a project made before the bin");
  const kept = ({ index, updatedAt, ...rest }) => rest;
  assert.deepEqual(kept(project.shots.find((shot) => shot.id === b)), kept(record), "it comes back with everything it took");
});

test("copy, split, merge and a new shot are made as reviewed proposals; a copy has the words and no media, and two clips never merge", async (context) => {
  noNetwork(context);
  const f = await fixture(), [a, b, c] = f.shots;
  const split = await propose(f.id, [{ op: "split", shot: b, seconds: 2 }]);
  assert.equal(split.status, 201, JSON.stringify(split.body));
  assert.deepEqual(split.body.proposal.preview.shots.map((row) => [row.id, row.durationSeconds, row.made?.kind ?? null]), [[a, 4, null], [b, 2, null], ["new-0", 4, "split"], [c, 8, null]]);
  assert.ok(split.body.proposal.preview.consequences.some((row) => row.kind === "hold" && row.shot === b), "the clip made for 6 s is said to be out of date");
  assert.equal((await decide(split.body.proposal.id)).status, 200);
  let project = await store.getProject(f.id);
  const second = project.shots.find((shot) => !f.shots.includes(shot.id));
  assert.match(second.id, /^[0-9a-f-]{36}$/, "the accept gives the new Shot a real id");
  assert.deepEqual([second.index, second.durationSeconds, second.prompt, second.motionPrompt, second.keyframe, second.clip, second.takes, second.storyboardPanelId],
    [3, 4, "Door prompt", "Door moves", null, null, undefined, undefined], "the second half has the words, no media, no panel (third in play order: the accept stores the 1-based key a build gives)");
  const door = project.shots.find((shot) => shot.id === b);
  assert.deepEqual([door.durationSeconds, door.clip, door.keyframe], [2, ref("door.mp4"), ref("door-still.png")], "the take stays with the first half");

  const merge = await propose(f.id, [{ op: "merge-next", shot: a }]);
  assert.equal(merge.status, 201, "the first has no clip, so the two can become one");
  assert.equal((await decide(merge.body.proposal.id)).status, 200);
  project = await store.getProject(f.id);
  assert.equal(project.shots.find((shot) => shot.id === a).durationSeconds, 6);
  assert.deepEqual(project.outOfFilm.map((row) => row.shot.id), [b], "the shot taken in leaves for the bin, whole");

  await patchStored(f.id, (stored) => { stored.shots.find((shot) => shot.id === a).clip = ref("arrival.mp4"); });
  await patchStored(f.id, (stored) => { stored.shots.find((shot) => shot.id === second.id).clip = ref("second.mp4"); });
  const both = await propose(f.id, [{ op: "merge-next", shot: a }]);
  assert.equal(both.status, 409);
  assert.match(both.body.error, /both have clips\. Merging would keep one clip for both; make a dissolve between them on Edit instead\./);

  const copy = await propose(f.id, [{ op: "duplicate", shot: c }, { op: "insert", index: 0, label: "Cold open" }]);
  assert.equal(copy.status, 201, JSON.stringify(copy.body));
  assert.equal((await decide(copy.body.proposal.id)).status, 200);
  project = await store.getProject(f.id);
  const sorted = [...project.shots].sort((x, y) => x.index - y.index);
  assert.deepEqual(sorted.map((shot) => shot.label), ["Cold open", "Arrival", "Door · 2", "Departure", "Departure (copy)"]);
  const copied = sorted[4], source = sorted[3];
  assert.deepEqual([copied.prompt, copied.motionPrompt, copied.durationSeconds, copied.keyframe, copied.clip], [source.prompt, source.motionPrompt, source.durationSeconds, null, null]);
  assert.ok(!(copied.seed === source.seed && copied.refineSeed === source.refineSeed), "a copy is a new shot, not the same sample");
  assert.deepEqual([sorted[0].prompt, sorted[0].clip], ["", null], "a new shot starts empty");
});

test("a proposal made against a project that moved since is stale on accept, and nothing is written", async (context) => {
  noNetwork(context);
  const f = await fixture(), [, b] = f.shots;
  const issued = await propose(f.id, [{ op: "remove", shot: b }]);
  await store.updateShot(f.id, b, { label: "Door, renamed" });
  const before = await store.getProject(f.id);
  const result = await decide(issued.body.proposal.id);
  assert.equal(result.status, 200);
  assert.equal(result.body.proposal.decision.kind, "stale");
  assert.deepEqual(await store.getProject(f.id), before, "stale is refused, never merged");
  const again = await propose(f.id, [{ op: "remove", shot: b }]);
  assert.notEqual(again.body.proposal.id, issued.body.proposal.id);
  const superseded = (await store.readDirectorReorderProposals(f.id)).filter((row) => row.decision?.kind === "stale").length;
  assert.equal(superseded, 1);
});

test("a reorder while a shot of this project renders is refused; a render of another project refuses nothing and ComfyUI is never asked", async (context) => {
  const calls = noNetwork(context);
  const f = await fixture("Rendering project"), other = await fixture("Another project");
  const [a, b, c] = f.shots;
  const pending = await propose(f.id, [{ op: "move", shot: c, index: 0 }]);
  assert.equal(pending.status, 201, "a preview is never fenced: it writes no Shot");

  const release = activeJob(f.id, b, "p3-fence-own-render");
  try {
    const before = await store.getProject(f.id);
    const direct = await shotsReorder(request({ order: [c, a, b] }), ctx(f.id));
    assert.equal(direct.status, 409, "shots/reorder waits for this project's render");
    assert.deepEqual((await direct.json()).activeShotIds, [b]);
    const scenes = await scenesReorder(request({ order: [1] }), ctx(f.id));
    assert.equal(scenes.status, 409, "scenes/reorder waits for it too");
    const accept = await decide(pending.body.proposal.id);
    assert.equal(accept.status, 409, "the Director reorder accept waits for it");
    assert.deepEqual(accept.body.activeShotIds, [b]);
    assert.equal((await store.readDirectorReorderProposal(pending.body.proposal.id)).decision, null, "and records no decision");
    const snap = await beatCut(request({}), ctx(f.id));
    assert.equal(snap.status, 409, "the beat-cut apply waits for it");
    assert.match((await snap.json()).error, /Active generation work must settle/);
    assert.deepEqual(await store.getProject(f.id), before, "nothing was written");
    const refused = await decide(pending.body.proposal.id, "refuse");
    assert.equal(refused.body.proposal.decision.kind, "refused", "refusing stays available during the render");
  } finally { release(); }

  const releaseOther = activeJob(other.id, other.shots[1], "p3-fence-other-render");
  try {
    const direct = await shotsReorder(request({ order: [c, a, b] }), ctx(f.id));
    assert.equal(direct.status, 200, "another project's render no longer refuses this project's reorder");
    assert.deepEqual(order((await direct.json()).project), [c, a, b]);
    const next = await propose(f.id, [{ op: "move", shot: a, index: 0 }]);
    assert.equal((await decide(next.body.proposal.id)).status, 200, "nor the accept of a proposal");
    assert.deepEqual(calls, [], "the project's own fence never asks ComfyUI's queue or the global slot");
  } finally { releaseOther(); }
});

test("a v1 Director proposal in an older journal still reads and decides exactly as it was recorded", async (context) => {
  noNetwork(context);
  const f = await fixture(), [a, b, c] = f.shots;
  const project = await store.getProject(f.id);
  const v1 = createDirectorReorderProposal(project, { shotId: b, direction: "earlier" }, "old-v1-proposal", project.updatedAt);
  const db = JSON.parse(await readFile(DB(), "utf8"));
  db.directorProposals = [...(db.directorProposals ?? []), v1];
  await writeFile(DB(), JSON.stringify(db));
  assert.deepEqual(parseDirectorReorderProposal(v1), v1);
  assert.deepEqual((await store.readDirectorReorderProposals(f.id)).find((row) => row.id === v1.id), v1);
  const result = await decide(v1.id);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.proposal.decision.kind, "accepted");
  assert.deepEqual(order(await store.getProject(f.id)), [b, a, c]);
});

test("the planner refuses what a Film's plan, a cut laid on the song, or the edited cut cannot take, in the artist's words", () => {
  const scored = mkProject([mkShot({ id: "a", index: 0, audioStart: 0, audioEnd: 4, durationSeconds: 4 }), mkShot({ id: "b", index: 1, audioStart: 4, audioEnd: 10, durationSeconds: 6 })]);
  scored.updatedAt = "2026-11-18T10:00:00.000Z";
  for (const op of [{ op: "insert", index: 1, label: "New" }, { op: "duplicate", shot: "a" }, { op: "split", shot: "b", seconds: 2 }, { op: "merge-next", shot: "a" }]) {
    const plan = planShotOrderChange(scored, [op]);
    assert.equal(plan.ok, false);
    assert.match(plan.error, /laid on the song: every shot owns a slot of it/);
  }
  const gap = planShotOrderChange(scored, [{ op: "remove", shot: "a" }]);
  assert.equal(gap.ok, true);
  assert.deepEqual(gap.preview.shots.map((row) => [row.id, row.audioStart, row.audioEnd]), [["b", 4, 10]], "a removed shot's slot is left empty; the next keeps its own");
  assert.ok(gap.preview.consequences.some((row) => row.kind === "song" && /0–4 s|0 s–4 s/.test(row.text)));
  const moved = planShotOrderChange(scored, [{ op: "move", shot: "b", index: 0 }]);
  assert.deepEqual(moved.preview.shots.map((row) => [row.id, row.audioStart, row.audioEnd, row.durationSeconds]), [["b", 0, 4, 4], ["a", 4, 10, 6]], "an order change alone re-flows through the slots, as the drag always has");
  assert.equal(planShotOrderChange(scored, [{ op: "order", order: ["a", "b"] }]).error, "This changes nothing: the Shots already stand that way.");
  assert.match(planShotOrderChange(scored, [{ op: "move", shot: "missing", index: 0 }]).error, /no longer in the film/);
  assert.match(planShotOrderChange(scored, [{ op: "restore", shot: "a", index: 0 }]).error, /not in the Out of the film bin/);
});

test("the retired one-place move answers 410 and writes nothing: the film's order changes only through a reviewed proposal", async () => {
  const route = await import("@/app/api/projects/[projectId]/reorder/route");
  const response = await route.POST();
  assert.equal(response.status, 410);
  assert.match((await response.json()).error, /retired/);
});
