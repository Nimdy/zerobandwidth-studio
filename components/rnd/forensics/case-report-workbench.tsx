"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { ForensicReceipt } from "@/lib/forensics/contracts";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import { CASE_REPORT_LIMITS, CASE_REPORT_SELECTION_SCHEMA, type CaseReportCreated, type CaseReportOptions, type CaseReportSelection } from "@/lib/forensics/case-report-types";
import { PhotoPreview } from "./photo-preview";
import { InvestigatorReportWorkbench } from "./investigator-report-workbench";
import type { InvestigatorFinding, InvestigatorRecordView } from "@/lib/forensics/investigator-types";
import type { ArtifactCreation } from "@/lib/forensics/artifact-identity";
import styles from "./case-report-workbench.module.css";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{64}$/;
const exact = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value, null, 2);
function same(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  const keys = Object.keys(a).sort(); return same(keys, Object.keys(b).sort()) && keys.every(k => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
function Details({ label, value }: { label: string; value: unknown }) { return <details className={styles.details}><summary>{label}</summary><pre>{exact(value)}</pre></details>; }
export function caseReportUrls(caseId: string, exportId: string) {
  if (!UUID.test(caseId) || !UUID.test(exportId)) throw new Error("A case report requires exact same-case export identities.");
  const base = `/api/forensics/cases/${caseId}/reports?exportId=${exportId}`;
  return { htmlUrl: `${base}&format=html`, jsonUrl: `${base}&format=json`, downloadUrl: `/api/forensics/exports/${exportId}` };
}
/** Audit markers identify report exports; historical receipt exports remain distinct. */
export function recordedCaseReports(detail: ForensicCaseView) {
  return detail.audit.filter(e => e.caseId === detail.case.id && e.kind === "export-created" && ["forensic-case-export/v1", "forensic-case-export/v2"].includes(String(e.details.schema))
    && UUID.test(e.subjectId) && typeof e.details.reportId === "string" && UUID.test(e.details.reportId)
    && typeof e.details.reportSha256 === "string" && SHA.test(e.details.reportSha256)
    && typeof e.details.selectionSha256 === "string" && SHA.test(e.details.selectionSha256)
    && typeof e.details.sha256 === "string" && SHA.test(e.details.sha256)).sort((a, b) => b.at.localeCompare(a.at));
}
/** Structural custody joins only. The server and offline verifier own hashing. */
export function validateCaseReportView(value: CaseReportCreated, detail: ForensicCaseView, expectedSelection?: CaseReportSelection): CaseReportCreated {
  const report = value?.report, selection = report?.selection;
  if (!value || !report || !selection || report.schema !== "forensic-case-report/v1" || report.scope !== "EXPLICIT_SELECTED_RECORDS_ONLY" || report.statusScope !== "EXPORTED_CONTEXT_ONLY"
      || report.case.id !== detail.case.id || selection.caseId !== detail.case.id || selection.schema !== CASE_REPORT_SELECTION_SCHEMA
      || !UUID.test(value.exportId) || value.record.id !== value.exportId || value.record.caseId !== detail.case.id || !UUID.test(report.id)
      || !SHA.test(value.record.sha256) || !SHA.test(value.reportSha256) || !SHA.test(value.selectionSha256) || report.selectionSha256 !== value.selectionSha256
      || !Number.isSafeInteger(value.record.byteLength) || value.record.byteLength < 1 || value.record.byteLength > CASE_REPORT_LIMITS.maxPackageBytes
      || selection.includeOriginals !== value.record.includeOriginals || !Array.isArray(selection.receipts) || !selection.receipts.length
      || selection.receipts.length > CASE_REPORT_LIMITS.maxReceipts || new Set(selection.receipts.map(r => r.receiptId)).size !== selection.receipts.length
      || !Array.isArray(report.receipts) || report.receipts.length !== selection.receipts.length) throw new Error("The sealed case report is unavailable or its case/export identity differs.");
  for (const [i, selected] of selection.receipts.entries()) {
    const retained = detail.receipts.find(r => r.caseId === detail.case.id && r.id === selected.receiptId && r.receiptSha256 === selected.receiptSha256), snapshot = report.receipts[i];
    if (!retained || !snapshot || !same(snapshot.receipt, retained) || !same(snapshot.selectedFindingIds, selected.findingIds)
        || !selected.findingIds.every((id: string) => retained.findings.some(f => f.id === id))) throw new Error("A report receipt or selected finding differs from its sealed same-case record.");
  }
  const urls = caseReportUrls(detail.case.id, value.exportId);
  if (!same(urls, { htmlUrl: value.htmlUrl, jsonUrl: value.jsonUrl, downloadUrl: value.downloadUrl })) throw new Error("The case report returned an unrecognized display or download route.");
  if (value.archiveSchema !== undefined || value.printUrl !== undefined || value.printSummary !== undefined) {
    const print = value.printSummary;
    if (value.archiveSchema !== "forensic-case-export/v2" || value.printUrl !== `/api/forensics/cases/${detail.case.id}/reports?exportId=${value.exportId}&format=print-v1`
        || !print || print.schema !== "forensic-case-print/v1" || print.reportSha256 !== value.reportSha256 || !SHA.test(print.htmlSha256)
        || !Array.isArray(print.visuals) || print.visuals.length > 3 || new Set(print.visuals.map(v => v.path)).size !== print.visuals.length
        || print.visuals.some(v => !/^visuals\/[a-f0-9]{64}\.png$/.test(v.path) || !SHA.test(v.sha256) || v.path !== `visuals/${v.sha256}.png` || !Number.isSafeInteger(v.byteLength) || v.byteLength < 45 || v.byteLength > 16777216))
      throw new Error("The versioned print representation is unavailable or differs from the sealed report.");
  }
  if (expectedSelection && !same(selection, expectedSelection)) throw new Error("The sealed report differs from the explicit ordered selection.");
  return value;
}
function readOptions(value: CaseReportOptions, detail: ForensicCaseView): CaseReportOptions {
  if (value?.caseId !== detail.case.id || !Array.isArray(value.notes) || !Array.isArray(value.knownTransformations)
      || value.notes.length > CASE_REPORT_LIMITS.maxOptionNotes || value.knownTransformations.length > 128) throw new Error("Case documentation options are unavailable or exceed their bound.");
  for (const item of [...value.notes, ...value.knownTransformations]) {
    if (item.event.caseId !== detail.case.id || !UUID.test(item.event.id) || !SHA.test(item.eventSha256) || !["CURRENT", "SUPERSEDED"].includes(item.status)) throw new Error("Documentation options contain an unbound case or event identity.");
  }
  for (const item of value.notes) if (!["human-note", "supersession"].includes(item.event.kind) || typeof item.event.details.note !== "string") throw new Error("An analyst note option is unavailable.");
  for (const item of value.knownTransformations) if (item.declaration.caseId !== detail.case.id || item.declaration.schema !== "forensic-known-transformation/v1" || item.verification !== "METADATA_ONLY") throw new Error("A supplied declaration option lacks its case-bound metadata identity.");
  return value;
}
async function json<T>(response: Response): Promise<T> { const value = await response.json(); if (!response.ok) throw new Error(typeof value.error === "string" ? value.error : `Request failed (${response.status}).`); return value as T; }
function sourceIds(detail: ForensicCaseView, receipt: ForensicReceipt): string[] {
  const spec = detail.experiments.find(s => s.id === receipt.experimentId && s.caseId === detail.case.id);
  return detail.evidence.filter(e => e.caseId === detail.case.id && (receipt.inputs.some(a => a.id === e.original.id && a.sha256 === e.original.sha256) || spec?.inputs.some(i => i.evidenceId === e.id))).map(e => e.id);
}
export interface CaseReportWorkbenchProps {
  detail: ForensicCaseView; pending?: boolean;
  onCreateReport: (selection: CaseReportSelection) => Promise<CaseReportCreated>;
  onViewReceipt: (id: string) => void; onSelectEvidence: (id: string) => void;
  onAnalyzeEvidence: (evidenceId: string, analyzerId: string, receiptId: string) => void;
  onCompareReceipts: (sourceEvidenceId: string, sourceReceiptId: string, targetReceiptId: string, analyzerId: string) => void;
  onReopenFinding?: (finding: InvestigatorRecordView<InvestigatorFinding>) => void | Promise<void>;
  /** The investigator report announces its own creation, so the workspace shows that archive's identity, never an earlier one. */
  onArtifactCreationStart?: () => void; onArtifactCreated?: (creation: ArtifactCreation, caseId: string) => void;
}
export function CaseReportWorkbench({ detail, pending = false, onCreateReport, onViewReceipt, onSelectEvidence, onAnalyzeEvidence, onCompareReceipts, onReopenFinding, onArtifactCreationStart, onArtifactCreated }: CaseReportWorkbenchProps) {
  const caseId = detail.case.id;
  const [draft, setDraft] = useState<CaseReportSelection>(() => ({ schema: CASE_REPORT_SELECTION_SCHEMA, caseId, title: `${detail.case.title} — selected observations`.slice(0, CASE_REPORT_LIMITS.maxTitleCharacters), receipts: [], notes: [], knownTransformations: [], includeOriginals: false }));
  const [options, setOptions] = useState<CaseReportOptions | null>(null), [loading, setLoading] = useState(true), [optionsError, setOptionsError] = useState("");
  const [filter, setFilter] = useState(""), [shown, setShown] = useState(16), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [sealed, setSealed] = useState<CaseReportCreated | null>(null), [opening, setOpening] = useState("");
  const inFlight = useRef(false), alive = useRef(true), optionsVersion = useRef(0), reportVersion = useRef(0), readAbort = useRef<AbortController | null>(null);
  const route = `/api/forensics/cases/${caseId}/reports`, findingsCount = draft.receipts.reduce((n, r) => n + r.findingIds.length, 0);
  const receipts = detail.receipts.filter(r => r.caseId === caseId), selected = draft.receipts.map(s => receipts.find(r => r.id === s.receiptId));
  const filtered = receipts.filter(r => `${r.id} ${r.analyzer.id} ${r.completion} ${sourceIds(detail, r).map(id => detail.evidence.find(e => e.id === id)?.originalFilename ?? id).join(" ")}`.toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
  const exports = recordedCaseReports(detail), current = sealed?.report.case.id === caseId ? sealed : null;
  let invalid = !draft.title.trim() || draft.title.length > CASE_REPORT_LIMITS.maxTitleCharacters || /[\u0000-\u001f\u007f]/.test(draft.title) ? "Enter a bounded report title." : "";
  if (!draft.receipts.length) invalid ||= "Select at least one existing sealed receipt. No inspection runs automatically.";
  if (draft.caseId !== caseId || draft.receipts.length > CASE_REPORT_LIMITS.maxReceipts || findingsCount > CASE_REPORT_LIMITS.maxSelectedFindings || draft.notes.length > CASE_REPORT_LIMITS.maxNotes || draft.knownTransformations.length > CASE_REPORT_LIMITS.maxKnownTransformations) invalid ||= "The explicit selection exceeds its bounded report contract.";
  for (const [i, chosen] of draft.receipts.entries()) if (!selected[i] || selected[i]!.receiptSha256 !== chosen.receiptSha256 || !chosen.findingIds.every(id => selected[i]!.findings.some(f => f.id === id))) invalid ||= "A selected receipt or finding is unavailable. Remove it and select its exact retained record.";
  for (const [kind, list] of [["notes", draft.notes], ["knownTransformations", draft.knownTransformations]] as const) for (const chosen of list) if (!options?.[kind].some(v => v.event.id === chosen.eventId && v.eventSha256 === chosen.eventSha256)) invalid ||= "A selected note or declaration is unavailable. Refresh documentation options.";
  const selectedPhotoReceipts = draft.receipts.map(chosen => receipts.find(r => r.id === chosen.receiptId))
    .filter((r): r is ForensicReceipt => !!r && r.analyzer.id === "native-frames" && r.completion === "complete")
    .map(r => ({ receipt: r, evidenceId: sourceIds(detail, r)[0] })).filter(row => !!row.evidenceId);
  const disabled = busy || pending || loading || !options || !!optionsError || !!invalid;
  async function loadOptions(signal?: AbortSignal) {
    const version = ++optionsVersion.current; setLoading(true); setOptionsError("");
    try { const value = readOptions((await json<{ options: CaseReportOptions }>(await fetch(route, { cache: "no-store", signal }))).options, detail); if (alive.current && !signal?.aborted && optionsVersion.current === version) setOptions(value); }
    catch (e) { if (alive.current && !signal?.aborted && optionsVersion.current === version) { setOptions(null); setOptionsError(e instanceof Error ? e.message : String(e)); } }
    finally { if (alive.current && !signal?.aborted && optionsVersion.current === version) setLoading(false); }
  }
  useEffect(() => { alive.current = true; const controller = new AbortController(); void loadOptions(controller.signal); return () => { alive.current = false; controller.abort(); readAbort.current?.abort(); }; }, [caseId]); // The explicit refresh updates documentation without changing the draft.
  function chooseReceipt(receipt: ForensicReceipt, checked: boolean) {
    setDraft(old => ({ ...old, receipts: checked ? old.receipts.some(v => v.receiptId === receipt.id) || old.receipts.length >= CASE_REPORT_LIMITS.maxReceipts ? old.receipts : [...old.receipts, { receiptId: receipt.id, receiptSha256: receipt.receiptSha256, findingIds: [] }] : old.receipts.filter(v => v.receiptId !== receipt.id) }));
  }
  function chooseFinding(receipt: ForensicReceipt, id: string, checked: boolean) {
    setDraft(old => ({ ...old, receipts: old.receipts.map(v => v.receiptId !== receipt.id ? v : { ...v, findingIds: checked ? v.findingIds.includes(id) || old.receipts.reduce((n, r) => n + r.findingIds.length, 0) >= CASE_REPORT_LIMITS.maxSelectedFindings ? v.findingIds : [...v.findingIds, id] : v.findingIds.filter(f => f !== id) }) }));
  }
  function chooseEvent(kind: "notes" | "knownTransformations", eventId: string, eventSha256: string, checked: boolean) {
    const limit = kind === "notes" ? CASE_REPORT_LIMITS.maxNotes : CASE_REPORT_LIMITS.maxKnownTransformations;
    setDraft(old => ({ ...old, [kind]: checked ? old[kind].some(v => v.eventId === eventId) || old[kind].length >= limit ? old[kind] : [...old[kind], { eventId, eventSha256 }] : old[kind].filter(v => v.eventId !== eventId) }));
  }
  function moveReceipt(index: number, delta: number) { setDraft(old => { const rows = [...old.receipts], next = index + delta; if (next < 0 || next >= rows.length) return old; [rows[index], rows[next]] = [rows[next], rows[index]]; return { ...old, receipts: rows }; }); }
  async function create() {
    if (disabled || inFlight.current) return;
    const frozen = structuredClone(draft); inFlight.current = true; setBusy(true); setError(""); ++reportVersion.current; readAbort.current?.abort();
    try { const result = await onCreateReport(frozen); if (alive.current) setSealed(validateCaseReportView(result, detail, frozen)); }
    catch (e) { if (alive.current) setError(e instanceof Error ? e.message : String(e)); }
    finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }
  async function open(exportId: string) {
    if (busy || pending || inFlight.current) return;
    const marker = exports.find(e => e.subjectId === exportId); if (!marker) return;
    const version = ++reportVersion.current; readAbort.current?.abort(); const controller = new AbortController(); readAbort.current = controller; setOpening(exportId); setError("");
    try { caseReportUrls(caseId, exportId);
      const result = validateCaseReportView(await json<CaseReportCreated>(await fetch(`/api/forensics/cases/${caseId}/reports?exportId=${exportId}&format=json`, { cache: "no-store", signal: controller.signal })), detail);
      if (result.exportId !== exportId || result.report.id !== marker.details.reportId || result.reportSha256 !== marker.details.reportSha256 || result.selectionSha256 !== marker.details.selectionSha256 || result.record.sha256 !== marker.details.sha256) throw new Error("The reopened report differs from its recorded case-export marker.");
      if (alive.current && !controller.signal.aborted && reportVersion.current === version) setSealed(result);
    } catch (e) { if (alive.current && !controller.signal.aborted && reportVersion.current === version) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (alive.current && !controller.signal.aborted && reportVersion.current === version) setOpening(""); }
  }
  return <><nav aria-label="Report types" className={styles.reportTypes}>
    <a href="#investigator-report"><strong>Investigator report</strong><span>Your questions, observations, interpretations and the evidence that supports them.</span></a>
    <a href="#case-report"><strong>Case report</strong><span>Selected inspection records, their findings and limitations, sealed with an evidence package.</span></a>
  </nav><InvestigatorReportWorkbench key={caseId} detail={detail} pending={pending} onViewReceipt={onViewReceipt} onReopenFinding={onReopenFinding} onCreationStart={onArtifactCreationStart} onCreated={onArtifactCreated} /><section id="case-report" className={styles.workbench} aria-label="Case report workbench">
    <header className={styles.heading}><div><span>CASE REPORT · SELECTED RECORDS · F14-B</span><h2>Case report</h2><p>A report of selected case evidence, inspection records, findings and their limitations. Choose exact receipts, the observations to retain and, optionally, the original media, for one sealed, verifiable evidence package.</p></div></header>
    <div className={styles.notice}><strong>Selected records only · no whole-case or whole-recording verdict</strong><p>Measurements retain their native scope, timing, failures and UNKNOWN. Analyst notes and supplied transformations remain separate documentation. Preparing this report starts no analyzer.</p></div>
    <section aria-label="Case report selection" className={styles.selection}><label className={styles.field}>Report title<input aria-label="Case report title" maxLength={CASE_REPORT_LIMITS.maxTitleCharacters} value={draft.title} onChange={e => setDraft(old => ({ ...old, title: e.target.value }))} /></label>
      <div className={styles.counters} aria-label="Case report selection limits"><span>{draft.receipts.length}/{CASE_REPORT_LIMITS.maxReceipts} receipts</span><span>{findingsCount}/{CASE_REPORT_LIMITS.maxSelectedFindings} findings</span><span>{draft.notes.length}/{CASE_REPORT_LIMITS.maxNotes} notes</span><span>{draft.knownTransformations.length}/{CASE_REPORT_LIMITS.maxKnownTransformations} declarations</span><span>512 MiB package maximum</span></div>
      <label className={styles.check}><input aria-label="Include case report original bytes" type="checkbox" checked={draft.includeOriginals} onChange={e => setDraft(old => ({ ...old, includeOriginals: e.target.checked }))} /><span>Include preserved original bytes in the package. When omitted, offline source-byte verification is explicitly unavailable.</span></label>
      <div className={styles.actions}><button type="button" className={styles.primary} disabled={disabled} onClick={create}>{busy ? "Sealing selected report…" : "Seal report and evidence package"}</button><span className={styles.note}>Creates immutable JSON, printable HTML and a package containing unchanged receipt bundles. It is an explicit export, not an ephemeral preview.</span></div>{invalid && <p className={styles.note}>{invalid}</p>}{error && <p role="alert" className={styles.error}>{error}</p>}
    </section>
    <section aria-label="Available report receipts" className={styles.section}><h3>1 · Choose existing receipts</h3><label className={styles.field}>Find a recorded inspection<input aria-label="Filter report receipts" value={filter} onChange={e => { setFilter(e.target.value); setShown(16); }} placeholder="Source filename, analyzer, status or receipt ID" /></label><div className={styles.available}>{filtered.slice(0, shown).map(r => { const checked = draft.receipts.some(v => v.receiptId === r.id); return <label key={r.id} className={styles.receiptChoice}><input type="checkbox" aria-label={`Include report receipt ${r.id}`} checked={checked} disabled={!checked && draft.receipts.length >= CASE_REPORT_LIMITS.maxReceipts || busy || pending} onChange={e => chooseReceipt(r, e.target.checked)} /><span><strong>{r.analyzer.id} · {r.completion}</strong><small>{sourceIds(detail, r).map(id => detail.evidence.find(e => e.id === id)?.originalFilename ?? id).join(" · ") || "Retained source identities in exact receipt"}</small><code>{r.id}</code></span></label>; })}</div>{shown < filtered.length && <button type="button" disabled={busy || pending} onClick={() => setShown(n => n + 24)}>Show more report receipts</button>}<p className={styles.note}>{Math.min(shown, filtered.length)} of {filtered.length} matching receipts shown. Receipt selection order becomes report order.</p></section>
    {selectedPhotoReceipts.length > 0 && <section aria-label="Selected report photo context" className={styles.section}><h3>Governed photo references</h3><p className={styles.note}>Exact selected native-frame receipts bind these display derivatives. Native measurements and archival source identities remain separate.</p>{selectedPhotoReceipts.map(row => <PhotoPreview key={row.receipt.id} detail={detail} evidenceId={row.evidenceId} receiptId={row.receipt.id} readOnly onViewReceipt={onViewReceipt} />)}</section>}
    <section aria-label="Selected report receipts" className={styles.section}><h3>2 · Select observations and retain their limits</h3>{!draft.receipts.length && <p className={styles.note}>Choose a complete, partial or failed receipt above. A receipt can be included without selecting a finding.</p>}{draft.receipts.map((chosen, index) => { const r = selected[index]; if (!r) return <p key={chosen.receiptId} role="alert">Selected receipt unavailable: {chosen.receiptId}</p>; const ids = sourceIds(detail, r), spec = detail.experiments.find(s => s.id === r.experimentId && s.caseId === caseId), other = receipts.find(b => b.id !== r.id && same(b.analyzer, r.analyzer)); return <article key={r.id} aria-label={`Report receipt ${r.id}`} className={styles.selectedReceipt}><div className={styles.heading}><div><span>Report position {index + 1}</span><h4>{r.analyzer.id}/{r.analyzer.version} · {r.completion}</h4><code>{r.id}<br />SHA-256 {r.receiptSha256}</code></div><div className={styles.actions}><button type="button" aria-label={`Move report receipt ${r.id} earlier`} disabled={index === 0 || busy || pending} onClick={() => moveReceipt(index, -1)}>↑</button><button type="button" aria-label={`Move report receipt ${r.id} later`} disabled={index === draft.receipts.length - 1 || busy || pending} onClick={() => moveReceipt(index, 1)}>↓</button><button type="button" onClick={() => onViewReceipt(r.id)}>Open supporting receipt {r.id.slice(0, 8)}</button></div></div>
      <div className={styles.actions}>{ids.map(id => <Fragment key={id}><button type="button" onClick={() => onSelectEvidence(id)}>Focus source {detail.evidence.find(e => e.id === id)?.originalFilename ?? id}</button><button type="button" onClick={() => onAnalyzeEvidence(id, r.analyzer.id, r.id)}>Inspect recorded {r.analyzer.id} {r.id.slice(0, 8)}</button></Fragment>)}{ids[0] && other && <button type="button" onClick={() => onCompareReceipts(ids[0], r.id, other.id, r.analyzer.id)}>Open recorded comparison {r.id.slice(0, 8)}</button>}</div>
      <Details label={`Exact requested parameters and source identities · ${r.id}`} value={{ sourceEvidence: ids.map(id => detail.evidence.find(e => e.id === id)), specification: spec ?? null, requestedParametersAreNotCoverage: true }} />
      <div className={styles.notice}><strong>{r.completion} · retained limits and UNKNOWN context accompany the full receipt</strong><p>Selected finding scopes describe inspected coverage. Whole-source coverage is UNKNOWN. An unselected observation is not a negative result.</p>{r.limitations.map((v, i) => <p key={i}>{v}</p>)}{r.findings.filter(f => ["unknown", "inference", "hypothesis"].includes(f.kind)).map(f => <p key={f.id}><strong>{f.kind} · {f.name}</strong> {exact(f.value)}</p>)}</div>
      <div className={styles.findings}>{r.findings.map(f => { const checked = chosen.findingIds.includes(f.id); return <div key={f.id} className={styles.finding}><label className={styles.check}><input aria-label={`Include finding ${r.id} ${f.id}`} type="checkbox" checked={checked} disabled={!checked && findingsCount >= CASE_REPORT_LIMITS.maxSelectedFindings || busy || pending} onChange={e => chooseFinding(r, f.id, e.target.checked)} /><span><strong>{f.kind} · {f.name}</strong>{checked && <small>Selected observation {chosen.findingIds.indexOf(f.id) + 1}</small>}<pre>{exact(f.value)}{f.unit ? ` ${f.unit}` : ""}</pre><small>Method {f.method} · {f.id}</small></span></label><Details label={`Recorded scope and limitations · ${r.id} · ${f.id}`} value={{ scope: f.scope, limitations: f.limitations, supportingEvidence: f.supportingEvidence, contradictingEvidence: f.contradictingEvidence }} /></div>; })}</div><small>{chosen.findingIds.length} explicit findings selected; full sealed receipt and its limits remain in the package.</small>
    </article>; })}</section>
    <section aria-label="Case report documentation" className={styles.section}><div className={styles.heading}><div><h3>3 · Documentation beside measurements</h3><p>Choose ordered note and declaration identities. Their supersession context remains visible; documentation is not an analyzer result.</p></div><button type="button" disabled={loading || busy || pending} onClick={() => void loadOptions()}>Refresh report documentation</button></div>{loading && <p role="status">Loading bounded note and declaration metadata…</p>}{optionsError && <p role="alert" className={styles.error}>{optionsError}</p>}
      <h4>Analyst notes</h4>{options?.notes.length === 0 && <p className={styles.note}>No ordinary analyst note recorded. Typed declarations are listed separately.</p>}{options?.notes.map(v => { const checked = draft.notes.some(s => s.eventId === v.event.id); return <label key={v.event.id} className={styles.documentation}><input aria-label={`Include report note ${v.event.id}`} type="checkbox" checked={checked} disabled={!checked && draft.notes.length >= CASE_REPORT_LIMITS.maxNotes || busy || pending} onChange={e => chooseEvent("notes", v.event.id, v.eventSha256, e.target.checked)} /><span><strong>{v.status} · analyst note</strong><pre>{exact(v.event.details.note)}</pre><small>{v.event.id} · event SHA-256 {v.eventSha256}<br />Superseded by: {v.supersededBy.join(", ") || "None"}</small></span></label>; })}
      <h4>Supplied source / derivative declarations</h4>{options?.knownTransformations.length === 0 && <p className={styles.note}>No supplied transformation recorded. Origin, execution and authenticity remain UNKNOWN.</p>}{options?.knownTransformations.map(v => { const checked = draft.knownTransformations.some(s => s.eventId === v.event.id), d = v.declaration; return <label key={v.event.id} className={styles.documentation}><input aria-label={`Include report declaration ${v.event.id}`} type="checkbox" checked={checked} disabled={!checked && draft.knownTransformations.length >= CASE_REPORT_LIMITS.maxKnownTransformations || busy || pending} onChange={e => chooseEvent("knownTransformations", v.event.id, v.eventSha256, e.target.checked)} /><span><strong>{v.status} · {d.support} · {d.byteIdentity}</strong><small>Recorded metadata; explicit report creation revalidates the selected bytes.</small><pre>{d.source.artifact.sha256} → {d.target.artifact.sha256}</pre><small>{v.event.id} · event SHA-256 {v.eventSha256}</small><p>{d.operation?.name ?? "Operation UNKNOWN"} · shared origin UNKNOWN · actual external execution UNKNOWN · authenticity UNKNOWN</p></span></label>; })}
    </section>
    <section aria-label="Recorded case reports" className={styles.section}><h3>Sealed case reports</h3><p className={styles.note}>Only explicitly typed case-report exports appear here. Earlier receipt exports remain in their existing receipt workflow.</p>{!exports.length && <p className={styles.note}>No case report recorded yet.</p>}<div className={styles.available}>{exports.slice(0, 64).map(e => <button key={e.subjectId} type="button" disabled={busy || pending || !!opening} onClick={() => void open(e.subjectId)}>Open case report {e.subjectId.slice(0, 8)} · {e.at}</button>)}</div>{opening && <p role="status">Reading immutable case report {opening}…</p>}</section>
    {current && <section aria-label="Sealed case report" className={styles.section}><div className={styles.heading}><div><span>Immutable selected report · draft remains separate</span><h3>{current.report.selection.title}</h3></div></div><dl className={styles.facts}>{[["Report ID", current.report.id], ["Report SHA-256", current.reportSha256], ["Ordered selection SHA-256", current.selectionSha256], ["Evidence package SHA-256", current.record.sha256], ["Evidence package bytes", String(current.record.byteLength)], ["Original bytes", current.record.includeOriginals ? "Included for offline byte verification" : "Omitted; source-byte verification unavailable"], ["Scope", current.report.scope], ["Status context", current.report.statusScope]].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl><div className={styles.actions}><a href={current.printUrl ?? current.htmlUrl} target="_blank" rel="noopener noreferrer">Open printable HTML</a><a href={current.printUrl ?? current.htmlUrl} download={`case-report-${current.report.id}${current.printUrl ? "-print-v1" : ""}.html`}>Download report HTML</a>{current.printUrl && <a href={current.htmlUrl} target="_blank" rel="noopener noreferrer">Open archival full-provenance HTML</a>}<a href={current.jsonUrl} download={`case-report-${current.report.id}.json`}>Download report JSON + identities</a><a href={current.downloadUrl} download={`forensics-case-${current.exportId}.tar`}>Download evidence package</a></div><p className={styles.note}>The JSON response contains the report and package identities. The report SHA-256 binds the canonical report object; standalone canonical report JSON is retained in the package. Retain the evidence package SHA-256 independently. To verify the package offline, use your own trusted copy of the verifier, obtained separately and checked against its published SHA-256; the copy inside this package is not its own trust anchor. Omitted originals cannot be verified from the package.</p>{current.printSummary && <p className={styles.note}>Primary print: forensic-case-print/v1 · SHA-256 {current.printSummary.htmlSha256}. Governed visual references: {current.printSummary.visuals.length}. Full canonical JSON, execution and provenance remain in the immutable evidence package and archival HTML.</p>}<iframe title="Sealed case report" src={current.printUrl ?? current.htmlUrl} sandbox="" referrerPolicy="no-referrer" className={styles.reportFrame} /><Details label="Exact frozen ordered report selection" value={current.report.selection} /></section>}
  </section></>;
}
