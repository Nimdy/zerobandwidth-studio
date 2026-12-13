import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { canonicalForensicJson, forensicByteHash } from "@/lib/forensics/canonical";
import { exportForensicReceipt } from "@/lib/forensics/export";
import { forensicRoots } from "@/lib/forensics/storage";
import { getForensicReceipt } from "@/lib/forensics/store";
import { sealedCaptureResidual } from "./fixtures/capture-residual-sealed.mjs";

const verify = (file, expected) => spawnSync("python3", ["-I", "-B", "scripts/verify-forensic-bundle.py", file,
  ...(expected ? ["--expected-sha256", expected] : [])], { encoding: "utf8", timeout: 30000 });
const archivePath = record => path.join(forensicRoots().exports, `${record.id}.tar`);

/** Keep main receipt/spec and their seals immutable while coherently changing
 * unsigned descriptive metadata. These must reach semantic lineage validation.
 */
async function rewriteMetadata(source, destination, mutate) {
  const original = await fs.readFile(source), members = new Map();
  for (let offset = 0; offset < original.length && original[offset] !== 0;) {
    const header = Buffer.from(original.subarray(offset, offset + 512));
    const name = header.subarray(0, 100).toString().split("\0")[0];
    const length = parseInt(header.subarray(124, 136).toString().replace(/\0.*$/, ""), 8);
    members.set(name, { header, bytes: Buffer.from(original.subarray(offset + 512, offset + 512 + length)) });
    offset += 512 + Math.ceil(length / 512) * 512;
  }
  const documents = Object.fromEntries([...members].filter(([name]) => name.endsWith(".json"))
    .map(([name, entry]) => [name, JSON.parse(entry.bytes)]));
  const immutable = new Map(["receipt.json", "experiment.json"].map(name => [name, Buffer.from(members.get(name).bytes)]));
  mutate(documents);
  for (const [name, document] of Object.entries(documents)) if (!["manifest.json", ...immutable.keys()].includes(name))
    members.get(name).bytes = Buffer.from(canonicalForensicJson(document));
  for (const [name, bytes] of immutable) assert.deepEqual(members.get(name).bytes, bytes);
  const manifest = documents["manifest.json"];
  manifest.files = manifest.files.map(entry => ({ ...entry, sha256: forensicByteHash(members.get(entry.path).bytes), byteLength: members.get(entry.path).bytes.length }));
  members.get("manifest.json").bytes = Buffer.from(canonicalForensicJson(manifest));
  members.get("manifest.sha256").bytes = Buffer.from(`${forensicByteHash(members.get("manifest.json").bytes)}\n`);
  const chunks = [];
  for (const { header, bytes } of members.values()) {
    header.fill(0, 124, 136); header.write(`${bytes.length.toString(8).padStart(11, "0")}\0`, 124, 12);
    header.fill(32, 148, 156); const checksum = [...header].reduce((sum, byte) => sum + byte, 0);
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8);
    chunks.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  await fs.writeFile(destination, Buffer.concat(chunks), { flag: "wx" });
}

test("F8.1 sealed controlled demonstration exports all four exact parents and independently recomputes residual arithmetic offline", async () => {
  const fixture = await sealedCaptureResidual();
  const parentReceipts = fixture.groups.flatMap(group => [group.jpeg.receipt, group.pixel.receipt]);
  const preserved = parentReceipts.map(receipt => canonicalForensicJson(getForensicReceipt(receipt.id)));
  for (const includeOriginals of [true, false]) {
    const exported = await exportForensicReceipt(fixture.receipt.id, { includeOriginals });
    const result = verify(archivePath(exported), exported.sha256);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const record = JSON.parse(result.stdout);
    assert.equal(record.status, "verified");
    assert.equal(record.receiptSha256, fixture.receipt.receiptSha256);
    assert.deepEqual(record.originalsOmitted.sort(), includeOriginals ? [] : fixture.evidence.map(e => e.original.id).sort());
  }
  assert.deepEqual(parentReceipts.map(receipt => canonicalForensicJson(getForensicReceipt(receipt.id))), preserved);
});

test("F8.1 offline verifier rejects coherent source/parent/native/display metadata substitutions without rewriting original seals", async () => {
  const fixture = await sealedCaptureResidual();
  const exported = await exportForensicReceipt(fixture.receipt.id, { includeOriginals: true });
  const controls = [
    { name: "source-acquisition-id", mutate: docs => { docs["acquisitions.json"].find(e => e.original.id === fixture.evidence[1].original.id).id = randomUUID(); } },
    { name: "exact-parent-material", mutate: docs => {
      const id = fixture.resolved.parameters.sources[0].jpeg.specId;
      const entry = docs["lineage-experiments.json"].find(e => e.id === id);
      entry.materialJson += " "; entry.sha256 = forensicByteHash(entry.materialJson);
    } },
    { name: "native-frame-name", mutate: docs => {
      const raw = fixture.resolved.parameters.sources[0].nativeArtifact;
      docs["derivations.json"].find(d => d.output.id === raw.id).outputName = "substituted.raw";
    } },
    { name: "parent-report-name", mutate: docs => {
      const report = fixture.resolved.parameters.sources[1].jpeg.reportArtifact;
      docs["derivations.json"].find(d => d.output.id === report.id).outputName = "substituted-parent.json";
    } },
    { name: "child-report-name", mutate: docs => { docs["derivations.json"].find(d => d.output.id === fixture.reportArtifact.id).outputName = "substituted-report.json"; } },
    { name: "source-specific-preview", mutate: docs => {
      const previews = docs["derivations.json"].filter(d => d.attemptId === fixture.attempt.id && d.output.role === "display-proxy");
      [previews[0].evidenceId, previews[1].evidenceId] = [previews[1].evidenceId, previews[0].evidenceId];
    } },
  ];
  for (const control of controls) {
    const changed = path.join(forensicRoots().scratch, `${control.name}-${randomUUID()}.tar`);
    await rewriteMetadata(archivePath(exported), changed, control.mutate);
    const result = verify(changed);
    assert.equal(result.status, 1, `${control.name}: ${result.stdout}`);
    assert.match(result.stderr, /capture residual parent integrity:|derivation authority differs/, `${control.name}: ${result.stderr}`);
  }
});

test("F8.1 independent offline recomputation refuses coherently sealed incorrect measurement totals", async () => {
  const fixture = await sealedCaptureResidual({ validate: false, reportChange: report => {
    // All easy algebra remains plausible and both report/stdout receive this
    // change. Only recomputation of retained native bytes can disprove it.
    report.measurements.QA = "0"; report.measurements.QB = "0"; report.measurements.QAB = "0";
    report.measurements.QD = "0";
    for (const key of ["varianceA", "varianceB", "covariance", "halfDifferenceEnergy"])
      report.measurements[key] = { numerator: "0", denominator: "1" };
    report.measurements.repeatabilityInterpretation = "UNAVAILABLE — ZERO RESIDUAL VARIANCE";
  }, stdoutChange: stdout => {
    stdout.measurements.QA = "0"; stdout.measurements.QB = "0"; stdout.measurements.QAB = "0"; stdout.measurements.QD = "0";
    for (const key of ["varianceA", "varianceB", "covariance", "halfDifferenceEnergy"])
      stdout.measurements[key] = { numerator: "0", denominator: "1" };
    stdout.measurements.repeatabilityInterpretation = "UNAVAILABLE — ZERO RESIDUAL VARIANCE";
  } });
  const exported = await exportForensicReceipt(fixture.receipt.id, { includeOriginals: true });
  const result = verify(archivePath(exported), exported.sha256);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /capture residual parent integrity: fixed residual arithmetic does not recompute/);
});
