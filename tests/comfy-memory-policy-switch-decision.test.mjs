/**
 * WHEN THE GUARDIAN SWITCHES COMFYUI'S MEMORY POLICY, AS A PURE DECISION
 * (DGX Spark, 2026-09-26).
 *
 * A BF16 LTX Run needs ComfyUI under d0 (--gpu-only OOM-killed it three
 * times; d0 completed every time), so on the Spark the guardian restarts
 * ComfyUI into d0 for it and back to studio afterwards. This file drives
 * `comfyMemoryPolicySwitchFor` through every row of its table, the failure
 * hold, the return budget, the host scope, and the unit-file parser that says
 * who set the live policy. The unit is the one the real
 * `scripts/spark/write-comfy-unit.sh` writes, run in a sandbox HOME against a
 * stubbed `systemctl`.
 *
 * Break-tested 2026-09-26, each mutation against the test named:
 *   - dropping `input.ownership.setBy !== "cockpit"` from the return rule
 *     makes a hand-set d0 switch back on an INT8 job ("every row");
 *   - dropping the hold lookup ("the failure hold");
 *   - budgeting the required switch, and removing the budget ("the budget");
 *   - removing the `dgx-spark` gate ("the host scope");
 *   - defaulting a missing set-by line to cockpit ("the unit parser").
 *
 * The "return-only" opt-in (the shot clip lane, never switched into d0) was
 * retired 2026-09-26 with its rows here: that lane settles a prompt a killed
 * ComfyUI had accepted as lost now, and is opted in like the Lab
 * (tests/comfy-memory-policy-switch-guardian.test.mjs drives its own options).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const policy = await import("@/lib/lab/comfy-runtime-policy");
const bf16 = await import("@/lib/comfy/ltx25-i2v-two-stage-bf16-package");
const int8 = await import("@/lib/comfy/ltx25-i2v-two-stage-package");
const lab = await import("@/lib/comfy/ltx25-lab-packages");

const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--listen", "127.0.0.1", "--port", "8188", "--disable-cuda-malloc", "--gpu-only"]);
const D0 = policy.comfyMemoryPolicyFromArgv(["main.py", "--disable-cuda-malloc", "--lowvram", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const D1 = policy.comfyMemoryPolicyFromArgv(["main.py", "--disable-cuda-malloc", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const UNKNOWN = policy.comfyMemoryPolicyFromArgv(["main.py", "--highvram"]);

const NOW = Date.parse("2026-09-26T20:00:00.000Z");
const COCKPIT = { setBy: "cockpit", switchId: "s-1", unitPolicy: "d0" };
const HAND = { setBy: "hand", switchId: null, unitPolicy: "d0" };
const NEEDS_D0 = policy.comfyMemoryPolicyRequiredBy("ltx", bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST);
const NEEDS_D0_DEV = policy.comfyMemoryPolicyRequiredBy("ltx", lab.LTX25_LAB_DEV_MODEL_MANIFEST);

function entry(overrides) {
  return {
    id: `e-${Math.random().toString(16).slice(2)}`, from: "studio", to: "d0", reason: "bf16-ltx", jobId: "job",
    phase: "verified", issuedAt: new Date(NOW - 60_000).toISOString(), closedAt: new Date(NOW - 50_000).toISOString(),
    seconds: 10, detail: null, rollback: null, ...overrides,
  };
}

function decide(overrides) {
  return policy.comfyMemoryPolicySwitchFor({
    profileId: "dgx-spark", required: null, live: STUDIO, ownership: HAND, entries: [], nowMs: NOW, optedIn: true, ...overrides,
  });
}

test("the manifest says what a Run needs: a BF16 LTX transformer needs d0, INT8 LTX and every other engine need nothing", () => {
  assert.deepEqual(NEEDS_D0, { policy: "d0", requirementId: "bf16-ltx-transformer", reason: "bf16-ltx", label: "BF16 LTX" });
  assert.equal(policy.comfyMemoryPolicyRequiredBy("ltx", int8.LTX25_I2V_TWO_STAGE_MODEL_MANIFEST), null);
  assert.equal(policy.comfyMemoryPolicyRequiredBy("z-image", bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST), null, "only an LTX load");
  assert.equal(policy.comfyMemoryPolicyRequiredBy("ltx", null), null);
});

test("every row of the decision table", () => {
  /*
   * The decisions here are the Spark's (`decide` defaults to dgx-spark), so today's sentence is the Spark's: since
   * 2026-11-23 it names the guardian's switch and asks for no hand restart (tests/comfy-runtime-policy.test.mjs holds
   * the 5090's sentence byte for byte).
   */
  const todays = policy.bf16LtxMemoryPolicyRefusal(STUDIO, "dgx-spark");
  assert.doesNotMatch(todays, /restart ComfyUI/, "the Spark's sentence asks for no hand restart");
  /* needs d0 */
  assert.deepEqual(decide({ required: NEEDS_D0, live: STUDIO }), { kind: "switch", to: "d0", reason: "bf16-ltx", required: true });
  assert.deepEqual(decide({ required: NEEDS_D0, live: STUDIO, ownership: COCKPIT }), { kind: "switch", to: "d0", reason: "bf16-ltx", required: true }, "whoever set studio");
  assert.deepEqual(decide({ required: NEEDS_D0, live: STUDIO, optedIn: false }), { kind: "refuse", message: todays }, "a caller that did not opt in hears today's sentence");
  assert.deepEqual(decide({ required: NEEDS_D0, live: D0 }), { kind: "none" });
  assert.deepEqual(decide({ required: NEEDS_D0, live: D0, ownership: COCKPIT }), { kind: "none" });
  assert.deepEqual(decide({ required: NEEDS_D0, live: D1 }), { kind: "none" }, "d1 admits it, traced as unmeasured by the guardian");
  const unknown = decide({ required: NEEDS_D0, live: UNKNOWN });
  assert.equal(unknown.kind, "refuse");
  assert.equal(unknown.message, policy.bf16LtxMemoryPolicyRefusal(UNKNOWN), "an unknown policy is not ours to restart");
  /* needs nothing */
  assert.deepEqual(decide({ live: D0, ownership: COCKPIT }), { kind: "switch", to: "studio", reason: "return-to-studio", required: false });
  assert.deepEqual(decide({ live: D0, ownership: HAND }), { kind: "none" }, "a hand-set d0 is never returned");
  assert.deepEqual(decide({ live: D0, ownership: COCKPIT, optedIn: false }), { kind: "none" }, "a caller that did not opt in restarts nothing");
  assert.deepEqual(decide({ live: STUDIO, ownership: COCKPIT }), { kind: "none" });
  assert.deepEqual(decide({ live: D1, ownership: COCKPIT }), { kind: "none" }, "d1 is only ever set by hand");
  assert.deepEqual(decide({ live: UNKNOWN, ownership: COCKPIT }), { kind: "none" });
});

test("the failure hold: a required switch is refused by name, a return is skipped, and the hold ends after 15 minutes", () => {
  const failed = entry({ phase: "failed", closedAt: new Date(NOW - 5 * 60_000).toISOString(), detail: "flags still read studio", rollback: "restored" });
  const refused = decide({ required: NEEDS_D0, live: STUDIO, entries: [failed] });
  assert.equal(refused.kind, "refuse");
  assert.match(refused.message, /A ComfyUI memory-mode switch failed at 2026-09-26T19:55:00\.000Z \(flags still read studio\)/);
  assert.match(refused.message, /nothing falls back to INT8/);
  assert.deepEqual(decide({ live: D0, ownership: COCKPIT, entries: [failed] }), { kind: "skip", why: "hold", since: failed.closedAt });
  const old = entry({ phase: "failed", closedAt: new Date(NOW - 16 * 60_000).toISOString() });
  assert.equal(decide({ required: NEEDS_D0, live: STUDIO, entries: [old] }).kind, "switch", "a hold older than 15 minutes has lapsed");
  const interrupted = entry({ phase: "interrupted", closedAt: new Date(NOW - 60_000).toISOString() });
  assert.equal(decide({ required: NEEDS_D0, live: STUDIO, entries: [interrupted] }).kind, "switch", "only a failure holds");
});

test("the budget: four switches in 15 minutes skip a return, never a required switch, and a switch 15 min + 1 s old does not count", () => {
  const four = [1, 2, 3, 4].map((minutes) => entry({ issuedAt: new Date(NOW - minutes * 60_000).toISOString() }));
  assert.deepEqual(decide({ live: D0, ownership: COCKPIT, entries: four }), { kind: "skip", why: "budget", since: four[3].issuedAt });
  assert.equal(decide({ required: NEEDS_D0, live: STUDIO, entries: four }).kind, "switch", "a BF16 Run still switches");
  const threeAndOld = [...four.slice(0, 3), entry({ issuedAt: new Date(NOW - (15 * 60_000 + 1_000)).toISOString() })];
  assert.equal(decide({ live: D0, ownership: COCKPIT, entries: threeAndOld }).kind, "switch", "the oldest fell out of the window");
  assert.equal(policy.comfyPolicySwitchesInWindow(threeAndOld, NOW).length, 3);
});

/*
 * THE DEV (GUIDED) ROW (2026-09-26): the R&D Lab's dev transformer with the
 * distilled LoRA, never measured under --gpu-only, needs d0 by a row of its
 * own, and every refusal it hears is in its own words. Break-tested
 * 2026-09-26: deleting the row fails "the dev row" (NEEDS_D0_DEV is null);
 * letting its `applies` ignore the LoRA fails it too ("dev without the
 * LoRA" then needs d0).
 */
test("the dev row: the dev transformer WITH the distilled LoRA needs d0; either one alone, or a distilled manifest, needs nothing", () => {
  assert.deepEqual(NEEDS_D0_DEV, { policy: "d0", requirementId: "dev-ltx-with-distilled-lora", reason: "dev-ltx", label: "LTX 2.5 dev (guided)" });
  const artifacts = lab.LTX25_LAB_DEV_MODEL_MANIFEST.artifacts;
  const lora = artifacts.find((artifact) => artifact.role === "distilled-lora");
  assert.ok(lora, "the dev manifest carries the LoRA");
  assert.equal(policy.comfyMemoryPolicyRequiredBy("ltx", int8.LTX25_I2V_TWO_STAGE_MODEL_MANIFEST), null, "a distilled manifest");
  assert.equal(policy.comfyMemoryPolicyRequiredBy("ltx", { artifacts: artifacts.filter((artifact) => artifact !== lora) }), null, "dev without the LoRA");
  assert.equal(policy.comfyMemoryPolicyRequiredBy("ltx", { artifacts: [...int8.LTX25_I2V_TWO_STAGE_MODEL_MANIFEST.artifacts, lora] }), null, "the LoRA without the dev transformer");
  assert.equal(policy.comfyMemoryPolicyRequiredBy("z-image", lab.LTX25_LAB_DEV_MODEL_MANIFEST), null, "only an LTX load");
  assert.equal(policy.manifestLoadsBf16LtxTransformer(lab.LTX25_LAB_DEV_MODEL_MANIFEST), false, "the LoRA's -bf16 file name never reads as a BF16 transformer");
});

test("the dev row's decisions: switched when opted in, and every refusal and hold in the dev sentence, never the BF16 one", () => {
  const devToday = policy.devLtxMemoryPolicyRefusal(STUDIO);
  assert.match(devToday, /dev/);
  assert.doesNotMatch(devToday, /BF16/);
  assert.match(devToday, /nothing falls back to the distilled lane/);
  assert.deepEqual(decide({ required: NEEDS_D0_DEV, live: STUDIO }), { kind: "switch", to: "d0", reason: "dev-ltx", required: true });
  assert.deepEqual(decide({ required: NEEDS_D0_DEV, live: STUDIO, optedIn: false }), { kind: "refuse", message: devToday }, "not opted in");
  const unknown = decide({ required: NEEDS_D0_DEV, live: UNKNOWN });
  assert.equal(unknown.kind, "refuse");
  assert.equal(unknown.message, policy.devLtxMemoryPolicyRefusal(UNKNOWN));
  assert.match(unknown.message, /dev \(guided\)/);
  assert.doesNotMatch(unknown.message, /BF16/);
  assert.deepEqual(decide({ required: NEEDS_D0_DEV, live: D0 }), { kind: "none" }, "admitted under d0");
  assert.deepEqual(decide({ required: NEEDS_D0_DEV, live: D1 }), { kind: "none" }, "and a hand-set d1");
  assert.equal(policy.devLtxMemoryPolicyRefusal(D0), null);
  assert.equal(policy.devLtxMemoryPolicyRefusal(D1), null);

  const failed = entry({ reason: "dev-ltx", phase: "failed", closedAt: new Date(NOW - 5 * 60_000).toISOString(), detail: "flags still read studio", rollback: "restored" });
  const held = decide({ required: NEEDS_D0_DEV, live: STUDIO, entries: [failed] });
  assert.equal(held.kind, "refuse");
  assert.match(held.message, /so this LTX 2\.5 dev \(guided\) Run is refused rather than tried again/);
  assert.match(held.message, /nothing falls back to the distilled lane\.$/);
  assert.doesNotMatch(held.message, /BF16|INT8/);
  /* The BF16 hold's words are byte for byte what they were. */
  assert.equal(
    policy.comfyPolicySwitchHoldMessage({ since: "2026-09-26T19:55:00.000Z", detail: null }),
    "A ComfyUI memory-mode switch failed at 2026-09-26T19:55:00.000Z (no detail). For 15 minutes after a failed switch nothing restarts ComfyUI, so this BF16 LTX Run is refused rather than tried again. Nothing was loaded and nothing falls back to INT8.",
  );
});

test("the host scope: every row is none on the 5090", () => {
  for (const live of [STUDIO, D0, D1, UNKNOWN]) {
    for (const ownership of [HAND, COCKPIT]) {
      for (const required of [NEEDS_D0, null]) {
        assert.deepEqual(decide({ profileId: "rtx5090", live, ownership, required }), { kind: "none" }, `${live.id}/${ownership.setBy}/${required ? "bf16" : "none"}`);
      }
    }
  }
});

test("the unit parser: the real unit writer's lines, a missing line and a missing file", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "zb-comfy-unit-parse-"));
  try {
    const bin = path.join(home, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "systemctl"), "#!/bin/bash\nexit 0\n");
    chmodSync(path.join(bin, "systemctl"), 0o755);
    const write = (env) => {
      const run = spawnSync("bash", [path.resolve("scripts/spark/write-comfy-unit.sh")], {
        encoding: "utf8",
        env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, ...env },
      });
      assert.equal(run.status, 0, run.stderr);
      return readFileSync(path.join(home, ".config/systemd/user/zb-comfy.service"), "utf8");
    };
    assert.deepEqual(policy.parseComfyUnitOwnership(write({ ZB_COMFY_VRAM_POLICY: "d0", ZB_COMFY_POLICY_SET_BY: "cockpit:3f2a-9" })),
      { setBy: "cockpit", switchId: "3f2a-9", unitPolicy: "d0" });
    assert.deepEqual(policy.parseComfyUnitOwnership(write({ ZB_COMFY_VRAM_POLICY: "d0" })),
      { setBy: "hand", switchId: null, unitPolicy: "d0" }, "a person's run writes hand");
    const beforeThisChange = write({ ZB_COMFY_VRAM_POLICY: "studio" }).replace(/^Environment=ZB_COMFY_POLICY_SET_BY=.*\n/m, "");
    assert.deepEqual(policy.parseComfyUnitOwnership(beforeThisChange), { setBy: "hand", switchId: null, unitPolicy: "studio" }, "today's Spark unit has no set-by line");
    assert.deepEqual(policy.parseComfyUnitOwnership(null), { setBy: "hand", switchId: null, unitPolicy: null }, "a missing file");
    assert.equal(policy.parseComfyUnitOwnership("Environment=ZB_COMFY_POLICY_SET_BY=cockpit:\n").setBy, "hand", "no switch id, no claim");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
