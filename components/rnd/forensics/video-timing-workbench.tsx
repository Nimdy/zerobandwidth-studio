"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import type { VideoTimingInspectionView } from "@/lib/forensics/video-timing-view-types";
import { VIDEO_TIMING_LIMITS, VIDEO_TIMING_POLICY, compareVideoTimingReports, parseVideoTimingParameters, parseVideoTimingReport, type VideoTimingReport } from "@/lib/forensics/video-timing-types";
import { VideoTimingPlots, timingRational } from "./video-timing-plots";
import styles from "./video-timing-workbench.module.css";
import { unreportedReceiptStatus } from "@/lib/forensics/recorded-outcome";

const unavailable = (value: string | null) => value ?? "Unavailable";
async function response<T>(result: Response): Promise<T> {
  const value = await result.json();
  if (!result.ok) throw new Error(typeof value.error === "string" ? value.error : `Request failed (${result.status}).`);
  return value as T;
}
async function loadInspection(caseId: string, receiptId: string, signal: AbortSignal): Promise<VideoTimingInspectionView> {
  const view = await response<VideoTimingInspectionView>(await fetch(`/api/forensics/video-timing/${receiptId}?caseId=${caseId}`, { cache: "no-store", signal }));
  if (view.schema !== "forensic-video-timing-inspection-view/v1" || view.receipt.id !== receiptId || view.receipt.caseId !== caseId || view.evidence.caseId !== caseId || view.receipt.analyzer.id !== "video-timing")
    throw new Error("Recorded timing inspection does not match this case, analyzer and receipt.");
  if (view.report) {
    view.report = parseVideoTimingReport(view.report);
    if (view.report.input.evidenceId !== view.evidence.id || view.report.input.sha256 !== view.evidence.original.sha256 || view.report.input.byteLength !== view.evidence.original.byteLength)
      throw new Error("Recorded timing observations do not match the acquired source.");
    const policy = parseVideoTimingParameters(view.specification.parameters);
    if (Object.entries(policy).some(([key, value]) => value !== view.report!.policy[key as keyof VideoTimingReport["policy"]])) throw new Error("Recorded timing window differs from the frozen specification.");
  }
  return view;
}
function Details({ label, value }: { label: string; value: unknown }) {
  return <details className={styles.details}><summary>{label}</summary><pre>{JSON.stringify(value, null, 2)}</pre></details>;
}
function Coverage({ report }: { report: VideoTimingReport }) {
  const c = report.coverage;
  return <div className={styles.coverage} aria-label="Recorded timing inspection coverage"><strong>{c.observedFrameCount} selected frames · ordinals {c.firstOrdinal}–{c.lastOrdinal}</strong><span>Stream {report.policy.streamIndex} · complete requested window</span><span>Outside this interval: uninspected</span><span>Source end of stream: UNKNOWN</span><span>Stop: requested count</span></div>;
}
function RecordedFrames({ report }: { report: VideoTimingReport }) {
  return <div className={styles.tableScroll}><table className={`${styles.table} ${styles.frameTable}`} aria-label="Exact recorded native frames"><thead><tr><th>Output ordinal</th><th>Raw frame.pts</th><th>Presentation seconds</th><th>Best-effort timestamp</th><th>Frame pkt_dts</th><th>Filter PTS</th><th>Picture type / key frame</th><th>Full native SHA-256 / bytes</th></tr></thead><tbody>{report.frames.map(frame => <tr key={frame.outputOrdinal} data-recorded-frame={frame.outputOrdinal}><th scope="row">{frame.outputOrdinal}</th><td>{unavailable(frame.rawPts)}{frame.timestampReason && <p className={styles.note}>{frame.timestampReason}</p>}</td><td>{timingRational(frame.presentationTime)}</td><td>{unavailable(frame.bestEffortTimestamp)}</td><td>{unavailable(frame.pktDts)}</td><td>{unavailable(frame.filterPts)}</td><td>{frame.pictureType} / {frame.keyFrame ? "key frame" : "not key"}</td><td className={styles.hash}>{frame.outputSha256}<br />{frame.rawByteLength.toLocaleString()} B · {frame.basename}</td></tr>)}</tbody></table></div>;
}
function RecordedEvents({ report }: { report: VideoTimingReport }) {
  return <>
    <div className={styles.valuesGrid}><div className={styles.tableScroll}><table className={styles.table} aria-label="Exact presentation interval distribution"><caption>Native-reported exact interval distribution</caption><thead><tr><th>Interval (seconds)</th><th>Pairs</th></tr></thead><tbody>{report.cadenceSummary.histogram.map(row => <tr key={timingRational(row.deltaSeconds)}><td>{timingRational(row.deltaSeconds)}</td><td>{row.count}</td></tr>)}</tbody></table>{!report.cadenceSummary.histogram.length && <p className={styles.note}>No eligible raw-PTS pairs. No cadence distribution is fabricated.</p>}</div><div><h3>Byte-identical native content</h3>{report.duplicateGroups.length ? <ul aria-label="Recorded native duplicate groups">{report.duplicateGroups.map((group, index) => <li key={group.nativeSha256}><strong>Group {index + 1}: output ordinals {group.ordinals.join(", ")}</strong><p className={styles.hash}>{group.nativeSha256}</p></li>)}</ul> : <p className={styles.note}>No byte-identical group within the selected interval.</p>}<p className={styles.note}>Full native bytes were compared under one fixed layout. Static or frozen scenes can legitimately repeat content at different timestamps.</p></div></div>
    <div className={styles.tableScroll}><table className={styles.table} aria-label="Exact adjacent timing observations"><thead><tr><th>Output pair</th><th>Exact interval (seconds)</th><th>Native classification</th><th>Same native bytes</th><th>Equal raw PTS</th></tr></thead><tbody>{report.adjacentIntervals.map(pair => <tr key={pair.fromOrdinal} data-recorded-pair={`${pair.fromOrdinal}:${pair.toOrdinal}`}><th scope="row">{pair.fromOrdinal}→{pair.toOrdinal}</th><td>{timingRational(pair.deltaSeconds)}</td><td>{pair.classification}</td><td>{pair.sameNativeBytes ? "Yes" : "No"}</td><td>{pair.samePrimaryPTS === null ? "Unavailable" : pair.samePrimaryPTS ? "Yes" : "No"}</td></tr>)}</tbody></table></div>
    <Details label="Unavailable, repeated and decreasing primary timestamp observations" value={{ missingPTSOrdinals: report.cadenceSummary.missingPTSOrdinals, repeatedPTSGroups: report.cadenceSummary.repeatedPTSGroups, decreasingPairs: report.cadenceSummary.decreasingPairs }} />
  </>;
}
/** JSON and SVG only. The browser never parses or plays acquired video here. */
export function VideoTimingReportPanel({ report }: { report: VideoTimingReport }) {
  const [tab, setTab] = useState<"timeline" | "frames" | "events">("timeline");
  const c = report.cadenceSummary;
  return <section aria-label="Recorded video timing observations">
    <Coverage report={report} />
    <div className={styles.domain}><div><span>Native decoded layout</span><strong>{report.nativeLayout.width} × {report.nativeLayout.height} · {report.nativeLayout.nativePixelFormat} · {report.nativeLayout.bitDepth}-bit</strong></div><div><span>Declared time base</span><strong>{timingRational(report.sourceEncoding.timeBase)} seconds / tick</strong></div><div><span>Declared r_frame_rate</span><strong>{unavailable(report.sourceEncoding.rFrameRate)}</strong></div><div><span>Declared avg_frame_rate</span><strong>{unavailable(report.sourceEncoding.avgFrameRate)}</strong></div></div>
    <div className={styles.summary} aria-label="Recorded cadence summary"><span>Timing support<strong>{c.status}</strong></span><span>Eligible pairs<strong>{c.eligiblePairs}</strong></span><span>Unavailable pairs<strong>{c.unavailablePairs}</strong></span><span>Mean interval<strong>{timingRational(c.meanSeconds)} s</strong></span><span>Population variance<strong>{timingRational(c.populationVarianceSecondsSquared)} s²</strong></span></div>
    {c.status !== "COMPLETE" && <div className={styles.notice}><strong>{c.status} · incomplete primary timestamp evidence</strong><p>Raw frame.pts is unavailable at ordinal(s) {c.missingPTSOrdinals.join(", ")}. Filter PTS, best-effort timestamps and DTS are retained separately and never replace missing primary timestamps. Native frame identities and content observations remain available.</p></div>}
    <div className={styles.tabs} role="tablist" aria-label="Video timing report detail">{([["timeline", "Timeline & cadence"], ["frames", "Exact frames"], ["events", "Intervals & repeated content"]] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
    {tab === "timeline" ? <><VideoTimingPlots report={report} /><p className={styles.note}>Declared rates describe the stream header; plotted intervals are separate raw-PTS observations. Decoder/filter output order is observed; bitstream decode order and capture time remain UNKNOWN.</p></> : <div className={styles.exactArea}>{tab === "frames" ? <RecordedFrames report={report} /> : <RecordedEvents report={report} />}</div>}
  </section>;
}
function comparisonValue(value: unknown): string {
  if (value === null) return "Unavailable";
  if (typeof value === "object" && !Array.isArray(value) && "numerator" in value && "denominator" in value) return timingRational(value as VideoTimingReport["sourceEncoding"]["timeBase"]);
  if (Array.isArray(value)) return value.length ? value.map(v => Array.isArray(v) ? `[${v.join(", ")}]` : String(v)).join(" · ") : "None";
  return String(value);
}
export function VideoTimingInspectionComparison({ a, b, onViewReceipt }: { a: VideoTimingInspectionView; b: VideoTimingInspectionView; onViewReceipt?: (id: string) => void }) {
  if (!a.report || !b.report) return <div className={styles.notice}><strong>Comparison unavailable for a failed inspection</strong><p>A failed or refused interval has no validated timing report. Its acquired source, diagnostics and failure receipt remain preserved.</p></div>;
  const comparison = compareVideoTimingReports(a.report, b.report);
  return <section aria-label="Recorded video timing comparison" className={styles.comparison}>
    <div className={styles.comparisonHeading}><span>Source bytes: {comparison.sameInputBytes ? "identical" : "different"}</span><span>Observation domains: {comparison.comparable ? "compatible method / decoder / native layout" : "incompatible"}</span></div>
    <div className={styles.compareSources}>{([{ letter: "A", view: a }, { letter: "B", view: b }] as const).map(({ letter, view }) => <section key={letter} className={styles.compareSource} aria-label={`Video timing comparison source ${letter}`}><h3>{letter} · {view.evidence.originalFilename}</h3><p>Stream {view.report!.policy.streamIndex} · output ordinals {view.report!.coverage.firstOrdinal}–{view.report!.coverage.lastOrdinal} · {view.report!.cadenceSummary.status}</p><p>Declared average rate {unavailable(view.report!.sourceEncoding.avgFrameRate)} · time base {timingRational(view.report!.sourceEncoding.timeBase)}</p>{onViewReceipt && <button type="button" className={styles.receiptButton} aria-label={`Open video timing comparison ${letter} receipt`} onClick={() => onViewReceipt(view.receipt.id)}>Receipt {view.receipt.id.slice(0, 8)} ↗</button>}</section>)}</div>
    <p className={styles.note}>Each sequence has its own relative-primary-PTS origin and adjacent-output-pair axis. Unknown PTS uses an ordinal-only lane. No synchronized footage, frame correspondence, timestamp alignment or causal processing history is inferred.</p>
    {comparison.comparable ? <div className={styles.comparisonPlots}><section><h4>A · {a.evidence.originalFilename}</h4><VideoTimingPlots report={a.report} label="A" /></section><section><h4>B · {b.evidence.originalFilename}</h4><VideoTimingPlots report={b.report} label="B" /></section></div> : <div className={styles.notice}><strong>Common-domain comparison unavailable</strong><p>{comparison.reason}</p><p>Recorded fields remain visible; numerical differences have no common decoded-content interpretation.</p></div>}
    <div className={styles.tableScroll}><table className={styles.table} aria-label="Recorded video timing comparison values"><thead><tr><th>Recorded field</th><th>A</th><th>B</th><th>Values</th></tr></thead><tbody>{comparison.rows.map(row => <tr key={row.field}><th scope="row">{row.field}</th><td>{comparisonValue(row.a)}</td><td>{comparisonValue(row.b)}</td><td>{row.equal ? "same" : "differ"}</td></tr>)}</tbody></table></div>
    <details className={styles.details}><summary>Comparison limitations</summary>{comparison.limitations.map(limit => <p key={limit}>{limit}</p>)}</details>
  </section>;
}

export interface VideoTimingWorkbenchProps {
  detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; evidenceId: string; refresh: () => Promise<void>; onViewReceipt: (id: string) => void;
  mode?: "analysis" | "compare"; onRunInspection?: (analyzerId: string, parameters: Record<string, unknown>) => Promise<void>; pending?: boolean; onSelectReceipt?: (id: string) => void; selectedReceiptId?: string;
}
export function VideoTimingWorkbench({ detail, analyzers, evidenceId, refresh, onViewReceipt, mode = "analysis", onRunInspection, pending = false, onSelectReceipt, selectedReceiptId }: VideoTimingWorkbenchProps) {
  const [stream, setStream] = useState(String(VIDEO_TIMING_POLICY.streamIndex)), [start, setStart] = useState(String(VIDEO_TIMING_POLICY.startOrdinal)), [count, setCount] = useState(String(VIDEO_TIMING_POLICY.frameCount));
  const [receiptId, setReceiptId] = useState(""), [compareId, setCompareId] = useState("");
  const [view, setView] = useState<VideoTimingInspectionView | null>(null), [other, setOther] = useState<VideoTimingInspectionView | null>(null);
  const [error, setError] = useState(""), [compareError, setCompareError] = useState(""), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const inFlight = useRef(false), evidence = detail.evidence.find(e => e.id === evidenceId), analyzer = analyzers.find(a => a.id === "video-timing");
  const receipts = detail.receipts.filter(r => r.analyzer.id === "video-timing").sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  const sourceReceipts = receipts.filter(r => r.inputs.some(i => i.id === evidence?.original.id));
  const selectedId = sourceReceipts.some(r => r.id === receiptId) ? receiptId : sourceReceipts[0]?.id ?? "", selectedCompareId = receipts.some(r => r.id === compareId && r.id !== selectedId) ? compareId : "";
  const externalId = sourceReceipts.some(r => r.id === selectedReceiptId) ? selectedReceiptId : "";
  useEffect(() => { if (externalId) setReceiptId(externalId); }, [externalId]);
  const current = view?.receipt.id === selectedId && view.receipt.caseId === detail.case.id ? view : null, compared = other?.receipt.id === selectedCompareId && other.receipt.caseId === detail.case.id ? other : null;
  const experiments = new Set(detail.experiments.filter(s => s.analyzer.id === "video-timing" && s.inputs.some(i => i.evidenceId === evidenceId)).map(s => s.id)), active = detail.attempts.filter(a => experiments.has(a.experimentId) && ["queued", "running"].includes(a.status));
  const disabled = busy || pending || !evidence || !analyzer?.available || detail.case.status !== "open" || !!active.length || evidence.original.byteLength > VIDEO_TIMING_LIMITS.maxInputBytes;
  let policy: ReturnType<typeof parseVideoTimingParameters> | null = null;
  try { if ([stream, start, count].every(v => /^\d+$/.test(v))) policy = parseVideoTimingParameters({ version: VIDEO_TIMING_POLICY.version, streamIndex: Number(stream), startOrdinal: Number(start), frameCount: Number(count) }); } catch { /* Invalid draft is visible and never admitted. */ }
  useEffect(() => {
    setView(null); setError(""); if (!selectedId) return; const abort = new AbortController();
    loadInspection(detail.case.id, selectedId, abort.signal).then(value => { if (!abort.signal.aborted) setView(value); }).catch(e => { if (!abort.signal.aborted) setError(String(e.message)); }); return () => abort.abort();
  }, [detail.case.id, selectedId]);
  useEffect(() => {
    setOther(null); setCompareError(""); if (!selectedCompareId) return; const abort = new AbortController();
    loadInspection(detail.case.id, selectedCompareId, abort.signal).then(value => { if (!abort.signal.aborted) setOther(value); }).catch(e => { if (!abort.signal.aborted) setCompareError(String(e.message)); }); return () => abort.abort();
  }, [detail.case.id, selectedCompareId]);
  useEffect(() => { onSelectReceipt?.(current?.receipt.id ?? ""); }, [current?.receipt.id, onSelectReceipt]);
  async function run() {
    if (inFlight.current || disabled || !policy) return; inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      if (onRunInspection) await onRunInspection("video-timing", policy);
      else { await response(await fetch("/api/forensics/experiments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseId: detail.case.id, evidenceId, analyzerId: "video-timing", parameters: policy, idempotencyKey: crypto.randomUUID() }) })); await refresh(); }
      setReceiptId(""); setMessage("Timing inspection admitted through the existing CPU worker. Status, cancellation and its sealed receipt remain in this investigation's run history.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { inFlight.current = false; setBusy(false); }
  }
  const status = active.length ? active[0].status : current ? current.report ? "Completed" : unreportedReceiptStatus(detail, current.receipt.id) : selectedId ? "Verifying" : "Not run";
  return <section aria-label="Video timing and cadence inspection" className={styles.workbench} data-mode={mode}>
    <header className={styles.toolbar}><div className={styles.title}><span>F7.1 · CPU inspection</span><h2>Video timing / cadence</h2></div><span className={styles.status}>{status}</span><div className={styles.actions}><button type="button" className={styles.runButton} disabled={disabled || !policy} onClick={run}>{busy ? "Admitting timing inspection…" : "Inspect video timing"}</button>{current && <button type="button" onClick={() => onViewReceipt(current.receipt.id)}>Open receipt / export</button>}</div></header>
    <div className={styles.sourceBar}><div><span className={styles.eyebrow}>Selected original</span><strong>{evidence?.originalFilename ?? "Select acquired video evidence in the investigation rail"}</strong>{evidence && <small>{evidence.original.byteLength.toLocaleString()} B · preserved original</small>}</div><label className={styles.field}>Recorded inspection<Select size="md" aria-label="Recorded video timing inspection" value={selectedId} onChange={e => setReceiptId(e.target.value)}><option value="">{sourceReceipts.length ? "Latest recorded inspection" : "No timing inspection recorded"}</option>{sourceReceipts.map(r => <option key={r.id} value={r.id}>{r.completion} · {r.sealedAt} · {r.id.slice(0, 8)}</option>)}</Select></label></div>
    <div className={styles.windowControls} aria-label="Next timing inspection window"><div><strong>Next inspection window</strong><span>Native output ordinals; no seek, resize or clock synthesis</span></div>{([{ label: "Video stream index", value: stream, set: setStream, max: 31, min: 0 }, { label: "First output ordinal", value: start, set: setStart, max: 254, min: 0 }, { label: "Requested frame count", value: count, set: setCount, max: 32, min: 2 }] as const).map(field => <label key={field.label} className={styles.field}>{field.label}<input aria-label={field.label} type="number" inputMode="numeric" min={field.min} max={field.max} step="1" value={field.value} disabled={disabled} onChange={e => field.set(e.target.value)} /></label>)}</div>
    {!policy && <p role="alert" className={styles.warning}>Use whole numbers: stream 0–31, first ordinal 0–254, count 2–32, with first ordinal + count at most 256. No interval is silently shortened.</p>}
    <details className={styles.policy}><summary><span>Descriptive observations</span><strong>UNKNOWN: deletion · insertion · tampering · capture time</strong><span>Scientific limits +</span></summary><p>Irregular intervals do not prove deleted frames. Equal native images do not prove inserted evidence; static or frozen scenes can repeat legitimately. Variable-rate media can have ordinary irregular timing.</p><p>Primary timing uses only raw FFprobe frame.pts and its declared positive time base. Best-effort timestamps, filter PTS and DTS never fill missing primary timestamps. Bitstream decode order remains UNKNOWN.</p><p>The chosen contiguous interval must be available and fully joined to native decoded frames or the inspection fails closed. Frames outside that interval remain uninspected; whole-video coverage is not claimed. Video is decoded only by the governed native worker.</p>{current?.report?.limitations.map((limit, i) => <p key={i}>{limit}</p>)}</details>
    {analyzer?.reason && <p className={styles.warning}>{analyzer.reason}</p>}{evidence && evidence.original.byteLength > VIDEO_TIMING_LIMITS.maxInputBytes && <p className={styles.warning}>This bounded instrument accepts at most 128 MiB. The acquired original remains preserved.</p>}{!!active.length && <p role="status" className={styles.warning}>{active.map(a => `${a.status} · ${a.id}`).join("; ")} · existing run controls remain in History.</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}{message && <p role="status" className={styles.message}>{message}</p>}{selectedId && !current && !error && <p role="status" className={styles.empty}>Verifying recorded timing, frame identities and source ancestry…</p>}
    {!selectedId && !active.length && <div className={styles.empty}><h3>{evidence ? "Inspect an explicit video window" : "Choose acquired evidence"}</h3><p>Set the bounded stream and output interval above. The requested frame count must exist; short or unsupported media is refused without inventing coverage.</p></div>}
    {current && <>
      <div className={styles.content}>{mode === "analysis" ? current.report ? <VideoTimingReportPanel key={current.receipt.id} report={current.report} /> : <div className={styles.notice}><strong>Inspection failed · no validated timing report</strong><p>Refusal or malformed input is not evidence of manipulation. The original, execution diagnostics and sealed failure remain available.</p>{current.receipt.limitations.map((limit, i) => <p key={i}>{limit}</p>)}<Details label="Recorded failure and execution diagnostics" value={{ execution: current.receipt.execution, findings: current.receipt.findings }} /></div> : <>
        <label className={`${styles.field} ${styles.compareField}`}>Compare another recorded video timing inspection in this case<Select size="md" aria-label="Compare recorded video timing inspection" value={selectedCompareId} onChange={e => setCompareId(e.target.value)}><option value="">Choose a recorded inspection</option>{receipts.filter(r => r.id !== selectedId).map(r => <option key={r.id} value={r.id}>{detail.evidence.find(e => r.inputs.some(i => i.id === e.original.id))?.originalFilename ?? "Preserved source"} · {r.completion} · {r.id.slice(0, 8)}</option>)}</Select></label>{compareError && <p role="alert" className={styles.error}>{compareError}</p>}{selectedCompareId && !compared && !compareError && <p role="status" className={styles.note}>Verifying the comparison report…</p>}{compared && <VideoTimingInspectionComparison a={current} b={compared} onViewReceipt={onViewReceipt} />}{!selectedCompareId && <div className={styles.empty}><h3>Select a recorded comparison</h3><p>Independent timing sequences and native-content observations, without assuming synchronization or causal history.</p></div>}
      </>}</div>
      <details className={styles.provenance}><summary>Exact source, decoder, frame and receipt provenance</summary><dl>{[["Evidence", current.evidence.id], ["Source SHA-256", current.evidence.original.sha256], ["Receipt SHA-256", current.receipt.receiptSha256], ["Specification SHA-256", current.specification.specSha256], ["Analyzer", `${current.receipt.analyzer.id}/${current.receipt.analyzer.version}`], ["Implementation SHA-256", current.receipt.analyzer.implementationSha256], ["Environment SHA-256", current.receipt.environmentSha256], ["Method source SHA-256", current.report?.methodSourceSha256 ?? "No validated report"], ["FFmpeg SHA-256", current.report?.decoder.ffmpegSha256 ?? "No validated report"], ["FFprobe SHA-256", current.report?.decoder.ffprobeSha256 ?? "No validated report"], ["Report SHA-256", current.reportArtifact?.sha256 ?? "No validated report"]].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>{current.report && <Details label="Retained header, raw frame probe and decoder log identities" value={current.report.retained} />}<Details label="Frozen inspection specification and sealed receipt" value={{ specification: current.specification, receipt: current.receipt }} /></details>
      <footer className={styles.footer}>{current.reportArtifact && <a href={`/api/forensics/artifacts/${current.reportArtifact.id}?caseId=${detail.case.id}`} download>Download recorded report.json</a>}<span>video-timing/v1 · exact observations · existing receipt / export</span></footer>
    </>}
  </section>;
}
