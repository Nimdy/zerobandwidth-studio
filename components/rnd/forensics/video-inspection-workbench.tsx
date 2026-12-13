"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import type { VideoInspectionView } from "@/lib/forensics/video-inspection-view-types";
import type { StagedVideoInspectionWindow } from "./video-navigation-workbench";
import { VIDEO_INSPECTION_LIMITS, VIDEO_INSPECTION_POLICY, compareVideoInspectionReports, parseVideoInspectionParameters, parseVideoInspectionReport, type VideoInspectionReport, type VideoInspectionPreview } from "@/lib/forensics/video-inspection-types";
import { VideoInspectionPlots, inspectionRational } from "./video-inspection-plots";
import styles from "./video-inspection-workbench.module.css";
import { unreportedReceiptStatus } from "@/lib/forensics/recorded-outcome";

const unavailable = (value: string | null) => value ?? "Unavailable";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
/** The case-bound adopted PNG is displayable; originals and native raw are not. */
export function videoInspectionPreviewUrl(caseId: string, preview: VideoInspectionView["previews"][number]): string | null {
  const a = preview.artifact;
  if (!uuid.test(caseId) || !a || !uuid.test(a.id) || a.role !== "display-proxy" || a.storage !== "derived"
      || a.sha256 !== preview.sha256 || a.byteLength !== preview.byteLength || !/^[a-f0-9]{64}$/.test(preview.sha256)
      || preview.byteLength < 1 || preview.byteLength > VIDEO_INSPECTION_LIMITS.maxPreviewBytes || preview.displayOnly !== true) return null;
  const url = `/api/forensics/artifacts/${a.id}?caseId=${caseId}&display=png`;
  return preview.url === url ? url : null;
}
async function response<T>(result: Response): Promise<T> {
  const value = await result.json();
  if (!result.ok) throw new Error(typeof value.error === "string" ? value.error : `Request failed (${result.status}).`);
  return value as T;
}
export async function loadVideoInspectionView(caseId: string, receiptId: string, signal: AbortSignal): Promise<VideoInspectionView> {
  const view = await response<VideoInspectionView>(await fetch(`/api/forensics/video-inspection/${receiptId}?caseId=${caseId}`, { cache: "no-store", signal }));
  if (view.schema !== "forensic-video-inspection-view/v1" || view.receipt.id !== receiptId || view.receipt.caseId !== caseId || view.evidence.caseId !== caseId || view.receipt.analyzer.id !== "video-inspection")
    throw new Error("Recorded video inspection does not match this case, analyzer and receipt.");
  if (view.report) {
    view.report = parseVideoInspectionReport(view.report);
    if (view.report.input.evidenceId !== view.evidence.id || view.report.input.sha256 !== view.evidence.original.sha256 || view.report.input.byteLength !== view.evidence.original.byteLength)
      throw new Error("Recorded video inspection observations do not match the acquired source.");
    const policy = parseVideoInspectionParameters(view.specification.parameters);
    if (Object.entries(policy).some(([key, value]) => value !== view.report!.policy[key as keyof VideoInspectionReport["policy"]])) throw new Error("Recorded video inspection window differs from the frozen specification.");
    if (!Array.isArray(view.previews) || view.previews.length !== view.report.previews.length || view.previews.some((p, index) => {
      const expected = view.report!.previews[index];
      return !expected || Object.entries(expected).some(([key, value]) => p[key as keyof VideoInspectionPreview] !== value) || !videoInspectionPreviewUrl(caseId, p);
    })) throw new Error("Recorded display previews differ from the selected native frames and adopted PNG identities.");
  } else if (!Array.isArray(view.previews) || view.previews.length) {
    throw new Error("A failed inspection cannot supply validated frame previews.");
  }
  return view;
}
function Details({ label, value }: { label: string; value: unknown }) {
  return <details className={styles.details}><summary>{label}</summary><pre>{JSON.stringify(value, null, 2)}</pre></details>;
}
function Coverage({ report }: { report: VideoInspectionReport }) {
  const c = report.coverage, s = report.selection;
  return <div className={styles.coverage} aria-label="Recorded video inspection coverage"><strong>Requested ordinals {s.requestedStartOrdinal}–{s.requestedStartOrdinal + s.requestedFrameCount - 1} · {s.requestedFrameCount} frames</strong><strong>Verified actual ordinals {s.actualFirstOrdinal}–{s.actualLastOrdinal} · {c.observedFrameCount} frames</strong><span>Stream {report.policy.streamIndex} · decoded continuously from source ordinal 0 · no seek</span><span>Outside this interval: uninspected</span><span>Source end of stream: UNKNOWN</span></div>;
}
function FramePreviews({ view }: { view: VideoInspectionView }) {
  const report = view.report!, [ordinal, setOrdinal] = useState(report.frames[0].outputOrdinal), [failed, setFailed] = useState<string[]>([]);
  const index = Math.max(0, report.frames.findIndex(f => f.outputOrdinal === ordinal)), frame = report.frames[index], preview = view.previews[index];
  const url = preview && videoInspectionPreviewUrl(view.evidence.caseId, preview), failedPreview = !url || failed.includes(preview.sha256);
  const fail = (sha: string) => setFailed(old => old.includes(sha) ? old : [...old, sha]);
  return <section className={styles.previewPanel} aria-label="Governed recorded frame previews">
    <div className={styles.previewHeading}><div><h3>Inspect adjacent recorded frames</h3><p>PNG display derivatives · color converted and reduced to at most 512 pixels · native bytes remain the measurement.</p></div><div className={styles.adjacentFrames}><button type="button" disabled={index === 0} onClick={() => setOrdinal(report.frames[index - 1].outputOrdinal)}>Previous recorded frame</button><button type="button" disabled={index === report.frames.length - 1} onClick={() => setOrdinal(report.frames[index + 1].outputOrdinal)}>Next recorded frame</button></div></div>
    <div className={styles.previewGrid}><figure className={styles.selectedStill} aria-label="Selected native-frame display derivative" data-selected-frame-ordinal={frame.outputOrdinal} data-source-sha256={view.evidence.original.sha256} data-native-sha256={frame.outputSha256} data-display-sha256={preview?.sha256}>
      {failedPreview ? <p role="status" className={styles.previewUnavailable}>Display preview unavailable. The recorded native identity and timing remain available.</p> : <img src={url ?? undefined} alt={`Display derivative of stream ${report.policy.streamIndex}, verified output frame ${frame.outputOrdinal}`} width={preview.width} height={preview.height} onError={() => fail(preview.sha256)} />}
      <figcaption><strong>Stream {report.policy.streamIndex} · verified output ordinal {frame.outputOrdinal}</strong><span>Raw frame.pts {unavailable(frame.rawPts)} · source-relative {inspectionRational(frame.sourceRelativeTime)} s</span><span>Native SHA-256 <code>{frame.outputSha256}</code></span><span>Display SHA-256 <code>{preview?.sha256 ?? "Unavailable"}</code></span></figcaption>
    </figure><div className={styles.filmstrip} role="group" aria-label="Recorded frame filmstrip">{report.frames.map((f, i) => {
      const p = view.previews[i], src = p && videoInspectionPreviewUrl(view.evidence.caseId, p);
      return <button type="button" key={f.outputOrdinal} aria-label={`Select output frame ${f.outputOrdinal}`} aria-pressed={ordinal === f.outputOrdinal} data-preview-ordinal={f.outputOrdinal} data-native-sha256={f.outputSha256} data-display-sha256={p?.sha256} onClick={() => setOrdinal(f.outputOrdinal)}>{src && !failed.includes(p.sha256) ? <img src={src} alt="" width={p.width} height={p.height} loading="lazy" onError={() => fail(p.sha256)} /> : <span className={styles.thumbnailUnavailable}>PNG unavailable</span>}<strong>{f.outputOrdinal}</strong><small>{inspectionRational(f.sourceRelativeTime)} s</small></button>;
    })}</div></div>
    <details className={styles.details}><summary>Display conversion and exact derivative identities</summary><p>Display only: ffmpeg-native-to-rgb24-png/v1. The conversion batch uses an artificial 1 fps display clock to enumerate raw inputs; it does not replace source PTS or measure cadence.</p><pre>{JSON.stringify(view.previews.map(({ url: _url, ...p }) => p), null, 2)}</pre></details>
  </section>;
}
function RecordedFrames({ report }: { report: VideoInspectionReport }) {
  return <div className={styles.tableScroll}><table className={`${styles.table} ${styles.frameTable}`} aria-label="Exact recorded native frames"><thead><tr><th>Output ordinal</th><th>Raw frame.pts</th><th>Presentation seconds</th><th>Source-relative seconds</th><th>Best-effort timestamp</th><th>Frame pkt_dts</th><th>Filter PTS</th><th>Picture type / key frame</th><th>Full native SHA-256 / bytes</th></tr></thead><tbody>{report.frames.map(frame => <tr key={frame.outputOrdinal} data-recorded-frame={frame.outputOrdinal}><th scope="row">{frame.outputOrdinal}</th><td>{unavailable(frame.rawPts)}{frame.timestampReason && <p className={styles.note}>{frame.timestampReason}</p>}</td><td>{inspectionRational(frame.presentationTime)}</td><td>{inspectionRational(frame.sourceRelativeTime)}</td><td>{unavailable(frame.bestEffortTimestamp)}</td><td>{unavailable(frame.pktDts)}</td><td>{unavailable(frame.filterPts)}</td><td>{frame.pictureType} / {frame.keyFrame ? "key frame" : "not key"}</td><td className={styles.hash}>{frame.outputSha256}<br />{frame.rawByteLength.toLocaleString()} B · {frame.basename}</td></tr>)}</tbody></table></div>;
}
function RecordedEvents({ report }: { report: VideoInspectionReport }) {
  return <>
    <div className={styles.valuesGrid}><div className={styles.tableScroll}><table className={styles.table} aria-label="Exact presentation interval distribution"><caption>Native-reported exact interval distribution</caption><thead><tr><th>Interval (seconds)</th><th>Pairs</th></tr></thead><tbody>{report.cadenceSummary.histogram.map(row => <tr key={inspectionRational(row.deltaSeconds)}><td>{inspectionRational(row.deltaSeconds)}</td><td>{row.count}</td></tr>)}</tbody></table>{!report.cadenceSummary.histogram.length && <p className={styles.note}>No eligible raw-PTS pairs. No cadence distribution is fabricated.</p>}</div><div><h3>Byte-identical native content</h3>{report.duplicateGroups.length ? <ul aria-label="Recorded native duplicate groups">{report.duplicateGroups.map((group, index) => <li key={group.nativeSha256}><strong>Group {index + 1}: output ordinals {group.ordinals.join(", ")}</strong><p className={styles.hash}>{group.nativeSha256}</p></li>)}</ul> : <p className={styles.note}>No byte-identical group within the selected interval.</p>}<p className={styles.note}>Full native bytes were compared under one fixed layout. Static or frozen scenes can legitimately repeat content at different timestamps.</p></div></div>
    <div className={styles.tableScroll}><table className={styles.table} aria-label="Exact adjacent timing observations"><thead><tr><th>Output pair</th><th>Exact interval (seconds)</th><th>Native classification</th><th>Same native bytes</th><th>Equal raw PTS</th></tr></thead><tbody>{report.adjacentIntervals.map(pair => <tr key={pair.fromOrdinal} data-recorded-pair={`${pair.fromOrdinal}:${pair.toOrdinal}`}><th scope="row">{pair.fromOrdinal}→{pair.toOrdinal}</th><td>{inspectionRational(pair.deltaSeconds)}</td><td>{pair.classification}</td><td>{pair.sameNativeBytes ? "Yes" : "No"}</td><td>{pair.samePrimaryPTS === null ? "Unavailable" : pair.samePrimaryPTS ? "Yes" : "No"}</td></tr>)}</tbody></table></div>
    <Details label="Unavailable, repeated and decreasing primary timestamp observations" value={{ missingPTSOrdinals: report.cadenceSummary.missingPTSOrdinals, repeatedPTSGroups: report.cadenceSummary.repeatedPTSGroups, decreasingPairs: report.cadenceSummary.decreasingPairs }} />
  </>;
}
/** Native reports and governed PNG derivatives only; no original-video decoder. */
export function VideoInspectionReportPanel({ report, view }: { report: VideoInspectionReport; view?: VideoInspectionView }) {
  const [tab, setTab] = useState<"timeline" | "frames" | "events" | "previews">("previews");
  const c = report.cadenceSummary, tabs = [["previews", "Frame inspection"], ["timeline", "Source timeline & cadence"], ["frames", "Exact frames"], ["events", "Intervals & repeated content"]] as const;
  return <section aria-label="Recorded video inspection observations">
    <Coverage report={report} />
    <details className={styles.metadata}><summary>Stream {report.policy.streamIndex} · native {report.nativeLayout.width} × {report.nativeLayout.height} · declared codec {unavailable(report.sourceEncoding.codecName)} · declared avg. rate {unavailable(report.sourceEncoding.avgFrameRate)} · exact timing and declarations +</summary>
    <p className={styles.note}>Verified ordinal basis: continuous decoder output from source start, not bitstream decode order. Source-first raw PTS {unavailable(report.selection.sourceFirstRawPts)}; capture time UNKNOWN.</p>
    <div className={styles.domain}><div><span>Native decoded layout</span><strong>{report.nativeLayout.width} × {report.nativeLayout.height} · {report.nativeLayout.nativePixelFormat} · {report.nativeLayout.bitDepth}-bit</strong></div><div><span>Declared time base</span><strong>{inspectionRational(report.sourceEncoding.timeBase)} seconds / tick</strong></div><div><span>Declared codec / format</span><strong>{unavailable(report.sourceEncoding.codecName)} · {unavailable(report.sourceEncoding.formatName)}</strong></div><div><span>Declared r_frame_rate</span><strong>{unavailable(report.sourceEncoding.rFrameRate)}</strong></div><div><span>Declared avg_frame_rate</span><strong>{unavailable(report.sourceEncoding.avgFrameRate)}</strong></div><div><span>Declared duration ticks / frame count</span><strong>{unavailable(report.sourceEncoding.durationTs)} ticks · {unavailable(report.sourceEncoding.nbFrames)} frames · not measured full-video coverage</strong></div></div>
    <div className={styles.summary} aria-label="Recorded cadence summary"><span>Timing support<strong>{c.status}</strong></span><span>Eligible pairs<strong>{c.eligiblePairs}</strong></span><span>Unavailable pairs<strong>{c.unavailablePairs}</strong></span><span>Mean interval<strong>{inspectionRational(c.meanSeconds)} s</strong></span><span>Population variance<strong>{inspectionRational(c.populationVarianceSecondsSquared)} s²</strong></span></div>
    </details>
    {report.selection.sourceFirstRawPts === null && <p className={styles.note}>Source-first raw PTS is unavailable: source-relative time is unavailable. No selected-window origin, declared frame rate or fallback clock substitutes for it.</p>}
    {c.status !== "COMPLETE" && <div className={styles.notice}><strong>{c.status} · incomplete primary timestamp evidence</strong><p>Raw frame.pts is unavailable at ordinal(s) {c.missingPTSOrdinals.join(", ")}. Filter PTS, best-effort timestamps and DTS are retained separately and never replace missing primary timestamps. Native frame identities and content observations remain available.</p></div>}
    <div className={styles.tabs} role="tablist" aria-label="Video inspection report detail">{tabs.map(([id, label], i) => <button key={id} type="button" role="tab" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={event => {
      const next = event.key === "ArrowRight" ? (i + 1) % tabs.length : event.key === "ArrowLeft" ? (i + tabs.length - 1) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
      if (next >= 0) { event.preventDefault(); setTab(tabs[next][0]); event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button[role="tab"]')[next]?.focus(); }
    }}>{label}</button>)}</div>
    {tab === "previews" ? view ? <FramePreviews view={view} /> : <p className={styles.note}>Display derivatives are unavailable without their case-bound adopted identities.</p> : tab === "timeline" ? <><VideoInspectionPlots report={report} /><p className={styles.note}>Declared rates describe the stream header; plotted intervals are separate raw-PTS observations. Decoder/filter output order is observed; bitstream decode order and capture time remain UNKNOWN.</p></> : <div className={styles.exactArea}>{tab === "frames" ? <RecordedFrames report={report} /> : <RecordedEvents report={report} />}</div>}
  </section>;
}
function comparisonValue(value: unknown): string {
  if (value === null) return "Unavailable";
  if (typeof value === "object" && !Array.isArray(value) && "numerator" in value && "denominator" in value) return inspectionRational(value as VideoInspectionReport["sourceEncoding"]["timeBase"]);
  if (Array.isArray(value)) return value.length ? value.map(v => Array.isArray(v) ? `[${v.join(", ")}]` : String(v)).join(" · ") : "None";
  return String(value);
}
export function VideoInspectionComparison({ a, b, onViewReceipt }: { a: VideoInspectionView; b: VideoInspectionView; onViewReceipt?: (id: string) => void }) {
  if (!a.report || !b.report) return <div className={styles.notice}><strong>Comparison unavailable for a failed inspection</strong><p>A failed or refused interval has no validated timing report. Its acquired source, diagnostics and failure receipt remain preserved.</p></div>;
  const comparison = compareVideoInspectionReports(a.report, b.report);
  return <section aria-label="Recorded video inspection comparison" className={styles.comparison}>
    <div className={styles.comparisonHeading}><span>Source bytes: {comparison.sameInputBytes ? "identical" : "different"}</span><span>Observation domains: {comparison.comparable ? "compatible method / decoder / native layout" : "incompatible"}</span></div>
    <div className={styles.compareSources}>{([{ letter: "A", view: a }, { letter: "B", view: b }] as const).map(({ letter, view }) => <section key={letter} className={styles.compareSource} aria-label={`Video inspection comparison source ${letter}`}><h3>{letter} · {view.evidence.originalFilename}</h3><p>Stream {view.report!.policy.streamIndex} · verified output ordinals {view.report!.coverage.firstOrdinal}–{view.report!.coverage.lastOrdinal} · {view.report!.cadenceSummary.status}</p><p>Declared average rate {unavailable(view.report!.sourceEncoding.avgFrameRate)} · time base {inspectionRational(view.report!.sourceEncoding.timeBase)}</p>{onViewReceipt && <button type="button" className={styles.receiptButton} aria-label={`Open video inspection comparison ${letter} receipt`} onClick={() => onViewReceipt(view.receipt.id)}>Receipt {view.receipt.id.slice(0, 8)} ↗</button>}</section>)}</div>
    <p className={styles.note}>Each sequence uses its own observed source-first raw-PTS origin and adjacent-output-pair axis. Unknown PTS uses an ordinal-only lane. No synchronized footage, frame correspondence, timestamp alignment or causal processing history is inferred.</p>
    {comparison.comparable ? <div className={styles.comparisonPlots}><section><h4>A · {a.evidence.originalFilename}</h4><VideoInspectionPlots report={a.report} label="A" /></section><section><h4>B · {b.evidence.originalFilename}</h4><VideoInspectionPlots report={b.report} label="B" /></section></div> : <div className={styles.notice}><strong>Common-domain comparison unavailable</strong><p>{comparison.reason}</p><p>Recorded fields remain visible; numerical differences have no common decoded-content interpretation.</p></div>}
    <div className={styles.tableScroll}><table className={styles.table} aria-label="Recorded video inspection comparison values"><thead><tr><th>Recorded field</th><th>A</th><th>B</th><th>Values</th></tr></thead><tbody>{comparison.rows.map(row => <tr key={row.field}><th scope="row">{row.field}</th><td>{comparisonValue(row.a)}</td><td>{comparisonValue(row.b)}</td><td>{row.equal ? "same" : "differ"}</td></tr>)}</tbody></table></div>
    <details className={styles.details}><summary>Comparison limitations</summary>{comparison.limitations.map(limit => <p key={limit}>{limit}</p>)}</details>
  </section>;
}

export interface VideoInspectionWorkbenchProps {
  detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; evidenceId: string; refresh: () => Promise<void>; onViewReceipt: (id: string) => void;
  mode?: "analysis" | "compare"; onRunInspection?: (analyzerId: string, parameters: Record<string, unknown>) => Promise<void>; pending?: boolean; onSelectReceipt?: (id: string) => void; selectedReceiptId?: string;
  stagedWindow?: StagedVideoInspectionWindow | null; onStagedWindowApplied?: (token: string) => void;
}
export function VideoInspectionWorkbench({ detail, analyzers, evidenceId, refresh, onViewReceipt, mode = "analysis", onRunInspection, pending = false, onSelectReceipt, selectedReceiptId, stagedWindow, onStagedWindowApplied }: VideoInspectionWorkbenchProps) {
  const [stream, setStream] = useState(String(VIDEO_INSPECTION_POLICY.streamIndex)), [start, setStart] = useState(String(VIDEO_INSPECTION_POLICY.startOrdinal)), [count, setCount] = useState(String(VIDEO_INSPECTION_POLICY.frameCount));
  const [receiptId, setReceiptId] = useState(""), [compareId, setCompareId] = useState("");
  const [view, setView] = useState<VideoInspectionView | null>(null), [other, setOther] = useState<VideoInspectionView | null>(null);
  const [error, setError] = useState(""), [compareError, setCompareError] = useState(""), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const inFlight = useRef(false), evidence = detail.evidence.find(e => e.id === evidenceId), analyzer = analyzers.find(a => a.id === "video-inspection");
  const appliedStage = useRef("");
  const receipts = detail.receipts.filter(r => r.analyzer.id === "video-inspection").sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  const sourceReceipts = receipts.filter(r => r.inputs.some(i => i.id === evidence?.original.id));
  const externalId = sourceReceipts.some(r => r.id === selectedReceiptId) ? selectedReceiptId : "";
  const selectedId = sourceReceipts.some(r => r.id === receiptId) ? receiptId : sourceReceipts[0]?.id ?? "", selectedCompareId = receipts.some(r => r.id === compareId && r.id !== selectedId) ? compareId : "";
  const current = view?.receipt.id === selectedId && view.receipt.caseId === detail.case.id && view.evidence.id === evidenceId ? view : null, compared = other?.receipt.id === selectedCompareId && other.receipt.caseId === detail.case.id ? other : null;
  const experiments = new Set(detail.experiments.filter(s => s.analyzer.id === "video-inspection" && s.inputs.some(i => i.evidenceId === evidenceId)).map(s => s.id)), active = detail.attempts.filter(a => experiments.has(a.experimentId) && ["queued", "running"].includes(a.status));
  const disabled = busy || pending || !evidence || !analyzer?.available || detail.case.status !== "open" || !!active.length || evidence.original.byteLength > VIDEO_INSPECTION_LIMITS.maxInputBytes;
  let policy: ReturnType<typeof parseVideoInspectionParameters> | null = null;
  try { if ([stream, start, count].every(v => /^\d+$/.test(v))) policy = parseVideoInspectionParameters({ version: VIDEO_INSPECTION_POLICY.version, streamIndex: Number(stream), startOrdinal: Number(start), frameCount: Number(count) }); } catch { /* Invalid draft is visible and never admitted. */ }
  useEffect(() => {
    if (!stagedWindow || !evidence || appliedStage.current === stagedWindow.token || selectedReceiptId || mode !== "analysis" || stagedWindow.caseId !== detail.case.id || stagedWindow.evidenceId !== evidenceId || stagedWindow.sourceSha256 !== evidence.original.sha256) return;
    const parent = detail.receipts.find(r => r.id === stagedWindow.navigationReceiptId && r.analyzer.id === "video-navigation" && r.caseId === detail.case.id && r.completion === "complete" && r.receiptSha256 === stagedWindow.navigationReceiptSha256 && r.inputs.some(i => i.id === evidence.original.id && i.sha256 === evidence.original.sha256 && i.byteLength === evidence.original.byteLength) && r.outputs.some(a => a.sha256 === stagedWindow.indexArtifactSha256 && a.role === "analysis-report" && a.storage === "derived"));
    if (!parent) return;
    try {
      const p = stagedWindow.parameters; parseVideoInspectionParameters(p);
      if (p.startOrdinal !== stagedWindow.indexOrdinal) return;
      appliedStage.current = stagedWindow.token;
      setStream(String(p.streamIndex)); setStart(String(p.startOrdinal)); setCount(String(p.frameCount));
      setMessage(`Provisional navigation request staged: stream ${p.streamIndex}, requested ordinals ${p.startOrdinal}–${p.startOrdinal + p.frameCount - 1}. Source index row ${stagedWindow.indexOrdinal} from navigation receipt ${parent.id} is not a verified native frame. No inspection submitted. Review this draft and use Inspect selected video window explicitly; F7.2 independently verifies the actual native interval.`);
      onStagedWindowApplied?.(stagedWindow.token);
    } catch { /* A substituted or invalid UI draft is not staged or admitted. */ }
  }, [stagedWindow?.token, selectedReceiptId, mode, detail.case.id, evidenceId, evidence?.original.sha256, onStagedWindowApplied]);
  useEffect(() => { if (externalId) setReceiptId(externalId); }, [externalId]);
  useEffect(() => {
    setView(null); setError(""); if (!selectedId) return; const abort = new AbortController();
    loadVideoInspectionView(detail.case.id, selectedId, abort.signal).then(value => { if (!abort.signal.aborted) setView(value); }).catch(e => { if (!abort.signal.aborted) setError(String(e.message)); }); return () => abort.abort();
  }, [detail.case.id, selectedId]);
  useEffect(() => {
    setOther(null); setCompareError(""); if (!selectedCompareId) return; const abort = new AbortController();
    loadVideoInspectionView(detail.case.id, selectedCompareId, abort.signal).then(value => { if (!abort.signal.aborted) setOther(value); }).catch(e => { if (!abort.signal.aborted) setCompareError(String(e.message)); }); return () => abort.abort();
  }, [detail.case.id, selectedCompareId]);
  useEffect(() => { onSelectReceipt?.(current?.receipt.id ?? ""); }, [current?.receipt.id, onSelectReceipt]);
  function receiptLabel(id: string): string {
    const r = receipts.find(item => item.id === id), spec = detail.experiments.find(item => item.id === r?.experimentId);
    let region = "Frozen window unavailable";
    try { if (spec) { const p = parseVideoInspectionParameters(spec.parameters); region = `stream ${p.streamIndex} · requested ${p.startOrdinal}–${Number(p.startOrdinal) + Number(p.frameCount) - 1}`; } } catch { /* Historical receipt remains readable. */ }
    return `${region} · ${r?.completion ?? "recorded"} · ${id.slice(0, 8)}`;
  }
  function openReceipt(id: string) { setReceiptId(id); onViewReceipt(id); }
  function stageAdjacent(direction: -1 | 1) {
    const report = current?.report; if (!report || disabled) return;
    const next = direction === 1 ? report.selection.actualLastOrdinal + 1 : report.selection.actualFirstOrdinal - report.policy.frameCount;
    if (next < 0 || next + report.policy.frameCount > VIDEO_INSPECTION_LIMITS.maxDecodedOrdinal + 1) return;
    setStream(String(report.policy.streamIndex)); setCount(String(report.policy.frameCount)); setStart(String(next));
    setMessage(`Next request staged: stream ${report.policy.streamIndex}, ordinals ${next}–${next + report.policy.frameCount - 1}. No inspection submitted. Use Inspect selected video window to run it.`);
  }
  async function run() {
    if (inFlight.current || disabled || !policy) return; inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      if (onRunInspection) await onRunInspection("video-inspection", policy);
      else { await response(await fetch("/api/forensics/experiments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseId: detail.case.id, evidenceId, analyzerId: "video-inspection", parameters: policy, idempotencyKey: crypto.randomUUID() }) })); await refresh(); }
      setReceiptId(""); setMessage("Video inspection admitted through the existing CPU worker. Status, cancellation and its sealed receipt remain in this investigation's run history.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { inFlight.current = false; setBusy(false); }
  }
  const status = active.length ? active[0].status : current ? current.report ? "Completed" : unreportedReceiptStatus(detail, current.receipt.id) : selectedId ? "Verifying" : "Not run";
  return <section aria-label="Investigator video timeline inspection" className={styles.workbench} data-mode={mode}>
    <header className={styles.toolbar}><div className={styles.title}><span>F7.2 · CPU inspection</span><h2>Investigator video timeline</h2></div><span className={styles.status}>{status}</span><div className={styles.actions}><button type="button" className={styles.runButton} disabled={disabled || !policy} onClick={run}>{busy ? "Admitting video inspection…" : "Inspect selected video window"}</button>{current && <button type="button" onClick={() => openReceipt(current.receipt.id)}>Open receipt / export</button>}</div></header>
    <div className={styles.sourceBar}><div><span className={styles.eyebrow}>Selected original</span><strong>{evidence?.originalFilename ?? "Select acquired video evidence in the investigation rail"}</strong>{evidence && <small>{evidence.original.byteLength.toLocaleString()} B · preserved original</small>}</div><label className={styles.field}>Recorded inspection<Select size="md" aria-label="Recorded video inspection" value={selectedId} onChange={e => setReceiptId(e.target.value)}><option value="">{sourceReceipts.length ? "Latest recorded inspection" : "No video inspection recorded"}</option>{sourceReceipts.map(r => <option key={r.id} value={r.id}>{receiptLabel(r.id)}</option>)}</Select></label></div>
    <div className={styles.windowControls} aria-label="Next timing inspection window"><div><strong>Next inspection window</strong><span>Absolute decoder-output ordinals; decode from source start, no seek</span></div>{([{ label: "Video stream index", value: stream, set: setStream, max: 31, min: 0 }, { label: "First output ordinal", value: start, set: setStart, max: 8190, min: 0 }, { label: "Requested frame count", value: count, set: setCount, max: 16, min: 2 }] as const).map(field => <label key={field.label} className={styles.field}>{field.label}<input aria-label={field.label} type="number" inputMode="numeric" min={field.min} max={field.max} step="1" value={field.value} disabled={disabled} onChange={e => field.set(e.target.value)} /></label>)}</div>
    {current?.report && <div className={styles.adjacentWindows} aria-label="Stage adjacent source window"><span>Stage a neighboring window · explicit Run required</span><button type="button" disabled={disabled || current.report.selection.actualFirstOrdinal < current.report.policy.frameCount} onClick={() => stageAdjacent(-1)}>Stage previous window</button><button type="button" disabled={disabled || current.report.selection.actualLastOrdinal + 1 + current.report.policy.frameCount > VIDEO_INSPECTION_LIMITS.maxDecodedOrdinal + 1} onClick={() => stageAdjacent(1)}>Stage next window</button></div>}
    {!policy && <p role="alert" className={styles.warning}>Use whole numbers: stream 0–31, first ordinal 0–8190, count 2–16, with first ordinal + count at most 8192. No interval is silently shortened.</p>}
    <details className={styles.policy}><summary><span>Descriptive observations</span><strong>UNKNOWN: deletion · insertion · tampering · capture time</strong><span>Scientific limits +</span></summary><p>Irregular intervals do not prove deleted frames. Equal native images do not prove inserted evidence; static or frozen scenes can repeat legitimately. Variable-rate media can have ordinary irregular timing.</p><p>Primary timing uses only raw FFprobe frame.pts and its declared positive time base. Best-effort timestamps, filter PTS and DTS never fill missing primary timestamps. Bitstream decode order remains UNKNOWN.</p><p>The chosen contiguous interval must be available and fully joined to native decoded frames or the inspection fails closed. Frames outside that interval remain uninspected; whole-video coverage is not claimed. Video is decoded only by the governed native worker.</p>{current?.report?.limitations.map((limit, i) => <p key={i}>{limit}</p>)}</details>
    {analyzer?.reason && <p className={styles.warning}>{analyzer.reason}</p>}{evidence && evidence.original.byteLength > VIDEO_INSPECTION_LIMITS.maxInputBytes && <p className={styles.warning}>This bounded instrument accepts at most 128 MiB. The acquired original remains preserved.</p>}{!!active.length && <p role="status" className={styles.warning}>{active.map(a => `${a.status} · ${a.id}`).join("; ")} · existing run controls remain in History.</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}{message && <p role="status" className={styles.message}>{message}</p>}{selectedId && !current && !error && <p role="status" className={styles.empty}>Verifying recorded timing, frame identities and source ancestry…</p>}
    {!selectedId && !active.length && <div className={styles.empty}><h3>{evidence ? "Inspect an explicit video window" : "Choose acquired evidence"}</h3><p>Set the bounded stream and output interval above. The requested frame count must exist; short or unsupported media is refused without inventing coverage.</p></div>}
    {current && <>
      <div className={styles.content}>{mode === "analysis" ? current.report ? <VideoInspectionReportPanel key={current.receipt.id} report={current.report} view={current} /> : <div className={styles.notice}><strong>Inspection failed · no validated timing report</strong><p>Refusal or malformed input is not evidence of manipulation. The original, execution diagnostics and sealed failure remain available.</p>{current.receipt.limitations.map((limit, i) => <p key={i}>{limit}</p>)}<Details label="Recorded failure and execution diagnostics" value={{ execution: current.receipt.execution, findings: current.receipt.findings }} /></div> : <>
        <label className={`${styles.field} ${styles.compareField}`}>Compare another recorded video inspection in this case<Select size="md" aria-label="Compare recorded video inspection" value={selectedCompareId} onChange={e => setCompareId(e.target.value)}><option value="">Choose a recorded inspection</option>{receipts.filter(r => r.id !== selectedId).map(r => <option key={r.id} value={r.id}>{detail.evidence.find(e => r.inputs.some(i => i.id === e.original.id))?.originalFilename ?? "Preserved source"} · {receiptLabel(r.id)}</option>)}</Select></label>{compareError && <p role="alert" className={styles.error}>{compareError}</p>}{selectedCompareId && !compared && !compareError && <p role="status" className={styles.note}>Verifying the comparison report…</p>}{compared && <VideoInspectionComparison a={current} b={compared} onViewReceipt={openReceipt} />}{!selectedCompareId && <div className={styles.empty}><h3>Select a recorded comparison</h3><p>Independent timing sequences and native-content observations, without assuming synchronization or causal history.</p></div>}
      </>}</div>
      <details className={styles.provenance}><summary>Exact source, decoder, frame and receipt provenance</summary><dl>{[["Evidence", current.evidence.id], ["Source SHA-256", current.evidence.original.sha256], ["Receipt SHA-256", current.receipt.receiptSha256], ["Specification SHA-256", current.specification.specSha256], ["Analyzer", `${current.receipt.analyzer.id}/${current.receipt.analyzer.version}`], ["Implementation SHA-256", current.receipt.analyzer.implementationSha256], ["Environment SHA-256", current.receipt.environmentSha256], ["Method source SHA-256", current.report?.methodSourceSha256 ?? "No validated report"], ["FFmpeg SHA-256", current.report?.decoder.ffmpegSha256 ?? "No validated report"], ["FFprobe SHA-256", current.report?.decoder.ffprobeSha256 ?? "No validated report"], ["Report SHA-256", current.reportArtifact?.sha256 ?? "No validated report"]].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>{current.report && <Details label="Retained header, raw frame probe and decoder log identities" value={current.report.retained} />}<Details label="Frozen inspection specification and sealed receipt" value={{ specification: current.specification, receipt: current.receipt }} /></details>
      <footer className={styles.footer}>{current.reportArtifact && <a href={`/api/forensics/artifacts/${current.reportArtifact.id}?caseId=${detail.case.id}`} download>Download recorded report.json</a>}<span>video-inspection/v1 · exact observations · existing receipt / export</span></footer>
    </>}
  </section>;
}
