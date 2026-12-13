/**
 * THE DP AND HUE PASSES, PREVIEW THEN ACCEPT, THROUGH THEIR ROUTES (#156).
 *
 * The routes run for real against the sandboxed store and cockpit database;
 * only the local brain's HTTP is answered here. `{ mode: "preview" }` runs the
 * brain and writes nothing; `/apply` writes only the changes sent and reports a
 * refusal per panel; `{}` is still the pass that writes (the walk scripts).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const store = await import("@/lib/projects/store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { STORYBOARD_SKETCH_MEDIA, STORYBOARD_MONOCHROME_MEDIA } = await import("@/lib/projects/storyboard-board-types");
const { POST: dpPass } = await import("../app/api/projects/[projectId]/storyboard-board/dp-pass/route.ts");
const { POST: dpApply } = await import("../app/api/projects/[projectId]/storyboard-board/dp-pass/apply/route.ts");
const { POST: revise } = await import("../app/api/projects/[projectId]/storyboard-board/revise-hues/route.ts");
const { POST: reviseApply } = await import("../app/api/projects/[projectId]/storyboard-board/revise-hues/apply/route.ts");

const LINE = "The first light reaches the wet roof, finds the puddles one by one, and holds on the far edge.";
const HUED = "A ring of amber light pulses under him, wide and slow, the void beyond it deep and still.";
const CLEAN = "A ring of light pulses under him, wide and slow, the void beyond it deep and still.";
const dbBytes = () => readFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), "utf8");

function serveBrain(t, answer) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const pathname = new URL(url).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    assert.equal(pathname, "/v1/chat/completions", "only the local brain is called");
    const messages = JSON.parse(init.body).messages;
    calls.push(messages);
    return Response.json({ choices: [{ message: { content: JSON.stringify(answer(messages)) } }] });
  });
  return calls;
}

const post = (handler, projectId, body) => handler(
  new Request(`http://sandbox/api/projects/${projectId}/storyboard-board/pass`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  }),
  { params: Promise.resolve({ projectId }) },
);

async function dpBoard() {
  const project = await store.createProject({ name: `DP route ${Math.random().toString(36).slice(2, 8)}`, castPolicy: "none" });
  await store.createStoryboardBoard(project.id, "A board");
  const add = (beat, motion) => store.addStoryboardPanel(project.id, { beat, sketchPrompt: `${beat}: a wet rooftop at first light`, sceneNumber: 1, camera: "static", holdSeconds: 4, motion });
  return { project, roof: await add("the roof", "a sense of dawn"), city: await add("the city", "the cloud lifts") };
}

const DP_ANSWER = () => ({ panels: [
  { index: 1, motion: LINE, camera: "push-in", note: "no verb before" },
  { index: 2, motion: "the cloud lifts", camera: "crane-pull-back", note: "reveal the city" },
] });

function lastPass(projectId, pass) {
  const row = cockpitDb().prepare("SELECT summary, result_json FROM room_passes WHERE project_id = ? AND pass = ? ORDER BY ts DESC LIMIT 1").get(projectId, pass);
  assert.ok(row, `the ${pass} pass left its record`);
  return { summary: row.summary, result: JSON.parse(row.result_json) };
}

test("the DP preview runs the brain and writes nothing; apply writes only the accepted change and refuses a stale one", async (t) => {
  const { project, roof, city } = await dpBoard();
  const calls = serveBrain(t, DP_ANSWER);
  const bytes = await dbBytes();
  const preview = await post(dpPass, project.id, { mode: "preview" });
  assert.equal(preview.status, 200);
  const proposal = await preview.json();
  assert.equal(calls.length, 1, "one brain call for the one scene");
  assert.equal(proposal.mode, "preview");
  assert.deepEqual(proposal.changes.map((c) => [c.panelId, c.camera, c.before]), [
    [roof.id, "push-in", { motion: "a sense of dawn", camera: "static", subjectArrows: [], cameraDestination: "" }],
    [city.id, "crane-pull-back", { motion: "the cloud lifts", camera: "static", subjectArrows: [], cameraDestination: "" }],
  ]);
  assert.equal(await dbBytes(), bytes, "a preview writes nothing to the project");
  const record = lastPass(project.id, "dp");
  assert.match(record.summary, /^preview: read 2 panels, proposed 2 changes .*nothing written/);
  assert.equal(record.result.mode, "preview");

  await store.updateStoryboardPanel(project.id, city.id, { camera: "tilt-up" });
  const [roofChange, cityChange] = proposal.changes;
  const send = (change) => ({ panelId: change.panelId, before: change.before, ...(change.motion !== undefined ? { motion: change.motion } : {}), ...(change.camera !== undefined ? { camera: change.camera } : {}) });
  const applied = await post(dpApply, project.id, { changes: [send(roofChange), send(cityChange)] });
  assert.equal(applied.status, 200);
  const result = await applied.json();
  assert.deepEqual(result.applied.map((c) => [c.panelId, c.motion, c.camera]), [[roof.id, LINE, "push-in"]]);
  assert.deepEqual(result.refused.map((r) => [r.panelId, r.beat, r.sceneNumber]), [[city.id, "the city", 1]]);
  assert.match(result.refused[0].reason, /camera changed after the DP read it/);
  const panels = Object.fromEntries(result.board.panels.map((p) => [p.id, p]));
  assert.equal(panels[roof.id].camera, "push-in", "the returned board carries the write");
  assert.equal(panels[city.id].camera, "tilt-up", "and the refused panel keeps the artist's camera");
  assert.equal(calls.length, 1, "apply never calls the brain");

  const bad = await post(dpApply, project.id, { changes: [{ panelId: roof.id, before: { motion: LINE, camera: "push-in", subjectArrows: [], cameraDestination: "" }, camera: "orbit" }] });
  assert.equal(bad.status, 200, "an invalid value is a per-panel refusal, not a malformed body");
  assert.match((await bad.json()).refused[0].reason, /"orbit" is not a move/);
});

test("the DP pass with {} or no body still writes what it verified, as the walk scripts expect", async (t) => {
  const { project, roof, city } = await dpBoard();
  serveBrain(t, DP_ANSWER);
  const response = await post(dpPass, project.id, {});
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.changed.map((c) => c.panelId), [roof.id, city.id]);
  const board = await store.getStoryboardBoard(project.id);
  assert.equal(board.panels.find((p) => p.id === roof.id).motion, LINE);
  assert.equal(board.panels.find((p) => p.id === city.id).camera, "crane-pull-back");
  assert.match(lastPass(project.id, "dp").summary, /^read 2 panels, changed 2/);

  const again = await dpBoard();
  const bare = await post(dpPass, again.project.id);
  assert.equal(bare.status, 200);
  assert.equal((await store.getStoryboardBoard(again.project.id)).panels.find((p) => p.id === again.roof.id).camera, "push-in");
});

test("the pass and apply routes refuse a malformed body with 400, before any brain call or write", async (t) => {
  const { project, roof } = await dpBoard();
  const calls = serveBrain(t, DP_ANSWER);
  const bytes = await dbBytes();
  const before = { motion: "a sense of dawn", camera: "static", subjectArrows: [], cameraDestination: "" };
  for (const [handler, body, why] of [
    [dpPass, { mode: "write-everything" }, "an unknown mode"],
    [dpPass, { mode: "preview", extra: true }, "an unexpected field"],
    [dpPass, "not json", "a body that is not JSON"],
    [dpPass, [], "a list"],
    [revise, { mode: "apply" }, "an unknown hue mode"],
    [dpApply, {}, "no changes"],
    [dpApply, { changes: [] }, "an empty list"],
    [dpApply, "nope", "not JSON"],
    [dpApply, { changes: [{ panelId: roof.id, camera: "push-in" }] }, "no before"],
    [dpApply, { changes: [{ panelId: roof.id, before: { motion: "a sense of dawn", camera: "static" }, camera: "push-in" }] }, "before without arrows"],
    [dpApply, { changes: [{ panelId: roof.id, before }] }, "nothing to write"],
    [dpApply, { changes: [{ panelId: roof.id, before, motion: 42 }] }, "a motion that is not text"],
    [dpApply, { changes: [{ panelId: roof.id, before, camera: "push-in", sketchPrompt: "sneaked in" }] }, "a field the DP may not change"],
    [dpApply, { changes: [{ panelId: roof.id, before, subjectArrows: [{ id: "a", from: { x: 0.1, y: 0.1 }, to: { x: 0.5, y: 0.5 }, note: "", colour: "red" }] }] }, "an arrow with an extra field"],
    [dpApply, { changes: [{ panelId: roof.id, before, camera: "push-in" }, { panelId: roof.id, before, camera: "tilt-up" }] }, "the same panel twice"],
    [dpApply, { changes: [{ panelId: "", before, camera: "push-in" }] }, "no panel id"],
    [reviseApply, { changes: [{ panelId: roof.id, after: CLEAN }] }, "a rewrite without before"],
    [reviseApply, { changes: [{ panelId: roof.id, before: HUED, after: CLEAN, beat: "sneaked" }] }, "an unexpected hue field"],
  ]) {
    const response = await post(handler, project.id, body);
    assert.equal(response.status, 400, why);
    assert.match((await response.json()).error, /\S/, why);
  }
  assert.equal(calls.length, 0, "a refused body never reaches the brain");
  assert.equal(await dbBytes(), bytes, "and writes nothing");
  assert.equal((await post(dpApply, "missing-project", { changes: [{ panelId: roof.id, before, camera: "push-in" }] })).status, 404);
});

test("the hue preview writes nothing, apply writes the accepted rewrite and refuses a stale one, and {} still writes", async (t) => {
  const medium = STORYBOARD_SKETCH_MEDIA.find((entry) => STORYBOARD_MONOCHROME_MEDIA.has(entry.id)).id;
  const board = async () => {
    const project = await store.createProject({ name: `Hue route ${Math.random().toString(36).slice(2, 8)}`, castPolicy: "none" });
    await store.createStoryboardBoard(project.id, "A board");
    assert.equal((await store.updateStoryboardBoardStyleContract(project.id, null, "drawn", medium)).outcome, "saved");
    const add = (beat) => store.addStoryboardPanel(project.id, { beat, sketchPrompt: HUED, sceneNumber: 1, camera: "static", holdSeconds: 4 });
    return { project, one: await add("one"), two: await add("two") };
  };
  const calls = serveBrain(t, () => ({ sketchPrompt: CLEAN }));
  const { project, one, two } = await board();
  const bytes = await dbBytes();
  const preview = await post(revise, project.id, { mode: "preview" });
  assert.equal(preview.status, 200);
  const proposal = await preview.json();
  assert.equal(proposal.outcome, "proposed");
  assert.deepEqual(proposal.changes.map((c) => [c.panelId, c.before, c.after, c.hues]).sort(), [[one.id, HUED, CLEAN, ["amber"]], [two.id, HUED, CLEAN, ["amber"]]].sort());
  assert.equal(await dbBytes(), bytes, "a preview writes nothing to the project");
  assert.match(lastPass(project.id, "hue-revision").summary, /^preview: read 2 panels, proposed 2 rewrites.*nothing written/);
  const brainCalls = calls.length;

  await store.updateStoryboardPanel(project.id, two.id, { sketchPrompt: "The artist's own words for panel two." });
  const response = await post(reviseApply, project.id, { changes: proposal.changes.map((c) => ({ panelId: c.panelId, before: c.before, after: c.after })) });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.applied.map((c) => [c.panelId, c.after, c.hues]), [[one.id, CLEAN, ["amber"]]]);
  assert.deepEqual(result.refused.map((r) => r.panelId), [two.id]);
  assert.match(result.refused[0].reason, /picture words changed after the reviser read them/);
  assert.equal(result.board.panels.find((p) => p.id === two.id).sketchPrompt, "The artist's own words for panel two.");
  const hueStill = await post(reviseApply, project.id, { changes: [{ panelId: two.id, before: "The artist's own words for panel two.", after: "The artist's amber words for panel two, now longer." }] });
  assert.match((await hueStill.json()).refused[0].reason, /still names a hue \(amber\)/, "a submitted rewrite is verified again");
  assert.equal(calls.length, brainCalls, "apply never calls the brain");

  const legacy = await board();
  const written = await post(revise, legacy.project.id, {});
  assert.equal(written.status, 200);
  assert.equal((await written.json()).revised.length, 2);
  assert.ok((await store.getStoryboardBoard(legacy.project.id)).panels.every((p) => p.sketchPrompt === CLEAN), "the writing pass still writes");
});
