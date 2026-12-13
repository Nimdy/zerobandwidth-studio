import "server-only";
import { randomUUID, createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { cockpitDb } from "@/lib/server/sqlite";
import { canonicalForensicJson, forensicByteHash, forensicHash } from "./canonical";
import { ForensicError, forensicId, type ArtifactRef } from "./contracts";
import { appendForensicAudit, getEvidence, getExperimentSpec, listCaseDerivations, withForensicWriteFence } from "./store";
import { createExportFile, forensicRoots, hashForensicFile } from "./storage";
import { exportForensicReceipt, getForensicExport, readExportBundle, type ForensicExportRecord } from "./export";
import { assertCaseReportCurrent, buildCaseReport } from "./case-report-server";
import { parseCaseReportSnapshot } from "./case-report-contracts";
import { renderCaseReport } from "./case-report-render";
import { CASE_REPORT_LIMITS as LIMITS, type CaseReportSnapshot } from "./case-report-types";
import { buildCaseReportPrint } from "./case-report-print-server";
import { parseCaseReportPrint } from "./case-report-print-contracts";
import { renderCaseReportPrint } from "./case-report-print-render";
import { CASE_REPORT_PRINT_LIMITS as PRINT_LIMITS, type CaseReportPrintPresentation, type CaseReportPrintVisualBytes } from "./case-report-print-types";

export interface CaseReportNestedExport { readonly path: string; readonly exportId: string; readonly receiptId: string;
  readonly receiptSha256: string; readonly sha256: string; readonly byteLength: number; readonly includeOriginals: boolean;
  readonly knownTransformationIds: readonly string[] }
export interface CaseReportExport { readonly record: ForensicExportRecord; readonly report: CaseReportSnapshot;
  readonly reportSha256: string; readonly selectionSha256: string; readonly html: string; readonly nestedExports: readonly CaseReportNestedExport[];
  readonly archiveSchema?: "forensic-case-export/v2"; readonly printHtml?: string; readonly printPresentation?: CaseReportPrintPresentation;
  readonly printSummary?: { readonly schema: "forensic-case-print/v1"; readonly reportSha256: string; readonly htmlSha256: string;
    readonly visuals: readonly { readonly path: string; readonly sha256: string; readonly byteLength: number }[] } }
interface Entry { path: string; sha256: string; byteLength: number; bytes?: Buffer; nested?: CaseReportNestedExport }
const SCHEMA = "forensic-case-export/v1";
const PRINT_SCHEMA = "forensic-case-export/v2";
const SCOPE = "SELECTED_RECORDS_ONLY; INTEGRITY_RELATIVE_TO_PACKAGE; NO_AUTHENTICITY_OR_WHOLE_CASE_CLAIM";
const equal = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
const invalid: (message: string, status?: number) => never = (message, status = 409) => { throw new ForensicError(`Case report export: ${message}`, status, "case-report-export-integrity"); };
const padded = (bytes: number) => 512 + Math.ceil(bytes / 512) * 512;
function memberName(name: string): void { if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(name) || name.split("/").some(p => !p || p === "." || p === "..")) invalid("Unsafe USTAR member."); }
function header(name: string, length: number): Buffer {
  memberName(name); if (!Number.isSafeInteger(length) || length < 0 || length > LIMITS.maxPackageBytes) invalid("Member exceeds the bounded case package.", 413);
  const out = Buffer.alloc(512), put = (at: number, size: number, value: string) => out.write(value, at, Math.min(size, Buffer.byteLength(value)), "utf8");
  const oct = (at: number, size: number, value: number) => put(at, size, `${value.toString(8).padStart(size - 1, "0")}\0`);
  put(0, 100, name); oct(100, 8, 0o440); oct(108, 8, 0); oct(116, 8, 0); oct(124, 12, length); oct(136, 12, 0);
  out.fill(32, 148, 156); put(156, 1, "0"); put(257, 6, "ustar\0"); put(263, 2, "00"); put(148, 8, `${[...out].reduce((n, b) => n + b, 0).toString(8).padStart(6, "0")}\0 `); return out;
}
function json(name: string, value: unknown): Entry { const bytes = Buffer.from(canonicalForensicJson(value)); return { path: name, bytes, sha256: forensicByteHash(bytes), byteLength: bytes.length }; }

/** Metadata-only closure bound, before creating any nested export row/file.
 * It duplicates no derived permission: the unchanged receipt exporter remains
 * the authoritative native/lineage verifier before any package is published. */
async function preflight(report: CaseReportSnapshot, printable = false): Promise<{ assigned: string[][]; memberBound: number }> {
  const derivations = listCaseDerivations(report.case.id), byOutput = new Map(derivations.map(row => [row.output.id, row]));
  const verifierBytes = (await fs.stat(path.join(process.cwd(), "scripts/verify-forensic-bundle.py"))).size;
  let aggregate = 1024 + padded(LIMITS.maxMetadataBytes) + padded(LIMITS.maxHtmlBytes) + padded(verifierBytes) + padded(8192) + padded(1024 * 1024) + padded(65);
  let memberBound = 6; const assigned = report.receipts.map(() => [] as string[]);
  if (printable) { aggregate += padded(PRINT_LIMITS.maxMetadataBytes) + padded(PRINT_LIMITS.maxHtmlBytes) + PRINT_LIMITS.maxVisuals * padded(PRINT_LIMITS.maxPngBytes); memberBound += 2 + PRINT_LIMITS.maxVisuals; }
  const closures = report.receipts.map(row => {
    const artifacts = new Map<string, ArtifactRef>(), active = new Set<string>();
    function include(artifact: ArtifactRef): void {
      const old = artifacts.get(artifact.id); if (old) { if (!equal(old, artifact)) invalid("Conflicting retained artifact identity."); return; }
      if (active.has(artifact.id)) invalid("Retained receipt lineage cycle."); active.add(artifact.id);
      if (artifact.storage === "derived") {
        const derivation = byOutput.get(artifact.id); if (!derivation || derivation.caseId !== report.case.id || !equal(derivation.output, artifact)) invalid("Missing exact retained derivation.");
        derivation.parents.forEach(include);
      }
      active.delete(artifact.id); artifacts.set(artifact.id, artifact);
    }
    [...row.receipt.inputs, ...row.receipt.outputs].forEach(include); return { artifacts, include };
  });
  // Anchor against each receipt's own prior closure, as the nested receipt export does; declared endpoints added
  // below for packaging must not make a later declaration look anchored to a receipt it does not involve.
  const anchors = closures.map(closure => [...closure.artifacts.values()]);
  for (const view of report.knownTransformations) {
    const endpoints = [view.declaration.source, view.declaration.target];
    const index = report.receipts.findIndex((row, i) => endpoints.some(endpoint => row.specification.inputs.some(input => input.evidenceId === endpoint.evidenceId) || anchors[i].some(artifact => equal(artifact, endpoint.artifact))));
    if (index < 0) invalid("Every selected transformation requires a real selected endpoint receipt.");
    assigned[index].push(view.event.id);
    for (const endpoint of [...endpoints, ...(view.declaration.manifest ? [view.declaration.manifest.endpoint] : [])]) closures[index].include(endpoint.artifact);
  }
  report.receipts.forEach((row, index) => {
    const artifacts = [...closures[index].artifacts.values()], included = new Map<string, ArtifactRef>();
    for (const artifact of artifacts) if (artifact.storage !== "originals" || report.selection.includeOriginals) included.set(artifact.sha256, artifact);
    const selectedDerivations = artifacts.filter(a => a.storage === "derived").map(a => byOutput.get(a.id)!);
    const specs = new Map([[row.specification.id, row.specification]]);
    for (const derivation of selectedDerivations) { const spec = getExperimentSpec(derivation.experimentId); if (!spec || spec.caseId !== report.case.id) invalid("Missing retained experiment."); specs.set(spec.id, spec); }
    const acquisitions = artifacts.filter(a => a.storage === "originals").map(artifact => { const evidence = getEvidence(artifact.id); if (!evidence || evidence.caseId !== report.case.id || !equal(evidence.original, artifact)) invalid("Closure original is not this case acquisition."); return evidence; });
    // Reserve the complete actual metadata plus a conservative manifest row
    // and USTAR/header budget. Dynamic UUID/date strings cannot enlarge this.
    const metadata = [row.receipt, row.specification, artifacts, selectedDerivations, acquisitions, [...specs.values()], report.knownTransformations, report.relatedAudit];
    const metadataBytes = metadata.reduce((sum, value) => sum + Buffer.byteLength(canonicalForensicJson(value)), 0);
    const members = included.size + 11; memberBound += members + 1;
    aggregate += 1024 + 2 * metadataBytes + 11 * 1024 + verifierBytes + 8192 + members * 1024;
    for (const artifact of included.values()) aggregate += padded(artifact.byteLength);
  });
  if (!Number.isSafeInteger(aggregate) || aggregate > LIMITS.maxPackageBytes || memberBound > LIMITS.maxPackageMembers) invalid("Selected nested closures exceed the aggregate 512 MiB / 20,000-member bound before export generation.", 413);
  return { assigned, memberBound };
}

/** Normative v1 creation remains available for compatibility; the HTTP owner
 * selects the separately versioned printable creator for all new reports. */
export async function createCaseReportExport(caseId: string, input: unknown): Promise<CaseReportExport> { return createCaseReportExportVersion(caseId, input, false); }
export async function createPrintableCaseReportExport(caseId: string, input: unknown): Promise<CaseReportExport> { return createCaseReportExportVersion(caseId, input, true); }
async function createCaseReportExportVersion(caseId: string, input: unknown, printable: boolean): Promise<CaseReportExport> {
  forensicId(caseId); const id = randomUUID(), createdAt = new Date().toISOString();
  const report = await buildCaseReport(caseId, input, { id, createdAt }), reportEntry = json("report.json", report);
  const html = renderCaseReport(report), htmlBytes = Buffer.from(html);
  if (reportEntry.byteLength > LIMITS.maxMetadataBytes || htmlBytes.length > LIMITS.maxHtmlBytes) invalid("Report JSON/HTML exceeds its bounded display contract.", 413);
  const { assigned } = await preflight(report, printable), print = printable ? await buildCaseReportPrint(report) : undefined;
  const nestedExports: CaseReportNestedExport[] = [];
  // Each successful call is a genuine existing export operation. Its immutable
  // row, file and audit remain retained if a later nested/outer step refuses.
  for (const [index, selected] of report.receipts.entries()) {
    const nested = await exportForensicReceipt(selected.receipt.id, { includeOriginals: report.selection.includeOriginals, ...(assigned[index].length ? { knownTransformationIds: assigned[index] } : {}) });
    nestedExports.push({ path: `receipts/${selected.receipt.id}.tar`, exportId: nested.id, receiptId: selected.receipt.id, receiptSha256: selected.receipt.receiptSha256, sha256: nested.sha256, byteLength: nested.byteLength, includeOriginals: nested.includeOriginals, knownTransformationIds: assigned[index] });
  }
  const rejoined = await buildCaseReport(caseId, input, { id, createdAt }); if (!equal(rejoined, report)) invalid("Selected immutable records/context changed before publication; completed nested exports are retained.");
  const verifier = await fs.readFile(path.join(process.cwd(), "scripts/verify-forensic-bundle.py"));
  const instructions = Buffer.from("ZeroBandwidth selected case report\n\nUse an independently trusted checkout verifier:\n  python3 scripts/verify-forensic-bundle.py /path/to/case-export.tar --expected-sha256 RETAINED_SHA256\n\nThe verifier reads plain USTAR, never extracts, executes bundled code, decodes media or uses a service. Each nested receipt retains its existing sealed measurement contract. Selection is not whole-case coverage. Supplied notes and declarations do not establish origin, execution, authenticity, trusted time or legal chain of custody. Omitted originals cannot be verified offline. Retain this outer archive SHA-256 independently; an unsigned package can be wholly substituted.\n");
  const entries: Entry[] = [reportEntry, { path: "report.html", bytes: htmlBytes, sha256: forensicByteHash(htmlBytes), byteLength: htmlBytes.length }, { path: "verify-forensic-bundle.py", bytes: verifier, sha256: forensicByteHash(verifier), byteLength: verifier.length }, { path: "VERIFY.txt", bytes: instructions, sha256: forensicByteHash(instructions), byteLength: instructions.length }];
  if (print) {
    const bytes = Buffer.from(print.html); entries.push(json("print-v1.json", print.presentation), { path: "print-v1.html", bytes, sha256: forensicByteHash(bytes), byteLength: bytes.length });
    const visuals = new Map(print.visuals.map(visual => [visual.path, visual]));
    for (const visual of visuals.values()) { const bytes = Buffer.from(visual.bytes); entries.push({ path: visual.path, bytes, sha256: forensicByteHash(bytes), byteLength: bytes.length }); }
  }
  entries.push(...nestedExports.map(nested => ({ path: nested.path, sha256: nested.sha256, byteLength: nested.byteLength, nested })));
  const schema = printable ? PRINT_SCHEMA : SCHEMA;
  const manifest = json("manifest.json", { schema, id, caseId, anchorReceiptId: report.receipts[0].receipt.id, createdAt, reportSha256: reportEntry.sha256, selectionSha256: report.selectionSha256, includeOriginals: report.selection.includeOriginals, nestedExports, files: entries.map(({ path: name, sha256, byteLength }) => ({ path: name, sha256, byteLength })), integrityScope: SCOPE });
  const digest = Buffer.from(manifest.sha256 + "\n"); entries.push(manifest, { path: "manifest.sha256", bytes: digest, sha256: forensicByteHash(digest), byteLength: digest.length });
  if (entries.reduce((sum, entry) => sum + padded(entry.byteLength), 1024) > LIMITS.maxPackageBytes) invalid("Actual nested exports exceed the bounded outer package; completed exports are retained.", 413);
  const archive = await createExportFile(id);
  const write = async (bytes: Uint8Array) => { let offset = 0; while (offset < bytes.length) { const result = await archive.handle.write(bytes, offset, bytes.length - offset); if (!result.bytesWritten) throw new Error("Case export write made no progress."); offset += result.bytesWritten; } };
  try {
    for (const entry of entries) {
      await write(header(entry.path, entry.byteLength));
      if (entry.bytes) await write(entry.bytes);
      else if (entry.nested) {
        const opened = await readExportBundle(entry.nested.exportId), reader = opened.stream.getReader(); let count = 0; const hash = createHash("sha256");
        try { while (true) { const next = await reader.read(); if (next.done) break; count += next.value.length; if (count > entry.byteLength) invalid("Nested export grew while streaming."); hash.update(next.value); await write(next.value); } }
        finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
        if (count !== entry.byteLength || hash.digest("hex") !== entry.sha256) invalid("Nested export bytes changed.");
      }
      const padding = (512 - entry.byteLength % 512) % 512; if (padding) await write(Buffer.alloc(padding));
    }
    await write(Buffer.alloc(1024)); await archive.handle.sync(); await archive.handle.chmod(0o440);
  } catch (error) { await archive.handle.close(); await fs.unlink(archive.file).catch(() => undefined); throw error; }
  await archive.handle.close();
  let record: ForensicExportRecord;
  try {
    await archive.syncParent(); const identity = await hashForensicFile(archive.file, LIMITS.maxPackageBytes);
    if (!equal(await buildCaseReport(caseId, input, { id, createdAt }), report)) invalid("Selected context changed before outer publication; genuine nested exports remain retained.");
    record = { id, caseId, receiptId: report.receipts[0].receipt.id, createdAt, ...identity, includeOriginals: report.selection.includeOriginals };
    withForensicWriteFence(undefined, () => {
      assertCaseReportCurrent(report);
      cockpitDb().prepare("INSERT INTO forensic_exports(id,case_id,receipt_id,created_at,archive_sha256,byte_length,include_originals) VALUES(?,?,?,?,?,?,?)").run(id, caseId, record.receiptId, createdAt, record.sha256, record.byteLength, Number(record.includeOriginals));
      appendForensicAudit({ id: randomUUID(), caseId, subjectId: id, kind: "export-created", actor: "cockpit", at: createdAt, details: { schema, receiptId: record.receiptId, sha256: record.sha256, byteLength: record.byteLength, includeOriginals: record.includeOriginals, reportId: id, reportSha256: reportEntry.sha256, selectionSha256: report.selectionSha256, nestedExportIds: nestedExports.map(row => row.exportId) } });
    });
  } catch (error) {
    // This UUID was exclusively created above and has no published row. Never
    // remove completed nested exports, their immutable rows/audits or old data.
    let unpublished = false;
    try { unpublished = getForensicExport(id) === null; } catch { /* Ambiguous publication retains evidence. */ }
    if (unpublished) await fs.unlink(archive.file).catch(() => undefined);
    throw error;
  }
  return { record, report, reportSha256: reportEntry.sha256, selectionSha256: report.selectionSha256, html, nestedExports,
    ...(print ? printableFields(reportEntry.sha256, print.presentation, print.html) : {}) };
}

function printableFields(reportSha256: string, presentation: CaseReportPrintPresentation, html: string): Pick<CaseReportExport, "archiveSchema" | "printPresentation" | "printHtml" | "printSummary"> {
  const visuals = new Map(presentation.visuals.map(visual => [visual.path, { path: visual.path, sha256: visual.displayArtifact.sha256, byteLength: visual.displayArtifact.byteLength }]));
  return { archiveSchema: PRINT_SCHEMA, printPresentation: presentation, printHtml: html,
    printSummary: { schema: "forensic-case-print/v1", reportSha256, htmlSha256: forensicByteHash(html), visuals: [...visuals.values()] } };
}

/** Bound metadata reads consume a verified immutable descriptor stream. Nested
 * archive bytes are hashed/discarded, never buffered, extracted or executed. */
export async function readCaseReportExport(exportId: string, caseId: string): Promise<CaseReportExport> {
  forensicId(exportId); forensicId(caseId); const record = getForensicExport(exportId);
  if (!record || record.caseId !== caseId) invalid("Selected case report not found.", 404);
  if (record.byteLength > LIMITS.maxPackageBytes) invalid("Not a bounded case-report package.", 413);
  const { stream } = await readExportBundle(exportId), reader = stream.getReader(); let pending = Buffer.alloc(0), ended = false, consumed = 0;
  async function exact(size: number): Promise<Buffer> { const chunks: Buffer[] = []; let remaining = size; while (remaining) { if (!pending.length) { const row = await reader.read(); if (row.done) { ended = true; invalid("Truncated case package."); } pending = Buffer.from(row.value); } const count = Math.min(remaining, pending.length); chunks.push(pending.subarray(0, count)); pending = pending.subarray(count); remaining -= count; consumed += count; if (consumed > LIMITS.maxPackageBytes) invalid("Case package exceeds its byte bound.", 413); } return Buffer.concat(chunks, size); }
  const files = new Map<string, { sha256: string; byteLength: number; bytes?: Buffer }>();
  try {
    while (true) {
      const raw = await exact(512); if (raw.equals(Buffer.alloc(512))) { if (!(await exact(512)).equals(Buffer.alloc(512)) || pending.length || !(await reader.read()).done) invalid("Trailing case-package bytes."); ended = true; break; }
      const octal = (field: Buffer) => { const value = field.toString("ascii").replace(/[\0 ]+$/, ""); if (!/^[0-7]+$/.test(value)) invalid("Invalid USTAR numeric field."); return parseInt(value, 8); };
      if (raw[156] !== 48 || raw.subarray(257, 265).toString("binary") !== "ustar\x0000" || raw.subarray(345, 500).some(b => b !== 0) || octal(raw.subarray(148, 156)) !== [...raw.subarray(0, 148), ...Buffer.alloc(8, 32), ...raw.subarray(156)].reduce((sum, b) => sum + b, 0)) invalid("Unsupported case-package USTAR header.");
      const name = raw.subarray(0, 100).toString("utf8").split("\0")[0]; memberName(name); if (files.has(name) || files.size >= 19) invalid("Duplicate/extra case-package member.");
      const size = octal(raw.subarray(124, 136)); if (size > LIMITS.maxPackageBytes || consumed + size + 1024 > record.byteLength) invalid("Member exceeds retained outer length.");
      const visual = /^visuals\/[0-9a-f]{64}\.png$/.test(name);
      const collect = ["manifest.json", "manifest.sha256", "report.json", "report.html", "print-v1.json", "print-v1.html"].includes(name) || visual;
      const maximum = visual ? PRINT_LIMITS.maxPngBytes : name === "print-v1.json" ? PRINT_LIMITS.maxMetadataBytes : name.endsWith(".html") ? LIMITS.maxHtmlBytes : LIMITS.maxMetadataBytes;
      if (collect && size > maximum) invalid("Metadata exceeds bounded case read.", 413);
      const hash = createHash("sha256"), chunks: Buffer[] = []; let remaining = size;
      while (remaining) { const chunk = await exact(Math.min(remaining, 256 * 1024)); hash.update(chunk); if (collect) chunks.push(chunk); remaining -= chunk.length; }
      const padding = (512 - size % 512) % 512; if (padding && (await exact(padding)).some(b => b !== 0)) invalid("Nonzero USTAR padding.");
      files.set(name, { sha256: hash.digest("hex"), byteLength: size, ...(collect ? { bytes: Buffer.concat(chunks, size) } : {}) });
    }
    if (consumed !== record.byteLength) invalid("Outer length differs.");
    const manifestBytes = files.get("manifest.json")?.bytes, digest = files.get("manifest.sha256")?.bytes; if (!manifestBytes || !digest || digest.toString("ascii") !== forensicByteHash(manifestBytes) + "\n") invalid("Case manifest digest differs.");
    const manifest = JSON.parse(manifestBytes.toString("utf8"));
    const printable = manifest.schema === PRINT_SCHEMA;
    if (printable && !equal(Object.keys(manifest).sort(), ["schema","id","caseId","anchorReceiptId","createdAt","reportSha256","selectionSha256","includeOriginals","nestedExports","files","integrityScope"].sort())) invalid("Closed versioned print manifest fields differ.");
    if ((!printable && manifest.schema !== SCHEMA) || files.size > (printable ? 19 : 14) || manifest.id !== exportId || manifest.caseId !== caseId || manifest.anchorReceiptId !== record.receiptId || manifest.createdAt !== record.createdAt || manifest.includeOriginals !== record.includeOriginals || manifest.integrityScope !== SCOPE || !Array.isArray(manifest.files) || !Array.isArray(manifest.nestedExports)) invalid("Retained record/manifest differs.");
    const expected = new Set(["manifest.json", "manifest.sha256"]);
    for (const file of manifest.files) { if (expected.has(file.path) || !equal({ sha256: files.get(file.path)?.sha256, byteLength: files.get(file.path)?.byteLength }, { sha256: file.sha256, byteLength: file.byteLength })) invalid("Case member digest differs."); expected.add(file.path); }
    if (!equal([...expected].sort(), [...files.keys()].sort())) invalid("Unmanifested case-package member.");
    const reportBytes = files.get("report.json")?.bytes, htmlBytes = files.get("report.html")?.bytes; if (!reportBytes || !htmlBytes) invalid("Missing retained report.");
    const report = parseCaseReportSnapshot(JSON.parse(reportBytes.toString("utf8"))), html = htmlBytes.toString("utf8");
    if (canonicalForensicJson(report) !== reportBytes.toString("utf8") || report.id !== exportId || report.case.id !== caseId || report.selectionSha256 !== manifest.selectionSha256 || forensicByteHash(reportBytes) !== manifest.reportSha256 || renderCaseReport(report) !== html || report.selection.includeOriginals !== record.includeOriginals) invalid("Retained report/HTML/source selection differs.");
    if (manifest.nestedExports.length !== report.receipts.length || manifest.nestedExports.some((nested: CaseReportNestedExport, index: number) => nested.receiptId !== report.receipts[index].receipt.id || nested.receiptSha256 !== report.receipts[index].receipt.receiptSha256 || nested.path !== `receipts/${nested.receiptId}.tar` || nested.includeOriginals !== record.includeOriginals || !equal({ sha256: files.get(nested.path)?.sha256, byteLength: files.get(nested.path)?.byteLength }, { sha256: nested.sha256, byteLength: nested.byteLength }))) invalid("Retained nested receipt closure differs.");
    const base = { record, report, reportSha256: manifest.reportSha256, selectionSha256: report.selectionSha256, html, nestedExports: manifest.nestedExports };
    const fixed = ["manifest.json", "manifest.sha256", "report.json", "report.html", "verify-forensic-bundle.py", "VERIFY.txt", ...manifest.nestedExports.map((nested: CaseReportNestedExport) => nested.path)];
    if (!printable) { if (!equal([...files.keys()].sort(), fixed.sort())) invalid("Arbitrary legacy case-package member."); return base; }
    const metadata = files.get("print-v1.json")?.bytes, printHtml = files.get("print-v1.html")?.bytes;
    if (!metadata || !printHtml) invalid("Missing versioned concise print representation.");
    const proposed = JSON.parse(metadata.toString("utf8")) as CaseReportPrintPresentation;
    if (!Array.isArray(proposed.visuals) || proposed.visuals.length > PRINT_LIMITS.maxVisuals) invalid("Invalid print visual count.");
    const byteRecords: CaseReportPrintVisualBytes[] = proposed.visuals.map(visual => {
      const bytes = files.get(visual.path)?.bytes; if (!bytes) invalid("Missing exact governed print PNG."); return { ...visual, bytes };
    });
    const presentation = parseCaseReportPrint(proposed, report, byteRecords);
    if (canonicalForensicJson(presentation) !== metadata.toString("utf8") || !equal([...files.keys()].sort(), [...new Set([...fixed, "print-v1.json", "print-v1.html", ...presentation.visuals.map(v => v.path)])].sort())) invalid("Extra print members or noncanonical presentation metadata.");
    // Rejoin immutable native reports/derivations through their existing closed
    // readers. A coherently resealed presentation cannot invent frame timing,
    // decoder identities or ancestry while keeping the PNG/raw hashes intact.
    const retained = await buildCaseReportPrint(report);
    if (!equal(retained.presentation, presentation) || retained.visuals.some((visual, index) => !Buffer.from(visual.bytes).equals(Buffer.from(byteRecords[index]?.bytes ?? [])))) invalid("Print presentation differs from its actual retained native reports and governed displays.");
    const rendered = renderCaseReportPrint(report, presentation, byteRecords);
    if (!Buffer.from(rendered, "utf8").equals(printHtml)) invalid("Fixed concise print HTML differs from the selected report and governed PNG bytes.");
    return { ...base, ...printableFields(manifest.reportSha256, presentation, rendered) };
  } finally { if (!ended) await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
