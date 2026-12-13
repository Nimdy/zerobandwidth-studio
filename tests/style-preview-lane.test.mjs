/**
 * THE STYLE PREVIEW LANE (#81).
 *
 * The playground could compose a prompt and not render it, so a producer
 * judged a style by reading tags -- which is the one thing 43 measured renders
 * say cannot be done: "In the style of Arcane by Fortiche" alone returned a
 * photograph indistinguishable from no style at all, while reading as entirely
 * authoritative.
 *
 * These hold the Recipe's identity, which is the part that is expensive to get
 * wrong: a receipt that describes a picture nobody made is worse than no
 * receipt, because it is believed.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "style-preview-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

/* Every dynamic import at the top, before the first registration -- a
 * top-level await after one lets the runner start tests while the module is
 * still evaluating, and the file's `after()` then deletes its own sandbox. */
const C = await import("@/lib/projects/style-preview-workflow-package-contract");
const store = await import("@/lib/projects/style-store");
const STYLE = await import("@/lib/projects/style-input");
const DEMO = await import("@/lib/projects/style-demo-server");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const styled = await store.createStyle({
  name: "Techwear", tags: ["Techwear", "Utility"], styleTags: ["soft box light"], note: "",
});
const source = store.stylePreviewSourceSnapshot(styled);
const payload = C.createStylePreviewPayload({
  source, intent: { seed: 77001 }, generatedSeed: 1,
});
const bound = (id) => payload.bindings.find((binding) => binding.slotId === id)?.value;

test("a style preview payload binds the prompt its digest covers", () => {
  /*
   * THE CHECK THE WHOLE RECIPE TURNS ON. The digest covers the STYLE and the
   * intent carries the SCENE; the binding is what ComfyUI actually renders. If
   * the bound prompt can differ from what those two compose to, the receipt
   * describes a picture that was never made and every recovery matches the
   * wrong image. Nothing else in the contract matters if this is missing.
   */
  assert.equal(bound("prompt"), store.stylePreviewPrompt(styled));
  assert.equal(payload.resource.sourceSha256, store.stylePreviewSourceSha256(source));
  assert.throws(
    () => C.assertStylePreviewPayload({
      ...payload,
      bindings: payload.bindings.map((binding) =>
        binding.slotId === "prompt" ? { ...binding, value: "something else" } : binding),
    }),
    /not what this style and subject compose to/,
  );
});

test("the composed prompt carries both tag lists and, by DEFAULT, the reference scene", () => {
  assert.match(bound("prompt"), /Techwear, Utility/);
  assert.match(bound("prompt"), /soft box light/);
  /*
   * The reference scene is what a producer gets when they have not said
   * otherwise, so an unspecified preview sits beside the 19 shipped proofs
   * honestly. It is a DEFAULT, not a fixture -- it was hardcoded for one
   * revision and the owner's first words on using the page were "I should be
   * able to generate all types of worlds".
   */
  assert.match(bound("prompt"), /rain-wet alley at night/);
});

test("A CUSTOM SCENE REACHES THE RENDER, and is not the style diverging", () => {
  const custom = C.createStylePreviewPayload({
    source,
    intent: {
      seed: 77001,
      subject: { design: "An orbital docking ring at night, neon along the hull." },
    },
    generatedSeed: 1,
  });
  const prompt = custom.bindings.find((binding) => binding.slotId === "prompt").value;
  assert.match(prompt, /orbital docking ring/);
  assert.doesNotMatch(prompt, /rain-wet alley/, "the producer's scene replaces the default");
  /* The framing was not given, so it falls back PER FIELD -- "this scene, framed
   * the usual way" is a real thing to mean, and an all-or-nothing fallback
   * would silently discard half of what they said. */
  assert.match(prompt, /medium wide shot/);

  /*
   * AND THE DIGEST DOES NOT MOVE. This is the property that makes exploring
   * possible at all: the snapshot is the STYLE, so choosing a different world
   * is not the style changing, and a Run drawing one is not `diverged`.
   */
  assert.equal(custom.resource.sourceSha256, payload.resource.sourceSha256);
});

test("a payload whose digest does not cover its snapshot is refused", () => {
  /*
   * The guard that catches the SUBJECT LEAKING INTO THE STYLE'S IDENTITY.
   *
   * Break-tested by making `createStylePreviewPayload` fold the scene into the
   * digest: the refusal fires at construction, before any Run exists, with
   * "The style preview source digest does not match its snapshot." That is the
   * failure mode worth guarding -- a digest that covered the scene would report
   * every custom world as the style having changed, and `diverged` would
   * silently become the normal outcome of exploring.
   */
  assert.throws(
    () => C.assertStylePreviewPayload({
      ...payload,
      resource: { ...payload.resource, sourceSha256: "0".repeat(64) },
    }),
    /source digest does not match its snapshot/,
  );
});

test("the raster is PINNED, so two styles stay comparable", () => {
  assert.equal(bound("width"), C.STYLE_PREVIEW_WIDTH);
  assert.equal(bound("height"), C.STYLE_PREVIEW_HEIGHT);
  assert.throws(
    () => C.assertStylePreviewPayload({
      ...payload,
      bindings: payload.bindings.map((binding) =>
        binding.slotId === "width" ? { ...binding, value: 1024 } : binding),
    }),
    /pinned to 1344x768/,
  );
});

test("the request accepts a seed and a subject, and refuses everything else", () => {
  assert.deepEqual(C.parseStylePreviewRequest('{"seed":42}'), { seed: 42, subject: null });
  assert.deepEqual(C.parseStylePreviewRequest(""), { seed: null, subject: null });
  assert.deepEqual(
    C.parseStylePreviewRequest('{"design":"a desert motel roof"}'),
    { seed: null, subject: { target: undefined, design: "a desert motel roof" } },
  );
  /*
   * An unknown key is REFUSED rather than ignored: a client sending `width`
   * expecting it to be honoured would get a silently different render than it
   * asked for. The RASTER is the part that stays pinned, because two renders of
   * one subject at two sizes are not comparable either.
   */
  assert.throws(() => C.parseStylePreviewRequest('{"width":512}'), /Unexpected: width/);
  assert.throws(() => C.parseStylePreviewRequest('{"seed":-1}'), /whole number/);
  assert.throws(
    () => C.parseStylePreviewRequest(JSON.stringify({ design: "x".repeat(5000) })),
    /the limit is/,
  );
});

test("the output prefix belongs to the style, and refuses an unsafe id", () => {
  assert.equal(bound("outputPrefix"), `style-library/${styled.id}`);
  assert.throws(() => C.stylePreviewOutputPrefix("../escape"), /not safe/);
});

test("EDITING THE TAGS DIVERGES an in-flight Run", async () => {
  /*
   * The producer edits while the GPU is drawing the old words. Without the
   * compare-and-swap the old picture is filed under the new tags -- which is
   * exactly the stale-proof failure `styleProofIsStale` exists to REPORT,
   * arriving through the writer where it cannot be reported at all.
   */
  const claim = await store.claimStylePreview(styled.id, "run-1", payload.resource.sourceSha256);
  assert.equal(claim.outcome, "claimed");

  await store.updateStyle(styled.id, { name: "Techwear", tags: ["Gouache"], styleTags: ["brush marks"], note: "" });
  const adopt = await store.adoptStylePreview(
    styled.id, "run-1", payload.resource.sourceSha256,
    {
      ref: { filename: "x.png", subfolder: "", type: "output" },
      prompt: bound("prompt"),
      seed: 77001,
      subject: STYLE.STYLE_REFERENCE_SUBJECT,
    },
  );
  assert.equal(adopt.outcome, "diverged");
  assert.equal((await store.getStyle(styled.id)).previews.length, 0);
});

test("adoption APPENDS, so a render passed over is still there later", async () => {
  const entry = await store.createStyle({
    name: "Gouache", tags: ["Gouache"], styleTags: ["brush marks"], note: "",
  });
  const sha = store.stylePreviewSourceSha256(store.stylePreviewSourceSnapshot(entry));
  const ref = (name) => ({ filename: name, subfolder: "", type: "output" });

  for (const [runId, name] of [["run-a", "a.png"], ["run-b", "b.png"]]) {
    assert.equal((await store.claimStylePreview(entry.id, runId, sha)).outcome, "claimed");
    const adopted = await store.adoptStylePreview(
      entry.id, runId, sha,
      { ref: ref(name), prompt: "p", seed: 1, subject: STYLE.STYLE_REFERENCE_SUBJECT },
    );
    assert.equal(adopted.outcome, "adopted");
  }

  const after = await store.getStyle(entry.id);
  assert.equal(after.previews.length, 2, "the first render must survive the second");
  assert.deepEqual(after.previews.map((preview) => preview.ref.filename), ["b.png", "a.png"]);
  assert.equal(after.previewRunId, null, "the slot is released so the next Run can claim it");
});

test("a second Run cannot claim a style another Run holds", async () => {
  const entry = await store.createStyle({
    name: "Held", tags: ["Ink"], styleTags: ["hatching"], note: "",
  });
  const sha = store.stylePreviewSourceSha256(store.stylePreviewSourceSnapshot(entry));
  assert.equal((await store.claimStylePreview(entry.id, "first", sha)).outcome, "claimed");
  assert.equal((await store.claimStylePreview(entry.id, "second", sha)).outcome, "busy");
  /* And the holder re-claiming is idempotent rather than a conflict. */
  assert.equal((await store.claimStylePreview(entry.id, "first", sha)).outcome, "already-owned");
});

test("a remembered render records the scene it was drawn in", async () => {
  /*
   * Without this the strip of remembered renders is a lie by omission: four
   * pictures of four different worlds, presented as four takes on one style.
   * The surface can only warn about an incomparable pair if the pair says what
   * it was.
   */
  const entry = await store.createStyle({
    name: "Recorded", tags: ["Ink"], styleTags: ["hatching"], note: "",
  });
  const sha = store.stylePreviewSourceSha256(store.stylePreviewSourceSnapshot(entry));
  await store.claimStylePreview(entry.id, "run-x", sha);
  await store.adoptStylePreview(entry.id, "run-x", sha, {
    ref: { filename: "x.png", subfolder: "", type: "output" },
    prompt: "p",
    seed: 5,
    subject: { target: "close on the hands", design: "a workshop bench under one lamp" },
  });

  const [preview] = (await store.getStyle(entry.id)).previews;
  assert.equal(preview.subject.design, "a workshop bench under one lamp");
  assert.equal(
    STYLE.styleSubjectIsReference(preview.subject), false,
    "and it must be recognisable as NOT the reference scene",
  );
});

test("A COMPOSED IMAGE PROMPT IS REFUSED AS MOTION TEXT", async () => {
  /*
   * `resolvedLtxMotionPrompt` falls back to `Shot.prompt` when the motion text
   * is empty. That is correct while the field holds prose, and a disaster when
   * it holds the style library's four-section format: it is addressed to the
   * STILL lane, it names no action, and the clip's joint-audio graph reads
   * whatever it is handed OUT LOUD.
   *
   * Not hypothetical. This repo records nine shots rendered from the keyframe
   * prompt, found by a producer LISTENING to the result. The style demo lane
   * stored a composed prompt in that exact field until 2026-09-01, which put it
   * one empty field away from repeating it.
   */
  const policy = await import("@/lib/projects/motion-prompt-policy");

  const composed = "[Tags]: Technical Pen, Blueprint\n[Target]: dead-center\n[Design]: a canyon";
  assert.equal(policy.motionPromptIsComposedImagePrompt(composed), true);
  assert.match(policy.motionPromptRefusal(composed) ?? "", /reads them aloud|read them aloud|aloud/i);

  /* Each label alone is enough: a prompt is not less dangerous for being partial. */
  for (const label of ["[Tags]:", "[Target]:", "[Design]:", "[Style]:"]) {
    assert.equal(policy.motionPromptIsComposedImagePrompt(`${label} something`), true, label);
  }

  /*
   * AND ORDINARY PROSE MUST PASS, including prose that happens to use the
   * words. A guard that fires on "the tags flutter on the fence" would train a
   * producer to work around it, which is worse than not having it.
   */
  for (const fine of [
    "The camera holds. Rain moves. Light flickers in the tube.",
    "The tags flutter on the fence as the wind rises.",
    "A slow drift forward; the style stays consistent from first frame to last.",
    "She turns her head. Steam drifts. [not a label] stays put.",
  ]) {
    assert.equal(policy.motionPromptIsComposedImagePrompt(fine), false, fine);
    assert.equal(policy.motionPromptRefusal(fine), null, fine);
  }
});

test("the demo lane's default motion text is prose, not a composed prompt", async () => {
  /*
   * The belt to the guard's braces, and narrower than it looks: this checks the
   * default motion HELPER, not what `demoShot` stores, because storing needs a
   * live project. What actually defends the stored field is the admission
   * refusal above -- if a tag prompt ever lands there AND motion is empty, the
   * clip lane refuses rather than narrating it.
   */
  const server = await import("@/lib/projects/style-demo-server");
  const motion = server.defaultStyleDemoMotion({ name: "Gouache" });
  assert.ok(motion.length > 0);
  const policy = await import("@/lib/projects/motion-prompt-policy");
  assert.equal(policy.motionPromptIsComposedImagePrompt(motion), false);
  /* It must describe MOVEMENT, not a picture. */
  assert.match(motion, /drift|move|hold|light|particle/i);
});

const REF = { filename: "a_00001_.png", subfolder: "style-library", type: "output" };
const shipped = { shipped: "style-examples/gouache.jpg" };
const identity = { sha256: "a".repeat(64), byteLength: 123 };

async function reviewWith(style, openingId = "proof") {
  return DEMO.previewStyleDemo(style.id, { openingId, motionPrompt: "The performer turns once." }, {
    getStyle: async () => style, findProject: async () => null, identify: async () => identity,
  });
}

test("a demo animates its explicitly reviewed proof even beside an unchosen preview", async () => {
  const { review } = await reviewWith({ ...styled,
    previews: [{ runId: "newer", ref: REF, seed: 77001 }], proof: shipped, proofSeed: 1234 });
  assert.deepEqual(review.asset, shipped);
  assert.equal(review.seed, 1234);
});

test("an explicitly chosen preview carries its own image and seed", async () => {
  const { review } = await reviewWith({ ...styled,
    previews: [{ runId: "newer", ref: REF, seed: 77001 }], proof: shipped, proofSeed: 1234 }, "preview:newer");
  assert.deepEqual(review.asset, REF);
  assert.equal(review.seed, 77001);
});

test("an entry with no selected picture refuses review rather than guessing", async () => {
  await assert.rejects(() => reviewWith({ ...styled, previews: [], proof: null }), /no longer available/);
});

test("a proof without a historical seed discloses its concrete seed in review", async () => {
  const { review } = await reviewWith({ ...styled, previews: [], proof: shipped, proofSeed: null });
  assert.equal(review.seed, C.STYLE_PREVIEW_REFERENCE_SEED);
});

const JOBS = await import("@/lib/projects/gpu-job-store");
const PROJECTS = await import("@/lib/projects/store");

test("the demo guard reads the job ledger even while its historical Shot appears idle", async () => {
  const project = await PROJECTS.createProject({ name: DEMO.STYLE_DEMO_PROJECT_NAME });
  const shot = await PROJECTS.addShot(project.id, { label: styled.name, prompt: "a still" });
  JOBS.createRenderStageJob({ projectId: project.id, shotId: shot.id, stage: "clip" });
  const idle = (await PROJECTS.getProject(project.id)).shots.find(s => s.id === shot.id);
  assert.equal(idle.promptId ?? null, null);
  assert.notEqual(idle.status, "queued");
  await store.attachStyleProof(styled.id, { ref: REF, prompt: "A reviewed image.", seed: 77001 });
  const deps = { identify: async () => identity };
  const { review } = await DEMO.previewStyleDemo(styled.id,
    { openingId: "proof", motionPrompt: "The performer turns once." }, deps);
  await assert.rejects(() => DEMO.admitReviewedStyleDemo(styled.id, review, deps),
    error => error instanceof DEMO.StyleDemoError && error.status === 409
      && error.message === DEMO.STYLE_DEMO_BUSY_MESSAGE);
});
