import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ACCEPTED_LTX_PACKAGE_IDS,
  acceptedLtxPackage,
  acceptedLtxRevisionId,
} from "@/lib/receipts/ltx-accepted-packages";
import { LTX25_I2V_SOURCE_SHA256 } from "@/lib/comfy/ltx25-i2v-package";

/**
 * The receipt gates used to be `packageId !== "ltx-i2v"`. The tempting widening
 * was to pass the package id in as a parameter — which is not a check at all,
 * since any render would then satisfy the rule simply by asking. A registry
 * keeps the property: more packages may run, none proves less.
 *
 * Each accepted graph keeps its own package and evidence identity. Reference-only
 * Ingredients intentionally reuses the historical Ingredients model manifest;
 * shared model bytes do not make their image-conditioning graphs equivalent.
 */

test("only registered packages are accepted", () => {
  assert.ok(acceptedLtxPackage("ltx25-i2v"));
  // An unregistered id must be refused, including the deleted 2.3 lane.
  assert.equal(acceptedLtxPackage("ltx-i2v"), null);
  assert.equal(acceptedLtxPackage("ltx-i2v-hq"), null);
  assert.equal(acceptedLtxPackage(""), null);
  assert.equal(acceptedLtxPackage(undefined), null);
  assert.ok(acceptedLtxPackage("ltx25-ingredients"));
  assert.ok(acceptedLtxPackage("ltx25-ingredients-reference-only"));
  assert.ok(acceptedLtxPackage("ltx25-i2v-two-stage"));
  assert.ok(acceptedLtxPackage("ltx25-i2v-two-stage-bf16"));
  assert.ok(acceptedLtxPackage("ltx25-i2v-cinemagraph"));
  assert.ok(acceptedLtxPackage("ltx25-i2v-speed"));
  assert.ok(acceptedLtxPackage("ltx25-i2v-bridge"));
  assert.ok(acceptedLtxPackage("ltx25-i2v-two-stage-temporal"));
  assert.ok(acceptedLtxPackage("ltx25-msr-i2v"));
  assert.ok(acceptedLtxPackage("ltx25-msr-two-stage"));
  assert.deepEqual(
    [...ACCEPTED_LTX_PACKAGE_IDS],
    [
      "ltx25-ingredients-reference-only",
      "ltx25-i2v",
      "ltx25-ingredients",
      "ltx25-i2v-two-stage",
      // The Slow Motion Control LoRA on the two-stage graph, its own epoch
      // (2026-09-21, DGX Spark). Registered here only after a real batch was
      // refused by the guarded receipt for the want of this entry.
      "ltx25-i2v-bridge",
      "ltx25-a2v",
      "ltx25-i2v-speed",
      // The shot lane with one trained adapter on both guiders, its own epoch (2026-11-20, #181 Phase 9, DGX Spark).
      "ltx25-i2v-two-stage-adapter",
      // The Cinemagraph LoRA on the single-stage graph, its own epoch (2026-09-14, DGX Spark).
      "ltx25-i2v-cinemagraph",
      "ltx25-i2v-two-stage-bf16",
      // The two-stage graph plus the temporal upsampler, its own epoch: a
      // sixth model and twice the decoded frames (#75, 2026-09-02).
      "ltx25-i2v-two-stage-temporal",
      // The two MSR lanes, each with its own epoch: a take conditioned on
      // references held in the latent for the whole shot is not evidence about
      // a lane that conditions frame 0 alone.
      "ltx25-msr-i2v",
      "ltx25-msr-two-stage",
      // The DGX Spark's CRF-12 master-encode revisions (2026-09-26), each its
      // own bytes and its own epoch: a CRF-12 take is not a CRF-23 take.
      "ltx25-i2v-two-stage-crf12",
      "ltx25-i2v-bridge-crf12",
      "ltx25-i2v-speed-crf12",
      "ltx25-a2v-crf12",
      "ltx25-i2v-cinemagraph-crf12",
      "ltx25-i2v-two-stage-temporal-crf12",
      // The trained-adapter shot lane's own CRF-12 revision (2026-11-20).
      "ltx25-i2v-two-stage-adapter-crf12",
    ],
  );
});

test("each package pins its own bytes and its own evidence epoch", () => {
  // Admitting a second package widens WHICH packages may run without weakening
  // WHAT each must prove. Two entries sharing a source hash or an epoch would
  // let one lane's take read as evidence about the other.
  const entries = ACCEPTED_LTX_PACKAGE_IDS.map((id) => acceptedLtxPackage(id));
  const distinct = (values) => new Set(values).size === values.length;
  assert.ok(distinct(entries.map((e) => e.rawSourceSha256)));
  assert.ok(distinct(entries.map((e) => e.sourceGraphSha256)));
  assert.ok(distinct(entries.map((e) => e.evidenceEpoch)));
  const referenceOnly = acceptedLtxPackage("ltx25-ingredients-reference-only");
  const historicalIngredients = acceptedLtxPackage("ltx25-ingredients");
  assert.equal(referenceOnly.modelManifestSha256, historicalIngredients.modelManifestSha256);
  assert.deepEqual(referenceOnly.modelManifest, historicalIngredients.modelManifest);
  /*
   * THE SECOND DELIBERATE SHARING, and it is asserted rather than excused.
   *
   * `ltx25-i2v-bridge` carries the two-stage manifest UNCHANGED, because it adds
   * `LTXVImgToVideoInplaceKJ` — a NODE, not a weight. Two lanes sharing a
   * manifest by accident is what this distinctness check exists to catch, so the
   * exception states the equality outright: if the bridge ever gains a model,
   * this assertion fails and the exclusion below has to be revisited rather than
   * silently covering it.
   */
  const bridge = acceptedLtxPackage("ltx25-i2v-bridge");
  const twoStage = acceptedLtxPackage("ltx25-i2v-two-stage");
  assert.equal(bridge.modelManifestSha256, twoStage.modelManifestSha256,
    "the bridge adds a node and no weight, so its manifest is the parent's");
  assert.deepEqual(bridge.modelManifest, twoStage.modelManifest);

  /*
   * THE THIRD, on the same rule and stated the same way. `ltx25-a2v` rewires
   * the audio branch and introduces no weight: the audio VAE it encodes with is
   * node 1003, which the two-stage parent has always loaded in order to size an
   * empty audio latent and decode the generated one. Same file, same node id,
   * same manifest — and if this lane ever gains a model, this assertion fails
   * and the exclusion below has to be revisited rather than quietly covering it.
   */
  const a2v = acceptedLtxPackage("ltx25-a2v");
  assert.equal(a2v.modelManifestSha256, twoStage.modelManifestSha256,
    "the audio lane rewires nodes and adds no weight, so its manifest is the parent's");
  assert.deepEqual(a2v.modelManifest, twoStage.modelManifest);

  /*
   * THE FOURTH, stated the same way: every CRF-12 master-encode revision
   * carries its PARENT's manifest unchanged, because a SaveVideo codec is not a
   * weight. Asserted per revision against its own parent, so a revision that
   * ever gains or loses a model fails here instead of hiding in the exclusion.
   */
  const masterEncode = {
    "ltx25-i2v-two-stage-crf12": "ltx25-i2v-two-stage",
    "ltx25-i2v-bridge-crf12": "ltx25-i2v-bridge",
    "ltx25-i2v-speed-crf12": "ltx25-i2v-speed",
    "ltx25-a2v-crf12": "ltx25-a2v",
    "ltx25-i2v-cinemagraph-crf12": "ltx25-i2v-cinemagraph",
    "ltx25-i2v-two-stage-temporal-crf12": "ltx25-i2v-two-stage-temporal",
    "ltx25-i2v-two-stage-adapter-crf12": "ltx25-i2v-two-stage-adapter",
  };
  for (const [revision, parent] of Object.entries(masterEncode)) {
    assert.equal(acceptedLtxPackage(revision).modelManifestSha256, acceptedLtxPackage(parent).modelManifestSha256,
      `${revision} changes SaveVideo only, so its manifest is ${parent}'s`);
    assert.notEqual(acceptedLtxPackage(revision).evidenceEpoch, acceptedLtxPackage(parent).evidenceEpoch);
  }

  /*
   * THE FIFTH, stated the same way (2026-11-20): the trained-adapter shot lane PINS the two-stage parent's base rows
   * unchanged, because its one extra weight is the Run's own adapter, composed onto them per Run
   * (`adapterSlots`, `isAcceptedLtxRunModelManifest`), never pinned. If the lane ever pins a weight of its own, this
   * fails and the exclusion below has to be revisited.
   */
  const adapterLane = acceptedLtxPackage("ltx25-i2v-two-stage-adapter");
  assert.equal(adapterLane.modelManifestSha256, twoStage.modelManifestSha256,
    "the adapter lane's pinned rows are the parent's; its adapter's row is each Run's own");
  assert.deepEqual(adapterLane.modelManifest, twoStage.modelManifest);
  assert.equal(adapterLane.adapterSlots.length, 1);
  assert.equal(twoStage.adapterSlots, undefined, "the parent composes nothing");
  assert.deepEqual(acceptedLtxPackage("ltx25-i2v-two-stage-adapter-crf12").adapterSlots, adapterLane.adapterSlots,
    "its CRF-12 revision composes its Run's adapter exactly as the lane does");
  assert.equal(acceptedLtxPackage("ltx25-i2v-two-stage-crf12").adapterSlots, undefined);

  const shared = new Set(["ltx25-ingredients-reference-only", "ltx25-i2v-bridge", "ltx25-a2v", "ltx25-i2v-two-stage-adapter", ...Object.keys(masterEncode)]);
  const historical = entries.filter((entry) => !shared.has(entry.packageId));
  assert.ok(distinct(historical.map((entry) => entry.modelManifestSha256)), "historical package manifests remain distinct");
});

test("the package pins its OWN bytes", () => {
  const ltx25 = acceptedLtxPackage("ltx25-i2v");
  assert.equal(ltx25.rawSourceSha256, LTX25_I2V_SOURCE_SHA256);
  assert.equal(
    acceptedLtxRevisionId(ltx25),
    `ltx25-i2v@sha256:${LTX25_I2V_SOURCE_SHA256}`,
  );
});

test("every registered package's pinned hash matches its template on disk", async () => {
  const { createHash } = await import("node:crypto");
  for (const id of ACCEPTED_LTX_PACKAGE_IDS) {
    const raw = await readFile(`templates/${id}.json`);
    assert.equal(
      createHash("sha256").update(raw).digest("hex"),
      acceptedLtxPackage(id).rawSourceSha256,
      `${id} is registered against bytes that are not on disk`,
    );
  }
});

test("the receipt path validates against the registry, not a caller-supplied id", async () => {
  const source = await readFile("lib/receipts/ltx-reference.ts", "utf8");
  // A parameterised gate would accept whatever the caller selected. These checks
  // must resolve identity from the registry instead.
  assert.match(source, /acceptedLtxPackage\(/);
  assert.doesNotMatch(source, /packageId !== "ltx-i2v"/);
  assert.doesNotMatch(source, /manifest\.id !== "ltx-i2v"/);
});
