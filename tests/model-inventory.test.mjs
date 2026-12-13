/**
 * THE MODELS PAGE'S READING OF WHAT IS INSTALLED (lib/models/model-inventory.ts, 2026-11-17).
 *
 * A model's status is three declarations side by side: what ComfyUI lists, which catalog packages' manifests name it
 * (and whether each is verified and runs on this machine), and, for a trained adapter, the adapter registry. These
 * tests hold what each combination says, including what is NOT claimed when a declaration could not be read.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adapterRuns,
  formatBytes,
  inventoryAnswer,
  isModelFile,
  modelInventory,
  modelTags,
  modelTitle,
  usedBySentence,
} from "@/lib/models/model-inventory";

const SHA = (n) => String(n).padStart(64, "0").replace(/^0/, "a");
const manifest = (locator, role, byteLength = 1_000, sha256 = SHA(locator.length)) => ({ locator, role, byteLength, sha256, uses: [{ nodeId: "1", classType: "UNETLoader", input: "unet_name" }] });
const workflow = (id, models, extra = {}) => ({
  id, name: extra.name ?? id, step: extra.step ?? "stills", engine: extra.engine ?? null, here: extra.here ?? true,
  status: extra.status ?? "sovereign", hostLabels: extra.hostLabels ?? [], models, loadsAdapters: extra.loadsAdapters ?? false,
});
const entry = (inventory, locator) => inventory.entries.find((candidate) => candidate.locator === locator);

test("a model a verified workflow here loads is used; one only another machine's workflows load is for that machine", () => {
  const inventory = modelInventory({
    online: true,
    installed: { diffusion_models: ["here.safetensors", "there.safetensors"] },
    workflows: [
      workflow("still", [manifest("diffusion_models/here.safetensors", "diffusion-model")]),
      workflow("other-still", [manifest("diffusion_models/there.safetensors", "diffusion-model")], { here: false, hostLabels: ["the RTX 5090"] }),
    ],
    adapters: [],
  });
  assert.equal(entry(inventory, "diffusion_models/here.safetensors").status, "used");
  assert.equal(entry(inventory, "diffusion_models/there.safetensors").status, "elsewhere");
  assert.equal(usedBySentence(entry(inventory, "diffusion_models/there.safetensors")), "Its workflows run on the RTX 5090, not here.");
});

test("a model only retired or unverified packages name, or none at all, is installed and not used", () => {
  const inventory = modelInventory({
    online: true,
    installed: { vae: ["old.safetensors", "spare.safetensors"] },
    workflows: [
      workflow("retired", [manifest("vae/old.safetensors", "vae")], { status: "retired" }),
      workflow("unverified", [manifest("vae/old.safetensors", "vae")], { status: "unverified" }),
    ],
    adapters: [],
  });
  assert.equal(entry(inventory, "vae/old.safetensors").status, "unused");
  assert.match(usedBySentence(entry(inventory, "vae/old.safetensors")), /only retired or unverified templates name it/);
  assert.equal(entry(inventory, "vae/spare.safetensors").status, "unused");
  assert.equal(usedBySentence(entry(inventory, "vae/spare.safetensors")), "No workflow loads it.");
});

test("a file a verified workflow here needs and ComfyUI does not list is missing; one only another machine needs is not listed at all", () => {
  const workflows = [
    workflow("here", [manifest("text_encoders/needed.safetensors", "text-encoder", 8e9)], { name: "Still from words" }),
    workflow("there", [manifest("text_encoders/theirs.safetensors", "text-encoder")], { here: false, hostLabels: ["the RTX 5090"] }),
    workflow("retired", [manifest("text_encoders/gone.safetensors", "text-encoder")], { status: "retired" }),
  ];
  const inventory = modelInventory({ online: true, installed: { vae: ["x.safetensors"] }, workflows, adapters: [] });
  const missing = entry(inventory, "text_encoders/needed.safetensors");
  assert.equal(missing.status, "missing");
  assert.equal(missing.installed, false);
  assert.equal(missing.bytes, 8e9, "a missing model's size is what its manifest pins");
  assert.equal(usedBySentence(missing), "Needed by Still from words.");
  assert.equal(entry(inventory, "text_encoders/theirs.safetensors"), undefined);
  assert.equal(entry(inventory, "text_encoders/gone.safetensors"), undefined);

  const answer = inventoryAnswer(inventory, { online: true, machine: "DGX Spark" });
  assert.equal(answer.tone, "warm");
  assert.equal(`${answer.lead} ${answer.emphasis}`, "1 model this DGX Spark needs is missing");
});

test("offline, nothing is called missing; with no catalog, no model's use is claimed", () => {
  const workflows = [workflow("here", [manifest("vae/needed.safetensors", "vae")])];
  const offline = modelInventory({ online: false, installed: {}, workflows, adapters: [] });
  assert.equal(offline.entries.length, 0);
  assert.equal(inventoryAnswer(offline, { online: false, machine: "DGX Spark" }).tone, "danger");

  const unread = modelInventory({ online: true, installed: { vae: ["needed.safetensors"] }, workflows: null, adapters: [] });
  assert.equal(entry(unread, "vae/needed.safetensors").status, "unknown");
  assert.equal(unread.entries.filter((candidate) => candidate.status === "missing").length, 0);
  assert.match(inventoryAnswer(unread, { online: true, machine: null }).detail, /catalog could not be read/);
});

test("when every needed model is installed the answer says so, and counts the ready workflows and the unused files", () => {
  const inventory = modelInventory({
    online: true,
    installed: { diffusion_models: ["a.safetensors", "spare.safetensors"] },
    workflows: [workflow("one", [manifest("diffusion_models/a.safetensors", "diffusion-model")]), workflow("two", [manifest("diffusion_models/a.safetensors", "diffusion-model")])],
    adapters: [],
  });
  const answer = inventoryAnswer(inventory, { online: true, machine: "DGX Spark" });
  assert.equal(answer.tone, "good");
  assert.equal(`${answer.lead} ${answer.emphasis}`, "Everything this DGX Spark needs is installed");
  assert.match(answer.detail, /the 2 ready workflows here load is on disk\. 1 more sits installed with no workflow loading it\./);
});

test("what a model does comes from its manifest role, and a model only Lab packages load is Lab-only", () => {
  const inventory = modelInventory({
    online: true,
    installed: {
      text_encoders: ["enc.safetensors"],
      diffusion_models: ["ltx-dev.safetensors", "ltx-main.safetensors"],
      loras: ["fx.safetensors"],
      latent_upscale_models: ["up.safetensors"],
    },
    workflows: [
      workflow("lab", [manifest("diffusion_models/ltx-dev.safetensors", "ltx-transformer"), manifest("text_encoders/enc.safetensors", "text-encoder")], { step: "lab" }),
      workflow("motion", [manifest("diffusion_models/ltx-main.safetensors", "ltx-transformer"), manifest("latent_upscale_models/up.safetensors", "latent-temporal-upscaler")], { step: "motion" }),
      workflow("effect", [manifest("loras/fx.safetensors", "ic-lora")], { step: "effects" }),
    ],
    adapters: [],
  });
  assert.equal(entry(inventory, "diffusion_models/ltx-dev.safetensors").job, "lab");
  assert.equal(entry(inventory, "diffusion_models/ltx-main.safetensors").job, "motion");
  assert.equal(entry(inventory, "text_encoders/enc.safetensors").job, "lab", "an encoder only the Lab loads is the Lab's");
  assert.equal(entry(inventory, "latent_upscale_models/up.safetensors").kind, "temporal-upscaler");
  assert.equal(entry(inventory, "loras/fx.safetensors").job, "effects");
});

test("node packs are named once each, and configs and fonts are other files, not models", () => {
  const inventory = modelInventory({
    online: true,
    installed: {
      custom_nodes: ["ComfyUI-KJNodes/README.md", "ComfyUI-KJNodes/nodes/a.py", "cockpit-taps/taps.py", "__pycache__/x.pyc", "websocket_image_save.py"],
      configs: ["v1-inference.yaml"],
      kjnodes_fonts: ["FreeMono.ttf"],
      vae: ["ae.safetensors"],
    },
    workflows: [],
    adapters: [],
  });
  assert.deepEqual(inventory.packs.map((pack) => [pack.name, pack.files.length, pack.own]), [["cockpit-taps", 1, true], ["ComfyUI-KJNodes", 2, false]]);
  assert.deepEqual(inventory.looseNodeFiles, ["__pycache__/x.pyc", "websocket_image_save.py"]);
  assert.deepEqual(inventory.otherFiles, [{ folder: "configs", files: ["v1-inference.yaml"] }, { folder: "kjnodes_fonts", files: ["FreeMono.ttf"] }]);
  assert.deepEqual(inventory.entries.map((candidate) => candidate.locator), ["vae/ae.safetensors"]);
  assert.equal(isModelFile("v1-inference.yaml"), false);
  assert.equal(isModelFile("x.gguf"), true);
});

test("a trained adapter reads its cast member and training run from the registry, and says plainly when it has no record", () => {
  const kept = { sha256: "b".repeat(64), subject: "Bandwidth", trigger: "bndwdth", state: "available", stateReason: null, byteLength: 327287336, locator: `loras/cockpit/${"b".repeat(64)}.safetensors`, trainingRunId: "091c2437-0ce0", checkpointStep: 2000, importedAt: "2026-11-15T19:53:31.875Z", baseLocator: "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors", sourcePath: "runs/x/lora.safetensors", licence: "LTX-2.x Community License Agreement" };
  const early = { ...kept, sha256: "c".repeat(64), locator: `loras/cockpit/${"c".repeat(64)}.safetensors`, state: "candidate", checkpointStep: 200, importedAt: "2026-11-15T18:12:32.269Z" };
  const old = { ...kept, sha256: "d".repeat(64), locator: `loras/cockpit/${"d".repeat(64)}.safetensors`, state: "retired", trainingRunId: "ca1908e0", checkpointStep: 100, importedAt: "2026-11-13T02:49:17.944Z" };
  const installed = { loras: [`cockpit/${"b".repeat(64)}.safetensors`, `cockpit/${"c".repeat(64)}.safetensors`, `cockpit/${"d".repeat(64)}.safetensors`, `cockpit/${"e".repeat(64)}.safetensors`] };
  const lab = workflow("lab-adapter", [], { step: "lab", loadsAdapters: true });
  const inventory = modelInventory({ online: true, installed, workflows: [lab], adapters: [kept, early, old] });

  const best = entry(inventory, `loras/cockpit/${"b".repeat(64)}.safetensors`);
  assert.equal(best.job, "adapters");
  assert.equal(best.status, "used");
  assert.equal(best.bytes, 327287336, "a trained adapter's size is the registry's when no stat was read");
  assert.equal(modelTitle(best), "Bandwidth adapter");
  assert.equal(entry(inventory, `loras/cockpit/${"d".repeat(64)}.safetensors`).status, "unused", "a retired adapter loads in no new run");
  const stranger = entry(inventory, `loras/cockpit/${"e".repeat(64)}.safetensors`);
  assert.equal(stranger.adapter, null);
  assert.equal(stranger.status, "unused");
  assert.equal(usedBySentence(stranger), "Not in the adapter registry.");

  const runs = adapterRuns(inventory.entries);
  assert.deepEqual(runs.map((run) => [run.key, run.entries.map((candidate) => candidate.adapter?.checkpointStep ?? null)]), [
    ["091c2437-0ce0", [200, 2000]],
    ["ca1908e0", [100]],
    ["unregistered", [null]],
  ], "runs newest first, checkpoints earliest step first, a file with no record last");
  assert.equal(runs[0].subject, "Bandwidth");

  const unread = modelInventory({ online: true, installed, workflows: [lab], adapters: null });
  assert.ok(unread.entries.every((candidate) => candidate.status === "unknown"), "an unreadable registry claims no adapter's state");

  /* The transformer the registry says they were trained on is named so, even when no workflow loads it. */
  const withBase = modelInventory({ online: true, installed: { ...installed, diffusion_models: ["ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors"] }, workflows: [lab], adapters: [kept, early, old] });
  const base = entry(withBase, kept.baseLocator);
  assert.equal(base.trainedOn, 3);
  assert.equal(usedBySentence(base), "No workflow loads it. 3 trained adapters were trained on it.");
});

test("a model's name is read from its file as people say it, with precision and version as tags", () => {
  const named = (file, role, users = []) => {
    const folder = file.split("/")[0];
    const inventory = modelInventory({ online: true, installed: { [folder]: [file.slice(folder.length + 1)] }, workflows: users.length ? users : [workflow("w", role ? [manifest(file, role)] : [], { engine: "LTX 2.5" })], adapters: [] });
    const found = inventory.entries[0];
    return [modelTitle(found), modelTags(found)];
  };
  assert.deepEqual(named("diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors", "ltx-transformer"), ["LTX 2.5 22B Distilled", ["INT8"]]);
  assert.deepEqual(named("text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors", "text-encoder"), ["Gemma 4 12B", ["Made for LTX 2.5", "BF16"]]);
  assert.deepEqual(named("diffusion_models/flux-2-klein-base-4b.safetensors", "diffusion-model"), ["FLUX.2 klein Base 4B", []]);
  assert.deepEqual(named("vae/flux2-vae.safetensors", "vae"), ["FLUX.2 decoder", []]);
  assert.deepEqual(named("vae/ltx-2.5-audio-vae-bf16.safetensors", "audio-vae"), ["LTX 2.5 sound decoder", ["BF16"]]);
  assert.deepEqual(named("latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors", "latent-spatial-upscaler"), ["LTX 2.5 spatial upscaler ×2", ["BF16", "v1.0"]]);
  assert.deepEqual(named("loras/ltx-2.5-22b-ic-lora-day-to-night-0.9.safetensors", "ic-lora"), ["Day to night adapter", ["v0.9"]]);
  assert.deepEqual(named("text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors", "text-encoder"), ["Qwen 2.5 VL 7B", ["FP8"]]);
  /* A decoder its name does not place takes the engine of the workflows that load it. */
  assert.deepEqual(named("vae/ae.safetensors", "vae", [workflow("z", [manifest("vae/ae.safetensors", "vae")], { engine: "Z-Image" })]), ["Z-Image decoder", []]);
});

test("sizes read as people say them", () => {
  assert.equal(formatBytes(21_504_000_000), "21.5 GB");
  assert.equal(formatBytes(327_287_336), "327 MB");
  assert.equal(formatBytes(412_000_000_000), "412 GB");
});
