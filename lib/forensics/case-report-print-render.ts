import "server-only";
import { canonicalForensicJson, forensicByteHash } from "./canonical";
import { ForensicError } from "./contracts";
import { parseKnownLineageEvent } from "./known-lineage-contracts";
import { parseCaseReportSnapshot } from "./case-report-contracts";
import { parseCaseReportPrint } from "./case-report-print-contracts";
import { CASE_REPORT_PRINT_LIMITS, type CaseReportPrintPresentation, type CaseReportPrintVisualBytes } from "./case-report-print-types";
import type { CaseReportReceiptSnapshot, CaseReportSnapshot } from "./case-report-types";
import type { KnownLineageDeclaration } from "./known-lineage-types";

const e = (value: string): string => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const p = (value: string): string => `<p>${e(value)}</p>`;
/** This tiny JSON-to-text formatter consumes retained canonical fragments.
 * Numeric token spelling is preserved; no JS/Python float reserialization is
 * needed. Object fields remain named. Long arrays explicitly refer to archive.
 * It is a presentation transform, never a new numerical measurement. */
export function formatCasePrintJson(fragment: string, aliases: ReadonlyMap<string, string> = new Map(), arrayLimit = 1): string {
  let offset = 0;
  function string(): string {
    const start = offset++;
    while (offset < fragment.length) { if (fragment[offset++] === '"') return JSON.parse(fragment.slice(start, offset)) as string; if (fragment[offset - 1] === "\\") offset++; }
    throw new ForensicError("Case print contains an invalid retained string.", 409);
  }
  function value(depth: number): string {
    if (depth > 64) throw new ForensicError("Case print retained JSON nesting exceeds its bound.", 409);
    if (fragment[offset] === '"') {
      const v = string(), alias = aliases.get(v); if (alias !== undefined) return alias;
      if (v.length > 512 && arrayLimit < Number.MAX_SAFE_INTEGER) {
        try {
          const material = JSON.parse(v) as Record<string, unknown>;
          if (material && !Array.isArray(material) && typeof material.schema === "string" && material.schema.startsWith("forensic-") && typeof material.id === "string")
            return `Archival JSON material: ${material.schema}; ID ${material.id}; SHA-256 ${forensicByteHash(v)}; ${Buffer.byteLength(v, "utf8")} UTF-8 bytes. Full value retained in archival report.`;
        } catch { /* Ordinary recorded strings remain ordinary text. */ }
      }
      return v;
    }
    if (fragment[offset] === "{") {
      offset++; const entries: [string, string][] = [];
      while (fragment[offset] !== "}") { const key = string(); if (fragment[offset++] !== ":") throw new ForensicError("Invalid retained print object.", 409); entries.push([key, value(depth + 1)]); if (fragment[offset] !== ",") break; offset++; }
      if (fragment[offset++] !== "}") throw new ForensicError("Invalid retained print object.", 409);
      if (entries.length === 2 && entries[0][0] === "denominator" && entries[1][0] === "numerator") return `${entries[1][1]}/${entries[0][1]}`;
      return entries.map(([key, v]) => `${key}: ${v}`).join("; ") || "no recorded fields";
    }
    if (fragment[offset] === "[") {
      offset++; const items: string[] = []; let count = 0;
      while (fragment[offset] !== "]") { const item = value(depth + 1); if (count++ < arrayLimit) items.push(item); if (fragment[offset] !== ",") break; offset++; }
      if (fragment[offset++] !== "]") throw new ForensicError("Invalid retained print array.", 409);
      if (!count) return "none";
      return items.join(" | ") + (count > arrayLimit ? ` | ${count - arrayLimit} additional recorded entries in archival report` : "");
    }
    const match = /^(?:null|true|false|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/.exec(fragment.slice(offset));
    if (!match) throw new ForensicError("Invalid retained print scalar.", 409); offset += match[0].length;
    return match[0] === "null" ? "not recorded (null)" : match[0];
  }
  const result = value(0); if (offset !== fragment.length) throw new ForensicError("Case print retained fragment has trailing data.", 409); return result;
}

/** Frozen print-v1 HTML. The archival renderer is intentionally separate and
 * byte-unchanged. No script, external URL, original media or active decoder is
 * included. PNG bytes are the sole permitted embedded assets. */
export function renderCaseReportPrint(input: CaseReportSnapshot, metadata: CaseReportPrintPresentation, byteRecords: readonly CaseReportPrintVisualBytes[]): string {
  const report = parseCaseReportSnapshot(input), presentation = parseCaseReportPrint(metadata, report, byteRecords);
  const aliases = new Map<string, string>();
  report.sources.forEach((s, i) => { aliases.set(s.evidence.id, `S${i + 1}`); aliases.set(s.evidence.original.sha256, `S${i + 1} source SHA-256 (reference appendix)`); });
  report.receipts.forEach((row, i) => {
    aliases.set(row.receipt.id, `R${i + 1}`); aliases.set(row.receipt.receiptSha256, `R${i + 1} receipt SHA-256 (appendix)`);
    aliases.set(row.specification.id, `R${i + 1} specification (archival report)`); aliases.set(row.specification.specSha256, `R${i + 1} specification SHA-256 (archival report)`);
  });
  const fmt = (fragment: string, all = false): string => formatCasePrintJson(fragment, aliases, all ? Number.MAX_SAFE_INTEGER : 1);
  const sourceLabel = (id: string): string => aliases.get(id) ?? id;
  const receiptLabel = (id: string): string => `R${report.receipts.findIndex(row => row.receipt.id === id) + 1}`;
  const findingRefs = (row: CaseReportReceiptSnapshot, id: string): string => `${receiptLabel(row.receipt.id)} / ${id}`;
  const limits = new Map<string, Set<string>>();
  function limitation(text: string, ref: string): void { const refs = limits.get(text) ?? new Set<string>(); refs.add(ref); limits.set(text, refs); }
  for (const row of report.receipts) {
    row.receipt.limitations.forEach(text => limitation(text, receiptLabel(row.receipt.id)));
    for (const id of new Set([...row.selectedFindingIds, ...row.contextFindingIds])) row.receipt.findings.find(f => f.id === id)!.limitations.forEach(text => limitation(text, findingRefs(row, id)));
  }
  const limitId = (text: string): string => `L${[...limits.keys()].indexOf(text) + 1}`;
  const scopes = new Map<string, { row: CaseReportReceiptSnapshot; material: string; supporting: readonly string[]; contradicting: readonly string[] }>();
  function scopeRef(row: CaseReportReceiptSnapshot, id: string): string {
    const f = row.receipt.findings.find(f => f.id === id)!, m = row.findingMaterials.find(m => m.findingId === id)!;
    const key = canonicalForensicJson([row.receipt.id, m.scopeJson, f.supportingEvidence, f.contradictingEvidence]);
    if (!scopes.has(key)) scopes.set(key, { row, material: m.scopeJson, supporting: f.supportingEvidence, contradicting: f.contradictingEvidence });
    return `Q${[...scopes.keys()].indexOf(key) + 1}`;
  }
  // Scope references are assigned once in receipt/finding order, so repeated
  // UNKNOWN statements cannot multiply identical coverage/identifier text.
  for (const row of report.receipts) for (const id of new Set([...row.selectedFindingIds, ...row.contextFindingIds])) scopeRef(row, id);
  function requestedIntent(row: CaseReportReceiptSnapshot): string {
    const value = row.specification.parameters, wire = canonicalForensicJson(value);
    if (wire.length <= 1200) return fmt(wire);
    const parts: string[] = [];
    for (const key of Object.keys(value).sort()) {
      const item = value[key];
      if (item === null || typeof item === "number" || typeof item === "boolean" || typeof item === "string" && item.length <= 160 || key === "policy" && canonicalForensicJson(item).length <= 512)
        parts.push(`${key}: ${fmt(canonicalForensicJson(item))}`);
    }
    const parent = value.parent;
    if (parent && typeof parent === "object" && !Array.isArray(parent)) {
      const pins = ["receiptId", "receiptSha256", "specId", "specSha256"].filter(key => typeof parent[key] === "string").map(key => `${key}: ${fmt(canonicalForensicJson(parent[key]))}`);
      if (pins.length) parts.push(`sealed parent ${pins.join("; ")}`);
    }
    parts.push(`Full original parameters and serialized parent materials: frozen specification ${row.specification.id}; SHA-256 ${row.specification.specSha256}; retained in the archival report. This is a request reference, not a new measurement.`);
    return parts.join("; ");
  }
  function uniformMethod(row: CaseReportReceiptSnapshot): string | null {
    const methods = new Set(row.receipt.findings.map(f => f.method)); return methods.size === 1 ? [...methods][0] : null;
  }
  function finding(row: CaseReportReceiptSnapshot, id: string): string {
    const f = row.receipt.findings.find(f => f.id === id)!, m = row.findingMaterials.find(m => m.findingId === id)!;
    return `<tr><td><strong>${e(f.name)}</strong><span class="sub">${e(f.kind)}${f.id === f.name ? "" : ` · ${e(id)}`}</span>${uniformMethod(row) === null ? `<span class="sub">Method: ${e(f.method)}</span>` : ""}</td><td class="value">${e(fmt(m.valueJson))}<span class="sub">Unit: ${e(f.unit ?? "not supplied")}</span></td><td>Scope ${scopeRef(row,id)}<span class="sub">Limits: ${e(f.limitations.map(limitId).join(", ") || "receipt / report limits")}</span></td></tr>`;
  }
  const observations = report.receipts.map(row => {
    const r = row.receipt, selected = row.selectedFindingIds.filter(id => !["unknown","inference","hypothesis"].includes(r.findings.find(f => f.id === id)!.kind));
    const failures = [r.execution.error, typeof r.execution.service === "object" && r.execution.service !== null && !Array.isArray(r.execution.service) ? r.execution.service.error : null].filter(v => v !== undefined && v !== null);
    return `<section class="receipt"><h3>${e(receiptLabel(r.id))} · ${e(r.analyzer.id)} / ${e(r.analyzer.version)} <span class="status">${e(r.completion)}</span></h3>${p(`Source: ${row.sourceEvidenceIds.map(sourceLabel).join(", ")}. Selected measurements cover their recorded scopes only; whole-source coverage UNKNOWN.`)}${uniformMethod(row) !== null ? p(`Recorded method for this receipt’s findings: ${uniformMethod(row)}`) : ""}${selected.length ? `<table class="measurements"><thead><tr><th>Recorded finding</th><th>Recorded value</th><th>Scope / limits</th></tr></thead><tbody>${selected.map(id => finding(row, id)).join("")}</tbody></table>` : p("No observation or measurement selected. A failed or partial receipt supplies no fabricated values.")}${p(`Requested parameters (intent, separate from actual scope): ${requestedIntent(row)}`)}${failures.map(f => `<p class="failure">${e(`Recorded execution failure: ${fmt(canonicalForensicJson(f), true)}`)}</p>`).join("")}</section>`;
  }).join("");
  const contexts = new Map<string, { row: CaseReportReceiptSnapshot; id: string }[]>();
  for (const row of report.receipts) for (const id of row.contextFindingIds) {
    const f = row.receipt.findings.find(f => f.id === id)!, m = row.findingMaterials.find(m => m.findingId === id)!;
    const key = canonicalForensicJson([f.kind, f.method, m.valueJson, f.limitations]);
    const group = contexts.get(key) ?? []; group.push({ row, id }); contexts.set(key, group);
  }
  const contextHtml = [...contexts.values()].map(group => {
    const first = group[0], f = first.row.receipt.findings.find(f => f.id === first.id)!, m = first.row.findingMaterials.find(m => m.findingId === first.id)!;
    const memberships = new Map<string, { names: string[]; scopes: Set<string> }>();
    const byScope = new Map<string, string[]>();
    for (const { row, id } of group) { const item = row.receipt.findings.find(f => f.id === id)!, q = scopeRef(row,id), names = byScope.get(q) ?? []; names.push(item.id === item.name ? item.name : `${item.name} [${item.id}]`); byScope.set(q,names); }
    for (const [q,names] of byScope) { const key = canonicalForensicJson(names), member = memberships.get(key) ?? { names, scopes: new Set<string>() }; member.scopes.add(q); memberships.set(key,member); }
    return `<tr><td><strong>${e(f.kind)}</strong><span class="sub">Method: ${e(f.method)}</span><span class="sub">Limits: ${e(f.limitations.map(limitId).join(", ") || "receipt / report limits")}</span></td><td>${e(fmt(m.valueJson,true))}</td><td>${[...memberships.values()].map(member => `<p><strong>${e([...member.scopes].join(", "))}</strong> — ${e(member.names.join(", "))}</p>`).join("")}</td></tr>`;
  }).join("");
  const scopeHtml = [...scopes.values()].map((scope,index) => `<tr><td><strong>Q${index + 1}</strong> · ${e(receiptLabel(scope.row.receipt.id))}</td><td>${e(fmt(scope.material,true))}<span class="sub">Supporting IDs: ${e(scope.supporting.map(sourceLabel).join(", ") || "none")}; contradicting IDs: ${e(scope.contradicting.map(sourceLabel).join(", ") || "none")}</span></td></tr>`).join("");
  function declaration(d: KnownLineageDeclaration): string {
    return p(`${sourceLabel(d.source.evidenceId)} → ${sourceLabel(d.target.evidenceId)}. Support: ${d.support}. Byte identity: ${d.byteIdentity}.`)
      + p(`Declared operation: ${d.operation?.name ?? "UNKNOWN"}; tool: ${d.operation?.tool ?? "UNKNOWN"}; version: ${d.operation?.toolVersion ?? "UNKNOWN"}.`)
      + (d.operation ? p(d.operation.description) : "") + p(d.note)
      + (d.manifest ? p(`Supplied manifest ${sourceLabel(d.manifest.endpoint.evidenceId)}: ${d.manifest.material.documentation}`) : p("No matching acquired manifest supplied."))
      + p("Shared origin UNKNOWN; transformation executed UNKNOWN; authenticity UNKNOWN. Supplied documentation is not independently authenticated authorship or execution.");
  }
  const notes = report.notes.map(row => `<article><h3>Analyst note · ${e(row.status)}</h3>${p(row.event.details.note as string)}${p(`Event ${row.event.id}; at ${row.event.at}; supersedes ${row.event.details.supersedes as string ?? "none"}; superseded by ${row.supersededBy.join(", ") || "none in exported context"}.`)}</article>`).join("");
  const declarations = report.knownTransformations.map(row => `<article><h3>Supplied lineage · ${e(row.status)}</h3>${declaration(row.declaration)}${p(`Event ${row.event.id}; supersedes ${row.declaration.supersedes ?? "none"}; superseded by ${row.supersededBy.join(", ") || "none in exported context"}.`)}</article>`).join("");
  const related = report.relatedAudit.map(row => {
    const typed = row.category === "TYPED_DECLARATION" ? parseKnownLineageEvent(row.event) : null;
    const historical = typed ? p(`${sourceLabel(typed.declaration.source.evidenceId)} → ${sourceLabel(typed.declaration.target.evidenceId)}. Historical supplied support: ${typed.declaration.support}; operation: ${typed.declaration.operation?.name ?? "UNKNOWN"}; tool: ${typed.declaration.operation?.tool ?? "UNKNOWN"}; version: ${typed.declaration.operation?.toolVersion ?? "UNKNOWN"}; byte identity: ${typed.declaration.byteIdentity}.`)
      + p("Full prior note, tool recipe and supplied documentation remain in this event’s archival record; event SHA-256 is in the appendix. This is preserved history, not a new execution.")
      + p("Shared origin UNKNOWN; transformation executed UNKNOWN; authenticity UNKNOWN.") : p(row.event.details.note as string);
    return `<article class="correction"><h3>Preserved correction context · ${e(row.category)}</h3>${historical}${p(`Event ${row.event.id}; at ${row.event.at}; supersedes ${row.event.details.supersedes as string ?? "none"}.`)}</article>`;
  }).join("");
  const visualHtml = presentation.visuals.map((v, index) => {
    const f = JSON.parse(v.frameMaterialJson) as Record<string, unknown>, isPhoto = v.kind === "PHOTO";
    const timing = isPhoto ? `PTS ${String(f.pts)}; timebase ${v.timeBase.numerator}/${v.timeBase.denominator}; capture time UNKNOWN.`
      : `Primary PTS ${f.rawPts === null ? "UNKNOWN" : String(f.rawPts)}; best effort ${f.bestEffortTimestamp === null ? "UNKNOWN" : String(f.bestEffortTimestamp)}; DTS ${f.pktDts === null ? "UNKNOWN" : String(f.pktDts)}; observed timebase ${v.timeBase.numerator}/${v.timeBase.denominator}; source-relative seconds ${fmt(canonicalForensicJson(f.sourceRelativeTime))}; capture time UNKNOWN.`;
    return `<figure class="${isPhoto ? "photo" : "video"}"><img alt="${e(`${isPhoto ? "Photo" : "Video frame"} ${v.outputOrdinal}; display derivative only`)}" src="data:image/png;base64,${Buffer.from(byteRecords[index].bytes).toString("base64")}" width="${v.width}" height="${v.height}"><figcaption><strong>${e(`${sourceLabel(v.evidenceId)} · ${isPhoto ? "photo" : "video"} · stream ${v.streamIndex} · native ordinal ${v.outputOrdinal}`)}</strong>${p(`${receiptLabel(v.receiptId)}; native ${v.nativeWidth}×${v.nativeHeight} ${v.nativePixelFormat}; displayed ${v.width}×${v.height} RGB24 PNG.`)}${p(timing)}${p(isPhoto ? "Display and native frames are separate decodes of the same original / stream / ordinal. Display pixels never replace native measurements." : "Display PNG derives from the exact retained native frame. Only the selected interval was inspected.")}${p(`Visual V${index + 1}; full source / native / display hashes and receipt in reference appendix.`)}</figcaption></figure>`;
  }).join("");
  const sources = report.sources.map((s, i) => `<tr><td>S${i + 1}</td><td>${e(s.evidence.originalFilename)}<span class="sub">${e(s.evidence.id)}</span></td><td class="hash">${e(s.evidence.original.sha256)}</td><td>${s.evidence.original.byteLength}</td></tr>`).join("");
  const methodPins = new Map<string, { implementation: string; environment: string }>();
  for (const row of report.receipts) { const a=row.receipt.analyzer; methodPins.set(canonicalForensicJson([a.implementationSha256,a.environmentSha256]),{implementation:a.implementationSha256,environment:a.environmentSha256}); }
  const receiptRefs = report.receipts.map((row, i) => `<div class="reference"><strong>R${i + 1} · ${e(row.receipt.analyzer.id)} / ${e(row.receipt.analyzer.version)}</strong>${p(`Receipt ${row.receipt.id}`)}${p(`Receipt SHA-256 ${row.receipt.receiptSha256}`)}${p(`Exact original specification and its SHA-256: archival report, R${i+1}.`)}${p(`Frozen implementation / environment: P${[...methodPins.keys()].indexOf(canonicalForensicJson([row.receipt.analyzer.implementationSha256,row.receipt.analyzer.environmentSha256])) + 1}`)}</div>`).join("");
  const methodPinRefs = [...methodPins.values()].map((pins,i)=>`<div class="reference"><strong>P${i+1}</strong>${p(`Implementation SHA-256 ${pins.implementation}`)}${p(`Environment SHA-256 ${pins.environment}`)}</div>`).join("");
  const visualRefs = presentation.visuals.map((v, i) => `<div class="reference"><strong>V${i + 1} · ${e(receiptLabel(v.receiptId))} · ${e(sourceLabel(v.evidenceId))} · native ordinal ${v.outputOrdinal}</strong>${p(`Native artifact ${v.nativeArtifact.id}; SHA-256 ${v.nativeArtifact.sha256}; ${v.nativeArtifact.byteLength} bytes.`)}${p(`Display artifact ${v.displayArtifact.id}; SHA-256 ${v.displayArtifact.sha256}; ${v.displayArtifact.byteLength} bytes.`)}${p(`Native derivation ${v.nativeDerivation.id}; display derivation ${v.displayDerivation.id}; ancestry ${v.ancestry}.`)}${p(`Retained report artifact ${v.reportArtifact.id}; SHA-256 ${v.reportArtifact.sha256}.`)}${p(`Decoder executable SHA-256 ${v.decoderSha256}.`)}</div>`).join("");
  const auditRefs = [...report.notes, ...report.knownTransformations, ...report.relatedAudit].map(row => p(`Event ${row.event.id}; SHA-256 ${row.eventSha256}`)).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${e(report.selection.title)} — concise print</title><style>@page{size:A4;margin:13mm}*{box-sizing:border-box}body{font:10px/1.4 system-ui,sans-serif;color:#142333;background:#fff;max-width:1050px;margin:28px auto;padding:0 20px}h1{font-size:26px;line-height:1.15;margin:8px 0 14px}h2{font-size:17px;margin:22px 0 10px;border-bottom:2px solid #283e52;padding-bottom:5px}h3{font-size:12px;margin:11px 0 5px}p{margin:4px 0;overflow-wrap:anywhere}.eyebrow{font-size:10px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#425c72}.lead{font-size:12px}.scope{border-left:4px solid #283e52;padding:8px 12px;background:#eef2f5}.status{font-weight:400;color:#425c72}.sub{display:block;font-size:9px;color:#354e61;margin-top:3px}table{border-collapse:collapse;width:100%;table-layout:fixed;margin:6px 0 10px}th,td{padding:4px;border-bottom:1px solid #cbd4dd;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eef2f5;font-size:9px}.measurements th:nth-child(1){width:32%}.measurements th:nth-child(2){width:50%}.measurements th:nth-child(3){width:18%}.contexts th:nth-child(1){width:25%}.contexts th:nth-child(2){width:22%}.contexts th:nth-child(3){width:53%}.scope-table th:nth-child(1){width:14%}.value{font-weight:600}.receipt{margin:14px 0}.receipt>p{font-size:9px}.failure{border-left:3px solid #823a2b;padding:7px;background:#fff5ef}.visuals{display:grid;grid-template-columns:1fr 1fr;gap:14px}figure{margin:0;padding:8px;border:1px solid #cbd4dd;break-inside:avoid}figure.photo{grid-column:1/-1}figure.photo img{width:auto;height:48mm;max-width:100%;max-height:48mm;object-fit:contain}figure img{display:block;max-width:100%;width:auto;height:auto;max-height:48mm;margin:0 auto 8px;image-rendering:auto}figure.video img{width:100%;max-height:55mm;object-fit:contain}figcaption{font-size:9px}.context{padding:7px 0;border-bottom:1px solid #d8e0e6}.context ul{margin:4px 0;padding-left:16px}.limits ol{columns:2;column-gap:24px;padding-left:18px}.limits li{margin:5px 0;break-inside:avoid}.hash,.reference{font-family:ui-monospace,monospace;font-size:8px;overflow-wrap:anywhere}.reference{margin:7px 0;break-inside:avoid}.reference p{margin:1px 0}.references-grid{columns:2;column-gap:18px}.correction{border-left:2px solid #aab8c5;padding-left:9px}article{margin:10px 0}footer{font-size:8px;border-top:1px solid #cbd4dd;margin-top:18px;padding-top:7px}@media print{body{margin:0;max-width:none;padding:0;font-size:8.4pt}h1{font-size:23pt}h2{font-size:13pt}h3{font-size:10pt}.sub,figcaption,.receipt>p{font-size:7.3pt}th{font-size:7.4pt}table{font-size:8pt}tr,figure,.reference{break-inside:avoid}h2,h3{break-after:avoid}.reference{font-size:6.7pt}a{color:inherit}thead{display:table-header-group}}</style></head><body><header><div class="eyebrow">ZeroBandwidth Forensics · selected-record case report</div><h1>${e(report.selection.title)}</h1>${p(`Case: ${report.case.title}`)}${p(`Case ID ${report.case.id} · report ${report.id} · recorded creation ${report.createdAt}`)}<p class="lead">${report.receipts.length} selected receipts · ${report.sources.length} acquired source references · ${presentation.visuals.length} governed display derivatives</p></header><section class="scope"><strong>Explicit selected records only</strong>${p("Bounded descriptive observations, not whole-case verification, manipulation detection or authenticity qualification.")}${p(`Original media: ${report.selection.includeOriginals ? "included in the package" : "omitted; offline original-byte verification unavailable"}. Whole-source coverage UNKNOWN. Correction status is limited to exported context.`)}${p("This concise print presentation is a derivative. Exact report JSON, full values and arrays, original specifications, command/execution records, receipts and provenance remain in the archival report and nested packages.")}</section><section><h2>Case scope and interpretation</h2><ul>${report.limitations.map(text => `<li>${e(text)}</li>`).join("")}</ul>${p("Source aliases S1… and receipt aliases R1… refer to full immutable identities in the appendix. Requested parameters express intent; recorded finding scopes express actual measured coverage. Recorded arrays show their first entry with an explicit archival remainder. UNKNOWN and inference / hypothesis values and scopes are retained in full. Q references identify shared actual scope and supporting / contradicting identifiers once, without merging measurements.")}</section><section class="visual-section"><h2>Governed visual references</h2><div class="visuals">${visualHtml}</div>${presentation.omissions.photo !== "NONE" ? p(`Photo visual unavailable in this print: ${presentation.omissions.photo}.`) : ""}${presentation.omissions.video !== "NONE" ? p(`Video pair unavailable in this print: ${presentation.omissions.video}.`) : ""}${p("PNG conversions are display-only. They do not replace original bytes, native component measurements or recorded source timing. No browser decoding of original media is used.")}</section><section><h2>Selected observations and measurements</h2>${observations}</section><section><h2>Required UNKNOWN, inference and hypothesis context</h2>${contextHtml ? `<table class="contexts"><thead><tr><th>Kind / method / limits</th><th>Full recorded value</th><th>All recorded names / finding IDs and scope references</th></tr></thead><tbody>${contextHtml}</tbody></table>` : p("No UNKNOWN, inference or hypothesis findings were recorded in the selected receipts.")}</section><section><h2>Actual scope and evidence references</h2>${p("Q references preserve each receipt’s exact recorded scope and supporting / contradicting identifiers. Reusing a reference is presentation deduplication, not pooled coverage or new inference.")}${scopeHtml ? `<table class="scope-table"><thead><tr><th>Ref / receipt</th><th>Exact recorded scope and evidence identifiers</th></tr></thead><tbody>${scopeHtml}</tbody></table>` : p("No recorded finding scope is present.")}</section><section><h2>Analyst notes — separate from measurements</h2>${notes || p("No ordinary analyst note selected.")}<h2>Supplied lineage — separate from measurements</h2>${declarations || p("No supplied transformation declaration selected.")}<h3>Preserved correction context</h3>${p("CURRENT / SUPERSEDED is scoped to the exported context; completeness of unselected case history is not established.")}${related || p("No additional correction context required.")}</section><section class="limits"><h2>Consolidated exact recorded limitations</h2><ol>${[...limits].map(([text, refs], i) => `<li><strong>L${i + 1}</strong> ${e(text)}<span class="sub">Applies to: ${e([...refs].join("; "))}</span></li>`).join("")}</ol></section><section class="references"><h2>Immutable identity appendix</h2>${p(`Report SHA-256 ${presentation.reportSha256}`)}${p(`Selection SHA-256 ${presentation.selectionSha256}`)}<h3>Acquired sources</h3><table><thead><tr><th>Ref</th><th>Filename / evidence ID</th><th>SHA-256</th><th>Bytes</th></tr></thead><tbody>${sources}</tbody></table><h3>Selected receipts and frozen methods</h3><div class="references-grid">${receiptRefs}</div><h3>Shared frozen implementation / environment pins</h3><div class="references-grid">${methodPinRefs}</div><h3>Visual source / native / display identities</h3><div class="references-grid">${visualRefs || p("No visual derivative included.")}</div><h3>Selected notes and retained correction events</h3><div class="references-grid reference">${auditRefs || p("None selected.")}</div></section><footer>forensic-case-print/v1 · presentation of forensic-case-report/v1 · no new measurement or forensic qualification · complete archival materials retained in the package</footer></body></html>`;
  if (Buffer.byteLength(html, "utf8") > CASE_REPORT_PRINT_LIMITS.maxHtmlBytes) throw new ForensicError("Case concise print exceeds its 8 MiB bound.", 413, "case-report-print-limit");
  return html;
}
