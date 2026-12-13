/** Custody/reader controls only. Opaque synthetic source and an MP4 header are
 * not decoded media; real execution is validated separately on DGX. */
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
let oracle;
function manualOracle() {
  if (!oracle) {
    const script = "import importlib.util,json; from pathlib import Path; p=Path('forensics-server/tests/test_video_navigation_verifier.py'); s=importlib.util.spec_from_file_location('manual_navigation_fixture',p); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); f=m.Fixture(); print(json.dumps({'report':f.report,'execution':f.receipt['execution']['service'],'payloads':{k:v.hex() for k,v in f.payloads.items()}}))";
    const r = spawnSync("python3", ["-B", "-c", script], { encoding: "utf8", timeout: 20000 });
    if (r.status !== 0) throw Error(`Independent manual oracle unavailable: ${r.stderr}`);
    oracle = JSON.parse(r.stdout);
  }
  return structuredClone(oracle);
}
export async function adoptedNavigation({ mutate } = {}) {
  const f = manualOracle(), c = store.createForensicCase({ title: "Synthetic navigation custody control; not native media execution" });
  const source = Buffer.from("Owned opaque navigation custody fixture, not a playable original.");
  const buildIdentity = { fixture: "independent three-frame VFR/nonzero-origin oracle" };
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: "synthetic-custody.mkv", declaredMime: "video/x-matroska", sourceMethod: "upload", buildIdentity, buildSha: forensicHash(buildIdentity), hostQualification: { fixture: true } }, (async function* () { yield source; })());
  const now = new Date().toISOString(), parameters = { version: "video-navigation/v1", streamIndex: 0 }, analyzer = { id: "video-navigation", version: "1", implementationSha256: "2".repeat(64), environmentSha256: "3".repeat(64) };
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: c.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer, parameters, parametersSha256: forensicHash(parameters), resources: f.execution.resources, createdAt: now };
  const spec = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: c.id, experimentId: spec.id, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: { fixture: true } }); store.transitionAttempt(attempt.id, "queued", "running");
  const blobs = Object.fromEntries(Object.entries(f.payloads).map(([name, hex]) => [name, Buffer.from(hex, "hex")])), report = f.report;
  report.input = { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength };
  const config = JSON.parse(blobs["navigation-input.json"]); config.input = report.input;
  blobs["navigation-input.json"] = Buffer.from(JSON.stringify(config));
  f.execution.commands.forEach((command, i) => { command.fileByteCap = [8388608, 33554432, 8388608, 8388608][i]; });
  mutate?.({ report, blobs, execution: f.execution, spec });
  blobs["navigation-report.json"] = Buffer.from(JSON.stringify(report)); blobs["command-04.stdout"] = Buffer.from(JSON.stringify(report));
  const scratch = await createAttemptScratch(attempt.id), outputs = [], byName = {};
  for (const [name, bytes] of Object.entries(blobs)) {
    await writeFile(path.join(scratch.outputs, name), bytes);
    const role = name === "navigation-display.mp4" ? "display-proxy" : ["source-index.json", "display-index.json", "navigation-report.json"].includes(name) ? "analysis-report" : "other";
    const artifact = await store.adoptDerivedArtifact({ caseId: c.id, evidenceId: evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer, parametersSha256: spec.parametersSha256, parents: [evidence.original], role, expected: { sha256: forensicByteHash(bytes), byteLength: bytes.length } }, name);
    outputs.push(artifact); byName[name] = artifact;
  }
  const receipt = await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId: c.id, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: [evidence.original], analyzer, environmentSha256: analyzer.environmentSha256, execution: { service: f.execution }, outputs, findings: [], limitations: ["Synthetic custody/reader control; no native video execution."], completion: "complete", sealedAt: now }, undefined, { status: "succeeded", details: { fixture: true } });
  return { c, evidence, spec, attempt, receipt, report, blobs, byName, execution: f.execution };
}
