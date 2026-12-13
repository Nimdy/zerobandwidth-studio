/**
 * GENERATE ALL STILLS / ANIMATE ALL (#111): the policy behind the two
 * durable verbs, held with fakes. Which shots are targets, which lane each
 * takes, that a refusal speaks the policy's words, that one refusal does
 * not stop the rest, and that a per-shot list is the same verb over one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const M = await import("@/lib/projects/render-all-server");
const { mkProject, mkShot } = await import("./helpers.mjs");

const REF = { filename: "k.png", subfolder: "x", type: "output" };
const uncast = (shots) => ({ ...mkProject(shots.map(shot => ({...shot,stillDirection:artistDirection()}))), castPolicy: "none" });
import { artistDirection } from "./artist-direction-fixture.mjs";

function fakes(script = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      getProject: async () => script.project ?? null,
      admitArtistKeyframe: async (_p, shotId) => {
        calls.push(["artist", shotId]);
        if (script.throwOn === shotId) throw new Error("A render Run is already active for this Shot.");
        return { runId: `run-${shotId}` };
      },
      enqueueClip: async ({ shotId, lane }) => { calls.push(["clip", shotId, lane]); return { jobId: `job-${shotId}` }; },
    },
  };
}

test("the stills verb admits every shot with no still, in order, through accepted directions for an uncast piece", async () => {
  const project = uncast([
    mkShot({ id: "b", index: 2 }),
    mkShot({ id: "a", index: 1 }),
    mkShot({ id: "c", index: 3, keyframe: REF }),
  ]);
  const { deps, calls } = fakes({ project });
  const result = await M.enqueueProjectRenders({ projectId: project.id, phase: "keyframes" }, deps);
  assert.equal(result.outcome, "enqueued");
  assert.deepEqual(calls, [["artist", "a"], ["artist", "b"]], "c already has its still; a before b by index");
  assert.deepEqual(result.admitted.map((entry) => [entry.shotId, entry.runId]), [["a", "run-a"], ["b", "run-b"]]);
  assert.deepEqual(result.refused, []);
});

test("one refusal does not stop the rest, and the reason is the admission's own message", async () => {
  const project = uncast([mkShot({ id: "a", index: 1 }), mkShot({ id: "b", index: 2 }), mkShot({ id: "c", index: 3 })]);
  const { deps, calls } = fakes({ project, throwOn: "b" });
  const result = await M.enqueueProjectRenders({ projectId: project.id, phase: "keyframes" }, deps);
  assert.deepEqual(calls.map((c) => c[1]), ["a", "b", "c"]);
  assert.deepEqual(result.admitted.map((e) => e.shotId), ["a", "c"]);
  assert.deepEqual(result.refused, [{ shotId: "b", label: project.shots[1].label || "Shot 2", reason: "A render Run is already active for this Shot." }]);
});

test("the motion verb takes shots with a still and no clip, on the clip lane the tab's queue would use; a shot with no still is refused in words", async () => {
  const project = uncast([
    mkShot({ id: "a", index: 1, keyframe: REF }),
    mkShot({ id: "b", index: 2 }),
    mkShot({ id: "c", index: 3, keyframe: REF, clip: REF }),
  ]);
  const { deps, calls } = fakes({ project });
  const result = await M.enqueueProjectRenders({ projectId: project.id, phase: "clips" }, deps);
  assert.deepEqual(calls, [["clip", "a", "ltx-template-reference"]], "a only: b has no still, c is animated");
  assert.deepEqual(result.admitted, [{ shotId: "a", label: project.shots[0].label || "Shot 1", runId: "job-a" }]);
  assert.deepEqual(result.refused, []);
  const one = await M.enqueueProjectRenders({ projectId: project.id, phase: "clips", shotIds: ["b"] }, deps);
  assert.deepEqual(one.refused.map((e) => e.reason), ["needs its still first"]);
});

test("a shot list is the same verb over those shots: Regenerate admits a still again, whatever the shot has", async () => {
  const project = uncast([mkShot({ id: "a", index: 1, keyframe: REF }), mkShot({ id: "b", index: 2 })]);
  const { deps, calls } = fakes({ project });
  const result = await M.enqueueProjectRenders({ projectId: project.id, phase: "keyframes", shotIds: ["a"] }, deps);
  assert.deepEqual(calls, [["artist", "a"]]);
  assert.deepEqual(result.admitted.map((e) => e.shotId), ["a"]);
  assert.deepEqual(M.renderAllTargets(project, "keyframes").map((s) => s.id), ["b"]);
  assert.deepEqual(M.renderAllTargets(project, "keyframes", ["zzz"]), [], "an unknown id targets nothing");
});

test("a missing project is said, not thrown", async () => {
  const { deps } = fakes({});
  assert.deepEqual(await M.enqueueProjectRenders({ projectId: "nope", phase: "keyframes" }, deps), { outcome: "no-project" });
});

 test("bulk rendering refuses an unreviewed still and admits the next reviewed direction",async()=>{
  const project=uncast([mkShot({id:"old",index:0}),mkShot({id:"new",index:1})]);
  delete project.shots[0].stillDirection;
  const {deps,calls}=fakes({project});
  const result=await M.enqueueProjectRenders({projectId:project.id,phase:"keyframes"},deps);
  assert.deepEqual(calls,[["artist","new"]]);
  assert.deepEqual(result.refused.map(r=>r.shotId),["old"]);
  assert.match(result.refused[0].reason,/Review and accept/);
 });

/*
 * A SET PIECE'S LANDING ON THE STILL STEP (review of 82b624d5). Only the
 * render batch bound a landing's direction; "Generate all stills" refused it
 * with "accept the still direction", and a stale one on every press. The
 * stills verb now runs the Director's bind over that landing just before
 * admitting it.
 */
const { setPieceProject } = await import("./fixtures/set-piece-batch.mjs");

function landingFakes(project) {
  const calls = [];
  const deps = {
    getProject: async () => structuredClone(project),
    admitArtistKeyframe: async (_p, shotId) => { calls.push(["artist", shotId]); return { runId: `run-${shotId}` }; },
    enqueueClip: async ({ shotId }) => { calls.push(["clip", shotId]); return { jobId: `job-${shotId}` }; },
    /* The binder's own behaviour: an edit of the opening's still once that still exists, refused naming it until then. */
    bindLanding: async (_p, shotId) => {
      calls.push(["bind", shotId]);
      const opening = project.shots.find((shot) => shot.id === "shot-a");
      if (!opening.keyframe) {
        return { outcome: "refused", reason: "This panel is a landing, an edit of the still of “Opening”, which has no still drawn by a Run yet. Render that shot's still first, then bind this one.", awaitingShotId: "shot-a" };
      }
      project.shots.find((shot) => shot.id === shotId).stillDirection = artistDirection();
      return { outcome: "bound" };
    },
  };
  return { deps, calls };
}

test("a planned landing is bound from its opening's still just before its still is admitted, and refused in the binder's words until that still exists", async () => {
  const project = { ...setPieceProject(), castPolicy: "none" };
  project.shots[0] = { ...project.shots[0], stillDirection: artistDirection() };
  const { deps, calls } = landingFakes(project);
  const first = await M.enqueueProjectRenders({ projectId: project.id, phase: "keyframes" }, deps);
  assert.deepEqual(first.admitted.map((entry) => entry.shotId), ["shot-a"]);
  assert.equal(first.refused.length, 1);
  assert.equal(first.refused[0].shotId, "shot-b");
  assert.match(first.refused[0].reason, /an edit of the still of “Opening”/, "the binder's sentence, naming the opening");
  assert.doesNotMatch(first.refused[0].reason, /Review and accept/, "never the generic direction refusal");
  assert.match(first.refused[0].reason, /Generating this still again then binds and draws it/);

  /* The opening's still has landed: the same verb binds the landing and admits it. */
  project.shots[0] = { ...project.shots[0], keyframe: { filename: "a.png", subfolder: "keyframes", type: "output" }, keyframeRunId: "run-a" };
  calls.length = 0;
  const second = await M.enqueueProjectRenders({ projectId: project.id, phase: "keyframes" }, deps);
  assert.deepEqual(calls, [["bind", "shot-b"], ["artist", "shot-b"]]);
  assert.deepEqual(second.admitted.map((entry) => entry.shotId), ["shot-b"]);
  assert.deepEqual(second.refused, []);

  /* An ordinary drawn landing (no planned landing) is not bound: it keeps its own direction, as before. */
  const drawn = { ...setPieceProject({ derived: false }), castPolicy: "none" };
  drawn.shots = drawn.shots.map((shot) => ({ ...shot, stillDirection: artistDirection() }));
  const plain = landingFakes(drawn);
  await M.enqueueProjectRenders({ projectId: drawn.id, phase: "keyframes" }, plain.deps);
  assert.deepEqual(plain.calls, [["artist", "shot-a"], ["artist", "shot-b"]]);
});

/*
 * A REVIEWED STILLS BATCH (Completion Matrix P0 #5, 2026-11-27). The still step's batch names, per shot, the revision of
 * the accepted direction its row showed. Each shot is admitted only from that revision (the per-shot admission's own
 * check, faked here with its own sentence), one refusal does not stop the rest, a shot with no revision named is not
 * drawn, and a planned landing is never bound at queue time: a direction bound then is one nobody was shown.
 * Break-tested 2026-11-27 on the Spark: admitting without the revision fails this test and the route test in
 * `artist-still-public-routes` (the moved direction is admitted and a Run is written).
 */
test("a reviewed batch admits each still from the revision its row showed and refuses, for itself, a shot whose direction moved; no landing is bound", async () => {
  const shown = artistDirection([], "The words the row showed.");
  const moved = artistDirection([], "Words accepted in another tab after the row was read.");
  const project = { ...uncast([mkShot({ id: "a", index: 1 }), mkShot({ id: "b", index: 2 }), mkShot({ id: "c", index: 3 })]) };
  project.shots[1] = { ...project.shots[1], stillDirection: moved };
  const calls = [];
  const deps = {
    getProject: async () => project,
    admitArtistKeyframe: async (_p, shotId, expected) => {
      calls.push(["artist", shotId, expected]);
      const current = project.shots.find((shot) => shot.id === shotId).stillDirection.revision;
      if (expected !== current) throw new Error("The displayed accepted direction changed. Reload and review the current direction before rendering.");
      return { runId: `run-${shotId}` };
    },
    bindLanding: async () => assert.fail("a reviewed batch binds no landing"),
    enqueueClip: async () => assert.fail("stills only"),
  };
  const current = project.shots[0].stillDirection.revision;
  const result = await M.enqueueProjectRenders({ projectId: project.id, phase: "keyframes", shotIds: ["a", "b", "c"],
    expectedDirectionRevisions: { a: current, b: shown.revision } }, deps);
  assert.deepEqual(calls, [["artist", "a", current], ["artist", "b", shown.revision]], "each admission carries its row's revision; c names none and is not admitted");
  assert.deepEqual(result.admitted.map((entry) => entry.shotId), ["a"]);
  assert.deepEqual(result.refused.map((entry) => [entry.shotId, entry.reason]), [
    ["b", "The displayed accepted direction changed. Reload and review the current direction before rendering."],
    ["c", "No reviewed direction was named for this shot, so nothing was drawn. Read it and press again."],
  ]);

  const landing = { ...setPieceProject(), castPolicy: "none" };
  landing.shots[0] = { ...landing.shots[0], stillDirection: artistDirection(), keyframe: { filename: "a.png", subfolder: "keyframes", type: "output" } };
  const unbound = await M.enqueueProjectRenders({ projectId: landing.id, phase: "keyframes", shotIds: ["shot-b"], expectedDirectionRevisions: { "shot-b": "e".repeat(64) } },
    { ...deps, getProject: async () => structuredClone(landing) });
  assert.deepEqual(unbound.admitted, []);
  assert.match(unbound.refused[0].reason, /no accepted direction to draw from/, "an unbound landing is refused, never bound and drawn unseen");
});
