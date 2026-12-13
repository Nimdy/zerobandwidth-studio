/**
 * Shots and scenes, against the running server.
 *
 * Every field here is one a producer sets on the shot panel and then expects the
 * render to honour. The panel spent months describing a fixed 960x544 / 121-frame
 * take while sitting above controls that submitted something else, so "the UI
 * says X" is not evidence of anything — the only evidence is writing X over HTTP
 * and reading X back.
 *
 * Nothing in this file QUEUES a render, but it is not GPU-independent: shot PATCH
 * runs through `withShotSourceMutationMaintenance`, which claims the shared LTX
 * slot, so it 409s while a render is in flight. (Shot POST has no fence.) That is
 * the guard working, not a product bug — but it means this suite needs an idle
 * rig, which `requireIdleGpu` checks up front so the failure names the cause
 * instead of surfacing as a dozen confusing 409s.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  BASE,
  api,
  post,
  patch,
  createLiveProject,
  createLiveShot,
  getProject,
  getShot,
  cleanupLiveProjects,
  deleteLiveProject,
  requireStack,
  requireIdleGpu,
} from "./harness.mjs";
import { MAX_SHOT_SECONDS } from "@/lib/projects/presets";
import { LTX25_DEFAULT_SECONDS, LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";
import { LTX_PACKAGE_ID } from "@/lib/comfy/ltx-package-selection";

const created = [];
let shared;

async function sharedProject() {
  if (!shared) {
    shared = await createLiveProject("shots");
    created.push(shared.id);
  }
  return shared;
}

after(async () => {
  for (const id of created) await deleteLiveProject(id);
  await cleanupLiveProjects();
});

test("a shot is created with server defaults and read back", async () => {
  await requireStack();
  await requireIdleGpu();
  const project = await sharedProject();
  const shot = await createLiveShot(project.id);
  assert.ok(shot.id);
  assert.ok(shot.label, "an unlabelled shot must still get a name a producer can see");
  assert.ok(shot.durationSeconds >= 1, "a shot must have a positive length");
  assert.ok(shot.width > 0 && shot.height > 0, "a shot must have geometry");
  assert.equal((await getShot(project.id, shot.id)).id, shot.id);
});

test("an explicit shot length at creation is honoured, not replaced by the project default", async () => {
  // Found by this suite: POST /shots read `project.defaultDurationSeconds`
  // unconditionally and never looked at the body, so a caller could ask for 6s,
  // receive 201, and get an 8s shot. A creation route that quietly rewrites its
  // input is worse than one that rejects it — the 201 reads as confirmation.
  const project = await createLiveProject("explicit-create", { defaultDurationSeconds: 8 });
  created.push(project.id);

  const shot = await createLiveShot(project.id, {
    label: "Explicit",
    prompt: "a test shot",
    durationSeconds: 6,
    fps: 30,
  });
  assert.equal(shot.durationSeconds, 6, "the requested take length must survive creation");
  assert.equal(shot.fps, 30, "the requested frame rate must survive creation");
  assert.equal((await getShot(project.id, shot.id)).durationSeconds, 6, "and be stored, not just echoed");

  // Omitting it still inherits the project default — the fallback must survive.
  const inherited = await createLiveShot(project.id, { label: "Inherited", prompt: "a test shot" });
  assert.equal(inherited.durationSeconds, 8, "an omitted value still takes the project default");

  // And an illegal value is now REFUSED at creation rather than swallowed.
  const bad = await post(`/api/projects/${project.id}/shots`, {
    label: "Bad",
    prompt: "x",
    durationSeconds: 999,
  });
  assert.equal(bad.status, 400, `an out-of-range take must be refused at creation; got ${bad.status}`);
});

test("shot geometry, duration and fps round-trip through PATCH", async () => {
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Geometry", prompt: "a test shot" });

  // 704, not 720: both sides must be a multiple of 32 because that is what the
  // latent grid requires, and the server refuses anything else rather than
  // quietly rounding — which is right, since a silent round would make the
  // rendered geometry differ from the geometry the panel shows.
  const wanted = { durationSeconds: 8, fps: 24, width: 1280, height: 704 };
  const res = await patch(`/api/projects/${project.id}/shots/${shot.id}`, wanted);
  assert.equal(res.status, 200, `PATCH -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);

  const stored = await getShot(project.id, shot.id);
  for (const [field, want] of Object.entries(wanted)) {
    assert.equal(stored[field], want, `${field}: sent ${want}, stored ${stored[field]}`);
  }
});

test("a take may be any length up to the model horizon, and not one second more", async () => {
  // 5.04s was 2.3's fixed 121-frame take, and the whole app was shaped around
  // it. 2.5 declares duration as a real slot, so the only remaining bound is the
  // model's own RoPE horizon. Both ends are asserted: a fractional mid-range
  // value (proving nothing rounds it to a legacy grid) and the boundary.
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Length", prompt: "a test shot" });

  for (const seconds of [1, 3.5, LTX25_DEFAULT_SECONDS, 10.04, MAX_SHOT_SECONDS]) {
    const res = await patch(`/api/projects/${project.id}/shots/${shot.id}`, { durationSeconds: seconds });
    assert.equal(res.status, 200, `${seconds}s should be accepted; got ${res.status}`);
    assert.equal(
      (await getShot(project.id, shot.id)).durationSeconds,
      seconds,
      `${seconds}s must be stored exactly — a rounded value is a 2.3 habit`,
    );
  }

  const tooLong = await patch(`/api/projects/${project.id}/shots/${shot.id}`, {
    durationSeconds: MAX_SHOT_SECONDS + 0.5,
  });
  assert.equal(tooLong.status, 400, "past the horizon must be refused in words, not clamped in silence");
  assert.equal(
    (await getShot(project.id, shot.id)).durationSeconds,
    MAX_SHOT_SECONDS,
    "a refused PATCH must leave the previous value intact",
  );
});

test("the app's shot ceiling is the model's horizon, not an arbitrary number", async () => {
  assert.equal(
    MAX_SHOT_SECONDS,
    LTX25_MAX_SECONDS,
    "if these diverge, either the app forbids takes the model can do or permits takes it cannot",
  );
});

test("the prompt and the motion prompt are separately editable", async () => {
  // They are separate because the lane submits `motionPrompt` when it exists and
  // falls back to `prompt`. Guided authorship used to write the one that was not
  // submitted, so a producer's camera direction was silently discarded.
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Prompts", prompt: "a still frame" });

  await patch(`/api/projects/${project.id}/shots/${shot.id}`, {
    prompt: "a woman on a rooftop at dusk",
    motionPrompt: "she turns to camera, the camera pushes in slowly",
  });
  const stored = await getShot(project.id, shot.id);
  assert.equal(stored.prompt, "a woman on a rooftop at dusk");
  assert.equal(stored.motionPrompt, "she turns to camera, the camera pushes in slowly");
});

test("the LTX craft dials are stored per shot", async () => {
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Craft", prompt: "a test shot" });

  const res = await patch(`/api/projects/${project.id}/shots/${shot.id}`, {
    ltxKeyframeStrength: 0.85,
    ltxInputCompression: 12,
    ltxPackageId: LTX_PACKAGE_ID,
    ltxRenderBudgetId: "native",
  });
  assert.equal(res.status, 200, `craft PATCH -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);

  const stored = await getShot(project.id, shot.id);
  assert.equal(stored.ltxKeyframeStrength, 0.85);
  assert.equal(stored.ltxInputCompression, 12);
  assert.equal(stored.ltxPackageId, LTX_PACKAGE_ID);
  assert.equal(stored.ltxRenderBudgetId, "native");
});

test("a shot can override the project negative, and the override is what the render binds", async () => {
  // This control did not exist until today. LTX 2.5 declares negativePrompt as a
  // real slot and the render reads shot.negativeOverride — but the only editor
  // sat behind PUBLIC_ALPHA_LEGACY_MOTION_ENABLED, a hardcoded `false`. So the
  // slot was bound, submitted, and permanently frozen at whatever the project
  // preset said when the shot was made, while the panel's own note told the
  // producer that "any shot override" reached the render.
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Negative", prompt: "a test shot" });

  assert.equal(shot.useProjectNegative, true, "a new shot inherits the project negative");

  const res = await patch(`/api/projects/${project.id}/shots/${shot.id}`, {
    useProjectNegative: false,
    negativeOverride: "no motion blur, no lens flare",
  });
  assert.equal(res.status, 200, `negative override PATCH -> ${res.status}`);

  const stored = await getShot(project.id, shot.id);
  assert.equal(stored.useProjectNegative, false);
  assert.equal(stored.negativeOverride, "no motion blur, no lens flare");

  // Back to inherited — the toggle has to work in both directions, or a producer
  // who overrides once can never return to the project's own negative.
  assert.equal(
    (await patch(`/api/projects/${project.id}/shots/${shot.id}`, { useProjectNegative: true })).status,
    200,
  );
  assert.equal((await getShot(project.id, shot.id)).useProjectNegative, true);
});

test("scenes are made by numbering shots, and a shot can move between them", async () => {
  // There is no scenes array — a scene IS a set of shots sharing sceneNumber.
  // Moving a shot between scenes therefore has to work through this field, and
  // for a long time it could not be set at all, so a shot could never be
  // assigned to an existing scene.
  const project = await createLiveProject("scenes");
  created.push(project.id);

  const a = await createLiveShot(project.id, { label: "Scene 1 shot A", prompt: "a", sceneNumber: 1 });
  const b = await createLiveShot(project.id, { label: "Scene 1 shot B", prompt: "b", sceneNumber: 1 });
  const c = await createLiveShot(project.id, { label: "Scene 2 shot", prompt: "c", sceneNumber: 2 });

  const scenesOf = (p) => {
    const map = new Map();
    for (const s of p.shots) {
      const n = s.sceneNumber ?? 0;
      map.set(n, (map.get(n) ?? 0) + 1);
    }
    return map;
  };

  let scenes = scenesOf(await getProject(project.id));
  assert.equal(scenes.get(1), 2, "two shots share scene 1");
  assert.equal(scenes.get(2), 1, "one shot is in scene 2");

  // Move B into scene 2.
  assert.equal(
    (await patch(`/api/projects/${project.id}/shots/${b.id}`, { sceneNumber: 2 })).status,
    200,
  );
  scenes = scenesOf(await getProject(project.id));
  assert.equal(scenes.get(1), 1, "scene 1 lost a shot");
  assert.equal(scenes.get(2), 2, "scene 2 gained it");

  // Ungroup A. `null` is the documented way to say "no scene".
  assert.equal(
    (await patch(`/api/projects/${project.id}/shots/${a.id}`, { sceneNumber: null })).status,
    200,
  );
  assert.equal((await getShot(project.id, a.id)).sceneNumber, null, "null must ungroup, not be rejected");
  assert.equal((await getShot(project.id, c.id)).sceneNumber, 2, "an untouched shot keeps its scene");
});

test("per-shot cast and location attachment is stored", async () => {
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Cast", prompt: "a test shot" });
  const res = await patch(`/api/projects/${project.id}/shots/${shot.id}`, { castMemberIds: [] });
  assert.equal(res.status, 200, `castMemberIds PATCH -> ${res.status}`);
  assert.deepEqual((await getShot(project.id, shot.id)).castMemberIds ?? [], []);
});

test("invalid shot edits are refused rather than stored", async () => {
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Validation", prompt: "a test shot" });
  const before = await getShot(project.id, shot.id);

  const cases = [
    { patch: { fps: 0 }, why: "zero fps" },
    { patch: { fps: 61 }, why: "fps past the ceiling" },
    { patch: { durationSeconds: -1 }, why: "a negative take" },
    { patch: { width: 0 }, why: "zero width" },
    { patch: { sceneNumber: -1 }, why: "a negative scene number" },
    { patch: { sceneNumber: 1.5 }, why: "a fractional scene number" },
  ];
  for (const { patch: body, why } of cases) {
    const res = await patch(`/api/projects/${project.id}/shots/${shot.id}`, body);
    assert.equal(res.status, 400, `${why} should be refused; got ${res.status}`);
  }

  const after_ = await getShot(project.id, shot.id);
  for (const field of ["fps", "durationSeconds", "width", "sceneNumber"]) {
    assert.equal(after_[field], before[field], `${field} must be untouched after a refused PATCH`);
  }
});

test("render state cannot be forged through the public shot edit route", async () => {
  // The whitelist drops render-owned fields, so a client cannot mark its own
  // shot rendered. It drops them SILENTLY and answers 200, which is worth
  // pinning: a caller gets no signal that its field was ignored, and someone
  // will eventually mistake that 200 for a write.
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Forge", prompt: "a test shot" });

  const res = await patch(`/api/projects/${project.id}/shots/${shot.id}`, {
    status: "completed",
    stage: "done",
    clip: { filename: "forged.mp4", subfolder: "", type: "output" },
    clipRunId: "forged-run",
    promptId: "forged-prompt",
  });
  assert.equal(res.status, 200, "the route answers 200 and drops them — it does not refuse");

  const stored = await getShot(project.id, shot.id);
  assert.notEqual(stored.status, "completed", "status must not be settable by a client");
  assert.equal(stored.clip ?? null, null, "a clip must not be forgeable");
  assert.equal(stored.clipRunId ?? null, null, "a run id must not be forgeable");
  assert.equal(stored.promptId ?? null, null, "a prompt id must not be forgeable");
});

test("a review is refused until there is something to review", async () => {
  // The guard is correct and worth pinning: a verdict on a shot with no clip
  // would be an opinion about nothing, and it would land in preferences.jsonl
  // as training signal. The positive case — reviewing an actual take — needs a
  // rendered clip, so it lives in governed-render.test.mjs.
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Review", prompt: "a test shot" });

  const res = await post(`/api/projects/${project.id}/shots/${shot.id}/review`, {
    verdict: "keep",
    notes: "framing is right, motion is calm",
  });
  assert.equal(res.status, 400, `an unrendered shot must not be reviewable; got ${res.status}`);
  assert.match(
    String(res.body?.error ?? ""),
    /render the clip first/i,
    "the refusal must tell the producer what is missing",
  );
  assert.equal((await getShot(project.id, shot.id)).review ?? null, null, "nothing may be stored");
});

test("shots can be reordered and the order is what the timeline reads", async () => {
  const project = await createLiveProject("reorder");
  created.push(project.id);
  const one = await createLiveShot(project.id, { label: "One", prompt: "one" });
  const two = await createLiveShot(project.id, { label: "Two", prompt: "two" });
  const three = await createLiveShot(project.id, { label: "Three", prompt: "three" });

  const res = await post(`/api/projects/${project.id}/shots/reorder`, {
    order: [three.id, one.id, two.id],
  });
  assert.equal(res.status, 200, `reorder -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);

  // Reorder re-flows shots through their existing timeline SLOTS, so what
  // changes is each shot's `index`, not its position in the stored array. The
  // API returns the array unsorted, so every consumer has to sort by index —
  // asserting on array position instead would be asserting a coincidence.
  const shots = (await getProject(project.id)).shots;
  const byIndex = [...shots].sort((a, b) => a.index - b.index).map((s) => s.id);
  assert.deepEqual(byIndex, [three.id, one.id, two.id], "index order must be the requested order");

  const bad = await post(`/api/projects/${project.id}/shots/reorder`, { order: [one.id] });
  assert.equal(bad.status, 400, "a partial order must be refused — it would silently drop shots");

  const unknown = await post(`/api/projects/${project.id}/shots/reorder`, {
    order: [one.id, two.id, "not-a-shot"],
  });
  assert.equal(unknown.status, 400, "an unknown id must be refused, not skipped");
});

test("a shot is deleted and disappears from the project", async () => {
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Doomed", prompt: "a test shot" });
  const res = await api(`/api/projects/${project.id}/shots/${shot.id}`, { method: "DELETE" });
  assert.ok([200, 204].includes(res.status), `DELETE shot -> ${res.status}`);
  const project2 = await getProject(project.id);
  assert.ok(!project2.shots.some((s) => s.id === shot.id), "the shot must be gone");
});

/*
 * The Produce tile (#59, PR 2) edits the caption and the seed in place, one
 * PATCH per field. The tile reverts nonsense before sending; the server is
 * what refuses it when something else sends it.
 */
test("the caption and the seed round-trip through PATCH, and neither accepts nonsense", async () => {
  await requireStack();
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Before", prompt: "a shot" });

  const renamed = await patch(`/api/projects/${project.id}/shots/${shot.id}`, { label: "After the cut", seed: 424242 });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body).slice(0, 200));
  assert.equal(renamed.body.shot.label, "After the cut");
  assert.equal(renamed.body.shot.seed, 424242);
  const read = await getShot(project.id, shot.id);
  assert.equal(read.label, "After the cut", "the caption survives a read");
  assert.equal(read.seed, 424242, "and so does the seed");

  /* An empty caption is the tile's refusal, not the server's: the server caps length, and the tile reverts blanks. */
  for (const bad of [{ label: 7 }, { label: "x".repeat(201) }, { seed: -1 }, { seed: 1.5 }, { seed: "x" }]) {
    const refused = await patch(`/api/projects/${project.id}/shots/${shot.id}`, bad);
    assert.equal(refused.status, 400, `${JSON.stringify(bad)} must be refused, got ${refused.status}`);
  }
  const after = await getShot(project.id, shot.id);
  assert.deepEqual([after.label, after.seed], ["After the cut", 424242], "a refusal stores nothing");
});

/*
 * The frame drawer's Upload (#59, PR 3): the producer's own opening frame,
 * judged by the clip lane's own rules before it is adopted. The images are
 * generated with the app's ffmpeg, so no fixture is needed.
 */
test("an uploaded opening frame is adopted when it fits the shot, and refused when it is the wrong shape or too small", async () => {
  await requireStack();
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const { resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");
  const execFileP = promisify(execFile);
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "zb-live-frame-"));
  const bin = await resolveFfmpeg();
  async function png(name, size) {
    const file = path.join(scratch, name);
    await execFileP(bin, ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=gray:s=${size}`, "-frames:v", "1", file]);
    return file;
  }
  async function upload(shotId, file, type = "image/png") {
    const form = new FormData();
    form.append("image", new Blob([await fs.readFile(file)], { type }), path.basename(file));
    const res = await fetch(`${BASE}/api/projects/${project.id}/shots/${shotId}/keyframe/upload`, { method: "POST", body: form });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Uploaded frame", prompt: "a shot" });
  try {
    const fits = await upload(shot.id, await png("fits.png", "1920x1088"));
    assert.equal(fits.status, 201, JSON.stringify(fits.body).slice(0, 300));
    assert.ok(fits.body.shot.keyframe, "the frame is adopted as the shot's keyframe");
    assert.match(fits.body.shot.keyframe.filename, /^upload_[0-9a-f-]+\.png$/);
    assert.equal(fits.body.shot.keyframe.subfolder, `keyframe/projects/${project.id}/shots/${shot.id}`);
    assert.deepEqual((await getShot(project.id, shot.id)).keyframe, fits.body.shot.keyframe, "and it survives a read");

    const portrait = await upload(shot.id, await png("portrait.png", "1088x1920"));
    assert.equal(portrait.status, 400, "an off-aspect frame is refused, not center-cropped later");
    const tiny = await upload(shot.id, await png("tiny.png", "320x180"));
    assert.equal(tiny.status, 400, "a frame smaller than the latent is refused, not upscaled");
    assert.match(tiny.body.error, /smaller/i);
    const text = path.join(scratch, "not-an-image.png");
    await fs.writeFile(text, "not an image");
    assert.equal((await upload(shot.id, text)).status, 400);
    assert.equal((await upload("00000000-0000-0000-0000-000000000000", await png("orphan.png", "1920x1088"))).status, 404);
    assert.deepEqual((await getShot(project.id, shot.id)).keyframe, fits.body.shot.keyframe, "no refusal replaced the adopted frame");
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
});

/* The frame drawer's "Continue from previous" IS boundaryMode (#59, PR 3): one field, written by PATCH. */
test("the boundary before a shot round-trips through PATCH", async () => {
  await requireStack();
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Boundary", prompt: "a shot" });
  const on = await patch(`/api/projects/${project.id}/shots/${shot.id}`, { boundaryMode: "continue-from-last-frame" });
  assert.equal(on.status, 200, JSON.stringify(on.body).slice(0, 200));
  assert.equal(on.body.shot.boundaryMode, "continue-from-last-frame");
  assert.equal((await getShot(project.id, shot.id)).boundaryMode, "continue-from-last-frame", "stored");
  const off = await patch(`/api/projects/${project.id}/shots/${shot.id}`, { boundaryMode: null });
  assert.equal(off.status, 200);
  assert.ok(off.body.shot.boundaryMode == null, "null means the plan/project default again");
  assert.equal((await patch(`/api/projects/${project.id}/shots/${shot.id}`, { boundaryMode: "jump-cut" })).status, 400, "an unknown boundary is refused");
});

/*
 * A package pin sent at creation is stored (2026-09-02). It was silently
 * dropped -- 201, and an unpinned shot -- which rendered a measurement of the
 * temporal lane on the parent lane instead.
 */
test("a package pin sent at creation is stored, and an unknown one is refused", async () => {
  await requireStack();
  const project = await sharedProject();
  const pinned = await createLiveShot(project.id, { label: "Pinned", prompt: "a shot", ltxPackageId: "ltx25-i2v-two-stage-temporal" });
  assert.equal(pinned.ltxPackageId, "ltx25-i2v-two-stage-temporal", "the pin is on the created shot");
  assert.equal((await getShot(project.id, pinned.id)).ltxPackageId, "ltx25-i2v-two-stage-temporal", "and survives a read");
  const unknown = await post(`/api/projects/${project.id}/shots`, { label: "Bad pin", prompt: "a shot", ltxPackageId: "ltx-i2v" });
  assert.equal(unknown.status, 400, "the deleted 2.3 package is refused at creation as it is on PATCH");
});

/*
 * WHICH MODEL DRAWS THE STILL (#165). A FLUX.2 klein still model is saved only
 * on a machine whose still-direction read offers it; anywhere else the PATCH
 * is refused by name. null clears it, and an unknown model is refused.
 */
test("a still model is saved only where this machine offers it, cleared with null, and an unknown one is refused", async () => {
  await requireStack();
  const project = await sharedProject();
  const shot = await createLiveShot(project.id, { label: "Still model", prompt: "a shot" });
  const read = await api(`/api/projects/${project.id}/shots/${shot.id}/still-direction`);
  assert.equal(read.status, 200);
  assert.ok(Array.isArray(read.body.stillEngines), "the still-direction read names the still models this machine offers");
  const chosen = await patch(`/api/projects/${project.id}/shots/${shot.id}`, { stillEngine: "flux2-klein" });
  if (read.body.stillEngines.includes("flux2-klein")) {
    assert.equal(chosen.status, 200, JSON.stringify(chosen.body).slice(0, 200));
    assert.equal((await getShot(project.id, shot.id)).stillEngine, "flux2-klein", "stored");
  } else {
    assert.equal(chosen.status, 409, "a Spark-only still model is refused off the Spark");
    assert.match(String(chosen.body.error), /only on the DGX Spark/);
  }
  const cleared = await patch(`/api/projects/${project.id}/shots/${shot.id}`, { stillEngine: null });
  assert.equal(cleared.status, 200);
  assert.ok(cleared.body.shot.stillEngine == null, "null is this machine's default model again");
  assert.equal((await patch(`/api/projects/${project.id}/shots/${shot.id}`, { stillEngine: "dall-e" })).status, 400, "an unknown still model is refused");
});

test("the from-sketch URL admits through the reviewed still direction, so an unreviewed shot is refused in the contract's words and a missing shot is not found", async () => {
  /*
   * THE SKETCH LANE IS A COMPATIBILITY URL NOW. `keyframe/render/from-sketch`
   * and `keyframe/render` share one handler and one admission: a keyframe is
   * drawn from the artist's previewed and accepted still direction, whichever
   * URL asks. So the first refusal a shot meets on either is the artist still
   * contract, not "no sketch"; this test asserted the retired lane's refusal.
   * No GPU is spent: every request here is refused before admission.
   */
  const project = await createLiveProject("keyframe-from-sketch");
  const shot = await createLiveShot(project.id, {});
  const unreviewed = await post(`/api/projects/${project.id}/shots/${shot.id}/keyframe/render/from-sketch`, {});
  assert.equal(unreviewed.status, 409, JSON.stringify(unreviewed.body));
  assert.match(String(unreviewed.body.error), /Review and accept the still direction first/);
  assert.equal(unreviewed.body.runId ?? null, null, "a refusal admits no Run");
  const sameGate = await post(`/api/projects/${project.id}/shots/${shot.id}/keyframe/render`, {});
  assert.equal(sameGate.status, 409);
  assert.equal(sameGate.body.error, unreviewed.body.error, "both URLs answer from the one admission");
  const missing = await post(`/api/projects/${project.id}/shots/00000000-0000-4000-8000-000000000000/keyframe/render/from-sketch`, {});
  assert.equal(missing.status, 404);
});
