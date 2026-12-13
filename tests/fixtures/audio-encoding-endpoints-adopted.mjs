/** Constructed exact PCM custody control; no decoder/helper command is executed.
 * The existing Python builders supply observations independently of the TS reader. */
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { validateAudioInspectionOutputs } from "@/lib/forensics/audio-read-server";
const cpu = { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false };

export async function adoptedAudioEncodingEndpoints({ options = {}, mutate, validate = true, emptyFailure = false, completion = "complete" } = {}) {
  const c = store.createForensicCase({ title: "Manual PCM endpoint custody control; no native execution or capture evidence" }), buildIdentity = { fixture: "Constructed parser/native observations and commands; not executed" };
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: "manual-pcm-control.bin", declaredMime: null, sourceMethod: "upload", buildIdentity, buildSha: forensicHash(buildIdentity), hostQualification: { fixture: true } }, (async function* () { yield Buffer.alloc(64, 42); })());
  const input = { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength };
  const script = `import sys,json,base64;sys.path.insert(0,'forensics-server/tests');from test_audio_encoding_endpoints_verifier import Fixture,encoded;import audio_encoding_endpoints as e
v=json.loads(sys.argv[1]);f=Fixture(**v['options']);f.parent['input']=v['input'];f.parent_raw=encoded(f.parent);f.blobs['report.json']=f.parent_raw;f.blobs['command-05.stdout']=f.parent_raw
config=json.loads(f.blobs['audio-input.json']);config['input']=v['input'];f.blobs['audio-input.json']=encoded(config)
f.endpoint=e.build_report(f.parent_raw,f.blobs['command-01.stdout'],f.blobs['audio-02-selected.raw']);f.refresh()
print(json.dumps(dict(parent=f.parent,endpoint=f.endpoint,execution=f.receipt['execution']['service'],findings=f.receipt['findings'],limitations=f.receipt['limitations'],blobs={k:base64.b64encode(b).decode()for k,b in f.blobs.items()})))`;
  const result = spawnSync("python3", ["-B", "-c", script, JSON.stringify({ options, input })], { encoding: "utf8", maxBuffer: 16 * 1024 ** 2, timeout: 20000 });
  if (result.status !== 0) throw Error(`Manual endpoint custody fixture failed: ${result.stderr}`);
  const material = JSON.parse(result.stdout), parent = material.parent, endpoint = material.endpoint, execution = material.execution, findings = material.findings, limitations = material.limitations, blobs = Object.fromEntries(Object.entries(material.blobs).map(([name, bytes]) => [name, Buffer.from(bytes, "base64")]));
  execution.fixture = "Constructed command records; no native parser/measurement command was executed";
  findings.at(-1).value = endpoint;
  const now = new Date().toISOString(), analyzer = { id: "audio-inspection", version: "2", implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64) }, parameters = structuredClone(parent.policy);
  const specValue = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: c.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer, parameters, parametersSha256: forensicHash(parameters), resources: { ...cpu }, createdAt: now }, spec = store.createExperimentSpec({ ...specValue, specSha256: forensicHash(specValue) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: c.id, experimentId: spec.id, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: { fixture: "manual observations; not execution" } }); store.transitionAttempt(attempt.id, "queued", "running");
  blobs["report.json"] = Buffer.from(JSON.stringify(parent)); blobs["command-05.stdout"] = Buffer.from(JSON.stringify(parent));
  // Bind the initial constructed component, then let negative controls substitute
  // values without automatically repairing their contrary retained identities.
  endpoint.parentComponent.report.sha256 = forensicByteHash(blobs["report.json"]); endpoint.parentComponent.report.byteLength = blobs["report.json"].length;
  mutate?.({ parent, endpoint, execution, findings, limitations, blobs, spec, evidence });
  blobs["report.json"] = Buffer.from(JSON.stringify(parent)); blobs["command-05.stdout"] = Buffer.from(JSON.stringify(parent));
  blobs["audio-encoding-endpoints.json"] = Buffer.from(JSON.stringify(endpoint)); blobs["command-06.stdout"] = Buffer.from(JSON.stringify(endpoint));
  if (emptyFailure) { execution.commands = []; execution.error = { code: "manual-failure", message: "Constructed refusal; no measurements or playback" }; }
  const scratch = await createAttemptScratch(attempt.id), outputs = [], byName = {};
  if (!emptyFailure) for (const name of Object.keys(blobs).sort()) {
    const bytes = blobs[name], role = name === "audio-03-preview.wav" ? "display-proxy" : ["audio-01-prefix.raw", "audio-02-selected.raw"].includes(name) ? "native-decoded" : "analysis-report"; await writeFile(path.join(scratch.outputs, name), bytes);
    const artifact = await store.adoptDerivedArtifact({ caseId: c.id, evidenceId: evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer, parametersSha256: spec.parametersSha256, parents: role === "display-proxy" ? [byName["audio-02-selected.raw"]] : [evidence.original], role, expected: { sha256: forensicByteHash(bytes), byteLength: bytes.length } }, name); outputs.push(artifact); byName[name] = artifact;
  }
  if (validate && !emptyFailure) await validateAudioInspectionOutputs(spec, attempt.id, outputs, execution, findings, limitations);
  const receipt = await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId: c.id, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: [evidence.original], analyzer, environmentSha256: analyzer.environmentSha256, execution: { service: execution }, outputs, findings: emptyFailure ? [] : findings, limitations, completion: emptyFailure ? "failed" : completion, sealedAt: now }, undefined, { status: emptyFailure || completion !== "complete" ? "failed" : "succeeded", details: { fixture: true } });
  return { c, caseRecord: c, evidence, spec, specification: spec, attempt: store.getAttempt(attempt.id), receipt, parent, report: parent, endpoint, execution, findings, limitations, blobs, outputs, byName, detail: store.getCaseDetail(c.id) };
}
