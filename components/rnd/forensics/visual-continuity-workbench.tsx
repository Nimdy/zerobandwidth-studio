"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ArtifactRef, ExperimentSpec } from "@/lib/forensics/contracts";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import type { VideoInspectionView } from "@/lib/forensics/video-inspection-view-types";
import { parseVideoInspectionParameters, parseVideoInspectionReport, type VideoInspectionFrame } from "@/lib/forensics/video-inspection-types";
import { VISUAL_CONTINUITY_POLICY, parseVisualContinuityReport, type VisualContinuityComponent, type VisualContinuityParameters, type VisualContinuityReport } from "@/lib/forensics/visual-continuity-types";
import type { VisualContinuityView } from "@/lib/forensics/visual-continuity-view-types";
import { inspectionRational } from "./video-inspection-plots";
import { videoInspectionPreviewUrl } from "./video-inspection-workbench";
import styles from "./visual-continuity-workbench.module.css";
import { unreportedReceiptStatus } from "@/lib/forensics/recorded-outcome";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const unavailable = (value: string | null) => value ?? "Unavailable";
function same(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  const ak = Object.keys(a).sort(), bk = Object.keys(b).sort();
  return same(ak, bk) && ak.every(k => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
const sameArtifact = (a: ArtifactRef | undefined, b: ArtifactRef | undefined) => !!a && !!b && ["id", "sha256", "byteLength", "role", "storage", "objectKey"].every(k => a[k as keyof ArtifactRef] === b[k as keyof ArtifactRef]);
async function response<T>(result: Response): Promise<T> {
  const value = await result.json();
  if (!result.ok) throw new Error(typeof value.error === "string" ? value.error : `Request failed (${result.status}).`);
  return value as T;
}
/** This read joins already-recorded observations and PNGs; it never reads video. */
export function validateVisualContinuityParent(view: VideoInspectionView, caseId: string, evidenceId: string, receiptId: string): VideoInspectionView {
  if (view.schema !== "forensic-video-inspection-view/v1" || view.receipt.id !== receiptId || view.receipt.caseId !== caseId || view.evidence.caseId !== caseId || view.evidence.id !== evidenceId
      || view.receipt.analyzer.id !== "video-inspection" || view.receipt.completion !== "complete" || !sha.test(view.receipt.receiptSha256)
      || view.specification.id !== view.receipt.experimentId || view.specification.caseId !== caseId || view.specification.specSha256 !== view.receipt.specSha256 || !view.report || !view.reportArtifact)
    throw new Error("The parent must be one complete sealed F7.2 inspection from this case and source.");
  view.report = parseVideoInspectionReport(view.report);
  if (view.report.input.evidenceId !== evidenceId || view.report.input.sha256 !== view.evidence.original.sha256 || view.report.input.byteLength !== view.evidence.original.byteLength
      || !same(parseVideoInspectionParameters(view.specification.parameters), view.report.policy)
      || !view.receipt.inputs.some(a => sameArtifact(a, view.evidence.original))
      || view.reportArtifact.role !== "analysis-report" || view.reportArtifact.storage !== "derived" || !view.receipt.outputs.some(a => sameArtifact(a, view.reportArtifact!)))
    throw new Error("The parent observations differ from the sealed source and frozen F7.2 window.");
  if (!Array.isArray(view.previews) || view.previews.length !== view.report.previews.length || view.previews.some((p, i) => {
    const expected = view.report!.previews[i];
    return !expected || Object.entries(expected).some(([key, value]) => p[key as keyof typeof p] !== value) || !videoInspectionPreviewUrl(caseId, p)
      || !view.receipt.outputs.some(a => sameArtifact(a, p.artifact));
  })) throw new Error("The parent display derivatives differ from its sealed native frames.");
  return view;
}
async function loadParent(caseId: string, evidenceId: string, receiptId: string, signal: AbortSignal): Promise<VideoInspectionView> {
  return validateVisualContinuityParent(await response<VideoInspectionView>(await fetch(`/api/forensics/video-inspection/${receiptId}?caseId=${caseId}`, { cache: "no-store", signal })), caseId, evidenceId, receiptId);
}
export function validateVisualContinuityView(view: VisualContinuityView, caseId: string, evidenceId: string, receiptId: string): VisualContinuityView {
  if (view.schema !== "forensic-visual-continuity-view/v1" || view.receipt.id !== receiptId || view.receipt.caseId !== caseId || view.evidence.caseId !== caseId || view.evidence.id !== evidenceId
      || view.receipt.analyzer.id !== "visual-continuity" || view.specification.caseId !== caseId || view.specification.id !== view.receipt.experimentId || view.specification.specSha256 !== view.receipt.specSha256)
    throw new Error("The recorded continuity analysis differs from this case, source and receipt.");
  const frozen = view.specification.parameters as unknown as VisualContinuityParameters;
  if (!frozen.parent || !same(frozen.policy, VISUAL_CONTINUITY_POLICY)) throw new Error("The continuity specification has no exact parent binding.");
  const p = frozen.parent;
  view.parent = validateVisualContinuityParent(view.parent, caseId, evidenceId, p.receiptId);
  const { receiptSha256: _receiptSha, ...receiptMaterial } = view.parent.receipt;
  const { specSha256: _specSha, ...specMaterial } = view.parent.specification;
  if (!same(JSON.parse(p.receiptMaterialJson), receiptMaterial) || !same(JSON.parse(p.specMaterialJson), specMaterial))
    throw new Error("The retained parent receipt or original frozen specification material differs.");
  if (p.evidenceId !== evidenceId || p.receiptSha256 !== view.parent.receipt.receiptSha256 || p.specId !== view.parent.specification.id || p.specSha256 !== view.parent.specification.specSha256
      || !sameArtifact(p.reportArtifact, view.parent.reportArtifact!) || !sameArtifact(view.evidence.original, view.parent.evidence.original)
      || !Array.isArray(p.nativeArtifacts) || p.nativeArtifacts.length !== view.parent.report!.frames.length
      || p.nativeArtifacts.some((a, i) => a.role !== "native-decoded" || a.storage !== "derived" || a.sha256 !== view.parent.report!.frames[i].outputSha256 || a.byteLength !== view.parent.report!.frames[i].rawByteLength || !view.parent.receipt.outputs.some(o => sameArtifact(a, o)))
      || !Array.isArray(p.displayArtifacts) || p.displayArtifacts.length !== view.parent.previews.length || p.displayArtifacts.some((a, i) => !sameArtifact(a, view.parent.previews[i].artifact)))
    throw new Error("The continuity parent receipt, source or ordered native/display artifacts were substituted.");
  if (view.report) {
    view.report = parseVisualContinuityReport(view.report);
    const b = view.report.parent;
    if (view.receipt.completion !== "complete" || b.caseId !== caseId || b.evidenceId !== evidenceId || b.receiptId !== p.receiptId || b.receiptSha256 !== p.receiptSha256 || b.specId !== p.specId || b.specSha256 !== p.specSha256
        || !sameArtifact(b.sourceArtifact, view.evidence.original) || !sameArtifact(b.reportArtifact, p.reportArtifact) || !same(view.report.inspection, view.parent.report)
        || !view.reportArtifact || view.reportArtifact.role !== "analysis-report" || view.reportArtifact.storage !== "derived" || !view.receipt.outputs.some(a => sameArtifact(a, view.reportArtifact!)))
      throw new Error("The continuity measurements do not match their exact parent inspection and sealed output.");
  } else if (view.receipt.completion === "complete" || view.reportArtifact) throw new Error("The sealed continuity output is missing its validated report.");
  return view;
}
async function loadContinuity(caseId: string, evidenceId: string, receiptId: string, signal: AbortSignal): Promise<VisualContinuityView> {
  return validateVisualContinuityView(await response<VisualContinuityView>(await fetch(`/api/forensics/visual-continuity/${receiptId}?caseId=${caseId}`, { cache: "no-store", signal })), caseId, evidenceId, receiptId);
}
function Details({ label, value }: { label: string; value: unknown }) {
  return <details className={styles.details}><summary>{label}</summary><pre>{JSON.stringify(value, null, 2)}</pre></details>;
}
function FrameTiming({ frame }: { frame: VideoInspectionFrame }) {
  return <dl className={styles.timing}>{[["Raw frame.pts", unavailable(frame.rawPts)], ["Presentation seconds", inspectionRational(frame.presentationTime)], ["Source-relative seconds", inspectionRational(frame.sourceRelativeTime)], ["Best-effort timestamp", unavailable(frame.bestEffortTimestamp)], ["Frame pkt_dts", unavailable(frame.pktDts)], ["Filter PTS", unavailable(frame.filterPts)], ["Picture type / key frame", `${frame.pictureType} / ${frame.keyFrame ? "key frame" : "not key"}`], ["Capture time", "UNKNOWN"]].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>;
}
function PairStill({ parent, index, side }: { parent: VideoInspectionView; index: number; side: "A" | "B" }) {
  const [failed, setFailed] = useState(false), frame = parent.report!.frames[index], preview = parent.previews[index], url = preview && videoInspectionPreviewUrl(parent.evidence.caseId, preview);
  return <figure className={styles.still} aria-label={`Continuity frame ${side} display derivative`} data-frame-ordinal={frame.outputOrdinal} data-native-sha256={frame.outputSha256} data-display-sha256={preview?.sha256}>
    {url && !failed ? <img src={url} alt={`Recorded display derivative ${side}: stream ${parent.report!.policy.streamIndex}, verified native output ${frame.outputOrdinal}`} width={preview.width} height={preview.height} onError={() => setFailed(true)} /> : <p className={styles.previewUnavailable} role="status">Display preview unavailable. Exact native identities and recorded measurements remain available.</p>}
    <figcaption><strong>{side} · verified native output ordinal {frame.outputOrdinal}</strong><span>Raw frame.pts {unavailable(frame.rawPts)} · source-relative {inspectionRational(frame.sourceRelativeTime)} s</span><span>Native SHA-256 <code>{frame.outputSha256}</code></span><span>Existing display SHA-256 <code>{preview?.sha256 ?? "Unavailable"}</code></span><details><summary>Exact recorded timing and display conversion</summary><FrameTiming frame={frame} />{frame.timestampReason && <p>{frame.timestampReason}</p>}<p>PNG: {preview.width} × {preview.height} · {preview.byteLength} B · display only · {preview.conversion}. Display color conversion never supplies measurements.</p></details></figcaption>
  </figure>;
}
function PairPlot({ report, component, selected, onSelect }: { report: VisualContinuityReport; component: VisualContinuityComponent; selected: number; onSelect: (index: number) => void }) {
  const left = 42, right = 748, top = 12, bottom = 70, x = (i: number) => report.pairs.length === 1 ? (left + right) / 2 : left + i / (report.pairs.length - 1) * (right - left);
  // Floating conversion draws SVG coordinates only. Exact counts and fractions
  // below remain the native report values; no threshold or score is computed.
  const points = report.pairs.map(p => p.components.find(c => c.component === component));
  const y = (i: number) => bottom - Number(points[i]!.changedSampleFraction.numerator) / Number(points[i]!.changedSampleFraction.denominator) * (bottom - top);
  return <svg viewBox="0 0 790 112" role="img" aria-label={`${component} changed-sample fraction by adjacent native ordinal pair`} data-visual-continuity-plot="changed-sample-fraction"><title>Fixed zero-to-one changed-sample fraction axis, native ordinal pair order. This is a component code-value observation without a threshold, rank or continuity verdict.</title>{[0, 1].map(n => <g key={n}><line x1={left} x2={right} y1={bottom - n * (bottom - top)} y2={bottom - n * (bottom - top)} className={styles.gridLine} /><text x="30" y={bottom - n * (bottom - top) + 4} textAnchor="end" className={styles.svgLabel}>{n}</text></g>)}{report.pairs.map((p, i) => <g key={p.fromOrdinal}>{points[i] && <><circle cx={x(i)} cy={y(i)} r={selected === i ? 5 : 3.5} className={selected === i ? styles.selectedPoint : styles.plotPoint} role="button" tabIndex={0} aria-label={`Select continuity pair ${p.fromOrdinal} to ${p.toOrdinal} in plot`} onClick={() => onSelect(i)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(i); } }} data-pair-from={p.fromOrdinal} data-pair-to={p.toOrdinal} data-component={component} data-fraction-numerator={points[i]!.changedSampleFraction.numerator} data-fraction-denominator={points[i]!.changedSampleFraction.denominator}><title>{`${p.fromOrdinal}→${p.toOrdinal} ${component}: C/N=${points[i]!.changedSampleCount}/${points[i]!.sampleCount}; exact reduced ${inspectionRational(points[i]!.changedSampleFraction)}`}</title></circle></>}{(report.pairs.length <= 8 || i === 0 || i === report.pairs.length - 1 || i % 3 === 0) && <text x={x(i)} y="98" textAnchor="middle" className={styles.svgLabel}>{p.fromOrdinal}→{p.toOrdinal}</text>}</g>)}</svg>;
}
/** The two pictures are retained F7.2 PNGs, never browser-decoded originals. */
export function VisualContinuityReportPanel({ view }: { view: VisualContinuityView }) {
  const report = view.report!, inspection = report.inspection, [selected, setSelected] = useState(0), [chosenComponent, setComponent] = useState<VisualContinuityComponent>(report.pairs[0]?.components[0]?.component ?? "gray");
  const pairIndex = Math.min(selected, inspection.frames.length - 2), pair = report.pairs[pairIndex], interval = inspection.adjacentIntervals[pairIndex];
  const component = report.pairs[0]?.components.some(c => c.component === chosenComponent) ? chosenComponent : report.pairs[0]?.components[0]?.component;
  return <section aria-label="Recorded visual continuity observations">
    <div className={styles.coverage} aria-label="Visual continuity inspected coverage"><strong>Verified native ordinals {inspection.coverage.firstOrdinal}–{inspection.coverage.lastOrdinal} · {report.pairCoverage.selectedFrameCount} retained frames</strong><strong>{report.pairCoverage.measuredPairCount}/{report.pairCoverage.adjacentPairCount} adjacent pairs measured</strong><span>Outside this interval: uninspected</span><span>Whole-video coverage and source end: UNKNOWN</span><span>No re-decode · no seek · no cross-window bridge</span></div>
    <div className={styles.pairHeading}><div><h3>Inspect an adjacent native-frame pair</h3><p>Stream {inspection.policy.streamIndex} · {inspection.nativeLayout.width} × {inspection.nativeLayout.height} · {inspection.nativeLayout.nativePixelFormat} · {inspection.nativeLayout.bitDepth}-bit · parent receipt {report.parent.receiptId.slice(0, 8)}</p></div><div className={styles.pairControls}><button type="button" disabled={pairIndex === 0} onClick={() => setSelected(pairIndex - 1)}>Previous recorded pair</button><label className={styles.field}>Native ordinal pair<Select size="md" aria-label="Selected visual continuity pair" value={String(pairIndex)} onChange={e => setSelected(Number(e.target.value))}>{inspection.frames.slice(0, -1).map((f, i) => <option key={f.outputOrdinal} value={i}>{f.outputOrdinal}→{inspection.frames[i + 1].outputOrdinal}</option>)}</Select></label><button type="button" disabled={pairIndex === inspection.frames.length - 2} onClick={() => setSelected(pairIndex + 1)}>Next recorded pair</button></div></div>
    <div className={styles.pairGrid}><PairStill key={`a-${pairIndex}`} parent={view.parent} index={pairIndex} side="A" /><PairStill key={`b-${pairIndex}`} parent={view.parent} index={pairIndex + 1} side="B" /></div>
    <div className={styles.pairFacts}><span>Full native bytes equal: <strong>{pair ? pair.sameNativeBytes ? "Yes" : "No" : interval.sameNativeBytes ? "Yes · inherited F7.2 observation" : "No · inherited F7.2 observation"}</strong></span><span>Exact raw-PTS interval: <strong>{inspectionRational(interval.deltaSeconds)} s · {interval.classification}</strong></span><span>Capture time: <strong>UNKNOWN</strong></span></div>
    {report.applicability === "APPLICABLE" && pair ? <><div className={styles.tableScroll}><table className={styles.table} aria-label="Exact native component differences"><caption>Pair {pair.fromOrdinal}→{pair.toOrdinal} · native 8-bit component code values</caption><thead><tr><th>Component</th><th>Sample dimensions</th><th>Sample count N</th><th>Changed count C</th><th>Absolute sum S</th><th>Changed fraction C/N</th><th>Mean absolute difference S/N</th><th>Maximum absolute difference</th></tr></thead><tbody>{pair.components.map(c => <tr key={c.component} data-measured-component={c.component}><th scope="row">{c.component}</th><td>{c.width} × {c.height}</td><td>{c.sampleCount}</td><td>{c.changedSampleCount}</td><td>{c.sumAbsoluteDifference}</td><td>{c.changedSampleCount}/{c.sampleCount}<small>Reduced: {inspectionRational(c.changedSampleFraction)}</small></td><td>{c.sumAbsoluteDifference}/{c.sampleCount}<small>Reduced: {inspectionRational(c.meanAbsoluteDifference)}</small></td><td>{c.maximumAbsoluteDifference}</td></tr>)}</tbody></table></div><p className={styles.note}>Components keep their own sample dimensions, including subsampled chroma and alpha. Native code-value differences do not measure physical brightness or perceptual similarity.</p>{component && <figure className={styles.plot}><figcaption><span>Adjacent-pair observations · C/N · fixed 0–1 axis</span><label className={styles.field}>Component<Select size="sm" aria-label="Continuity plot component" value={component} onChange={e => setComponent(e.target.value as VisualContinuityComponent)}>{report.pairs[0].components.map(c => <option key={c.component} value={c.component}>{c.component}</option>)}</Select></label></figcaption><PairPlot report={report} component={component} selected={pairIndex} onSelect={setSelected} /><p className={styles.note}>Native ordinal order. No elapsed-time normalization, threshold, ranking or continuity verdict.</p></figure>}<div className={styles.tableScroll}><table className={styles.table} aria-label="Recorded adjacent-pair component observations"><thead><tr><th>Native pair</th><th>Component</th><th>C/N</th><th>S/N</th><th>Maximum</th><th>Full native bytes equal</th><th>Inherited raw-PTS interval</th></tr></thead><tbody>{report.pairs.map((p, i) => { const c = p.components.find(v => v.component === component)!; return <tr key={p.fromOrdinal} data-selected-pair={i === pairIndex} data-recorded-continuity-pair={`${p.fromOrdinal}:${p.toOrdinal}`}><th scope="row"><button type="button" aria-label={`Inspect recorded continuity pair ${p.fromOrdinal} to ${p.toOrdinal}`} aria-pressed={i === pairIndex} onClick={() => setSelected(i)}>{p.fromOrdinal}→{p.toOrdinal}</button></th><td>{c.component}</td><td>{c.changedSampleCount}/{c.sampleCount}</td><td>{c.sumAbsoluteDifference}/{c.sampleCount}</td><td>{c.maximumAbsoluteDifference}</td><td>{p.sameNativeBytes ? "Yes" : "No"}</td><td>{inspectionRational(inspection.adjacentIntervals[i].deltaSeconds)} s · {inspection.adjacentIntervals[i].classification}</td></tr>; })}</tbody></table></div></> : <div className={styles.notice}><strong>NOT_APPLICABLE · native component measurements unavailable</strong><p>{report.reason}</p><p>The existing display derivatives remain available for human inspection. No 8-bit conversion supplies measurements and no unavailable result is shown as zero.</p></div>}
    <details className={styles.details}><summary>Inherited F7.1 timing and F7.2 coverage observations</summary><p>Requested ordinals {inspection.selection.requestedStartOrdinal}–{inspection.selection.requestedStartOrdinal + inspection.selection.requestedFrameCount - 1}; actual native ordinals {inspection.selection.actualFirstOrdinal}–{inspection.selection.actualLastOrdinal}. Ordinal basis: continuous decoder output from source start. Frame order is preserved even when PTS is missing, repeated or decreasing.</p><p>Raw PTS, best-effort timestamps, DTS and source-relative seconds stay distinct. Bitstream decode order and capture time remain UNKNOWN.</p><pre>{JSON.stringify({ sourceEncoding: inspection.sourceEncoding, selection: inspection.selection, coverage: inspection.coverage, cadenceSummary: inspection.cadenceSummary, adjacentIntervals: inspection.adjacentIntervals }, null, 2)}</pre></details>
    <Details label="Exact ordered parent native and display artifact bindings" value={(view.specification.parameters as unknown as VisualContinuityParameters).parent} />
    <details className={styles.details}><summary>Scientific limits and unavailable inferences</summary>{report.limitations.map((limit, i) => <p key={i}>{limit}</p>)}<p>Editing, deleted or inserted frames, AI generation, camera motion reconstruction, authenticity and capture time: UNKNOWN. Static scenes, lighting, movement and compression can change these values without establishing a cause.</p></details>
  </section>;
}

export interface VisualContinuityWorkbenchProps {
  detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; evidenceId: string; refresh: () => Promise<void>; onViewReceipt: (id: string) => void;
  mode?: "analysis" | "compare"; onRunInspection?: (analyzerId: string, parameters: Record<string, unknown>, sourceReceiptIds: string[]) => Promise<void>;
  pending?: boolean; onSelectReceipt?: (id: string) => void; selectedReceiptId?: string;
}
function boundParent(specification: ExperimentSpec | undefined): { evidenceId?: unknown; receiptId?: unknown } | null {
  const value = specification?.parameters.parent;
  return value && typeof value === "object" && !Array.isArray(value) ? value as { evidenceId?: unknown; receiptId?: unknown } : null;
}
export function VisualContinuityWorkbench({ detail, analyzers, evidenceId, refresh, onViewReceipt, mode = "analysis", onRunInspection, pending = false, onSelectReceipt, selectedReceiptId }: VisualContinuityWorkbenchProps) {
  const [parentId, setParentId] = useState(""), [receiptId, setReceiptId] = useState(""), [parent, setParent] = useState<VideoInspectionView | null>(null), [view, setView] = useState<VisualContinuityView | null>(null);
  const [parentError, setParentError] = useState(""), [error, setError] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false), inFlight = useRef(false);
  const evidence = detail.evidence.find(e => e.id === evidenceId), analyzer = analyzers.find(a => a.id === "visual-continuity");
  const parents = detail.receipts.filter(r => r.analyzer.id === "video-inspection" && r.completion === "complete" && r.inputs.some(i => i.id === evidence?.original.id && i.sha256 === evidence.original.sha256)).sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  const receipts = detail.receipts.filter(r => r.analyzer.id === "visual-continuity" && boundParent(detail.experiments.find(s => s.id === r.experimentId))?.evidenceId === evidenceId).sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  const selectedId = receipts.some(r => r.id === receiptId) ? receiptId : receipts[0]?.id ?? "", selectedParentId = parents.some(r => r.id === parentId) ? parentId : parents[0]?.id ?? "";
  const externalId = receipts.some(r => r.id === selectedReceiptId) ? selectedReceiptId : "";
  const current = view?.receipt.id === selectedId && view.receipt.caseId === detail.case.id && view.evidence.id === evidenceId ? view : null;
  const currentParent = parent?.receipt.id === selectedParentId && parent.receipt.caseId === detail.case.id && parent.evidence.id === evidenceId ? parent : null;
  const specs = new Set(detail.experiments.filter(s => s.analyzer.id === "visual-continuity" && boundParent(s)?.evidenceId === evidenceId).map(s => s.id));
  const active = detail.attempts.filter(a => specs.has(a.experimentId) && ["queued", "running"].includes(a.status));
  const disabled = busy || pending || !evidence || !analyzer?.available || detail.case.status !== "open" || !!active.length || !currentParent;
  useEffect(() => { if (externalId) setReceiptId(externalId); }, [externalId]);
  useEffect(() => { setParent(null); setParentError(""); if (!selectedParentId) return; const abort = new AbortController(); loadParent(detail.case.id, evidenceId, selectedParentId, abort.signal).then(v => { if (!abort.signal.aborted) setParent(v); }).catch(e => { if (!abort.signal.aborted) setParentError(String(e.message)); }); return () => abort.abort(); }, [detail.case.id, evidenceId, selectedParentId]);
  useEffect(() => { setView(null); setError(""); if (!selectedId) return; const abort = new AbortController(); loadContinuity(detail.case.id, evidenceId, selectedId, abort.signal).then(v => { if (!abort.signal.aborted) setView(v); }).catch(e => { if (!abort.signal.aborted) setError(String(e.message)); }); return () => abort.abort(); }, [detail.case.id, evidenceId, selectedId]);
  useEffect(() => { onSelectReceipt?.(current?.receipt.id ?? ""); }, [current?.receipt.id, onSelectReceipt]);
  function parentLabel(id: string) { const r = parents.find(p => p.id === id), s = detail.experiments.find(v => v.id === r?.experimentId); try { const p = parseVideoInspectionParameters(s?.parameters); return `Stream ${p.streamIndex} · ordinals ${p.startOrdinal}–${Number(p.startOrdinal) + Number(p.frameCount) - 1} · ${id.slice(0, 8)}`; } catch { return `Frozen F7.2 window · ${id.slice(0, 8)}`; } }
  async function run() {
    if (inFlight.current || disabled || !currentParent) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      if (onRunInspection) await onRunInspection("visual-continuity", { ...VISUAL_CONTINUITY_POLICY }, [currentParent.receipt.id]);
      else { await response(await fetch("/api/forensics/experiments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseId: detail.case.id, analyzerId: "visual-continuity", sourceReceiptIds: [currentParent.receipt.id], parameters: { ...VISUAL_CONTINUITY_POLICY }, idempotencyKey: crypto.randomUUID() }) })); await refresh(); }
      setReceiptId(""); setMessage("Visual continuity admitted from exactly one sealed F7.2 receipt. No original decode or seek is requested. Existing run history owns cancellation, receipt and export.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { inFlight.current = false; setBusy(false); }
  }
  const status = active.length ? active[0].status : current ? current.report ? current.report.applicability : unreportedReceiptStatus(detail, current.receipt.id) : selectedId ? "Verifying" : "Not run";
  return <section className={styles.workbench} aria-label="Visual continuity measurement workbench" data-mode={mode}>
    <header className={styles.toolbar}><div className={styles.title}><span>F7.3 · derived CPU observations</span><h2>Visual continuity measurements</h2></div><span className={styles.status}>{status}</span><div className={styles.actions}><button type="button" className={styles.runButton} disabled={disabled} onClick={run}>{busy ? "Admitting component measurements…" : "Measure retained adjacent frames"}</button>{current && <button type="button" onClick={() => onViewReceipt(current.receipt.id)}>Open receipt / export</button>}</div></header>
    <div className={styles.sourceBar}><div><span className={styles.eyebrow}>Selected preserved original</span><strong>{evidence?.originalFilename ?? "Choose acquired evidence in the investigation rail"}</strong>{evidence && <small>{evidence.original.byteLength.toLocaleString()} B · native bytes retained by F7.2</small>}</div><label className={styles.field}>Next analysis: sealed F7.2 receipt<Select size="md" aria-label="Parent sealed video inspection receipt" value={selectedParentId} disabled={busy || pending || !!active.length} onChange={e => setParentId(e.target.value)}><option value="">{parents.length ? "Latest complete F7.2 inspection" : "No complete F7.2 inspection for this source"}</option>{parents.map(r => <option key={r.id} value={r.id}>{parentLabel(r.id)}</option>)}</Select></label><label className={styles.field}>Recorded F7.3 analysis<Select size="md" aria-label="Recorded visual continuity analysis" value={selectedId} onChange={e => setReceiptId(e.target.value)}><option value="">{receipts.length ? "Latest recorded analysis" : "No visual continuity recorded"}</option>{receipts.map(r => <option key={r.id} value={r.id}>{r.completion} · parent {String(boundParent(detail.experiments.find(s => s.id === r.experimentId))?.receiptId ?? "unavailable").slice(0, 8)} · {r.id.slice(0, 8)}</option>)}</Select></label></div>
    <details className={styles.policy}><summary><span>Native component differences · no continuity verdict</span><strong>UNKNOWN: editing · deleted frames · AI generation · authenticity</strong><span>Scientific limits +</span></summary><p>Exactly one complete sealed F7.2 window supplies 2–16 consecutive native frames and its existing PNGs. No original is decoded or sought again; separate windows are never bridged.</p><p>Changed count C / sample count N, integer absolute sum S / N and maximum difference are measured separately per supported 8-bit native component. PNGs are display-only color conversions, never measurements.</p><p>There is no threshold, rank, anomaly score, registration, motion compensation or change per second. Missing, repeated and decreasing timestamps preserve native ordinal order. Static scenes, lighting, movement and compression can alter code values without identifying a cause.</p></details>
    {currentParent && <div className={styles.content}><div className={styles.coverage} aria-label="Selected parent inspection for next analysis"><span>Next analysis parent: <strong>{currentParent.receipt.id}</strong></span><span>Verified ordinals {currentParent.report!.coverage.firstOrdinal}–{currentParent.report!.coverage.lastOrdinal} · {currentParent.report!.frames.length} frames</span><button type="button" className={styles.receiptButton} onClick={() => onViewReceipt(currentParent.receipt.id)}>Open exact parent receipt</button></div>{currentParent.report!.nativeLayout.bitDepth !== 8 && <p className={styles.note}>Higher-bit native layout: this version records NOT_APPLICABLE. Existing display previews remain inspectable; no 8-bit conversion supplies measurements.</p>}</div>}
    {analyzer?.reason && <p className={styles.warning}>{analyzer.reason}</p>}{!!active.length && <p role="status" className={styles.warning}>{active.map(a => `${a.status} · ${a.id}`).join("; ")} · cancellation remains in History.</p>}
    {parentError && <p role="alert" className={styles.error}>{parentError}</p>}{error && <p role="alert" className={styles.error}>{error}</p>}{message && <p role="status" className={styles.message}>{message}</p>}
    {selectedParentId && !currentParent && !parentError && <p role="status" className={styles.note}>Verifying the complete parent inspection and retained display identities…</p>}{selectedId && !current && !error && <p role="status" className={styles.empty}>Verifying exact parent, ordered native frames and sealed component observations…</p>}
    {!selectedId && !active.length && <div className={styles.empty}><h3>{parents.length ? "Measure one retained F7.2 window" : "First select a complete recorded F7.2 inspection"}</h3><p>Choose the exact sealed parent above, then explicitly run. Measurements remain bounded to that window; all other frames are uninspected.</p></div>}
    {current && <><div className={styles.content}>{current.report ? <VisualContinuityReportPanel key={current.receipt.id} view={current} /> : <div className={styles.notice}><strong>Analysis failed / refused · no validated component measurements</strong><p>The sealed failure and original evidence remain preserved. Failure does not establish manipulation.</p>{current.receipt.limitations.map((l, i) => <p key={i}>{l}</p>)}<Details label="Preserved failure and execution diagnostics" value={{ execution: current.receipt.execution, findings: current.receipt.findings }} /></div>}</div><details className={styles.provenance}><summary>Exact source, parent receipt, native method and output provenance</summary><dl>{[["Evidence", current.evidence.id], ["Source SHA-256", current.evidence.original.sha256], ["Parent F7.2 receipt", current.parent.receipt.id], ["Parent receipt SHA-256", current.parent.receipt.receiptSha256], ["Parent specification SHA-256", current.parent.specification.specSha256], ["F7.3 receipt SHA-256", current.receipt.receiptSha256], ["Specification SHA-256", current.specification.specSha256], ["Analyzer", `${current.receipt.analyzer.id}/${current.receipt.analyzer.version}`], ["Implementation SHA-256", current.receipt.analyzer.implementationSha256], ["Environment SHA-256", current.receipt.environmentSha256], ["Method source SHA-256", current.report?.methodSourceSha256 ?? "No validated report"], ["Report SHA-256", current.reportArtifact?.sha256 ?? "No validated report"]].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl><button type="button" className={styles.receiptButton} onClick={() => onViewReceipt(current.parent.receipt.id)}>Open recorded parent receipt / export</button><Details label="Frozen specification and sealed continuity receipt" value={{ specification: current.specification, receipt: current.receipt }} /></details><footer className={styles.footer}>{current.reportArtifact && uuid.test(current.reportArtifact.id) && <a href={`/api/forensics/artifacts/${current.reportArtifact.id}?caseId=${detail.case.id}`} download>Download recorded report.json</a>}<span>visual-continuity/v1 · bounded descriptive measurements · existing receipt / export</span></footer></>}
  </section>;
}
