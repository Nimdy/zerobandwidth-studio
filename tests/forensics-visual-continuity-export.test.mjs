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
import { sealedContinuity } from "./fixtures/visual-continuity-sealed.mjs";
import { adoptedContinuityParent } from "./fixtures/visual-continuity-adopted.mjs";

const verify = (file, expected) => spawnSync("python3", ["-I", "-B", "scripts/verify-forensic-bundle.py", file,
  ...(expected ? ["--expected-sha256", expected] : [])], { encoding: "utf8", timeout: 15000 });
const archivePath = record => path.join(forensicRoots().exports, `${record.id}.tar`);

/** Change unsigned descriptive metadata and coherently update its manifest.
 * The ORIGINAL main receipt/spec material and their seals remain immutable.
 * These controls must reach F7.3's parent semantic guard, not merely byte hashes.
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
  const receiptBytes = Buffer.from(members.get("receipt.json").bytes), specBytes = Buffer.from(members.get("experiment.json").bytes);
  mutate(documents);
  for (const [name, document] of Object.entries(documents)) if (!["manifest.json", "receipt.json", "experiment.json"].includes(name))
    members.get(name).bytes = Buffer.from(canonicalForensicJson(document));
  assert.deepEqual(members.get("receipt.json").bytes, receiptBytes);
  assert.deepEqual(members.get("experiment.json").bytes, specBytes);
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

test("F7.3 actual sealed receipt exports its exact F7.2 parent, native/PNG/support closure and verifies offline", async () => {
  const fixture = await sealedContinuity(), originalReceipt = canonicalForensicJson(getForensicReceipt(fixture.parent.receipt.id));
  for (const includeOriginals of [true, false]) {
    const exported = await exportForensicReceipt(fixture.receipt.id, { includeOriginals });
    const verified = verify(archivePath(exported), exported.sha256);
    assert.equal(verified.status, 0, verified.stderr || verified.stdout);
    const report = JSON.parse(verified.stdout);
    assert.equal(report.status, "verified");
    assert.equal(report.receiptSha256, fixture.receipt.receiptSha256);
    assert.deepEqual(report.originalsOmitted, includeOriginals ? [] : [fixture.parent.evidence.original.id]);
  }
  assert.equal(canonicalForensicJson(getForensicReceipt(fixture.parent.receipt.id)), originalReceipt);
});

test("F7.3 offline guard rejects coherent descriptive parent/frame/acquisition/output substitutions with original seals retained", async () => {
  const fixture = await sealedContinuity(), exported = await exportForensicReceipt(fixture.receipt.id, { includeOriginals: true });
  const controls = [
    {
      name: "parent-material-spelling",
      mutate: docs => {
        const entry = docs["lineage-experiments.json"].find(entry => entry.id === fixture.parent.specification.id);
        entry.materialJson += " "; // Same parsed spec, different exact material bytes.
        entry.sha256 = forensicByteHash(entry.materialJson);
      },
    },
    {
      name: "paired-frame-names",
      mutate: docs => {
        const derivations = docs["derivations.json"].filter(d => d.attemptId === fixture.parent.attempt.id);
        for (const prefix of ["frame", "preview"]) {
          const suffix = prefix === "frame" ? "raw" : "png";
          const a = derivations.find(d => d.outputName === `${prefix}-000.${suffix}`);
          const b = derivations.find(d => d.outputName === `${prefix}-001.${suffix}`);
          [a.outputName, b.outputName] = [b.outputName, a.outputName];
        }
      },
    },
    {
      name: "source-evidence-id",
      mutate: docs => { docs["acquisitions.json"].find(e => e.original.id === fixture.parent.evidence.original.id).id = randomUUID(); },
    },
    {
      name: "parent-report-name",
      mutate: docs => { docs["derivations.json"].find(d => d.output.id === fixture.parent.reportArtifact.id).outputName = "substituted-parent.json"; },
    },
    {
      name: "child-report-name",
      mutate: docs => { docs["derivations.json"].find(d => d.output.id === fixture.reportArtifact.id).outputName = "substituted-child.json"; },
    },
  ];
  for (const { name, mutate } of controls) {
    const changed = path.join(forensicRoots().scratch, `${name}-${randomUUID()}.tar`);
    await rewriteMetadata(archivePath(exported), changed, mutate);
    const rejected = verify(changed);
    assert.equal(rejected.status, 1, `${name}: ${rejected.stdout}`);
    assert.match(rejected.stderr, /visual continuity parent integrity:/, `${name}: ${rejected.stderr}`);
  }
});

test("the F7.3-only offline dispatch preserves the existing accepted F7.2 export reader", async () => {
  const parent = await adoptedContinuityParent();
  const exported = await exportForensicReceipt(parent.receipt.id, { includeOriginals: true });
  const verified = verify(archivePath(exported), exported.sha256);
  assert.equal(verified.status, 0, verified.stderr || verified.stdout);
  assert.equal(JSON.parse(verified.stdout).receiptSha256, parent.receipt.receiptSha256);
});
