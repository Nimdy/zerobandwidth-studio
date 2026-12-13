import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { exportForensicReceipt } from "@/lib/forensics/export";
import { forensicRoots } from "@/lib/forensics/storage";
import { getForensicReceipt } from "@/lib/forensics/store";
import { canonicalForensicJson } from "@/lib/forensics/canonical";
import { adoptedAudioNavigation } from "./fixtures/audio-navigation-adopted.mjs";

test("the real exporter and offline verifier preserve complete audio navigation with explicit original inclusion", async () => {
  // Independent manual custody control, not native media-execution evidence.
  const f = await adoptedAudioNavigation(), before = canonicalForensicJson(getForensicReceipt(f.receipt.id));
  for (const includeOriginals of [true, false]) {
    const exported = await exportForensicReceipt(f.receipt.id, { includeOriginals });
    const verified = spawnSync("python3", ["-I", "-B", "scripts/verify-forensic-bundle.py", path.join(forensicRoots().exports, `${exported.id}.tar`), "--expected-sha256", exported.sha256], { encoding: "utf8", timeout: 30000 });
    assert.equal(verified.status, 0, verified.stderr || verified.stdout);
    const result = JSON.parse(verified.stdout);
    assert.equal(result.status, "verified"); assert.equal(result.receiptSha256, f.receipt.receiptSha256);
    assert.deepEqual(result.originalsOmitted, includeOriginals ? [] : [f.evidence.original.id]);
  }
  assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)), before);
});

test("export admission refuses coherently rehashed audio quantities that contradict retained PCM", async () => {
  const f = await adoptedAudioNavigation({ mutate: ({ report }) => {
    report.selectedChannels[0].sumQ = String(BigInt(report.selectedChannels[0].sumQ) + BigInt(1));
  } });
  const before = canonicalForensicJson(getForensicReceipt(f.receipt.id));
  await assert.rejects(exportForensicReceipt(f.receipt.id, { includeOriginals: true }), error => error.code === "audio-navigation-integrity");
  assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)), before);
});
