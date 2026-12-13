/** Coverage-to-inspection: which existing native instrument can measure a selected interval of one recorded
 * stream, the bounded window it accepts there, and what every inspection of that stream recorded. A pure
 * projection of retained records and the analyzers' fixed limits. Nothing here admits a job: the viewer's
 * explicit Inspect action submits through the workspace's existing admission, and coverage still comes only
 * from completed receipts' own findings (investigation-map.ts). */
import type { ExperimentAttempt, ForensicReceipt } from "./contracts";
import type { ForensicCaseView } from "./view-types";
import { VIDEO_INSPECTION_LIMITS, parseVideoInspectionParameters } from "./video-inspection-types";
import { AUDIO_INSPECTION_LIMITS, parseAudioInspectionParameters } from "./audio-types";
import { AUDIO_WINDOW_LIMITS, parseAudioWindowParameters } from "./audio-window-types";
import { VIDEO_WINDOW_LIMITS, parseVideoWindowParameters } from "./video-window-types";
import { coverageFor, receiptFailureCode, receiptFailureDetail, receiptState, unionLength, type Coverage } from "./investigation-map";

export type IntervalKind = "video" | "audio";
export type IntervalAnalyzerId = "video-inspection" | "video-window-inspection" | "audio-inspection" | "audio-window-inspection";
interface Span { start: number; end: number }

/** The instrument offered for each interval axis. Video uses F7.2 for windows that end at or before its ordinal 8,191
 * and F7.4 for any later window; F7.1 timing reaches only ordinal 255 and is never presented as able to inspect later
 * frames. Audio uses F10.1 for windows that end inside its 60-second decoded prefix and F10.2 for any window that does not. */
export const INTERVAL_INSTRUMENTS = Object.freeze({
  video: { analyzerId: "video-inspection", method: "F7.2 · video-inspection/v1", unit: "frames", position: "ordinal", minCount: 2, maxCount: VIDEO_INSPECTION_LIMITS.maxSelectedFrames },
  audio: { analyzerId: "audio-inspection", method: "F10.1 · audio-inspection/v1", unit: "sample frames", position: "sample", minCount: 2, maxCount: AUDIO_INSPECTION_LIMITS.maxSelectedSampleFrames },
  audioLate: { analyzerId: "audio-window-inspection", method: "F10.2 · audio-window-inspection/v1", unit: "sample frames", position: "sample", minCount: 2, maxCount: AUDIO_WINDOW_LIMITS.maxSelectedSampleFrames },
  videoLate: { analyzerId: "video-window-inspection", method: "F7.4 · video-window-inspection/v1", unit: "frames", position: "ordinal", minCount: VIDEO_WINDOW_LIMITS.minSelectedFrames, maxCount: VIDEO_WINDOW_LIMITS.maxSelectedFrames },
} as const);
type IntervalInstrument = (typeof INTERVAL_INSTRUMENTS)[keyof typeof INTERVAL_INSTRUMENTS];
const MEASURING: Record<IntervalKind, readonly string[]> = { video: ["video-inspection", "video-window-inspection", "video-timing"], audio: ["audio-inspection", "audio-window-inspection"] };
const COVERAGE_FINDING: Record<string, string> = { "video-inspection": "timing-selected-frame-count", "video-window-inspection": "video-window-selected-frame-count", "video-timing": "timing-selected-frame-count", "audio-inspection": "audio-selected-sample-frames", "audio-window-inspection": "audio-selected-sample-frames" };
const ACTIVE = new Set(["queued", "running", "stopping"]);
const n = (v: number) => v.toLocaleString("en-US");

/** The last decoder-output position the instrument can reach from source start, and the recorded limit behind it.
 * Audio needs the stream's recorded sample rate; without it the reach is UNKNOWN and nothing is proposed. */
export function intervalReach(kind: IntervalKind, sampleRate: number | null): { last: number; basis: string } | null {
  if (kind === "video") return { last: VIDEO_INSPECTION_LIMITS.maxDecodedOrdinal, basis: `F7.2 decodes continuously from source start and accepts a window only when it ends at or before decoder-output ordinal ${n(VIDEO_INSPECTION_LIMITS.maxDecodedOrdinal)}.` };
  if (!sampleRate || !Number.isSafeInteger(sampleRate) || sampleRate < 1) return null;
  const bySeconds = AUDIO_INSPECTION_LIMITS.maxDecodedSeconds * sampleRate, last = Math.min(AUDIO_INSPECTION_LIMITS.maxDecodedSampleFrames, bySeconds) - 1;
  return { last, basis: `F10.1 decodes a complete prefix from source start and stops at ${n(AUDIO_INSPECTION_LIMITS.maxDecodedSampleFrames)} sample frames or ${AUDIO_INSPECTION_LIMITS.maxDecodedSeconds} s of decoded output (${n(bySeconds)} at ${n(sampleRate)} Hz), whichever is shorter, so its windows must end at or before sample ${n(last)}.` };
}

/** F10.2 measures a window anywhere in the recorded decoded extent: it decodes the whole PCM stream from source
 * start twice, never seeks, and cuts at the exact cumulative decoder-output sample ordinal. */
export function lateAudioReach(extent: number): { last: number; basis: string } {
  const last = Math.min(extent, AUDIO_WINDOW_LIMITS.maxDecodedSampleFrames) - 1;
  return { last, basis: `F10.2 decodes the whole PCM RIFF/WAVE stream from source start twice without seeking and cuts the window at its exact decoder-output sample ordinal, so its windows may end at the last recorded sample ${n(last)}. Other codecs are refused by the instrument with their reason.` };
}
/** F7.4 measures a window anywhere in the recorded extent up to its fixed ordinal bound: it decodes from source start
 * three times, never seeks, and ties each retained frame to its decoder-output ordinal through a reproduced census. */
export function lateVideoReach(extent: number): { last: number; basis: string } {
  const last = Math.min(extent, VIDEO_WINDOW_LIMITS.maxDecodedOrdinal + 1) - 1;
  return { last, basis: `F7.4 decodes the selected stream from source start without seeking and ties each retained frame to its exact decoder-output ordinal, so its windows may end at ordinal ${n(last)}${last === extent - 1 ? ", the last recorded frame" : `, its fixed ${n(VIDEO_WINDOW_LIMITS.maxDecodedOrdinal)}-ordinal bound`}. Unsupported codecs, containers or decoded-prefix sizes are refused by the instrument with their reason.` };
}
/** The video instrument that measures a window ending at `end`: F7.2 inside its ordinal-8,191 reach, otherwise F7.4. */
export function videoInstrumentFor(end: number): typeof INTERVAL_INSTRUMENTS.video | typeof INTERVAL_INSTRUMENTS.videoLate {
  return end <= VIDEO_INSPECTION_LIMITS.maxDecodedOrdinal ? INTERVAL_INSTRUMENTS.video : INTERVAL_INSTRUMENTS.videoLate;
}
/** The audio instrument that measures a window ending at `end`: F10.1 inside its decoded-prefix reach, otherwise F10.2. */
export function audioInstrumentFor(end: number, sampleRate: number | null): typeof INTERVAL_INSTRUMENTS.audio | typeof INTERVAL_INSTRUMENTS.audioLate {
  const early = intervalReach("audio", sampleRate);
  return early && end <= early.last ? INTERVAL_INSTRUMENTS.audio : INTERVAL_INSTRUMENTS.audioLate;
}

/** Exact positions of `span` that no measured window covers, in axis order. */
export function unmeasuredWithin(coverage: Coverage | null, span: Span): Span[] {
  const measured = (coverage?.tracks.filter(t => t.id === "measured").flatMap(t => t.intervals) ?? []).filter(i => i.end >= span.start && i.start <= span.end).sort((a, b) => a.start - b.start);
  const gaps: Span[] = [];
  let next = span.start;
  for (const i of measured) { if (i.start > next) gaps.push({ start: next, end: i.start - 1 }); next = Math.max(next, i.end + 1); }
  if (next <= span.end) gaps.push({ start: next, end: span.end });
  return gaps;
}
const measuredWithin = (coverage: Coverage | null, span: Span) => (span.end - span.start + 1) - unionLength(unmeasuredWithin(coverage, span));

export interface IntervalAxis { evidenceId: string; kind: IntervalKind; extent: number; streamIndex: number; navigationReceiptId: string; sampleRate: number | null; width?: number | null; height?: number | null; channels?: number | null }
export interface IntervalInstrumentStatus { id: string; available: boolean; reason: string | null; label: string; revision?: { version: string } | null }
/** One instrument the plan can use, the window sizes it accepts, the last position it reaches on this axis and why its action is unavailable now. */
export interface IntervalInstrumentChoice { analyzerId: IntervalAnalyzerId; method: string; label: string; revision: string | null; minCount: number; maxCount: number; reach: { last: number; basis: string }; blocked: string | null }
export interface IntervalInspectionPlan {
  /** minCount and maxCount are the chosen instrument's: F7.4 accepts one frame where F7.2 needs two. */
  kind: IntervalKind; analyzerId: IntervalAnalyzerId; method: string; label: string; unit: string; minCount: number; maxCount: number;
  axis: IntervalAxis; selection: Span;
  reach: { last: number; basis: string } | null;
  /** Every instrument offered for this axis in reach order; a window uses the first whose reach contains its end. */
  instruments: IntervalInstrumentChoice[];
  /** Unexamined positions of the selection in axis order, before the reach is applied. */
  unexamined: Span[];
  /** The default window: the first unexamined position the instrument can reach, for as many positions as it accepts. */
  proposal: { start: number; count: number } | null;
  /** Why no window of this interval can be inspected by any offered instrument. A refusal is permanent for these bytes and limits. */
  refusal: string | null;
  /** Why the explicit action is unavailable right now, although a window can be described. */
  blocked: string | null;
}

/** What can be inspected in `selection` on `axis`, from the recorded extent, the instruments' own limits and their current availability.
 * `lateTool` is F10.2's status for audio and F7.4's for video; without it only the early instrument's reach is offered. */
export function planIntervalInspection(input: { detail: ForensicCaseView; axis: IntervalAxis; selection: Span; tool: IntervalInstrumentStatus | undefined; inputLimit: number | undefined; lateTool?: IntervalInstrumentStatus; lateInputLimit?: number }): IntervalInspectionPlan {
  const { detail, axis, selection, tool } = input, spec = INTERVAL_INSTRUMENTS[axis.kind], coverage = coverageFor(detail, axis.evidenceId);
  const evidence = detail.evidence.find(e => e.id === axis.evidenceId), early = intervalReach(axis.kind, axis.sampleRate);
  const late = !input.lateTool ? null : axis.kind === "audio" ? INTERVAL_INSTRUMENTS.audioLate : INTERVAL_INSTRUMENTS.videoLate;
  const unexamined = unmeasuredWithin(coverage, selection);
  const choice = (s: IntervalInstrument, status: IntervalInstrumentStatus | undefined, limit: number | undefined, reach: { last: number; basis: string }): IntervalInstrumentChoice => {
    const active = evidence && intervalInspections(detail, axis.evidenceId, axis.kind).some(r => r.analyzerId === s.analyzerId && r.phase === "active");
    const blocked = !status ? `The connected analyzer service does not offer ${s.method}.`
      : !status.available ? `${s.method} is unavailable: ${(status.reason ?? "service or runtime prerequisites unavailable").replace(/\.+$/, "")}.`
      : detail.case.status !== "open" ? `The case is ${detail.case.status}; new inspections need an open case.`
      : evidence && limit !== undefined && evidence.original.byteLength > limit ? `The original (${n(evidence.original.byteLength)} bytes) exceeds ${s.method}'s ${n(limit)}-byte input limit.`
      : active ? `A ${s.method} inspection of this source is already queued or running. Follow it below; one runs at a time.` : null;
    return { analyzerId: s.analyzerId, method: s.method, label: status?.label ?? s.method, revision: status?.revision?.version ?? null, minCount: s.minCount, maxCount: s.maxCount, reach, blocked };
  };
  const instruments = [...(early ? [choice(spec, tool, input.inputLimit, early)] : []), ...(late ? [choice(late, input.lateTool, input.lateInputLimit, late === INTERVAL_INSTRUMENTS.videoLate ? lateVideoReach(axis.extent) : lateAudioReach(axis.extent))] : [])];
  const furthest = instruments.reduce<IntervalInstrumentChoice | null>((a, c) => !a || c.reach.last > a.reach.last ? c : a, null);
  const pick = (end: number) => instruments.find(c => end <= c.reach.last) ?? furthest;
  const head = (c: IntervalInstrumentChoice | null) => ({ analyzerId: c?.analyzerId ?? spec.analyzerId, method: c?.method ?? spec.method, label: c?.label ?? tool?.label ?? spec.method, minCount: c?.minCount ?? spec.minCount, maxCount: c?.maxCount ?? spec.maxCount, reach: c?.reach ?? early, blocked: c?.blocked ?? null });
  const base = { kind: axis.kind, unit: spec.unit, axis, selection, instruments };
  const refuse = (refusal: string) => ({ ...base, ...head(furthest), blocked: null, unexamined, proposal: null, refusal });
  const methods = instruments.length ? instruments.map(c => c.method.split(" · ")[0]).join(" and ") : "F10.1";
  if (!evidence || !Number.isSafeInteger(selection.start) || !Number.isSafeInteger(selection.end) || selection.start < 0 || selection.end < selection.start || selection.end >= axis.extent)
    return refuse(`The selected interval is not inside the recorded ${n(axis.extent)}-position extent of navigation receipt ${axis.navigationReceiptId.slice(0, 8)}.`);
  if (coverage?.extent && coverage.extent.streamIndex !== null && coverage.extent.streamIndex !== axis.streamIndex)
    return refuse(`The recorded extent covers stream ${coverage.extent.streamIndex}; this viewer shows stream ${axis.streamIndex}. Nothing is inspected across streams.`);
  if (!furthest) return refuse("The stream's sample rate is not recorded, so F10.1's 60-second decoded-prefix reach cannot be stated. No window is proposed.");
  if (axis.kind === "video" && axis.width && axis.height && (axis.width < VIDEO_INSPECTION_LIMITS.minDimension || axis.height < VIDEO_INSPECTION_LIMITS.minDimension || axis.width > VIDEO_INSPECTION_LIMITS.maxDimension || axis.height > VIDEO_INSPECTION_LIMITS.maxDimension || axis.width * axis.height > VIDEO_INSPECTION_LIMITS.maxPixels))
    return refuse(`The navigation index records ${axis.width} × ${axis.height}. ${methods} accept${instruments.length > 1 ? "" : "s"} ${VIDEO_INSPECTION_LIMITS.minDimension}–${VIDEO_INSPECTION_LIMITS.maxDimension} pixels per side and at most ${n(VIDEO_INSPECTION_LIMITS.maxPixels)} pixels per frame.`);
  if (axis.kind === "audio" && axis.channels && axis.channels > AUDIO_INSPECTION_LIMITS.maxChannels) return refuse(`The navigation decode records ${axis.channels} channels. ${methods} accept${instruments.length > 1 ? "" : "s"} at most ${AUDIO_INSPECTION_LIMITS.maxChannels}.`);
  if (axis.kind === "audio" && axis.sampleRate && axis.sampleRate > AUDIO_INSPECTION_LIMITS.maxSampleRate) return refuse(`The navigation decode records ${n(axis.sampleRate)} Hz. ${methods} accept${instruments.length > 1 ? "" : "s"} at most ${n(AUDIO_INSPECTION_LIMITS.maxSampleRate)} Hz.`);
  if (axis.extent < spec.minCount) return refuse(`The recorded stream has ${n(axis.extent)} ${spec.unit}; ${spec.method} measures at least ${spec.minCount}.`);
  if (selection.start > furthest.reach.last) return refuse(`${spec.unit === "frames" ? "Ordinals" : "Samples"} ${n(selection.start)}–${n(selection.end)} lie beyond the instrument's reach. ${furthest.reach.basis} They remain unexamined; no offered instrument can measure them.`);
  // The first unexamined position within reach, or the selection's start when every position is already measured.
  const first = unexamined.find(g => g.start <= furthest.reach.last)?.start ?? (unexamined.length ? null : selection.start);
  let proposal: IntervalInspectionPlan["proposal"] = null;
  if (first !== null) {
    // As many unexamined positions as one inspection accepts; a remainder shorter than the minimum of the instrument
    // that measures a window ending there extends forward, or else backward over already measured positions, never
    // past the extent or the reach. F7.4 accepts one frame, so a one-frame late gap is proposed as exactly that frame.
    const last = Math.min(axis.extent - 1, furthest.reach.last), minAt = (e: number) => pick(e)!.minCount;
    let end = Math.min(last, selection.end, first + spec.maxCount - 1);
    if (end - first + 1 < minAt(end)) end = Math.min(last, first + minAt(end) - 1);
    const start = Math.max(0, Math.min(first, end - minAt(end) + 1));
    proposal = { start, count: end - start + 1 };
  }
  return { ...base, ...head(proposal ? pick(proposal.start + proposal.count - 1) : furthest), unexamined, proposal, refusal: first === null ? `Every unexamined position of this interval lies beyond the instrument's reach. ${furthest.reach.basis}` : null };
}

export type WindowCheck =
  | { ok: true; start: number; end: number; count: number; parameters: Record<string, unknown>; alreadyMeasured: number; outsideSelection: boolean; instrument: IntervalInstrumentChoice }
  | { ok: false; reason: string };
/** One window the investigator typed, checked against the recorded extent, the reach and the analyzer's own parameter parser.
 * A window is never shortened or moved to make it valid. */
export function checkInspectionWindow(plan: IntervalInspectionPlan, coverage: Coverage | null, startText: string, countText: string): WindowCheck {
  if (plan.refusal || !plan.reach) return { ok: false, reason: plan.refusal ?? "No reach is recorded." };
  if (!/^(0|[1-9][0-9]{0,15})$/.test(startText.trim()) || !/^(0|[1-9][0-9]{0,15})$/.test(countText.trim())) return { ok: false, reason: `Use whole numbers for the first ${INTERVAL_INSTRUMENTS[plan.kind].position} and the ${plan.unit} count.` };
  const start = Number(startText), count = Number(countText), end = start + count - 1;
  // The first offered instrument whose reach contains the window's end measures it, under its own size limits; a window is never split.
  const instrument = plan.instruments.find(c => end <= c.reach.last), furthest = plan.instruments[plan.instruments.length - 1] ?? null, limits = instrument ?? furthest ?? plan;
  if (count < limits.minCount || count > limits.maxCount) return { ok: false, reason: `${limits.method} measures ${n(limits.minCount)}–${n(limits.maxCount)} contiguous ${plan.unit} per inspection.` };
  if (end > plan.axis.extent - 1) return { ok: false, reason: `This window would end at ${n(end)}, past the last recorded position ${n(plan.axis.extent - 1)} of navigation receipt ${plan.axis.navigationReceiptId.slice(0, 8)}. No shorter window is substituted.` };
  if (!instrument) return { ok: false, reason: `This window would end at ${n(end)}. ${(furthest?.reach ?? plan.reach).basis}` };
  let parameters: Record<string, unknown>;
  try {
    parameters = plan.kind === "video"
      ? instrument.analyzerId === "video-window-inspection"
        ? { ...parseVideoWindowParameters({ version: "video-window-inspection/v1", streamIndex: plan.axis.streamIndex, startOrdinal: start, frameCount: count }) }
        : parseVideoInspectionParameters({ version: "video-inspection/v1", streamIndex: plan.axis.streamIndex, startOrdinal: start, frameCount: count })
      : instrument.analyzerId === "audio-window-inspection"
        ? { ...parseAudioWindowParameters({ version: "audio-window-inspection/v1", streamIndex: plan.axis.streamIndex, startSample: start, sampleCount: count }) }
        : { ...parseAudioInspectionParameters({ version: "audio-inspection/v1", streamIndex: plan.axis.streamIndex, startSample: start, sampleCount: count, videoStreamIndex: null }) };
  } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
  return { ok: true, start, end, count, parameters, alreadyMeasured: measuredWithin(coverage, { start, end }), outsideSelection: start < plan.selection.start || end > plan.selection.end, instrument };
}

export type InspectionPhase = "active" | "complete" | "failed" | "unsupported";
export interface IntervalInspectionRecord {
  attempt: ExperimentAttempt; experimentId: string; specSha256: string; analyzerId: string; analyzerVersion: string; phase: InspectionPhase;
  /** The window its frozen specification requested; never a measurement. */
  requested: { start: number; end: number; count: number; streamIndex: number } | null;
  receipt: ForensicReceipt | null;
  /** The window its completed receipt says it measured, from the receipt's own coverage finding. */
  measured: { start: number; end: number; count: number; streamIndex: number | null; findingId: string } | null;
  failure: { detail: string | null; code: string | null } | null;
}
const int = (v: unknown): number | null => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;

/** Every attempt of the instruments that measure this kind of interval on this source, newest first. */
export function intervalInspections(detail: ForensicCaseView, evidenceId: string, kind: IntervalKind): IntervalInspectionRecord[] {
  const rows: IntervalInspectionRecord[] = [];
  for (const spec of detail.experiments.filter(s => MEASURING[kind].includes(s.analyzer.id) && s.inputs.some(i => i.evidenceId === evidenceId))) {
    const p = spec.parameters as Record<string, unknown>, start = int(kind === "video" ? p.startOrdinal : p.startSample), count = int(kind === "video" ? p.frameCount : p.sampleCount), stream = int(p.streamIndex);
    const requested = start !== null && count && stream !== null ? { start, end: start + count - 1, count, streamIndex: stream } : null;
    for (const attempt of detail.attempts.filter(a => a.experimentId === spec.id)) {
      const receipt = detail.receipts.find(r => r.attemptId === attempt.id && r.experimentId === spec.id) ?? null;
      let measured: IntervalInspectionRecord["measured"] = null, phase: InspectionPhase, failure: IntervalInspectionRecord["failure"] = null;
      if (receipt?.completion === "complete") {
        const f = receipt.findings.find(x => x.name === COVERAGE_FINDING[spec.analyzer.id]), scope = (f?.scope ?? {}) as Record<string, unknown>;
        const s = int(scope[kind === "video" ? "startOrdinal" : "startSample"]), c = int(f?.value);
        if (f && s !== null && c) measured = { start: s, end: s + c - 1, count: c, streamIndex: int(scope.streamIndex), findingId: f.id };
        phase = "complete";
      } else if (receipt) {
        phase = receiptState(receipt) === "unsupported" ? "unsupported" : "failed";
        failure = { detail: receiptFailureDetail(receipt)?.detail ?? null, code: receiptFailureCode(receipt) };
      } else if (ACTIVE.has(attempt.status)) phase = "active";
      else { phase = "failed"; failure = { detail: `The attempt ended ${attempt.status} without a sealed receipt.`, code: null }; }
      rows.push({ attempt, experimentId: spec.id, specSha256: spec.specSha256, analyzerId: spec.analyzer.id, analyzerVersion: spec.analyzer.version, phase, requested, receipt, measured, failure });
    }
  }
  return rows.sort((a, b) => (b.receipt?.sealedAt ?? b.attempt.updatedAt).localeCompare(a.receipt?.sealedAt ?? a.attempt.updatedAt));
}

/** Inspections on the recorded axis: active and unsuccessful ones are drawn at their requested windows and never count as coverage. */
export function intervalActivity(detail: ForensicCaseView, evidenceId: string) {
  const coverage = coverageFor(detail, evidenceId);
  if (coverage?.kind !== "video" && coverage?.kind !== "audio") return null;
  const stream = coverage.extent?.streamIndex ?? null, rows = intervalInspections(detail, evidenceId, coverage.kind);
  const onAxis = (r: IntervalInspectionRecord) => !!r.requested && (stream === null || r.requested.streamIndex === stream);
  const measured = coverage.tracks.filter(t => t.id === "measured").flatMap(t => t.intervals);
  return {
    active: rows.filter(r => r.phase === "active" && onAxis(r)),
    unsuccessful: rows.filter(r => (r.phase === "failed" || r.phase === "unsupported") && onAxis(r)),
    /** Positions measured by more than one window; coverage counts each once. */
    remeasured: measured.reduce((sum, i) => sum + i.end - i.start + 1, 0) - unionLength(measured),
  };
}

/** The sample rate an audio navigation receipt records exactly: its decoded sample frames over its exact occupied
 * duration (the navigation parser binds that duration to frames / rate). Null unless the ratio is a whole number. */
export function navigationSampleRate(detail: ForensicCaseView, evidenceId: string): number | null {
  const coverage = coverageFor(detail, evidenceId), extent = coverage?.kind === "audio" ? coverage.extent : null;
  const value = extent ? detail.receipts.find(r => r.id === extent.receiptId)?.findings.find(f => f.name === "audio-navigation-coverage")?.value : null;
  const v = value as { decodedSampleFrames?: unknown; occupiedDurationSeconds?: { numerator?: unknown; denominator?: unknown } } | null | undefined;
  const frames = int(v?.decodedSampleFrames), num = v?.occupiedDurationSeconds?.numerator, den = v?.occupiedDurationSeconds?.denominator;
  if (!extent || frames !== extent.value || typeof num !== "string" || typeof den !== "string" || !/^[1-9][0-9]{0,30}$/.test(num) || !/^[1-9][0-9]{0,30}$/.test(den)) return null;
  const product = BigInt(frames) * BigInt(den);
  if (product % BigInt(num) !== BigInt(0)) return null;
  const rate = Number(product / BigInt(num));
  return Number.isSafeInteger(rate) && rate > 0 ? rate : null;
}
