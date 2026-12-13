"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import { PhotoPreview } from "./photo-preview";
import type { MediaAnchorFocus, MediaAnchorSelection } from "./investigator-media-selection";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import type { PixelInspectionView } from "@/lib/forensics/pixel-view-types";
import { PIXEL_DOMAIN_LIMITS, PIXEL_DOMAIN_POLICY, comparePixelDomainReports, parsePixelDomainReport, type PixelDomainReport } from "@/lib/forensics/pixel-types";
import { PixelMeasurementPlots, PixelRecordedValues } from "./pixel-plots";
import styles from "./pixel-workbench.module.css";
import { unreportedReceiptStatus } from "@/lib/forensics/recorded-outcome";

const bytes = (value: number) => `${value.toLocaleString()} B`;
async function response<T>(result: Response): Promise<T> {
  const value = await result.json();
  if (!result.ok) throw new Error(typeof value.error === "string" ? value.error : `Request failed (${result.status}).`);
  return value as T;
}
async function loadInspection(caseId: string, receiptId: string, signal: AbortSignal): Promise<PixelInspectionView> {
  const view = await response<PixelInspectionView>(await fetch(`/api/forensics/pixel/${receiptId}?caseId=${caseId}`, { cache: "no-store", signal }));
  if (view.schema !== "forensic-pixel-inspection-view/v1" || view.receipt.id !== receiptId || view.receipt.caseId !== caseId || view.evidence.caseId !== caseId || view.receipt.analyzer.id !== "pixel-domain")
    throw new Error("Recorded pixel inspection does not match this case, analyzer and receipt.");
  if (view.report) {
    view.report = parsePixelDomainReport(view.report);
    if (view.report.input.evidenceId !== view.evidence.id || view.report.input.sha256 !== view.evidence.original.sha256 || view.report.input.byteLength !== view.evidence.original.byteLength)
      throw new Error("Recorded pixel measurements do not match the acquired source.");
  }
  return view;
}
function Details({ label, value }: { label: string; value: unknown }) {
  return <details className={styles.details}><summary>{label}</summary><pre>{JSON.stringify(value, null, 2)}</pre></details>;
}
function Domain({ report }: { report: PixelDomainReport }) {
  const frame = report.nativeFrame;
  return <div className={styles.domain} aria-label="Recorded pixel processing domain">
    <div><span>Source encoding declaration</span><strong>{report.sourceEncoding.codecName ?? "Unknown"} · {report.sourceEncoding.pixelFormatDeclaration ?? "Pixel format unknown"}</strong></div>
    <div><span>Native decoder output</span><strong>{frame.width} × {frame.height} · {frame.nativePixelFormat} · {frame.bitDepth}-bit</strong></div>
    <div><span>Analysis component</span><strong>{report.analysisPlane ? `${report.analysisPlane.component} · unsigned 8-bit code values` : "Unavailable for this native format"}</strong></div>
    <div><span>Selected frame</span><strong>Stream {frame.streamIndex} · ordinal {frame.decodedOrdinal}<br />PTS {frame.pts} · timebase {frame.timeBaseNumerator}/{frame.timeBaseDenominator}</strong></div>
  </div>;
}

/** Recorded JSON and SVG only. Original media is decoded by the governed native
 * worker; no browser image decoder, resampling or measurement runs here. */
export function PixelReportPanel({ report }: { report: PixelDomainReport }) {
  const metrics = report.metrics;
  return <section aria-label="Recorded pixel-domain measurements">
    <Domain report={report} />
    {report.applicability === "NOT_APPLICABLE" || !metrics ? <div className={styles.notice}><strong>NOT_APPLICABLE · {report.reason}</strong><p>Native decoded identity remains recorded. No analysis plane or pixel measurements are fabricated for this unsupported domain.</p></div> : <>
      <div className={styles.summary} aria-label="Recorded component summary">{[["Minimum", metrics.summary.minimum], ["Maximum", metrics.summary.maximum], ["Mean", metrics.summary.mean], ["Population variance", metrics.summary.variance]].map(([label, value]) => <span key={label}>{label}<strong>{value}</strong></span>)}</div>
      <PixelMeasurementPlots series={[{ label: `${report.analysisPlane?.component} component`, metrics }]} />
      <PixelRecordedValues series={[{ label: "Selected source", metrics }]} />
      <Details label="Exact energy sums, support counts and normalization" value={metrics} />
    </>}
    <Details label="Source encoding, native output and analysis-plane conventions" value={{ sourceEncoding: report.sourceEncoding, nativeFrame: report.nativeFrame, analysisPlane: report.analysisPlane }} />
    <p className={styles.note}>Code values are not linear-light intensities. The red component is not luminance. No gamma correction, range expansion, color conversion, resizing, padding or registration is applied by this method.</p>
  </section>;
}

const comparisonValue = (value: unknown) => value === null ? "Unavailable" : Array.isArray(value) ? value.join(" × ") : String(value);
export function PixelInspectionComparison({ a, b, onViewReceipt }: { a: PixelInspectionView; b: PixelInspectionView; onViewReceipt?: (id: string) => void }) {
  if (!a.report || !b.report) return <div className={styles.notice}><strong>Comparison unavailable for a failed inspection</strong><p>No validated pixel report exists for a failed or refused inspection. Its original, diagnostics and sealed failure receipt remain available.</p></div>;
  const comparison = comparePixelDomainReports(a.report, b.report);
  return <section className={styles.comparison} aria-label="Recorded pixel-domain comparison">
    <div className={styles.comparisonHeading}><span>Source bytes: {comparison.sameInputBytes ? "identical" : "different"}</span><span>Measurement domains: {comparison.comparable ? "compatible recorded conventions" : "incompatible or unsupported"}</span></div>
    <div className={styles.compareSources}>{([{ letter: "A", view: a }, { letter: "B", view: b }] as const).map(({ letter, view }) => <section className={styles.compareSource} key={letter} aria-label={`Pixel comparison source ${letter}`}><h3>{letter} · {view.evidence.originalFilename}</h3><p>{view.report!.nativeFrame.width} × {view.report!.nativeFrame.height} · {view.report!.nativeFrame.nativePixelFormat} · {view.report!.analysisPlane?.component ?? "No supported analysis component"}</p><p>Color range: {view.report!.nativeFrame.streamColorDeclarations.color_range ?? "Unknown"} · transfer: {view.report!.nativeFrame.streamColorDeclarations.color_transfer ?? "Unknown"}</p>{onViewReceipt && <button type="button" className={styles.receiptButton} aria-label={`Open pixel comparison ${letter} receipt`} onClick={() => onViewReceipt(view.receipt.id)}>Receipt {view.receipt.id.slice(0, 8)} ↗</button>}</section>)}</div>
    {!comparison.comparable && <div className={styles.notice}><strong>Plots are not overlaid across incompatible measurement domains</strong><p>{comparison.reason}</p><p>Recorded fields remain side by side. Their numerical differences have no common-domain interpretation.</p></div>}
    {!comparison.sameDimensions && <p className={styles.warning}>Dimensions differ. Finite borders, crops and changed content can change these measurements. No alignment or causal attribution is performed.</p>}
    {comparison.comparable && a.report.metrics && b.report.metrics && <><PixelMeasurementPlots series={[{ label: a.evidence.originalFilename, metrics: a.report.metrics }, { label: b.evidence.originalFilename, metrics: b.report.metrics }]} /><PixelRecordedValues series={[{ label: "A", metrics: a.report.metrics }, { label: "B", metrics: b.report.metrics }]} /></>}
    <div className={styles.tableScroll}><table className={styles.table} aria-label="Pixel comparison recorded measurements"><thead><tr><th>Recorded field</th><th>A</th><th>B</th><th>Values</th></tr></thead><tbody>{comparison.rows.map(row => <tr key={row.field}><th scope="row">{row.field}</th><td>{comparisonValue(row.a)}</td><td>{comparisonValue(row.b)}</td><td>{row.equal ? "same" : "differ"}</td></tr>)}</tbody></table></div>
    <details className={styles.details}><summary>Comparison domain and interpretation limits</summary>{comparison.limitations.map(limit => <p key={limit}>{limit}</p>)}<pre>{JSON.stringify({ a: a.report.analysisPlane, b: b.report.analysisPlane, methodA: a.report.methodSourceSha256, methodB: b.report.methodSourceSha256, declarationsA: a.report.nativeFrame.streamColorDeclarations, declarationsB: b.report.nativeFrame.streamColorDeclarations }, null, 2)}</pre></details>
  </section>;
}

export interface PixelWorkbenchProps { /** False when the workspace already shows the governed photo as its media stage. */ embedPhotoPreview?: boolean;
  onSelectAnchor?:(selection:MediaAnchorSelection)=>void;focusAnchor?:MediaAnchorFocus|null;
  detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; evidenceId: string; refresh: () => Promise<void>; onViewReceipt: (id: string) => void;
  mode?: "analysis" | "compare"; onRunInspection?: (analyzerId: string, parameters: Record<string, unknown>) => Promise<void>; pending?: boolean; onSelectReceipt?: (id: string) => void; selectedReceiptId?: string;
}
export function PixelWorkbench({ detail, analyzers, evidenceId, refresh, onViewReceipt, mode = "analysis", onRunInspection, pending = false, onSelectReceipt, selectedReceiptId,onSelectAnchor,focusAnchor ,embedPhotoPreview=true}: PixelWorkbenchProps) {
  const [receiptId, setReceiptId] = useState(""), [compareId, setCompareId] = useState("");
  const [view, setView] = useState<PixelInspectionView | null>(null), [other, setOther] = useState<PixelInspectionView | null>(null);
  const [error, setError] = useState(""), [compareError, setCompareError] = useState("");
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const inFlight = useRef(false);
  const evidence = detail.evidence.find(item => item.id === evidenceId), analyzer = analyzers.find(item => item.id === "pixel-domain");
  const receipts = detail.receipts.filter(r => r.analyzer.id === "pixel-domain").sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  const sourceReceipts = receipts.filter(r => r.inputs.some(input => input.id === evidence?.original.id));
  const selectedId = sourceReceipts.some(r => r.id === receiptId) ? receiptId : sourceReceipts[0]?.id ?? "";
  const externalId = sourceReceipts.some(r => r.id === selectedReceiptId) ? selectedReceiptId : "";
  useEffect(() => { if (externalId) setReceiptId(externalId); }, [externalId]);
  const selectedCompareId = receipts.some(r => r.id === compareId && r.id !== selectedId) ? compareId : "";
  const current = view?.receipt.id === selectedId && view.receipt.caseId === detail.case.id ? view : null;
  const compared = other?.receipt.id === selectedCompareId && other.receipt.caseId === detail.case.id ? other : null;
  const experiments = new Set(detail.experiments.filter(spec => spec.analyzer.id === "pixel-domain" && spec.inputs.some(input => input.evidenceId === evidenceId)).map(spec => spec.id));
  const active = detail.attempts.filter(attempt => experiments.has(attempt.experimentId) && ["queued", "running"].includes(attempt.status));
  const disabled = busy || pending || !evidence || !analyzer?.available || detail.case.status !== "open" || !!active.length || evidence.original.byteLength > PIXEL_DOMAIN_LIMITS.maxInputBytes;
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
      if (onRunInspection) await onRunInspection("pixel-domain", PIXEL_DOMAIN_POLICY);
      else {
        await response(await fetch("/api/forensics/experiments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseId: detail.case.id, evidenceId, analyzerId: "pixel-domain", parameters: PIXEL_DOMAIN_POLICY, idempotencyKey: crypto.randomUUID() }) }));
        await refresh();
      }
      setReceiptId(""); setMessage("Pixel inspection admitted through the existing CPU worker. Status, cancellation and its sealed receipt remain in the investigation's run history.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const status = active.length ? active[0].status : current ? current.report?.applicability === "NOT_APPLICABLE" ? "Not applicable" : current.report ? "Completed" : unreportedReceiptStatus(detail, current.receipt.id) : selectedId ? "Verifying" : "Not run";
  return <section aria-label="Pixel-domain diagnostics inspection" className={styles.workbench} data-mode={mode}>
    <header className={styles.toolbar}><div className={styles.title}><span>F6.2 · CPU inspection</span><h2>Pixel-domain diagnostics</h2></div><span className={styles.status}>{status}</span><div className={styles.actions}><button type="button" className={styles.runButton} disabled={disabled} onClick={run}>{busy ? "Admitting pixel inspection…" : "Inspect pixel structure"}</button>{current && <button type="button" onClick={() => onViewReceipt(current.receipt.id)}>Open receipt / export</button>}</div></header>
    <div className={styles.sourceBar}><div><span className={styles.eyebrow}>Selected original</span><strong>{evidence?.originalFilename ?? "Select acquired evidence in the investigation rail"}</strong>{evidence && <small>{bytes(evidence.original.byteLength)} · preserved original</small>}</div><label className={styles.field}>Recorded inspection<Select size="md" aria-label="Recorded pixel inspection" value={selectedId} onChange={event => setReceiptId(event.target.value)}><option value="">{sourceReceipts.length ? "Latest recorded inspection" : "No pixel inspection recorded"}</option>{sourceReceipts.map(r => <option key={r.id} value={r.id}>{r.completion} · {r.sealedAt} · {r.id.slice(0, 8)}</option>)}</Select></label></div>
    {embedPhotoPreview && <PhotoPreview detail={detail} evidenceId={evidenceId} analyzers={analyzers} pending={pending} refresh={refresh} onViewReceipt={onViewReceipt} onRunInspection={onRunInspection} onSelectAnchor={onSelectAnchor} focusAnchor={focusAnchor}/>}
    <details className={styles.policy}><summary><span>Descriptive measurements</span><strong>UNKNOWN: resampling · interpolation kernel · manipulation</strong><span>Scientific limits +</span></summary><p>No detector, confidence score, authenticity verdict or processing-history inference. An authentic image may be resampled; an altered image may show none of these characteristics.</p><p>The fixed policy selects stream 0, decoded ordinal 0. Original media is decoded only by the pinned native worker. The browser displays recorded JSON and SVG; it never parses the original.</p><p>Selected native component code values have no luminance, gamma-corrected or physical-light interpretation. Color/range/transfer declarations and unsupported domains remain explicit.</p>{current?.report?.limitations.map((limit, i) => <p key={i}>{limit}</p>)}</details>
    {analyzer?.reason && <p className={styles.warning}>{analyzer.reason}</p>}{evidence && evidence.original.byteLength > PIXEL_DOMAIN_LIMITS.maxInputBytes && <p className={styles.warning}>This instrument accepts sources up to 32 MiB. The acquired original remains preserved.</p>}
    {!!active.length && <p role="status" className={styles.warning}>{active.map(attempt => `${attempt.status} · ${attempt.id}`).join("; ")} · use the investigation's existing run controls to stop an active inspection.</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}{message && <p role="status" className={styles.message}>{message}</p>}
    {selectedId && !current && !error && <p role="status" className={styles.empty}>Verifying recorded measurements and source ancestry…</p>}
    {!selectedId && !active.length && <div className={styles.empty}><span className={styles.eyebrow}>No recorded pixel inspection</span><h3>{evidence ? "Measure this original's native pixel structure" : "Choose evidence to begin"}</h3><p>Fixed directional energies and four autocorrelation lags. No fitted threshold, image alteration or resampling inference.</p></div>}
    {current && <>
      <div className={styles.content}>{mode === "analysis" ? current.report ? <PixelReportPanel report={current.report} /> : <div className={styles.notice}><strong>Inspection failed · no validated pixel report</strong><p>Malformed or refused input is not evidence of manipulation. The original, execution diagnostics and failure receipt remain preserved.</p>{current.receipt.limitations.map((limit, i) => <p key={i}>{limit}</p>)}<Details label="Recorded failure and execution diagnostics" value={{ execution: current.receipt.execution, findings: current.receipt.findings }} /></div> : <>
        <label className={`${styles.field} ${styles.compareField}`}>Compare with another recorded pixel inspection in this case<Select size="md" aria-label="Compare recorded pixel inspection" value={selectedCompareId} onChange={event => setCompareId(event.target.value)}><option value="">Choose a recorded inspection</option>{receipts.filter(r => r.id !== selectedId).map(r => <option key={r.id} value={r.id}>{detail.evidence.find(e => r.inputs.some(input => input.id === e.original.id))?.originalFilename ?? "Preserved source"} · {r.completion} · {r.id.slice(0, 8)}</option>)}</Select></label>
        {compareError && <p role="alert" className={styles.error}>{compareError}</p>}{selectedCompareId && !compared && !compareError && <p role="status" className={styles.note}>Verifying comparison report…</p>}{compared && <PixelInspectionComparison key={`${current.receipt.id}:${compared.receipt.id}`} a={current} b={compared} onViewReceipt={onViewReceipt} />}{!selectedCompareId && <div className={styles.empty}><h3>Select a comparison inspection</h3><p>Compare recorded code-value measurements. Compatible conventions do not establish matched content or causal processing history.</p></div>}
      </>}</div>
      <details className={styles.provenance}><summary>Exact source, native frame, analyzer and receipt provenance</summary><dl>{[["Evidence", current.evidence.id], ["Source SHA-256", current.evidence.original.sha256], ["Source bytes", current.evidence.original.byteLength], ["Receipt SHA-256", current.receipt.receiptSha256], ["Specification SHA-256", current.specification.specSha256], ["Analyzer", `${current.receipt.analyzer.id}/${current.receipt.analyzer.version}`], ["Implementation SHA-256", current.receipt.analyzer.implementationSha256], ["Environment SHA-256", current.receipt.environmentSha256], ["Method source SHA-256", current.report?.methodSourceSha256 ?? "No validated report"], ["Decoder build SHA-256", current.report?.nativeFrame.decoderBuild ?? "No validated report"], ["Native frame SHA-256", current.report?.nativeFrame.outputSha256 ?? "No validated report"], ["Analysis plane SHA-256", current.report?.analysisPlane?.sha256 ?? "Unavailable"], ["Report SHA-256", current.reportArtifact?.sha256 ?? "No validated report"]].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl><Details label="Frozen specification and sealed receipt" value={{ specification: current.specification, receipt: current.receipt }} /></details>
      <footer className={styles.footer}>{current.reportArtifact && <a href={`/api/forensics/artifacts/${current.reportArtifact.id}?caseId=${detail.case.id}`} download>Download recorded report.json</a>}<span>pixel-domain/v1 · source-bound code-value measurements · existing receipt / export</span></footer>
    </>}
  </section>;
}
