/** Guided investigation: for the evidence in focus, what it is, what was analysed, what was measured, what
 * was not, and which existing actions apply next. A pure projection of retained records and the analyzer
 * registry. No action here admits a job: "run" actions open the instrument, whose own control admits. */
import type { ForensicCaseView } from "./view-types";
import type { KnownLineageView } from "./known-lineage-types";
import type { InvestigatorRecordView } from "./investigator-types";
import { projectFileSummary } from "./file-summary-projection";
import { coverageFor, instrumentStatus, mediaKind, receiptFailureDetail, receiptsForEvidence, unexaminedIntervals, unionLength, INSTRUMENT_STATE_LABELS, type Coverage, type CoverageInterval, type InstrumentState } from "./investigation-map";
import { INTERVAL_INSTRUMENTS, audioInstrumentFor, intervalActivity, intervalReach, lateAudioReach, lateVideoReach, navigationSampleRate, videoInstrumentFor } from "./interval-inspection";

/** The registry facts the guide needs about an instrument (the workspace's analyst tools satisfy this). */
export interface GuideTool { id: string; label: string; available: boolean; reason: string | null }

/** An exact recorded span of one source's stream, and the complete navigation receipt whose viewer can show it. */
export interface CoverageTarget {
  evidenceId: string; kind: "video" | "audio"; start: number; end: number; streamIndex: number | null;
  navigationReceiptId: string; sourceReceiptId: string | null; analyzerId: string | null;
  basis: "measured" | "listening" | "indexed" | "unexamined";
}
export interface CoverageFocus extends CoverageTarget { token: string }
export type GuideActionKind = "run-instrument" | "open-analysis" | "review-interval" | "compare" | "create-finding" | "continue-report" | "run-controls";

/** The Guide's visible next actions and the rest. "Record a finding" is always visible when it applies, so the
 * human record is never hidden behind a disclosure; the rest keep their order. */
export function partitionGuideActions<T extends { readonly kind: GuideActionKind }>(actions: readonly T[], visible = 3): { primary: T[]; more: T[] } {
  const head = actions.slice(0, visible), finding = actions.find(a => a.kind === "create-finding");
  const primary = finding && !head.includes(finding) ? [...head, finding] : head;
  return { primary, more: actions.filter(a => !primary.includes(a)) };
}

export interface GuideAction { key: string; kind: GuideActionKind; label: string; detail: string; analyzerId?: string; receiptId?: string; target?: CoverageTarget }
export interface InstrumentGuide { analyzerId: string; label: string; state: InstrumentState; stateLabel: string; explanation: string; code: string | null; receiptId: string | null; next: GuideAction | null }
export interface InvestigationGuide {
  identity: { filename: string; kind: ReturnType<typeof mediaKind>; declaredMime: string | null; byteLength: number; sha256: string; facts: { label: string; value: string; receiptId: string }[] };
  instruments: InstrumentGuide[];
  counts: Record<InstrumentState, number>;
  measured: { unit: string | null; extent: number | null; covered: number; windows: number };
  unexamined: { known: boolean; total: number | null; gaps: { start: number; end: number }[]; targets: (CoverageTarget | null)[]; extentRefusal: string | null };
  /** Interval inspections on the recorded axis that have not added coverage: active ones and failed or refused ones, at their requested windows. */
  inspections: { active: { start: number; end: number; status: string }[]; unsuccessful: { start: number; end: number; receiptId: string | null; detail: string }[]; remeasured: number } | null;
  actions: GuideAction[];
}

const formatBytes = (n: number) => n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 ** 2).toFixed(1)} MiB`;
const OPENS = "Opens the instrument; nothing runs until you use its own run control.";
const otherStream = (a: number | null, b: number | null) => a !== null && b !== null && a !== b;
const unitLabel = (c: Coverage | null) => c?.unit === "sample frame" ? "sample frames" : c?.unit ? "frames" : null;

/** A navigable target only for a span inside the recorded extent, on the stream the navigation receipt covers. */
export function coverageTarget(evidenceId: string, coverage: Coverage | null, span: { start: number; end: number }, basis: CoverageTarget["basis"], source?: CoverageInterval): CoverageTarget | null {
  if (!coverage?.extent || (coverage.kind !== "video" && coverage.kind !== "audio")) return null;
  if (!Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end) || span.start < 0 || span.end < span.start || span.end >= coverage.extent.value) return null;
  if (source && otherStream(source.streamIndex, coverage.extent.streamIndex)) return null;
  return { evidenceId, kind: coverage.kind, start: span.start, end: span.end, streamIndex: coverage.extent.streamIndex, navigationReceiptId: coverage.extent.receiptId,
    sourceReceiptId: basis === "unexamined" ? null : source?.receiptId ?? null, analyzerId: basis === "unexamined" ? null : source?.analyzerId ?? null, basis };
}

const HEADLINE = ["Parser container format", "Parser-observed file type", "Parser image width", "Parser image height"];
export function investigationGuide(input: { detail: ForensicCaseView; evidenceId: string; tools: readonly GuideTool[]; inputLimit: (analyzerId: string) => number | undefined; findings: readonly InvestigatorRecordView[] | null; lineages: readonly KnownLineageView[] | null }): InvestigationGuide | null {
  const { detail, evidenceId, tools } = input;
  const evidence = detail.evidence.find(e => e.id === evidenceId);
  if (!evidence) return null;
  const open = detail.case.status === "open", kind = mediaKind(evidence.declaredMime);
  const label = (id: string) => tools.find(t => t.id === id)?.label ?? id;
  const summary = projectFileSummary(detail, evidenceId);
  const facts = (summary?.records ?? []).flatMap(r => r.facts.filter(f => HEADLINE.includes(f.label) || /^Stream \d+ · (type|codec|width|height)$/.test(f.label)).map(f => ({ label: f.label, value: f.value, receiptId: r.receipt.id })))
    .filter((f, i, all) => all.findIndex(x => x.label === f.label) === i).slice(0, 8);

  const run = (id: string, detailText: string): GuideAction => ({ key: `run:${id}`, kind: "run-instrument", analyzerId: id, label: `Prepare ${label(id)}`, detail: `${detailText} ${OPENS}` });
  const instruments = instrumentStatus(detail, evidenceId).map((row): InstrumentGuide => {
    const tool = tools.find(t => t.id === row.analyzerId), latest = row.receipt ?? undefined, code = row.code;
    const base = { analyzerId: row.analyzerId, label: label(row.analyzerId), state: row.state, stateLabel: INSTRUMENT_STATE_LABELS[row.state], code, receiptId: latest?.id ?? null };
    const openReceipt = (text: string): GuideAction | null => latest ? { key: `open:${latest.id}`, kind: "open-analysis", analyzerId: row.analyzerId, receiptId: latest.id, label: text, detail: `Receipt ${latest.id.slice(0, 8)} · sealed record, read only.` } : null;
    if (row.state === "completed") return { ...base, explanation: `${latest!.findings.length} recorded findings in receipt ${latest!.id.slice(0, 8)}.${row.otherWindows ? ` ${row.otherWindows} other ${row.otherWindows === 1 ? "window" : "windows"} of this instrument failed or ${row.otherWindows === 1 ? "was" : "were"} refused; ${row.otherWindows === 1 ? "it adds" : "they add"} no coverage.` : ""}`, next: openReceipt(`Open ${label(row.analyzerId)} results`) };
    if (row.state === "failed") {
      // A worker-sealed failure quotes its own retained, application-authored detail; service messages are never shown.
      const recorded = receiptFailureDetail(latest!);
      if (recorded?.classified) return { ...base, explanation: `Cockpit refused to seal a successful result. Its receipt records: ${recorded.detail}`, next: openReceipt("Review the failure receipt") };
      if (recorded) return { ...base, explanation: `The attempt ended without a complete result. Its receipt records: ${recorded.detail}`, next: openReceipt("Review the failure receipt") };
      return { ...base, explanation: `The attempt ended without a complete result${code ? ` (${code})` : ""}. Its receipt records what happened; it measured nothing.`, next: openReceipt("Review the failure receipt") };
    }
    if (row.state === "unsupported") return { ...base, explanation: `The instrument recorded that it cannot process this source${code ? ` (${code})` : ""}. Running it again on the same bytes will not change that; the result says nothing about the content.`, next: openReceipt("Review the refusal receipt") };
    if (row.state === "running") return { ...base, explanation: `${row.active} admitted ${row.active === 1 ? "attempt has" : "attempts have"} not settled.`, next: { key: "run-controls", kind: "run-controls", label: "Follow the active inspection", detail: "History shows its status and stop controls." } };
    const limit = input.inputLimit(row.analyzerId);
    if (!tool) return { ...base, explanation: "No attempt recorded. The connected analyzer service does not offer this instrument.", next: null };
    if (!tool.available) return { ...base, explanation: `No attempt recorded. Unavailable: ${(tool.reason ?? "service or runtime prerequisites unavailable").replace(/\.+$/, "")}.`, next: null };
    if (limit !== undefined && evidence.original.byteLength > limit) return { ...base, explanation: `No attempt recorded. The original (${formatBytes(evidence.original.byteLength)}) exceeds this instrument's ${formatBytes(limit)} input limit.`, next: null };
    if (!open) return { ...base, explanation: `No attempt recorded. The case is ${detail.case.status}; new inspections need an open case.`, next: null };
    if (row.analyzerId === "visual-continuity" && !receiptsForEvidence(detail, evidenceId).some(r => r.analyzer.id === "video-inspection" && r.completion === "complete")) {
      const prerequisite = tools.find(t => t.id === "video-inspection"), prerequisiteLimit = input.inputLimit("video-inspection");
      const runnable = !!prerequisite?.available && !(prerequisiteLimit !== undefined && evidence.original.byteLength > prerequisiteLimit);
      return { ...base, explanation: "No attempt recorded. It measures frames retained by a completed Investigator video timeline receipt, and none exists yet.", next: runnable ? run("video-inspection", "Visual continuity needs its retained frames first.") : null };
    }
    return { ...base, explanation: "No attempt recorded. Requests refused at admission leave no record.", next: run(row.analyzerId, "No attempt is recorded for this source.") };
  });
  const counts = Object.fromEntries((Object.keys(INSTRUMENT_STATE_LABELS) as InstrumentState[]).map(s => [s, instruments.filter(i => i.state === s).length])) as Record<InstrumentState, number>;

  const coverage = coverageFor(detail, evidenceId), unit = unitLabel(coverage);
  const measuredIntervals = coverage?.tracks.filter(t => t.id === "measured").flatMap(t => t.intervals) ?? [];
  const gaps = unexaminedIntervals(coverage);
  const navigationRow = instruments.find(i => i.analyzerId === `${kind}-navigation`);
  // Without a recorded extent nothing can be called unexamined; say why when the navigation reader recorded a refusal.
  const extentRefusal = gaps === null && (kind === "video" || kind === "audio") && (navigationRow?.state === "unsupported" || navigationRow?.state === "failed")
    ? `${navigationRow.label} recorded that it could not process this source${navigationRow.code ? ` (${navigationRow.code})` : ""}, so no whole-stream extent exists and no interval can be selected for inspection. ${INTERVAL_INSTRUMENTS[kind].method} can still measure explicit windows from its own instrument; their coverage is then stated against an UNKNOWN extent.` : null;
  const unexamined = { known: gaps !== null, total: gaps ? unionLength(gaps) : null, gaps: gaps ?? [], targets: (gaps ?? []).map(g => coverageTarget(evidenceId, coverage, g, "unexamined")), extentRefusal };
  const activity = intervalActivity(detail, evidenceId);
  const inspections = activity && {
    active: activity.active.map(r => ({ start: r.requested!.start, end: r.requested!.end, status: r.attempt.status })),
    unsuccessful: activity.unsuccessful.map(r => ({ start: r.requested!.start, end: r.requested!.end, receiptId: r.receipt?.id ?? null, detail: r.failure?.detail ?? (r.failure?.code ? `recorded code ${r.failure.code}` : "no application-authored reason recorded") })),
    remeasured: activity.remeasured,
  };

  const actions: GuideAction[] = [];
  const push = (a: GuideAction | null | undefined) => { if (a && !actions.some(x => x.key === a.key)) actions.push(a); };
  if (counts.running) push(instruments.find(i => i.state === "running")?.next);
  const navigationId = kind === "video" ? "video-navigation" : kind === "audio" ? "audio-navigation" : null;
  if (navigationId && !coverage?.extent) {
    const nav = instruments.find(i => i.analyzerId === navigationId);
    if (nav?.next?.kind === "run-instrument") push({ ...nav.next, detail: `Records the whole-stream extent, so measured and unexamined portions can be stated. ${OPENS}` });
  }
  const firstGap = unexamined.gaps.findIndex((_, i) => unexamined.targets[i]);
  if (firstGap >= 0) {
    // A one-position gap is named as that position: F7.4 measures a single frame.
    const g = unexamined.gaps[firstGap], one = g.start === g.end, single = unit?.replace(/s$/, "");
    const what = `${(g.end - g.start + 1).toLocaleString()} ${one ? single : unit} that no recorded instrument measured${unexamined.gaps.length > 1 ? ` · first of ${unexamined.gaps.length} gaps` : ""}`;
    // A gap starting beyond F10.1's decoded prefix (F7.2's ordinal 8,191) is offered to F10.2 (F7.4) when the service lists it.
    const rate = kind === "audio" ? navigationSampleRate(detail, evidenceId) : null;
    const late = !coverage?.extent ? null : kind === "audio" && tools.some(t => t.id === "audio-window-inspection") ? audioInstrumentFor(g.start + 1, rate)
      : kind === "video" && tools.some(t => t.id === "video-window-inspection") ? videoInstrumentFor(g.start + 1) : null;
    const measuring = late ?? INTERVAL_INSTRUMENTS[kind as "video" | "audio"], tool = tools.find(t => t.id === measuring.analyzerId), limit = input.inputLimit(measuring.analyzerId);
    const reach = measuring.analyzerId === "audio-window-inspection" && coverage?.extent ? lateAudioReach(coverage.extent.value)
      : measuring.analyzerId === "video-window-inspection" && coverage?.extent ? lateVideoReach(coverage.extent.value) : intervalReach(kind as "video" | "audio", rate);
    const why = !reach ? "the stream's sample rate is not recorded, so its reach cannot be stated" : g.start > reach.last ? reach.basis.replace(/\.$/, "") : !tool ? `the analyzer service does not offer ${measuring.method}` : !tool.available ? `${measuring.method} is unavailable` : !open ? `the case is ${detail.case.status}` : limit !== undefined && evidence.original.byteLength > limit ? `the original exceeds ${measuring.method}'s input limit` : null;
    push({ key: `gap:${g.start}`, kind: "review-interval", target: unexamined.targets[firstGap]!, label: `${why ? "Review" : "Inspect"} unexamined ${one ? `${single} ${g.start.toLocaleString()}` : `${unit} ${g.start.toLocaleString()}–${g.end.toLocaleString()}`}`,
      detail: why ? `${what}. Opens the viewer at that position. No inspection is offered: ${why}.` : `${what}. Opens the viewer there with ${measuring.method} prepared for a bounded window; nothing runs until you choose Inspect selected interval.` });
  }
  instruments.filter(i => i.state === "not-run" && i.next?.kind === "run-instrument").slice(0, 2).forEach(i => push(i.next));
  push(instruments.find(i => i.state === "failed")?.next);
  const completed = receiptsForEvidence(detail, evidenceId).filter(r => r.completion === "complete").sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  if (completed[0]) push(instruments.find(i => i.receiptId === completed[0].id)?.next ?? { key: `open:${completed[0].id}`, kind: "open-analysis", analyzerId: completed[0].analyzer.id, receiptId: completed[0].id, label: `Open ${label(completed[0].analyzer.id)} results`, detail: `Receipt ${completed[0].id.slice(0, 8)} · sealed record, read only.` });
  const related = (input.lineages ?? []).filter(l => l.status === "CURRENT" && (l.declaration.source.evidenceId === evidenceId || l.declaration.target.evidenceId === evidenceId));
  if (related[0]) {
    const d = related[0].declaration, otherId = d.source.evidenceId === evidenceId ? d.target.evidenceId : d.source.evidenceId;
    const other = detail.evidence.find(e => e.id === otherId)?.originalFilename ?? otherId.slice(0, 8);
    push({ key: "compare", kind: "compare", label: `Compare with ${other}`, detail: `Supplied ${d.operation?.name ?? "relation"} · recorded values side by side. Shared origin and authenticity stay UNKNOWN.` });
  }
  if (open && completed.length) push({ key: "finding", kind: "create-finding", label: "Record a finding", detail: "A human observation about this source that can cite its completed receipts. It is not a measurement." });
  const current = (input.findings ?? []).filter(f => f.record.kind === "finding" && f.status === "CURRENT").length;
  if (current || completed.length) push({ key: "report", kind: "continue-report", label: current ? `Continue to the report · ${current} current ${current === 1 ? "finding" : "findings"}` : "Continue to the report", detail: "Choose recorded results and findings for a case report. Nothing is sealed until you confirm there." });

  return {
    identity: { filename: evidence.originalFilename, kind, declaredMime: evidence.declaredMime ?? null, byteLength: evidence.original.byteLength, sha256: evidence.original.sha256, facts },
    instruments, counts,
    measured: { unit, extent: coverage?.extent?.value ?? null, covered: unionLength(measuredIntervals), windows: measuredIntervals.length },
    unexamined, inspections, actions,
  };
}
