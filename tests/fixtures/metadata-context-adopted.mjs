/** Constructed parser observations in real disposable custody, not native
 * ExifTool/FFprobe execution or capture evidence. No original is decoded. */
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicByteHash, forensicHash } from "@/lib/forensics/canonical";

const cpu = { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false };
const sourceInvocation = { version: "source-relative/v1", argument: "{source}", workingDirectory: "{source-parent}" };
const exifPin = { executableSha256: "e134a46a291a0a503940c7ac26c58438b180fed8147d3b6cb8a3747627c99c37", scriptSha256: "a6b8018093845ac93011307bac4ab630d6604b2365fc7f66bb88c88d7dedb5ed", versionOutput: "13.59" };
const probePin = { executableSha256: "94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c", versionOutput: "ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers" };
const prefix = ["-v", "error", "-threads", "1", "-max_alloc", "67108864", "-max_pixels", "16777216", "-protocol_whitelist", "file,pipe"];
const headerEntries = "format=nb_streams,nb_programs,format_name,format_long_name,start_time,duration,size,bit_rate,probe_score:format_tags:stream:program:chapter";
const observedDate = "2021:02:03 04:05:06";
export { observedDate as metadataDeclaredDate };

function projection(kind, version, raw, packets, source, maxPackets) {
  // Cross-language transcription boundary: the fixture does not call the TS
  // reconstruction/validation implementation under test and launches no parser.
  const script = `import json,sys;sys.path.insert(0,'forensics-server');import metadata_projection as m;from metadata_comparisons import metadata_disagreements
v=json.loads(sys.argv[1]);kind=v['kind'];raw=v['raw'];source=v['source']
if v['version']=='2':
 report=m.metadata_report(raw,source,source['sha256']) if kind=='metadata' else m.container_report(raw,v['packets'],source,v['maxPackets'])
 limits=m.METADATA_LIMITATIONS if kind=='metadata' else m.CONTAINER_LIMITATIONS
elif kind=='metadata':
 normalized=[{k:x for k,x in r.items() if k!='SourceFile' and not k.startswith('File:')}for r in raw]
 report=dict(raw=raw,normalized=normalized,metadataComparisons=metadata_disagreements(normalized),normalization='omit scratch pathname and host File:* attributes; retain embedded namespaces and numeric values')
 limits=['Missing metadata alone is not suspicious.','Embedded dates/GPS/software fields are untrusted declarations; no trust in acquisition time.','Only six explicit EXIF/XMP property families are compared; missing or incomparable declarations are not contradictions.']
else:
 report=dict(container=raw,packetSample=v['packets'],packetSampleLimit=v['maxPackets'],coverage=m.COVERAGE);limits=['Encoder/muxer strings are reported metadata, not proof of origin.','Trailing bytes and complete GOP behavior are not certified by this bounded sample.']
print(json.dumps(dict(report=report,limitations=limits)))`;
  const result = spawnSync("python3", ["-B", "-c", script, JSON.stringify({ kind, version, raw, packets, source, maxPackets })], { encoding: "utf8", maxBuffer: 8 * 1024 ** 2, timeout: 20000 });
  if (result.status !== 0) throw Error(`Manual metadata projection fixture failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}
function findingsFor(kind, version, report, source) {
  const scope = version === "2" ? { ...source, identityBasis: "existing acquired original; acquisition information remains in its intake record" } : {};
  const rows = kind === "metadata" ? [["embedded-metadata", report.normalized, "observation", null], ...(version === "2" ? [["metadata-parser-properties", report.parserProperties, "observation", null], ["metadata-composite-derived", report.compositeDerived, "observation", null]] : [])] : [["container-reported", report.container, "observation", null], ["packet-count", report.packetSample.packets.length, "measurement", "count"]];
  return rows.map(([id, value, kind_, unit]) => ({ id, name: id, kind: kind_, value, unit, method: version === "2" ? `${kind}/v2` : "forensics-cpu-reference/v1", scope: { ...scope }, limitations: [], supportingEvidence: [], contradictingEvidence: [] }));
}
export async function adoptedMetadataContext({ analyzerId = "metadata", version = "2", caseRecord, evidence: existingEvidence, mutate, sealedAt, completion = "complete", emptyFailure = false, stderr = Buffer.alloc(0) } = {}) {
  const c = caseRecord ?? store.createForensicCase({ title: "Manual metadata/container custody control; no native parser execution" });
  const buildIdentity = { fixture: "Constructed parser observations; no native parser execution or capture evidence" };
  const bytes = existingEvidence ? null : await readFile("tests/fixtures/forensics/jpeg-structure/original-q50.jpg");
  const evidence = existingEvidence ?? await store.acquireEvidence({ caseId: c.id, originalFilename: "manual-metadata-control.jpg", declaredMime: "image/jpeg", sourceMethod: "upload", buildIdentity, buildSha: forensicHash(buildIdentity), hostQualification: { fixture: true } }, (async function* () { yield bytes; })());
  assertContext(c, evidence);
  const source = { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength }, now = new Date().toISOString(), parameters = analyzerId === "metadata" ? {} : { maxPackets: 16 }, analyzer = { id: analyzerId, version, implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64) };
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: c.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer, parameters, parametersSha256: forensicHash(parameters), resources: { ...cpu }, createdAt: now }, spec = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: c.id, experimentId: spec.id, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: { fixture: "manual parser observations; no native execution" } }); store.transitionAttempt(attempt.id, "queued", "running");
  const locator = version === "2" ? `./${source.sha256}` : `/historical/private/originals/${source.sha256}`;
  const raw = analyzerId === "metadata" ? [{ SourceFile: locator, "ExifIFD:DateTimeOriginal": observedDate, "IFD0:Orientation": 6, "XMP-tiff:Orientation": 6, "File:FileType": "JPEG", "ExifTool:ExifToolVersion": 13.59, "Composite:ImageSize": "64 48", "XMP-dc:Description": "/embedded/private/author/path", ...(version === "1" ? { "System:FileModifyDate": "2035:12:31 23:59:59+00:00" } : {}) }] : { streams: [{ index: 0, codec_type: "video", codec_name: "mjpeg", width: 64, height: 48 }], programs: [], chapters: [], format: { format_name: "jpeg_pipe", nb_streams: 1, size: String(source.byteLength), tags: { comment: "/embedded/private/author/path" }, ...(version === "1" ? { filename: locator } : {}) } }, packets = { packets: [{ codec_type: "video", stream_index: 0, pts: 0, duration: 1, flags: "K_" }] };
  const built = projection(analyzerId, version, raw, packets, source, parameters.maxPackets), report = built.report, limitations = built.limitations, findings = findingsFor(analyzerId, version, report, source);
  const args = analyzerId === "metadata" ? [["{tool-script}", "-config", "", "-json", "-G1", "-struct", "-n", "-a", ...(version === "2" ? ["--System:all"] : []), "{source}"]] : [[...prefix, "-show_format", "-show_streams", "-show_programs", "-show_chapters", ...(version === "2" ? ["-show_entries", headerEntries] : []), "-of", "json", "{source}"], [...prefix, "-read_intervals", "%+#16", "-show_packets", ...(version === "2" ? ["-show_entries", "packet"] : []), "-of", "json", "{source}"]];
  const execution = { isolation: "landlock-seccomp-cgroup/v1", network: "denied", resources: { ...cpu }, error: emptyFailure ? { code: "manual-failure", message: "Constructed failure control; no parser ran" } : null, fixture: "Manual custody test; command records constructed, not executed", commands: emptyFailure ? [] : args.map((arguments_, i) => ({ tool: analyzerId === "metadata" ? "exiftool" : "ffprobe", ...(analyzerId === "metadata" ? { ...exifPin } : { ...probePin }), arguments: arguments_, returnCode: 0, stdout: `command-0${i + 1}.stdout`, stderr: `command-0${i + 1}.stderr`, fileByteCap: 4194304, ...(version === "2" ? { sourceInvocation: { ...sourceInvocation } } : {}) })) };
  if (version === "1" && analyzerId === "metadata" && execution.commands.length) delete execution.commands[0].scriptSha256;
  mutate?.({ raw, packets, report, findings, limitations, execution, spec, evidence });
  const blobs = emptyFailure ? {} : { "command-01.stdout": Buffer.from(JSON.stringify(raw)), "command-01.stderr": stderr, ...(analyzerId === "container" ? { "command-02.stdout": Buffer.from(JSON.stringify(packets)), "command-02.stderr": Buffer.alloc(0) } : {}), "report.json": Buffer.from(JSON.stringify(report)) };
  const scratch = await createAttemptScratch(attempt.id), outputs = [], byName = {};
  for (const [name, value] of Object.entries(blobs)) { await writeFile(path.join(scratch.outputs, name), value); const artifact = await store.adoptDerivedArtifact({ caseId: c.id, evidenceId: evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer, parametersSha256: spec.parametersSha256, parents: [evidence.original], role: "analysis-report", expected: { sha256: forensicByteHash(value), byteLength: value.length } }, name); outputs.push(artifact); byName[name] = artifact; }
  const receipt = await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId: c.id, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: [evidence.original], analyzer, environmentSha256: analyzer.environmentSha256, execution: { service: execution }, outputs, findings: emptyFailure ? [] : findings, limitations, completion: emptyFailure ? "failed" : completion, sealedAt: sealedAt ?? now }, undefined, { status: emptyFailure || completion !== "complete" ? "failed" : "succeeded", details: { fixture: true } });
  return { c, caseRecord: c, evidence, spec, attempt: store.getAttempt(attempt.id), receipt, report, raw, packets, findings, limitations, execution, outputs, blobs, byName, detail: store.getCaseDetail(c.id) };
}
function assertContext(c, evidence) { if (c.id !== evidence.caseId) throw Error("Manual metadata fixture requires one exact case/source"); }
