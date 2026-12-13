"use client";

import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import { PhotoPreview } from "./photo-preview";
import { mediaHint } from "./analyst-tools";
import type { MediaAnchorFocus, MediaAnchorSelection } from "./investigator-media-selection";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import type { JpegInspectionView } from "@/lib/forensics/jpeg-view-types";
import { JPEG_STRUCTURE_LIMITS, JPEG_STRUCTURE_POLICY, compareJpegStructureReports, parseJpegStructureReport, type JpegStructureReport, type JpegQuantizationTable, type JpegComparisonRow } from "@/lib/forensics/jpeg-types";
import styles from "./jpeg-workbench.module.css";
import { unreportedReceiptStatus } from "@/lib/forensics/recorded-outcome";

const bytes = (value: number) => `${value.toLocaleString()} B`;
const hex = (value: number) => `0x${value.toString(16).toUpperCase().padStart(2, "0")}`;
const show = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value, null, 2);
const processName = (report: JpegStructureReport) => report.encoding === "BASELINE_DCT" ? "Baseline DCT" : report.encoding === "PROGRESSIVE_DCT" ? "Progressive DCT" : "Unsupported";
async function response<T>(result: Response): Promise<T> {
  const value = await result.json();
  if (!result.ok) throw new Error(typeof value.error === "string" ? value.error : `Request failed (${result.status}).`);
  return value as T;
}
async function loadInspection(caseId: string, receiptId: string, signal: AbortSignal): Promise<JpegInspectionView> {
  const view = await response<JpegInspectionView>(await fetch(`/api/forensics/jpeg/${receiptId}?caseId=${caseId}`, { cache: "no-store", signal }));
  if (view.schema !== "forensic-jpeg-inspection-view/v1" || view.receipt.id !== receiptId || view.receipt.caseId !== caseId || view.evidence.caseId !== caseId)
    throw new Error("Recorded JPEG inspection does not match this case and receipt.");
  if (view.report) {
    view.report = parseJpegStructureReport(view.report);
    if (view.report.input.evidenceId !== view.evidence.id || view.report.input.sha256 !== view.evidence.original.sha256 || view.report.input.byteLength !== view.evidence.original.byteLength)
      throw new Error("Recorded JPEG observations do not match the acquired source.");
  }
  return view;
}
function Details({ label, value }: { label: string; value: unknown }) {
  return <details className={styles.details}><summary>{label}</summary><pre>{show(value)}</pre></details>;
}
function QuantizationMatrix({ table, compareValues, scale }: { table: JpegQuantizationTable; compareValues?: readonly number[]; scale?: number }) {
  const maximum = scale ?? Math.max(...table.valuesNaturalOrder);
  return <table className={styles.matrix} data-precision={table.precisionBits} aria-label="Quantization values in natural 8 by 8 order"><caption>Natural 8 × 8 coefficient order<span>Increasing spatial frequency →</span></caption><tbody>{Array.from({ length: 8 }, (_, y) => <tr key={y}>{Array.from({ length: 8 }, (_, x) => {
    const index = y * 8 + x, value = table.valuesNaturalOrder[index], changed = compareValues !== undefined && compareValues[index] !== value;
    return <td key={x} data-quantization-cell={`${y}:${x}`} data-different={changed || undefined} title={`Row ${y + 1}, column ${x + 1}: ${value}${changed ? `; other selected definition: ${compareValues?.[index]}` : ""}`} style={{ backgroundColor: `rgba(91, 174, 186, ${0.055 + 0.26 * value / maximum})` }}>{value}</td>;
  })}</tr>)}</tbody></table>;
}
function QuantizationChoice({ report, index, onChange, label = "JPEG quantization definition" }: { report: JpegStructureReport; index: number; onChange: (index: number) => void; label?: string }) {
  return <label className={styles.field}>Quantization definition<Select aria-label={label} size="md" value={report.quantizationTables[index]?.definitionIndex ?? report.quantizationTables[0]?.definitionIndex ?? ""} onChange={event => onChange(Number(event.target.value))}>{!report.quantizationTables.length && <option value="">None retained</option>}{report.quantizationTables.map(q => <option key={q.definitionIndex} value={q.definitionIndex}>#{q.definitionIndex} · table {q.id} · {q.precisionBits}-bit · offset {q.markerOffset}</option>)}</Select></label>;
}

/** Only recorded JSON observations are displayed; original media is never decoded here. */
export function JpegReportPanel({ report }: { report: JpegStructureReport }) {
  const [tab, setTab] = useState<"structure" | "tables" | "scans">("structure");
  const [tableIndex, setTableIndex] = useState(0);
  const table = report.quantizationTables[tableIndex] ?? report.quantizationTables[0];
  return <div className={styles.report} aria-label="Recorded JPEG structure">
    <dl className={styles.metrics}>{[["Process", processName(report)], ["Frame", report.frame ? `${report.frame.width} × ${report.frame.height} · ${report.frame.precision}-bit` : "Not declared"], ["Structure", `${report.markers.length} markers · ${report.scans.length} scans`], ["Completion", report.parseComplete ? "EOI reached" : "Not applicable / incomplete"]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {report.applicability === "NOT_APPLICABLE" && <div role="status" className={styles.notice}><strong>NOT_APPLICABLE · {report.reason}</strong><p>The original remains preserved. No supported JPEG structure was established.</p></div>}
    <div className={styles.reportSplit} data-supported={report.applicability === "APPLICABLE"}>
      {table && <section className={styles.quantization} aria-label="Quantization measurements"><div className={styles.sectionTitle}><h3>Quantization matrix</h3><span>Exact integers</span></div><QuantizationChoice report={report} index={tableIndex} onChange={setTableIndex} /><QuantizationMatrix table={table} /><p className={styles.note}>Shading shows relative magnitude within this table, not confidence or suspicion. Quantization does not uniquely identify an encoder quality setting.</p></section>}
      <section className={styles.structure} aria-label="JPEG coding structure">
        <div role="tablist" aria-label="JPEG observations" className={styles.tabs}>{([['structure', 'Markers & geometry'], ['tables', 'Coding tables'], ['scans', 'Scans & restarts']] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} aria-controls="jpeg-observations-panel" onClick={() => setTab(id)}>{label}</button>)}</div>
        <div id="jpeg-observations-panel" role="tabpanel" className={styles.observations}>
          {tab === "structure" && <>
            <div className={styles.sectionTitle}><h3>Marker sequence</h3><span>Source byte offsets</span></div>
            <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="Scrollable JPEG markers"><table className={styles.dataTable} aria-label="JPEG marker sequence"><thead><tr><th>Marker</th><th>Offset</th><th>Bytes</th></tr></thead><tbody>{report.markers.map((m, index) => <tr key={index}><td><strong>{m.name}</strong><span className={styles.markerCode}>FF {hex(m.code).slice(2)}</span></td><td>{m.offset}</td><td>{m.byteLength}</td></tr>)}</tbody></table>{!report.markers.length && <p className={styles.note}>No supported marker sequence retained.</p>}</div>
            <div className={styles.componentStrip}><h4>Component sampling</h4>{report.frame ? <table className={styles.dataTable} aria-label="JPEG component sampling"><thead><tr><th>ID</th><th>H × V</th><th>Quantization ID</th></tr></thead><tbody>{report.frame.components.map(c => <tr key={c.id}><td>{c.id}</td><td>{c.hSampling} × {c.vSampling}</td><td>{c.quantizationTableId}</td></tr>)}</tbody></table> : <p className={styles.note}>No supported frame declaration retained.</p>}</div>
            <p className={styles.note}>EOI marker offset: {report.endOfImageOffset ?? "unavailable"} · trailing bytes: {report.trailingBytes ?? "unavailable"}. Marker headers only; metadata payloads and component color roles are not interpreted.</p>
          </>}
          {tab === "tables" && <><div className={styles.sectionTitle}><h3>Huffman declarations</h3><span>{report.huffmanTables.length} definitions</span></div><div className={styles.scanScroll}>{!report.huffmanTables.length && <p className={styles.note}>No Huffman definitions retained.</p>}{report.huffmanTables.map(h => <details key={h.definitionIndex} className={styles.scan}><summary><strong>{h.tableClass} table {h.id}</strong><span>{h.symbols.length} symbols · #{h.definitionIndex} · offset {h.markerOffset}</span></summary><p className={styles.note}>Code counts for lengths 1–16</p><p className={styles.numeric}>{h.codeCounts.join(" · ")}</p><p className={styles.note}>Declared symbols (hex)</p><p className={styles.numeric}>{h.symbols.map(hex).join(" ")}</p></details>)}</div><p className={styles.note}>Definitions and redefinitions remain in source order. Entropy coefficients and Huffman codewords are not decoded or validated.</p></>}
          {tab === "scans" && <><div className={styles.sectionTitle}><h3>Scan declarations</h3><span>{report.scans.length} scans</span></div><div className={styles.scanScroll}>{!report.scans.length && <p className={styles.note}>No supported scans retained.</p>}{report.scans.map(scan => <details key={scan.index} className={styles.scan}><summary><strong>Scan {scan.index + 1} · SOS at {scan.markerOffset}</strong><span>{bytes(scan.entropy.byteLength)} encoded span · {scan.components.length} component(s)</span></summary><p className={styles.note}>Spectral {scan.spectralStart}–{scan.spectralEnd} · successive approximation {scan.successiveHigh}/{scan.successiveLow}</p><p className={styles.note}>Entropy byte offset {scan.entropy.offset} · FF00 pairs {scan.entropy.stuffedBytePairs}</p><p className={styles.note}>Restart counts RST0–7: {scan.entropy.restartCounts.join(", ")} · sequence discontinuities: {scan.entropy.restartSequenceDiscontinuities}</p><p className={styles.note}>Sampled positions: {scan.entropy.restartPositionSample.length}{scan.entropy.restartPositionsTruncated ? " (truncated to first 64)" : " (all retained)"}</p><Details label="Scan table assignments and sampled restart offsets" value={{ components: scan.components, positions: scan.entropy.restartPositionSample }} /></details>)}<Details label="Restart interval declarations (MCUs)" value={report.restartIntervals} /></div></>}
        </div>
      </section>
    </div>
  </div>;
}

function comparisonValue(row: JpegComparisonRow, side: "a" | "b"): string {
  const value = row[side];
  if (row.field === "Applicability / coding process" && Array.isArray(value)) return value.map(v => String(v).replaceAll("_", " ")).join(" · ");
  if (row.field === "Frame dimensions and component sampling") {
    const frame = value as JpegStructureReport["frame"];
    return frame ? `${frame.width} × ${frame.height} · ${frame.precision}-bit · ${frame.components.map(c => `C${c.id} ${c.hSampling}×${c.vSampling} Q${c.quantizationTableId}`).join(" / ")}` : "No supported frame";
  }
  if (row.field === "Quantization definitions (natural order)" && Array.isArray(value)) return value.length ? value.map(v => `Table ${v.id}: ${v.precisionBits}-bit, 64 recorded values`).join(" · ") : "None retained";
  if (row.field === "Huffman declarations" && Array.isArray(value)) return value.length ? value.map(v => `${v.tableClass}${v.id}: ${v.symbols.length} symbols`).join(" · ") : "None retained";
  if (row.field === "Restart interval declarations" && Array.isArray(value)) return value.length ? value.map(v => `${v} MCUs`).join(" · ") : "No DRI declaration";
  if (row.field === "Scan coding declarations" && Array.isArray(value)) return value.length ? value.map((v, i) => `#${i + 1}: spectral ${v.spectralStart}–${v.spectralEnd}, approximation ${v.successiveHigh}/${v.successiveLow}`).join(" · ") : "No supported scans";
  if (row.field === "Marker sequence and lengths" && Array.isArray(value)) return value.map(v => `${v.name} ${v.byteLength}B`).join(" · ") || "No supported markers";
  if (row.field === "Encoded scan-span observations" && Array.isArray(value)) return value.map((v, i) => `#${i + 1}: ${bytes(v.byteLength)}, ${v.stuffedBytePairs} FF00, RST [${v.restartCounts.join(",")}], ${v.restartSequenceDiscontinuities} discontinuities`).join(" · ") || "No supported spans";
  return value === null ? "Unavailable" : String(value);
}
export function JpegInspectionComparison({ a, b, onViewReceipt }: { a: JpegInspectionView; b: JpegInspectionView; onViewReceipt?: (id: string) => void }) {
  const [aIndex, setAIndex] = useState(0), [bIndex, setBIndex] = useState(0);
  if (!a.report || !b.report) return <div className={styles.notice}><strong>Comparison unavailable for a failed inspection</strong><p>A failed inspection has no validated structural report to compare. Its failure and receipt remain available.</p></div>;
  const comparison = compareJpegStructureReports(a.report, b.report);
  const aTable = a.report.quantizationTables[aIndex] ?? a.report.quantizationTables[0], bTable = b.report.quantizationTables[bIndex] ?? b.report.quantizationTables[0];
  const scale = Math.max(...(aTable?.valuesNaturalOrder ?? [1]), ...(bTable?.valuesNaturalOrder ?? [1]));
  return <div className={styles.comparison} aria-label="Recorded JPEG comparison">
    <div className={styles.comparisonStatus}><span data-same={comparison.sameInputBytes}>Source bytes: {comparison.sameInputBytes ? "identical" : "different"}</span><span> · coding declarations: {comparison.sameCompressionDeclarations ? "same" : "differ"} · recorded structure: {comparison.sameRecordedStructure ? "same" : "differs"}</span></div>
    <div className={styles.compareSources}>{([{ letter: "A", view: a, table: aTable, other: bTable, index: aIndex, change: setAIndex }, { letter: "B", view: b, table: bTable, other: aTable, index: bIndex, change: setBIndex }] as const).map(({ letter, view, table, other, index, change }) => <section key={letter} className={styles.compareSource} aria-label={`JPEG comparison source ${letter}`}><header><span className={styles.sourceLetter}>{letter}</span><div><h3 title={view.evidence.originalFilename}>{view.evidence.originalFilename}</h3><p>{bytes(view.evidence.original.byteLength)} · {view.report ? processName(view.report) : "No validated report"}</p></div></header><p className={styles.compareReceipt}>{onViewReceipt ? <button type="button" aria-label={`Open comparison ${letter} receipt`} onClick={() => onViewReceipt(view.receipt.id)}>Receipt {view.receipt.id.slice(0, 8)} ↗</button> : <>Receipt {view.receipt.id.slice(0, 8)}</>} · preserved original</p>{view.report && <QuantizationChoice report={view.report} index={index} onChange={change} label={`Comparison ${letter} quantization definition`} />}{table ? <QuantizationMatrix table={table} compareValues={other?.valuesNaturalOrder} scale={scale} /> : <p className={styles.note}>No quantization definition retained.</p>}</section>)}</div>
    <p className={styles.note}>Amber borders mark different integers in the two selected definitions. Both matrices use the same shading scale; a difference does not imply forgery.</p>
    <div className={styles.comparisonScroll}><table className={`${styles.dataTable} ${styles.comparisonTable}`} aria-label="JPEG comparison measurements"><thead><tr><th>Recorded field</th><th>A · selected evidence</th><th>B · comparison evidence</th><th>Result</th></tr></thead><tbody>{comparison.rows.map(row => <tr key={row.field} data-different={!row.equal || undefined}><th scope="row">{row.field}</th><td>{comparisonValue(row, "a")}</td><td>{comparisonValue(row, "b")}</td><td><span className={row.equal ? styles.same : styles.different}>{row.equal ? "same" : "differs"}</span></td></tr>)}</tbody></table></div>
    <details className={styles.details}><summary>Comparison limitations and exact recorded values</summary>{comparison.limitations.map(limit => <p key={limit} className={styles.note}>{limit}</p>)}<pre>{show(comparison.rows)}</pre></details>
  </div>;
}

export interface JpegWorkbenchProps { /** False when the workspace already shows the governed photo as its media stage. */ embedPhotoPreview?: boolean;
  onSelectAnchor?:(selection:MediaAnchorSelection)=>void;focusAnchor?:MediaAnchorFocus|null;
  detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; evidenceId: string; refresh: () => Promise<void>; onViewReceipt: (id: string) => void;
  mode?: "analysis" | "compare"; onRunInspection?: (analyzerId: string, parameters: Record<string, unknown>) => Promise<void>; pending?: boolean; onSelectReceipt?: (id: string) => void; selectedReceiptId?: string;
}
export function JpegWorkbench({ detail, analyzers, evidenceId, refresh, onViewReceipt, mode, onRunInspection, pending = false, onSelectReceipt, selectedReceiptId,onSelectAnchor,focusAnchor ,embedPhotoPreview=true}: JpegWorkbenchProps) {
  const [receiptId, setReceiptId] = useState(""), [compareId, setCompareId] = useState("");
  const [view, setView] = useState<JpegInspectionView | null>(null), [other, setOther] = useState<JpegInspectionView | null>(null);
  const [error, setError] = useState(""), [compareError, setCompareError] = useState("");
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const inFlight = useRef(false);
  const effectiveMode = mode ?? "analysis";
  const evidence = detail.evidence.find(item => item.id === evidenceId), analyzer = analyzers.find(item => item.id === "jpeg-structure");
  const receipts = detail.receipts.filter(r => r.analyzer.id === "jpeg-structure").sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  const sourceReceipts = receipts.filter(r => r.inputs.some(input => input.id === evidence?.original.id));
  const selectedId = sourceReceipts.some(r => r.id === receiptId) ? receiptId : sourceReceipts[0]?.id ?? "";
  const externalId = sourceReceipts.some(r => r.id === selectedReceiptId) ? selectedReceiptId : "";
  useEffect(() => { if (externalId) setReceiptId(externalId); }, [externalId]);
  const selectedCompareId = receipts.some(r => r.id === compareId && r.id !== selectedId) ? compareId : "";
  const current = view?.receipt.id === selectedId && view.receipt.caseId === detail.case.id ? view : null;
  const compared = other?.receipt.id === selectedCompareId && other.receipt.caseId === detail.case.id ? other : null;
  const experiments = new Set(detail.experiments.filter(spec => spec.analyzer.id === "jpeg-structure" && spec.inputs.some(input => input.evidenceId === evidenceId)).map(spec => spec.id));
  const active = detail.attempts.filter(attempt => experiments.has(attempt.experimentId) && ["queued", "running"].includes(attempt.status));
  const disabled = busy || pending || !evidence || !analyzer?.available || detail.case.status !== "open" || !!active.length || evidence.original.byteLength > JPEG_STRUCTURE_LIMITS.maxInputBytes;
  useEffect(() => {
    setView(null); setError(""); if (!selectedId) return;
    const abort = new AbortController();
    loadInspection(detail.case.id, selectedId, abort.signal).then(value => { if (!abort.signal.aborted) setView(value); }).catch(e => { if (!abort.signal.aborted) setError(String(e.message)); });
    return () => abort.abort();
  }, [detail.case.id, selectedId]);
  useEffect(() => {
    setOther(null); setCompareError(""); if (!selectedCompareId) return;
    const abort = new AbortController();
    loadInspection(detail.case.id, selectedCompareId, abort.signal).then(value => { if (!abort.signal.aborted) setOther(value); }).catch(e => { if (!abort.signal.aborted) setCompareError(String(e.message)); });
    return () => abort.abort();
  }, [detail.case.id, selectedCompareId]);
  useEffect(() => { onSelectReceipt?.(current?.receipt.id ?? ""); }, [current?.receipt.id, onSelectReceipt]);
  async function run() {
    if (inFlight.current || disabled) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      if (onRunInspection) await onRunInspection("jpeg-structure", JPEG_STRUCTURE_POLICY);
      else {
        await response(await fetch("/api/forensics/experiments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseId: detail.case.id, evidenceId, analyzerId: "jpeg-structure", parameters: JPEG_STRUCTURE_POLICY, idempotencyKey: crypto.randomUUID() }) }));
        await refresh();
      }
      setReceiptId(""); setMessage("JPEG inspection admitted through the existing CPU worker. Status, cancellation and its sealed receipt remain in the investigation's run history.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const status = active.length ? active[0].status : current ? current.report?.applicability === "NOT_APPLICABLE" ? "Not applicable" : current.report ? "Completed" : unreportedReceiptStatus(detail, current.receipt.id) : selectedId ? "Verifying" : "Not run";
  return <section aria-label="JPEG structure and compression inspection" className={styles.workbench} data-mode={effectiveMode}>
    <header className={styles.toolbar}><div className={styles.title}><span>F6.1 · CPU inspection</span><h2>JPEG structure / compression</h2></div><span className={styles.status} data-status={status}>{status}</span><div className={styles.actions}><button type="button" className={styles.runButton} disabled={disabled} onClick={run}>{busy ? "Admitting JPEG inspection…" : "Inspect JPEG structure"}</button>{current && <button type="button" onClick={() => onViewReceipt(current.receipt.id)}>Open receipt / export</button>}</div></header>
    <div className={styles.sourceBar}><div><span className={styles.eyebrow}>Selected original</span><strong title={evidence?.originalFilename}>{evidence?.originalFilename ?? "Select acquired evidence in the investigation rail"}</strong>{evidence && <span>{bytes(evidence.original.byteLength)} · preserved original</span>}</div><label className={styles.field}>Recorded inspection<Select size="md" aria-label="Recorded JPEG inspection" value={selectedId} onChange={event => setReceiptId(event.target.value)}><option value="">{sourceReceipts.length ? "Latest recorded inspection" : "No JPEG inspection recorded"}</option>{sourceReceipts.map(r => <option key={r.id} value={r.id}>{r.completion} · {r.sealedAt} · {r.id.slice(0, 8)}</option>)}</Select></label></div>
    {embedPhotoPreview && <PhotoPreview detail={detail} evidenceId={evidenceId} analyzers={analyzers} pending={pending} refresh={refresh} onViewReceipt={onViewReceipt} onRunInspection={onRunInspection} onSelectAnchor={onSelectAnchor} focusAnchor={focusAnchor}/>}
    <details className={styles.policy}><summary><span>Descriptive observations</span><strong>UNKNOWN: tampering · double compression · encoder quality · entropy</strong><span>Scientific limits</span></summary><p>Tampering, double compression, encoder quality and entropy validity remain UNKNOWN. Entropy coefficients are not decoded. These observations do not determine authenticity, device identity or AI generation.</p><p>JPEG applicability is established by the native parser, not the filename. Original media is never decoded in this workspace.</p>{current?.report?.limitations.map((limit, i) => <p key={i}>{limit}</p>)}</details>
    {analyzer?.reason && <p className={styles.warning}>{analyzer.reason}</p>}{evidence && evidence.original.byteLength > JPEG_STRUCTURE_LIMITS.maxInputBytes && <p className={styles.warning}>{mediaHint(evidence) === "jpeg" ? "This bounded instrument accepts at most 32 MiB. The acquired original remains preserved." : `JPEG Structure requires JPEG-encoded evidence; this source is declared as ${evidence.declaredMime ?? "an unknown type"}. Admission checks the actual bytes. The acquired original remains preserved.`}</p>}
    {!!active.length && <p role="status" className={styles.note}>{active.map(attempt => `${attempt.status} · ${attempt.id}`).join("; ")} · use the investigation's existing run controls to stop an active inspection.</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}{message && <p role="status" className={styles.message}>{message}</p>}
    {selectedId && !current && !error && <p role="status" className={styles.empty}>Verifying recorded report and source ancestry…</p>}
    {!selectedId && !active.length && <div className={styles.empty}><span className={styles.eyebrow}>No recorded JPEG inspection</span><h3>{evidence ? "Inspect this original's compressed structure" : "Choose evidence to begin"}</h3><p>The CPU instrument reads preserved source bytes and records their coding declarations. Its report, failure outcome and receipt remain part of this case.</p></div>}
    {current && <>
      {effectiveMode === "analysis" && (current.report ? <JpegReportPanel key={current.receipt.id} report={current.report} /> : <div className={`${styles.notice} ${styles.failure}`}><strong>Inspection failed · no validated JPEG report</strong><p>A malformed or refused input is not evidence of tampering. The original, execution record, diagnostics and failure receipt are preserved.</p>{current.receipt.limitations.map((limit, i) => <p key={i}>{limit}</p>)}<Details label="Recorded failure and execution diagnostics" value={{ execution: current.receipt.execution, findings: current.receipt.findings }} /></div>)}
      {(mode === undefined || mode === "compare") && <div className={effectiveMode === "compare" ? styles.compareArea : styles.compareDisclosure}><label className={styles.field}>Compare with another recorded JPEG inspection in this case<Select size="md" aria-label="Compare recorded JPEG inspection" value={selectedCompareId} onChange={event => setCompareId(event.target.value)}><option value="">Choose a recorded inspection</option>{receipts.filter(r => r.id !== selectedId).map(r => <option key={r.id} value={r.id}>{detail.evidence.find(e => r.inputs.some(input => input.id === e.original.id))?.originalFilename ?? "Preserved source"} · {r.completion} · {r.id.slice(0, 8)}</option>)}</Select></label>{compareError && <p role="alert" className={styles.error}>{compareError}</p>}{selectedCompareId && !compared && !compareError && <p role="status" className={styles.note}>Verifying comparison report…</p>}{compared && <JpegInspectionComparison key={`${current.receipt.id}:${compared.receipt.id}`} a={current} b={compared} onViewReceipt={onViewReceipt} />}{effectiveMode === "compare" && !selectedCompareId && <div className={styles.empty}><h3>Select a comparison inspection</h3><p>Compare recorded coding declarations and exact quantization values. Matching or differing structures do not establish authenticity or encoding history.</p></div>}</div>}
      <details className={styles.provenance}><summary>Exact source, analyzer and receipt provenance</summary><dl>{[["Evidence", current.evidence.id], ["Source SHA-256", current.evidence.original.sha256], ["Source bytes", current.evidence.original.byteLength], ["Receipt SHA-256", current.receipt.receiptSha256], ["Specification SHA-256", current.specification.specSha256], ["Analyzer", `${current.receipt.analyzer.id}/${current.receipt.analyzer.version}`], ["Implementation SHA-256", current.receipt.analyzer.implementationSha256], ["Environment SHA-256", current.receipt.environmentSha256], ["Parser source SHA-256", current.report?.parserSourceSha256 ?? "No validated report"], ["Report SHA-256", current.reportArtifact?.sha256 ?? "No validated report"]].map(([label, value]) => <div key={String(label)}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><Details label="Frozen specification and sealed receipt" value={{ specification: current.specification, receipt: current.receipt }} /></details>
      <footer className={styles.footer}>{current.reportArtifact && <a href={`/api/forensics/artifacts/${current.reportArtifact.id}?caseId=${detail.case.id}`} download>Download recorded report.json</a>}<span>jpeg-structure/v1 · source-bound observations · existing verified receipt / export</span></footer>
    </>}
  </section>;
}
