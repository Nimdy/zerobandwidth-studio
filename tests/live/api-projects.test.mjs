/**
 * Project settings, against the running server.
 *
 * These are the controls a producer sets once and then trusts for the rest of
 * the project — aspect, fps, take length, render budget. Two of them were
 * silently broken until this week: aspect did not propagate to existing shots,
 * and prompt-enhance was a toggle the LTX lane never read. Both looked fine in
 * the UI and both passed the hermetic suite. So each setting here is written
 * over HTTP and read back over HTTP, which is the only way to catch a field that
 * validates, returns 200, and is then dropped on the floor.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  api,
  post,
  patch,
  createLiveProject,
  getProject,
  createLiveShot,
  cleanupLiveProjects,
  deleteLiveProject,
  requireStack,
  liveName,
} from "./harness.mjs";
import { LTX_RENDER_BUDGET_IDS } from "@/lib/projects/ltx-render-budget";
import { MAX_SHOT_SECONDS } from "@/lib/projects/presets";

const created = [];
const track = (p) => (created.push(p.id), p);

after(async () => {
  for (const id of created) await deleteLiveProject(id);
  await cleanupLiveProjects();
});

test("the stack is up before anything claims to have tested it", async () => {
  const state = await requireStack();
  assert.equal(state.cockpit, true);
});

test("a project is created and readable back with its defaults", async () => {
  const project = track(await createLiveProject("create"));
  assert.ok(project.id, "a created project must carry an id");
  assert.ok(project.slug, "a created project must carry a slug — output paths are built from it");

  // Read it through the API rather than trusting the POST response: the two are
  // different code paths (POST returns the raw stored object, GET runs
  // projectWithItems), and a divergence between them is exactly the kind of
  // thing that makes a panel show one number and a render use another.
  const fetched = await getProject(project.id);
  assert.equal(fetched.id, project.id);
  assert.equal(fetched.name, project.name);
  assert.ok(fetched.aspect, "a project must resolve an aspect");
  assert.ok(Number.isInteger(fetched.fps), "fps must be a whole number of frames");
});

test("every project setting the producer can choose survives a write and a read", async () => {
  /* 16:9 is the only aspect the product offers since the 2026-08-29 lock; this
   * test asked for 9:16 and had been refused at creation ever since. */
  const project = track(
    await createLiveProject("settings", {
      kind: "music-video",
      aspect: "16:9",
      fps: 30,
      defaultDurationSeconds: 8,
      defaultMode: "i2v",
      negativePreset: "performance",
      renderQuality: "draft",
      ltxRenderBudgetId: "native",
      songTitle: "Test Song",
      genre: "synthwave",
      mood: "nocturnal",
      colorWorld: "cyan and rust",
      visualRule: "no on-screen text",
      targetDurationSeconds: 120,
    }),
  );

  const fetched = await getProject(project.id);
  const expected = {
    aspect: "16:9",
    fps: 30,
    defaultDurationSeconds: 8,
    defaultMode: "i2v",
    negativePreset: "performance",
    ltxRenderBudgetId: "native",
    songTitle: "Test Song",
    genre: "synthwave",
    mood: "nocturnal",
    colorWorld: "cyan and rust",
    visualRule: "no on-screen text",
    targetDurationSeconds: 120,
  };
  for (const [field, want] of Object.entries(expected)) {
    assert.deepEqual(
      fetched[field],
      want,
      `${field} did not survive creation: sent ${JSON.stringify(want)}, stored ${JSON.stringify(fetched[field])}`,
    );
  }

  // Aspect is not decoration -- it is what the render budget is scaled
  // against. 16:9 at the default budget is the 1920x1088 latent every clip
  // renders at (1080 is not on the /32 grid), so a stored "16:9" must come
  // back as exactly that canvas, never as a portrait or a rounded 1080.
  assert.equal(`${fetched.width}x${fetched.height}`, "1920x1088", "a 16:9 project renders at the 1920x1088 latent");
});

test("the project aspect is locked to 16:9, and a change is refused rather than half-applied", async () => {
  /*
   * This test used to prove that an aspect change reached existing shots. The
   * owner locked the product to 16:9 on 2026-08-29 ("future features will be
   * other canvases"), so the property that survives is the refusal: a PATCH to
   * any other aspect is refused with a message that names the lock, and the
   * project's shots keep their canvas. `OFFERED_ASPECT_IDS` is the roster.
   */
  const project = track(await createLiveProject("aspect-lock", { aspect: "16:9" }));
  const shot = await createLiveShot(project.id, { label: "Before", prompt: "a hall" });
  const res = await patch(`/api/projects/${project.id}`, { aspect: "9:16" });
  assert.equal(res.status, 400, `PATCH aspect -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  assert.match(String(res.body?.error ?? ""), /16:9/, "the refusal must name the lock");
  const after = await getProject(project.id);
  assert.equal(after.aspect, "16:9");
  const kept = after.shots.find((s) => s.id === shot.id);
  assert.equal(`${kept.width}x${kept.height}`, `${shot.width}x${shot.height}`, "a refused change must not touch existing shots");
});

test("the render budget accepts every id it advertises and refuses one it does not", async () => {
  const project = track(await createLiveProject("budget"));
  for (const id of LTX_RENDER_BUDGET_IDS) {
    const res = await patch(`/api/projects/${project.id}`, { ltxRenderBudgetId: id });
    if (res.status === 409) assert.fail(`GPU fence refused a budget PATCH: ${res.body?.error}`);
    assert.equal(res.status, 200, `budget '${id}' should be accepted; got ${res.status}`);
    assert.equal((await getProject(project.id)).ltxRenderBudgetId, id);
  }
  const bad = await patch(`/api/projects/${project.id}`, { ltxRenderBudgetId: "enormous" });
  assert.equal(bad.status, 400, "an unknown budget id must be refused, not silently stored");
});

test("the cast policy widens after creation, and never narrows over existing cast", async () => {
  /*
   * `castPolicy` was creation-time only, which stranded every project made
   * before the "ensemble" answer existed: the one-character refusal told a
   * producer to "turn on an ensemble cast for this piece" and there was nowhere
   * to turn it on -- a remedy naming a control that did not exist.
   *
   * Widening is safe because nothing already stored becomes illegal. Narrowing
   * is refused when it would strand cast, for the reason `projectCastPolicy`
   * already gives: evidence that already exists is not invalidated by a rule
   * invented afterwards.
   */
  const project = track(await createLiveProject("cast-policy", { castPolicy: "single" }));
  assert.equal((await getProject(project.id)).castPolicy, "single");

  const widened = await patch(`/api/projects/${project.id}`, { castPolicy: "ensemble" });
  assert.equal(widened.status, 200, `widening must be accepted; got ${widened.status}`);
  assert.equal((await getProject(project.id)).castPolicy, "ensemble");

  const nonsense = await patch(`/api/projects/${project.id}`, { castPolicy: "crowd" });
  assert.equal(nonsense.status, 400, "an unknown policy must be refused, not silently stored");
  assert.equal((await getProject(project.id)).castPolicy, "ensemble");

  // Narrowing with nothing cast is fine -- there is nobody to strand.
  const backDown = await patch(`/api/projects/${project.id}`, { castPolicy: "single" });
  assert.equal(backDown.status, 200);
  assert.equal((await getProject(project.id)).castPolicy, "single");
});

test("project validation refuses out-of-range settings instead of storing them", async () => {
  // Each of these is a value a producer could plausibly type. The point is that
  // the server says no in words, rather than accepting it and failing later at
  // render time where the cause is invisible.
  const cases = [
    { body: { name: liveName("bad"), fps: 0 }, why: "fps below 1" },
    { body: { name: liveName("bad"), fps: 999 }, why: "fps above 60" },
    { body: { name: liveName("bad"), fps: 24.5 }, why: "fractional fps" },
    { body: { name: liveName("bad"), defaultDurationSeconds: MAX_SHOT_SECONDS + 1 }, why: "take beyond the model horizon" },
    { body: { name: liveName("bad"), defaultDurationSeconds: 0 }, why: "zero-length take" },
    { body: { name: liveName("bad"), aspect: "21:9" }, why: "an aspect with no geometry" },
    { body: { name: liveName("bad"), negativePreset: "vibes" }, why: "an unknown negative preset" },
    { body: { name: "" }, why: "a blank name" },
    { body: {}, why: "no name at all" },
  ];
  for (const { body, why } of cases) {
    const res = await post("/api/projects", body);
    assert.equal(res.status, 400, `${why} should be refused; got ${res.status}`);
    assert.equal(typeof res.body?.error, "string", `${why}: the refusal must explain itself`);
    if (res.status === 201) created.push(res.body.project.id);
  }
});

test("the longest take a project can default to is the model's own horizon", async () => {
  // Not an arbitrary limit: MAX_SHOT_SECONDS is pinned to LTX 2.5's RoPE
  // horizon, past which the positional embedding aliases onto phase already
  // used by earlier frames. Asserting the boundary is accepted and the next
  // value is refused proves the app and the model agree about where it is.
  const project = track(
    await createLiveProject("horizon", { defaultDurationSeconds: MAX_SHOT_SECONDS }),
  );
  assert.equal((await getProject(project.id)).defaultDurationSeconds, MAX_SHOT_SECONDS);
});

test("a project is listed, then gone after it is deleted", async () => {
  const project = await createLiveProject("lifecycle");
  const listed = (await api("/api/projects")).body.projects;
  assert.ok(listed.some((p) => p.id === project.id), "a created project must appear in the list");

  const res = await deleteLiveProject(project.id);
  if (res.status === 409) {
    created.push(project.id);
    assert.fail(`DELETE was refused by the GPU fence: ${res.body?.error}. Re-run when idle.`);
  }
  assert.equal(res.status, 200, `DELETE -> ${res.status}`);
  assert.equal((await api(`/api/projects/${project.id}`)).status, 404, "a deleted project must be gone");
});
