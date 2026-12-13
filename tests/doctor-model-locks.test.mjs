import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readHostScope, templateModelRequirements } from "../scripts/doctor-template-models.mjs";
import {
  doctorModelLockPlan, parsePrimaryModelLocks, parseSparkModelLocks,
  readDoctorModelLockPlan, verifyDoctorModelLocks,
} from "../scripts/doctor-model-locks.mjs";

const REPO = process.cwd();
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const model = (name, bytes, fields = "0|0|1") =>
  `diffusion_models/${name}|https://huggingface.co/Fixture/weights/resolve/main/${name}|${fields}|${bytes.length}|${digest(bytes)}`;
const primary = (...rows) => `MANIFEST=$(cat <<'EOF'\n${rows.join("\n")}\nEOF\n)`;
const spark = (name, bytes, requirement = "required") =>
  ["Fixture/weights", name, "diffusion_models", digest(bytes), String(bytes.length), "fixture", requirement].join("\t");
const graph = (name) => JSON.stringify({ 1: { class_type: "Loader", inputs: { unet_name: name } } });

test("every DGX-eligible template dependency is byte-locked, including the four installation gaps", async () => {
  const requirements = templateModelRequirements({
    templatesDir: path.join(REPO, "templates"),
    hostScope: readHostScope(path.join(REPO, "lib/system/hardware/workflow-hosts.json")),
    hostId: "dgx-spark",
  });
  const plan = readDoctorModelLockPlan({ repoDir: REPO, requirements, hostId: "dgx-spark", profile: "public-alpha" });
  assert.deepEqual([...plan.models].filter(([, entry]) => !entry.lock).map(([name]) => name), []);
  const sparkLocks = parseSparkModelLocks(await readFile("scripts/spark/models.tsv", "utf8"));
  assert.deepEqual(sparkLocks.filter((entry) => entry.requirement === "required" && !requirements.required.has(entry.basename)).map((entry) => entry.basename), [], "unreferenced or off-host historical files cannot become required downloads");
  for (const entry of sparkLocks.filter((entry) => entry.group === "ltx25-dev" || entry.group === "ltx25-dev-bf16")) {
    assert.equal(entry.requirement, "optional", `${entry.basename} remains an unmeasured Lab/candidate installation choice`);
  }
  const { LTX25_I2V_TWO_STAGE_BF16_MODEL_DEPENDENCIES: bf16 } = await import("@/lib/comfy/ltx25-i2v-two-stage-bf16-package");
  const { LTX25_MSR_MODEL_DEPENDENCIES: msr } = await import("@/lib/comfy/ltx25-msr-package");
  const { LTX25_I2V_SPEED_MODEL_DEPENDENCIES: speed } = await import("@/lib/comfy/ltx25-i2v-speed-package");
  const expected = [
    [msr.find((entry) => entry.locator.endsWith("LTX-2.5-Licon-MSR-V1.safetensors")), "required"],
    [speed.find((entry) => entry.locator.includes("slow-motion-control")), "required"],
    [bf16.find((entry) => entry.locator.includes("distilled-transformer-bf16")), "optional"],
    [bf16.find((entry) => entry.locator.includes("gemma4-12b-with-proj-ltx-2.5-bf16")), "optional"],
  ];
  for (const [artifact, requirement] of expected) {
    assert.ok(artifact, "the actual workflow package declares the dependency");
    const entry = plan.models.get(path.basename(artifact.locator));
    assert.equal(entry.lock.source, "spark");
    assert.equal(entry.lock.subpath, artifact.locator);
    assert.equal(entry.lock.sha256, artifact.sha256);
    assert.equal(Number(entry.lock.bytes), artifact.byteLength);
    assert.equal(entry.lock.requirement, requirement);
    assert.equal(entry.disposition.level, requirement === "optional" ? "warn" : "fail");
  }
  assert.equal(plan.selected.some((entry) => entry.basename === "qwen_image_edit_2511_fp8mixed.safetensors"), false);
  const on5090 = readDoctorModelLockPlan({
    repoDir: REPO,
    requirements: templateModelRequirements({ templatesDir: path.join(REPO, "templates"), hostScope: readHostScope(path.join(REPO, "lib/system/hardware/workflow-hosts.json")), hostId: "rtx5090" }),
    hostId: "rtx5090", profile: "public-alpha",
  });
  assert.ok(on5090.selected.some((entry) => entry.basename === "qwen_image_edit_2511_fp8mixed.safetensors"));
  assert.equal(on5090.selected.some((entry) => entry.basename.includes("distilled-transformer-bf16")), false);
});

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "zb-host-model-locks-"));
  const templatesDir = path.join(root, "templates");
  const modelsDir = path.join(root, "models");
  await mkdir(templatesDir);
  await mkdir(path.join(modelsDir, "diffusion_models"), { recursive: true });
  for (const name of ["shared", "klein", "qwen", "bf16"]) {
    await writeFile(path.join(templatesDir, `${name}.json`), graph(`${name}.safetensors`));
  }
  const scopeFile = path.join(root, "workflow-hosts.json");
  const writeScope = async (qwenProfiles = ["rtx5090", "generic-nvidia"]) => writeFile(scopeFile, JSON.stringify({ version: 2, packages: {
    klein: { template: "klein.json", profiles: ["dgx-spark"] },
    bf16: { template: "bf16.json", profiles: ["dgx-spark"] },
    qwen: { template: "qwen.json", profiles: qwenProfiles },
  } }));
  await writeScope();
  const primaryLocks = parsePrimaryModelLocks(primary(model("shared.safetensors", "shared"), model("qwen.safetensors", "qwen")));
  const sparkLocks = parseSparkModelLocks([spark("klein.safetensors", "klein"), spark("bf16.safetensors", "bf16", "optional")].join("\n"));
  const plan = (hostId = "dgx-spark", profile = "public-alpha") => doctorModelLockPlan({
    primaryLocks, sparkLocks, hostId, profile,
    requirements: templateModelRequirements({ templatesDir, hostScope: readHostScope(scopeFile), hostId }),
  });
  const put = (name, bytes = name) => writeFile(path.join(modelsDir, "diffusion_models", `${name}.safetensors`), bytes);
  // Unknown fixture names fail closed under the public-alpha profile; optional
  // DGX behavior comes from the real Spark requirement classification.
  const verify = (selectedPlan, profile = "public-alpha") => verifyDoctorModelLocks({
    selected: selectedPlan.selected, repoDir: REPO, modelsDir, profile,
    env: { PATH: process.env.PATH, HOME: root, HF_TOKEN: "", HF_HOME: path.join(root, "hf") },
  });
  return { root, modelsDir, put, plan, verify, writeScope, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test("offline Doctor verifies DGX files without 5090-only files, and registry changes alter that requirement", async () => {
  const f = await fixture();
  try {
    await f.put("shared"); await f.put("klein");
    const plan = f.plan();
    assert.deepEqual(plan.selected.map((entry) => entry.basename).sort(), ["klein.safetensors", "shared.safetensors"]);
    assert.equal(plan.models.get("bf16.safetensors").disposition.level, "warn");
    assert.match((await f.verify(plan)).stdout, /All models present/);
    await assert.rejects(f.verify(f.plan("rtx5090")), (error) => {
      assert.match(error.stdout, /MISSING: diffusion_models\/qwen.safetensors/); return true;
    });
    await f.put("qwen");
    assert.match((await f.verify(f.plan("rtx5090"))).stdout, /All models present/);
    await rm(path.join(f.modelsDir, "diffusion_models/qwen.safetensors"));
    await f.writeScope(["dgx-spark", "rtx5090"]);
    await assert.rejects(f.verify(f.plan()), (error) => {
      assert.match(error.stdout, /MISSING: diffusion_models\/qwen.safetensors/); return true;
    });
  } finally { await f.cleanup(); }
});

test("a missing required DGX model or same-size byte drift fails; optional BF16 is required only by full", async () => {
  const f = await fixture();
  try {
    await f.put("shared");
    await assert.rejects(f.verify(f.plan()), (error) => {
      assert.match(error.stdout, /MISSING: diffusion_models\/klein.safetensors/); return true;
    });
    await f.put("klein", "KLEIN");
    await assert.rejects(f.verify(f.plan()), (error) => {
      assert.match(error.stdout, /SHA-256 DRIFT: diffusion_models\/klein.safetensors/); return true;
    });
    assert.equal(await readFile(path.join(f.modelsDir, "diffusion_models/klein.safetensors"), "utf8"), "KLEIN");
    await f.put("klein");
    assert.match((await f.verify(f.plan())).stdout, /All models present/);
    await assert.rejects(f.verify(f.plan("dgx-spark", "full"), "full"), (error) => {
      assert.match(error.stdout, /MISSING: diffusion_models\/bf16.safetensors/); return true;
    });
    await f.put("bf16");
    assert.match((await f.verify(f.plan("dgx-spark", "full"), "full")).stdout, /All models present/);
  } finally { await f.cleanup(); }
});

test("a DGX-only file in the shared primary manifest is never selected on another host", () => {
  // The primary manifest is shared: it also locks Spark-scoped files (the speed lane's
  // slow-motion LoRA). An off-host template's file must not become a 5090 requirement.
  const primaryLocks = parsePrimaryModelLocks(primary(model("shared.safetensors", "shared"), model("speed.safetensors", "speed")));
  const requirements = {
    required: new Map([["diffusion_models/shared.safetensors", {}]]),
    elsewhere: new Map([["diffusion_models/speed.safetensors", { profiles: ["dgx-spark"] }]]),
  };
  for (const profile of ["public-alpha", "full"]) {
    const plan = doctorModelLockPlan({ primaryLocks, requirements, hostId: "rtx5090", profile });
    assert.deepEqual(plan.selected.map((entry) => entry.basename), ["shared.safetensors"], profile);
  }
});

test("model locks reject malformed optional classifications and conflicting byte identities", () => {
  assert.throws(() => parseSparkModelLocks(spark("a.safetensors", "a", "ignored")), /Invalid Spark model lock/);
  const entry = parsePrimaryModelLocks(primary(model("a.safetensors", "a")))[0];
  assert.throws(() => doctorModelLockPlan({
    primaryLocks: [entry], sparkLocks: [{ ...entry, bytes: "2", source: "spark", requirement: "required" }],
    requirements: { required: new Map(), elsewhere: new Map() }, hostId: "dgx-spark", profile: "full",
  }), /Conflicting model byte locks/);
});
