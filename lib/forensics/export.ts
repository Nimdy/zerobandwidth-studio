import "server-only";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { cockpitDb } from "@/lib/server/sqlite";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { canonicalForensicJson, forensicByteHash, forensicHash } from "./canonical";
import { ForensicError, forensicId, type ArtifactRef, type Derivation, type ForensicAuditEvent } from "./contracts";
import { appendForensicAudit, getForensicReceipt, getExperimentSpec, getEvidence, isVideoInspectionDisplayParent, isCaptureResidualDisplayParent, isAudioInspectionDisplayParent, isAudioWindowDisplayParent, isVideoWindowDisplayParent, listCaseDerivations, listEvidence, withForensicWriteFence } from "./store";
import { createExportFile, forensicRoots, hashForensicFile, verifyArtifact, openVerifiedForensicFile } from "./storage";
import type { KnownLineageView } from "./known-lineage-types";

export const FORENSIC_EXPORT_MAX_BYTES = 4 * 1024 ** 3;
export interface ForensicExportRecord { readonly id: string; readonly caseId: string; readonly receiptId: string; readonly createdAt: string; readonly sha256: string; readonly byteLength: number; readonly includeOriginals: boolean }
interface BundleEntry { path: string; sha256: string; byteLength: number; bytes?: Buffer; artifact?: ArtifactRef }

function tarHeader(name: string, length: number): Buffer {
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(name) || name.split("/").some((p) => p === ".." || p === "." || !p)) throw new ForensicError("Unsafe export member name.");
  if (!Number.isSafeInteger(length) || length < 0 || length > FORENSIC_EXPORT_MAX_BYTES) throw new ForensicError("Export member exceeds its qualified bound.", 413);
  const header = Buffer.alloc(512);
  const string = (offset: number, size: number, value: string) => header.write(value, offset, Math.min(size, Buffer.byteLength(value)), "utf8");
  const octal = (offset: number, size: number, value: number) => string(offset, size, `${value.toString(8).padStart(size - 1, "0")}\0`);
  string(0, 100, name); octal(100, 8, 0o440); octal(108, 8, 0); octal(116, 8, 0); octal(124, 12, length); octal(136, 12, 0);
  header.fill(32, 148, 156); string(156, 1, "0"); string(257, 6, "ustar\0"); string(263, 2, "00");
  const checksum = [...header].reduce((sum, byte) => sum + byte, 0); string(148, 8, `${checksum.toString(8).padStart(6, "0")}\0 `);
  return header;
}
function jsonEntry(name: string, value: unknown): BundleEntry {
  const bytes = Buffer.from(canonicalForensicJson(value), "utf8"); return { path: name, bytes, byteLength: bytes.length, sha256: forensicByteHash(bytes) };
}

/** Original inclusion is an explicit boolean; no preview/download route silently exposes originals. */
export async function exportForensicReceipt(receiptId: string, options: { includeOriginals: boolean; knownTransformationIds?: readonly string[] }): Promise<ForensicExportRecord> {
  forensicId(receiptId);
  if (!options || Object.keys(options).some(key => !["includeOriginals", "knownTransformationIds"].includes(key)) || typeof options.includeOriginals !== "boolean") throw new ForensicError("Explicit includeOriginals boolean is required.");
  const selected = options.knownTransformationIds ?? [];
  if (Object.hasOwn(options, "knownTransformationIds") && !Array.isArray(options.knownTransformationIds) || !Array.isArray(selected) || selected.length > 8 || new Set(selected).size !== selected.length) throw new ForensicError("Select at most eight unique known-transformation identifiers.");
  selected.forEach(forensicId);
  const receipt = getForensicReceipt(receiptId);
  if (!receipt) throw new ForensicError("Sealed forensic receipt not found.", 404);
  const spec = getExperimentSpec(receipt.experimentId);
  if (!spec || spec.specSha256 !== receipt.specSha256) throw new ForensicError("Receipt experiment no longer verifies.", 409);
  if (receipt.analyzer.id === "audio-inspection" && (receipt.completion === "complete" || receipt.analyzer.version === "2")) {
    const { readAudioInspection } = await import("./audio-read-server");
    await readAudioInspection(receipt.id, receipt.caseId);
  }
  if (receipt.analyzer.id === "audio-navigation") {
    const { readAudioNavigation } = await import("./audio-navigation-read-server");
    await readAudioNavigation(receipt.id, receipt.caseId);
  }
  if (receipt.analyzer.id === "audio-window-inspection") {
    const { readAudioWindowInspection } = await import("./audio-window-read-server");
    await readAudioWindowInspection(receipt.id, receipt.caseId);
  }
  if (receipt.analyzer.id === "video-window-inspection") {
    const { readVideoWindowInspection } = await import("./video-window-read-server");
    await readVideoWindowInspection(receipt.id, receipt.caseId);
  }
  if ((receipt.analyzer.id === "metadata" || receipt.analyzer.id === "container") && receipt.analyzer.version === "2") {
    const { validateMetadataContextReceipt } = await import("./metadata-context-read-server");
    await validateMetadataContextReceipt(receipt, spec);
  }
  if (receipt.analyzer.id === "capture-residual") {
    const { readCaptureResidual } = await import("./capture-residual-read-server");
    await readCaptureResidual(receipt.id, receipt.caseId);
  }
  if (receipt.analyzer.id === "visual-continuity") {
    // This analyzer grants only the exact retained output closure of one
    // sealed F7.2 receipt. Rejoin that parent before creating an export; the
    // existing recursive exporter remains the owner of artifact inclusion.
    const { readVisualContinuity } = await import("./visual-continuity-read-server");
    await readVisualContinuity(receipt.id, receipt.caseId);
  }
  const allDerivations = listCaseDerivations(receipt.caseId); const byOutput = new Map(allDerivations.map((d) => [d.output.id, d]));
  const artifacts = new Map<string, ArtifactRef>(); const derivations = new Map<string, Derivation>(); const visiting = new Set<string>();
  function include(artifact: ArtifactRef): void {
    if (visiting.has(artifact.id)) throw new ForensicError("Forensic derivation cycle refused.", 409);
    const old = artifacts.get(artifact.id);
    if (old) { if (canonicalForensicJson(old) !== canonicalForensicJson(artifact)) throw new ForensicError("Artifact ID names conflicting identities.", 409); return; }
    visiting.add(artifact.id);
    if (artifact.storage === "derived") {
      const derivation = byOutput.get(artifact.id);
      if (!derivation || canonicalForensicJson(derivation.output) !== canonicalForensicJson(artifact)) throw new ForensicError("Derived artifact has no matching lineage.", 409);
      derivations.set(derivation.id, derivation); derivation.parents.forEach(include);
    }
    visiting.delete(artifact.id); artifacts.set(artifact.id, artifact);
  }
  [...receipt.inputs, ...receipt.outputs].forEach(include);
  // Explicit declarations add acquired references only. They never become
  // measurement inputs, derivation parents or permission to read arbitrary
  // derived artifacts. Anchor against the real receipt's prior closure before
  // adding any declared references to the package.
  const receiptClosure = new Map(artifacts), relatedAudit = new Map<string, ForensicAuditEvent>(), knownTransformations: Array<KnownLineageView & { recordedByteIdentity: string; currentByteIdentity: string; referenceRole: "DECLARED_REFERENCE" }> = [];
  if (selected.length) {
    const { readKnownLineage, knownLineageContextEvents } = await import("./known-lineage-server");
    for (const id of selected) {
      const view = await readKnownLineage(receipt.caseId, id), declaration = view.declaration;
      const endpoints = [declaration.source, declaration.target];
      const anchored = endpoints.some(endpoint => spec.inputs.some(input => input.evidenceId === endpoint.evidenceId)
        || [...receiptClosure.values()].some(artifact => canonicalForensicJson(artifact) === canonicalForensicJson(endpoint.artifact)));
      if (!anchored) throw new ForensicError("A selected known transformation must involve an endpoint of this sealed receipt.", 409, "known-transformation-receipt-anchor");
      for (const endpoint of [...endpoints, ...(declaration.manifest ? [declaration.manifest.endpoint] : [])]) {
        const evidence = getEvidence(endpoint.evidenceId);
        if (!evidence || evidence.caseId !== receipt.caseId || canonicalForensicJson(evidence.original) !== canonicalForensicJson(endpoint.artifact) || endpoint.artifact.storage !== "originals" || endpoint.artifact.role !== "encoded-original") throw new ForensicError("Known-transformation references must be exact acquisitions in this case.", 409);
        include(endpoint.artifact);
      }
      const currentByteIdentity = declaration.source.artifact.sha256 === declaration.target.artifact.sha256 && declaration.source.artifact.byteLength === declaration.target.artifact.byteLength ? "SAME_SHA256_AND_LENGTH" : "DIFFERENT_SHA256_OR_LENGTH";
      knownTransformations.push({ ...view, recordedByteIdentity: declaration.byteIdentity, currentByteIdentity, referenceRole: "DECLARED_REFERENCE" });
      for (const event of knownLineageContextEvents(receipt.caseId, id)) {
        if (selected.includes(event.id)) continue;
        const prior = relatedAudit.get(event.id);
        if (prior && canonicalForensicJson(prior) !== canonicalForensicJson(event)) throw new ForensicError("Known-transformation audit context changed during export.", 409);
        relatedAudit.set(event.id, event);
      }
    }
    if (relatedAudit.size > 64) throw new ForensicError("Known-transformation export context exceeds 64 events; nothing was truncated.", 413);
    const auditContext = [...knownTransformations.map(row => row.event), ...relatedAudit.values()];
    if (auditContext.length > 64) throw new ForensicError("Known-transformation export context exceeds 64 events; nothing was truncated.", 413);
    for (const row of knownTransformations) {
      const supersededBy = auditContext.filter(event => event.kind === "supersession" && event.details.supersedes === row.event.id).map(event => event.id).sort();
      if (canonicalForensicJson(supersededBy) !== canonicalForensicJson([...row.supersededBy].sort()) || row.status !== (supersededBy.length ? "SUPERSEDED" : "CURRENT")) throw new ForensicError("Known-transformation status changed while collecting its export context.", 409);
    }
  }
  // Even omitted originals must still verify on the exporting host. Omission is
  // an explicit sharing option, not permission to export a broken local chain.
  for (const artifact of artifacts.values()) await verifyArtifact(artifact);
  const { receiptSha256, ...receiptMaterial } = receipt;
  const { specSha256: _specSha, ...specMaterial } = spec;
  const entries: BundleEntry[] = [jsonEntry("receipt.json", receiptMaterial), jsonEntry("experiment.json", specMaterial)];
  if (entries[0].sha256 !== receiptSha256 || entries[1].sha256 !== receipt.specSha256) throw new ForensicError("Export canonical identities disagree.", 409);
  const artifactManifest = [...artifacts.values()].map((artifact) => ({ artifact, file: artifact.storage === "originals" && !options.includeOriginals ? null : `artifacts/${artifact.sha256}` }));
  entries.push(jsonEntry("artifacts.json", artifactManifest)); entries.push(jsonEntry("derivations.json", [...derivations.values()]));
  const caseEvidence = listEvidence(receipt.caseId);
  const acquisitions = [...artifacts.values()].filter((artifact) => artifact.storage === "originals").map((artifact) => {
    const evidence = caseEvidence.find((entry) => entry.original.id === artifact.id);
    if (!evidence || canonicalForensicJson(evidence.original) !== canonicalForensicJson(artifact)) throw new ForensicError("Lineage original is not an acquisition in this case.", 409);
    return evidence;
  });
  entries.push(jsonEntry("acquisitions.json", acquisitions));
  if (knownTransformations.length) {
    const entry = jsonEntry("known-transformations.json", {
      schema: "forensic-known-transformations-export/v1", caseId: receipt.caseId, receiptId: receipt.id,
      statusScope: "EXPORTED_CONTEXT_ONLY", declarations: knownTransformations,
      relatedAudit: [...relatedAudit.values()].map(event => ({ event, eventSha256: forensicHash(event) })),
    });
    if (entry.byteLength > 1024 ** 2) throw new ForensicError("Known-transformation export metadata exceeds one MiB.", 413);
    entries.push(entry);
  }
  const lineageSpecs = new Map([[spec.id, spec]]);
  for (const derivation of derivations.values()) {
    const parentSpec = getExperimentSpec(derivation.experimentId);
    const parentsBound = parentSpec && (parentSpec.analyzer.id === "video-inspection" && derivation.output.role === "display-proxy"
      ? isVideoInspectionDisplayParent({ ...derivation, role: "display-proxy" }, derivation.outputName, parentSpec, allDerivations)
      : parentSpec.analyzer.id === "capture-residual" && derivation.output.role === "display-proxy"
        ? isCaptureResidualDisplayParent({ ...derivation, role: "display-proxy" }, derivation.outputName, parentSpec, allDerivations)
      : parentSpec.analyzer.id === "audio-inspection" && derivation.output.role === "display-proxy"
        ? isAudioInspectionDisplayParent({ ...derivation, role: "display-proxy" }, derivation.outputName, parentSpec, allDerivations)
      : parentSpec.analyzer.id === "audio-window-inspection" && derivation.output.role === "display-proxy"
        ? isAudioWindowDisplayParent({ ...derivation, role: "display-proxy" }, derivation.outputName, parentSpec, allDerivations)
      : parentSpec.analyzer.id === "video-window-inspection" && derivation.output.role === "display-proxy"
        ? isVideoWindowDisplayParent({ ...derivation, role: "display-proxy" }, derivation.outputName, parentSpec, allDerivations)
      : canonicalForensicJson(parentSpec.inputs.map(input => input.artifact)) === canonicalForensicJson(derivation.parents));
    if (!parentSpec || parentSpec.caseId !== receipt.caseId || derivation.caseId !== receipt.caseId || parentSpec.parametersSha256 !== derivation.parametersSha256 || canonicalForensicJson(parentSpec.analyzer) !== canonicalForensicJson(derivation.analyzer) || !parentsBound) throw new ForensicError("Derivation does not match its exact frozen experiment.", 409);
    lineageSpecs.set(parentSpec.id, parentSpec);
  }
  entries.push(jsonEntry("lineage-experiments.json", [...lineageSpecs.values()].map((entry) => {
    const { specSha256, ...material } = entry;
    return { id: entry.id, sha256: specSha256, materialJson: canonicalForensicJson(material) };
  })));
  const verifier = await fs.readFile(path.join(process.cwd(), "scripts", "verify-forensic-bundle.py"));
  entries.push({ path: "verify-forensic-bundle.py", bytes: verifier, byteLength: verifier.length, sha256: forensicByteHash(verifier) });
  const instructions = Buffer.from("ZeroBandwidth forensic integrity bundle\n\nVerify without a running Cockpit using Python 3 (standard library):\n  python3 verify-forensic-bundle.py /path/to/bundle.tar\n\nObtain the verifier from the trusted application checkout, or copy only the verifier member after checking this bundle's source. Do not execute code from an untrusted bundle. The verifier never extracts or decodes media.\n\nThe hashes establish integrity relative to this evidence package. They do not establish acquisition authenticity, a trusted timestamp, or legal chain of custody. An unsigned bundle can be wholly replaced; retain the exported SHA-256 independently. Omitted originals cannot be rehashed offline.\n", "utf8");
  entries.push({ path: "VERIFY.txt", bytes: instructions, byteLength: instructions.length, sha256: forensicByteHash(instructions) });
  const seenFiles = new Set<string>();
  for (const entry of artifactManifest) {
    if (!entry.file || seenFiles.has(entry.file)) continue;
    seenFiles.add(entry.file); entries.push({ path: entry.file, sha256: entry.artifact.sha256, byteLength: entry.artifact.byteLength, artifact: entry.artifact });
  }
  const id = randomUUID(); const createdAt = new Date().toISOString();
  const manifest = jsonEntry("manifest.json", {
    schema: "forensic-export/v1", id, caseId: receipt.caseId, receiptId, receiptSha256, includeOriginals: options.includeOriginals, createdAt,
    files: entries.map(({ path: memberPath, sha256, byteLength }) => ({ path: memberPath, sha256, byteLength })),
    integrityScope: "Integrity relative to the recorded package; no acquisition authenticity, trusted time, or legal compliance claim.",
  });
  const digest = Buffer.from(`${manifest.sha256}\n`, "ascii");
  entries.push(manifest, { path: "manifest.sha256", bytes: digest, sha256: forensicByteHash(digest), byteLength: digest.length });
  const total = entries.reduce((sum, entry) => sum + 512 + Math.ceil(entry.byteLength / 512) * 512, 1024);
  if (entries.length > 20000 || total > FORENSIC_EXPORT_MAX_BYTES) throw new ForensicError("Export exceeds the qualified 4 GiB / 20,000-member bound.", 413);
  const archive = await createExportFile(id);
  async function write(bytes: Buffer): Promise<void> { let offset = 0; while (offset < bytes.length) { const result = await archive.handle.write(bytes, offset, bytes.length - offset); if (!result.bytesWritten) throw new Error("Export write made no progress."); offset += result.bytesWritten; } }
  try {
    for (const entry of entries) {
      await write(tarHeader(entry.path, entry.byteLength));
      if (entry.bytes) await write(entry.bytes);
      else if (entry.artifact) {
        const observed = await hashForensicFile(await verifyArtifact(entry.artifact), entry.byteLength, write);
        if (observed.sha256 !== entry.sha256 || observed.byteLength !== entry.byteLength) throw new ForensicError("Artifact changed during export.", 409);
      }
      const padding = (512 - (entry.byteLength % 512)) % 512; if (padding) await write(Buffer.alloc(padding));
    }
    await write(Buffer.alloc(1024)); await archive.handle.sync(); await archive.handle.chmod(0o440);
  } catch (error) { await archive.handle.close(); await fs.unlink(archive.file).catch(() => undefined); throw error; }
  await archive.handle.close(); await archive.syncParent();
  const identity = await hashForensicFile(archive.file, FORENSIC_EXPORT_MAX_BYTES);
  const record: ForensicExportRecord = { id, caseId: receipt.caseId, receiptId, createdAt, sha256: identity.sha256, byteLength: identity.byteLength, includeOriginals: options.includeOriginals };
  withForensicWriteFence(undefined, () => {
    cockpitDb().prepare("INSERT INTO forensic_exports(id,case_id,receipt_id,created_at,archive_sha256,byte_length,include_originals) VALUES(?,?,?,?,?,?,?)").run(id, receipt.caseId, receiptId, createdAt, record.sha256, record.byteLength, Number(record.includeOriginals));
    appendForensicAudit({ id: randomUUID(), caseId: receipt.caseId, subjectId: id, kind: "export-created", actor: "cockpit", at: createdAt, details: { receiptId, sha256: record.sha256, byteLength: record.byteLength, includeOriginals: record.includeOriginals, ...(selected.length ? { knownTransformationIds: [...selected] } : {}) } });
  });
  return record;
}

export function getForensicExport(id: string): ForensicExportRecord | null {
  forensicId(id);
  try {
    return readExistingCockpitDb((db) => {
      const row = db.prepare("SELECT * FROM forensic_exports WHERE id = ?").get(id) as { id: string; case_id: string; receipt_id: string; created_at: string; archive_sha256: string; byte_length: number; include_originals: number } | undefined;
      return row ? { id: row.id, caseId: row.case_id, receiptId: row.receipt_id, createdAt: row.created_at, sha256: row.archive_sha256, byteLength: row.byte_length, includeOriginals: row.include_originals === 1 } : null;
    }) ?? null;
  } catch (error) { if (/no such table: forensic_/.test(String(error))) return null; throw error; }
}
export async function readExportBundle(id: string): Promise<{ stream: ReadableStream<Uint8Array>; byteLength: number; record: ForensicExportRecord }> {
  const record = getForensicExport(id);
  if (!record) throw new ForensicError("Forensic export not found.", 404);
  const opened = await openVerifiedForensicFile(path.join(forensicRoots().exports, `${record.id}.tar`), record);
  return { ...opened, record };
}
