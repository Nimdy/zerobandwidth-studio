"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import type { ArtifactRef } from "@/lib/forensics/contracts";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { ForensicAnalyzerStatus } from "@/lib/forensics/analyzer-registry";
import { AUDIO_WINDOW_LIMITATIONS, AUDIO_WINDOW_LIMITS, AUDIO_WINDOW_METHOD, AUDIO_WINDOW_POLICY, parseAudioWindowParameters, type AudioWindowRational, type AudioWindowReport } from "@/lib/forensics/audio-window-types";
import type { AudioWindowView } from "@/lib/forensics/audio-window-view-types";
import styles from "./audio-inspection-workbench.module.css";
import { unreportedReceiptStatus } from "@/lib/forensics/recorded-outcome";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const n = (v: number) => v.toLocaleString("en-US");
const show = (value: unknown): string => value === null || value === undefined ? "Unavailable" : typeof value === "object" ? JSON.stringify(value) : String(value);
const fraction = (v: AudioWindowRational | null | undefined) => v ? `${v.numerator}/${v.denominator}` : "Unavailable";
const seconds = (v: AudioWindowRational) => `${(Number(v.numerator) / Number(v.denominator)).toFixed(6)} s (${fraction(v)})`;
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
/** The only media URL this instrument plays is its own receipt's governed WAV of the selected PCM. */
export function audioWindowPreviewUrl(view: AudioWindowView): string | null {
  const { report, preview, receipt } = view;
  if (!report || !preview || receipt.completion !== "complete" || !uuid.test(receipt.caseId) || !uuid.test(receipt.id) || !uuid.test(preview.artifact.id)
      || preview.artifact.role !== "display-proxy" || preview.artifact.storage !== "derived" || !receipt.outputs.some(a => sameArtifact(a, preview.artifact))
      || preview.artifact.sha256 !== report.preview.sha256 || preview.artifact.byteLength !== report.preview.byteLength || report.preview.dataSha256 !== report.retained.selectedRaw.sha256
      || report.preview.displayOnly !== true) return null;
  const expected = `/api/forensics/artifacts/${preview.artifact.id}?caseId=${receipt.caseId}&display=audio-window&receiptId=${receipt.id}`;
  return preview.url === expected ? expected : null;
}
/** Check the server-recomputed view against this case, source and receipt before rendering. Arithmetic stays on the server. */
export function validateAudioWindowView(view: AudioWindowView, caseId: string, receiptId: string, evidenceId?: string): AudioWindowView {
  const s = view.specification, r = view.receipt;
  if (view.schema !== "forensic-audio-window-view/v1" || r.id !== receiptId || r.caseId !== caseId || view.evidence.caseId !== caseId || evidenceId && view.evidence.id !== evidenceId
      || r.analyzer.id !== "audio-window-inspection" || s.analyzer.id !== "audio-window-inspection" || !same(s.analyzer, r.analyzer) || s.id !== r.experimentId || s.specSha256 !== r.specSha256
      || s.resources.gpu !== false || s.inputs.length !== 1 || s.inputs[0].evidenceId !== view.evidence.id || !sameArtifact(s.inputs[0].artifact, view.evidence.original)
      || r.inputs.length !== 1 || !sameArtifact(r.inputs[0], view.evidence.original))
    throw new Error("The audio window inspection differs from this case, acquired source, specification or receipt.");
  const policy = parseAudioWindowParameters(s.parameters), report = view.report;
  if (report) {
    if (r.completion !== "complete" || report.method !== AUDIO_WINDOW_METHOD || !same(report.policy, policy) || !same(report.input, { evidenceId: view.evidence.id, sha256: view.evidence.original.sha256, byteLength: view.evidence.original.byteLength })
        || report.coverage.actualStartSample !== policy.startSample || report.coverage.actualSampleCount !== policy.sampleCount || !sha.test(report.census.decodedPcmSha256)
        || !view.reportArtifact || view.reportArtifact.role !== "analysis-report" || !r.outputs.some(a => sameArtifact(a, view.reportArtifact)) || !audioWindowPreviewUrl(view)
        || !view.nativeArtifacts || [["covering", report.retained.coveringRaw], ["selected", report.retained.selectedRaw]].some(([key, retained]) => {
          const a = view.nativeArtifacts![key as "covering" | "selected"], ref = retained as AudioWindowReport["retained"]["selectedRaw"];
          return a.role !== "native-decoded" || a.sha256 !== ref.sha256 || a.byteLength !== ref.byteLength || !r.outputs.some(o => sameArtifact(o, a));
        }))
      throw new Error("The recorded window, census, governed WAV or sealed report were substituted.");
  } else if (r.completion === "complete" || view.reportArtifact || view.preview || view.nativeArtifacts) throw new Error("A failed audio window inspection cannot supply validated measurements or playback.");
  return view;
}
async function loadWindow(caseId: string, receiptId: string, signal: AbortSignal, evidenceId?: string): Promise<AudioWindowView> {
  return validateAudioWindowView(await response<AudioWindowView>(await fetch(`/api/forensics/audio-window/${receiptId}?caseId=${caseId}`, { cache: "no-store", signal })), caseId, receiptId, evidenceId);
}
function Details({ label, value }: { label: string; value: unknown }) { return <details className={styles.details}><summary>{label}</summary><pre>{JSON.stringify(value, null, 2)}</pre></details>; }
function Facts({ label, rows }: { label: string; rows: [string, unknown][] }) { return <dl className={styles.facts} aria-label={label}>{rows.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{show(v)}</dd></Fragment>)}</dl>; }

/** The sealed reason: the analyzer's own refusal code and sentence, or the worker's recorded detail. An unexpected
 * analyzer failure shows its code only, so exception text is never presented as a reason. */
function refusalReason(view: AudioWindowView): string {
  const execution = view.receipt.execution as { detail?: unknown; service?: { error?: { code?: unknown; message?: unknown } | null } };
  const error = execution.service?.error;
  if (error && typeof error.code === "string") return error.code !== "analyzer-failed" && typeof error.message === "string" ? `${error.code}: ${error.message}` : `Recorded code ${error.code}.`;
  return typeof execution.detail === "string" ? execution.detail : view.receipt.limitations[0] ?? "The receipt records no application-authored reason.";
}
export function AudioWindowReportPanel({ view }: { view: AudioWindowView }) {
  const report = view.report, [channel, setChannel] = useState(0), [tab, setTab] = useState<"channels" | "frames" | "glass">("channels"), [failed, setFailed] = useState(false);
  if (!report) return <div className={styles.notice} aria-label="Audio window inspection failed"><strong>Inspection failed / refused · no measurement recorded</strong>
    <p aria-label="Recorded refusal reason">{refusalReason(view)}</p>
    <p>The original and the attempt's diagnostics remain preserved. Nothing was measured, so coverage is unchanged. A refusal does not establish editing or authenticity.</p>
    <Details label="Preserved failure and execution diagnostics" value={{ execution: view.receipt.execution, findings: view.receipt.findings, limitations: view.receipt.limitations }} /></div>;
  const c = report.coverage, native = report.native, census = report.census, nav = view.navigation, url = audioWindowPreviewUrl(view);
  const chosen = report.channels.find(v => v.channelIndex === channel) ?? report.channels[0], endExclusive = c.actualStartSample + c.actualSampleCount;
  return <section aria-label="Recorded exact late audio window">
    <div className={styles.coverage} aria-label="Audio window sample coverage" data-measured-start={c.actualStartSample} data-measured-count={c.actualSampleCount}>
      <strong>Stream {report.policy.streamIndex} · measured sample frames [{n(c.actualStartSample)}, {n(endExclusive)}) · {n(c.actualSampleCount)} per channel</strong>
      <span>Requested start/count {n(c.requestedStartSample)} / {n(c.requestedSampleCount)} · {c.requestedStartSample === c.actualStartSample && c.requestedSampleCount === c.actualSampleCount ? "measured exactly as requested" : "differs from the request"}</span>
      <span>Occupied sample time {seconds(report.timing.occupiedStartSeconds)} for {seconds(report.timing.occupiedDurationSeconds)} · not source PTS · capture time UNKNOWN</span>
      <span>Covering native frames {n(c.coveringFirstFrame)}–{n(c.coveringLastFrame)} start at sample {n(c.coveringFirstSample)}; the window begins {n(c.offsetInCovering)} sample{c.offsetInCovering === 1 ? "" : "s"} into them</span>
      <span>Outside the window: uninspected · no seek · whole stream decoded twice</span></div>
    <div className={styles.domain} aria-label="Whole-stream census and exactness">
      <div><span>Decoded sample frames (census)</span><strong>{n(census.decodedSampleFrames)}</strong><small>{n(census.nativeFrameCount)} native frames · decoder time base {fraction(census.decoderTimeBase)}</small></div>
      <div><span>SHA-256 of all decoded PCM</span><strong><code>{census.decodedPcmSha256}</code></strong><small>From the census; no samples outside the window are retained</small></div>
      <div><span>Navigation cross-check</span><strong>{nav ? nav.decodedSampleFramesAgree && nav.pcmSha256Agrees ? "Agrees" : "Differs" : "No navigation receipt"}</strong>
        <small>{nav ? `Receipt ${nav.receiptId.slice(0, 8)} · ${n(nav.decodedSampleFrames)} frames (${nav.decodedSampleFramesAgree ? "same" : "different"}) · PCM SHA-256 ${nav.pcmSha256Agrees ? "same" : "different"}` : "Run audio navigation to compare its whole-stream decode with this census"}</small></div>
      <div><span>Declared container / codec</span><strong>{show(report.declarations.containerFormat)} / {show(report.declarations.codecName)}</strong><small>Declarations; not verified acquisition facts</small></div>
      <div><span>Observed native → retained</span><strong>{native.sourcePcmCodec} → {native.nativeSampleFormat} · {native.scalarBits}-bit carrier</strong><small>{n(native.sampleRate)} Hz · {native.channelCount} channel(s) · layout {native.channelLayout ?? "undeclared"}</small></div>
    </div>
    <section className={styles.playback} aria-label="Governed selected-audio playback" data-selected-native-sha256={report.retained.selectedRaw.sha256} data-display-sha256={report.preview.sha256}>
      <div><h3>Listen to the measured window</h3><p>Governed WAV wrapper, byte-identical to the selected PCM · no normalization or conversion</p></div>
      {url && !failed ? <audio key={view.receipt.id} aria-label="Governed audio window display" controls preload="none" src={url} onError={() => setFailed(true)} /> : <p role="status" className={styles.warning}>Browser playback unavailable for this governed WAV. Measurements, identities and export remain available; no fallback conversion is requested.</p>}
      <small>Selected PCM SHA-256 <code>{report.retained.selectedRaw.sha256}</code><br />WAV SHA-256 <code>{report.preview.sha256}</code></small>
    </section>
    <div className={styles.sectionControls}>{[["channels", "Channel measurements"], ["frames", "Covering frames / selection map"], ["glass", "Glass box · exact provenance"]].map(([id, label]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id as typeof tab)}>{label}</button>)}</div>
    {tab === "channels" ? <>
      <div className={styles.tableScroll}><table className={styles.table} aria-label="Exact per-channel audio window measurements"><caption>Normalized native amplitude v=q/D · exact fractions authoritative; RMS is approximate</caption><thead><tr><th>Native channel</th><th>N</th><th>Digital-zero fraction</th><th>Peak magnitude</th><th>Mean amplitude</th><th>Mean square</th><th>RMS ≈</th><th>Maximum adjacent step</th></tr></thead>
        <tbody>{report.channels.map(v => <tr key={v.channelIndex} data-audio-channel={v.channelIndex}><th scope="row">{v.channelIndex}</th><td>{n(v.sampleCount)}</td><td>{fraction(v.zeroFraction)}</td><td>{fraction(v.peakExact)}</td><td>{fraction(v.meanExact)}</td><td>{fraction(v.meanSquareExact)}</td><td>≈ {v.rmsApprox}</td><td>{fraction(v.maximumStep.maximumExact)}</td></tr>)}</tbody></table></div>
      <label className={styles.channelChoice}>Inspect native channel<Select aria-label="Selected audio window channel" size="md" value={String(chosen.channelIndex)} onChange={e => setChannel(Number(e.target.value))}>{report.channels.map(v => <option key={v.channelIndex} value={v.channelIndex}>{v.channelIndex} · speaker label UNKNOWN</option>)}</Select></label>
      <Facts label="Selected channel exact integer totals" rows={[["Scale denominator D", chosen.scaleDenominator], ["Signed minimum q", chosen.minimumQ], ["Signed maximum q", chosen.maximumQ], ["Exact sum(q)", chosen.sumQ], ["Exact sum(q²)", chosen.sumSquaresQ], ["Digital-zero count", chosen.zeroCount], ["Integer endpoint codes (min / max)", `${chosen.digitalLimits.integerMinimumCodeCount} / ${chosen.digitalLimits.integerMaximumCodeCount}`], ["Zero runs / longest", `${chosen.zeroRuns.count} / ${chosen.zeroRuns.longestSampleCount}`], ["Maximum-step occurrences / pairs", `${chosen.maximumStep.occurrenceCount} / ${chosen.maximumStep.pairCount}`]]} />
      <p className={styles.note}>Maximum-step locations (absolute decoder-output sample ordinals): {chosen.maximumStep.firstLocations.slice(0, 8).map(l => `${n(l.fromSampleOrdinal)}→${n(l.toSampleOrdinal)}`).join(", ") || "none"}{chosen.maximumStep.locationsTruncated ? " · truncated to the first 32 in the report" : ""}. Cause UNKNOWN; no threshold or editing interpretation. Endpoint codes do not establish clipping.</p>
    </> : tab === "frames" ? <>
      <div className={styles.tableScroll}><table className={styles.table} aria-label="Covering native frames"><thead><tr><th>Native frame ordinal</th><th>First sample ordinal</th><th>Samples</th><th>Adler-32 (census = extraction)</th><th>Decoder PTS</th><th>Covering bytes</th></tr></thead>
        <tbody>{report.frames.slice(0, 64).map(f => <tr key={f.frameOrdinal} data-audio-frame-ordinal={f.frameOrdinal}><th scope="row">{n(f.frameOrdinal)}</th><td>{n(f.firstSampleOrdinal)}</td><td>{n(f.sampleCount)}</td><td>{f.nativeChecksum}</td><td>{show(f.pts)}</td><td>{n(f.coveringByteOffset)} + {n(f.coveringByteLength)}</td></tr>)}</tbody></table></div>
      <p className={styles.note}>{report.frames.length > 64 ? `First 64 of ${n(report.frames.length)} covering frames shown; the full list is in report.json. ` : ""}Each extracted frame was proven equal to the census frame of the same ordinal by sample count, order and checksum. Adler-32 checks execution consistency; retained bytes are identified by SHA-256.</p>
      <Details label="Exact selection map: where each selected sample comes from" value={report.selectionMap} />
    </> : <>
      <Facts label="Exact identities" rows={[["Original SHA-256", view.evidence.original.sha256], ["Receipt SHA-256", view.receipt.receiptSha256], ["Specification SHA-256", view.specification.specSha256], ["Implementation SHA-256", view.receipt.analyzer.implementationSha256], ["Environment SHA-256", view.receipt.environmentSha256], ["Method source SHA-256", report.methodSourceSha256], ["Report SHA-256", view.reportArtifact?.sha256], ["Covering PCM SHA-256", report.retained.coveringRaw.sha256], ["FFmpeg / FFprobe SHA-256", `${report.decoder.ffmpegSha256} / ${report.decoder.ffprobeSha256}`]]} />
      <Details label="Strategy: two decodes from source start, no seek" value={report.strategy} />
      <Details label="Retained observations (header, census log, digest, extraction log, PCM)" value={report.retained} />
      <Details label="Executed commands" value={(view.receipt.execution.service as { commands?: unknown } | undefined)?.commands ?? null} />
      <Details label="Frozen specification and sealed receipt" value={{ specification: view.specification, receipt: view.receipt }} />
    </>}
    <details className={styles.details}><summary>Scientific limitations and UNKNOWN claims</summary><strong>{report.scientificStatus}</strong>{report.limitations.map((v, i) => <p key={i}>{v}</p>)}<p>{Object.keys(report.inferences).join(", ")}: UNKNOWN.</p></details>
  </section>;
}

export interface AudioWindowWorkbenchProps {
  detail: ForensicCaseView; analyzers: readonly ForensicAnalyzerStatus[]; evidenceId: string; refresh: () => Promise<void>; onViewReceipt: (id: string) => void;
  onRunInspection?: (analyzerId: string, parameters: Record<string, unknown>) => Promise<void>; pending?: boolean; onSelectReceipt?: (id: string) => void; selectedReceiptId?: string;
}
export function AudioWindowWorkbench({ detail, analyzers, evidenceId, refresh, onViewReceipt, onRunInspection, pending = false, onSelectReceipt, selectedReceiptId }: AudioWindowWorkbenchProps) {
  const [stream, setStream] = useState(String(AUDIO_WINDOW_POLICY.streamIndex)), [start, setStart] = useState(""), [count, setCount] = useState(String(AUDIO_WINDOW_POLICY.sampleCount));
  const [receiptId, setReceiptId] = useState(""), [view, setView] = useState<AudioWindowView | null>(null);
  const [error, setError] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false), inFlight = useRef(false);
  const evidence = detail.evidence.find(v => v.id === evidenceId), analyzer = analyzers.find(v => v.id === "audio-window-inspection");
  const receipts = detail.receipts.filter(r => r.analyzer.id === "audio-window-inspection" && r.inputs.some(a => sameArtifact(a, evidence?.original))).sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  const externalId = receipts.some(r => r.id === selectedReceiptId) ? selectedReceiptId : "", selectedId = receipts.some(r => r.id === receiptId) ? receiptId : receipts[0]?.id ?? "";
  const current = view?.receipt.id === selectedId && view.receipt.caseId === detail.case.id && view.evidence.id === evidenceId ? view : null;
  const specs = new Set(detail.experiments.filter(s => s.analyzer.id === "audio-window-inspection" && s.inputs.some(i => i.evidenceId === evidenceId)).map(s => s.id)), active = detail.attempts.filter(a => specs.has(a.experimentId) && ["queued", "running", "stopping"].includes(a.status));
  let parameters: ReturnType<typeof parseAudioWindowParameters> | null = null;
  try { if ([stream, start, count].every(v => /^(0|[1-9][0-9]*)$/.test(v))) parameters = parseAudioWindowParameters({ version: AUDIO_WINDOW_METHOD, streamIndex: Number(stream), startSample: Number(start), sampleCount: Number(count) }); } catch { /* An invalid draft stays visible and cannot admit. */ }
  const disabled = busy || pending || !evidence || !analyzer?.available || detail.case.status !== "open" || !!active.length || !parameters || evidence.original.byteLength > AUDIO_WINDOW_LIMITS.maxInputBytes;
  useEffect(() => { if (externalId) setReceiptId(externalId); }, [externalId]);
  useEffect(() => { setView(null); setError(""); if (!selectedId) return; const abort = new AbortController(); loadWindow(detail.case.id, selectedId, abort.signal, evidenceId).then(v => { if (!abort.signal.aborted) setView(v); }).catch(e => { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }); return () => abort.abort(); }, [detail.case.id, evidenceId, selectedId]);
  useEffect(() => { onSelectReceipt?.(current?.receipt.id ?? ""); }, [current?.receipt.id, onSelectReceipt]);
  async function run() {
    if (disabled || inFlight.current || !parameters) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      if (onRunInspection) await onRunInspection("audio-window-inspection", { ...parameters });
      else { await response(await fetch("/api/forensics/experiments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseId: detail.case.id, evidenceId, analyzerId: "audio-window-inspection", parameters, idempotencyKey: crypto.randomUUID() }) })); await refresh(); }
      setReceiptId(""); setMessage("One bounded CPU audio window inspection admitted. It decodes the whole stream from source start twice without seeking; History owns cancellation, failure and the sealed receipt.");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { inFlight.current = false; setBusy(false); }
  }
  const status = active.length ? active[0].status : current ? current.report ? "Measured" : unreportedReceiptStatus(detail, current.receipt.id) : selectedId ? "Verifying" : "Not run";
  return <section className={styles.workbench} aria-label="Exact late audio window workbench">
    <header className={styles.toolbar}><div className={styles.title}><span>F10.2 · exact late audio window · CPU</span><h2>Audio window inspection</h2></div><span className={styles.status}>{status}</span><div className={styles.actions}><button type="button" className={styles.runButton} disabled={disabled} onClick={run}>{busy ? "Admitting audio window inspection…" : "Inspect exact audio window"}</button>{current && <button type="button" onClick={() => onViewReceipt(current.receipt.id)}>Open audio window receipt / export</button>}</div></header>
    <div className={styles.sourceBar}><div><span className={styles.eyebrow}>Selected preserved original</span><strong>{evidence?.originalFilename ?? "Choose acquired evidence in the investigation rail"}</strong><small>{evidence ? `${evidence.original.byteLength} B · ${evidence.original.sha256}` : "No source selected"}</small></div>
      <label className={styles.field}>Recorded audio window inspection<Select size="md" aria-label="Recorded audio window inspection" value={selectedId} onChange={e => setReceiptId(e.target.value)}><option value="">{receipts.length ? "Latest recorded inspection" : "No audio window inspection recorded"}</option>{receipts.map(r => <option key={r.id} value={r.id}>{r.completion} · {r.id.slice(0, 8)}</option>)}</Select></label></div>
    <div className={styles.selection}><label className={styles.field}>Absolute audio stream index<input aria-label="Audio window stream index" type="number" min={0} max={31} step={1} value={stream} onChange={e => setStream(e.target.value)} /></label>
      <label className={styles.field}>First sample frame · decoder-output ordinal<input aria-label="Audio window start sample frame" type="number" min={0} step={1} value={start} placeholder="e.g. 2928000" onChange={e => setStart(e.target.value)} /></label>
      <label className={styles.field}>Sample frames per channel<input aria-label="Audio window sample frame count" type="number" min={2} max={AUDIO_WINDOW_LIMITS.maxSelectedSampleFrames} step={1} value={count} onChange={e => setCount(e.target.value)} /></label></div>
    {!parameters && start !== "" && <p className={styles.warning}>Use a stream index 0–31, a whole first sample ordinal and 2–{n(AUDIO_WINDOW_LIMITS.maxSelectedSampleFrames)} sample frames. A window past the decoded stream is refused, never shortened.</p>}
    <details className={styles.policy}><summary>PCM RIFF/WAVE only · exact decoder-output samples · no seeking · descriptive only</summary>{AUDIO_WINDOW_LIMITATIONS.map((v, i) => <p key={i}>{v}</p>)}</details>
    {analyzer?.reason && <p className={styles.warning}>{analyzer.reason}</p>}{active.length > 0 && <p role="status" className={styles.warning}>{active.map(a => `${a.status} · ${a.id}`).join("; ")} · cancellation remains in History and the interval panel.</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}{message && <p role="status" className={styles.message}>{message}</p>}{selectedId && !current && !error && <p role="status" className={styles.note}>Recomputing the census join, selected samples, measurements and governed WAV from the retained bytes…</p>}
    {!selectedId && !active.length && <div className={styles.empty}><h3>Measure an exact window anywhere in a PCM WAV</h3><p>F10.1 reaches only the first 60 seconds. This instrument measures a window at any decoder-output sample ordinal of a PCM RIFF/WAVE stream, decoding from source start without seeking. Select an unexamined interval in Coverage or the audio viewer to have one proposed.</p></div>}
    {current && <><div className={styles.content}><AudioWindowReportPanel key={current.receipt.id} view={current} /></div><footer className={styles.footer}>{current.reportArtifact && uuid.test(current.reportArtifact.id) && <a href={`/api/forensics/artifacts/${current.reportArtifact.id}?caseId=${detail.case.id}`} download>Download recorded report.json</a>}<span>audio-window-inspection/v1 · descriptive samples · receipt / finding / export</span></footer></>}
  </section>;
}
