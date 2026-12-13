import { test } from "node:test";
import assert from "node:assert/strict";
import { compareForensicReceipts } from "@/lib/forensics/compare";

const artifact = { id: "acquired-once", sha256: "a".repeat(64), byteLength: 20, role: "encoded-original" };
const spec = { inputs: [{ evidenceId: "e1", ordinal: 0, role: "source", artifact }], parameters: { frameOrdinals: [0], streamIndex: 0 }, resources: { ramBytes: 1024, threads: 1 } };
const receipt = { id: "r1", analyzer: { id: "native-frames", version: "1", implementationSha256: "b".repeat(64) }, environmentSha256: "c".repeat(64), execution: { elapsedMs: 12, ram: null }, completion: "complete", outputs: [{ sha256: "d".repeat(64), byteLength: 10, role: "native-decoded" }], findings: [], limitations: [] };

test("Compare uses byte/role/order identity while showing runtime and output differences", () => {
  const reacquired = structuredClone(spec); reacquired.inputs[0].artifact.id = "acquired-twice";
  const b = structuredClone(receipt); b.id = "r2"; b.execution.elapsedMs = 14; b.outputs[0].sha256 = "e".repeat(64);
  const comparison = compareForensicReceipts(receipt, b, spec, reacquired);
  assert.equal(comparison.sameInputs, true); assert.equal(comparison.sameSpecification, true);
  assert.equal(comparison.rows.find((row) => row.path === "outputs").equal, false);
  assert.equal(comparison.rows.find((row) => row.path.startsWith("actual execution")).equal, false);
  assert.equal(comparison.rows.find((row) => row.path.startsWith("actual execution")).a.ram, null);
});

test("Compare exposes changed parameters, build, and native/display identity", () => {
  const changed = structuredClone(spec); changed.parameters.frameOrdinals = [1]; changed.inputs[0].artifact.role = "display-proxy";
  const b = structuredClone(receipt); b.analyzer.implementationSha256 = "f".repeat(64);
  const comparison = compareForensicReceipts(receipt, b, spec, changed);
  assert.equal(comparison.sameInputs, false); assert.equal(comparison.sameSpecification, false);
  assert.equal(comparison.rows.find((row) => row.path === "parameters and preprocessing").equal, false);
  assert.equal(comparison.rows.find((row) => row.path === "analyzer and implementation").equal, false);
});
