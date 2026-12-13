/** Presentation projections for the investigation map: instrument status, recorded coverage and the
 * provenance graph. Every element names the retained record it was read from. Nothing here parses a
 * report, infers coverage from a job's success, or turns a declaration into an observation. */
import type { ForensicReceipt } from "./contracts";
import type { ForensicCaseView } from "./view-types";
import type { KnownLineageView } from "./known-lineage-types";
import type { InvestigatorRecordView } from "./investigator-types";

export type InstrumentState = "completed" | "unsupported" | "failed" | "running" | "not-run";
export const INSTRUMENT_STATE_LABELS: Record<InstrumentState, string> = {
  completed: "Completed", unsupported: "Refused · unsupported", failed: "Failed", running: "Queued or running", "not-run": "Not run",
};
export const INSTRUMENT_STATE_MEANING: Record<InstrumentState, string> = {
  completed: "A sealed receipt with complete results",
  unsupported: "The instrument recorded that it cannot process this source",
  failed: "The attempt ended without a complete result",
  running: "An admitted attempt has not settled",
  "not-run": "No attempt is recorded. Requests refused at admission leave no record",
};

const MEDIA_INSTRUMENTS: Record<string, readonly string[]> = {
  image: ["metadata", "container", "c2pa", "jpeg-structure", "pixel-domain"],
  video: ["metadata", "container", "c2pa", "video-navigation", "video-timing", "video-inspection", "video-window-inspection", "visual-continuity"],
  audio: ["metadata", "container", "c2pa", "audio-navigation", "audio-inspection", "audio-window-inspection"],
};
export const mediaKind = (mime: string | null | undefined): "image" | "video" | "audio" | "other" => {
  const top = (mime ?? "").split("/")[0];
  return top === "image" || top === "video" || top === "audio" ? top : "other";
};
export const instrumentsFor = (mime: string | null | undefined) => MEDIA_INSTRUMENTS[mediaKind(mime)] ?? ["metadata", "container", "c2pa"];

/** The failure code a receipt's execution records: the analyzer service's own code, or the classified code the
 * Cockpit worker recorded when its output validation refused the result. */
export function receiptFailureCode(receipt: ForensicReceipt): string | null {
  const execution = receipt.execution as { service?: { error?: { code?: unknown } | null }; failure?: { schema?: unknown; code?: unknown } } | null;
  const code = execution?.service?.error?.code;
  if (typeof code === "string") return code;
  const failure = execution?.failure;
  return failure?.schema === "forensic-worker-failure/v1" && typeof failure.code === "string" ? failure.code : null;
}
/** The application-authored explanation a worker-sealed failed receipt retains (its execution detail), when there is one.
 * Service error messages are not returned: only the Cockpit worker writes this field. */
export function receiptFailureDetail(receipt: ForensicReceipt): { detail: string; classified: boolean } | null {
  const execution = receipt.execution as { service?: unknown; outcome?: unknown; detail?: unknown; failure?: { schema?: unknown } } | null;
  if (receipt.completion !== "failed" || !execution || execution.service !== undefined || typeof execution.outcome !== "string" || typeof execution.detail !== "string") return null;
  return { detail: execution.detail, classified: execution.failure?.schema === "forensic-worker-failure/v1" };
}
export function receiptState(receipt: ForensicReceipt): InstrumentState {
  if (receipt.completion === "complete") return "completed";
  const code = receiptFailureCode(receipt) ?? "";
  return /unsupported|not-applicable|not-jpeg|format/.test(code) ? "unsupported" : "failed";
}

export const receiptsForEvidence = (detail: ForensicCaseView, evidenceId: string): ForensicReceipt[] => {
  const experiments = new Set(detail.experiments.filter(s => s.inputs.some(i => i.evidenceId === evidenceId)).map(s => s.id));
  return detail.receipts.filter(r => experiments.has(r.experimentId));
};

/** receipt is the record the state is read from; otherWindows counts this windowed instrument's failed or refused windows beside it. */
export interface InstrumentRow { analyzerId: string; state: InstrumentState; receipts: ForensicReceipt[]; receipt: ForensicReceipt | null; code: string | null; active: number; otherWindows: number }
/** Instruments that measure one bounded window per attempt. One window's failure or refusal (another stream, a
 * cancellation) says nothing about the windows another attempt completed, so their state follows the latest complete window. */
const WINDOWED = new Set(["video-timing", "video-inspection", "video-window-inspection", "audio-inspection", "audio-window-inspection"]);
/** One row per instrument applicable to the source's declared kind, plus any other instrument with records. */
export function instrumentStatus(detail: ForensicCaseView, evidenceId: string): InstrumentRow[] {
  const evidence = detail.evidence.find(e => e.id === evidenceId);
  if (!evidence) return [];
  const receipts = receiptsForEvidence(detail, evidenceId);
  const specs = detail.experiments.filter(s => s.inputs.some(i => i.evidenceId === evidenceId));
  const settled = new Set(detail.receipts.map(r => r.attemptId));
  const ids = [...new Set([...instrumentsFor(evidence.declaredMime), ...specs.map(s => s.analyzer.id)])];
  return ids.map(analyzerId => {
    const own = receipts.filter(r => r.analyzer.id === analyzerId).sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
    const active = detail.attempts.filter(a => !settled.has(a.id) && ["queued", "running", "stopping"].includes(a.status) && specs.some(s => s.id === a.experimentId && s.analyzer.id === analyzerId)).length;
    const complete = WINDOWED.has(analyzerId) ? own.find(r => r.completion === "complete") : undefined, shown = complete ?? own[0];
    const state: InstrumentState = shown ? receiptState(shown) : active ? "running" : "not-run";
    return { analyzerId, state, receipts: own, receipt: shown ?? null, code: shown ? receiptFailureCode(shown) : null, active, otherWindows: complete ? own.filter(r => r.completion !== "complete").length : 0 };
  });
}

const findingValue = (receipt: ForensicReceipt, name: string) => receipt.findings.find(f => f.name === name);
const integer = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
const scopeInteger = (scope: unknown, key: string) => integer((scope as Record<string, unknown> | null)?.[key]);
/** Two recorded stream indexes that are both known and differ. A missing index is not treated as a match or a mismatch. */
const otherStream = (stream: number | null, axis: number | null) => stream !== null && axis !== null && stream !== axis;

/** streamIndex is the stream the receipt recorded in its finding scope, or null when its scope names none. */
export interface CoverageInterval { start: number; end: number; receiptId: string; analyzerId: string; label: string; findingName: string; streamIndex: number | null }
export interface CoverageTrack { id: string; label: string; meaning: string; intervals: CoverageInterval[] }
export interface Coverage {
  kind: "video" | "audio" | "image" | "other";
  unit: "decoded frame ordinal" | "sample frame" | null;
  /** Length of the indexed whole-stream axis, read from a navigation receipt; null when no index is recorded. */
  extent: { value: number; receiptId: string; findingName: string; streamIndex: number | null } | null;
  tracks: CoverageTrack[];
  unplaced: { receiptId: string; analyzerId: string; reason: string }[];
}

/** Coverage only from completed receipts' own measurements and recorded scopes. A window is placed at its
 * recorded start for the number of frames or samples the receipt says it measured, never the number requested. */
export function coverageFor(detail: ForensicCaseView, evidenceId: string): Coverage | null {
  const evidence = detail.evidence.find(e => e.id === evidenceId);
  if (!evidence) return null;
  const kind = mediaKind(evidence.declaredMime), receipts = receiptsForEvidence(detail, evidenceId).filter(r => r.completion === "complete");
  const unplaced: Coverage["unplaced"] = [];
  if (kind === "video") {
    const index = receipts.filter(r => r.analyzer.id === "video-navigation").map(r => ({ r, f: findingValue(r, "navigation-source-index-frame-count") })).find(x => integer(x.f?.value) !== null);
    const indexStream = index ? scopeInteger(index.f?.scope, "streamIndex") : null;
    const measured: CoverageInterval[] = [];
    // F7.1/F7.2 and F7.4 (exact long-video windows) publish their measured count at absolute decoder-output ordinals.
    for (const r of receipts.filter(r => r.analyzer.id === "video-timing" || r.analyzer.id === "video-inspection" || r.analyzer.id === "video-window-inspection")) {
      const f = findingValue(r, r.analyzer.id === "video-window-inspection" ? "video-window-selected-frame-count" : "timing-selected-frame-count"), start = scopeInteger(f?.scope, "startOrdinal"), count = integer(f?.value), stream = scopeInteger(f?.scope, "streamIndex");
      if (f && start !== null && count && otherStream(stream, indexStream)) unplaced.push({ receiptId: r.id, analyzerId: r.analyzer.id, reason: `Measured stream ${stream}; the navigation index covers stream ${indexStream}` });
      else if (f && start !== null && count) measured.push({ start, end: start + count - 1, receiptId: r.id, analyzerId: r.analyzer.id, label: `${r.analyzer.id} · ordinals ${start}–${start + count - 1} · ${count} measured`, findingName: f.name, streamIndex: stream });
      else unplaced.push({ receiptId: r.id, analyzerId: r.analyzer.id, reason: "No recorded start and measured frame count" });
    }
    for (const r of receipts.filter(r => !["video-navigation", "video-timing", "video-inspection", "video-window-inspection"].includes(r.analyzer.id) && r.analyzer.id !== "metadata" && r.analyzer.id !== "container" && r.analyzer.id !== "c2pa"))
      unplaced.push({ receiptId: r.id, analyzerId: r.analyzer.id, reason: "No frame interval is recorded in this receipt's findings" });
    return { kind, unit: "decoded frame ordinal", extent: index ? { value: integer(index.f!.value)!, receiptId: index.r.id, findingName: index.f!.name, streamIndex: indexStream } : null,
      tracks: [
        { id: "indexed", label: "Indexed for navigation · playable preview", meaning: "Every frame the navigation index lists, playable as its governed MP4 display derivative. Neither the index nor the preview is a measurement.", intervals: index ? [{ start: 0, end: integer(index.f!.value)! - 1, receiptId: index.r.id, analyzerId: "video-navigation", label: `Navigation index · ${integer(index.f!.value)} frames · no native measurement`, findingName: index.f!.name, streamIndex: indexStream }] : [] },
        { id: "measured", label: "Measured windows", meaning: "Decoded frames an instrument actually measured, from each receipt's own count.", intervals: measured },
      ], unplaced };
  }
  if (kind === "audio") {
    const nav = receipts.filter(r => r.analyzer.id === "audio-navigation").map(r => ({ r, f: findingValue(r, "audio-navigation-decoded-sample-frames") })).find(x => integer(x.f?.value) !== null);
    const navStream = nav ? scopeInteger(nav.f?.scope, "streamIndex") : null;
    const selected: CoverageInterval[] = [], measured: CoverageInterval[] = [];
    for (const r of receipts.filter(r => r.analyzer.id === "audio-navigation")) {
      const f = findingValue(r, "audio-navigation-selected-sample-frames"), start = scopeInteger(f?.scope, "startSample"), count = integer(f?.value), stream = scopeInteger(f?.scope, "streamIndex");
      if (f && start !== null && count && !otherStream(stream, navStream)) selected.push({ start, end: start + count - 1, receiptId: r.id, analyzerId: r.analyzer.id, label: `Retained exact samples ${start}–${start + count - 1}`, findingName: f.name, streamIndex: stream });
    }
    // F10.1 (prefix) and F10.2 (exact late windows) publish the same coverage finding at absolute sample ordinals.
    for (const r of receipts.filter(r => r.analyzer.id === "audio-inspection" || r.analyzer.id === "audio-window-inspection")) {
      const f = findingValue(r, "audio-selected-sample-frames"), start = scopeInteger(f?.scope, "startSample"), count = integer(f?.value), stream = scopeInteger(f?.scope, "streamIndex");
      if (f && start !== null && count && otherStream(stream, navStream)) unplaced.push({ receiptId: r.id, analyzerId: r.analyzer.id, reason: `Measured stream ${stream}; the navigation decode covers stream ${navStream}` });
      else if (f && start !== null && count) measured.push({ start, end: start + count - 1, receiptId: r.id, analyzerId: r.analyzer.id, label: `${r.analyzer.id} · samples ${start}–${start + count - 1} · ${count} measured`, findingName: f.name, streamIndex: stream });
      else unplaced.push({ receiptId: r.id, analyzerId: r.analyzer.id, reason: "No recorded start and measured sample count" });
    }
    return { kind, unit: "sample frame", extent: nav ? { value: integer(nav.f!.value)!, receiptId: nav.r.id, findingName: nav.f!.name, streamIndex: navStream } : null,
      tracks: [
        { id: "indexed", label: "Decoded for navigation · playable preview", meaning: "Sample frames the navigation decode covered, playable as its governed WAVE. Overview only, not inspection.", intervals: nav ? [{ start: 0, end: integer(nav.f!.value)! - 1, receiptId: nav.r.id, analyzerId: "audio-navigation", label: `Navigation decode · ${integer(nav.f!.value)} sample frames · overview only`, findingName: nav.f!.name, streamIndex: navStream }] : [] },
        { id: "selected", label: "Retained listening window", meaning: "Exact samples retained for listening and display.", intervals: selected },
        { id: "measured", label: "Measured windows", meaning: "Sample frames audio inspection (F10.1) or exact audio window inspection (F10.2) actually measured, from each receipt's own count.", intervals: measured },
      ], unplaced };
  }
  return { kind: kind === "image" ? "image" : "other", unit: null, extent: null, tracks: [], unplaced: [] };
}

/** Exact count of distinct positions covered by inclusive intervals (overlaps counted once). */
export function unionLength(intervals: readonly { start: number; end: number }[]): number {
  let total = 0, reach = -1;
  for (const i of [...intervals].sort((a, b) => a.start - b.start)) {
    if (i.end <= reach) continue;
    total += i.end - Math.max(i.start, reach + 1) + 1; reach = i.end;
  }
  return total;
}

/** Positions of the recorded extent that no measured window covers, as exact inclusive intervals in axis order.
 * Null when the extent is UNKNOWN: without a recorded whole-stream length nothing can be called unexamined. */
export function unexaminedIntervals(coverage: Coverage | null): { start: number; end: number }[] | null {
  if (!coverage?.extent) return null;
  const gaps: { start: number; end: number }[] = [], last = coverage.extent.value - 1;
  let next = 0;
  for (const i of coverage.tracks.filter(t => t.id === "measured").flatMap(t => t.intervals).sort((a, b) => a.start - b.start)) {
    if (i.start > last) break;
    if (i.start > next) gaps.push({ start: next, end: i.start - 1 });
    next = Math.max(next, i.end + 1);
  }
  if (next <= last) gaps.push({ start: next, end: last });
  return gaps;
}

/** Provenance graph. "observed" edges come from sealed records; "declared" edges from supplied statements. */
export type ProvenanceNodeKind = "evidence" | "declaration" | "receipt" | "finding" | "report" | "archive";
export interface ProvenanceNode { id: string; kind: ProvenanceNodeKind; label: string; detail: string; status?: string; recordId: string }
export interface ProvenanceEdge { from: string; to: string; relation: string; basis: "observed" | "declared" | "authored" }
export interface ProvenanceReport { exportId: string; kind: "case-report" | "investigator-report" | "receipt-export"; sha256: string; receiptIds: string[]; findingEventIds: string[]; declarationEventIds: string[] }

const short = (value: string) => value.slice(0, 8);
export function provenanceGraph(detail: ForensicCaseView, findings: readonly InvestigatorRecordView[], lineages: readonly KnownLineageView[], reports: readonly ProvenanceReport[]) {
  const nodes = new Map<string, ProvenanceNode>(), edges: ProvenanceEdge[] = [];
  const add = (node: ProvenanceNode) => { if (!nodes.has(node.id)) nodes.set(node.id, node); };
  const edge = (from: string, to: string, relation: string, basis: ProvenanceEdge["basis"]) => { if (nodes.has(from) && nodes.has(to)) edges.push({ from, to, relation, basis }); };
  for (const e of detail.evidence) add({ id: `evidence:${e.id}`, kind: "evidence", label: e.originalFilename, detail: `SHA-256 ${short(e.original.sha256)}… · ${e.original.byteLength.toLocaleString()} bytes`, recordId: e.id });
  for (const l of lineages) {
    const d = l.declaration, id = `declaration:${l.event.id}`;
    add({ id, kind: "declaration", label: d.operation?.name ?? "Unspecified relation", detail: `${d.support.replaceAll("_", " ").toLowerCase()} · origin, execution and authenticity UNKNOWN`, status: l.status, recordId: l.event.id });
    edge(`evidence:${d.source.evidenceId}`, id, "declared source", "declared"); edge(id, `evidence:${d.target.evidenceId}`, "declared target", "declared");
  }
  for (const r of detail.receipts) {
    const id = `receipt:${r.id}`, spec = detail.experiments.find(s => s.id === r.experimentId);
    add({ id, kind: "receipt", label: `${r.analyzer.id} v${r.analyzer.version}`, detail: `${INSTRUMENT_STATE_LABELS[receiptState(r)]} · receipt ${short(r.id)}`, status: receiptState(r), recordId: r.id });
    for (const input of spec?.inputs ?? []) edge(`evidence:${input.evidenceId}`, id, "analyzed", "observed");
    const sources = (spec?.parameters as { sourceReceiptIds?: unknown } | undefined)?.sourceReceiptIds;
    if (Array.isArray(sources)) for (const source of sources) if (typeof source === "string") edge(`receipt:${source}`, id, "measured from", "observed");
  }
  for (const f of findings) {
    if (f.record.kind !== "finding") continue;
    const id = `finding:${f.event.id}`;
    add({ id, kind: "finding", label: f.record.observation.slice(0, 60) + (f.record.observation.length > 60 ? "…" : ""), detail: `Analyst ${f.record.review.status} · ${f.status}`, status: f.status, recordId: f.event.id });
    edge(`evidence:${f.record.source.evidenceId}`, id, "about", "authored");
    for (const c of f.record.citations) edge(`receipt:${c.receiptId}`, id, `cited · ${c.relation}`, "authored");
  }
  for (const f of findings) for (const next of f.supersededBy) edge(`finding:${f.event.id}`, `finding:${next}`, "superseded by", "authored");
  for (const rep of reports) {
    const id = `report:${rep.exportId}`, archive = `archive:${rep.exportId}`;
    add({ id, kind: "report", label: rep.kind === "case-report" ? "Case report" : rep.kind === "investigator-report" ? "Investigator report" : "Receipt export", detail: `export ${short(rep.exportId)}`, recordId: rep.exportId });
    add({ id: archive, kind: "archive", label: "Retained archive", detail: `SHA-256 ${short(rep.sha256)}… recorded at export`, recordId: rep.exportId });
    for (const r of rep.receiptIds) edge(`receipt:${r}`, id, "included", "observed");
    for (const f of rep.findingEventIds) edge(`finding:${f}`, id, "included", "observed");
    for (const d of rep.declarationEventIds) edge(`declaration:${d}`, id, "included", "observed");
    edge(id, archive, "packaged as", "observed");
  }
  return { nodes: [...nodes.values()], edges };
}

/** Exports recorded in the case audit. A report's selected records come from its own retained snapshot. */
export function recordedExports(detail: ForensicCaseView): { exportId: string; schema: string | null; sha256: string; receiptId: string | null }[] {
  const audit = (detail as { audit?: readonly { kind: string; subjectId: string; details: Record<string, unknown> }[] }).audit ?? [];
  return audit.filter(e => e.kind === "export-created" && typeof e.details.sha256 === "string").map(e => ({ exportId: e.subjectId,
    schema: typeof e.details.schema === "string" ? e.details.schema : null, sha256: e.details.sha256 as string, receiptId: typeof e.details.receiptId === "string" ? e.details.receiptId : null }));
}

/** Recorded differences between two receipts of the same instrument, finding by finding. Object values are
 * compared path by path within fixed bounds; nothing is computed beyond equality of recorded values. */
export interface FindingDifference { name: string; path: string; a: unknown; b: unknown }
const MAX_PATHS = 2000, MAX_DEPTH = 6;
function flatten(value: unknown, prefix: string, out: Map<string, unknown>, depth: number) {
  if (out.size >= MAX_PATHS) return;
  if (value === null || typeof value !== "object" || depth >= MAX_DEPTH) { out.set(prefix, value); return; }
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value);
  if (!entries.length) out.set(prefix, Array.isArray(value) ? "[]" : "{}");
  for (const [k, v] of entries) flatten(v, prefix ? `${prefix}.${k}` : k, out, depth + 1);
}
export function receiptDifferences(a: ForensicReceipt, b: ForensicReceipt): { differences: FindingDifference[]; identical: number; bounded: boolean } {
  const differences: FindingDifference[] = [];
  let identical = 0, bounded = false;
  const names = [...new Set([...a.findings.map(f => f.name), ...b.findings.map(f => f.name)])];
  for (const name of names) {
    const fa = a.findings.find(f => f.name === name), fb = b.findings.find(f => f.name === name);
    const pa = new Map<string, unknown>(), pb = new Map<string, unknown>();
    flatten(fa ? fa.value : undefined, "", pa, 0); flatten(fb ? fb.value : undefined, "", pb, 0);
    if (pa.size >= MAX_PATHS || pb.size >= MAX_PATHS) bounded = true;
    let same = true;
    for (const path of new Set([...pa.keys(), ...pb.keys()])) {
      const va = pa.has(path) ? pa.get(path) : undefined, vb = pb.has(path) ? pb.get(path) : undefined;
      if (JSON.stringify(va) !== JSON.stringify(vb)) { same = false; differences.push({ name, path, a: va, b: vb }); }
    }
    if (same) identical++;
  }
  return { differences, identical, bounded };
}

/** The governed PNG display proxy retained by a completed decode, when one exists. */
export function displayProxy(detail: ForensicCaseView, evidenceId: string) {
  for (const r of receiptsForEvidence(detail, evidenceId).filter(r => r.completion === "complete" && (r.analyzer.id === "native-frames" || r.analyzer.id === "image-measurements")).sort((x, y) => y.sealedAt.localeCompare(x.sealedAt))) {
    const output = r.outputs.find(o => o.role === "display-proxy");
    if (output) return { receiptId: r.id, artifact: output };
  }
  return null;
}
