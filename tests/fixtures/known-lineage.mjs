/** Actual isolated acquisition/append-only notes; supplied numerical bytes and
 * declaration text are engineering fixtures, not external execution evidence. */
import { forensicHash } from "@/lib/forensics/canonical";
import { acquireEvidence, createForensicCase } from "@/lib/forensics/store";
import { readArtifactBytes } from "@/lib/forensics/storage";
import { createKnownLineage } from "@/lib/forensics/known-lineage-server";
export const lineageContext = { buildSha: forensicHash({ fixture: "F13.1 known declarations" }), buildIdentity: { fixture: "F13.1 known declarations" }, hostQualification: { fixture: true } };
export const lineageOperation = { name: "Supplied controlled rewrite", tool: "Owned fixture generator", toolVersion: "1", description: "A supplied assertion about controlled bytes; actual external transformation execution remains UNKNOWN." };
export const lineageEndpoint = evidence => ({ evidenceId: evidence.id, artifact: structuredClone(evidence.original) });
export async function acquireLineageEvidence(caseId, bytes, originalFilename = "supplied-opaque.bin", declaredMime = null) {
  return acquireEvidence({ caseId, originalFilename, declaredMime, sourceMethod: "upload", ...lineageContext }, (async function* () { yield Buffer.from(bytes); })());
}
export async function acquireKnownLineageFixture(options = {}) {
  const caseRecord = options.caseRecord ?? createForensicCase({ title: "F13.1 supplied declaration controls; no causal attribution" });
  const sourceBytes = options.sourceBytes ?? (options.sourceEvidence ? await readArtifactBytes(options.sourceEvidence.original) : Buffer.from("owned source control\n"));
  const source = options.sourceEvidence ?? await acquireLineageEvidence(caseRecord.id, sourceBytes, "supplied-source.bin");
  const targetBytes = options.targetBytes ?? (options.equalBytes ? Buffer.from(sourceBytes) : Buffer.from("owned changed target control\n"));
  const target = options.targetEvidence ?? await acquireLineageEvidence(caseRecord.id, targetBytes, "supplied-target.bin");
  const operation = options.operation === undefined ? structuredClone(lineageOperation) : options.operation;
  const manifestMaterial = { schema: "forensic-known-transformation-manifest/v1", source: { sha256: source.original.sha256, byteLength: source.original.byteLength }, target: { sha256: target.original.sha256, byteLength: target.original.byteLength }, operation, documentation: "Supplied controlled JSON documentation; external authorship is unverified." };
  const manifestEvidence = options.withManifest ? await acquireLineageEvidence(caseRecord.id, options.manifestBytes ?? Buffer.from(JSON.stringify(manifestMaterial)), "supplied-manifest.json", "application/json") : null;
  const input = { source: lineageEndpoint(source), target: lineageEndpoint(target), operation, manifest: manifestEvidence ? lineageEndpoint(manifestEvidence) : null, note: "Controlled engineering declaration, not scientific execution proof.", supersedes: null };
  const view = options.record === false ? null : await createKnownLineage(caseRecord.id, input);
  return { caseRecord, source, target, sourceBytes, targetBytes, manifestEvidence, manifestMaterial, input, view };
}
