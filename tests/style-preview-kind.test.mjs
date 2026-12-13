import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const store = await import("@/lib/projects/style-store");
const contract = await import("@/lib/projects/style-preview-workflow-package-contract");
const input = await import("@/lib/projects/style-input");

test("a saved camera entry reaches its preview as framing, not visual treatment", async () => {
  const camera = await store.createStyle({
    name: "Low close-up", kind: "shot", tags: ["low camera"],
    styleTags: ["close-up", "50mm lens"], note: "",
  });
  const payload = contract.createStylePreviewPayload({
    source: store.stylePreviewSourceSnapshot(camera),
    intent: { seed: 42, subject: { target: "a seated performer", design: "a quiet courtyard" } },
    generatedSeed: 1,
  });
  const prompt = payload.bindings.find(binding => binding.slotId === "prompt").value;
  assert.equal(prompt,
    "[Target]: a seated performer, low camera, close-up, 50mm lens\n[Design]: a quiet courtyard");
  assert.equal(contract.assertStylePreviewPayload(payload).resource.sourceSha256,
    payload.resource.sourceSha256);
});

test("a camera proof is current until its framing words or axis change", async () => {
  const camera = await store.createStyle({
    name: "Camera proof", kind: "shot", tags: ["low camera"], styleTags: ["50mm lens"], note: "",
  });
  const proof = await store.attachStyleProof(camera.id, {
    ref: { filename: "camera.png", subfolder: "style-library", type: "output" },
    prompt: store.stylePreviewPrompt(camera, { target: "a seated performer", design: "a courtyard" }),
    seed: 42,
  });
  assert.equal(store.styleProofIsStale(proof), false);
  assert.equal(store.styleProofIsStale(await store.updateStyle(camera.id, { styleTags: ["24mm lens"] })), true);
  assert.equal(store.styleProofIsStale(await store.updateStyle(camera.id, { styleTags: ["50mm lens"], kind: "style" })), true);
});

test("an axis edit diverges a new preview even when both tag lists stay unchanged", async () => {
  const camera = await store.createStyle({
    name: "Changed axis", kind: "shot", tags: ["low camera"], styleTags: ["50mm lens"], note: "",
  });
  const source = store.stylePreviewSourceSnapshot(camera);
  const hash = store.stylePreviewSourceSha256(source);
  assert.equal((await store.claimStylePreview(camera.id, "camera-run", hash)).outcome, "claimed");
  await store.updateStyle(camera.id, { kind: "style" });
  const result = await store.adoptStylePreview(camera.id, "camera-run", hash, {
    ref: { filename: "old-axis.png", subfolder: "style-library", type: "output" },
    prompt: "[Target]: low camera, 50mm lens", seed: 42,
    subject: { target: "a performer", design: "a courtyard" },
  });
  assert.equal(result.outcome, "diverged");
  assert.equal((await store.getStyle(camera.id)).previews.length, 0);
});

test("legacy camera payloads retain their exact digest and old prompt placement", () => {
  const source = { id: "legacy-camera", tags: "low camera", styleTags: "close-up, 50mm lens" };
  const legacyHash = "06b02270116b936723b7e43a49e352dd486dd280ea6ab63306cc7290c1e114e3";
  assert.equal(store.stylePreviewSourceSha256(source), legacyHash);
  const payload = contract.createStylePreviewPayload({
    source, intent: { seed: 42, subject: { target: "a performer", design: "a courtyard" } }, generatedSeed: 1,
  });
  assert.equal(payload.recipe.version, "1");
  assert.deepEqual(payload.resource.sourceSnapshot, source);
  assert.equal(payload.resource.sourceSha256, legacyHash);
  assert.equal(payload.bindings.find(binding => binding.slotId === "prompt").value,
    "[Tags]: low camera\n[Target]: a performer\n[Design]: a courtyard\n[Style]: close-up, 50mm lens");
  assert.deepEqual(contract.assertStylePreviewPayload(JSON.parse(JSON.stringify(payload))), payload);
  assert.throws(() => contract.assertStylePreviewPayload({
    ...payload, recipe: { ...payload.recipe, version: "2" },
  }), /Recipe version does not match/);
});

test("an old tag-only Run can still claim and settle after the snapshot upgrade", async () => {
  const camera = await store.createStyle({
    name: "Legacy queued camera", kind: "shot", tags: ["low camera"], styleTags: ["50mm lens"], note: "",
  });
  // Construct the historical digest independently of the new snapshot writer.
  const legacyHash = createHash("sha256").update(JSON.stringify({
    id: camera.id, tags: "low camera", styleTags: "50mm lens",
  })).digest("hex");
  assert.equal((await store.claimStylePreview(camera.id, "legacy-run", legacyHash)).outcome, "claimed");
  const result = await store.adoptStylePreview(camera.id, "legacy-run", legacyHash, {
    ref: { filename: "legacy.png", subfolder: "style-library", type: "output" },
    prompt: "[Tags]: low camera\n[Target]: a performer\n[Design]: a courtyard\n[Style]: 50mm lens",
    seed: 42, subject: { target: "a performer", design: "a courtyard" },
  });
  assert.equal(result.outcome, "adopted");
  assert.equal(result.style.previews[0].runId, "legacy-run");
});

test("re-rendering the chosen camera proof does not duplicate framing in the subject", async () => {
  const camera = await store.createStyle({
    name: "Camera round trip", kind: "shot", tags: ["low camera"], styleTags: ["50mm lens"], note: "",
  });
  const subject = { target: "a seated performer", design: "a courtyard" };
  const prompt = store.stylePreviewPrompt(camera, subject);
  const hash = store.stylePreviewSourceSha256(store.stylePreviewSourceSnapshot(camera));
  const ref = { filename: "round-trip.png", subfolder: "style-library", type: "output" };
  await store.claimStylePreview(camera.id, "round-trip", hash);
  await store.adoptStylePreview(camera.id, "round-trip", hash, { ref, prompt, seed: 42, subject });
  const proof = await store.attachStyleProof(camera.id, { ref, prompt, seed: 42 });
  const recovered = input.styleOwnSubject(proof);
  assert.deepEqual(recovered, subject);
  assert.equal(store.stylePreviewPrompt(proof, recovered), prompt);
});
