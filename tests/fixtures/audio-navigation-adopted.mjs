/** Independent manual PCM custody controls, not native execution evidence.
 * All store/adoption/receipt writes stay inside tests/setup.mjs disposable data.
 * The Python oracle imports no analyzer and runs no media executable. */
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { AUDIO_INSPECTION_PYTHON_SHA256 } from "@/lib/forensics/audio-types";

const oracles = new Map();
export function syntheticAudioNavigationMaterial(options = {}) {
  const key = JSON.stringify(options);
  if (!oracles.has(key)) {
    const script = "import importlib.util,json,base64,sys;from pathlib import Path;p=Path('forensics-server/tests/test_audio_navigation_verifier.py');s=importlib.util.spec_from_file_location('manual_audio_navigation_fixture',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);f=m.Fixture(**json.loads(sys.argv[1]));print(json.dumps({'original':base64.b64encode(f.original_raw).decode(),'report':f.report,'config':f.config,'execution':f.receipt['execution']['service'],'blobs':{k:base64.b64encode(v).decode() for k,v in f.blobs.items()}}))";
    const result = spawnSync("python3", ["-B", "-c", script, key], { encoding: "utf8", timeout: 20000, maxBuffer: 32 * 1024 ** 2 });
    if (result.status !== 0) throw Error(`Independent manual PCM oracle unavailable: ${result.stderr}`);
    oracles.set(key, JSON.parse(result.stdout));
  }
  const f = structuredClone(oracles.get(key));
  return { ...f, original: Buffer.from(f.original, "base64"), blobs: Object.fromEntries(Object.entries(f.blobs).map(([name, bytes]) => [name, Buffer.from(bytes, "base64")])) };
}

/** A real isolated custody chain with explicitly manual command/probe records.
 * mutate runs before report/stdout serialization, permitting coherent rehashes.
 * stdoutChange separately models a report that differs from owned stdout. */
export async function adoptedAudioNavigation({ options = {}, mutate, stdoutChange, completion = "complete", terminalStatus, emptyFailure = false, seal = true } = {}) {
  const f = syntheticAudioNavigationMaterial(options), c = store.createForensicCase({ title: "Manual audio navigation custody control; not native decode/capture evidence" });
  const buildIdentity = { fixture: "independent constructed PCM/WAVE custody oracle" };
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: "manual-pcm-custody.wav", declaredMime: "audio/wav", sourceMethod: "upload", buildIdentity, buildSha: forensicHash(buildIdentity), hostQualification: { fixture: true } }, (async function* () { yield f.original; })());
  const now = new Date().toISOString(), parameters = structuredClone(f.report.policy), analyzer = { id: "audio-navigation", version: "1", implementationSha256: "2".repeat(64), environmentSha256: "3".repeat(64) };
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: c.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer, parameters, parametersSha256: forensicHash(parameters), resources: { ...f.execution.resources }, createdAt: now };
  const spec = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: c.id, experimentId: spec.id, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: { fixture: true } }); store.transitionAttempt(attempt.id, "queued", "running");
  const report = f.report, config = f.config, blobs = f.blobs, execution = f.execution;
  report.input = { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength }; config.input = { ...report.input };
  const caps = [8388608, report.artifacts.wave.dataByteLength + 65536, 8388608, 8388608];
  execution.commands.forEach((command, index) => { command.fileByteCap = caps[index]; });
  // Construct the accepted executable identity, without pretending it ran.
  execution.commands[3].executableSha256 = AUDIO_INSPECTION_PYTHON_SHA256;
  if (emptyFailure) { execution.commands = []; execution.error = { code: terminalStatus === "cancelled" ? "cancelled" : "manual-refusal", message: "Manual failure control; no fabricated media or observations" }; }
  mutate?.({ report, config, blobs, execution, spec, evidence });
  blobs["audio-navigation-input.json"] = Buffer.from(JSON.stringify(config));
  blobs["audio-navigation-report.json"] = Buffer.from(JSON.stringify(report));
  const stdout = structuredClone(report); stdoutChange?.(stdout); blobs["command-04.stdout"] = Buffer.from(JSON.stringify(stdout));
  const scratch = await createAttemptScratch(attempt.id), outputs = [], byName = {};
  if (!emptyFailure) for (const [name, bytes] of Object.entries(blobs)) {
    await writeFile(path.join(scratch.outputs, name), bytes);
    const role = name === "audio-navigation.wav" ? "native-decoded" : ["audio-selected.wav", "audio-spectrogram.png"].includes(name) ? "display-proxy" : ["audio-navigation-report.json", "audio-frame-index.json", "audio-envelope.json"].includes(name) ? "analysis-report" : "other";
    const artifact = await store.adoptDerivedArtifact({ caseId: c.id, evidenceId: evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer, parametersSha256: spec.parametersSha256, parents: [evidence.original], role, expected: { sha256: forensicByteHash(bytes), byteLength: bytes.length } }, name);
    outputs.push(artifact); byName[name] = artifact;
  }
  const receipt = seal ? await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId: c.id, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: [evidence.original], analyzer, environmentSha256: analyzer.environmentSha256, execution: { service: execution }, outputs, findings: [], limitations: ["Manual PCM custody/reader control. Command records are constructed, not native execution evidence."], completion, sealedAt: now }, undefined, { status: terminalStatus ?? (completion === "complete" ? "succeeded" : "failed"), details: { fixture: true } }) : null;
  return { c, caseRecord: c, evidence, spec, specification: spec, attempt: store.getAttempt(attempt.id), receipt, report, config, blobs, byName, outputByName: byName, outputs, execution };
}
