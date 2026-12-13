import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { viewUrl } from "@/lib/api-client";

function fixture() {
  const shot = { ...mkShot({ id: "opening", index: 1, stage: "done", status: "completed", keyframe: ref("accepted.png"), clip: ref("current.mp4") }),
    seed: 17, motionPrompt: "Ribbons drift gently.", ltxPackageId: "ltx25-i2v-two-stage",
    ltxKeyframeStrength: 0.7, ltxInputCompression: 18, clipRunId: "current-run",
    takes: [{ clip: ref("previous.mp4"), clipRunId: "previous-run", createdAt: "2026-09-07T12:00:00.000Z" }],
  };
  return { shot, project: mkProject([shot]) };
}

test("timeline Retake persists only a fresh clip seed (never the still's) then admits one clip through the existing guarded route", async (context) => {
  const { project, shot } = fixture();
  const calls = [];
  const updates = [];
  let saved;
  context.mock.method(Math, "random", () => 0.5);
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url, method: options.method ?? "GET", body });
    if (options.method === "PATCH") {
      saved = { ...shot, ...body };
      return Response.json({ shot: saved, project: { ...project, shots: [saved] } });
    }
    if (url === "/api/comfy/render") return Response.json({ promptId: "new-run", stage: "clip" });
    if (url === `/api/projects/${project.id}`) return Response.json({ project: { ...project, shots: [{ ...saved, status: "queued", stage: "clip", promptId: "new-run" }] } });
    assert.fail(`unexpected request ${url}`);
  });
  const runtime = await componentRuntime();
  const { TimelineShotReview } = await runtime.load("@/components/timeline-shot-review");
  const props = { project, shot, onProjectUpdated: (next) => updates.push(next) };
  const tree = runtime.render(TimelineShotReview, props);
  await clickRendered(renderedButton(tree, "Retake · a few minutes"));
  assert.deepEqual(calls.map(({ url, method }) => ({ url, method })), [
    { url: `/api/projects/${project.id}/shots/${shot.id}`, method: "PATCH" },
    { url: "/api/comfy/render", method: "POST" },
    { url: `/api/projects/${project.id}`, method: "GET" },
  ]);
  assert.deepEqual(calls[0].body, { motionSeed: 1073741823 });
  assert.notEqual(calls[0].body.motionSeed, shot.seed);
  assert.deepEqual(calls[1].body, { projectId: project.id, shotId: shot.id, stage: "clip", skipFree: false, lane: "ltx-template-reference" });
  assert.equal(updates.at(-1).shots[0].status, "queued");
  assert.deepEqual(updates.at(-1).shots[0].keyframe, shot.keyframe);
  assert.deepEqual(updates.at(-1).shots[0].clip, shot.clip);
  assert.equal(updates.at(-1).shots[0].motionPrompt, shot.motionPrompt);
});

test("the take can be started further in, and that does not move the cut", async (context) => {
  /*
   * THE OWNER'S ESCAPE HATCH, 2026-09-22: a generated take often does not
   * settle immediately — "shot two drifts a bit and doesnt lock until 4 secons
   * into the shot" — and a retake costs minutes and re-rolls everything.
   *
   * The guarantee this holds is the SEPARATION. Saving a start point sends one
   * Shot PATCH carrying `clipStartSeconds` and NOTHING else: not the duration,
   * not the audio range, not the index. A cut planned onto a beat by §8bt must
   * survive a slip untouched, and it can only do that if the slip never writes
   * the fields the cut owns.
   */
  const { project, shot } = fixture();
  const calls = [];
  let saved = shot;
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url, method: options.method ?? "GET", body });
    if (options.method === "PATCH") {
      saved = { ...saved, ...body };
      return Response.json({ shot: saved, project: { ...project, shots: [saved] } });
    }
    if (url === `/api/projects/${project.id}`) return Response.json({ project: { ...project, shots: [saved] } });
    assert.fail(`unexpected request ${url}`);
  });
  const runtime = await componentRuntime();
  const { TimelineShotReview } = await runtime.load("@/components/timeline-shot-review");
  const draw = () => runtime.render(TimelineShotReview, { project, shot: saved, onProjectUpdated() {} });

  const [field] = renderedNodes(draw(), (node) =>
    node.type === "input" && node.props["aria-label"] === "Start this take (seconds in)");
  assert.ok(field, "the start point must be a mounted control");
  field.props.onChange({ target: { value: "4" } });

  await clickRendered(renderedButton(draw(), "Save start point"));
  assert.equal(calls.length, 2, "one PATCH and one re-read, no render");
  assert.equal(calls[0].method, "PATCH");
  assert.deepEqual(calls[0].body, { clipStartSeconds: 4 },
    "the slip must be the ONLY field written; writing a duration or an audio range here would move the cut");
  assert.equal(saved.durationSeconds, shot.durationSeconds, "the shot's length is untouched");
  assert.equal(saved.audioStart, shot.audioStart, "the shot's place on the timeline is untouched");
  assert.deepEqual(saved.clip, shot.clip, "and no take is discarded");

  /* Clearing it sends null rather than 0, so the field leaves the record. */
  await clickRendered(renderedButton(draw(), "Play from the beginning"));
  assert.deepEqual(calls.at(-2).body, { clipStartSeconds: null });
});

test("a soft cut is set on the shot, and says the take needs re-rendering to carry it", async (context) => {
  /*
   * THE CONTROL THAT MAKES THE TRANSITION REACHABLE.
   *
   * `transitionInSeconds` shipped with the stitcher and the export and NO way
   * for an artist to set it — the same shape as the beat cut, which was dead on
   * arrival because its admission checked a field nothing could fill. A feature
   * with no control is not a feature.
   *
   * It writes ONLY the transition, for the reason the slip does: a dissolve
   * must not move the cut, and writing a duration or an audio range here would.
   *
   * And it tells the truth about the handle. A dissolve needs the incoming clip
   * to be rendered longer than its slot; a take that already exists was
   * rendered AT its slot, so the export will clamp the dissolve to whatever
   * overrun happens to exist — usually none. The panel says that rather than
   * letting a producer discover it in the finished film.
   */
  const { shot } = fixture();
  /* A dissolve joins this shot to the one before it, so the film has one before it (the opening shot has none). */
  const project = mkProject([mkShot({ id: "before", index: 1 }), { ...shot, index: 2 }]);
  const calls = [];
  let saved = { ...shot, index: 2 };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url, method: options.method ?? "GET", body });
    if (options.method === "PATCH") {
      saved = { ...saved, ...body };
      return Response.json({ shot: saved, project: { ...project, shots: [saved] } });
    }
    if (url === `/api/projects/${project.id}`) return Response.json({ project: { ...project, shots: [saved] } });
    assert.fail(`unexpected request ${url}`);
  });
  const runtime = await componentRuntime();
  const { TimelineShotReview } = await runtime.load("@/components/timeline-shot-review");
  const draw = () => runtime.render(TimelineShotReview, { project, shot: saved, onProjectUpdated() {} });

  const [picker] = renderedNodes(draw(), (node) =>
    node.type === "select" && node.props["aria-label"] === "Dissolve into this shot (seconds)");
  assert.ok(picker, "the soft cut must be a mounted control");
  picker.props.onChange({ target: { value: "0.5" } });

  await clickRendered(renderedButton(draw(), "Save the cut"));
  assert.equal(calls[0].method, "PATCH");
  assert.deepEqual(calls[0].body, { transitionInSeconds: 0.5 },
    "the transition must be the ONLY field written; a duration or audio range here would move the cut");
  assert.equal(saved.durationSeconds, shot.durationSeconds, "the slot is untouched");
  assert.equal(saved.audioStart, shot.audioStart);

  /* This take is already rendered, so it has no handle — the panel must say so. */
  assert.match(renderedText(draw()), /no extra frames for a dissolve to use/i);
  assert.match(renderedText(draw()), /the beat does not move/i);
});

test("timeline previews a previous take without writing, then uses that exact take without inventing approval", async (context) => {
  const { project, shot } = fixture();
  const calls = [];
  const updates = [];
  const restored = { ...shot, clip: shot.takes[0].clip, clipRunId: "previous-run", takes: [{ clip: shot.clip, clipRunId: shot.clipRunId, createdAt: "2026-09-07T13:00:00.000Z" }] };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    calls.push({ url, method: options.method ?? "GET", body: options.body ? JSON.parse(options.body) : null });
    if (url.endsWith("/restore-take")) return Response.json({ shot: restored });
    if (url === `/api/projects/${project.id}`) return Response.json({ project: { ...project, shots: [restored] } });
    assert.fail(`unexpected request ${url}`);
  });
  const runtime = await componentRuntime();
  const { TimelineShotReview } = await runtime.load("@/components/timeline-shot-review");
  const props = { project, shot, onProjectUpdated: (next) => updates.push(next) };
  let tree = runtime.render(TimelineShotReview, props);
  await clickRendered(renderedButton(tree, "Previous take 1"));
  tree = runtime.render(TimelineShotReview, props);
  assert.deepEqual(calls, [], "looking at another take is read-only");
  const [video] = renderedNodes(tree, (node) => node.type === "video");
  assert.equal(video.props.src, viewUrl(shot.takes[0].clip));
  assert.ok(renderedNodes(tree, (node) => node.type === "a" && node.props.href === "/runs/previous-run").length);
  await clickRendered(renderedButton(tree, "Use this take"));
  assert.deepEqual(calls, [
    { url: `/api/projects/${project.id}/shots/${shot.id}/restore-take`, method: "POST", body: { createdAt: shot.takes[0].createdAt } },
    { url: `/api/projects/${project.id}`, method: "GET", body: null },
  ]);
  assert.deepEqual(updates.at(-1).shots[0], JSON.parse(JSON.stringify(restored)));
  tree = runtime.render(TimelineShotReview, { ...props, shot: restored, project: updates.at(-1) });
  assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 0, "the selected take is now in the main timeline monitor");
});

test("timeline Keep records the artist verdict only for the current take", async (context) => {
  const { project, shot } = fixture();
  const calls = [];
  const kept = { ...shot, status: "approved" };
  let updated;
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    calls.push({ url, method: options.method ?? "GET", body: options.body ? JSON.parse(options.body) : null });
    if (url.endsWith("/approve")) return Response.json({ shot: kept });
    if (url === `/api/projects/${project.id}`) return Response.json({ project: { ...project, shots: [kept] } });
    assert.fail(`unexpected request ${url}`);
  });
  const runtime = await componentRuntime();
  const { TimelineShotReview } = await runtime.load("@/components/timeline-shot-review");
  const props = { project, shot, onProjectUpdated: (next) => { updated = next; } };
  let tree = runtime.render(TimelineShotReview, props);
  await clickRendered(renderedButton(tree, "Keep current take"));
  assert.deepEqual(calls, [
    { url: `/api/projects/${project.id}/shots/${shot.id}/approve`, method: "POST", body: { note: null, expectedTake: { clip: shot.clip, clipRunId: shot.clipRunId } } },
    { url: `/api/projects/${project.id}`, method: "GET", body: null },
  ]);
  tree = runtime.render(TimelineShotReview, { ...props, shot: updated.shots[0], project: updated });
  assert.equal(renderedButton(tree, "Take kept").props.disabled, true);
});

test("the artist Edit stage mounts the shared take review and opens only the selected shot's still direction", async (context) => {
  context.mock.method(globalThis, "fetch", async () => assert.fail("opening still direction must not write or admit work"));
  const { project, shot } = fixture();
  const other = { ...shot, id: "other-shot", index: 2, label: "Selected second shot" };
  project.shots = [shot, other];
  const runtime = await componentRuntime();
  const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
  const props = { initialProject: project, ltxWorkflowPackages: {} };
  let tree = runtime.render(ProjectWorkspace, props);
  await clickRendered(renderedButton(tree, "Edit"));
  tree = runtime.render(ProjectWorkspace, props);
  /* On Edit the cut's own timeline is the filmstrip (2026-11-16): the artist picks the shot's frame there. */
  await clickRendered(renderedNodes(tree, node => node.type === "button" && String(node.props.title ?? "").startsWith(`#${other.index} ${other.label}`))[0]);
  tree = runtime.render(ProjectWorkspace, props);
  assert.equal(renderedButton(tree, "Retake · a few minutes").props.disabled, false);
  await clickRendered(renderedButton(tree, "Edit still direction"));
  tree = runtime.render(ProjectWorkspace, props);
  assert.equal(renderedButton(tree, "Still").props["aria-current"], "step");
  const editors = renderedNodes(tree, node => node.props.component === "@/components/shot-creative-editor:ShotCreativeEditor");
  assert.equal(editors.length, 1, "the current still editor is mounted exactly once");
  assert.equal(editors[0].props.shot.id, other.id, "navigation retains the selected second shot rather than opening the first");
  assert.equal(editors[0].props.project.id, project.id);
  assert.equal(typeof editors[0].props.onShotUpdated, "function");
});

test("timeline Retake prevents duplicate clicks and guarantees a different seed even on a random collision", async (context) => {
  const { project, shot } = fixture();
  let release;
  const pendingPatch = new Promise((resolve) => { release = resolve; });
  const calls = [];
  context.mock.method(Math, "random", () => 17 / 2_147_483_647);
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    calls.push({ url, body: options.body ? JSON.parse(options.body) : null });
    if (options.method === "PATCH") { await pendingPatch; return Response.json({ shot }); }
    if (url === "/api/comfy/render") return Response.json({ promptId: "new-run" });
    return Response.json({ project });
  });
  const runtime = await componentRuntime();
  const { TimelineShotReview } = await runtime.load("@/components/timeline-shot-review");
  const tree = runtime.render(TimelineShotReview, { project, shot, onProjectUpdated() {} });
  const button = renderedButton(tree, "Retake · a few minutes");
  const first = button.props.onClick();
  const second = button.props.onClick();
  assert.equal(calls.length, 1, "the synchronous guard must act before React rerenders");
  release();
  await Promise.all([first, second]);
  assert.equal(calls.filter(({ url }) => url === "/api/comfy/render").length, 1);
  assert.deepEqual(calls[0].body, { motionSeed: 18 });
});

test("timeline refuses all take writes while a take is in flight", async (context) => {
  const { project, shot } = fixture();
  context.mock.method(globalThis, "fetch", async () => assert.fail("busy shots cannot write or admit"));
  const runtime = await componentRuntime();
  const { TimelineShotReview } = await runtime.load("@/components/timeline-shot-review");
  const props = { project, shot: { ...shot, status: "rendering", stage: "clip" }, onProjectUpdated() {} };
  let tree = runtime.render(TimelineShotReview, props);
  for (const label of ["Take in progress", "Keep current take"]) {
    const button = renderedButton(tree, label);
    assert.equal(button.props.disabled, true);
    await button.props.onClick();
  }
  await clickRendered(renderedButton(tree, "Previous take 1"));
  tree = runtime.render(TimelineShotReview, props);
  const use = renderedButton(tree, "Use this take");
  assert.equal(use.props.disabled, true);
  await use.props.onClick();
});

for (const failure of ["save", "admission", "restore", "keep"]) {
  test(`timeline reports a ${failure} refusal without retrying or inventing success`, async (context) => {
    const { project, shot } = fixture();
    const calls = [];
    context.mock.method(globalThis, "fetch", async (url, options = {}) => {
      calls.push(url);
      if (failure === "admission" && options.method === "PATCH") return Response.json({ shot });
      return Response.json({ error: "Wait for the guardian to release the hold." }, { status: 409 });
    });
    const runtime = await componentRuntime();
    const { TimelineShotReview } = await runtime.load("@/components/timeline-shot-review");
    const props = { project, shot, onProjectUpdated() { assert.fail("a refusal is not success"); } };
    let tree = runtime.render(TimelineShotReview, props);
    if (failure === "restore") {
      await clickRendered(renderedButton(tree, "Previous take 1"));
      tree = runtime.render(TimelineShotReview, props);
    }
    await clickRendered(renderedButton(tree, failure === "restore" ? "Use this take" : failure === "keep" ? "Keep current take" : "Retake · a few minutes"));
    tree = runtime.render(TimelineShotReview, props);
    assert.equal(calls.length, failure === "admission" ? 2 : 1);
    assert.match(renderedText(renderedNodes(tree, (node) => node.props.role === "alert")), /Wait for the guardian/);
    if (failure === "save") assert.ok(!calls.includes("/api/comfy/render"));
  });
}

/* Release review (2026-12-12): the soft cut is offered by the Shot's place in the film, not its stored key. A film
   keyed from 1 (every build) offered a dissolve into its opening shot, which has nothing before it to dissolve from. */
test("the film's opening shot offers no dissolve, whatever its stored key", async () => {
  const { project, shot } = fixture();
  const runtime = await componentRuntime();
  const { TimelineShotReview } = await runtime.load("@/components/timeline-shot-review");
  const tree = runtime.render(TimelineShotReview, { project, shot, onProjectUpdated() {} });
  assert.equal(shot.index, 1, "keyed from 1, as every build writes it");
  assert.equal(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Dissolve into this shot (seconds)").length, 0);
});
