"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { VideoNavigationView } from "@/lib/forensics/video-navigation-view-types";
import { VIDEO_NAVIGATION_LIMITS, VIDEO_NAVIGATION_POLICY, parseVideoNavigationParameters, parseVideoNavigationReport, parseVideoNavigationIndex, assertNavigationIndexes } from "@/lib/forensics/video-navigation-types";
import { parseVideoInspectionParameters, VIDEO_INSPECTION_LIMITS, type VideoInspectionParameters } from "@/lib/forensics/video-inspection-types";
import type { VideoInspectionView } from "@/lib/forensics/video-inspection-view-types";
import { loadVideoInspectionView } from "./video-inspection-workbench";
import { displaySecondsRational, rationalDisplayText, type MediaAnchorFocus, type MediaAnchorSelection } from "./investigator-media-selection";
import type { InvestigatorVideoAnchor } from "@/lib/forensics/investigator-types";
import type { CoverageFocus } from "@/lib/forensics/investigation-guide";
import { IntervalInspectionPanel, type IntervalInspectionActions } from "./interval-inspection-panel";
import styles from "./video-navigation-workbench.module.css";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{64}$/;
const exact = (v: { numerator: string; denominator: string } | null) => v ? `${v.numerator}/${v.denominator}` : "Unavailable";
const seconds = (v: { numerator: string; denominator: string }) => Number(v.numerator) / Number(v.denominator);
function same(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  const keys = Object.keys(a).sort();
  return same(keys, Object.keys(b).sort()) && keys.every(k => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
const shown = (v: string | null) => v ?? "Unavailable";
const PAGE = 40;

/** A provisional request, never a native-frame identity or execution permission. */
export interface StagedVideoInspectionWindow {
  token: string; caseId: string; evidenceId: string; sourceSha256: string;
  navigationReceiptId: string; navigationReceiptSha256: string; indexArtifactSha256: string;
  indexOrdinal: number; parameters: VideoInspectionParameters;
}
export interface VideoNavigationWorkbenchProps {
  detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; evidenceId: string;
  refresh: () => Promise<void>; onViewReceipt: (id: string) => void;
  onRunInspection?: (analyzerId: string, parameters: Record<string, unknown>) => Promise<void>;
  onStageInspection: (selection: StagedVideoInspectionWindow) => void;
  pending?: boolean; active?: boolean; selectedReceiptId?: string; onSelectReceipt?: (id: string) => void;
  onSelectAnchor?: (selection:MediaAnchorSelection)=>void; focusAnchor?:MediaAnchorFocus|null;
  /** An exact recorded span from the coverage map or guide. Positions the display only; never stages or runs. */
  coverageFocus?: CoverageFocus | null; onDismissCoverageFocus?: () => void;
  /** With these owners an applied focus opens the interval inspection panel beside the player. */
  intervalActions?: IntervalInspectionActions;
}

/** What a coverage position means, in the viewer's own terms. */
function coverageFocusText(focus: CoverageFocus) {
  const n = focus.end - focus.start + 1, span = `${focus.start.toLocaleString()}–${focus.end.toLocaleString()}`;
  if (focus.basis === "measured") return { title: `Measured window · ${focus.analyzerId} receipt ${focus.sourceReceiptId?.slice(0, 8)}`, body: `Decoded frame ordinals ${span} (${n.toLocaleString()} frames), as that receipt records them. The display is at provisional index row ${focus.start.toLocaleString()}; index rows are FFprobe enumeration, and only the receipt verifies native frame identity.` };
  if (focus.basis === "unexamined") return { title: `Unexamined · ordinals ${span}`, body: `${n.toLocaleString()} frames that no recorded instrument measured. The display is at provisional index row ${focus.start.toLocaleString()}. To measure them, stage an F7.2 window from this row below; nothing runs until you choose Inspect selected video window.` };
  return { title: "Navigation index", body: `Index rows ${span}. The display is at row ${focus.start.toLocaleString()}. An index lists frames; it does not measure them.` };
}

export function videoHumanAnchor(view:VideoNavigationView,startText:string,endText:string):InvestigatorVideoAnchor|null {
  const start=displaySecondsRational(startText),end=displaySecondsRational(endText),span=view.sourceIndex?.observedPtsSpan;
  if(!start||!end||!span||!view.report||!view.display||!videoNavigationDisplayUrl(view))return null;
  const n=BigInt(start.numerator),d=BigInt(start.denominator),en=BigInt(end.numerator),ed=BigInt(end.denominator);
  if(n*ed>=en*d||en*BigInt(span.denominator)>BigInt(span.numerator)*ed)return null;
  return {kind:"video-interval",receipt:{receiptId:view.receipt.id,receiptSha256:view.receipt.receiptSha256},streamIndex:view.report.policy.streamIndex,displayArtifact:view.display.artifact,sourceIndexSha256:view.report.indexes.source.sha256,displayIndexSha256:view.report.indexes.display.sha256,basis:"display-relative-only",start,endExclusive:end,startIndexOrdinal:null,endIndexOrdinal:null};
}

/** Only the exact adopted MP4 under its sealed same-case receipt is playable. */
export function videoNavigationDisplayUrl(view: VideoNavigationView): string | null {
  const a = view.display?.artifact, r = view.receipt;
  if (!a || !view.report || !view.sourceIndex || !view.displayIndex || r.completion !== "complete" || r.analyzer.id !== "video-navigation"
    || !UUID.test(r.id) || !UUID.test(view.evidence.caseId) || r.caseId !== view.evidence.caseId
    || a.role !== "display-proxy" || a.storage !== "derived" || !UUID.test(a.id) || !SHA.test(a.sha256)
    || !Number.isSafeInteger(a.byteLength) || a.byteLength < 1 || a.byteLength > VIDEO_NAVIGATION_LIMITS.maxDisplayBytes || a.sha256 !== view.report.display.sha256 || a.byteLength !== view.report.display.byteLength || !r.outputs.some(o => same(o, a))) return null;
  const url = `/api/forensics/artifacts/${a.id}?caseId=${r.caseId}&display=mp4&receiptId=${r.id}`;
  return view.display?.url === url ? url : null;
}

async function loadNavigation(detail: ForensicCaseView, evidenceId: string, receiptId: string, signal: AbortSignal): Promise<VideoNavigationView> {
  const response = await fetch(`/api/forensics/video-navigation/${receiptId}?caseId=${detail.case.id}`, { cache: "no-store", signal });
  const value = await response.json();
  if (!response.ok) throw Error(typeof value.error === "string" ? value.error : "Recorded video navigation unavailable.");
  const view = value as VideoNavigationView, evidence = detail.evidence.find(e => e.id === evidenceId), receipt = detail.receipts.find(r => r.id === receiptId);
  if (view.schema !== "forensic-video-navigation-view/v1" || !evidence || !receipt || !same(view.evidence, evidence) || !same(view.receipt, receipt)
    || view.receipt.caseId !== detail.case.id || view.receipt.analyzer.id !== "video-navigation" || view.specification.id !== receipt.experimentId
    || view.specification.specSha256 !== receipt.specSha256 || !same(receipt.inputs, [evidence.original])) throw Error("Navigation does not match the exact selected source, case and sealed receipt.");
  if (view.report) {
    view.report = parseVideoNavigationReport(view.report);
    view.sourceIndex = parseVideoNavigationIndex(view.sourceIndex);
    view.displayIndex = parseVideoNavigationIndex(view.displayIndex);
    const p = parseVideoNavigationParameters(view.specification.parameters);
    if (view.report.input.evidenceId !== evidenceId || view.report.input.sha256 !== evidence.original.sha256 || view.report.input.byteLength !== evidence.original.byteLength || !same(p, view.report.policy)) throw Error("Navigation source or stream differs from its frozen specification.");
    assertNavigationIndexes(view.report, view.sourceIndex, view.displayIndex);
    const display = view.display?.artifact;
    if (!display || display.sha256 !== view.report.display.sha256 || display.byteLength !== view.report.display.byteLength || !Object.values(view.report.indexes).every(index => receipt.outputs.some(a => a.role === "analysis-report" && a.storage === "derived" && a.sha256 === index.sha256 && a.byteLength === index.byteLength))) throw Error("Navigation display or retained index differs from its sealed output identities.");
    if (view.sourceIndex.role !== "source" || view.displayIndex.role !== "display" || !videoNavigationDisplayUrl(view)) throw Error("Playable display and source index identities are unavailable or differ from this receipt.");
  } else if (view.sourceIndex || view.displayIndex || view.display) throw Error("A failed navigation receipt cannot supply playable correspondence.");
  return view;
}

/** Display navigation and provisional index selection; F7.2 owns native inspection. */
export function VideoNavigationWorkbench({ detail, analyzers, evidenceId, refresh, onViewReceipt, onRunInspection, onStageInspection, pending = false, active: visible = true, selectedReceiptId, onSelectReceipt, onSelectAnchor,focusAnchor, coverageFocus, onDismissCoverageFocus, intervalActions }: VideoNavigationWorkbenchProps) {
  const evidence = detail.evidence.find(e => e.id === evidenceId), analyzer = analyzers.find(a => a.id === "video-navigation");
  const receipts = detail.receipts.filter(r => r.caseId === detail.case.id && r.analyzer.id === "video-navigation" && r.inputs.some(a => a.id === evidence?.original.id)).sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  const [choice, setChoice] = useState(""), [stream, setStream] = useState(String(VIDEO_NAVIGATION_POLICY.streamIndex));
  const [view, setView] = useState<VideoNavigationView | null>(null), [error, setError] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false);
  const [displayTime, setDisplayTime] = useState(0), [displayDuration, setDisplayDuration] = useState<number | null>(null), [playing, setPlaying] = useState(false), [displayFailed, setDisplayFailed] = useState(false);
  const [selectedOrdinal, setSelectedOrdinal] = useState(0), [requestedDisplayPosition, setRequestedDisplayPosition] = useState<number | null>(null), [page, setPage] = useState(0), [count, setCount] = useState("8");
  const [coverageReceipt, setCoverageReceipt] = useState(""), [coverageView, setCoverageView] = useState<VideoInspectionView | null>(null), [coverageError, setCoverageError] = useState("");
  const video = useRef<HTMLVideoElement>(null), inFlight = useRef(false);
  const [anchorStart,setAnchorStart]=useState(""),[anchorEnd,setAnchorEnd]=useState("");const focused=useRef(""),intervalPlayback=useRef(false);
  const focus=focusAnchor?.anchor.kind==="video-interval"&&focusAnchor.source.evidenceId===evidenceId&&same(focusAnchor.source.artifact,evidence?.original)?focusAnchor:null;
  const externalId = receipts.some(r => r.id === selectedReceiptId) ? selectedReceiptId : "";
  const selectedId = externalId || (receipts.some(r => r.id === choice) ? choice : receipts.find(r => r.completion === "complete")?.id ?? "");
  const current = view?.receipt.id === selectedId && view.evidence.id === evidenceId && view.evidence.caseId === detail.case.id ? view : null;
  const url = current && videoNavigationDisplayUrl(current), index = current?.sourceIndex, row = index?.frames.find(f => f.indexOrdinal === selectedOrdinal);
  const experiments = new Set(detail.experiments.filter(s => s.analyzer.id === "video-navigation" && s.inputs.some(i => i.evidenceId === evidenceId)).map(s => s.id));
  const active = detail.attempts.filter(a => experiments.has(a.experimentId) && ["queued", "running"].includes(a.status));
  const disabled = pending || busy || !evidence || !analyzer?.available || detail.case.status !== "open" || active.length > 0 || evidence.original.byteLength > VIDEO_NAVIGATION_LIMITS.maxInputBytes;
  let policy: ReturnType<typeof parseVideoNavigationParameters> | null = null;
  try { if (/^\d+$/.test(stream)) policy = parseVideoNavigationParameters({ ...VIDEO_NAVIGATION_POLICY, streamIndex: Number(stream) }); } catch { /* An invalid draft is never admitted. */ }
  let stagedPolicy: VideoInspectionParameters | null = null;
  try { if (row && /^\d+$/.test(count)) { const candidate: VideoInspectionParameters = { version: "video-inspection/v1", streamIndex: index!.streamIndex, startOrdinal: row.indexOrdinal, frameCount: Number(count) }; parseVideoInspectionParameters(candidate); stagedPolicy = candidate; } } catch { /* The independent F7.2 bounds remain unchanged. */ }
  if (stagedPolicy && index && stagedPolicy.startOrdinal + stagedPolicy.frameCount > index.frameCount) stagedPolicy = null;
  const recorded = detail.receipts.filter(r => r.analyzer.id === "video-inspection" && r.completion === "complete" && r.inputs.some(i => i.id === evidence?.original.id));
  const selectedCoverageId = recorded.some(r => r.id === coverageReceipt) ? coverageReceipt : "";
  const coverage = coverageView?.receipt.id === selectedCoverageId && coverageView.evidence.id === evidenceId && coverageView.evidence.caseId === detail.case.id ? coverageView : null;
  const humanAnchor=current?videoHumanAnchor(current,anchorStart,anchorEnd):null;
  const coverageTarget = coverageFocus?.kind === "video" && coverageFocus.evidenceId === evidenceId ? coverageFocus : null;
  const coverageApplied = useRef(""), coverageBanner = useRef<HTMLDivElement>(null);
  const [coverageNote, setCoverageNote] = useState<{ focus: CoverageFocus; refused: string | null } | null>(null);
  const panelFocus = coverageNote && !coverageNote.refused && intervalActions ? coverageNote.focus : null;
  const dismissCoverage = () => { setCoverageNote(null); onDismissCoverageFocus?.(); };

  useEffect(()=>{setAnchorStart("");setAnchorEnd("");intervalPlayback.current=false;focused.current="";coverageApplied.current="";setCoverageNote(null);},[detail.case.id,evidenceId]);
  useEffect(() => { if (coverageTarget && receipts.some(r => r.id === coverageTarget.navigationReceiptId)) setChoice(coverageTarget.navigationReceiptId); }, [coverageTarget?.token]);
  useEffect(() => {
    if (!coverageTarget || coverageApplied.current === coverageTarget.token || !current?.report || !index || current.receipt.id !== coverageTarget.navigationReceiptId) return;
    coverageApplied.current = coverageTarget.token;
    const refused = coverageTarget.streamIndex !== null && coverageTarget.streamIndex !== index.streamIndex ? `The recorded span is on stream ${coverageTarget.streamIndex}; this navigation index covers stream ${index.streamIndex}. The display was not moved.`
      : coverageTarget.end >= index.frameCount ? `The recorded span ends at ${coverageTarget.end}, beyond this index's ${index.frameCount} rows. The display was not moved.` : null;
    if (!refused) { chooseRow(coverageTarget.start); if (coverageTarget.sourceReceiptId && recorded.some(r => r.id === coverageTarget.sourceReceiptId)) setCoverageReceipt(coverageTarget.sourceReceiptId); }
    setCoverageNote({ focus: coverageTarget, refused });
  }, [coverageTarget, current, index]);
  useEffect(() => { if (coverageNote) coverageBanner.current?.scrollIntoView?.({ block: "start" }); }, [coverageNote]);
  useEffect(()=>{if(focus&&receipts.some(r=>r.id===focus.anchor.receipt.receiptId&&r.receiptSha256===focus.anchor.receipt.receiptSha256))setChoice(focus.anchor.receipt.receiptId);},[focus?.token]);
  useEffect(()=>{if(!focus||focus.anchor.kind!=="video-interval"||!current?.report||focused.current===focus.token||!same(focus.anchor.receipt,{receiptId:current.receipt.id,receiptSha256:current.receipt.receiptSha256})||!same(focus.anchor.displayArtifact,current.display?.artifact)||focus.anchor.sourceIndexSha256!==current.report.indexes.source.sha256||focus.anchor.displayIndexSha256!==current.report.indexes.display.sha256)return;focused.current=focus.token;setAnchorStart(rationalDisplayText(focus.anchor.start));setAnchorEnd(rationalDisplayText(focus.anchor.endExclusive));if(focus.anchor.startIndexOrdinal!==null){setSelectedOrdinal(focus.anchor.startIndexOrdinal);setPage(Math.floor(focus.anchor.startIndexOrdinal/PAGE));}if(video.current){video.current.pause();video.current.currentTime=seconds(focus.anchor.start);}setDisplayTime(seconds(focus.anchor.start));},[focus,current]);

  useEffect(() => { setView(null); setError(""); setDisplayFailed(false); setDisplayTime(0); setDisplayDuration(null); setPlaying(false); setSelectedOrdinal(0); setPage(0); setRequestedDisplayPosition(null); if (!selectedId) return; const abort = new AbortController();
    void loadNavigation(detail, evidenceId, selectedId, abort.signal).then(value => { if (!abort.signal.aborted) setView(value); }).catch(e => { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }); return () => abort.abort();
  }, [detail.case.id, evidenceId, selectedId]);
  useEffect(() => { onSelectReceipt?.(current?.receipt.id ?? ""); }, [current?.receipt.id, onSelectReceipt]);
  useEffect(() => { if (!visible) video.current?.pause(); }, [visible]);
  useEffect(() => { setCoverageView(null); setCoverageError(""); if (!selectedCoverageId) return; const abort = new AbortController();
    void loadVideoInspectionView(detail.case.id, selectedCoverageId, abort.signal).then(value => { if (!abort.signal.aborted && value.evidence.id === evidenceId) setCoverageView(value); }).catch(e => { if (!abort.signal.aborted) setCoverageError(e instanceof Error ? e.message : String(e)); }); return () => abort.abort();
  }, [detail.case.id, evidenceId, selectedCoverageId]);

  async function run() {
    if (inFlight.current || disabled || !policy) return; inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try { if (onRunInspection) await onRunInspection("video-navigation", policy); else { const result = await fetch("/api/forensics/experiments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseId: detail.case.id, evidenceId, analyzerId: "video-navigation", parameters: policy, idempotencyKey: crypto.randomUUID() }) }); const value = await result.json(); if (!result.ok) throw Error(value.error ?? "Video navigation preparation refused."); await refresh(); }
      setChoice(""); setMessage("One ordinary CPU navigation preparation admitted. History retains cancellation, settlement and the sealed result.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { inFlight.current = false; setBusy(false); }
  }
  function chooseRow(ordinal: number, moveDisplay = true) {
    const selected = index?.frames.find(f => f.indexOrdinal === ordinal); if (!selected) return;
    setSelectedOrdinal(ordinal); setPage(Math.floor(ordinal / PAGE)); setRequestedDisplayPosition(null);
    if (moveDisplay && video.current) { video.current.pause(); video.current.currentTime = seconds(selected.relativeTime); }
  }
  function locateDisplay() {
    if (!index?.frames.length) return;
    const nearest = index.frames.reduce((best, f) => Math.abs(seconds(f.relativeTime) - displayTime) < Math.abs(seconds(best.relativeTime) - displayTime) ? f : best);
    chooseRow(nearest.indexOrdinal, false); setRequestedDisplayPosition(displayTime);
  }
  async function togglePlayback() { const element = video.current; if (!element) return; try { if (element.paused) await element.play(); else element.pause(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }
  async function playMarked(){if(!humanAnchor||!video.current)return;video.current.currentTime=seconds(humanAnchor.start);intervalPlayback.current=true;try{await video.current.play();}catch(e){intervalPlayback.current=false;setError(e instanceof Error?e.message:String(e));}}
  function stage() {
    if (!current?.report || !current.reportArtifact || !row || !stagedPolicy || !evidence || pending) return;
    onStageInspection({ token: crypto.randomUUID(), caseId: detail.case.id, evidenceId, sourceSha256: evidence.original.sha256, navigationReceiptId: current.receipt.id, navigationReceiptSha256: current.receipt.receiptSha256, indexArtifactSha256: current.report.indexes.source.sha256, indexOrdinal: row.indexOrdinal, parameters: stagedPolicy });
  }
  return <section aria-label="Governed video navigation" className={styles.workbench} data-source-evidence-id={evidenceId} data-source-sha256={evidence?.original.sha256}>
    <header className={styles.heading}><div><h2>Video overview & navigation</h2><p>Governed display derivative · provisional source index · independently inspect a bounded native interval afterward.</p></div><button type="button" className={styles.button} disabled={disabled || !policy} onClick={() => void run()}>{busy ? "Admitting navigation preparation…" : "Prepare governed video navigation"}</button></header>
    <div className={styles.controls}><label className={styles.field}>Source stream index<input aria-label="Navigation stream index" inputMode="numeric" value={stream} disabled={pending || busy} onChange={e => setStream(e.target.value)} /></label><label className={styles.field}>Recorded navigation<Select aria-label="Recorded video navigation" value={selectedId} onChange={e => { setChoice(e.target.value); onSelectReceipt?.(e.target.value); }}><option value="">No complete navigation recorded</option>{receipts.map(r => <option key={r.id} value={r.id}>{r.completion} · {r.id.slice(0, 8)}</option>)}</Select></label>{current && <button type="button" className={styles.button} onClick={() => onViewReceipt(current.receipt.id)}>Open navigation receipt</button>}</div>
    {!!active.length && <p role="status" className={styles.notice}>{active.map(a => `${a.status} · ${a.id}`).join("; ")} · use the existing History cancellation controls.</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}{message && <p role="status" className={styles.message}>{message}</p>}
    {selectedId && !current && !error && <p role="status" className={styles.empty}>Verifying the recorded source, index, display and receipt identities…</p>}
    {!selectedId && <div className={styles.empty}>No complete governed navigation is recorded for this source. Preparation requires an explicit CPU action; opening this view does not decode the original.</div>}
    {current && (!current.report || !url || !index) && <div className={styles.notice}><strong>No validated playable correspondence</strong><p>The retained failure or refusal does not establish manipulation. No nominal frame-rate fallback or source-video browser decoder is used.</p>{current.receipt.limitations.map((limit, i) => <p key={i}>{limit}</p>)}</div>}
    {current?.report && index && url && <>
      <div className={styles.notice}>Display playback time is a browser clock, not native frame identity, source PTS or capture time. The source index is FFprobe enumeration and remains provisional until a separate F7.2 inspection verifies the requested native interval.</div>
      {coverageNote && !panelFocus && (() => { const text = coverageFocusText(coverageNote.focus), source = coverageNote.focus.sourceReceiptId; return <div ref={coverageBanner} role="status" aria-label="Recorded coverage position" className={styles.coverageFocus}>
        <strong>{text.title}</strong><span>{coverageNote.refused ?? text.body}</span>
        <div className={styles.controls}>{source && <button type="button" className={styles.button} onClick={() => onViewReceipt(source)}>Open source receipt {source.slice(0, 8)}</button>}<button type="button" className={styles.button} onClick={dismissCoverage}>Dismiss</button></div>
      </div>; })()}
      <div ref={panelFocus ? coverageBanner : undefined} className={panelFocus ? styles.focusLayout : styles.playerLayout}>
      <div className={styles.player}>
        {!displayFailed ? <video ref={video} src={url} controls preload="metadata" playsInline onLoadedMetadata={e => setDisplayDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : null)} onTimeUpdate={e => {setDisplayTime(e.currentTarget.currentTime);if(intervalPlayback.current&&humanAnchor&&e.currentTarget.currentTime>=seconds(humanAnchor.endExclusive)){e.currentTarget.pause();intervalPlayback.current=false;}}} onPlay={() => setPlaying(true)} onPause={() => {setPlaying(false);intervalPlayback.current=false;}} onError={() => setDisplayFailed(true)} aria-label="Governed MP4 display derivative" data-display-sha256={current.display?.artifact.sha256} /> : <p role="status" className={styles.notice}>The governed MP4 could not be played. Retained source, index and receipt identities remain available.</p>}
        <div className={styles.transport}><button type="button" disabled={displayFailed} onClick={() => void togglePlayback()}>{playing ? "Pause display playback" : "Play display derivative"}</button><span className={styles.time}>Browser display position {displayTime.toFixed(3)} s · display duration {displayDuration === null ? "Unavailable" : `${displayDuration.toFixed(3)} s`} (display declarations)</span><button type="button" className={styles.button} disabled={displayFailed} onClick={locateDisplay}>Locate provisional index near display position</button></div>
        <label className={styles.timeline}>Display-only playback timeline<input aria-label="Display-only video timeline" type="range" min={0} max={displayDuration ?? 0} step="0.01" value={Math.min(displayTime, displayDuration ?? 0)} disabled={displayFailed || displayDuration === null} onChange={e => { const t = Number(e.target.value); setDisplayTime(t); if (video.current) video.current.currentTime = t; }} /></label>
      </div>
      {panelFocus && intervalActions && <div className={styles.focusSide}><button type="button" className={styles.dismiss} aria-label="Dismiss the selected interval" onClick={dismissCoverage}>Close interval ×</button>
        <IntervalInspectionPanel key={panelFocus.token} detail={detail} analyzers={analyzers} focus={panelFocus} pending={pending} actions={intervalActions}
          axis={{ evidenceId, kind: "video", extent: index.frameCount, streamIndex: index.streamIndex, navigationReceiptId: current.receipt.id, sampleRate: null, width: index.encoding.width, height: index.encoding.height }} /></div>}
      </div>
      {onSelectAnchor&&<section className={styles.selection} aria-label="Human video interval"><h3>Mark a display interval → add a finding</h3><div className={styles.controls}><label className={styles.field}>Display start seconds<input aria-label="Finding video start seconds" value={anchorStart} inputMode="decimal" onChange={e=>setAnchorStart(e.target.value)}/></label><button type="button" className={styles.button} onClick={()=>{video.current?.pause();setAnchorStart(displayTime.toFixed(6));}}>Mark display start here</button><label className={styles.field}>Display end seconds (exclusive)<input aria-label="Finding video end seconds" value={anchorEnd} inputMode="decimal" onChange={e=>setAnchorEnd(e.target.value)}/></label><button type="button" className={styles.button} onClick={()=>{video.current?.pause();setAnchorEnd(displayTime.toFixed(6));}}>Mark display end here</button><button type="button" className={styles.button} disabled={!humanAnchor||displayFailed} onClick={()=>void playMarked()}>Play marked display interval</button><button type="button" className={styles.button} disabled={!humanAnchor||pending} onClick={()=>{if(humanAnchor&&evidence)onSelectAnchor({source:{evidenceId,artifact:evidence.original},anchor:humanAnchor});}}>Add finding at video interval</button></div><p className={styles.note}>Human display-relative interval only. Bookmarks record the approximate browser clock to six decimal places. They do not select an exact decoded frame. Source PTS and provisional rows remain visible below; cite a separate existing F7.2 receipt only for its actual verified frames. No inspection is started.</p>{!humanAnchor&&(anchorStart||anchorEnd)&&<p role="status">Enter an increasing interval within the retained indexed span; no shortened or substituted interval is used.</p>}</section>}
      <details className={styles.provenance}><summary>Source stream {index.streamIndex} · {index.encoding.width} × {index.encoding.height} · declared codec {shown(index.encoding.codecName)} · source clock and declarations</summary><dl>{[["Source-first observed raw PTS", index.firstRawPts], ["Time base", `${exact(index.encoding.timeBase)} seconds / tick`], ["Observed indexed PTS span", `${exact(index.observedPtsSpan)} seconds`], ["Declared average frame rate", shown(index.encoding.avgFrameRate)], ["Declared r_frame_rate", shown(index.encoding.rFrameRate)], ["Declared frame count", shown(index.encoding.nbFrames)], ["Declared duration ticks", shown(index.encoding.durationTs)], ["Physical capture time", "UNKNOWN"]].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl><p>Stream declarations are retained observations, not independently verified capture duration or frame-count measurements. The observed index span does not include an independently measured final-frame duration.</p></details>
      <div className={styles.twoColumns}><div>
        <div className={styles.selectionHeading}><h3>Provisional source index</h3><span className={styles.note}>{index.frameCount} indexed observations · native identity UNVERIFIED</span></div>
        <div className={styles.controls}><label className={styles.field}>Source index row<input aria-label="Provisional source index ordinal" inputMode="numeric" value={selectedOrdinal} onChange={e => { if (/^\d+$/.test(e.target.value)) chooseRow(Number(e.target.value)); }} /></label><button type="button" className={styles.button} disabled={selectedOrdinal < 1} onClick={() => chooseRow(selectedOrdinal - 1)}>Previous index row</button><button type="button" className={styles.button} disabled={selectedOrdinal + 1 >= index.frameCount} onClick={() => chooseRow(selectedOrdinal + 1)}>Next index row</button></div>
        <div className={styles.tableScroll}><table className={styles.table} aria-label="Provisional source frame index"><thead><tr><th>Index row</th><th>Raw frame.pts</th><th>Source-relative seconds</th><th>Frame pkt_dts</th><th>Type / key</th></tr></thead><tbody>{index.frames.slice(page * PAGE, (page + 1) * PAGE).map(f => <tr key={f.indexOrdinal} aria-selected={f.indexOrdinal === selectedOrdinal}><th scope="row"><button type="button" className={styles.rowButton} aria-label={`Select provisional index row ${f.indexOrdinal}`} onClick={() => chooseRow(f.indexOrdinal)}>{f.indexOrdinal}</button></th><td>{shown(f.rawPts)}</td><td>{exact(f.relativeTime)}</td><td>{shown(f.pktDts)}</td><td>{f.pictureType} / {f.keyFrame ? "key" : "not key"}</td></tr>)}</tbody></table></div>
        <div className={styles.transport}><button type="button" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous index page</button><span className={styles.note}>Rows {page * PAGE}–{Math.min(index.frameCount - 1, (page + 1) * PAGE - 1)}</span><button type="button" disabled={(page + 1) * PAGE >= index.frameCount} onClick={() => setPage(p => p + 1)}>Next index page</button></div>
      </div><section aria-label="Provisional native inspection request" className={styles.selection}>
        <div className={styles.selectionHeading}><h3>Request a native frame window</h3></div>
        <p className={styles.note}>Requested index row and actual native selection are different authorities. F7.2 decodes continuously from source start without seeking and can refuse this request.</p>
        {row && <dl>{[["Provisional index row", row.indexOrdinal], ["Requested display position", requestedDisplayPosition === null ? "Not selected by browser clock" : `${requestedDisplayPosition.toFixed(3)} s · approximate display guidance`], ["Source-relative index time", `${exact(row.relativeTime)} s`], ["Presentation time", `${exact(row.presentationTime)} s`], ["Primary raw frame.pts", shown(row.rawPts)], ["Best-effort timestamp", shown(row.bestEffortTimestamp)], ["Frame pkt_dts", shown(row.pktDts)], ["Independently verified native ordinal", "UNKNOWN until F7.2"], ["Capture time", "UNKNOWN"]].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>}
        <label className={styles.field}>Contiguous frames to request (2–16)<input aria-label="Native inspection frame count" inputMode="numeric" value={count} onChange={e => setCount(e.target.value)} /></label>
        <button type="button" className={styles.button} disabled={!stagedPolicy || pending || !current.reportArtifact} onClick={stage}>Stage F7.2 native inspection window</button>
        {!stagedPolicy && <p className={styles.note}>This selection cannot be staged within the existing F7.2 limits: 2–16 contiguous frames, native requested ordinals 0–{VIDEO_INSPECTION_LIMITS.maxDecodedOrdinal}, and a complete indexed interval. No fallback selection is substituted.</p>}
        <p className={styles.note}>Staging changes the existing inspection form only. Review its requested interval and explicitly choose Inspect selected video window to run it.</p>
      </section></div>
      <section aria-label="Recorded native inspection coverage" className={styles.coverage}><strong>Inspected and uninspected coverage</strong><p className={styles.note}>The overview index and MP4 supply no native measurement coverage. Select one existing complete F7.2 receipt to review its verified interval.</p><label className={styles.field}>Recorded native interval<Select aria-label="Native inspection coverage receipt" value={selectedCoverageId} onChange={e => setCoverageReceipt(e.target.value)}><option value="">No native coverage receipt selected</option>{recorded.map(r => <option key={r.id} value={r.id}>{r.id.slice(0, 8)} · complete</option>)}</Select></label>{coverage?.report ? <><strong>Verified native ordinals {coverage.report.selection.actualFirstOrdinal}–{coverage.report.selection.actualLastOrdinal} · {coverage.report.coverage.observedFrameCount} frames</strong><span>Outside that interval: uninspected by this receipt. Other intervals require their own recorded inspection. Whole-video verification is not claimed.</span><span>Receipt <code>{coverage.receipt.id}</code> · <code>{coverage.receipt.receiptSha256}</code></span><button type="button" className={styles.button} onClick={() => onViewReceipt(coverage.receipt.id)}>Open recorded native inspection</button></> : <span>No verified native interval selected. Native frame identities remain UNKNOWN in this overview.</span>}{coverageError && <p role="alert" className={styles.error}>{coverageError}</p>}</section>
      <details className={styles.provenance}><summary>Exact navigation source, display, index and receipt provenance</summary><dl>{[["Original source SHA-256", evidence?.original.sha256], ["Navigation receipt", current.receipt.id], ["Receipt SHA-256", current.receipt.receiptSha256], ["MP4 display SHA-256", current.display?.artifact.sha256], ["Source index SHA-256", current.report.indexes.source.sha256], ["Source time base", `${exact(index.encoding.timeBase)} s / tick`], ["Declared source duration ticks", shown(index.encoding.durationTs)], ["Declared source frame count", shown(index.encoding.nbFrames)], ["Observed indexed span", `${exact(index.observedPtsSpan)} s · not complete capture duration`]].map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd className={styles.hash}>{value}</dd></Fragment>)}</dl><p>Declared frame count and duration are not independently verified capture measurements. No authenticity, manipulation, deleted-frame or capture-time inference follows from navigation.</p><pre>{JSON.stringify({ report: current.report, specification: current.specification, receipt: current.receipt }, null, 2)}</pre></details>
    </>}
    {!analyzer?.available && <p role="status" className={styles.notice}>Video navigation unavailable: {analyzer?.reason ?? "The connected native service does not advertise video-navigation/v1. No preparation is admitted."} Existing video inspection and historical receipts remain available.</p>}
    {evidence && evidence.original.byteLength > VIDEO_NAVIGATION_LIMITS.maxInputBytes && <p role="status" className={styles.notice}>This navigation instrument accepts originals up to 128 MiB. The acquired original remains preserved.</p>}
  </section>;
}
