import test from "node:test";
import assert from "node:assert/strict";
import { mkProject, mkShot } from "./helpers.mjs";
import { artistDirection } from "./artist-direction-fixture.mjs";

/*
 * A SHOT THAT STARTS WHERE THE ONE BEFORE ENDS (owner, 2026-12-06: "we have the ability to extend shots and continue from
 * a shot... AI director or manual"). Set on the shot (`boundaryMode: "continue-from-last-frame"`), by the Director's shot
 * list or by the artist's switch, it opens on the last frame of the shot before it in its scene: it has no still of its
 * own, its clip waits for that shot's clip, and every reader (Still, Motion, the two verbs) says so.
 */
const { shotStartsFrom } = await import("@/lib/continuity/plan");
const { shotHasClipInput, renderVerbTargets } = await import("@/lib/projects/render-queue-order");
const { enqueueProjectRenders, renderAllTargets } = await import("@/lib/projects/render-all-server");
const { filmStillStep } = await import("@/lib/director/film-still-step");
const { filmMotionStep } = await import("@/lib/director/film-motion-step");
const { filmShotContinuesPrevious } = await import("@/lib/projects/planning/film-plan");

const REF = (name) => ({ filename: `${name}.png`, subfolder: "x", type: "output" });
const shot = (index, fields = {}) => ({ ...mkShot({ id: `s${index}`, index, label: `Label ${index}` }), sceneNumber: 1, stillDirection: artistDirection(), motionPrompt: "She walks on toward the bench.", ...fields });
const film = (shots) => ({ ...mkProject(shots), castPolicy: "none" });
const CONTINUES = { boundaryMode: "continue-from-last-frame" };

test("a shot set to continue starts from the shot before it in its scene, never across a scene", () => {
  const project = film([shot(1, { keyframe: REF("a") }), shot(2, CONTINUES), shot(3, { ...CONTINUES, sceneNumber: 2 }), shot(4)]);
  const [one, two, three, four] = project.shots;
  assert.equal(shotStartsFrom(project, one), null);
  assert.equal(shotStartsFrom(project, two)?.id, "s1");
  assert.equal(shotStartsFrom(project, three), null, "the first shot of another scene cuts in on its own still");
  assert.equal(shotStartsFrom(project, four), null, "a shot not set to continue");
  const off = { ...project, shots: project.shots.map(row => row.id === "s2" ? { ...row, boundaryMode: "hard-cut" } : row) };
  assert.equal(shotStartsFrom(off, off.shots[1]), null, "the artist's switch off");
});

test("it needs no still: its clip is ready when the clip before it is, and never from a still of its own", () => {
  const waiting = film([shot(1, { keyframe: REF("a") }), shot(2, { ...CONTINUES, keyframe: REF("own") })]);
  assert.equal(shotHasClipInput(waiting, waiting.shots[1]), false, "a still of its own does not stand in for the clip it starts from");
  const landed = film([shot(1, { keyframe: REF("a"), clip: REF("a-clip") }), shot(2, CONTINUES)]);
  assert.equal(shotHasClipInput(landed, landed.shots[1]), true, "no still needed once the clip before it lands");
  assert.deepEqual(renderVerbTargets(waiting, "keyframes").map(row => row.id), [], "the stills verb draws nothing for it");
  assert.deepEqual(renderVerbTargets(film([shot(1), shot(2, CONTINUES)]), "keyframes").map(row => row.id), ["s1"]);
  assert.deepEqual(renderAllTargets(film([shot(1), shot(2, CONTINUES)]), "keyframes").map(row => row.id), ["s1"]);
});

test("the two verbs say why: no still of its own, and a clip that waits for the one before", async () => {
  const project = film([shot(1, { keyframe: REF("a") }), shot(2, CONTINUES), shot(3, { keyframe: REF("c") })]);
  const calls = [];
  const deps = {
    getProject: async () => project,
    admitArtistKeyframe: async (_p, shotId) => { calls.push(["still", shotId]); return { runId: `run-${shotId}` }; },
    enqueueClip: async ({ shotId }) => { calls.push(["clip", shotId]); return { jobId: `job-${shotId}` }; },
    bindLanding: async () => ({ outcome: "bound" }),
  };
  const clips = await enqueueProjectRenders({ projectId: project.id, phase: "clips" }, deps);
  assert.deepEqual(calls, [["clip", "s1"], ["clip", "s3"]], "the continuing shot is not queued with the clip it starts from");
  assert.deepEqual(clips.refused, [{ shotId: "s2", label: "Label 2", reason: "It starts where Shot 1 ends, so it renders once that clip is done.", waitsFor: "s1" }]);
  calls.length = 0;
  const stills = await enqueueProjectRenders({ projectId: project.id, phase: "keyframes", shotIds: ["s2"] }, deps);
  assert.deepEqual(calls, []);
  assert.match(stills.refused[0].reason, /^It starts where Shot 1 ends, so it has no still of its own/);
});

test("Still skips it and counts only the stills to draw; Motion says it waits, then renders it from the clip before", () => {
  const drawn = film([shot(1, { keyframe: REF("a") }), shot(2, CONTINUES), shot(3)]);
  const step = filmStillStep(drawn, null);
  assert.deepEqual([step.shot.id, step.drawn, step.total], ["s3", 1, 2], "two stills to draw, one drawn; the next is shot 3");
  assert.ok(["direct", "draw"].includes(step.kind));
  const continuing = filmStillStep(drawn, "s2");
  assert.equal(continuing.kind, "continues");
  assert.equal(continuing.startsFrom.id, "s1");
  assert.match(continuing.title, /^Shot 2 starts where Shot 1 ends$/);
  assert.equal(filmStillStep(film([shot(1, { keyframe: REF("a") }), shot(2, CONTINUES)]), "s1").kind, "done", "every still the film needs is drawn");

  const waits = filmMotionStep(drawn, "s2");
  assert.equal(waits.kind, "waits");
  assert.match(waits.body, /renders once that clip is done/);
  const landed = film([shot(1, { keyframe: REF("a"), clip: REF("a-clip") }), shot(2, CONTINUES)]);
  const ready = filmMotionStep(landed, "s2");
  assert.equal(ready.kind, "render");
  assert.match(ready.body, /^It opens on the last frame of Shot 1's clip/);
});

test("the Director continues a shot only on a continuous cut from the same set-up, in the same story unit", () => {
  const planned = (id, cut, setupId, sceneId = "u1") => ({ id, sceneId, continuity: { purpose: "action", cut, setupId, cast: [] } });
  const plan = { shots: [planned("a", "scene-start", "1A"), planned("b", "continuous", "1A"), planned("c", "continuous", "1B"), planned("d", "cut-in", "1B"), planned("e", "continuous", "1B", "u2")] };
  assert.deepEqual(["a", "b", "c", "d", "e"].map(id => filmShotContinuesPrevious(plan, id)), [false, true, false, false, false]);
  assert.equal(filmShotContinuesPrevious({ shots: [{ id: "a" }, { id: "b" }] }, "b"), false, "a version 1 list carries no continuity");
  assert.equal(filmShotContinuesPrevious({}, "b"), false);
});

/* ------------------------------------------------------------------------------------------------- mounted, on Motion */

const { componentRuntime, renderedNodes, renderedText, clickRendered } = await import("./component-runtime.mjs");
const words = node => renderedText(node).replace(/\s+/g, " ").trim();
const button = (tree, pattern) => renderedNodes(tree, node => node.type === "button" && pattern.test(words(node)))[0];

async function mountMotion(t, { project, selected, routes }) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-motion-step", "@/components/director/film-still-step", "@/components/director/use-film-waiting-clips"] });
  t.after(() => runtime.dispose());
  const { FilmMotionStep } = await runtime.load("@/components/director/film-motion-step");
  const requests = [], updates = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body) : null;
    requests.push({ method, url, body });
    return Response.json(routes(method, url, body));
  });
  const page = { project, requests, updates };
  page.draw = () => runtime.render(FilmMotionStep, { project: page.project, selectedShotId: selected,
    onSelectShot() {}, onProjectUpdated: next => updates.push(next), onOpenStage() {} });
  page.until = async (pattern) => {
    for (let tick = 0; tick < 200; tick += 1) {
      page.draw(); await runtime.flushEffects();
      if (pattern.test(words(page.draw()))) return page.draw();
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.match(words(page.draw()), pattern);
  };
  return page;
}

test("mounted, the switch starts a shot where the one before ends, and gives it its own still again, by the shot's own PATCH", async t => {
  const page = await mountMotion(t, { project: film([shot(1, { keyframe: REF("a") }), shot(2, { keyframe: REF("b") })]), selected: "s2",
    routes: (method, url, body) => {
      if (method === "PATCH" && url === "/api/projects/p/shots/s2") return { shot: { ...shot(2, { keyframe: REF("b") }), ...body }, project: null };
      throw new Error(`unexpected ${method} ${url}`);
    } });
  assert.match(words(page.draw()), /Cuts in from Shot 1 on its own still\./);
  await clickRendered(button(page.draw(), /^Start it where Shot 1 ends$/));
  await page.until(/Cuts in from Shot 1/);
  assert.deepEqual(page.requests.map(row => [row.method, row.url, row.body]), [["PATCH", "/api/projects/p/shots/s2", { boundaryMode: "continue-from-last-frame" }]]);
  assert.equal(page.updates.at(-1).shots.find(row => row.id === "s2").boundaryMode, "continue-from-last-frame");
  page.project = page.updates.at(-1);
  assert.match(words(page.draw()), /Opens on the last frame of Shot 1, with no cut you can see\./);
  await clickRendered(button(page.draw(), /^Give it its own still instead$/));
  await page.until(/Opens on the last frame/);
  assert.deepEqual(page.requests.at(-1).body, { boundaryMode: "hard-cut" });
});

test("mounted, a shot that waits renders on the artist's press only once the clip before it lands, through the clip route", async t => {
  const waiting = film([shot(1, { keyframe: REF("a"), status: "rendering", stage: "clip" }), shot(2, CONTINUES)]);
  const page = await mountMotion(t, { project: waiting, selected: "s2",
    routes: (method, url, body) => {
      if (url === "/api/comfy/render") return { promptId: "prompt-2", stage: "clip", jobId: "job-2" };
      if (url === "/api/projects/p" && method === "GET") return { project: film([shot(1, { keyframe: REF("a"), clip: REF("a-clip") }), shot(2, { ...CONTINUES, status: "queued", stage: "clip" })]) };
      throw new Error(`unexpected ${method} ${url} ${JSON.stringify(body)}`);
    } });
  const tree = page.draw();
  assert.match(words(tree), /Shot 2 starts where Shot 1 ends/);
  assert.equal(renderedNodes(tree, node => node.type === "img" && /own|b\.png/.test(node.props.src)).length, 0, "no still of its own is shown");
  await clickRendered(button(tree, /^Render it as soon as Shot 1's clip lands · 1 clip on the GPU$/));
  await page.until(/Renders as soon as Shot 1's clip lands\./);
  assert.deepEqual(page.requests, [], "nothing is sent while the clip before it renders");
  page.project = film([shot(1, { keyframe: REF("a"), clip: REF("a-clip") }), shot(2, CONTINUES)]);
  await page.until(/Shot 2's clip is queued: the clip before it landed\./);
  assert.deepEqual(page.requests.map(row => [row.method, row.url, row.body?.shotId ?? null, row.body?.stage ?? null]),
    [["POST", "/api/comfy/render", "s2", "clip"], ["GET", "/api/projects/p", null, null]], "one clip, once, then the project read again");
});
