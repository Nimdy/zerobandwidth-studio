"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ArtifactRef } from "@/lib/forensics/contracts";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import { VIDEO_WINDOW_LIMITATIONS, VIDEO_WINDOW_LIMITS, VIDEO_WINDOW_METHOD, VIDEO_WINDOW_POLICY, parseVideoWindowParameters, type VideoWindowRational } from "@/lib/forensics/video-window-types";
import type { VideoWindowView } from "@/lib/forensics/video-window-view-types";
import styles from "./video-inspection-workbench.module.css";
import { unreportedReceiptStatus } from "@/lib/forensics/recorded-outcome";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const n = (v: number) => v.toLocaleString("en-US");
const show = (value: unknown): string => value === null || value === undefined ? "Unavailable" : typeof value === "object" ? JSON.stringify(value) : String(value);
const fraction = (v: VideoWindowRational | null | undefined) => v ? `${v.numerator}/${v.denominator}` : "Unavailable";
const seconds = (v: VideoWindowRational | null | undefined) => v ? `${(Number(v.numerator) / Number(v.denominator)).toFixed(6)} s (${fraction(v)})` : "Unavailable";
function same(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  const ak = Object.keys(a).sort(); return same(ak, Object.keys(b).sort()) && ak.every(k => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
const sameArtifact = (a: ArtifactRef | null | undefined, b: ArtifactRef | null | undefined) => !!a && !!b && ["id", "sha256", "byteLength", "role", "storage", "objectKey"].every(k => a[k as keyof ArtifactRef] === b[k as keyof ArtifactRef]);
async function response<T>(result: Response): Promise<T> {
  const value = await result.json();
  if (!result.ok) throw new Error(typeof value.error === "string" ? value.error : `Request failed (${result.status}).`);
  return value as T;
}
/** A still is shown only as its receipt's own adopted display proxy of the exact native frame. */
export function videoWindowPreviewUrl(view: VideoWindowView, index: number): string | null {
  const p = view.previews[index], r = view.report, receipt = view.receipt;
  if (!p || !r || receipt.completion !== "complete" || !uuid.test(receipt.caseId) || !uuid.test(p.artifact.id) || p.artifact.role !== "display-proxy" || p.artifact.storage !== "derived"
      || !receipt.outputs.some(a => sameArtifact(a, p.artifact)) || p.artifact.sha256 !== r.previews[index]?.sha256 || p.nativeSha256 !== r.frames[index]?.sha256 || p.displayOnly !== true) return null;
  const expected = `/api/forensics/artifacts/${p.artifact.id}?caseId=${receipt.caseId}&display=png`;
  return p.url === expected ? expected : null;
}
/** Check the server-recomputed view against this case, source and receipt before rendering. Arithmetic stays on the server. */
export function validateVideoWindowView(view: VideoWindowView, caseId: string, receiptId: string, evidenceId?: string): VideoWindowView {
  const s = view.specification, r = view.receipt;
  if (view.schema !== "forensic-video-window-view/v1" || r.id !== receiptId || r.caseId !== caseId || view.evidence.caseId !== caseId || evidenceId && view.evidence.id !== evidenceId
      || r.analyzer.id !== "video-window-inspection" || s.analyzer.id !== "video-window-inspection" || !same(s.analyzer, r.analyzer) || s.id !== r.experimentId || s.specSha256 !== r.specSha256
      || s.resources.gpu !== false || s.inputs.length !== 1 || s.inputs[0].evidenceId !== view.evidence.id || !sameArtifact(s.inputs[0].artifact, view.evidence.original)
      || r.inputs.length !== 1 || !sameArtifact(r.inputs[0], view.evidence.original))
    throw new Error("The video window inspection differs from this case, acquired source, specification or receipt.");
  const policy = parseVideoWindowParameters(s.parameters), report = view.report;
  if (report) {
    const c = report.coverage;
    if (r.completion !== "complete" || report.method !== VIDEO_WINDOW_METHOD || !same(report.policy, policy) || !same(report.input, { evidenceId: view.evidence.id, sha256: view.evidence.original.sha256, byteLength: view.evidence.original.byteLength })
        || c.actualFirstOrdinal !== policy.startOrdinal || c.actualFrameCount !== policy.frameCount || report.frames.length !== policy.frameCount || report.frames.some((f, i) => f.outputOrdinal !== policy.startOrdinal + i)
        || !view.reportArtifact || view.reportArtifact.role !== "analysis-report" || !r.outputs.some(a => sameArtifact(a, view.reportArtifact)) || view.natives.length !== policy.frameCount
        || view.natives.some((a, i) => a.role !== "native-decoded" || a.sha256 !== report.frames[i].sha256 || a.byteLength !== report.frames[i].byteLength || !r.outputs.some(o => sameArtifact(o, a)))
        || view.previews.length !== policy.frameCount || view.previews.some((_, i) => !videoWindowPreviewUrl(view, i)))
      throw new Error("The recorded window, native frames, stills or sealed report were substituted.");
  } else if (r.completion === "complete" || view.reportArtifact || view.previews.length || view.natives.length) throw new Error("A failed video window inspection cannot supply validated measurements or stills.");
  return view;
}
export async function loadVideoWindowView(caseId: string, receiptId: string, signal: AbortSignal, evidenceId?: string): Promise<VideoWindowView> {
  return validateVideoWindowView(await response<VideoWindowView>(await fetch(`/api/forensics/video-window/${receiptId}?caseId=${caseId}`, { cache: "no-store", signal })), caseId, receiptId, evidenceId);
}
function Details({ label, value }: { label: string; value: unknown }) { return <details className={styles.details}><summary>{label}</summary><pre>{JSON.stringify(value, null, 2)}</pre></details>; }
function Facts({ label, rows }: { label: string; rows: [string, unknown][] }) { return <dl className={styles.domain} aria-label={label}>{rows.map(([k, v]) => <div key={k}><span>{k}</span><strong>{show(v)}</strong></div>)}</dl>; }
/** The sealed reason: the analyzer's own refusal code and sentence, or the worker's recorded detail. */
function refusalReason(view: VideoWindowView): string {
  const execution = view.receipt.execution as { detail?: unknown; service?: { error?: { code?: unknown; message?: unknown } | null } };
  const error = execution.service?.error;
  if (error && typeof error.code === "string") return error.code !== "analyzer-failed" && typeof error.message === "string" ? `${error.code}: ${error.message}` : `Recorded code ${error.code}.`;
  return typeof execution.detail === "string" ? execution.detail : view.receipt.limitations[0] ?? "The receipt records no application-authored reason.";
}

export function VideoWindowReportPanel({ view }: { view: VideoWindowView }) {
  const report = view.report, [tab, setTab] = useState<"frames" | "identity" | "census" | "glass">("frames"), [index, setIndex] = useState(0), [failed, setFailed] = useState<string[]>([]);
  if (!report) return <div className={styles.notice} aria-label="Video window inspection failed"><strong>Inspection failed / refused · no measurement recorded</strong>
    <p aria-label="Recorded refusal reason">{refusalReason(view)}</p>
    <p>The original and the attempt's diagnostics remain preserved. Nothing was measured, so coverage is unchanged. A refusal does not establish malicious content, editing or authenticity.</p>
    <Details label="Preserved failure and execution diagnostics" value={{ execution: view.receipt.execution, findings: view.receipt.findings, limitations: view.receipt.limitations }} /></div>;
  const c = report.coverage, native = report.native, census = report.census, t = report.timing, nav = view.navigation, frame = report.frames[index], preview = view.previews[index], url = videoWindowPreviewUrl(view, index);
  const tabs = [["frames", "Native frames"], ["identity", "Identity & timing"], ["census", "Census & coverage"], ["glass", "Glass box"]] as const;
  return <section aria-label="Recorded exact long-video window">
    <div className={styles.coverage} aria-label="Video window frame coverage" data-measured-start={c.actualFirstOrdinal} data-measured-count={c.actualFrameCount}>
      <strong>{`Stream ${report.policy.streamIndex} · measured decoder-output ordinals ${n(c.actualFirstOrdinal)}–${n(c.actualLastOrdinal)} · ${n(c.actualFrameCount)} frame${c.actualFrameCount === 1 ? "" : "s"}`}</strong>
      <span>{`Requested ${n(c.requestedStartOrdinal)} for ${n(c.requestedFrameCount)} · ${c.requestedStartOrdinal === c.actualFirstOrdinal && c.requestedFrameCount === c.actualFrameCount ? "measured exactly as requested" : "differs from the request"}`}</span>
      <span>{`Decoded from source start without seeking: ordinals 0–${n(census.lastOrdinal)} by the census and again by the extraction, which reproduced every census row; FFprobe joined all ${n(report.probe.joinedFrames)}`}</span>
      <span>{c.decodedPrefixNotInspected ? `Ordinals ${n(c.decodedPrefixNotInspected[0])}–${n(c.decodedPrefixNotInspected[1])} were decoded only to establish position and remain unexamined` : "The window starts at ordinal 0"} · outside the window: uninspected · end of stream UNKNOWN</span></div>
    <div className={styles.tabs} role="tablist" aria-label="Video window report detail">{tabs.map(([id, label], i) => <button key={id} type="button" role="tab" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={event => {
      const next = event.key === "ArrowRight" ? (i + 1) % tabs.length : event.key === "ArrowLeft" ? (i + tabs.length - 1) % tabs.length : -1;
      if (next >= 0) { event.preventDefault(); setTab(tabs[next][0]); event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button[role="tab"]')[next]?.focus(); }
    }}>{label}</button>)}</div>
    {tab === "frames" ? <section className={styles.previewPanel} aria-label="Exact native frame previews">
      <div className={styles.previewHeading}><div><h3>Native frames at their verified ordinals</h3><p>PNG display derivatives of the retained native planes · colour converted and fitted within 512 pixels · the native bytes remain the measurement.</p></div>
        <div className={styles.adjacentFrames}><button type="button" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous frame</button><button type="button" disabled={index === report.frames.length - 1} onClick={() => setIndex(index + 1)}>Next frame</button></div></div>
      <div className={styles.previewGrid}><figure className={styles.selectedStill} aria-label="Selected native-frame display derivative" data-selected-frame-ordinal={frame.outputOrdinal} data-native-sha256={frame.sha256} data-display-sha256={preview?.sha256}>
        {!url || failed.includes(preview.sha256) ? <p role="status" className={styles.previewUnavailable}>Display preview unavailable. The recorded native identity and timing remain available.</p>
          : <img src={url} alt={`Display derivative of stream ${report.policy.streamIndex}, decoder-output ordinal ${frame.outputOrdinal}`} width={preview.width} height={preview.height} onError={() => setFailed(old => [...old, preview.sha256])} />}
        <figcaption><strong>Ordinal {n(frame.outputOrdinal)} · {frame.pictureType}{frame.keyFrame ? " · key frame" : ""}</strong><span>Raw frame.pts {show(frame.rawPts)} · source-relative {seconds(frame.sourceRelativeTime)}</span>
          <span>Adler-32 {frame.adler32} recomputed from the retained bytes and equal to census ordinal {n(frame.outputOrdinal)}</span><span>Native SHA-256 <code>{frame.sha256}</code></span><span>Display SHA-256 <code>{preview?.sha256 ?? "Unavailable"}</code></span></figcaption></figure>
        <div className={styles.filmstrip} role="group" aria-label="Exact native frame filmstrip">{report.frames.map((f, i) => { const src = videoWindowPreviewUrl(view, i), p = view.previews[i];
          return <button type="button" key={f.outputOrdinal} aria-label={`Select decoder-output ordinal ${f.outputOrdinal}`} aria-pressed={index === i} data-preview-ordinal={f.outputOrdinal} onClick={() => setIndex(i)}>
            {src && !failed.includes(p.sha256) ? <img src={src} alt="" width={p.width} height={p.height} loading="lazy" onError={() => setFailed(old => [...old, p.sha256])} /> : <span className={styles.thumbnailUnavailable}>PNG unavailable</span>}<strong>{n(f.outputOrdinal)}</strong><small>{f.pictureType}</small></button>; })}</div></div>
    </section> : tab === "identity" ? <div className={styles.tableScroll}><table className={`${styles.table} ${styles.frameTable}`} aria-label="Exact native frame identities and timing"><thead><tr><th>Ordinal</th><th>Picture / key / field</th><th>Raw frame.pts</th><th>Presentation</th><th>Source-relative</th><th>Best-effort</th><th>Packet DTS</th><th>Filter PTS</th><th>Adler-32 (planes)</th><th>Native SHA-256 / bytes</th></tr></thead>
      <tbody>{report.frames.map(f => <tr key={f.outputOrdinal} data-recorded-frame={f.outputOrdinal}><th scope="row">{n(f.outputOrdinal)}</th><td>{f.pictureType} / {f.keyFrame ? "key" : "not key"} / {f.interlace}</td><td>{show(f.rawPts)}{f.timestampReason && <p className={styles.note}>{f.timestampReason}</p>}</td><td>{seconds(f.presentationTime)}</td><td>{seconds(f.sourceRelativeTime)}</td><td>{show(f.bestEffortTimestamp)}</td><td>{show(f.pktDts)}</td><td>{show(f.filterPts)}</td><td className={styles.hash}>{f.adler32} ({f.planeAdler32.join(" ")})</td><td className={styles.hash}>{f.sha256}<br />{n(f.byteLength)} B · {f.basename}</td></tr>)}</tbody></table>
      <Facts label="Window timing summary" rows={[["Time base (seconds per tick)", fraction(t.streamTimeBase)], ["Source first raw PTS (ordinal 0)", t.sourceFirstRawPts], ["Cadence support", t.cadenceSummary.status], ["Eligible / unavailable pairs", `${t.cadenceSummary.eligiblePairs} / ${t.cadenceSummary.unavailablePairs}`], ["Mean interval", seconds(t.cadenceSummary.meanSeconds)], ["Byte-identical groups", report.duplicateGroups.length], ["Capture time", "UNKNOWN"]]} /></div>
    : tab === "census" ? <div className={styles.exactArea}>
      <Facts label="Census, probe and extraction" rows={[["Decoded prefix (census)", `ordinals 0–${n(census.lastOrdinal)} · ${n(census.decodedPrefixFrames)} frames`], ["Extraction reproduced census", census.extractionReproducedCensus ? "every row identical" : "no"], ["FFprobe records (packet limit)", `${n(report.probe.frameRecords)} from ${n(report.probe.packetReadLimit)} packets · ${n(report.probe.joinedFrames)} joined`],
        ["Picture types in prefix", Object.entries(census.pictureTypeCounts).map(([k, v]) => `${k} ${n(v)}`).join(" · ")], ["Key frames in prefix / last at or before start", `${n(census.keyFrameCount)} / ${census.lastKeyFrameAtOrBeforeStart === null ? "none" : n(census.lastKeyFrameAtOrBeforeStart)}`],
        ["Census checksum list SHA-256", census.frameChecksumsSha256], ["Native layout", `${native.width} × ${native.height} · ${native.pixelFormat} · ${native.bitDepth}-bit · ${n(native.rawByteLengthPerFrame)} B per frame`], ["Codec / container", `${native.codecName} · ${native.containerFormat}`],
        ["Decoded prefix pixels / bound", `${n(native.prefixDecodedPixels)} / ${n(VIDEO_WINDOW_LIMITS.maxPrefixDecodedPixels)}`]]} />
      <Facts label="Timestamp ambiguity across the decoded prefix" rows={(["missingPrimaryPts", "missingPacketDts", "missingBestEffortTimestamp", "repeatedPrimaryPts", "decreasingPrimaryPts"] as const).map(k => [k, `${n(t.prefix[k].count)}${t.prefix[k].count ? ` · first at ${t.prefix[k].firstOrdinals.slice(0, 8).join(", ")}${t.prefix[k].truncated ? " …" : ""}` : ""}`] as [string, unknown])} />
      <p className={styles.note}>Missing, repeated or decreasing timestamps are counted, never repaired; they occur legitimately and establish neither missing nor inserted frames.</p>
      <div aria-label="Navigation coordinate relationship" className={styles.notice}>{nav ? <><strong>Navigation receipt {nav.receiptId.slice(0, 8)} · {n(nav.indexedFrameCount)} provisionally indexed frames · origin {nav.originAgrees ? "agrees" : "differs"} · time base {nav.timeBaseAgrees ? "agrees" : "differs"}</strong>
        <p>Its FFprobe enumeration is provisional navigation context. At each measured ordinal: {nav.frames.map(f => `${n(f.outputOrdinal)} ${!f.indexed ? "not indexed" : f.rawPtsAgrees === false || f.pictureTypeAgrees === false || f.keyFrameAgrees === false ? "differs" : f.rawPtsAgrees === null ? "type/key agree, PTS unavailable" : "agrees"}`).join(" · ")}.</p></>
        : <p>No complete navigation of this source and stream is recorded, so the window is not placed on a navigation index. The measured ordinals stand on their own census.</p>}</div>
    </div> : <div className={styles.exactArea}>
      <Facts label="Source" rows={[["Original", view.evidence.originalFilename], ["Original SHA-256", view.evidence.original.sha256], ["Bytes", n(view.evidence.original.byteLength)], ["Selected stream", report.policy.streamIndex], ["Navigation receipt", nav ? `${nav.receiptId} (${nav.receiptSha256.slice(0, 16)}…)` : "None recorded for this stream"]]} />
      <Facts label="Execution" rows={[["Requested window", `ordinals ${n(report.policy.startOrdinal)}–${n(report.policy.startOrdinal + report.policy.frameCount - 1)}`], ["Analyzer", `${view.receipt.analyzer.id}/${view.receipt.analyzer.version}`], ["Implementation SHA-256", view.receipt.analyzer.implementationSha256], ["Environment SHA-256", view.receipt.environmentSha256],
        ["Method source SHA-256", report.methodSourceSha256], ["FFmpeg / FFprobe SHA-256", `${report.decoder.ffmpegSha256.slice(0, 16)}… / ${report.decoder.ffprobeSha256.slice(0, 16)}…`], ["Experiment / attempt", `${view.specification.id} / ${view.receipt.attemptId}`], ["Specification SHA-256", view.specification.specSha256], ["Receipt SHA-256", view.receipt.receiptSha256]]} />
      <Details label="Decoding strategy" value={report.strategy} /><Details label="Executed commands" value={(view.receipt.execution.service as { commands?: unknown } | undefined)?.commands ?? null} />
      <Details label="Retained observations (header, frame probe, census log, extraction log)" value={report.retained} /><Details label="Container and stream declarations (not verified)" value={report.declarations} />
      <Details label="Frozen specification and sealed receipt" value={{ specification: view.specification, receipt: view.receipt }} /></div>}
    <details className={styles.details}><summary>Scientific limitations and UNKNOWN claims</summary><strong>{report.scientificStatus}</strong>{report.limitations.map((v, i) => <p key={i}>{v}</p>)}<p>{Object.keys(report.inferences).join(", ")}: UNKNOWN.</p></details>
  </section>;
}

export interface VideoWindowWorkbenchProps {
  detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; evidenceId: string; refresh: () => Promise<void>; onViewReceipt: (id: string) => void;
  onRunInspection?: (analyzerId: string, parameters: Record<string, unknown>) => Promise<void>; pending?: boolean; onSelectReceipt?: (id: string) => void; selectedReceiptId?: string;
}
export function VideoWindowWorkbench({ detail, analyzers, evidenceId, refresh, onViewReceipt, onRunInspection, pending = false, onSelectReceipt, selectedReceiptId }: VideoWindowWorkbenchProps) {
  const [stream, setStream] = useState(String(VIDEO_WINDOW_POLICY.streamIndex)), [start, setStart] = useState(""), [count, setCount] = useState(String(VIDEO_WINDOW_POLICY.frameCount));
  const [receiptId, setReceiptId] = useState(""), [view, setView] = useState<VideoWindowView | null>(null);
  const [error, setError] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false), inFlight = useRef(false);
  const evidence = detail.evidence.find(v => v.id === evidenceId), analyzer = analyzers.find(v => v.id === "video-window-inspection");
  const receipts = detail.receipts.filter(r => r.analyzer.id === "video-window-inspection" && r.inputs.some(a => sameArtifact(a, evidence?.original))).sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  const externalId = receipts.some(r => r.id === selectedReceiptId) ? selectedReceiptId : "", selectedId = receipts.some(r => r.id === receiptId) ? receiptId : receipts[0]?.id ?? "";
  const current = view?.receipt.id === selectedId && view.receipt.caseId === detail.case.id && view.evidence.id === evidenceId ? view : null;
  const specs = new Set(detail.experiments.filter(s => s.analyzer.id === "video-window-inspection" && s.inputs.some(i => i.evidenceId === evidenceId)).map(s => s.id)), active = detail.attempts.filter(a => specs.has(a.experimentId) && ["queued", "running", "stopping"].includes(a.status));
  let parameters: ReturnType<typeof parseVideoWindowParameters> | null = null;
  try { if ([stream, start, count].every(v => /^(0|[1-9][0-9]*)$/.test(v))) parameters = parseVideoWindowParameters({ version: VIDEO_WINDOW_METHOD, streamIndex: Number(stream), startOrdinal: Number(start), frameCount: Number(count) }); } catch { /* An invalid draft stays visible and cannot admit. */ }
  const disabled = busy || pending || !evidence || !analyzer?.available || detail.case.status !== "open" || !!active.length || !parameters || evidence.original.byteLength > VIDEO_WINDOW_LIMITS.maxInputBytes;
  useEffect(() => { if (externalId) setReceiptId(externalId); }, [externalId]);
  useEffect(() => {
    setView(null); setError(""); if (!selectedId) return; const abort = new AbortController();
    loadVideoWindowView(detail.case.id, selectedId, abort.signal, evidenceId).then(v => { if (!abort.signal.aborted) setView(v); }).catch(e => { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e)); });
    return () => abort.abort();
  }, [detail.case.id, selectedId, evidenceId]);
  useEffect(() => { onSelectReceipt?.(current?.receipt.id ?? ""); }, [current?.receipt.id, onSelectReceipt]);
  async function run() {
    if (disabled || inFlight.current || !parameters) return; inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      if (onRunInspection) await onRunInspection("video-window-inspection", { ...parameters });
      else { await response(await fetch("/api/forensics/experiments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseId: detail.case.id, evidenceId, analyzerId: "video-window-inspection", parameters, idempotencyKey: crypto.randomUUID() }) })); await refresh(); }
      setReceiptId(""); setMessage(`One video-window-inspection/v1 inspection of ordinals ${n(parameters.startOrdinal)}–${n(parameters.startOrdinal + parameters.frameCount - 1)} was admitted through the existing CPU worker. Its state, cancellation and sealed receipt appear in History.`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { inFlight.current = false; setBusy(false); }
  }
  const status = active.length ? active[0].status : current ? current.report ? "Measured" : unreportedReceiptStatus(detail, current.receipt.id) : selectedId ? "Verifying" : "Not run";
  return <section aria-label="Exact long-video window workbench" className={styles.workbench}>
    <header className={styles.toolbar}><div className={styles.title}><span>F7.4 · exact long-video window · CPU</span><h2>Video window inspection</h2></div><span className={styles.status}>{status}</span>
      <div className={styles.actions}><button type="button" className={styles.runButton} disabled={disabled} onClick={run}>{busy ? "Admitting video window inspection…" : "Inspect exact video window"}</button>{current && <button type="button" onClick={() => onViewReceipt(current.receipt.id)}>Open video window receipt / export</button>}</div></header>
    <div className={styles.sourceBar}><div><span>Selected preserved original</span><strong>{evidence?.originalFilename ?? "Select acquired video evidence in the investigation rail"}</strong>{evidence && <small>{n(evidence.original.byteLength)} B · {evidence.original.sha256}</small>}</div>
      <label className={styles.field}>Recorded video window inspection<Select size="md" aria-label="Recorded video window inspection" value={selectedId} onChange={e => setReceiptId(e.target.value)}><option value="">{receipts.length ? "Latest recorded inspection" : "No video window inspection recorded"}</option>
        {receipts.map(r => { const spec = detail.experiments.find(s => s.id === r.experimentId), p = spec?.parameters as { startOrdinal?: number; frameCount?: number } | undefined;
          return <option key={r.id} value={r.id}>{p?.startOrdinal !== undefined && p.frameCount ? `ordinals ${n(p.startOrdinal)}–${n(p.startOrdinal + p.frameCount - 1)}` : "window"} · {r.completion} · {r.id.slice(0, 8)}</option>; })}</Select></label></div>
    <div className={styles.windowControls} aria-label="Next video window"><div><strong>Next window</strong><span>Absolute decoder-output ordinals from source start; up to ordinal {n(VIDEO_WINDOW_LIMITS.maxDecodedOrdinal)}, {VIDEO_WINDOW_LIMITS.minSelectedFrames}–{VIDEO_WINDOW_LIMITS.maxSelectedFrames} frames; no seek</span></div>
      {([{ label: "Video window stream index", value: stream, set: setStream }, { label: "Video window first decoder-output ordinal", value: start, set: setStart }, { label: "Video window frame count", value: count, set: setCount }] as const).map(f =>
        <label key={f.label} className={styles.field}>{f.label.replace("Video window ", "")}<input aria-label={f.label} type="number" inputMode="numeric" min={0} step="1" value={f.value} disabled={busy} onChange={e => f.set(e.target.value)} /></label>)}</div>
    {!parameters && start !== "" && <p role="alert" className={styles.warning}>Use whole numbers: stream 0–31, first ordinal 0–{n(VIDEO_WINDOW_LIMITS.maxDecodedOrdinal)}, 1–16 frames, ending at or before ordinal {n(VIDEO_WINDOW_LIMITS.maxDecodedOrdinal)}. No window is shortened or moved.</p>}
    <details className={styles.policy}><summary><span>Descriptive observations</span><strong>UNKNOWN: editing · manipulation · AI generation · authenticity · capture time</strong><span>Method limits +</span></summary>{VIDEO_WINDOW_LIMITATIONS.map((v, i) => <p key={i}>{v}</p>)}</details>
    {analyzer?.reason && <p className={styles.warning}>{analyzer.reason}</p>}{!!active.length && <p role="status" className={styles.warning}>{active.map(a => `${a.status} · ${a.id}`).join("; ")} · cancellation and the sealed receipt are in History.</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}{message && <p role="status" className={styles.message}>{message}</p>}{selectedId && !current && !error && <p role="status" className={styles.empty}>Verifying the recorded census, native frames and source ancestry…</p>}
    {current && <><div className={styles.content}><VideoWindowReportPanel key={current.receipt.id} view={current} /></div>
      <footer className={styles.footer}>{current.reportArtifact && <a href={current.reportArtifact.url} download>Download recorded report.json</a>}<span>video-window-inspection/v1 · exact observations · existing receipt / export</span></footer></>}
  </section>;
}
