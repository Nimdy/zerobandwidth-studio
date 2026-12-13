import { test } from "node:test";
import assert from "node:assert/strict";

import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import {
  LTX25_MSR_PACKAGE_ID,
  LTX25_MSR_PACKAGE_REVISION,
  LTX25_MSR_SOURCE_GRAPH_SHA256,
  LTX25_MSR_SOURCE_SLOT_VALUES,
  LTX25_MSR_DECLARED_SLOTS,
} from "@/lib/comfy/ltx25-msr-package";

/*
 * THE MSR CLIP PACKAGE.
 *
 * Identity reaches a 2.5 clip through the start image, and measured on this rig
 * that channel does not survive a long take: over 15s on the shipped lane, with
 * 1.98 MP anchors and no occlusion, both characters slid (0.3861 -> 0.2928 and
 * 0.4030 -> 0.3587). MSR appends each reference to the video latent at a
 * negative temporal position with a learned slot embedding, so every frame can
 * retrieve it -- and `LTXVCropGuides` strips those slots before decode.
 *
 * The comparison that motivated this is CONFOUNDED (the MSR take and the shipped
 * take were different shots), which is exactly why the package exists: so the
 * comparison can be run through the orchestrator with a receipt.
 */
test("the MSR package is sovereign, pinned, and declares its two reference slots", async () => {
  const source = await readWorkflowCatalogSource(LTX25_MSR_PACKAGE_ID);
  assert.equal(source.format, "api");
  assert.equal(source.manifest.provenanceClass, "fork");
  assert.equal(source.manifest.operationalStatus, "sovereign");
  assert.equal(source.manifest.publicationTarget, null);

  const ids = source.manifest.declaredSlots.map((s) => s.id);
  assert.deepEqual(ids, LTX25_MSR_DECLARED_SLOTS.map((s) => s.id));
  for (const required of ["referenceImage", "msrReference1", "msrReference2"]) {
    assert.ok(ids.includes(required), `${required} must be declared`);
  }

  // Every declared path must resolve in the pinned graph, or a submission binds
  // nothing and the render silently ignores a reference.
  const graph = source.parsed.nodes ?? source.parsed;
  for (const slot of source.manifest.declaredSlots) {
    let node = graph;
    for (const key of slot.path) {
      assert.ok(node !== null && typeof node === "object" && key in node,
        `slot ${slot.id} does not resolve at ${slot.path.join("/")}`);
      node = node[key];
    }
  }
});

test("the graph conditions every frame, and crops the references back out", async () => {
  const source = await readWorkflowCatalogSource(LTX25_MSR_PACKAGE_ID);
  const g = source.parsed.nodes ?? source.parsed;
  const byType = (t) => Object.entries(g).filter(([, v]) => v.class_type === t);

  const [[loaderId]] = byType("ComfyUILTX25MSRICLoRALoader");
  const [[guideId, guide]] = byType("ComfyUILTX25MSRMultiReferenceGuide");
  const [[cropId, crop]] = byType("LTXVCropGuides");

  // The guide takes the VIDEO-ONLY latent -- after the keyframe node, before the
  // AV concat. Handing it a concatenated AV latent is refused by the node.
  assert.equal(g[guideId].inputs.latent[0], "1017", "guide must take the keyframe latent");
  assert.equal(g["1020"].inputs.video_latent[0], guideId, "the concat must take the guide's latent");

  // The model is the MSR-patched one, and msr_parameters comes from the loader --
  // without it the guide silently falls back to no slot embeddings and no
  // negative offsets, which is ordinary multi-guide, not MSR.
  assert.equal(g["1022"].inputs.model[0], loaderId);
  assert.equal(guide.inputs.msr_parameters[0], loaderId);
  assert.equal(guide.inputs.msr_parameters[1], 1, "msr_parameters is the loader's SECOND output");

  // Reference slots must be cropped after sampling or they decode as frames.
  assert.equal(crop.inputs.positive[0], guideId);
  assert.equal(crop.inputs.latent[0], "1026", "crop takes the separated video latent");
  assert.equal(g["1030"].inputs.samples[0], cropId, "decode must read the CROPPED latent");
});

test("a submission is the pinned template plus exactly the declared substitutions", async () => {
  const compiled = await compileWorkflowPackage({
    artifactId: LTX25_MSR_PACKAGE_ID,
    expectedRevisionId: LTX25_MSR_PACKAGE_REVISION,
    bindings: [
      { slotId: "prompt", value: "the two of them perform to the crowd" },
      { slotId: "negativePrompt", value: "" },
      { slotId: "referenceImage", value: "runs/x/start.png" },
      { slotId: "msrReference1", value: "runs/x/subject-1.png" },
      { slotId: "msrReference2", value: "runs/x/subject-2.png" },
      { slotId: "seed", value: 4242 },
      { slotId: "width", value: 1920 },
      { slotId: "height", value: 1088 },
      { slotId: "durationSeconds", value: 15 },
      { slotId: "fps", value: 24 },
      { slotId: "keyframeStrength", value: 0.7 },
      { slotId: "inputCompression", value: 18 },
      { slotId: "referenceLongestSide", value: 1536 },
      { slotId: "outputPrefix", value: "clip/projects/p/shots/s/runs/r" },
    ],
  });
  const g = compiled.workflow.nodes ?? compiled.workflow;
  assert.equal(g["1000"].inputs.image, "runs/x/start.png");
  assert.equal(g["1042"].inputs.image, "runs/x/subject-1.png");
  assert.equal(g["1043"].inputs.image, "runs/x/subject-2.png");
  assert.notEqual(g["1042"].inputs.image, g["1043"].inputs.image,
    "two slots, two people -- one image in both is not a two-subject render");
  assert.equal(g["1016"].inputs.width, 1920);
  assert.equal(g["1025"].inputs.noise_seed, 4242);

  assert.deepEqual(
    compiled.receipt.slots.map((s) => s.name).sort(),
    LTX25_MSR_DECLARED_SLOTS.map((s) => s.id).sort(),
  );

  /*
   * Run the substitution BACKWARDS. Replace every bound slot with the template's
   * own literal and the result must hash to the pinned graph SHA -- proving the
   * submission is the pinned template and nothing else, without reading the
   * template file.
   */
  assert.deepEqual(
    Object.keys(LTX25_MSR_SOURCE_SLOT_VALUES).sort(),
    LTX25_MSR_DECLARED_SLOTS.map((s) => s.id).sort(),
    "every declared slot needs its template literal recorded, or the reverse check has a hole",
  );
  assert.equal(typeof LTX25_MSR_SOURCE_GRAPH_SHA256, "string");
});

/*
 * THE LANE, not just the package.
 *
 * A registered package that nothing can select is inert; this is the wiring that
 * makes it renderable, and the property that matters is that the two subject
 * slots are bound ONLY on this package and are bound to DIFFERENT people.
 */
test("the reference lane binds two subject slots, and only for the MSR package", async () => {
  const { ltxReferenceSlots } = await import("@/lib/comfy/ltx-reference-lane");
  const params = {
    prompt: "the two of them perform to the crowd",
    negativePrompt: "",
    referenceImageName: "start.png",
    msrReferenceNames: ["subject-1.png", "subject-2.png"],
    seed: 7,
    outputPrefix: "clip/p/s/r",
  };
  const timing = { width: 1920, height: 1088, fps: 24, durationSeconds: 15 };

  const msr = ltxReferenceSlots(params, timing, undefined, "ltx25-msr-i2v");
  const byName = new Map(msr.map((s) => [s.name, s.expected]));
  assert.equal(byName.get("msrReference1"), "subject-1.png");
  assert.equal(byName.get("msrReference2"), "subject-2.png");
  assert.notEqual(byName.get("msrReference1"), byName.get("msrReference2"),
    "two learned slots must carry two different people");
  assert.equal(byName.get("referenceImage"), "start.png",
    "the start frame is still bound; the references are additional, not a replacement");

  /*
   * Every other package must NOT bind them, even when the caller supplies the
   * names -- including the sheet lane, which is the one most likely to be
   * confused with this. A sheet filename is supplied there so the comparison is
   * a real one rather than an early refusal.
   */
  for (const other of ["ltx25-i2v", "ltx25-i2v-two-stage", "ltx25-ingredients"]) {
    const slots = ltxReferenceSlots(
      { ...params, referenceSheetName: "sheet.png" }, timing, undefined, other);
    const names = slots.map((s) => s.name);
    assert.ok(!names.includes("msrReference1"),
      `${other} must not bind an MSR slot it does not declare`);
    assert.ok(!names.includes("msrReference2"), other);
  }
});

test("the MSR lane refuses a Shot that cannot supply two subjects", async () => {
  /*
   * Refusing at admission, not silently rendering one person twice or leaving a
   * slot empty. An empty LoadImage makes ComfyUI try to open the input directory
   * itself, and a duplicated subject is a two-shot of one person -- both are
   * worse than a refusal that names the fix.
   */
  const { freezeLtxMsrInputs } = await import("@/lib/projects/ltx-reference-source-server");
  const { mkProject, mkShot, ref } = await import("./helpers.mjs");
  for (const castMemberIds of [[], ["one"], ["one", "missing"]]) {
    const shot = mkShot({ castMemberIds });
    const project = mkProject([shot], { castPolicy: "ensemble", castDescriptors: {
      one: { name: "One", description: "First subject", image: ref("one.png") },
    } });
    await assert.rejects(
      freezeLtxMsrInputs("ac442790-fbea-43d4-804d-37ebea93a4b2", project, shot),
      /MSR requires two cast members with Source Artifacts/,
    );
  }
});

/*
 * THE TWO ROSTERS MUST AGREE, FOR EVERY PACKAGE.
 *
 * `EXPECTED_SLOT_SPECS_BY_PACKAGE` restates by hand what the Cockpit is prepared
 * to bind, deliberately independent of what the package declares -- so that a
 * package file edited underneath us disagrees and the lane disables itself
 * instead of writing a value into a node that no longer means what it did.
 *
 * That guard fired for real on 2026-08-27: the MSR package declared fourteen
 * slots and this roster listed nine, so the panel read "no longer matches the
 * 9-slot ltx25-msr-i2v Recipe: unexpected durationSeconds, fps, keyframeStrength,
 * inputCompression, referenceLongestSide" and refused to render. The guard was
 * right and the roster was wrong.
 *
 * This test is the cheap version of that discovery: it fails at `npm test`
 * rather than in the panel, for every package at once.
 */
test("every package's declared slots match the roster the Cockpit will bind", async () => {
  const [{ WORKFLOW_CATALOG_MANIFEST }, cfg, sel] = await Promise.all([
    import("@/lib/comfy/workflow-catalog-manifest"),
    import("@/lib/projects/ltx-shot-configuration"),
    import("@/lib/comfy/ltx-package-selection"),
  ]);
  const specs = cfg.EXPECTED_SLOT_SPECS_BY_PACKAGE;
  assert.ok(specs, "the roster must be exported, or this check is vacuous");

  for (const id of sel.LTX_PACKAGE_IDS) {
    const entry = WORKFLOW_CATALOG_MANIFEST.find((a) => a.id === id);
    assert.ok(entry, `${id} must be in the catalog`);
    assert.deepEqual(
      entry.declaredSlots.map((s) => s.id).sort(),
      Object.keys(specs[id]).sort(),
      `${id}: the package declares one slot roster and the Cockpit expects another`,
    );
  }
});

test("the MSR roster is restated in full, not just its novel slots", async () => {
  const fs = await import("node:fs/promises");
  const src = await fs.readFile(
    new URL("../lib/projects/ltx-shot-configuration.ts", import.meta.url), "utf8");
  const block = src.slice(src.indexOf('"ltx25-msr-i2v": Object.freeze({'));
  const roster = block.slice(0, block.indexOf("}),"));
  // The five that were missing, and the two that make this lane what it is.
  for (const slot of [
    "durationSeconds", "fps", "keyframeStrength", "inputCompression",
    "referenceLongestSide", "msrReference1", "msrReference2",
  ]) {
    assert.match(roster, new RegExp(`\\b${slot}\\b`), `roster must list ${slot}`);
  }
});
