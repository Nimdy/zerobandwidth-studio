/**
 * scripts/riemann/providers/bench-provider.mjs launched as a real child process in a temporary attempt directory
 * (no worker involved): exit classes, atomic outputs confined to the attempt directory, and reports that verify.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { verifyReport } from "../lib/riemann/benchmarks/index.ts";
import { buildSyntheticDataset } from "../lib/riemann/datasets/index.ts";

const PROVIDER = fileURLToPath(new URL("../scripts/riemann/providers/bench-provider.mjs", import.meta.url));
const NODE_FLAGS = ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
const RULE = { schema: "riemann-split-rule/v1", seed: "prov-split", permille: { train: 600, development: 200, held_out: 200 } };

function dataset() {
  return buildSyntheticDataset({
    datasetId: "p03/provider",
    seed: "prov",
    splitRule: RULE,
    families: [
      { generatorId: "structured-text", files: 3, length: 4000 },
      { generatorId: "random-bytes", files: 3, length: 2500 },
      { generatorId: "smooth-f64le", files: 3, length: 4096 },
    ],
  });
}

function job(manifest, overrides = {}) {
  return {
    schema: "riemann-bench-job/v1",
    runLabel: "provider-test",
    datasetManifest: manifest,
    splits: ["train", "development"],
    purpose: "development_evaluation",
    priorAccessEvents: [],
    arms: ["raw/v1", "zstd/v1@3"],
    baselineArmId: "raw/v1",
    repetitions: 2,
    warmup: 1,
    seed: "prov-order",
    chunkRawBytes: 2048,
    contention: "idle",
    implementationCommit: null,
    budget: { maxWallSeconds: 120, maxOutputBytes: "100000000", trialTimeoutSeconds: null },
    bootstrapIterations: 100,
    ...overrides,
  };
}

function attempt(descriptor) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "riemann-bench-attempt-"));
  writeFileSync(path.join(dir, "bench.json"), JSON.stringify(descriptor));
  return dir;
}

function launch(dir) {
  const r = spawnSync(process.execPath, [...NODE_FLAGS, PROVIDER, "--attempt-dir", dir], { encoding: "utf8", timeout: 60000 });
  const files = readdirSync(dir).sort();
  const result = files.includes("result.json") ? JSON.parse(readFileSync(path.join(dir, "result.json"), "utf8")) : null;
  return { status: r.status, stderr: r.stderr, files, result };
}

test("provider: a complete run writes trials, report and result atomically, and the report verifies", () => {
  const ds = dataset();
  const dir = attempt(job(ds.manifest));
  try {
    const r = launch(dir);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.files, ["bench.json", "report.json", "result.json", "trials.ndjson"], "nothing else, no temp files");
    assert.equal(r.result.schema, "riemann-bench-result/v1");
    assert.equal(r.result.ok, true);
    const reportBytes = readFileSync(path.join(dir, "report.json"));
    assert.equal(r.result.reportSha256, createHash("sha256").update(reportBytes).digest("hex"));
    const report = JSON.parse(reportBytes.toString("utf8"));
    const ndjson = new Uint8Array(readFileSync(path.join(dir, "trials.ndjson")));
    const inScope = ds.manifest.entries.filter((e) => e.split !== "held_out").length;
    assert.equal(report.trialCount, inScope * 2 * 3);
    assert.equal(r.result.trialCount, report.trialCount);
    assert.deepEqual(verifyReport(report, { manifest: ds.manifest, ndjson }).problems, []);
    assert.ok(report.trials.every((t) => t.outcome === "ok" && t.restorationVerified));
    assert.equal(report.dataset.heldOut.grantedHeldOutAccesses, 0);
    assert.ok(!reportBytes.toString("utf8").includes(dir), "no host path of the attempt directory leaks into the report");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("provider: registered inputs come only from inputs/<sha256>; wrong bytes are drift (exit 4) naming the entry", () => {
  const ds = dataset();
  const manifest = structuredClone(ds.manifest);
  const entry = manifest.entries.find((e) => e.split === "train");
  entry.provenance = { kind: "registered", owner: "studio-tests", license: "synthetic-test-only", acquisition: "generated-then-registered" };
  const good = attempt(job(manifest, { repetitions: 1, warmup: 0 }));
  const bad = attempt(job(manifest, { repetitions: 1, warmup: 0 }));
  try {
    mkdirSync(path.join(good, "inputs"));
    writeFileSync(path.join(good, "inputs", entry.sha256), ds.files.get(entry.fileId));
    const ok = launch(good);
    assert.equal(ok.status, 0, ok.stderr);

    mkdirSync(path.join(bad, "inputs"));
    const wrong = Buffer.from(ds.files.get(entry.fileId));
    wrong[5] ^= 0x20;
    writeFileSync(path.join(bad, "inputs", entry.sha256), wrong);
    const r = launch(bad);
    assert.equal(r.status, 4);
    assert.equal(r.result.code, "SOURCE_CHANGED");
    assert.equal(r.result.reason, "manifest_drift");
    assert.ok(r.result.message.includes(entry.fileId));
    assert.deepEqual(r.files, ["bench.json", "inputs", "result.json"], "an invalid run writes no trials or report");
  } finally {
    rmSync(good, { recursive: true, force: true });
    rmSync(bad, { recursive: true, force: true });
  }
});

test("provider: an exhausted output budget exits 5 with every planned cell recorded", () => {
  const ds = dataset();
  const dir = attempt(job(ds.manifest, { budget: { maxWallSeconds: 120, maxOutputBytes: "5000", trialTimeoutSeconds: null } }));
  try {
    const r = launch(dir);
    assert.equal(r.status, 5);
    assert.equal(r.result.reason, "budget_output_bytes");
    assert.equal(r.result.truncated, true);
    const report = JSON.parse(readFileSync(path.join(dir, "report.json"), "utf8"));
    assert.equal(report.trialCount, report.plan.plannedTrials);
    assert.ok(report.derived.outcomes.cancelled > 0);
    assert.deepEqual(report.derived.ranking.bySize, []);
    assert.deepEqual(verifyReport(report, { manifest: ds.manifest }).problems, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("provider: invalid descriptors and held-out tuning exit 2; a used attempt directory is refused", () => {
  const ds = dataset();
  const cases = [
    [{ ...job(ds.manifest), extra: true }, "descriptor_shape"],
    [job(ds.manifest, { arms: ["lz4/v1"] }), "descriptor_arms"],
    [job(ds.manifest, { splits: ["held_out"], purpose: "tuning" }), "held_out_refused"],
    [job({ ...ds.manifest, entries: [{ ...ds.manifest.entries[0], fileId: "/etc/passwd" }] }), "descriptor_manifest"],
  ];
  for (const [descriptor, reason] of cases) {
    const dir = attempt(descriptor);
    try {
      const r = launch(dir);
      assert.equal(r.status, 2, reason);
      assert.equal(r.result.reason, reason);
      assert.deepEqual(r.files, ["bench.json", "result.json"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const dir = attempt(job(ds.manifest));
  try {
    writeFileSync(path.join(dir, "result.json"), "{\"prior\":true}\n");
    const r = launch(dir);
    assert.equal(r.status, 2);
    assert.deepEqual(r.result, { prior: true }, "an existing result is never overwritten");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
