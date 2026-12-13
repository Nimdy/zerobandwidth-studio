"use client";
import { Fragment, useRef, useState } from "react";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { CoverageFocus, CoverageTarget } from "@/lib/forensics/investigation-guide";
import { coverageFor } from "@/lib/forensics/investigation-map";
import { checkInspectionWindow, intervalInspections, planIntervalInspection, unmeasuredWithin, type IntervalAxis, type IntervalInspectionRecord } from "@/lib/forensics/interval-inspection";
import { toolInputLimit } from "./analyst-tools";
import styles from "./interval-inspection-panel.module.css";

/** Workspace owners the panel calls. inspect is the existing admission; nothing else here writes. */
export interface IntervalInspectionActions {
  inspect: (analyzerId: string, parameters: Record<string, unknown>) => Promise<void>;
  cancel: (attemptId: string) => Promise<unknown>;
  openReceipt: (receiptId: string) => void;
  /** Opens the instrument's own viewer of a sealed result (frame previews, channel measurements). */
  review: (receiptId: string) => void;
  focus: (target: CoverageTarget) => void;
  /** Opens the existing finding drawer citing this receipt at its recorded scope. */
  cite: (receiptId: string, findingIds: readonly string[]) => void;
  report: () => void;
}
const n = (v: number) => v.toLocaleString("en-US");
// A one-position window is named as that position: F7.4 measures a single frame.
const many = (v: number, unit: string) => `${n(v)} ${v === 1 ? unit.replace(/s$/, "") : unit}`;
const rangeOf = (word: string, a: number, b: number) => a === b ? `${word.replace(/s$/, "")} ${n(a)}` : `${word} ${n(a)}–${n(b)}`;
const PHASE: Record<IntervalInspectionRecord["phase"], string> = { active: "Queued or running", complete: "Measured", failed: "Failed · nothing measured", unsupported: "Refused · unsupported" };
const intersects = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start <= b.end && b.start <= a.end;

/** The selected interval, the instrument that can measure it, one bounded window and the explicit Inspect action,
 * then every inspection of this stream with its sealed result. Selecting an interval never starts anything.
 * Mount it keyed by the focus token: each selection starts from its own proposal. */
export function IntervalInspectionPanel({ detail, analyzers, focus, axis, pending, actions }: { detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; focus: CoverageFocus; axis: IntervalAxis; pending: boolean; actions: IntervalInspectionActions }) {
  const kind = axis.kind, selection = { start: focus.start, end: focus.end };
  const earlyId = kind === "video" ? "video-inspection" : "audio-inspection", tool = analyzers.find(a => a.id === earlyId), lateTool = analyzers.find(a => a.id === (kind === "audio" ? "audio-window-inspection" : "video-window-inspection"));
  const plan = planIntervalInspection({ detail, axis, selection, tool, inputLimit: toolInputLimit(earlyId, analyzers), lateTool, lateInputLimit: lateTool ? toolInputLimit(lateTool.id, analyzers) : undefined });
  const coverage = coverageFor(detail, axis.evidenceId), evidence = detail.evidence.find(e => e.id === axis.evidenceId);
  const navigation = detail.receipts.find(r => r.id === axis.navigationReceiptId);
  const [mode, setMode] = useState<"inspect" | "review">(focus.basis === "unexamined" ? "inspect" : "review");
  const [start, setStart] = useState(String(plan.proposal?.start ?? "")), [count, setCount] = useState(String(plan.proposal?.count ?? ""));
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState(""), inFlight = useRef(false);
  const check = checkInspectionWindow(plan, coverage, start, count);
  // The window, not the selection, decides the instrument: F10.1 inside its decoded prefix and F10.2 beyond it; F7.2 to ordinal 8,191 and F7.4 beyond.
  const instrument = check.ok ? check.instrument : plan.instruments.find(c => c.analyzerId === plan.analyzerId) ?? null, analyzerId = instrument?.analyzerId ?? plan.analyzerId;
  const blocked = instrument ? instrument.blocked : plan.blocked, windowed = analyzerId === "audio-window-inspection", lateVideo = analyzerId === "video-window-inspection";
  const records = intervalInspections(detail, axis.evidenceId, kind).filter(r => !!r.requested && r.requested.streamIndex === axis.streamIndex && (r.phase === "active" || intersects(r.requested, selection) || (!!r.measured && intersects(r.measured, selection))));
  const remaining = unmeasuredWithin(coverage, selection), length = selection.end - selection.start + 1, measuredHere = length - remaining.reduce((s, g) => s + g.end - g.start + 1, 0);
  const unitWord = kind === "video" ? "ordinals" : "samples", unit = plan.unit, position = kind === "video" ? "ordinal" : "sample";
  const disabled = !!plan.refusal || !!blocked || !check.ok || pending || busy;

  async function inspect() {
    if (inFlight.current || disabled || !check.ok) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      await actions.inspect(analyzerId, check.parameters);
      setMessage(`One ${check.instrument.method} inspection of ${rangeOf(unitWord, check.start, check.end)} was admitted through the existing worker. Its state, cancellation and sealed receipt appear below and in History. Coverage changes only when a completed receipt records its measured ${unit}.`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { inFlight.current = false; setBusy(false); }
  }
  function stageWindow(next: { start: number; count: number } | null) { if (next) { setStart(String(next.start)); setCount(String(next.count)); setMode("inspect"); } }
  const domain = check.ok ? { start: Math.min(selection.start, check.start), end: Math.max(selection.end, check.end) } : selection, span = domain.end - domain.start + 1;
  const x = (p: number) => (p - domain.start) / span * 1000, w = (a: number, b: number) => Math.max(3, (b - a + 1) / span * 1000);
  const measured = (coverage?.tracks.filter(t => t.id === "measured").flatMap(t => t.intervals) ?? []).filter(i => intersects(i, domain));
  const basis = focus.basis === "unexamined" ? "Unexamined interval" : focus.basis === "measured" ? `Measured window · ${focus.analyzerId} receipt ${focus.sourceReceiptId?.slice(0, 8)}` : focus.basis === "listening" ? "Retained listening window · not a measurement" : "Navigation span · not a measurement";

  return <section className={styles.panel} aria-label="Interval inspection" data-interval-start={selection.start} data-interval-end={selection.end} data-stream-index={axis.streamIndex} data-evidence-id={axis.evidenceId}>
    <header className={styles.head}><span className={styles.eyebrow}>SELECTED INTERVAL</span><strong>{basis}</strong>
      <span className={styles.range}>{rangeOf(kind === "video" ? "Ordinals" : "Samples", selection.start, selection.end)} · {many(length, unit)} · stream {axis.streamIndex}</span></header>
    <ul className={styles.layers} aria-label="What this interval is">
      <li data-layer="indexed"><strong>{kind === "video" ? "Indexed" : "Decoded"}</strong><span>{n(axis.extent)} {unit} · receipt {axis.navigationReceiptId.slice(0, 8)}</span></li>
      <li data-layer="preview"><strong>Playable preview</strong><span>{kind === "video" ? "Governed MP4 display derivative" : "Governed retained WAVE"} · not measured</span></li>
      <li data-layer="measured" data-measured={measuredHere}><strong>Measured here</strong><span>{n(measuredHere)} of {n(length)} {unit}</span></li>
    </ul>
    <svg className={styles.strip} viewBox="0 0 1000 22" preserveAspectRatio="none" role="img" aria-label={`Selected ${unitWord} ${n(selection.start)}–${n(selection.end)}: ${n(measuredHere)} measured, ${n(length - measuredHere)} unexamined${check.ok ? `; proposed window ${n(check.start)}–${n(check.end)}` : ""}`}>
      <rect x={x(selection.start)} y="5" width={w(selection.start, selection.end)} height="12" className={styles.stripSelection} />
      {measured.map(i => <rect key={`${i.receiptId}-${i.start}`} x={x(Math.max(i.start, domain.start))} y="5" width={w(Math.max(i.start, domain.start), Math.min(i.end, domain.end))} height="12" className={styles.stripMeasured}><title>{i.label}</title></rect>)}
      {records.filter(r => r.phase === "active" && r.requested).map(r => <rect key={r.attempt.id} x={x(Math.max(r.requested!.start, domain.start))} y="5" width={w(Math.max(r.requested!.start, domain.start), Math.min(r.requested!.end, domain.end))} height="12" className={styles.stripActive}><title>Requested {r.requested!.start}–{r.requested!.end} · {r.attempt.status} · not measured</title></rect>)}
      {mode === "inspect" && check.ok && <rect x={x(check.start)} y="2" width={w(check.start, check.end)} height="18" className={styles.stripWindow}><title>Proposed window {check.start}–{check.end}</title></rect>}
    </svg>
    <p className={styles.note}>{kind === "video" ? `The viewer shows the governed MP4 display derivative and its provisional FFprobe index. Neither measures frames; only a sealed ${plan.instruments.length > 1 ? "F7.2 or F7.4" : "F7.2"} receipt does, and it verifies its own decoder-output ordinals.` : `Playback is the governed retained WAVE and the envelope is an overview. Neither is an inspection; only a sealed ${plan.instruments.length > 1 ? "F10.1 or F10.2" : "F10.1"} receipt measures samples.`}</p>

    {plan.refusal ? <div className={styles.refusal} role="status" aria-label="Inspection unavailable for this interval"><strong>No offered instrument can inspect this interval</strong><p>{plan.refusal}</p></div>
      : mode === "review" ? <div className={styles.reviewBar}><span>{remaining.length ? `${n(length - measuredHere)} ${unit} of this span remain unexamined.` : `Every ${position} of this span is measured.`}</span><button type="button" className={styles.button} onClick={() => stageWindow(plan.proposal)}>{remaining.length ? "Prepare an inspection of the next unexamined window" : "Prepare a repeat inspection here"}</button></div>
      : <div className={styles.inspect} aria-label={`Inspect with ${instrument?.method ?? plan.method}`} data-inspection-instrument={analyzerId}>
        <div className={styles.instrument}><span className={styles.eyebrow}>INSPECT WITH</span><strong>{instrument?.label ?? plan.label}</strong><small>{instrument?.method ?? plan.method}{instrument?.revision ? ` · revision ${instrument.revision}` : ""} · {n((instrument ?? plan).minCount)}–{n((instrument ?? plan).maxCount)} contiguous {unit} · ends ≤ {n(Math.min(axis.extent - 1, (instrument?.reach ?? plan.reach!).last))}</small>
          {plan.instruments.length > 1 && <small className={styles.routing} aria-label="Instrument by window">{plan.instruments.map((c, i) => `${c.method.split(" · ")[0]} ${i ? `beyond ${position} ${n(plan.instruments[i - 1].reach.last)}` : `for windows ending ≤ ${n(c.reach.last)}`}`).join(" · ")}. The window you enter decides; nothing is split or moved.</small>}
          {windowed && <small className={styles.routing} aria-label="F10.2 limitations">PCM RIFF/WAVE only (s16, s24, s32). The whole stream is decoded twice from source start, never seeked: a census records every native frame and the SHA-256 of all decoded PCM, then only the covering frames are extracted and proven equal to the census. Other codecs are refused with their reason.</small>}
          {lateVideo && <small className={styles.routing} aria-label="F7.4 limitations">H.264, HEVC, VP9, FFV1 and MPEG-4 Part 2 in MP4/QuickTime, Matroska/WebM or AVI, at most 4 MP per frame. The stream is decoded from source start, never seeked: a census logs every frame up to the window end, FFprobe enumerates the same frames independently, and a second decode must reproduce the census before the window's frames are retained and checked against it. Larger decoded prefixes, other codecs and geometry changes are refused with their reason.</small>}</div>
        <div className={styles.fields}>
          <label className={styles.field}>First {position}<input aria-label={`Inspection window first ${position}`} inputMode="numeric" value={start} disabled={busy} onChange={e => setStart(e.target.value)} /></label>
          <label className={styles.field}>{kind === "video" ? "Frames" : "Sample frames"}<input aria-label={`Inspection window ${unit}`} inputMode="numeric" value={count} disabled={busy} onChange={e => setCount(e.target.value)} /></label>
          {plan.proposal && <button type="button" className={styles.linkButton} disabled={busy} onClick={() => stageWindow(plan.proposal)}>{remaining.length ? "Next unexamined window" : "Reset to proposal"}</button>}
        </div>
        {check.ok ? <p className={styles.request} aria-label="Requested inspection window">Requests {check.count === 1 ? position : unitWord} <strong>{check.count === 1 ? n(check.start) : `${n(check.start)}–${n(check.end)}`}</strong> · {many(check.count, unit)} on stream {axis.streamIndex}{check.alreadyMeasured ? ` · ${n(check.alreadyMeasured)} already measured (counted once)` : " · all unexamined"}{check.outsideSelection ? " · extends outside the selected interval" : ""}</p>
          : <p role="alert" className={styles.problem}>{check.reason}</p>}
        <button type="button" className={styles.primary} disabled={disabled} onClick={() => void inspect()} data-inspection-analyzer={analyzerId} data-inspection-parameters={check.ok ? JSON.stringify(check.parameters) : undefined}>{busy ? "Admitting inspection…" : "Inspect selected interval"}</button>
        {blocked ? <p role="status" className={styles.problem}>{blocked}</p> : <p className={styles.note}>Submits one {instrument?.method ?? plan.method} inspection through the existing worker with these exact parameters. {kind === "video" ? lateVideo ? "It decodes from source start three times without seeking and" : "It decodes from source start without seeking and" : windowed ? "It decodes the whole stream from source start twice without seeking and" : "It decodes a complete prefix from source start and"} can refuse; nothing is shortened or substituted.</p>}
      </div>}
    {error && <p role="alert" className={styles.problem}>{error}</p>}{message && <p role="status" className={styles.message}>{message}</p>}

    <section aria-label="Inspections of this interval" className={styles.records}><span className={styles.eyebrow}>INSPECTIONS OF THIS INTERVAL · {records.length}</span>
      {!records.length && <p className={styles.note}>None recorded on stream {axis.streamIndex}. Everything here not drawn as measured is unexamined by any recorded instrument.</p>}
      <ol>{records.slice(0, 6).map(r => <InspectionRecord key={r.attempt.id} record={r} kind={kind} axis={axis} actions={actions} pending={pending || busy} evidence={evidence} navigationSha256={navigation?.receiptSha256 ?? null} remaining={remaining} selection={selection} />)}</ol>
      {records.length > 6 && <p className={styles.note}>{records.length - 6} older inspections are listed in History.</p>}
    </section>
  </section>;
}

function InspectionRecord({ record: r, kind, axis, actions, pending, evidence, navigationSha256, remaining, selection }: { record: IntervalInspectionRecord; kind: "video" | "audio"; axis: IntervalAxis; actions: IntervalInspectionActions; pending: boolean; evidence: ForensicCaseView["evidence"][number] | undefined; navigationSha256: string | null; remaining: { start: number; end: number }[]; selection: { start: number; end: number } }) {
  const unitWord = kind === "video" ? "ordinals" : "samples", receipt = r.receipt, m = r.measured;
  const unknowns = receipt?.findings.filter(f => f.kind === "unknown").map(f => f.name) ?? [];
  const rows: [string, string][] = [
    ["Original bytes", evidence ? `${evidence.originalFilename} · SHA-256 ${evidence.original.sha256} · ${n(evidence.original.byteLength)} bytes` : "Unavailable"],
    ["Coordinate system", `Navigation receipt ${axis.navigationReceiptId}${navigationSha256 ? ` · SHA-256 ${navigationSha256}` : ""} · stream ${axis.streamIndex} · ${n(axis.extent)} positions. Used to propose the window; the inspection receipt records its own decoder-output coordinates.`],
    ["Requested (frozen specification)", r.requested ? `${unitWord} ${r.requested.start}–${r.requested.end} · ${r.requested.count} · stream ${r.requested.streamIndex} · experiment ${r.experimentId} · spec SHA-256 ${r.specSha256}` : "Not recorded in a recognised form"],
    ["Measured (sealed receipt)", m ? `${unitWord} ${m.start}–${m.end} · ${m.count} · finding ${m.findingId}${m.streamIndex === null ? "" : ` · stream ${m.streamIndex}`}` : r.phase === "active" ? "Nothing yet: not measured until a completed receipt is sealed" : "Nothing: this attempt added no coverage"],
    ["Analyzer and environment", receipt ? `${receipt.analyzer.id}/${receipt.analyzer.version} · implementation ${receipt.analyzer.implementationSha256} · environment ${receipt.environmentSha256}` : `${r.analyzerId}/${r.analyzerVersion} · pinned at admission`],
    ["Job", `Attempt ${r.attempt.id} · ${r.attempt.status} · job ${r.attempt.jobId}`],
    ["Sealed receipt", receipt ? `${receipt.id} · SHA-256 ${receipt.receiptSha256} · ${receipt.completion} · ${receipt.findings.length} findings · sealed ${receipt.sealedAt}` : "Not sealed yet"],
    ["Still UNKNOWN", [...unknowns, `${selection.start === selection.end ? "this position" : "positions"} of the selected interval outside measured windows: ${remaining.length ? remaining.slice(0, 4).map(g => `${g.start}–${g.end}`).join(", ") + (remaining.length > 4 ? ` +${remaining.length - 4} more` : "") : "none"}`, "authenticity, manipulation, origin and capture time are not assessed"].join(" · ")],
  ];
  return <li className={styles.record} data-phase={r.phase} data-attempt-id={r.attempt.id} data-receipt-id={receipt?.id}>
    <div className={styles.recordHead}><span className={styles.phase} data-phase={r.phase}>{PHASE[r.phase]}</span>
      <strong>{m ? `Measured ${rangeOf(unitWord, m.start, m.end)} · ${n(m.count)}` : r.requested ? `Requested ${rangeOf(unitWord, r.requested.start, r.requested.end)}` : "Requested window not recorded"}</strong>
      <small>{r.analyzerId} · {receipt ? `receipt ${receipt.id.slice(0, 8)}` : `attempt ${r.attempt.id.slice(0, 8)} · ${r.attempt.status}`}</small></div>
    {m && r.requested && (m.start !== r.requested.start || m.count !== r.requested.count) && <p className={styles.problem}>The receipt records a different window from the one requested. Coverage follows the receipt.</p>}
    {r.phase === "failed" || r.phase === "unsupported" ? <p className={styles.failure}><strong>Why this {r.phase === "unsupported" ? "was refused" : "failed"}:</strong> {(r.failure?.detail ?? (r.failure?.code ? `recorded code ${r.failure.code}` : "the receipt records no application-authored reason")).replace(/\.+$/, "")}. Coverage is unchanged.</p> : null}
    <div className={styles.recordActions}>
      {r.phase === "active" && <button type="button" className={styles.button} disabled={pending} onClick={() => void actions.cancel(r.attempt.id).catch(() => undefined)}>Stop inspection</button>}
      {receipt && <button type="button" className={styles.button} onClick={() => actions.openReceipt(receipt.id)}>Open sealed receipt</button>}
      {receipt && m && <button type="button" className={styles.button} onClick={() => actions.review(receipt.id)}>Review measured {kind === "video" ? "frames" : "samples"}</button>}
      {receipt && m && m.end < axis.extent && (m.streamIndex === null || m.streamIndex === axis.streamIndex) && <button type="button" className={styles.button} onClick={() => actions.focus({ evidenceId: axis.evidenceId, kind, start: m.start, end: m.end, streamIndex: axis.streamIndex, navigationReceiptId: axis.navigationReceiptId, sourceReceiptId: receipt.id, analyzerId: receipt.analyzer.id, basis: "measured" })}>Show measured interval here</button>}
      {receipt && m && <button type="button" className={styles.button} disabled={pending} onClick={() => actions.cite(receipt.id, [m.findingId])}>Record a finding citing this receipt</button>}
      {receipt && <button type="button" className={styles.linkButton} onClick={actions.report}>Add to a report →</button>}
    </div>
    <details className={styles.provenance}><summary>Exact records behind this inspection</summary><dl>{rows.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>
      {receipt && receipt.limitations.length > 0 && <><strong>Recorded limitations</strong><ul>{receipt.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul></>}</details>
  </li>;
}
