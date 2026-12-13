/**
 * THE ENGINES TAB AND THE QUEUE DRAWER say what the machine says, and nothing
 * the machine did not say.
 *
 * The engines report is driven through the real `readLabEngines` with the
 * catalog, workflow-hosts and models.tsv as they are in the tree; only the
 * two live reads (ComfyUI's model listing and its launch flags) are supplied.
 * The drawer's sentence is a pure function of `GET /api/queue`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { readLabEngines, parseModelsTsv } = await import("@/lib/lab/lab-engines-server");
const { comfyMemoryPolicyFromArgv } = await import("@/lib/lab/comfy-runtime-policy");
const { summarizeLabQueue } = await import("@/lib/lab/lab-queue");

const INT8_TRANSFORMER = "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors";

const PROBE_OK = { ok: true, loadState: "loaded", activeState: "active", fragmentPath: null, output: "LoadState=loaded" };

async function report({
  profile = "dgx-spark",
  argv = ["main.py", "--gpu-only"],
  installed = { diffusion_models: [INT8_TRANSFORMER], text_encoders: [] },
  probe = PROBE_OK,
  switches = [],
  setBy = "hand",
} = {}) {
  let probes = 0;
  const result = await readLabEngines({
    profileId: () => profile,
    listModels: async () => installed,
    readMemoryPolicy: async () => comfyMemoryPolicyFromArgv(argv, "2026-09-26T12:00:00.000Z"),
    probeUnit: async () => {
      probes += 1;
      return probe;
    },
    readOwnership: () => ({ setBy, switchId: setBy === "cockpit" ? "s-1" : null, unitPolicy: null }),
    readSwitches: () => switches,
    wallTimes: () => [
      { packageId: "z-image-turbo", seconds: 10 },
      { packageId: "z-image-turbo", seconds: 30 },
      { packageId: "z-image-turbo", seconds: 20 },
    ],
    now: () => new Date("2026-09-26T12:00:01.000Z"),
  });
  return Object.assign(result, { probes });
}

test("the switch line agrees with the machine: available on a Spark whose unit answers, not after a failed switch, never on the 5090", async () => {
  const studio = await report();
  assert.equal(studio.bf16Ltx.admitted, false, "the policy itself still refuses BF16");
  assert.equal(studio.switch.available, true, "but the guardian would switch it");
  assert.equal(studio.switch.probe.loadState, "loaded");

  const noBus = await report({ probe: { ok: false, loadState: null, activeState: null, fragmentPath: null, output: "Failed to connect to bus" } });
  assert.equal(noBus.switch.available, false);
  assert.match(noBus.switch.probe.output, /Failed to connect to bus/);

  const failed = {
    id: "s-f", from: "studio", to: "d0", reason: "bf16-ltx", jobId: "r", phase: "failed",
    issuedAt: "2026-09-26T11:55:00.000Z", closedAt: "2026-09-26T11:56:00.000Z", seconds: 60, detail: "flags still studio", rollback: "restored",
  };
  const held = await report({ switches: [failed] });
  assert.equal(held.switch.available, false);
  assert.deepEqual(held.switch.hold, { since: "2026-09-26T11:56:00.000Z", detail: "flags still studio" });
  assert.deepEqual(held.switch.recent.map((entry) => entry.id), ["s-f"]);

  const d1 = await report({ argv: ["main.py", "--disable-pinned-memory"] });
  assert.equal(d1.switch.available, false, "a d1 is only ever set by hand, and is never switched");

  const rtx = await report({ profile: "rtx5090", switches: [failed] });
  assert.equal(rtx.switch.available, false);
  assert.equal(rtx.switch.probe, null);
  assert.equal(rtx.probes, 0, "the 5090 runs no probe");
  assert.deepEqual(rtx.switch.recent, []);
});

test("the BF16 line agrees with the live policy: refused under --gpu-only, admitted under d0 and d1", async () => {
  const studio = await report();
  assert.equal(studio.memoryPolicy.id, "studio");
  assert.equal(studio.bf16Ltx.admitted, false);
  assert.match(studio.bf16Ltx.reason, /OOM-killed ComfyUI under --gpu-only/);
  assert.deepEqual(studio.policies.filter((row) => row.current).map((row) => row.id), ["studio"]);
  assert.equal((await report({ argv: ["main.py", "--lowvram", "--disable-pinned-memory"] })).bf16Ltx.admitted, true);
  assert.equal((await report({ argv: ["main.py", "--disable-pinned-memory"] })).bf16Ltx.admitted, true);
});

test("the dev (guided) requirement is reported from the guardian's own table: which packages need d0 for it, and its own refusal under --gpu-only", async () => {
  const studio = await report();
  const dev = studio.requirements.find((row) => row.id === "dev-ltx-with-distilled-lora");
  assert.equal(dev.label, "LTX 2.5 dev (guided)");
  assert.equal(dev.admitted, false);
  assert.match(dev.reason, /has not been measured under --gpu-only/);
  assert.doesNotMatch(dev.reason, /BF16/);
  assert.deepEqual(studio.requirements.map((row) => row.id), ["bf16-ltx-transformer", "dev-ltx-with-distilled-lora"]);
  assert.equal((await report({ argv: ["main.py", "--lowvram", "--disable-pinned-memory"] })).requirements.find((row) => row.id === dev.id).admitted, true, "d0 admits it");
  assert.deepEqual(
    studio.packages.filter((entry) => entry.memoryPolicyRequirement === "dev-ltx-with-distilled-lora").map((entry) => entry.id),
    ["ltx25-lab-dev-i2v-two-stage", "ltx25-lab-dev-t2v-two-stage", "ltx25-lab-dev-t2v-two-stage-adapter"],
  );
  const devPackage = studio.packages.find((entry) => entry.id === "ltx25-lab-dev-i2v-two-stage");
  assert.equal(devPackage.loadsBf16Ltx, false, "its LoRA file's -bf16 name is not a BF16 transformer");
  assert.equal(devPackage.precision, "INT8");
  assert.deepEqual(devPackage.hosts, ["dgx-spark"]);
  assert.equal(studio.policies.find((row) => row.id === "studio").devLtx, "refused");
  assert.equal(studio.policies.find((row) => row.id === "d0").devLtx, "admitted");
});

test("installed and missing come from ComfyUI's own listing, and an unreadable listing is unknown, not missing", async () => {
  const live = await report();
  assert.deepEqual(live.modelFolders, { diffusion_models: [INT8_TRANSFORMER], text_encoders: [] });
  const twoStage = live.packages.find((entry) => entry.id === "ltx25-i2v-two-stage");
  const transformer = twoStage.weights.find((weight) => weight.role === "ltx-transformer");
  assert.equal(transformer.installed, true);
  assert.equal(twoStage.weights.find((weight) => weight.role === "text-encoder").installed, false);
  assert.equal(twoStage.precision, "INT8");
  assert.equal(live.packages.find((entry) => entry.id === "ltx25-i2v-two-stage-bf16").loadsBf16Ltx, true);

  const blind = await report({ installed: {} });
  assert.equal(blind.modelListingReadable, false);
  assert.deepEqual(blind.modelFolders, {}, "unreported folders remain absent rather than empty missing-file claims");
  assert.ok(blind.packages.every((entry) => entry.weights.every((weight) => weight.installed === null)));
});

test("package host permission reads the existing declaration without claiming execution capability", async () => {
  const spark = await report();
  const rtx = await report({ profile: "rtx5090" });
  const offered = (entries, id) => entries.packages.find((entry) => entry.id === id).offeredHere;
  assert.equal(offered(spark, "flux2-klein-base-4b-card"), true);
  assert.equal(offered(rtx, "flux2-klein-base-4b-card"), false);
  assert.equal(offered(spark, "qwen-image-edit-2511-project-keyframe"), false);
  assert.equal(offered(rtx, "z-image-turbo"), true, "an undeclared package has no host-policy exclusion");
  assert.equal(spark.packages.find((entry) => entry.id === "z-image-turbo").medianWallSeconds, 20);
});

test("every models.tsv row is reported, parsed from the real file", async () => {
  const rows = parseModelsTsv(readFileSync("scripts/spark/models.tsv", "utf8"));
  const lines = readFileSync("scripts/spark/models.tsv", "utf8").split("\n").filter((line) => line.trim() && !line.startsWith("#"));
  assert.equal(rows.length, lines.length);
  assert.deepEqual(rows.map(row => row.sha256), lines.map(line => line.split("\t")[3]), "installer SHA values retain the existing lock owner exactly");
  assert.ok(rows.every((row) => row.filename && row.folder && Number.isSafeInteger(row.byteLength)));
  const live = await report();
  assert.equal(live.modelsTsv.length, rows.length);
});

test("the drawer never calls an unanswered card idle, and a planning pass is not the card", () => {
  assert.equal(summarizeLabQueue(null).card, "unknown");
  assert.equal(summarizeLabQueue({ items: [], comfyReachable: false }).card, "unknown");
  assert.equal(summarizeLabQueue({ items: [], comfyReachable: true }).card, "idle");
  const planningOnly = summarizeLabQueue({
    items: [{ jobId: "p1", kind: "planning pass", status: "running", jobClass: "cpu" }],
    comfyReachable: true,
  });
  assert.equal(planningOnly.card, "idle", "a CPU planning pass does not occupy the card");
  assert.match(planningOnly.headline, /planning pass \(CPU, not the card\)/);
  const busy = summarizeLabQueue({
    items: [
      { jobId: "l1", kind: "workflow package", status: "queued", jobClass: "gpu", resourceType: "lab-run" },
      { jobId: "b1", kind: "render batch", status: "running", jobClass: "gpu" },
    ],
    comfyReachable: true,
  });
  assert.equal(busy.card, "busy");
  assert.equal(busy.lab.length, 1);
  assert.equal(busy.production.length, 1);
  assert.match(busy.headline, /1 running, 1 waiting/);
});


test("an unreported folder is unknown even when another folder answered; an explicit empty folder is missing", async () => {
  const partial = await report({ installed: { diffusion_models: [INT8_TRANSFORMER] } });
  const entry = partial.packages.find((row) => row.id === "ltx25-i2v-two-stage");
  assert.equal(entry.weights.find((weight) => weight.role === "text-encoder").installed, null);
  const empty = await report({ installed: { diffusion_models: [], text_encoders: [] } });
  assert.equal(empty.packages.find((row) => row.id === entry.id).weights.find((weight) => weight.role === "text-encoder").installed, false);
});

test("host reasons preserve owner exclusions and adapters remain per-Run bindings", async () => {
  const { scopedWorkflowPackages } = await import("@/lib/system/hardware/workflow-hosts");
  const declarations = new Map(scopedWorkflowPackages().map((row) => [row.packageId, row]));
  const spark = await report();
  const qwen = spark.packages.find((row) => row.id === "qwen-image-edit-2511-project-keyframe");
  assert.equal(qwen.offeredHere, false);
  assert.equal(qwen.hostPolicyReason, declarations.get(qwen.id).why);
  assert.equal(qwen.offHostReason, declarations.get(qwen.id).offHost);
  assert.ok(qwen.offHostReason);
  const adapter = spark.packages.find((row) => row.id === "ltx25-lab-t2v-two-stage-adapter");
  assert.equal(adapter.offeredHere, true);
  assert.deepEqual(adapter.adapterSlots.map((slot) => slot.slotId), ["adapter"]);
  assert.ok(adapter.weights.every((weight) => !weight.locator.includes("unbound.safetensors")));
  assert.equal(spark.packages.find((row) => row.id === "z-image-turbo").hostPolicyReason, null);
});
