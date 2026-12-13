"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "@/lib/forensics/contracts";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { JpegInspectionView } from "@/lib/forensics/jpeg-view-types";
import type { PixelInspectionView } from "@/lib/forensics/pixel-view-types";
import { parseJpegStructureReport } from "@/lib/forensics/jpeg-types";
import { parsePixelDomainReport } from "@/lib/forensics/pixel-types";
import { CAPTURE_RESIDUAL_POLICY, parseCaptureResidualReport, type CaptureResidualParameters } from "@/lib/forensics/capture-residual-types";
import type { CaptureResidualView, CaptureResidualPreview } from "@/lib/forensics/capture-residual-view-types";
import styles from "./capture-residual-workbench.module.css";
import { unreportedReceiptStatus } from "@/lib/forensics/recorded-outcome";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const SCIENTIFIC_STATUS = "NOT_DEMONSTRATED — PHYSICAL REFERENCE COHORT MISSING";
type SourceView = { jpeg: JpegInspectionView; pixel: PixelInspectionView };
type Preview = CaptureResidualPreview;
function same(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  const ak = Object.keys(a).sort(), bk = Object.keys(b).sort();
  return same(ak, bk) && ak.every(k => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
const sameArtifact = (a: ArtifactRef | undefined | null, b: ArtifactRef | undefined | null) => !!a && !!b && ["id", "sha256", "byteLength", "role", "storage", "objectKey"].every(k => a[k as keyof ArtifactRef] === b[k as keyof ArtifactRef]);
async function response<T>(result: Response): Promise<T> {
  const value = await result.json();
  if (!result.ok) throw new Error(typeof value.error === "string" ? value.error : `Request failed (${result.status}).`);
  return value as T;
}
function validateParent(view: JpegInspectionView | PixelInspectionView, caseId: string, evidenceId: string, receiptId: string, analyzerId: "jpeg-structure" | "pixel-domain") {
  if (view.schema !== (analyzerId === "jpeg-structure" ? "forensic-jpeg-inspection-view/v1" : "forensic-pixel-inspection-view/v1")
      || view.receipt.id !== receiptId || view.receipt.caseId !== caseId || view.evidence.caseId !== caseId || view.evidence.id !== evidenceId
      || view.receipt.analyzer.id !== analyzerId || view.receipt.completion !== "complete" || !sha.test(view.receipt.receiptSha256)
      || view.specification.caseId !== caseId || view.specification.id !== view.receipt.experimentId || view.specification.specSha256 !== view.receipt.specSha256
      || !view.report || !view.reportArtifact || view.report.applicability !== "APPLICABLE"
      || !view.receipt.inputs.some(a => sameArtifact(a, view.evidence.original)) || !view.receipt.outputs.some(a => sameArtifact(a, view.reportArtifact)))
    throw new Error("Select complete applicable source-bound JPEG and pixel receipts from this case.");
  if (view.report.input.evidenceId !== evidenceId || view.report.input.sha256 !== view.evidence.original.sha256 || view.report.input.byteLength !== view.evidence.original.byteLength)
    throw new Error("The retained parent report differs from the acquired original.");
}
/** Joins already recorded JSON. The browser neither decodes originals nor measures display PNGs. */
export function validateCaptureResidualSource(source: SourceView, caseId: string, evidenceId: string, jpegReceiptId: string, pixelReceiptId: string): SourceView {
  validateParent(source.jpeg, caseId, evidenceId, jpegReceiptId, "jpeg-structure");
  validateParent(source.pixel, caseId, evidenceId, pixelReceiptId, "pixel-domain");
  const jpeg = parseJpegStructureReport(source.jpeg.report), pixel = parsePixelDomainReport(source.pixel.report);
  if (!sameArtifact(source.jpeg.evidence.original, source.pixel.evidence.original) || !jpeg.parseComplete || jpeg.trailingBytes !== 0
      || !jpeg.frame || !["SOF0", "SOF2"].includes(jpeg.frame.marker) || jpeg.frame.precision !== 8
      || !pixel.analysisPlane || !["gray", "Y"].includes(pixel.analysisPlane.component) || pixel.nativeFrame.bitDepth !== 8
      || pixel.nativeFrame.streamIndex !== 0 || pixel.nativeFrame.decodedOrdinal !== 0
      || jpeg.frame.width !== pixel.nativeFrame.width || jpeg.frame.height !== pixel.nativeFrame.height
      || !source.pixel.receipt.outputs.some(a => a.role === "native-decoded" && a.storage === "derived" && a.sha256 === pixel.nativeFrame.outputSha256 && a.byteLength === pixel.nativeFrame.rawByteLength))
    throw new Error("The parents do not resolve one eligible 8-bit gray/Y JPEG still and its exact retained native output.");
  source.jpeg.report = jpeg; source.pixel.report = pixel;
  return source;
}
function sourceDomain(source: SourceView) {
  const p = source.pixel.report!;
  return [source.jpeg.report!.parserSourceSha256, p.methodSourceSha256, p.nativeFrame.nativePixelFormat, p.analysisPlane?.component, p.nativeFrame.width, p.nativeFrame.height,
    p.nativeFrame.decoderBuild, p.nativeFrame.streamColorDeclarations, p.nativeFrame.orientation];
}
export function captureResidualPreviewUrl(caseId: string, preview: Preview, nativeSha256: string, outputs: readonly ArtifactRef[]): string | null {
  if (!uuid.test(caseId) || !uuid.test(preview.artifact?.id ?? "") || !sha.test(preview.artifact?.sha256 ?? "")
      || preview.artifact.role !== "display-proxy" || preview.artifact.storage !== "derived" || preview.sourceNativeSha256 !== nativeSha256
      || !outputs.some(a => sameArtifact(a, preview.artifact)) || !Number.isSafeInteger(preview.width) || preview.width < 1 || preview.width > 4096
      || !Number.isSafeInteger(preview.height) || preview.height < 1 || preview.height > 4096
      || preview.conversion !== "ffmpeg-native-to-rgb24-png/v1" || preview.displayOnly !== true)
    return null;
  const expected = `/api/forensics/artifacts/${preview.artifact.id}?caseId=${caseId}&display=png`;
  return preview.url === expected ? expected : null;
}
/** Check the exact selected receipt and its retained source/native/display joins before rendering. */
export function validateCaptureResidualView(view: CaptureResidualView, caseId: string, evidenceId: string, receiptId: string): CaptureResidualView {
  if (view.schema !== "forensic-capture-residual-view/v1" || view.receipt.id !== receiptId || view.receipt.caseId !== caseId || view.receipt.analyzer.id !== "capture-residual"
      || view.specification.caseId !== caseId || view.specification.id !== view.receipt.experimentId || view.specification.specSha256 !== view.receipt.specSha256
      || !Array.isArray(view.evidence) || view.evidence.length !== 2 || view.evidence[0].id !== evidenceId || view.evidence[0].id === view.evidence[1].id
      || !Array.isArray(view.sources) || view.sources.length !== 2)
    throw new Error("The recorded residual comparison differs from this case, selected ordered pair or receipt.");
  if (view.report) {
    const report = parseCaptureResidualReport(view.report);
    const frozen = view.specification.parameters as unknown as CaptureResidualParameters;
    if (view.receipt.completion !== "complete" || report.scientificStatus !== SCIENTIFIC_STATUS || !view.reportArtifact
        || !same(frozen.policy, CAPTURE_RESIDUAL_POLICY) || !Array.isArray(frozen.sources) || frozen.sources.length !== 2
        || view.reportArtifact.role !== "analysis-report" || view.reportArtifact.storage !== "derived" || !view.receipt.outputs.some(a => sameArtifact(a, view.reportArtifact)))
      throw new Error("The residual comparison has no complete sealed measurement report.");
    for (const [i, source] of view.sources.entries()) {
      const retained = report.sources[i];
      validateCaptureResidualSource(source, caseId, view.evidence[i].id, retained.jpeg.receiptId, retained.pixel.receiptId);
      const selected = frozen.sources[i];
      if (selected.evidenceId !== view.evidence[i].id || !sameArtifact(selected.nativeArtifact, retained.nativeArtifact)
          || !sameArtifact(view.evidence[i].original, source.pixel.evidence.original) || !sameArtifact(retained.sourceArtifact, view.evidence[i].original)
          || retained.evidenceId !== view.evidence[i].id || !same(retained.jpegReport, source.jpeg.report) || !same(retained.pixelReport, source.pixel.report)
          || retained.jpeg.receiptSha256 !== source.jpeg.receipt.receiptSha256 || retained.pixel.receiptSha256 !== source.pixel.receipt.receiptSha256
          || retained.jpeg.specSha256 !== source.jpeg.specification.specSha256 || retained.pixel.specSha256 !== source.pixel.specification.specSha256)
        throw new Error("A residual source, native report or exact parent receipt was substituted.");
      for (const kind of ["jpeg", "pixel"] as const) {
        const binding = selected[kind], parent = source[kind];
        const { receiptSha256: _receiptSha, ...receiptMaterial } = parent.receipt;
        const { specSha256: _specSha, ...specMaterial } = parent.specification;
        if (binding.receiptId !== parent.receipt.id || binding.receiptSha256 !== parent.receipt.receiptSha256
            || binding.specId !== parent.specification.id || binding.specSha256 !== parent.specification.specSha256
            || !sameArtifact(binding.reportArtifact, parent.reportArtifact) || !same(JSON.parse(binding.receiptMaterialJson), receiptMaterial)
            || !same(JSON.parse(binding.specMaterialJson), specMaterial)) throw new Error("The exact frozen parent receipt or original specification was substituted.");
      }
    }
    if (!same(sourceDomain(view.sources[0]), sourceDomain(view.sources[1]))) throw new Error("The residual source domains differ.");
    const previews = view.previews;
    if (!Array.isArray(previews) || previews.length !== 2 || previews.some((p, i) => !captureResidualPreviewUrl(caseId, p, report.sources[i].pixelReport.nativeFrame.outputSha256, view.receipt.outputs)))
      throw new Error("A governed residual display derivative was substituted.");
    view.report = report;
  } else if (view.receipt.completion === "complete" || view.reportArtifact) throw new Error("The sealed residual output is missing its validated report.");
  return view;
}
async function loadSource(caseId: string, evidenceId: string, jpegId: string, pixelId: string, signal: AbortSignal): Promise<SourceView> {
  const [jpeg, pixel] = await Promise.all([
    fetch(`/api/forensics/jpeg/${jpegId}?caseId=${caseId}`, { cache: "no-store", signal }).then(r => response<JpegInspectionView>(r)),
    fetch(`/api/forensics/pixel/${pixelId}?caseId=${caseId}`, { cache: "no-store", signal }).then(r => response<PixelInspectionView>(r)),
  ]);
  return validateCaptureResidualSource({ jpeg, pixel }, caseId, evidenceId, jpegId, pixelId);
}
const rational = (v: { numerator: string; denominator: string }) => `${v.numerator}/${v.denominator}`;
function Details({ label, value }: { label: string; value: unknown }) { return <details className={styles.details}><summary>{label}</summary><pre>{JSON.stringify(value, null, 2)}</pre></details>; }
function GovernedStill({ view, index }: { view: CaptureResidualView; index: number }) {
  const [failed, setFailed] = useState(false), evidence = view.evidence[index], source = view.sources[index], frame = source.pixel.report!.nativeFrame;
  const preview = view.previews[index];
  const url = preview && captureResidualPreviewUrl(view.receipt.caseId, preview, frame.outputSha256, view.receipt.outputs);
  return <figure className={styles.still} aria-label={`Residual source ${index === 0 ? "A" : "B"} display derivative`} data-native-sha256={frame.outputSha256} data-display-sha256={preview?.artifact.sha256}>
    {url && preview && !failed ? <img src={url} width={preview.width} height={preview.height} alt={`Governed display derivative ${index === 0 ? "A" : "B"}: ${evidence.originalFilename}`} onError={() => setFailed(true)} /> : <p className={styles.previewUnavailable} role="status">Governed display unavailable. Native measurements and exact identities remain recorded.</p>}
    <figcaption><strong>{index === 0 ? "A" : "B"} · {evidence.originalFilename}</strong><span>Evidence <code>{evidence.id}</code></span><span>Original SHA-256 <code>{evidence.original.sha256}</code></span><span>Native stream 0 · ordinal 0 · {frame.width} × {frame.height} · {frame.nativePixelFormat}</span><span>Native SHA-256 <code>{frame.outputSha256}</code></span><span>Component SHA-256 <code>{source.pixel.report!.analysisPlane!.sha256}</code></span><span>Display SHA-256 <code>{preview?.artifact.sha256 ?? "Unavailable"}</code></span><small>Separate display-only conversion · {preview?.conversion ?? "unavailable"}. No display sample supplies a measurement.</small></figcaption>
  </figure>;
}
export function CaptureResidualReportPanel({ view, onViewReceipt }: { view: CaptureResidualView; onViewReceipt?: (id: string, centerReceiptId?: string) => void }) {
  const report = view.report;
  if (!report) return <div className={styles.notice}><strong>Analysis failed / refused · no validated residual measurements</strong><p>The exact failure receipt and original evidence remain preserved. Failure does not establish manipulation.</p>{view.receipt.limitations.map((v, i) => <p key={i}>{v}</p>)}<Details label="Preserved failure and execution diagnostics" value={{ execution: view.receipt.execution, findings: view.receipt.findings }} /></div>;
  const m = report.measurements;
  return <section aria-label="Recorded capture residual comparison">
    <div className={styles.science} role="note"><strong>{report.scientificStatus}</strong><span>CONTROLLED_DEMONSTRATION · numerical integration controls, not independent physical-camera captures.</span><span>Sensor contribution · PRNU identification · device attribution · authenticity · manipulation: UNKNOWN.</span></div>
    <div className={styles.coverage} aria-label="Residual measured coverage"><strong>{report.domain.component} · {report.domain.width} × {report.domain.height} · native 8-bit {report.domain.nativePixelFormat}</strong><span>Interior measured: {report.coverage.measuredSampleCount}/{report.coverage.fullSampleCount}</span><span>Unavailable one-pixel border: {report.coverage.unavailableBorderSampleCount}</span><span>Outside raster: uninspected</span></div>
    <div className={styles.pairGrid}><GovernedStill key={`a-${view.receipt.id}`} view={view} index={0} /><GovernedStill key={`b-${view.receipt.id}`} view={view} index={1} /></div>
    <div className={styles.tableScroll}><table className={styles.table} aria-label="Exact residual measurements"><caption>Fixed local-mean residual · exact reduced rational code-value measurements (DN²)</caption><thead><tr><th>Recorded quantity</th><th>Exact result</th></tr></thead><tbody>{[["Residual variance A", m.varianceA], ["Residual variance B", m.varianceB], ["Cross-capture covariance", m.covariance], ["Half centered paired-difference energy", m.halfDifferenceEnergy]].map(([label, value]) => <tr key={String(label)}><th scope="row">{String(label)}</th><td>{rational(value as { numerator: string; denominator: string })}</td></tr>)}</tbody></table></div>
    <p className={styles.note}>Residual r = 9 × center − sum(full 3×3 neighborhood); reported code-value residual is r/9. No registration, resampling, fitted threshold, matching score or device verdict.</p>
    <p className={styles.note}>{m.repeatabilityInterpretation}. Zero variance is a recorded observation, never evidence of missing or estimated variation.</p>
    <div className={styles.tableScroll}><table className={styles.table} aria-label="Exact residual integer accumulators"><caption>Whole matched interior · no ROI or data-dependent exclusions</caption><thead><tr>{["N", "SA", "SB", "QA", "QB", "QAB", "QD"].map(k => <th key={k}>{k}</th>)}</tr></thead><tbody><tr>{["N", "SA", "SB", "QA", "QB", "QAB", "QD"].map(k => <td key={k}>{String(m[k as keyof typeof m])}</td>)}</tr></tbody></table></div>
    <p className={styles.note}>Digital endpoint counts in measured components: A 0={m.endpointCountsA.zero}, 255={m.endpointCountsA.max}; B 0={m.endpointCountsB.zero}, 255={m.endpointCountsB.max}. These do not independently establish physical sensor saturation.</p>
    <div className={styles.parentLinks}>{view.sources.map((s, i) => <Fragment key={s.pixel.receipt.id}><button type="button" onClick={() => onViewReceipt?.(s.jpeg.receipt.id, view.receipt.id)}>Open source {i === 0 ? "A" : "B"} JPEG parent receipt</button><button type="button" onClick={() => onViewReceipt?.(s.pixel.receipt.id, view.receipt.id)}>Open source {i === 0 ? "A" : "B"} native pixel parent receipt</button></Fragment>)}</div>
    <Details label="Exact source, native layout, parent receipts and processing declarations" value={{ sources: report.sources, domain: report.domain, coverage: report.coverage }} />
    <details className={styles.details}><summary>Scientific limitations and unavailable claims</summary>{report.limitations.map((s, i) => <p key={i}>{s}</p>)}<p>JPEG processing, scene texture, illumination, gain/exposure, clipping and camera processing can share or change structure. Similarity does not prove common device origin. No physical reference cohort or sensor qualification is supplied by this demonstration.</p></details>
  </section>;
}
export interface CaptureResidualWorkbenchProps {
  detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; evidenceId: string; refresh: () => Promise<void>; onViewReceipt: (id: string, centerReceiptId?: string) => void;
  mode?: "analysis" | "compare"; onRunInspection?: (analyzerId: string, parameters: Record<string, unknown>, sourceReceiptIds: string[]) => Promise<void>;
  pending?: boolean; onSelectReceipt?: (id: string) => void; selectedReceiptId?: string;
}
function completeParents(detail: ForensicCaseView, evidence: EvidenceItem | undefined, analyzer: string): ForensicReceipt[] {
  return evidence ? detail.receipts.filter(r => r.analyzer.id === analyzer && r.completion === "complete" && r.inputs.some(a => sameArtifact(a, evidence.original))).sort((a, b) => b.sealedAt.localeCompare(a.sealedAt)) : [];
}
function firstSource(spec: ExperimentSpec | undefined): unknown {
  const sources = spec?.parameters.sources;
  return Array.isArray(sources) && sources[0] && typeof sources[0] === "object" ? (sources[0] as Record<string, unknown>).evidenceId : null;
}
export function CaptureResidualWorkbench({ detail, analyzers, evidenceId, refresh, onViewReceipt, mode = "analysis", onRunInspection, pending = false, onSelectReceipt, selectedReceiptId }: CaptureResidualWorkbenchProps) {
  const [otherId, setOtherId] = useState(""), [selectedParents, setSelectedParents] = useState<[string, string, string, string]>(["", "", "", ""]), [receiptId, setReceiptId] = useState("");
  const [sources, setSources] = useState<[SourceView, SourceView] | null>(null), [view, setView] = useState<CaptureResidualView | null>(null), [parentError, setParentError] = useState(""), [error, setError] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false), inFlight = useRef(false);
  const a = detail.evidence.find(e => e.id === evidenceId), others = detail.evidence.filter(e => e.id !== evidenceId), b = others.find(e => e.id === otherId) ?? others[0];
  const groups = [completeParents(detail, a, "jpeg-structure"), completeParents(detail, a, "pixel-domain"), completeParents(detail, b, "jpeg-structure"), completeParents(detail, b, "pixel-domain")];
  const ids = groups.map((group, i) => group.some(p => p.id === selectedParents[i]) ? selectedParents[i] : group[0]?.id ?? "");
  const receipts = detail.receipts.filter(r => r.analyzer.id === "capture-residual" && firstSource(detail.experiments.find(s => s.id === r.experimentId)) === evidenceId).sort((x, y) => y.sealedAt.localeCompare(x.sealedAt));
  const selectedId = receipts.some(r => r.id === receiptId) ? receiptId : receipts[0]?.id ?? "", externalId = receipts.some(r => r.id === selectedReceiptId) ? selectedReceiptId : "";
  const current = view?.receipt.id === selectedId && view.receipt.caseId === detail.case.id && view.evidence[0].id === evidenceId ? view : null;
  const currentSources = sources && sources[0].pixel.receipt.caseId === detail.case.id && sources[1].pixel.receipt.caseId === detail.case.id && sources[0].pixel.evidence.id === a?.id && sources[1].pixel.evidence.id === b?.id && sources[0].jpeg.receipt.id === ids[0] && sources[0].pixel.receipt.id === ids[1] && sources[1].jpeg.receipt.id === ids[2] && sources[1].pixel.receipt.id === ids[3] ? sources : null;
  const specs = new Set(detail.experiments.filter(s => s.analyzer.id === "capture-residual" && firstSource(s) === evidenceId).map(s => s.id));
  const active = detail.attempts.filter(v => specs.has(v.experimentId) && ["queued", "running"].includes(v.status)), analyzer = analyzers.find(v => v.id === "capture-residual");
  const disabled = busy || pending || !a || !b || !analyzer?.available || detail.case.status !== "open" || !!active.length || !currentSources;
  useEffect(() => { if (externalId) setReceiptId(externalId); }, [externalId]);
  useEffect(() => {
    setSources(null); setParentError(""); if (!a || !b || ids.some(id => !id)) return;
    const abort = new AbortController();
    Promise.all([loadSource(detail.case.id, a.id, ids[0], ids[1], abort.signal), loadSource(detail.case.id, b.id, ids[2], ids[3], abort.signal)])
      .then(pair => { if (!same(sourceDomain(pair[0]), sourceDomain(pair[1]))) throw new Error("Selected sources have incompatible native measurement domains; no conversion or registration is attempted."); if (!abort.signal.aborted) setSources(pair as [SourceView, SourceView]); })
      .catch(e => { if (!abort.signal.aborted) setParentError(e instanceof Error ? e.message : String(e)); });
    return () => abort.abort();
  }, [detail.case.id, a?.id, b?.id, ids[0], ids[1], ids[2], ids[3]]);
  useEffect(() => {
    setView(null); setError(""); if (!selectedId) return;
    const abort = new AbortController();
    fetch(`/api/forensics/capture-residual/${selectedId}?caseId=${detail.case.id}`, { cache: "no-store", signal: abort.signal }).then(r => response<CaptureResidualView>(r))
      .then(v => validateCaptureResidualView(v, detail.case.id, evidenceId, selectedId)).then(v => { if (!abort.signal.aborted) setView(v); }).catch(e => { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e)); });
    return () => abort.abort();
  }, [detail.case.id, evidenceId, selectedId]);
  useEffect(() => { onSelectReceipt?.(current?.receipt.id ?? ""); }, [current?.receipt.id, onSelectReceipt]);
  async function run() {
    if (inFlight.current || disabled || !currentSources) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      if (onRunInspection) await onRunInspection("capture-residual", { ...CAPTURE_RESIDUAL_POLICY }, ids);
      else { await response(await fetch("/api/forensics/experiments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseId: detail.case.id, analyzerId: "capture-residual", sourceReceiptIds: ids, parameters: { ...CAPTURE_RESIDUAL_POLICY }, idempotencyKey: crypto.randomUUID() }) })); await refresh(); }
      setReceiptId(""); setMessage("Admitted one ordered pair from four exact sealed JPEG/pixel parents. No original decode or seek is requested. History owns cancellation, receipt and export.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { inFlight.current = false; setBusy(false); }
  }
  const status = active.length ? active[0].status : current ? current.report ? current.report.applicability : unreportedReceiptStatus(detail, current.receipt.id) : selectedId ? "Verifying" : "Not run";
  function openSelectedParent(id: string) {
    const retained = current?.report?.sources.some(s => s.jpeg.receiptId === id || s.pixel.receiptId === id);
    onViewReceipt(id, retained ? current!.receipt.id : undefined);
  }
  return <section className={styles.workbench} aria-label="Capture residual comparison workbench" data-mode={mode}>
    <header className={styles.toolbar}><div className={styles.title}><span>F8.1 · bounded descriptive CPU observations</span><h2>Capture residual comparison</h2></div><span className={styles.status}>{status}</span><div className={styles.actions}><button type="button" className={styles.runButton} disabled={disabled} onClick={run}>{busy ? "Admitting residual comparison…" : "Compare retained image residuals"}</button>{current && <button type="button" onClick={() => onViewReceipt(current.receipt.id)}>Open receipt / export</button>}</div></header>
    <div className={styles.science}><strong>{SCIENTIFIC_STATUS}</strong><span>CONTROLLED_DEMONSTRATION · inputs are not independently captured physical-device references.</span><span>Arithmetic and integration evidence cannot establish sensor origin, PRNU identification or camera attribution.</span></div>
    <div className={styles.sourceChoices}><div><span className={styles.eyebrow}>Source A · selected acquired evidence</span><strong>{a?.originalFilename ?? "Choose acquired JPEG evidence in the investigation rail"}</strong><small>{a?.id ?? "No source selected"}</small></div><label className={styles.field}>Source B · acquired evidence<Select size="md" aria-label="Residual comparison source B" value={b?.id ?? ""} disabled={busy || pending || !!active.length} onChange={e => { setOtherId(e.target.value); setSelectedParents(["", "", "", ""]); }}><option value="">Choose another acquired source</option>{others.map(e => <option key={e.id} value={e.id}>{e.originalFilename} · {e.id.slice(0, 8)}</option>)}</Select></label></div>
    <div className={styles.parentChoices}>{groups.map((group, i) => <label className={styles.field} key={i}>{i < 2 ? "Source A" : "Source B"} · complete {i % 2 === 0 ? "JPEG" : "native pixel"} receipt<Select size="md" aria-label={`Residual ${i < 2 ? "A" : "B"} ${i % 2 === 0 ? "JPEG" : "pixel"} parent receipt`} value={ids[i]} disabled={busy || pending || !!active.length} onChange={e => setSelectedParents(v => v.map((id, j) => j === i ? e.target.value : id) as [string, string, string, string])}><option value="">{group.length ? "Latest complete recorded parent" : "No complete parent for this source"}</option>{group.map(r => <option key={r.id} value={r.id}>{r.sealedAt} · {r.id.slice(0, 8)}</option>)}</Select></label>)}</div>
    <details className={styles.policy}><summary>Fixed code-value residuals · visible partial coverage · no device verdict</summary><p>Exactly two sources and four complete eligible F6.1/F6.2 parents. The measurement reuses retained raw bytes; existing accepted F6/F7 contracts remain unchanged. The whole matched raster is used except its unavailable one-pixel border.</p><p>One fixed 3×3 filter and exact covariance/half centered difference energy. No automatic registration, resampling, fitted threshold, interpretation score or data-dependent ROI. Unknown declarations remain UNKNOWN. Previews are separate governed display derivatives, never measurements.</p></details>
    {analyzer?.reason && <p className={styles.warning}>{analyzer.reason}</p>}{!!active.length && <p role="status" className={styles.warning}>{active.map(v => `${v.status} · ${v.id}`).join("; ")} · cancellation remains in History.</p>}
    {parentError && <p role="alert" className={styles.error}>{parentError}</p>}{error && <p role="alert" className={styles.error}>{error}</p>}{message && <p role="status" className={styles.message}>{message}</p>}
    {!currentSources && ids.every(Boolean) && !parentError && <p role="status" className={styles.note}>Verifying the four complete parent receipts, exact native identities and matching domain…</p>}
    {currentSources && <div className={styles.parentLinks} aria-label="Selected four parent receipts">{currentSources.map((s, i) => <Fragment key={s.pixel.receipt.id}><button type="button" onClick={() => openSelectedParent(s.jpeg.receipt.id)}>Open selected {i === 0 ? "A" : "B"} JPEG receipt</button><button type="button" onClick={() => openSelectedParent(s.pixel.receipt.id)}>Open selected {i === 0 ? "A" : "B"} native pixel receipt</button></Fragment>)}</div>}
    <label className={`${styles.field} ${styles.recordedChoice}`}>Recorded F8.1 comparison<Select size="md" aria-label="Recorded capture residual comparison" value={selectedId} onChange={e => setReceiptId(e.target.value)}><option value="">{receipts.length ? "Latest recorded comparison" : "No comparison recorded"}</option>{receipts.map(r => <option key={r.id} value={r.id}>{r.completion} · {r.id.slice(0, 8)}</option>)}</Select></label>
    {!selectedId && !active.length && <div className={styles.empty}><h3>Select two source-bound JPEG/native parent pairs</h3><p>Record JPEG and native pixel inspections first using their existing analyzers. This control measures retained components and does not start a decoder or invent a physical capture cohort.</p></div>}
    {selectedId && !current && !error && <p role="status" className={styles.note}>Verifying the exact recorded pair and sealed residual report…</p>}
    {current && <><div className={styles.content}><CaptureResidualReportPanel key={current.receipt.id} view={current} onViewReceipt={onViewReceipt} /></div><details className={styles.provenance}><summary>Exact frozen specification, receipt and output provenance</summary><dl>{[["Receipt SHA-256", current.receipt.receiptSha256], ["Specification SHA-256", current.specification.specSha256], ["Implementation SHA-256", current.receipt.analyzer.implementationSha256], ["Environment SHA-256", current.receipt.environmentSha256], ["Method source SHA-256", current.report?.methodSourceSha256 ?? "No validated report"], ["Report SHA-256", current.reportArtifact?.sha256 ?? "No validated report"]].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl><Details label="Frozen original specification and sealed residual receipt" value={{ specification: current.specification, receipt: current.receipt }} /></details><footer className={styles.footer}>{current.reportArtifact && uuid.test(current.reportArtifact.id) && <a href={`/api/forensics/artifacts/${current.reportArtifact.id}?caseId=${detail.case.id}`} download>Download recorded report.json</a>}<span>capture-residual-repeatability/v1 · existing receipts / provenance / export</span></footer></>}
  </section>;
}
