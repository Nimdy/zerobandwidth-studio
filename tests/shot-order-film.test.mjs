/**
 * A FILM'S BUILT SHOTS FOLLOW ITS PLAN (P3). The plan leads: a plan draft (P2) moves or removes shots on the Board and the
 * board's panels follow it; the built Shots keep their places until the artist accepts ONE Shot order proposal, which the
 * refresh offers, and which gives every built Shot its plan place and plan address (`Shot.film`) and takes out of the
 * film, into the bin, a Shot whose plan shot left the plan. After any accept `filmShotOrderDrift` reads in order.
 *
 * Held on isolated data through the real planning, refresh, proposal and decision routes.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { fixture, projectAll, store, artifacts } from "./film-projection-writer-fixture.mjs";
import path from "node:path";
import { drawEveryPanel } from "./board-drawn-fixture.mjs";

const route = await import("@/app/api/projects/[projectId]/planning/[stage]/route");
const { registerFilmPlanStages } = await import("@/lib/projects/planning/stages/film-plan");
const off = registerFilmPlanStages(); after(off);
const build = await import("@/lib/projects/storyboard-build-server");
const { filmShotOrderDrift, filmShotsFollowPlan } = await import("@/lib/projects/film-shot-order");
const { parseFilmPanelMetadata } = await import("@/lib/projects/film-board-types");
const { POST: refresh } = await import("@/app/api/projects/[projectId]/storyboard-board/refresh-shots/route");
const { POST: proposalsPost } = await import("@/app/api/projects/[projectId]/director/proposals/route");
const { POST: execute } = await import("@/app/api/director/execute/route");

const json = (body) => new Request("http://film.test/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (projectId) => ({ params: Promise.resolve({ projectId }) });
async function put(projectId, body) {
  const response = await route.PUT(new Request("http://film.test/api", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ projectId, stage: "film-scenes" }) });
  return { status: response.status, body: await response.json() };
}
const accepted = (projectId, kind, key = "") => artifacts.currentAcceptedPlanningArtifact(projectId, kind, key);
const units = (f) => f.material.notes.scenes.map((scene) => scene.id);
const ids = (f, unit) => accepted(f.project.id, "film.shots", unit).content.plan.shots.map((shot) => shot.id);
function baseOf(f) {
  const scenes = accepted(f.project.id, "film.scenes");
  return { scenes: { artifactId: scenes.id, contentSha: scenes.contentSha }, shots: Object.fromEntries(units(f).flatMap((unit) => {
    const row = accepted(f.project.id, "film.shots", unit); return row ? [[unit, { artifactId: row.id, contentSha: row.contentSha }]] : [];
  })) };
}
const draft = (f, ops, extra = {}) => ({ structure: { base: baseOf(f), ops }, ...extra });
const byIndex = (project) => [...project.shots].sort((a, b) => a.index - b.index);
async function approve(projectId) {
  /* Drawn first, because a board is approved only once every panel is sketched. */
  await drawEveryPanel(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), projectId);
  try { return await store.setStoryboardBoardApproval(projectId, true); } catch (error) {
    if (!error.openBlocks) throw error;
    return store.setStoryboardBoardApproval(projectId, true, { acknowledge: error.openBlocks.map((row) => ({ code: row.code, panelId: row.panelId ?? null, note: "Explicit artist fixture acknowledgement of this recorded finding." })) });
  }
}
async function decide(proposalId) {
  const response = await execute(json({ proposalId, decision: "accept" }));
  return { status: response.status, body: await response.json() };
}

test("after a plan draft moves a built shot, the refresh offers one proposal; its accept puts every built Shot in its plan place with its plan address, media untouched", async () => {
  const f = await fixture({ source: true }); await projectAll(f); await approve(f.project.id);
  assert.equal((await build.buildProjectFromStoryboardBoard(f.project.id)).outcome, "built");
  const [, u1] = units(f), [a, b] = ids(f, u1);
  assert.equal((await put(f.project.id, draft(f, [{ op: "move-shot", shot: b, scene: `${u1}-scene-1`, index: 0 }]))).status, 200);
  const moved = await store.getProject(f.project.id);
  const follow = filmShotsFollowPlan(moved.storyboardBoard.panels, moved.shots);
  assert.equal(follow.needed, true);
  assert.equal(follow.drift.inOrder, false, "the plan moved; the Shots did not");
  assert.ok(follow.stale.length >= 2, "and their plan addresses are older than their panels'");

  const response = await refresh(json({}), ctx(f.project.id));
  assert.equal(response.status, 200);
  const refreshed = await response.json();
  assert.ok(refreshed.orderProposal, "the refresh offers the fix as a proposal");
  assert.deepEqual([refreshed.orderProposal.proposal.version, refreshed.orderProposal.proposal.origin, refreshed.orderProposal.proposal.ops, refreshed.orderProposal.proposal.decision],
    [2, "plan", [{ op: "follow-plan" }], null]);
  const afterRefresh = await store.getProject(f.project.id);
  assert.deepEqual(byIndex(afterRefresh).map((shot) => shot.id), byIndex(moved).map((shot) => shot.id), "the refresh itself moves no Shot");

  const media = Object.fromEntries(afterRefresh.shots.map((shot) => [shot.id, [shot.keyframe, shot.clip, shot.prompt, shot.motionPrompt, shot.seed]]));
  const result = await decide(refreshed.orderProposal.proposal.id);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.proposal.decision.kind, "accepted");
  const project = await store.getProject(f.project.id);
  assert.equal(filmShotOrderDrift(project.storyboardBoard.panels, project.shots).inOrder, true, "after the accept the Shots play in the plan's order");
  const panels = new Map(project.storyboardBoard.panels.map((panel) => [panel.id, panel]));
  for (const shot of project.shots) {
    assert.deepEqual(shot.film, parseFilmPanelMetadata(panels.get(shot.storyboardPanelId).film), "each built Shot carries its panel's plan address");
    assert.deepEqual([shot.keyframe, shot.clip, shot.prompt, shot.motionPrompt, shot.seed], media[shot.id], "and nothing it was made with changes");
  }
  assert.equal(filmShotsFollowPlan(project.storyboardBoard.panels, project.shots).needed, false);
  const again = await proposalsPost(json({ ops: [{ op: "follow-plan" }], origin: "plan" }), ctx(f.project.id));
  assert.equal(again.status, 409);
  assert.equal((await again.json()).error, "The Shots already play in the plan's order, each with its plan's place.");
});

test("a plan draft may take a built shot out of the plan; its Shot then leaves the film for the bin whole, and a Film Shot's own move is the plan's", async () => {
  const f = await fixture({ source: true }); await projectAll(f); await approve(f.project.id);
  assert.equal((await build.buildProjectFromStoryboardBoard(f.project.id)).outcome, "built");
  const [, u1] = units(f), [a, b] = ids(f, u1);
  const shotOf = async (planId) => (await store.getProject(f.project.id)).shots.find((shot) => shot.film?.shotId === planId);
  const leaving = await shotOf(b), keeper = await shotOf(a);

  const moveFilm = await proposalsPost(json({ ops: [{ op: "move", shot: leaving.id, index: 0 }], origin: "artist" }), ctx(f.project.id));
  assert.equal(moveFilm.status, 409);
  assert.match((await moveFilm.json()).error, /^On a Film each built Shot plays in its plan's place\. Move .* on the Board's strip \(a plan draft\); its Shot follows with one proposal\.$/);

  const ops = [{ op: "remove-shot", shot: b }, { op: "set-hold", shot: a, frames: 453 }];
  const { review } = (await put(f.project.id, draft(f, ops, { previewOnly: true }))).body;
  assert.deepEqual(review.refusals, [], "a built shot is no longer refused pending the bin");
  assert.ok(review.consequences.some((row) => row.kind === "built" && row.key === b && /leaves the film for the Out of the film bin with the Shot order proposal that follows this accept/.test(row.text)), JSON.stringify(review.consequences));
  assert.deepEqual(review.confirm.map((row) => row.panelId), [leaving.storyboardPanelId], "its panel's removal is confirmed like a hand-edited one");
  assert.equal((await put(f.project.id, draft(f, ops))).status, 409, "and refused until it is");
  const accept = await put(f.project.id, draft(f, ops, { confirm: [leaving.storyboardPanelId] }));
  assert.equal(accept.status, 200, JSON.stringify(accept.body));
  assert.equal(accept.body.projection.status, "done", JSON.stringify(accept.body.projection));

  const record = await shotOf(b);
  const stood = await store.getProject(f.project.id);
  assert.deepEqual(filmShotsFollowPlan(stood.storyboardBoard.panels, stood.shots).leaving.map((row) => row.shotId), [leaving.id], "its Shot is no longer in the plan, and still in the film");
  const issued = await proposalsPost(json({ ops: [{ op: "follow-plan" }], origin: "plan" }), ctx(f.project.id));
  assert.equal(issued.status, 201);
  const proposal = (await issued.json()).proposal;
  assert.deepEqual(proposal.preview.bin.map((row) => row.id), [leaving.id]);
  assert.equal((await decide(proposal.id)).status, 200);
  const project = await store.getProject(f.project.id);
  assert.equal(project.shots.some((shot) => shot.id === leaving.id), false);
  assert.deepEqual(project.outOfFilm.map((row) => row.shot), [record], "the Shot is in the bin exactly as it left the film");
  assert.equal(filmShotOrderDrift(project.storyboardBoard.panels, project.shots).inOrder, true);
  assert.equal(project.shots.find((shot) => shot.id === keeper.id).film.durationFrames, 453, "the shot that took its time carries its new plan address");
});

test("a Film Shot taken out of the film with its panel still on the board is never built again, and Put back returns it to its plan place", async () => {
  const f = await fixture({ source: true }); await projectAll(f); await approve(f.project.id);
  assert.equal((await build.buildProjectFromStoryboardBoard(f.project.id)).outcome, "built");
  const [first] = byIndex(await store.getProject(f.project.id));
  const out = await proposalsPost(json({ ops: [{ op: "remove", shot: first.id }], origin: "artist" }), ctx(f.project.id));
  assert.equal(out.status, 201);
  assert.equal((await decide((await out.json()).proposal.id)).status, 200);
  const preview = await build.previewStoryboardBuild(f.project.id);
  assert.ok(preview.builtPanelIds.includes(first.storyboardPanelId), "its panel counts as built: Build makes no second Shot of it");
  const back = await proposalsPost(json({ ops: [{ op: "restore", shot: first.id, index: 3 }], origin: "artist" }), ctx(f.project.id));
  assert.equal(back.status, 201);
  const restore = (await back.json()).proposal;
  assert.equal(restore.preview.shots[0].id, first.id, "on a Film it comes back to its plan place, wherever it was asked to go");
  assert.equal((await decide(restore.id)).status, 200);
  const project = await store.getProject(f.project.id);
  assert.equal(byIndex(project)[0].id, first.id);
  assert.equal(project.outOfFilm, undefined);
  assert.equal(filmShotOrderDrift(project.storyboardBoard.panels, project.shots).inOrder, true);
});
