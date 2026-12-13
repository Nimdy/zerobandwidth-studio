/**
 * The governed render path — the only file in this suite allowed near the GPU.
 *
 * WHY IT IS ONE FILE
 *
 * `node --test` gives each FILE its own process, and the in-process serialiser
 * (`withGpu`) cannot reach across processes. Two files queueing renders would be
 * two processes racing for one 32GB card, which is how a WSL box freezes. So all
 * heavy work lives here, serialised, and every other live file is explicitly
 * GPU-free.
 *
 * WHAT IT PROVES, IN ORDER
 *
 *   1. The lock exists and is observable — the app can say the GPU is busy.
 *   2. A keyframe queues through the governed route and settles.
 *   3. A SECOND heavy request while one is in flight is REFUSED, not run. This
 *      is the assertion the whole rig depends on: two heavy models resident at
 *      once freezes the machine, so the refusal is the safety property, and
 *      proving it is what makes one-render-at-a-time trustworthy rather than
 *      lucky.
 *   4. A clip renders and the receipt records the geometry, duration and fps
 *      that were actually SUBMITTED. Until this week the trace recorded nulls
 *      for all of them, because it scraped node ids from a graph that no longer
 *      existed — a render could complete and leave no usable record of itself.
 *   5. The slot is released afterwards, so the next render is not blocked by a
 *      ghost.
 *
 * This suite is SLOW (minutes) and needs ComfyUI. Run it with:
 *   npm run test:live:gpu
 * It refuses to run heavy work unless ZB_LIVE_GPU=1, so a casual `npm run
 * test:live` can never start a 25 GiB render by accident.
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import {
  api,
  post,
  patch,
  createLiveProject,
  createLiveShot,
  getShot,
  cleanupLiveProjects,
  deleteLiveProject,
  requireStack,
  until,
  withGpu,
  getProject,
} from "./harness.mjs";
import { resolveLtxPackageId, LTX_MASTER_ENCODE_REVISION_BY_LANE } from "@/lib/comfy/ltx-package-selection";
import { ltx25Frames, LTX25_DEFAULT_SECONDS } from "@/lib/comfy/ltx-timing";
import { ltxClipDims } from "@/lib/comfy/clip-dims";
import { resolveLtxTargetPixels } from "@/lib/projects/ltx-render-budget";

const HEAVY_ENABLED = process.env.ZB_LIVE_GPU === "1";
const created = [];
let project;
let shot;

before(async () => {
  await requireStack({ needsGpu: HEAVY_ENABLED });
});

after(async () => {
  for (const id of created) await deleteLiveProject(id);
  await cleanupLiveProjects();
});

const gpuBusy = async () => (await api("/api/gpu/busy")).body?.busy ?? null;

/**
 * Accept the shot's still direction exactly as the producer's panel does: read the
 * draft and its source proof, preview the exact instruction, then accept that
 * preview by its hash. A keyframe is drawn only from an accepted direction, so
 * without this the render is refused ("Review and accept the still direction
 * first") and nothing reaches the GPU, which is how this file failed after the
 * artist still contract landed. The instruction is the shot's own words; nothing
 * is composed into it.
 */
async function acceptStillDirection(projectId, shotId) {
  const read = await api(`/api/projects/${projectId}/shots/${shotId}/still-direction`);
  assert.equal(read.status, 200, `still-direction read -> ${read.status}`);
  const { expected, draft } = read.body;
  const preview = await post(`/api/projects/${projectId}/shots/${shotId}/still-direction`, { expected, draft });
  assert.equal(preview.status, 200, `still-direction preview -> ${preview.status} ${JSON.stringify(preview.body).slice(0, 300)}`);
  const accepted = await api(`/api/projects/${projectId}/shots/${shotId}/still-direction`, {
    method: "PUT",
    body: JSON.stringify({ expected, draft, previewSha256: preview.body.preview.previewSha256 }),
  });
  assert.equal(accepted.status, 200, `still-direction accept -> ${accepted.status} ${JSON.stringify(accepted.body).slice(0, 300)}`);
  return preview.body.preview;
}

test("the app can say whether the GPU is busy", async () => {
  // A lock nobody can observe is a lock nobody can debug. This is the endpoint
  // that would have shown, during the 59-attempt wedge, that the slot was held
  // by a run that had already stopped.
  const res = await api("/api/gpu/busy");
  assert.equal(res.status, 200, `GET /api/gpu/busy -> ${res.status}`);
  assert.ok("busy" in res.body, "the response must carry a 'busy' field even when idle");
  assert.ok(
    res.body.busy === null || typeof res.body.busy === "string",
    `busy must be null or a human-readable label; got ${JSON.stringify(res.body.busy)}`,
  );
});

test("the render lane refuses a shot that does not exist, before touching the GPU", async () => {
  // Admission must fail closed on identity BEFORE any model is loaded. A route
  // that loaded 24GB and then discovered the shot was missing would burn a
  // minute of exclusive GPU to produce a 404.
  const res = await post("/api/comfy/render", {
    projectId: "no-such-project",
    shotId: "no-such-shot",
    stage: "clip",
    lane: "ltx-template-reference",
  });
  assert.ok(
    [404, 409].includes(res.status),
    `an unknown shot must be refused; got ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`,
  );
  assert.equal(await gpuBusy(), null, "a refused admission must not leave the GPU claimed");
});

test("the render lane refuses a lane it does not own", async () => {
  const res = await post("/api/comfy/render", {
    projectId: "p",
    shotId: "s",
    stage: "clip",
    lane: "some-other-lane",
  });
  assert.equal(res.status, 400, `an unknown lane must be refused; got ${res.status}`);
  assert.match(String(res.body?.error ?? ""), /lane must be/i);
});

test("the render lane refuses a stage that is not keyframe or clip", async () => {
  const res = await post("/api/comfy/render", { projectId: "p", shotId: "s", stage: "polish" });
  assert.equal(res.status, 400, `an unknown stage must be refused; got ${res.status}`);
});

test("a keyframe renders through the governed route", { timeout: 1_800_000 }, async () => {
  if (!HEAVY_ENABLED) {
    console.log("  [skipped] set ZB_LIVE_GPU=1 (npm run test:live:gpu) to run real renders");
    return;
  }
  await withGpu(async () => {
    /*
     * THE PRODUCT'S DEFAULT BUDGET, not a pin. This fixture pinned `native`
     * (960x544) on 2026-08-15, when the default clip lane was single-stage.
     * The default moved to `ltx25-i2v-two-stage` on 2026-08-25, which renders
     * at half size and upscales x2 and so refuses any axis that is not a
     * multiple of 64 -- 544 is not -- and the whole suite failed at the clip
     * from then on, silently, because nobody ran it. Found 2026-09-02 the first
     * time it was run after the manual memory gate was struck. Unpinned, the
     * project takes the default `upscaled-2x` budget (1920x1088), which is what
     * a producer's project takes, and what this suite should prove.
     */
    project = await createLiveProject("render", { aspect: "16:9" });
    created.push(project.id);
    shot = await createLiveShot(project.id, {
      label: "Governed take",
      /* A kind of person, not "a figure": §8bz measured "a figure" drawn as a flat figure-shaped hole. */
      prompt:
        "a young woman in a dark raincoat on a wet city rooftop at night, seen from the waist up, neon signs behind",
      durationSeconds: LTX25_DEFAULT_SECONDS,
    });

    const preview = await acceptStillDirection(project.id, shot.id);
    assert.equal(preview.direction.exactInstruction, shot.prompt, "the bound instruction is the shot's own words");
    const queued = await post(`/api/projects/${project.id}/shots/${shot.id}/keyframe/render`, {});
    assert.ok(
      [200, 202].includes(queued.status),
      `keyframe queue -> ${queued.status} ${JSON.stringify(queued.body).slice(0, 300)}`,
    );

    const settled = await until(
      () => getShot(project.id, shot.id),
      (s) => Boolean(s.keyframe) || s.status === "failed" || s.error,
      { timeoutMs: 1_500_000, intervalMs: 5_000, label: "the keyframe to settle" },
    );
    assert.ok(!settled.error, `the keyframe failed: ${settled.error}`);
    assert.ok(settled.keyframe, "a settled keyframe must leave an image on the shot");
    assert.ok(settled.keyframe.filename, "the keyframe reference must name a file");
  });
});

test("a second heavy render is REFUSED while one is in flight", { timeout: 1_800_000 }, async () => {
  if (!HEAVY_ENABLED) {
    console.log("  [skipped] set ZB_LIVE_GPU=1 to run real renders");
    return;
  }
  await withGpu(async () => {
    assert.ok(shot?.keyframe || (await getShot(project.id, shot.id)).keyframe, "needs a keyframe first");

    // Queue the clip, then — without waiting — ask for a second heavy render.
    // The second must be refused. This is deliberately the ONLY place two
    // requests overlap, and it is safe precisely because the expected outcome
    // is a refusal rather than a second model load.
    const first = await post("/api/comfy/render", {
      projectId: project.id,
      shotId: shot.id,
      stage: "clip",
      lane: "ltx-template-reference",
    });
    assert.ok(
      [200, 202].includes(first.status),
      `clip queue -> ${first.status} ${JSON.stringify(first.body).slice(0, 300)}`,
    );

    try {
      const second = await post("/api/comfy/render", {
        projectId: project.id,
        shotId: shot.id,
        stage: "clip",
        lane: "ltx-template-reference",
      });
      assert.equal(
        second.status,
        409,
        `a concurrent heavy render MUST be refused. Got ${second.status}. ` +
          "If this ever returns 2xx, two heavy models can be resident at once and the box will freeze.",
      );
      assert.ok(
        String(second.body?.error ?? "").length > 0,
        "the refusal must explain itself so a producer knows to wait rather than retry",
      );

      const busy = await gpuBusy();
      assert.ok(busy, "while a render is in flight the GPU must report itself busy");
    } finally {
      // Always let the first render finish, refusal or not — abandoning it would
      // leave the slot held for the rest of the suite.
      await until(
        () => getShot(project.id, shot.id),
        (s) => Boolean(s.clip) || s.status === "failed" || s.error,
        { timeoutMs: 1_700_000, intervalMs: 5_000, label: "the clip to settle" },
      );
    }
  });
});

test("a continuation shot is admitted with no keyframe of its own", { timeout: 600_000 }, async () => {
  if (!HEAVY_ENABLED) {
    console.log("  [skipped] set ZB_LIVE_GPU=1 to run real renders");
    return;
  }
  // "Extend the scene" — the whole point is that this shot needs no keyframe,
  // because it is conditioned on the PREVIOUS shot's final frame. It was refused
  // at three separate gates and could never run: admission demanded a keyframe,
  // the snapshot demanded one again, and drift reported "the source changed"
  // when it had simply not been given the means to look.
  //
  // This asserts ADMISSION rather than a completed render: the queue call is
  // what all three gates sat in front of, and a second full clip would double
  // the suite's GPU time to re-prove what the first already proved.
  const extended = await createLiveShot(project.id, {
    label: "Continuation",
    prompt: "the same figure, turning slowly toward camera",
    sceneNumber: (await getShot(project.id, shot.id)).sceneNumber ?? 0,
    durationSeconds: 5,
  });
  const armed = await patch(`/api/projects/${project.id}/shots/${extended.id}`, {
    boundaryMode: "continue-from-last-frame",
  });
  assert.equal(armed.status, 200, `arming the continuation -> ${armed.status}`);

  const stored = await getShot(project.id, extended.id);
  assert.equal(stored.boundaryMode, "continue-from-last-frame");
  assert.equal(stored.keyframe ?? null, null, "the fixture must have no keyframe, or it proves nothing");

  const queued = await post("/api/comfy/render", {
    projectId: project.id,
    shotId: extended.id,
    stage: "clip",
    lane: "ltx-template-reference",
  });
  assert.ok(
    [200, 202].includes(queued.status),
    `a continuation shot must be admitted without a keyframe. Got ${queued.status} ` +
      `${JSON.stringify(queued.body).slice(0, 300)}`,
  );

  // Stop it rather than spend four minutes rendering a clip nothing asserts.
  await post(`/api/projects/${project.id}/shots/${extended.id}/render-stop`, {});
  await until(() => api("/api/gpu/busy").then((r) => r.body?.busy ?? null), (b) => b === null, {
    timeoutMs: 420_000,
    intervalMs: 5_000,
    label: "the stopped continuation render to release the GPU",
  });
});

test("a continuation shot with no rendered predecessor is refused, and says why", async () => {
  // The guard is relaxed, not removed — and the refusal has to name the right
  // action. "Generate the keyframe first" would send a producer to do the one
  // thing this shot deliberately does not need.
  const solo = await createLiveProject("continuation-guard");
  created.push(solo.id);
  const orphan = await createLiveShot(solo.id, {
    label: "Orphan continuation",
    prompt: "a figure turning toward camera",
    sceneNumber: 1,
  });
  // Assert the arming, do not assume it. Shot PATCH runs through the maintenance
  // fence and 409s while any render is in flight, so an unchecked PATCH leaves a
  // shot with no boundaryMode — and the test then fails on the WRONG refusal
  // message, which reads like a product bug rather than a busy rig.
  const armed = await patch(`/api/projects/${solo.id}/shots/${orphan.id}`, {
    boundaryMode: "continue-from-last-frame",
  });
  assert.equal(
    armed.status,
    200,
    `could not arm the continuation: ${armed.status} ${JSON.stringify(armed.body).slice(0, 200)}`,
  );
  assert.equal(
    (await getShot(solo.id, orphan.id)).boundaryMode,
    "continue-from-last-frame",
    "the fixture must actually be a continuation shot, or it proves nothing",
  );

  const res = await post("/api/comfy/render", {
    projectId: solo.id,
    shotId: orphan.id,
    stage: "clip",
    lane: "ltx-template-reference",
  });
  assert.equal(res.status, 400, `expected a refusal; got ${res.status}`);
  assert.match(
    String(res.body?.error ?? ""),
    /shot before it in the same scene to have a rendered clip/i,
    `the refusal must name the real action; got ${JSON.stringify(res.body).slice(0, 200)}`,
  );
  // The slot may be busy with other work by now (the Director's automatic quality review of the
  // clip an earlier test rendered takes it); what matters is that this refusal holds nothing.
  const busy = (await api("/api/gpu/busy")).body?.busy ?? null;
  assert.ok(
    busy === null || (!busy.includes(orphan.id) && !busy.includes(orphan.label) && !busy.includes(solo.name)),
    `a refusal must not claim the GPU: ${busy}`,
  );
});

test("the finished clip's receipt records what was actually submitted", { timeout: 600_000 }, async () => {
  if (!HEAVY_ENABLED) {
    console.log("  [skipped] set ZB_LIVE_GPU=1 to run real renders");
    return;
  }
  const settled = await getShot(project.id, shot.id);
  assert.ok(!settled.error, `the clip failed: ${settled.error}`);
  assert.ok(settled.clip, "a settled clip must leave a video on the shot");
  assert.ok(settled.clipRunId, "a settled clip must name the run that produced it — that is its provenance");

  // The telemetry fix, end to end. The trace used to scrape node ids 2612 /
  // 3059 / 4979 / 4978 from the 2.3 template; none exist in 2.5, so width,
  // height, fps, frames, negativePrompt and actualDuration were null on every
  // render. It now reports the BOUND slots and the resolved timing.
  //
  // Read through the API where possible; the attempt row's fps/frames have no
  // API field at all, which is itself worth knowing (see the note in the suite
  // report), so those are read from the database the server just wrote.
  const { DatabaseSync } = await import("node:sqlite");
  // The server's database: COCKPIT_DB_PATH when the suite runs from another checkout than the server's.
  const db = new DatabaseSync(process.env.COCKPIT_DB_PATH ?? "data/cockpit.db", { readOnly: true });
  try {
    const row = db
      .prepare(
        // The key column is `job_id`, not `run_id` — the attempt row is keyed by
        // the job that produced it, and the shot stores that same id as
        // `clipRunId`. There is no `seconds` column either; render time is
        // `render_seconds`.
        `SELECT template_id, width, height, fps, frames, requested_duration,
                actual_duration, render_seconds, negative_prompt, status
         FROM telemetry_render_attempts WHERE job_id = ? ORDER BY rowid DESC LIMIT 1`,
      )
      .get(settled.clipRunId);
    assert.ok(row, `no telemetry attempt row for run ${settled.clipRunId} — the render left no record`);

    /*
     * The package the APP resolved for this shot -- unpinned, the default lane
     * (`ltx25-i2v-two-stage` since 2026-08-25) -- not a constant. This compared
     * against `LTX_PACKAGE_ID` (`ltx25-i2v`, the single-stage id) and would have
     * failed the moment the fixture stopped pinning the native budget.
     */
    // The LANE is the app's resolution for the shot; which of its two encodes ran is the server's
    // own switch (COCKPIT_ENCODE_PROFILE, read from its .env.local, on the DGX Spark only), which
    // this process cannot see. So the trace must name that lane, at the codec default or at the
    // lane's CRF 12 master-encode revision, and nothing else.
    const lane = resolveLtxPackageId({ shotPackageId: settled.ltxPackageId ?? null, projectPackageId: (await getProject(project.id)).ltxPackageId ?? null });
    const ran = [lane, LTX_MASTER_ENCODE_REVISION_BY_LANE[lane]].filter(Boolean);
    assert.ok(
      ran.includes(row.template_id),
      `the trace must name the package that actually ran, the shot's lane ${lane} at one of its encodes (${ran.join(" or ")}); got ${row.template_id}`,
    );

    // The recorded geometry is the RENDER size, not the shot canvas — the canvas
    // is scaled into the project's pixel budget and floored onto the /32 grid the
    // latent needs, so a 1536x864 canvas renders at 960x512 on the native budget.
    // Recording the canvas would be recording an intention; this records what the
    // graph received. Computing the expectation the same way the builder does is
    // also what makes the budget setting itself provable end to end.
    const expected = ltxClipDims(
      settled.width,
      settled.height,
      resolveLtxTargetPixels({
        pinnedBudgetId: settled.ltxRenderBudgetId,
        // The PROJECT's budget, whatever it is; the fixture no longer pins one.
        projectBudgetId: (await getProject(project.id)).ltxRenderBudgetId ?? null,
      }),
    );
    assert.equal(
      row.width,
      expected.width,
      `recorded width ${row.width} != the budget-scaled ${expected.width} (canvas ${settled.width})`,
    );
    assert.equal(
      row.height,
      expected.height,
      `recorded height ${row.height} != the budget-scaled ${expected.height} (canvas ${settled.height})`,
    );
    assert.notEqual(
      row.width,
      null,
      "width was null on every 2.5 render until the trace stopped scraping 2.3 node ids",
    );
    assert.equal(row.fps, settled.fps, `recorded fps ${row.fps} != submitted ${settled.fps}`);
    assert.equal(
      row.frames,
      ltx25Frames(settled.durationSeconds, settled.fps),
      "frames must be the graph's own 8n+1 count for the requested duration",
    );
    assert.ok(
      row.negative_prompt !== null && row.negative_prompt !== undefined,
      "the negative prompt must be recorded — it is a bound slot on 2.5, not a baked constant",
    );
    assert.equal(row.status, "succeeded", `the attempt row must record the outcome; got ${row.status}`);
    assert.ok(
      row.actual_duration > 0,
      "actual_duration must be measured from the produced clip, not left null",
    );
    assert.ok(
      Math.abs(row.actual_duration - row.requested_duration) < 0.5,
      `the clip should be about as long as requested: asked ${row.requested_duration}s, got ${row.actual_duration}s`,
    );
    assert.ok(row.render_seconds > 0, "render time must be recorded");
  } finally {
    db.close();
  }
});

test("the GPU is released after the render, with no ghost holding the slot", { timeout: 300_000 }, async () => {
  if (!HEAVY_ENABLED) {
    console.log("  [skipped] set ZB_LIVE_GPU=1 to run real renders");
    return;
  }
  // The wedge that cost 59 attempts was exactly this: a worker died after the
  // ComfyUI POST, never released, and every later render queued behind a run
  // that was already over.
  const busy = await until(() => gpuBusy(), (b) => b === null, {
    timeoutMs: 240_000,
    intervalMs: 5_000,
    label: "the heavy slot to be released after the render",
  });
  assert.equal(busy, null, "the slot must be free once the render is done");
});

test("a producer can review the take that was actually rendered", { timeout: 120_000 }, async () => {
  if (!HEAVY_ENABLED) {
    console.log("  [skipped] set ZB_LIVE_GPU=1 to run real renders");
    return;
  }
  const res = await post(`/api/projects/${project.id}/shots/${shot.id}/review`, {
    verdict: "keep",
    notes: "live suite — governed render completed",
  });
  assert.ok([200, 201].includes(res.status), `review -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  const stored = await getShot(project.id, shot.id);
  assert.equal(stored.review?.verdict, "keep", "the verdict must be readable back on the shot");
});

test("the Director sees no orphaned slot after a completed render", { timeout: 300_000 }, async () => {
  if (!HEAVY_ENABLED) {
    console.log("  [skipped] set ZB_LIVE_GPU=1 to run real renders");
    return;
  }
  // checkHeavySlotOrphaned would fire if the slot were still held by the
  // now-terminal render job. A clean run must produce no such finding.
  const res = await post("/api/director", { projectId: project.id });
  assert.equal(res.status, 200);
  const orphaned = (res.body.findings ?? []).filter((f) => /heavy GPU slot is held/i.test(f.title));
  assert.deepEqual(
    orphaned.map((f) => f.evidence?.join("; ")),
    [],
    "the Director reports the GPU slot as orphaned after a render that finished cleanly",
  );
});
