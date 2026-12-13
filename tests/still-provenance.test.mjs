/**
 * WHAT DREW THIS STILL (2026-09-17).
 *
 * The panel's "Model that draws the still" selector is a choice about the NEXT
 * render. Nothing said what drew the one on screen. Measured that day: a shot
 * displayed a still drawn by `qwen-image-edit-2511-project-keyframe` while its
 * `stillEngine` field was null — an empty selector beside a real picture, with
 * no relationship between them. The evidence was in the keyframe Run's receipt
 * the whole time.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  stillPackageIdFromReceipt,
  stillPackageLabel,
  stillProvenance,
} from "@/lib/projects/still-provenance";

/** The real shape, trimmed from receipt 108f26a8 on 2026-09-17. */
const RECEIPT = {
  history: [
    { eventKey: "initial:run", payload: { seed: 424242 } },
    {
      eventKey: "initial:workflow-package",
      payload: {
        packageId: "qwen-image-edit-2511-project-keyframe",
        modelManifest: { artifacts: [{ locator: "diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors" }] },
      },
    },
  ],
};

test("the package that actually ran is read out of the Run's own receipt", () => {
  assert.equal(stillPackageIdFromReceipt(RECEIPT), "qwen-image-edit-2511-project-keyframe");
  const found = stillProvenance("108f26a8", RECEIPT);
  assert.equal(found.packageId, "qwen-image-edit-2511-project-keyframe");
  assert.equal(found.label, "Qwen Image Edit 2511 · conditioned");
  assert.equal(found.runId, "108f26a8", "the caption links to the Run it read");
});

test("every still-producing package is named in the selector's own words", () => {
  for (const [id, expected] of [
    ["flux2-klein-4b-edit", "FLUX.2 klein 4B"],
    ["flux2-klein-base-4b-edit", "FLUX.2 klein base 4B"],
    ["z-image-turbo", "Z-Image Turbo"],
    ["z-image-base", "Z-Image base"],
  ]) assert.equal(stillPackageLabel(id), expected);
});

test("every package a still model can draw with has a name (2026-09-28: klein base words-only and three-reference were raw ids)", async () => {
  const { STILL_ENGINES } = await import("@/lib/projects/still-engine");
  const unnamed = STILL_ENGINES.flatMap((engine) => engine.packages).filter((id) => stillPackageLabel(id) === id);
  assert.deepEqual(unnamed, []);
});

test("a package with no name yet is shown as its id, never as 'unknown'", () => {
  /* Hiding an unnamed id would reintroduce exactly the blindness this removes. */
  assert.equal(stillPackageLabel("some-future-still-package"), "some-future-still-package");
  assert.equal(
    stillProvenance("r1", { history: [{ payload: { packageId: "some-future-still-package" } }] }).label,
    "some-future-still-package",
  );
});

test("a caption never throws and never invents a model", () => {
  for (const receipt of [null, undefined, {}, { history: null }, { history: [] }, { history: [{}] },
    { history: [{ payload: { packageId: "" } }] }, { history: [{ payload: {} }] }, "nonsense", 42]) {
    assert.equal(stillPackageIdFromReceipt(receipt), null, "no package id is honestly null");
    assert.equal(stillProvenance("r1", receipt), null, "and produces no caption at all");
  }
  /* No Run means no claim, even when a receipt is somehow present. */
  assert.equal(stillProvenance(null, RECEIPT), null);
  assert.equal(stillProvenance(undefined, RECEIPT), null);
});

test("the caption reports the package that RAN, not the selector's current value", () => {
  /*
   * The defect this exists for: the shot's `stillEngine` read null while a Qwen
   * package had drawn the picture. Nothing here reads a shot field, so the two
   * cannot drift again — the caption has exactly one source, the Run's receipt.
   */
  const source = stillProvenance("108f26a8", RECEIPT);
  assert.equal(source.packageId, "qwen-image-edit-2511-project-keyframe");
  assert.ok(!Object.hasOwn(source, "stillEngine"), "the selector is not part of the answer");
});

/**
 * AND IT HAS TO APPEAR UNDER THE PICTURE. A provenance nobody sees is the
 * blindness this was built to remove.
 */
test("the still panel captions the picture with the package that drew it", async (t) => {
  const { componentRuntime, renderedText, renderedNodes } = await import("./component-runtime.mjs");
  const { mkProject, mkShot, ref } = await import("./helpers.mjs");
  const shot = { ...mkShot({ keyframe: ref("still.png") }), keyframeRunId: "108f26a8", castMemberIds: [] };
  const project = mkProject([shot]);
  const projection = {
    project, shot, accepted: null, status: "unreviewed", reason: "Review first.", expected: "a".repeat(64),
    options: { identities: [], projectTreatment: "" },
    draft: { version: 1, composition: { source: "words", text: "A room" }, identities: [], subjectText: "", treatment: { mode: "custom", text: "" }, exactInstruction: "A room" },
  };
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = String(url);
    if (u.includes("/still-provenance")) {
      return Response.json({ provenance: { packageId: "qwen-image-edit-2511-project-keyframe", label: "Qwen Image Edit 2511 · conditioned", runId: "108f26a8" } });
    }
    if (u.includes("/still-legibility")) return Response.json({ shotId: shot.id, keyframeFilename: null, castCount: 0, legibility: null });
    return Response.json(projection);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/shot-creative-editor"] });
  t.after(() => runtime.dispose());
  const { ShotCreativeEditor } = await runtime.load("@/components/shot-creative-editor");
  const draw = () => runtime.render(ShotCreativeEditor, { project, shot, onProjectUpdated() {}, onShotUpdated() {} });
  draw();
  await runtime.flushEffects();
  const tree = draw();
  assert.equal(renderedNodes(tree, (n) => n.props?.["data-testid"] === "still-drawn-by").length, 1);
  assert.match(renderedText(tree), /Drawn by/);
  assert.match(renderedText(tree), /Qwen Image Edit 2511/, "the package that ran is named on screen");
});
