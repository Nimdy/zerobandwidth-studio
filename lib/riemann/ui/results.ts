/**
 * THE RESULTS INDEX AS THE LAB READS IT (GET /api/riemann/results): every run as what it found, newest first. Pure and
 * browser-safe; nothing here fetches.
 *
 * Held here because each is a way the page could overstate a result:
 *  - EXECUTION and HYPOTHESIS are two separate readings. A completed run is not a supported hypothesis; a refused run is
 *    not a negative result (it never started). hypothesisResult is the route's own reading of a VERIFIED report and
 *    null means "no verdict recorded", never "not supported".
 *  - The default result is the most recent MEANINGFUL one: a completed experiment whose report verified, preferring one
 *    with a recorded verdict. Refused, failed, computation and pack runs never open by default.
 *  - A headline number is the route's own (≤ 4 real numbers from the verified report); nothing is derived here.
 */

import { RUN_STATE_COPY, formatWhen, type StatusTone } from "@/lib/riemann/ui/view-model";
import { isRunState, type RunState } from "@/lib/riemann/contracts";

export type HypothesisReading = "supported" | "not_supported" | "inconclusive" | "not_applicable";
export interface ResultHeadline { readonly label: string; readonly value: number; readonly unit: string }

export interface ResultEntry {
  readonly runId: string;
  readonly kind: string;
  readonly lane: string;
  readonly hypothesisId: string | null;
  readonly purpose: "development" | "qualification" | null;
  readonly executionState: RunState;
  readonly hypothesisResult: HypothesisReading | null;
  readonly hypothesisResultBasis: string | null;
  readonly reportVerified: boolean | null;
  readonly headline: readonly ResultHeadline[];
  readonly completedAt: string | null;
  readonly reason: { readonly code: string; readonly message: string } | null;
  /** A custom research run (an operator's own U- hypothesis): its outcome is a user-defined criterion, never a qualification. */
  readonly userDefined: boolean;
  readonly userCriterion: { readonly verdict: "met" | "not_met" | "undetermined"; readonly basis: string } | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const READINGS: readonly string[] = ["supported", "not_supported", "inconclusive", "not_applicable"];

function entry(value: unknown): ResultEntry | null {
  const r = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!r || typeof r.runId !== "string" || !UUID.test(r.runId) || !isRunState(r.executionState)) return null;
  const reason = r.reason && typeof r.reason === "object" ? (r.reason as Record<string, unknown>) : null;
  return {
    runId: r.runId,
    kind: typeof r.kind === "string" ? r.kind : "run",
    lane: typeof r.lane === "string" ? r.lane : typeof r.kind === "string" ? r.kind : "run",
    hypothesisId: typeof r.hypothesisId === "string" && (/^H-[A-Z0-9-]{1,40}$/.test(r.hypothesisId) || /^U-[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(r.hypothesisId)) ? r.hypothesisId : null,
    purpose: r.purpose === "development" || r.purpose === "qualification" ? r.purpose : null,
    executionState: r.executionState,
    hypothesisResult: typeof r.hypothesisResult === "string" && READINGS.includes(r.hypothesisResult) ? (r.hypothesisResult as HypothesisReading) : null,
    hypothesisResultBasis: typeof r.hypothesisResultBasis === "string" ? r.hypothesisResultBasis : null,
    reportVerified: typeof r.reportVerified === "boolean" ? r.reportVerified : null,
    headline: (Array.isArray(r.headline) ? r.headline : []).flatMap((h) => {
      const x = h && typeof h === "object" ? (h as Record<string, unknown>) : null;
      return x && typeof x.label === "string" && typeof x.value === "number" && Number.isFinite(x.value) ? [{ label: x.label, value: x.value, unit: typeof x.unit === "string" ? x.unit : "" }] : [];
    }).slice(0, 4),
    completedAt: typeof r.completedAt === "string" ? r.completedAt : null,
    reason: reason && typeof reason.code === "string" ? { code: reason.code, message: typeof reason.message === "string" ? reason.message : "" } : null,
    userDefined: r.userDefined === true,
    userCriterion: (() => {
      const c = r.userDefined === true && r.userCriterion && typeof r.userCriterion === "object" ? (r.userCriterion as Record<string, unknown>) : null;
      return c && (c.verdict === "met" || c.verdict === "not_met" || c.verdict === "undetermined") ? { verdict: c.verdict, basis: typeof c.basis === "string" ? c.basis : "" } : null;
    })(),
  };
}

export function parseResults(body: unknown): { items: ResultEntry[]; nextCursor: string | null } {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const items = Array.isArray(record.items) ? record.items.map(entry).filter((item): item is ResultEntry => item !== null) : [];
  return { items, nextCursor: typeof record.nextCursor === "string" && record.nextCursor ? record.nextCursor : null };
}

/** A completed experiment whose report verified (or did not say otherwise): it has something to show. */
export function isMeaningful(item: ResultEntry): boolean {
  return item.kind === "experiment" && item.executionState === "completed" && item.reportVerified !== false;
}

/** A run that never started (refused at preflight): listed, never a result. */
export function isRefused(item: ResultEntry): boolean {
  return item.executionState === "refused";
}

/**
 * The result Compare opens by default: the run the address names when there is one; else the most recent completed
 * experiment with a recorded verdict; else the most recent completed experiment with a verified report; else none.
 * The route lists newest first, and that order is kept.
 */
export function defaultResult(items: readonly ResultEntry[], named: string | null = null): ResultEntry | null {
  if (named) {
    const hit = items.find((item) => item.runId === named);
    if (hit) return hit;
  }
  return items.find((item) => isMeaningful(item) && item.hypothesisResult !== null && item.hypothesisResult !== "not_applicable")
    ?? items.find(isMeaningful) ?? null;
}

export interface Verdict { readonly label: string; readonly tone: StatusTone; readonly detail: string }

/** The execution reading: the run's state, in the Lab's run vocabulary. */
export function executionVerdict(item: Pick<ResultEntry, "executionState" | "reason">): Verdict {
  const copy = RUN_STATE_COPY[item.executionState];
  return { label: copy.label, tone: copy.tone, detail: item.reason ? `${item.reason.code}: ${item.reason.message}` : copy.sentence };
}

/** The hypothesis reading: only what the verified report says, never inferred from the execution. */
export function hypothesisVerdict(item: Pick<ResultEntry, "hypothesisResult" | "purpose" | "reportVerified" | "executionState" | "kind"> & Partial<Pick<ResultEntry, "userDefined" | "userCriterion">>): Verdict {
  // A custom research run: the operator's own criterion, labelled as such — never "supported" or "qualified".
  if (item.userDefined) {
    if (item.userCriterion?.verdict === "met") return { label: "Criterion met (user-defined)", tone: "good", detail: "Your own criterion held on this run's evaluated set. A user-defined criterion is not a qualification." };
    if (item.userCriterion?.verdict === "not_met") return { label: "Criterion not met (user-defined)", tone: "bad", detail: "Your own criterion did not hold on this run's evaluated set." };
    if (item.userCriterion?.verdict === "undetermined") return { label: "Undetermined (user-defined)", tone: "waiting", detail: "The verified report does not decide your criterion (a missing, failed or truncated measurement)." };
    if (item.executionState !== "completed") return { label: "No result", tone: "neutral", detail: item.executionState === "refused" ? "Refused before starting: nothing was measured." : "The run did not complete." };
    if (item.reportVerified === false) return { label: "Report did not verify", tone: "bad", detail: "The stored report failed re-verification, so no criterion is read from it." };
    return { label: "No verdict yet", tone: "neutral", detail: "The run has no verified report to read your criterion from." };
  }
  switch (item.hypothesisResult) {
    case "supported": return { label: "Supported", tone: "good", detail: "On this run's evaluated set only, by the frozen rule." };
    case "not_supported": return { label: "Not supported", tone: "bad", detail: "The frozen rule did not hold on this run's evaluated set." };
    case "inconclusive": return { label: "Inconclusive", tone: "waiting", detail: "The frozen rule could not decide on this run." };
    case "not_applicable": return { label: "Not a hypothesis test", tone: "neutral", detail: "This run tests no hypothesis." };
    default:
      if (item.executionState !== "completed") return { label: "No result", tone: "neutral", detail: item.executionState === "refused" ? "Refused before starting: nothing was measured." : "The run did not complete." };
      if (item.reportVerified === false) return { label: "Report did not verify", tone: "bad", detail: "The stored report failed re-verification, so no verdict is read from it." };
      if (item.purpose === "development") return { label: "No verdict (development)", tone: "neutral", detail: "A development run measures; only a qualification decides." };
      return { label: "No verdict recorded", tone: "neutral", detail: "The report states no verdict for this hypothesis." };
  }
}

export interface HypothesisStatus {
  readonly hypothesisId: string;
  /** The most recent completed run of this hypothesis, qualification preferred. */
  readonly latest: ResultEntry | null;
  readonly runs: number;
  readonly refused: number;
  /** "qualification · completed", "development · completed", "no experiment". */
  readonly line: string;
  readonly verdict: Verdict | null;
}

/** Per hypothesis: its most telling run (latest qualification, else latest completed), and how many ran or were refused. */
export function hypothesisStatus(items: readonly ResultEntry[], hypothesisId: string): HypothesisStatus {
  const mine = items.filter((item) => item.hypothesisId === hypothesisId);
  const completed = mine.filter((item) => item.executionState === "completed");
  const latest = completed.find((item) => item.purpose === "qualification") ?? completed[0] ?? null;
  return {
    hypothesisId,
    latest,
    runs: mine.length,
    refused: mine.filter(isRefused).length,
    line: latest ? `${latest.purpose ?? "run"} · completed` : mine.length ? `${mine.length} ${mine.length === 1 ? "run" : "runs"} · none completed` : "no experiment",
    verdict: latest ? hypothesisVerdict(latest) : null,
  };
}

/** A headline number exactly as recorded: integers grouped, a ratio to three places, never rounded to zero. */
export function headlineValue(h: ResultHeadline): string {
  if (Number.isSafeInteger(h.value)) return `${String(Math.abs(h.value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",").replace(/^/, h.value < 0 ? "−" : "")}${h.unit && h.unit !== "ratio" ? ` ${h.unit}` : ""}`;
  if (h.unit === "ratio") return h.value.toFixed(3);
  const abs = Math.abs(h.value);
  return `${abs !== 0 && abs < 0.001 ? h.value.toExponential(2) : h.value.toPrecision(4)}${h.unit ? ` ${h.unit}` : ""}`;
}

// ── Timeline ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TimelineMark {
  readonly runId: string;
  readonly lane: "completed" | "refused";
  /** Position 0…1 along the time axis. */
  readonly at: number;
  readonly item: ResultEntry;
}
export interface TimelineCluster { readonly lane: "refused"; readonly from: number; readonly to: number; readonly count: number; readonly reason: string | null }
export interface Timeline {
  readonly marks: readonly TimelineMark[];
  readonly clusters: readonly TimelineCluster[];
  readonly ticks: readonly { readonly at: number; readonly label: string }[];
  readonly start: string | null;
  readonly end: string | null;
  /** Runs without a recorded time (active runs): listed, not placed. */
  readonly unplaced: number;
}

function ms(iso: string | null): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/**
 * Every finished run on one time axis, completed and refused on separate lanes. Refused runs close together (within
 * 2% of the span) form one cluster carrying the first one's recorded reason, so four identical preflight refusals read
 * as one event. Failed and cancelled runs sit on the refused lane too: none of them is a result.
 */
export function resultTimeline(items: readonly ResultEntry[]): Timeline {
  const placed = items.flatMap((item) => { const t = ms(item.completedAt); return t === null ? [] : [{ item, t }]; });
  const unplaced = items.length - placed.length;
  if (placed.length === 0) return { marks: [], clusters: [], ticks: [], start: null, end: null, unplaced };
  const lo = Math.min(...placed.map((p) => p.t));
  const hi = Math.max(...placed.map((p) => p.t));
  const span = Math.max(hi - lo, 60_000);
  const pad = span * 0.04;
  const t0 = lo - pad;
  const t1 = hi + pad;
  const at = (t: number) => (t - t0) / (t1 - t0);
  const marks: TimelineMark[] = placed
    .map(({ item, t }) => ({ runId: item.runId, lane: item.executionState === "completed" ? "completed" as const : "refused" as const, at: at(t), item }))
    .sort((a, b) => a.at - b.at);
  const clusters: TimelineCluster[] = [];
  for (const mark of marks.filter((m) => m.lane === "refused")) {
    const last = clusters[clusters.length - 1];
    if (last && mark.at - last.to <= 0.02) clusters[clusters.length - 1] = { ...last, to: mark.at, count: last.count + 1 };
    else clusters.push({ lane: "refused", from: mark.at, to: mark.at, count: 1, reason: mark.item.reason ? mark.item.reason.message || mark.item.reason.code : null });
  }
  const minutes = (t1 - t0) / 60_000;
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 240, 720, 1440, 2880, 10080].find((s) => minutes / s <= 12) ?? 10080;
  const ticks: { at: number; label: string }[] = [];
  const first = Math.ceil(t0 / (step * 60_000)) * step * 60_000;
  for (let t = first; t <= t1; t += step * 60_000) {
    const iso = new Date(t).toISOString();
    ticks.push({ at: at(t), label: step >= 1440 ? iso.slice(5, 10) : iso.slice(11, 16) });
  }
  return { marks, clusters, ticks, start: formatWhen(new Date(lo).toISOString().replace(/\.\d+Z$/, "Z")), end: formatWhen(new Date(hi).toISOString().replace(/\.\d+Z$/, "Z")), unplaced };
}
